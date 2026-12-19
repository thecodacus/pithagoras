import { test } from "node:test";
import assert from "node:assert/strict";
import { inProcessHome } from "./helpers.mts";

// What the portal's own tools cost in every request: their description, their schema and the line pi lists them
// by in the system prompt. Written for a model that reads each token before it can answer, so a text that grows
// back fails here. The caps are the lengths agreed for each tool (about a quarter of a token to the character is
// the measure, as in the review of issue #183), with a little room for a word to be changed.
inProcessHome("pitha-tool-texts-");
const { ToolSearch } = await import("../core/server/src/pi/tool-search.ts");
const { lazyHintOf } = await import("../core/server/src/lazy-head.ts");
const { askPrimaryTool } = await import("../core/server/src/pi/ask-primary.ts");
const { askQuestionTool } = await import("../core/server/src/pi/ask-question.ts");
const { heartbeatTool } = await import("../core/server/src/pi/heartbeat-tool.ts");
const { chatTools } = await import("../core/server/src/pi/chat-tools.ts");
const { reportTool } = await import("../core/server/src/pi/report-tool.ts");
const { routineTools } = await import("../core/server/src/pi/routine-tools.ts");
const { default: subagentTool } = await import("../extensions/subagent/src/pi.ts");
const { settingsOf } = await import("../extensions/subagent/src/settings.ts");
const { piDependency } = await import("../core/server/src/pi/package.ts");

interface Registered {
  name: string;
  description: string;
  parameters: any;
  promptSnippet?: string;
  promptGuidelines?: string[];
  prepareArguments?: (args: unknown) => Record<string, unknown>;
}

/** What an extension is given of pi, to register its tools in. */
function load(extension: (pi: any) => unknown, into: Registered[]) {
  extension({
    registerTool: (tool: Registered) => into.push(tool),
    on: () => {},
    events: { on: () => () => {}, emit: () => {} },
    appendEntry: () => {},
    sendMessage: () => {},
  });
}

const tokens = (text: string) => Math.ceil(text.length / 4);
/** A tool's cost as the model is charged for it: the description, the schema and the line pi lists it by. */
const cost = (tool: Registered) =>
  tokens(tool.description) + tokens(JSON.stringify(tool.parameters)) + (tool.promptSnippet ? tokens(`- ${tool.name}: ${tool.promptSnippet}`) : 0);

const all: Registered[] = [];
// With the line that names what is behind it, as a chat that has two groups lazy says it.
const head = { v: 1 as const, lazy: ["browser", "media"], direct: [], hint: lazyHintOf([{ label: "Browser", tools: ["browser_click", "browser_navigate", "browser_snapshot", "browser_type"] }, { label: "Media", tools: ["generate_image", "edit_image", "show_image"] }]), outside: false, voice: [], tag: "0a1b2c3d" };
load(new ToolSearch(head).extension, all);
load(askPrimaryTool("s"), all);
load(askQuestionTool(), all);
load(heartbeatTool("a", "s"), all);
load(chatTools("a", "s"), all);
load(reportTool(null), all);
load(routineTools("s"), all);
// What the subagent tool is given of the portal: none of it is asked for as the tool is registered.
const subagentIn = (settings: object) => (pi: any) => subagentTool(pi, { chat: { id: "s" }, chats: {} as any, settings: () => settingsOf(settings) });
load(subagentIn({ mode: "interrupt" }), all);
// The shapes that depend on a setting are looked at as well: a subagent that runs in the background, and one whose
// chats are kept, which take an id and come with `subagents`, the tool that lists and stops them.
const subagentBackground: Registered[] = [];
load(subagentIn({ mode: "background" }), subagentBackground);
const subagentKept: Registered[] = [];
load(subagentIn({ mode: "interrupt", keep: true }), subagentKept);
const subagentBackgroundKept: Registered[] = [];
load(subagentIn({ mode: "background", keep: true }), subagentBackgroundKept);

