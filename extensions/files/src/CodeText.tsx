import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps } from "react";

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
 * The longest text shown in colour, in characters. Colouring takes about a tenth of a millisecond a line, and is done
 * again each time typing pauses: past this a longer one would hold the page up, so it is plain, in the same box.
 */
const COLOURED_LENGTH = 128 * 1024;

/**
 * A code file's text, coloured by its language, and still the text box it was:
 * the words are drawn by a coloured copy under the box, whose own letters are
 * clear, so what is typed, selected, copied and read out is the box's. The two
 * are laid out alike (font, size, line height, padding, wrapping) and scroll
 * together, as one, in the frame around them. A text too long to colour is the
 * box alone, scrolled on its own: the same box, so what is typed in it, where,
 * and what is in view are kept as it grows past that and back.
 */
export function CodeText({ value, language, className, ...box }: ComponentProps<"textarea"> & { value: string; language: string }) {
  const [coloured, setColoured] = useState<Coloured | null>(null);
  // Coloured once already: the first colouring is at once, the next only once typing pauses.
  const once = useRef(false);
  const plain = value.length > COLOURED_LENGTH;
  useEffect(() => {
    if (plain) return;
    let live = true;
    const timer = setTimeout(
      () =>
        void import("./highlight")
          .then(async ({ loadLanguage, highlightLines }) => {
            await loadLanguage(language);
            if (!live) return;
            once.current = true;
            setColoured({ text: value, lines: highlightLines(value, language) });
          })
          // Not fetched (offline, or a newer build has replaced it): the text stays drawn plain, as it is until it is coloured.
          .catch(() => {}),
      once.current ? PAUSE_MS : 0,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [value, language, plain]);
  // The last line: a box shows an empty line after a text's last line break, and a block of text does not without one more.
  const html = useMemo(() => (plain ? "" : `${shownLines(value, coloured)}\n`), [value, coloured, plain]);
  // Which of the two scrolls the text, the frame or the box, changes with its length: the one that takes over is
  // scrolled as far into the text as the view was. That is the frame's scroll and the box's own (an edit scrolls the box
  // inside the frame to show where it was made, before the copy under it has grown with it), read before the switch:
  // after it, the one that no longer scrolls has lost its own.
  const frame = useRef<HTMLDivElement>(null);
  const textBox = useRef<HTMLTextAreaElement>(null);
  const wasPlain = useRef(plain);
  const intoText = wasPlain.current !== plain && frame.current && textBox.current ? frame.current.scrollTop + textBox.current.scrollTop : 0;
  useLayoutEffect(() => {
    if (wasPlain.current === plain) return;
    wasPlain.current = plain;
    (plain ? textBox : frame).current!.scrollTop = intoText;
  });
  const alike = "m-0 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words";
  return (
    <div ref={frame} className={`files-code min-h-0 flex-1 overflow-auto ${className ?? ""}`}>
      <div className="relative min-h-full">
        {!plain && <pre aria-hidden className={`${alike} pointer-events-none text-fg`} dangerouslySetInnerHTML={{ __html: html }} />}
        <textarea
          {...box}
          ref={textBox}
          value={value}
          className={`${alike} absolute inset-0 h-full w-full resize-none bg-transparent caret-fg outline-none ${plain ? "overflow-auto text-fg" : "overflow-hidden text-transparent"}`}
        />
      </div>
    </div>
  );
}
