/** A piece of what the person wrote: text as they typed it, or a fenced code block, fences and all. */
export type SaidPart = { code: boolean; text: string };

/** A line that opens a fence: up to three spaces, then three or more backticks or tildes (CommonMark). */
const OPEN = /^ {0,3}(`{3,}|~{3,})/;

/**
 * What the person wrote, cut where each fenced code block starts and ends. Only
 * the fences are read: the text around them is kept exactly as it was typed,
 * not taken for markdown. A fence is closed by a line of the same character, at
 * least as long, and nothing after it; one left open runs to the end, as it
 * does in markdown. The blank lines around a block are left out of the text
 * beside it, as the block is spaced on its own.
 */
export function splitFences(text: string): SaidPart[] {
  const parts: SaidPart[] = [];
  let lines: string[] = [];
  let fence: string | undefined;
  const flush = (code: boolean) => {
    const piece = code ? lines.join("\n") : lines.join("\n").replace(/^\n+|\n+$/g, "");
    if (piece) parts.push({ code, text: piece });
    lines = [];
  };
  for (const line of text.split("\n")) {
    if (fence === undefined) {
      const open = OPEN.exec(line);
      // The words after a fence of backticks may not hold a backtick: "```js" opens one, "```a`b" is text.
      if (open && !(open[1][0] === "`" && line.slice(open[0].length).includes("`"))) {
        flush(false);
        fence = open[1];
      }
      lines.push(line);
    } else {
      lines.push(line);
      if (new RegExp(`^ {0,3}\\${fence[0]}{${fence.length},}\\s*$`).test(line)) {
        flush(true);
        fence = undefined;
      }
    }
  }
  flush(fence !== undefined);
  return parts;
}

/**
 * A piece of text cut where each code span starts and ends: a run of backticks up to the next run of the same length
 * (CommonMark), so that two backticks can hold one. A run with no match is text. A span that starts and ends with a
 * space, and holds more than spaces, loses one at each end, so that "`` `a` ``" shows "`a`".
 */
export function splitInlineCode(text: string): SaidPart[] {
  // Every run of backticks, whole (one is never next to another), and for each the next run of its length, if any.
  const runs = [...text.matchAll(/`+/g)].map((m) => ({ at: m.index, length: m[0].length }));
  const next: number[] = [];
  const seen = new Map<number, number>();
  for (let i = runs.length - 1; i >= 0; i--) {
    next[i] = seen.get(runs[i].length) ?? -1;
    seen.set(runs[i].length, i);
  }
  const parts: SaidPart[] = [];
  let at = 0;
  for (let i = 0; i < runs.length; i++) {
    const close = next[i];
    if (close < 0) continue;
    const open = runs[i];
    if (open.at > at) parts.push({ code: false, text: text.slice(at, open.at) });
    const body = text.slice(open.at + open.length, runs[close].at);
    parts.push({ code: true, text: /^ [\s\S]* $/.test(body) && body.trim() ? body.slice(1, -1) : body });
    at = runs[close].at + runs[close].length;
    i = close;
  }
  if (at < text.length) parts.push({ code: false, text: text.slice(at) });
  return parts;
}