/** The most each tool may cost, in tokens: what was agreed, as the review of issue #183 measured it, and 10 for a changed word. */
const ROOM = 10;
const AGREED: Record<string, number> = {
  tool_search: 167,
  ask_primary: 218,
  ask_question: 393,
  activity_note: 131,
  report: 88,
  chat_list: 54,
  chat_read: 168,
  chat_search: 244,
  routines_list: 43,
  // Each takes a routine's own run time limit (timeoutMin), 33 tokens, since the review.
  routine_create: 242,
  routine_update: 175,
  routine_run: 41,
  subagent: 118,
  "subagent#background": 150,
  "subagent#kept": 136,
  "subagent#background+kept": 163,
  subagents: 50,
};

test("every tool of the portal's own is within the length agreed for it", () => {
  const tools: [string, Registered][] = [
    ...all.map((tool): [string, Registered] => [tool.name, tool]),
    ["subagent#background", subagentBackground[0]],
    ["subagent#kept", subagentKept[0]],
    ["subagent#background+kept", subagentBackgroundKept[0]],
    // The same in each shape it comes with: measured once.
    ["subagents", subagentBackground[1]],
  ];
  assert.deepEqual(tools.map(([key]) => key).sort(), Object.keys(AGREED).sort(), "a tool without an agreed length, or an agreed length without a tool");
  for (const [key, tool] of tools) {
    assert.ok(cost(tool) <= AGREED[key] + ROOM, `${key} costs ${cost(tool)} tokens, more than the ${AGREED[key]} agreed (and ${ROOM} of room)`);
  }
});

test("all of them together stay near the length agreed", () => {
  // The review measured 6,880 tokens for these texts and proposed 4,550, of which the 988 of the picture and video tools are
  // the Media extension's now, and the 1,426 of the browser tools and their rules the Browser extension's; the rules are
  // counted once, as pi prints each once. The 466 of the chat tools (#376) came with them.
  const rules = new Set(all.flatMap((tool) => (tool.promptGuidelines ?? []).map((line) => line.trim())));
  const total = all.reduce((sum, tool) => sum + cost(tool), 0) + [...rules].reduce((sum, line) => sum + tokens(`- ${line}`), 0);
  assert.ok(total <= 2752, `${total} tokens, where 2,416 were agreed`);
});

test("a tool's snippet does not begin with its own name again, as pi lists it as `- name: snippet`", () => {
  for (const tool of all) {
    if (!tool.promptSnippet) continue;
    assert.doesNotMatch(tool.promptSnippet, new RegExp(`^${tool.name}\\b`), tool.name);
  }
});

test("a value outside the list of an enum is refused before the tool runs, as it was with a union of constants", async () => {
  const { validateToolArguments } = await piDependency("@earendil-works/pi-ai");
  const find = (name: string) => all.find((tool) => tool.name === name)!;
  // Prepared first, as pi's agent loop prepares a call before it checks it.
  const check = (name: string, args: Record<string, unknown>) => {
    const tool = find(name);
    return validateToolArguments(tool, { type: "toolCall", id: "1", name, arguments: tool.prepareArguments ? tool.prepareArguments(args) : args });
  };
  const refused = (name: string, args: Record<string, unknown>) => assert.throws(() => check(name, args), /Validation failed/, `${name} ${JSON.stringify(args)}`);

  assert.equal(check("tool_search", { action: "describe", name: "x" }).action, "describe");
  // Not refused by pi's check: its failure text prints every argument, which no result hook sees. execute refuses it instead.
  assert.equal(check("tool_search", { action: "destroy", query: "x" }).action, "destroy");
  // Nor a call that leaves out the name the schema requires: it is an empty one, which execute refuses.
  assert.equal(check("tool_search", { action: "call", args: { id: "x" } }).name, "");
  assert.equal(check("ask_question", { questions: [{ question: "Q?", kind: "ranking", options: ["a", "b"] }] }).questions[0].kind, "ranking");
  refused("ask_question", { questions: [{ question: "Q?", kind: "sorting" }] });
});
