import { memo, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { LuPin, LuPlus, LuPuzzle, LuSearch } from "react-icons/lu";
import { failedIn } from "../extensions/loader";
import { titleOf, type ChatProps, type Registered } from "../extensions/slots";
import { t } from "../i18n";
import { useLeaveRef } from "../motion";
import { activePins, matchPanels, pinnedPanels, pinPanel, PIN_LIMIT, PINS_ON_A_PHONE, recentPanels, rememberPanel } from "../panel-drawer";
import { useDismiss } from "../use-dismiss";
import { ErrorBoundary } from "./ErrorBoundary";

type Entry = Registered<"chat.panel">;
/** What an extension says of its panel's button in this chat (`useButton`). */
type Say = { hidden?: boolean; live?: boolean; title?: string };

/** How many of the panels opened last the drawer shows in its first row. */
const RECENT = 6;

/**
 * The chat header's way to its panels: one button, and under it a drawer of
 * every panel the installed extensions brought, with a search on top and the
 * panels opened from it last before the rest. A panel open already is marked
 * there, and choosing it closes it, as its own button in the header did.
 *
 * A panel can be pinned from its tile: it then has a button of its own in the
 * header, before the drawer's, as every panel had before there was a drawer.
 * No more than `PIN_LIMIT` are pinned, and a phone shows the first
 * `PINS_ON_A_PHONE` of them; the drawer lists all of them still.
 *
 * What an extension says of its panel's button (`useButton`, a hook) is still
 * asked for each panel while the chat is drawn, drawer open or shut: what the
 * hook keeps is kept, a hidden panel is not listed until it is open, and one at
 * work (`live`) puts its dot on this button while it is shut.
 */
export function PanelDrawer({
  entries,
  opened,
  chatId,
  propsOf,
  onToggle,
}: {
  entries: readonly Entry[];
  /** The keys of the panels open now. */
  opened: readonly string[];
  chatId: string;
  /** What a panel's `useButton` is given, each part the same object until it changes. */
  propsOf: (entry: Entry) => ChatProps;
  /** Opens a panel that is shut, closes one that is open (`open`), as its button did. */
  onToggle: (key: string, open: boolean) => void;
}) {
  const [says, setSays] = useState<Readonly<Record<string, Say>>>({});
  const onSay = useCallback(
    (key: string, say: Say | null) =>
      setSays((was) => {
        const old = was[key];
        if (!say) return old ? Object.fromEntries(Object.entries(was).filter(([k]) => k !== key)) : was;
        return old && old.hidden === say.hidden && old.live === say.live && old.title === say.title ? was : { ...was, [key]: say };
      }),
    [],
  );
  const [pins, setPins] = useState(pinnedPanels);
  // Its panel is there: its extension has said of it. One loading, failed or taken out is not, and its pin waits.
  const there = (key: string) => entries.some((entry) => entry.key === key && says[key]);
  // With a place in the header: the first four of those there. Pinned, on its tile and to be unpinned, is any the
  // person pinned, one waiting for a place too.
  const pinned = activePins(pins, there);
  const isPinned = (key: string) => pins.includes(key);
  const full = pinned.length >= PIN_LIMIT;
  // Shown, as its button was before the drawer: what its extension has said of, and not hidden unless open. One whose
  // hook failed said nothing.
  const shown = (entry: Entry) => Boolean(says[entry.key]) && (!says[entry.key].hidden || opened.includes(entry.key));
  // Listed in the drawer: those shown, and one pinned that its extension hides in this chat, so that it can be let go.
  const listed = entries.filter((entry) => shown(entry) || (says[entry.key] && isPinned(entry.key)));
  const live = listed.some((entry) => says[entry.key].live && !opened.includes(entry.key));
  const pin = (entry: Entry) => {
    const unpinning = isPinned(entry.key);
    setPins(pinPanel(entry.key, !unpinning, there));
    // Hidden here, its tile leaves the drawer with its pin: the focus goes to the search, not out of the drawer.
    if (unpinning && !shown(entry)) search.current?.focus();
  };

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [recents, setRecents] = useState(recentPanels);
  /** The tile the Tab key comes to in the drawer: the last one the focus was on. */
  const [current, setCurrent] = useState("");
  const [inSearch, setInSearch] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  // Shut, it goes as a picture of itself (see motion.ts).
  const popRef = useLeaveRef<HTMLDivElement>("menu", pop);
  const search = useRef<HTMLInputElement>(null);
  const popId = useId();
  useDismiss(open, [pop, button], () => setOpen(false), button);

  const show = () => {
    setQuery("");
    setCurrent("");
    // Another tab may have opened or pinned one since.
    setRecents(recentPanels());
    setPins(pinnedPanels());
    setOpen(true);
  };
  useEffect(() => {
    if (open) search.current?.focus();
  }, [open]);

  const searching = query.trim() !== "";
  const found = matchPanels(listed, query, titleOf);
  const recent = searching ? [] : recents.flatMap((key) => listed.filter((entry) => entry.key === key)).slice(0, RECENT);
  const ids = [...recent.map((entry) => `r:${entry.key}`), ...found.map((entry) => `a:${entry.key}`)];
  const roving = ids.includes(current) ? current : ids[0];

  const choose = (entry: Entry) => {
    const was = opened.includes(entry.key);
    if (!was) setRecents(rememberPanel(entry.key));
    setOpen(false);
    button.current?.focus();
    onToggle(entry.key, was);
  };

  const tiles = () => Array.from(pop.current?.querySelectorAll<HTMLElement>("[data-tile]") ?? []);
  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      tiles()[0]?.focus();
    } else if (e.key === "Enter" && !e.nativeEvent.isComposing && searching) {
      // The first of what was found, which the drawer marks while the search has the focus.
      e.preventDefault();
      if (found[0]) choose(found[0]);
    }
  };
  const onTileKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const from = e.target as HTMLElement;
    if (!from.matches("[data-tile]")) return;
    const all = tiles();
    const at = all.indexOf(from);
    const go = (to: HTMLElement | null | undefined) => {
      e.preventDefault();
      to?.focus();
    };
    if (e.key === "ArrowRight") go(all[at + 1]);
    else if (e.key === "ArrowLeft") go(all[at - 1]);
    else if (e.key === "ArrowDown") go(rowNext(all, from, 1));
    // From the first row, back to the search.
    else if (e.key === "ArrowUp") go(rowNext(all, from, -1) ?? search.current);
    else if (e.key === "Home") go(all[0]);
    else if (e.key === "End") go(all[all.length - 1]);
    // Typing goes on in the search, where it lands.
    else if ((e.key.length === 1 && e.key !== " " && !e.ctrlKey && !e.metaKey && !e.altKey) || e.key === "Backspace") search.current?.focus();
  };

  const tile = (entry: Entry, id: string, first: boolean) => {
    const name = titleOf(entry);
    const isOpen = opened.includes(entry.key);
    const say = says[entry.key];
    const icon = <PanelIcon entry={entry} chatId={chatId} />;
    const mark = (
      <span
        className={`relative grid h-9 w-9 shrink-0 place-items-center rounded-xl border transition [&>svg]:h-4 [&>svg]:w-4 ${
          isOpen ? "border-accent/40 bg-accent/10 text-accent" : "border-line bg-raised text-fg-muted group-hover:text-fg"
        }`}
      >
        {icon}
        {say.live && !isOpen && <i className="header-live-dot" aria-hidden />}
      </span>
    );
    const common = {
      type: "button" as const,
      id: `${popId}-${id}`,
      "data-tile": "",
      tabIndex: id === roving ? 0 : -1,
      "aria-label": name,
      "aria-pressed": isOpen,
      title: isOpen ? t("Hide {panel}", { panel: name }) : say.title ?? name,
      onClick: () => choose(entry),
      onFocus: () => setCurrent(id),
    };
    // What Enter in the search opens: marked while the search has the focus.
    const marked = first && inSearch ? "bg-fg/[0.07] ring-1 ring-inset ring-accent/40" : "";
    if (id.startsWith("r:")) {
      return (
        <button key={id} {...common} className={`panel-drawer-tile group rounded-xl p-1 transition hover:bg-fg/5 focus-visible:bg-fg/[0.07] ${marked}`}>
          {mark}
        </button>
      );
    }
    // Its pin: shown on a pinned tile, and on the others where the pointer or the focus is, or always on a touch screen.
    // At the limit, one not pinned says why it cannot be, and does nothing.
    const pinnedHere = isPinned(entry.key);
    const refused = full && !pinnedHere;
    return (
      <div key={id} className="group/tile relative min-w-0">
        <button
          {...common}
          className={`panel-drawer-tile group flex w-full min-w-0 flex-col items-center gap-1 rounded-xl px-1 pb-1.5 pt-2 text-center transition hover:bg-fg/5 focus-visible:bg-fg/[0.07] ${marked}`}
        >
          {mark}
          <span className={`line-clamp-2 w-full break-words text-[11px] leading-tight ${isOpen ? "text-accent" : "text-fg-muted group-hover:text-fg"}`}>{name}</span>
        </button>
        <button
          type="button"
          tabIndex={id === roving ? 0 : -1}
          aria-label={pinnedHere ? t("Unpin {panel} from the header", { panel: name }) : t("Pin {panel} to the header", { panel: name })}
          aria-pressed={pinnedHere}
          aria-disabled={refused || undefined}
          title={refused ? t("Unpin one to pin another") : pinnedHere ? t("Unpin from the header") : t("Pin to the header")}
          onClick={() => !refused && pin(entry)}
          className={`panel-pin absolute right-1 top-1 grid h-5 w-5 place-items-center rounded-md transition [&>svg]:h-3 [&>svg]:w-3 ${
            pinnedHere
              ? "text-accent hover:bg-fg/10"
              : `opacity-0 group-focus-within/tile:opacity-100 group-hover/tile:opacity-100 [@media(hover:none)]:opacity-100 ${refused ? "cursor-not-allowed text-fg-faint" : "text-fg-subtle hover:bg-fg/10 hover:text-fg"}`
          }`}
        >
          <LuPin aria-hidden className={pinnedHere ? "fill-current" : ""} />
        </button>
      </div>
    );
  };

  return (
    <>
      {entries.map((entry) => (
        // What it says is its own to say: one whose say fails is left out, and the header stays.
        <ErrorBoundary key={entry.key} resetKey={`${entry.key}:${chatId}`} fallback={() => null} onError={failedIn(entry.extension)}>
          <Asker key={chatId} entry={entry} onSay={onSay} {...propsOf(entry)} />
        </ErrorBoundary>
      ))}
      {/* The pinned panels' own buttons, in the order they were pinned, as each panel had one before the drawer. */}
      {pinned.flatMap((key) => listed.filter((entry) => entry.key === key && shown(entry))).map((entry, at) => {
        const name = titleOf(entry);
        const isOpen = opened.includes(entry.key);
        const say = says[entry.key];
        return (
          <button
            key={entry.key}
            type="button"
            data-pinned=""
            onClick={() => onToggle(entry.key, isOpen)}
            aria-label={name}
            aria-expanded={isOpen}
            title={isOpen ? t("Hide {panel}", { panel: name }) : say.title ?? name}
            className={`panel-toggle relative rounded-lg border px-2 py-1 text-xs transition [&>svg]:h-3.5 [&>svg]:w-3.5 ${at >= PINS_ON_A_PHONE ? "max-md:hidden" : ""} ${
              isOpen ? "is-open border-accent/40 bg-accent/10 text-accent" : "border-line text-fg-muted hover:bg-fg/5 hover:text-fg"
            }`}
          >
            <PanelIcon entry={entry} chatId={chatId} />
            {say.live && !isOpen && <i className="header-live-dot" aria-hidden />}
          </button>
        );
      })}
      {listed.length > 0 && (
        <div className="relative">
          <button
            ref={button}
            type="button"
            onClick={() => (open ? setOpen(false) : show())}
            onKeyDown={(e) => {
              if (!open && e.key === "ArrowDown") {
                e.preventDefault();
                show();
              }
            }}
            aria-label={t("Panels")}
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-controls={open ? popId : undefined}
            title={t("Open a panel")}
            className={`panel-drawer-button panel-toggle relative rounded-lg border px-2 py-1 text-xs transition [&>svg]:h-3.5 [&>svg]:w-3.5 ${
              open ? "border-line bg-fg/10 text-fg" : "border-line text-fg-muted hover:bg-fg/5 hover:text-fg"
            }`}
          >
            <LuPlus aria-hidden className={`transition-transform ${open ? "rotate-45" : ""}`} />
            {live && !open && <i className="header-live-dot" aria-hidden />}
          </button>
          {open && (
            <div
              ref={popRef}
              id={popId}
              role="dialog"
              aria-label={t("Panels")}
              onFocus={(e) => setInSearch(e.target === search.current)}
              onBlur={(e) => {
                // Away from the drawer with the Tab key, or anywhere else: it shuts.
                if (e.target === search.current) setInSearch(false);
                const to = e.relatedTarget as Node | null;
                if (to && !pop.current?.contains(to) && to !== button.current) setOpen(false);
              }}
              className="panel-drawer float-in-down absolute right-0 top-full z-30 mt-2 flex w-80 max-w-[calc(100vw-1.5rem)] flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-pop"
            >
              <div className="border-b border-line p-2">
                <div className="relative">
                  <LuSearch aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-faint" />
                  <input
                    ref={search}
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={onSearchKey}
                    placeholder={t("Search panels…")}
                    aria-label={t("Search panels")}
                    aria-controls={`${popId}-list`}
                    autoComplete="off"
                    spellCheck={false}
                    className="w-full rounded-lg border border-line bg-raised/60 py-1.5 pl-8 pr-2 text-sm outline-none placeholder:text-fg-faint focus:border-accent/60"
                  />
                </div>
                {/* Under the search, where it is seen however far the list is scrolled. */}
                {full && (
                  <p role="status" className="px-1 pt-1.5 text-[11px] text-fg-subtle">
                    {t("{count} of {limit} pinned. Unpin one to pin another.", { count: pinned.length, limit: PIN_LIMIT })}
                  </p>
                )}
              </div>
              <div id={`${popId}-list`} onKeyDown={onTileKey} className="max-h-[min(24rem,60vh)] overflow-y-auto overscroll-contain p-2">
                {recent.length > 0 && (
                  <section aria-label={t("Recents")} className="mb-1 border-b border-line pb-2">
                    <p className="px-1 pb-1 text-[10px] font-semibold uppercase tracking-wider text-fg-faint">{t("Recents")}</p>
                    <div className="flex flex-wrap gap-0.5">{recent.map((entry) => tile(entry, `r:${entry.key}`, false))}</div>
                  </section>
                )}
                {found.length > 0 ? (
                  <section aria-label={searching ? undefined : t("All panels")}>
                    {!searching && <p className="px-1 pb-1 pt-1 text-[10px] font-semibold uppercase tracking-wider text-fg-faint">{t("All panels")}</p>}
                    <div className="grid grid-cols-3 gap-0.5">{found.map((entry, at) => tile(entry, `a:${entry.key}`, searching && at === 0))}</div>
                  </section>
                ) : (
                  <p role="status" className="px-2 py-4 text-center text-xs text-fg-subtle">
                    {t("Nothing matches “{query}”.", { query: query.trim() })}
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
}

/**
 * Asks an extension how its panel's button is in this chat (`useButton`) and
 * passes it on: a part of its own, so that the hook is asked when something of
 * it changes, not each time the chat is drawn. Gone, or failed, it takes what
 * it said with it.
 */
const Asker = memo(function Asker({ entry, onSay, ...props }: ChatProps & { entry: Entry; onSay: (key: string, say: Say | null) => void }) {
  const { hidden, live, title } = entry.useButton?.(props) ?? {};
  useLayoutEffect(() => onSay(entry.key, { hidden, live, title }), [entry.key, hidden, live, title, onSay]);
  useLayoutEffect(() => () => onSay(entry.key, null), [entry.key, onSay]);
  return null;
});

/**
 * A panel's icon, drawn on its own as its button once was: one that fails to
 * draw is the puzzle piece of a panel with no icon, and the header and the
 * drawer stay.
 */
function PanelIcon({ entry, chatId }: { entry: Entry; chatId: string }) {
  if (!entry.icon) return <LuPuzzle />;
  return (
    <ErrorBoundary resetKey={`${entry.key}:${chatId}`} fallback={() => <LuPuzzle />} onError={failedIn(entry.extension)}>
      <entry.icon />
    </ErrorBoundary>
  );
}

/**
 * The tile in the next row down (1) or up (-1) from `from`, the one nearest it
 * across; none where `from` is in the last row that way. The rows are as the
 * drawer lays them out, however many tiles a row of it holds.
 */
function rowNext(all: HTMLElement[], from: HTMLElement, way: 1 | -1): HTMLElement | undefined {
  const at = from.getBoundingClientRect();
  const middle = (box: DOMRect) => box.left + box.width / 2;
  const there = all
    .filter((el) => el !== from)
    .map((el) => ({ el, box: el.getBoundingClientRect() }))
    .filter(({ box }) => (way > 0 ? box.top >= at.bottom - 1 : box.bottom <= at.top + 1));
  if (!there.length) return undefined;
  const row = way > 0 ? Math.min(...there.map(({ box }) => box.top)) : Math.max(...there.map(({ box }) => box.top));
  return there
    .filter(({ box }) => Math.abs(box.top - row) < 2)
    .reduce((best, one) => (Math.abs(middle(one.box) - middle(at)) < Math.abs(middle(best.box) - middle(at)) ? one : best)).el;
}
