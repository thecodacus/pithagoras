import { useEffect, useRef, useState } from "react";
import { api, type ChatFolder, type Session } from "../api";
import { ownerKeyOf, ownerName, type Places } from "../session-folders";
import { t } from "../i18n";
import { Modal } from "./Modal";

/**
 * Gathering a chat in one of the folders of the home or the project it works
 * in (see session-folders): the owner's root, the folders there are, or a new
 * one made here. Picking one gathers it at once — the chat keeps working where
 * it was made to, only its place in the list changes — and so does making one.
 */
export function MoveFolderDialog({
  session,
  places,
  onClose,
  onMove,
  onFolderCreated,
}: {
  session: Session;
  places: Places;
  onClose: () => void;
  /** Gathers the chat in `folder` (null for none), and says whether it took. */
  onMove: (id: string, folder: string | null) => Promise<void>;
  /** Puts a folder made here in the places at once, so the moved chat is gathered in it without waiting for a reload. */
  onFolderCreated: (folder: ChatFolder) => void;
}) {
  const owner = ownerKeyOf(session, places);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // A folder made here whose move did not take: it is on the server, so asking
  // again makes only the move, not the folder a second time.
  const [made, setMade] = useState<ChatFolder | null>(null);
  // An async completion belongs to this dialog instance, not to a newer one
  // opened after this one was closed.
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // A chat in neither (Elsewhere) has no folders to be gathered in; its row offers no move.
  if (!owner) return null;
  const folders = (places.folders ?? []).filter((f) => f.owner === owner);
  const current = session.folder ?? null;

  const pick = async (folder: string | null) => {
    if (busy || folder === current) return;
    setBusy(true);
    setErr(null);
    try {
      await onMove(session.id, folder);
      if (alive.current) onClose();
    } catch (e) {
      if (!alive.current) return;
      setErr((e as Error).message);
      setBusy(false);
    }
  };

  const create = async () => {
    const n = name.trim();
    if (!n || busy) return;
    setBusy(true);
    setErr(null);
    try {
      // The folder made before whose move failed is made once; another name is a folder of its own.
      const folder = made && made.owner === owner && made.name.toLowerCase() === n.toLowerCase() ? made : await api.createChatFolder(owner, n);
      setMade(folder);
      onFolderCreated(folder);
      await onMove(session.id, folder.id);
      if (alive.current) onClose();
    } catch (e) {
      if (!alive.current) return;
      setErr((e as Error).message);
      setBusy(false);
    }
  };

  const row = "flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-fg-muted hover:bg-fg/5 hover:text-fg";
  return (
    <Modal
      title={t("Move “{name}” to a folder", { name: session.title })}
      subtitle={t("In {owner}", { owner: ownerName(owner, places) })}
      onClose={onClose}
      unsaved={name.trim() !== ""}
    >
      <div role="radiogroup" aria-label={t("Folder")} className="space-y-0.5">
        <label className={row}>
          <input type="radio" name="chat-folder" className="accent-accent" checked={current === null} onChange={() => void pick(null)} disabled={busy} />
          <span>{t("No folder")}</span>
        </label>
        {folders.map((f) => (
          <label key={f.id} className={row}>
            <input type="radio" name="chat-folder" className="accent-accent" checked={current === f.id} onChange={() => void pick(f.id)} disabled={busy} />
            <span className="truncate">{f.name}</span>
          </label>
        ))}
      </div>
      <div className="mt-4 border-t border-line pt-3">
        <label htmlFor="new-chat-folder" className="mb-1 block text-xs font-medium uppercase tracking-wider text-fg-faint">
          {t("New folder")}
        </label>
        <div className="flex gap-2">
          <input
            id="new-chat-folder"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void create()}
            placeholder={t("Folder name")}
            aria-label={t("Folder name")}
            disabled={busy}
            className="min-w-0 flex-1 rounded-lg border border-line bg-raised/60 px-2.5 py-1.5 text-sm outline-none placeholder:text-fg-faint focus:border-accent/60 disabled:opacity-50"
          />
          <button
            type="button"
            onClick={() => void create()}
            disabled={busy || !name.trim()}
            className="shrink-0 rounded-lg border border-line px-3 py-1.5 text-sm text-fg-muted hover:bg-fg/5 hover:text-fg disabled:opacity-50"
          >
            {t("Create")}
          </button>
        </div>
      </div>
      {err && (
        <p role="alert" className="mt-3 text-xs text-danger">
          {err}
        </p>
      )}
    </Modal>
  );
}
