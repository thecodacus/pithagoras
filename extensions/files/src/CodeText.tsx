import { useEffect, useMemo, useRef, useState, type ComponentProps } from "react";

/** The colours of a text as it was when they were worked out: one line of HTML for each of its lines. */
type Coloured = { text: string; lines: string[] };

const escape = (line: string) => line.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * The text's lines as HTML, coloured as far as the colours worked out last still
 * fit it: the lines before and after the ones changed since keep theirs, and the
 * changed ones are drawn plain until the next colouring.
 */
function shownLines(text: string, coloured: Coloured | null): string {
  const lines = text.split("\n");
  if (!coloured) return lines.map(escape).join("\n");
  const was = coloured.text.split("\n");
  let head = 0;
  while (head < lines.length && head < was.length && lines[head] === was[head]) head++;
  let tail = 0;
  while (tail < lines.length - head && tail < was.length - head && lines[lines.length - 1 - tail] === was[was.length - 1 - tail]) tail++;
  return [
    ...coloured.lines.slice(0, head),
    ...lines.slice(head, lines.length - tail).map(escape),
    ...coloured.lines.slice(coloured.lines.length - tail),
  ].join("\n");
}

/** How long typing has to pause before the text is coloured again: colouring a long file takes a moment. */
const PAUSE_MS = 150;

/**
 * A code file's text, coloured by its language, and still the text box it was:
 * the words are drawn by a coloured copy under the box, whose own letters are
 * clear, so what is typed, selected, copied and read out is the box's. The two
 * are laid out alike (font, size, line height, padding, wrapping) and scroll
 * together, as one, in the frame around them.
 */
export function CodeText({ value, language, className, ...box }: ComponentProps<"textarea"> & { value: string; language: string }) {
  const [coloured, setColoured] = useState<Coloured | null>(null);
  // Coloured once already: the first colouring is at once, the next only once typing pauses.
  const once = useRef(false);
  useEffect(() => {
    let live = true;
    const timer = setTimeout(
      () =>
        void import("./highlight").then(async ({ loadLanguage, highlightLines }) => {
          await loadLanguage(language);
          if (!live) return;
          once.current = true;
          setColoured({ text: value, lines: highlightLines(value, language) });
        }),
      once.current ? PAUSE_MS : 0,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [value, language]);
  // The last line: a box shows an empty line after a text's last line break, and a block of text does not without one more.
  const html = useMemo(() => `${shownLines(value, coloured)}\n`, [value, coloured]);
  const alike = "m-0 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words";
  return (
    <div className={`files-code min-h-0 flex-1 overflow-auto ${className ?? ""}`}>
      <div className="relative min-h-full">
        <pre aria-hidden className={`${alike} pointer-events-none text-fg`} dangerouslySetInnerHTML={{ __html: html }} />
        <textarea
          {...box}
          value={value}
          className={`${alike} absolute inset-0 h-full w-full resize-none overflow-hidden bg-transparent text-transparent caret-fg outline-none`}
        />
      </div>
    </div>
  );
}
