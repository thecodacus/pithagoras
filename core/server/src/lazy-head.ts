import { knownTools, lazySetLabels, resolvedLazy, sizedTools, toolGroupNames, toolMarks, unseenMcpServers } from "./db.js";
import { headLazy, ruleTag, type LazyHead } from "./tool-lazy.js";
import { mcpNamespace, mcpToolTail } from "./pi/mcp-origin.js";
import { foldedToolName, TOOL_SEARCH } from "./pi/tool-search-names.js";

/** How many groups the hint names, and how many of a group's tools: it is in the system prompt of every request of the chat. */
const HINT_GROUPS = 8;
const HINT_TOOLS = 3;

/**
 * The one line that tells the model which lazy tools exist, by the names of their sets and a few of their tools each:
 * the tools are not in its list, and a model that does not know of them says it cannot do what they do. Said to
 * the chat once, with the rest of what it starts with, and the same words for as long as it lasts.
 */
export function lazyHintOf(groups: readonly { label: string; tools: readonly string[] }[]): string {
  if (!groups.length) return "";
  const shown = groups.slice(0, HINT_GROUPS).map((group) => {
    // A server that no chat has seen yet has no tools to name.
    if (!group.tools.length) return group.label;
    const names = group.tools.slice(0, HINT_TOOLS).join(", ");
    const more = group.tools.length > HINT_TOOLS ? ` and ${group.tools.length - HINT_TOOLS} more` : "";
    return `${group.label} (${names}${more})`;
  });
  const rest = groups.length > HINT_GROUPS ? ` and ${groups.length - HINT_GROUPS} more groups` : "";
  return `These tools are not in your list: ${shown.join("; ")}${rest}. Search them with the ${TOOL_SEARCH} tool before you say you cannot do something.`;
}

/**
 * What a chat is told about its lazy tools when it starts, from the marks, the threshold's resolution and what the
 * chat's mode and agent keep in the list (`pinned`: sets, and single tools as `<tool>name`). The chat keeps it (LazyHead).
 * `off` are the tools it starts with switched off: where every lazy tool is, there is nothing to reach and nothing is lazy.
 */
export function buildLazyHead(pinned: readonly string[] = [], off: ReadonlySet<string> = new Set()): LazyHead {
  const marks = toolMarks();
  const tools = sizedTools();
  const kept = new Set(pinned);
  // An MCP server nothing has been seen of is lazy until it has been: what it costs the model's list is not known, and its
  // tools are found through the search. Not where it is marked direct, or what the mode or agent keeps in the list.
  const unseen = unseenMcpServers().filter((server) => !kept.has(server) && marks[server] !== "direct");
  const direct = new Set([...Object.entries(marks).filter(([, mark]) => mark === "direct").map(([entry]) => entry), ...kept]);
  const lazy = new Set([...Object.entries(marks).filter(([, mark]) => mark === "lazy").map(([entry]) => entry), ...resolvedLazy().lazy, ...unseen].filter((entry) => !kept.has(entry)));
  const head = { lazy: [...lazy].sort(), direct: [...direct].sort() };
  // The tools that are lazy in it and may be: judged as the marks do (lazyAllowed), so that a mark on a set whose tools cannot be lazy names none.
  const inHead = tools.filter((tool) => tool.allowed && headLazy(head, tool));
  const names = inHead.filter((tool) => !off.has(tool.name)).map((tool) => tool.name);
  if (!names.length && !unseen.length) return { v: 1, lazy: [], direct: head.direct, hint: "", outside: false, voice: [], tag: ruleTag() };
  // What the lazy tools say of themselves that stays in the head (decision 13): the line that outside content is data, and
  // their lines for a spoken turn. From what they said when a chat last registered them, so that it is said from the first
  // request and a lazy tool that registers late adds nothing to the prompt. One no chat has registered yet adds its own
  // when it does (see keepHead in pi/sdk-client.ts): the one change of the head left, and only for a tool new to the portal.
  const said = new Map(knownTools().map((tool) => [tool.name, tool]));
  // Every tool that is lazy in the head, switched off now or not: one that is off at the start and switched on later says
  // its line then, and the head must not change under the chat for a tool the model is not even shown.
  const lazyTools = inHead.map((tool) => said.get(tool.name));
  const voice = [...new Set(lazyTools.flatMap((tool) => tool?.voice ?? []))];
  const given = toolGroupNames();
  // The hint names a server's tools without pi's mcp prefix. Only a tail that find resolves to this tool is shown short.
  // An unseen server can register a tool with any tail after this head is frozen, so while one is unseen every MCP name stays full.
  const tailOf = (name: string): string | undefined => {
    const server = said.get(name)?.mcp;
    return mcpToolTail(name, server ? mcpNamespace(server) : undefined);
  };
  const candidates = tools.map((tool) => ({ name: tool.name, tail: tailOf(tool.name) }));
  // Mirror find: exact full name, then a unique folded full name, then a unique folded MCP tail.
  const resolves = (name: string, asked: string): boolean => {
    const exact = candidates.find((tool) => tool.name === asked);
    if (exact) return exact.name === name;
    const folds = candidates.filter((tool) => foldedToolName(tool.name) === foldedToolName(asked));
    if (folds.length === 1) return folds[0].name === name;
    const tails = candidates.filter((tool) => tool.tail !== undefined && foldedToolName(tool.tail) === foldedToolName(asked));
    return tails.length === 1 && tails[0].name === name;
  };
  const short = (name: string): string => {
    if (unseen.length) return name;
    const tail = tailOf(name);
    return tail !== undefined && resolves(name, tail) ? tail : name;
  };
  const groups = [...lazySetLabels(names).map(({ label, tools }) => ({ label, tools: tools.map(short) })), ...unseen.map((server) => ({ label: given[server] ?? server, tools: [] as string[] }))];
  return { v: 1, ...head, hint: lazyHintOf(groups), outside: lazyTools.some((tool) => tool?.outside === true), voice, tag: ruleTag() };
}
