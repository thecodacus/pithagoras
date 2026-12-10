import { useEffect, useRef, useState } from "react";
import { LuRefreshCw, LuTriangleAlert } from "react-icons/lu";
import { local, portal, t, tp, tx } from "../portal";
import { api, type ImageProviderPatch, type ImageProviderView, type VideosFeaturePatch } from "./api";
import { ModelPicker } from "./ModelPicker";
import { mediaChanged } from "./changes";
import { MAX_SIZE, TIMEOUT_SECONDS } from "../server/image-settings";
import { VIDEO_LIMITS, VIDEO_TIMEOUT_SECONDS } from "../server/video-settings";

/**
 * The settings of the two endpoints, each a section of Media's page in Settings
 * that opens and closes, with its switches in view either way: the image model
 * behind making and changing pictures, and the video model behind making
 * videos. What the agent gets of them is the server half's to say from these.
 */

/**
 * A section's first read. Until it has come there is nothing to show, so a failure
 * is said where the section would be, with a way to try again; a banner over a
 * section that spins on forever said it too quietly.
 */
function useFirstRead<T>(read: () => Promise<T>) {
  const [value, setValue] = useState<T | null>(null);
  const [failed, setFailed] = useState<Error | null>(null);
  const retry = () =>
    read().then(
      (v) => {
        setFailed(null);
        setValue(v);
      },
      (e: Error) => setFailed(e),
    );
  useEffect(() => {
    void retry();
  }, []);
  return [value, setValue, failed, retry] as const;
}

/** What a switch did to the chats that are open. */
function reloadNote(waiting: number): string {
  return waiting
    ? tp(waiting, "Idle chats have it now; one busy chat has it from its next step.", "Idle chats have it now; {n} busy chats have it from their next step.")
    : t("Chats have it from now on.");
}

/** The form's copy of an image provider's settings, before they are saved: the name, address and key, and the model
 * and size of each of its capabilities. The switches and the model lists are saved as they are changed, not here. */
interface ProviderDraft {
  id: string;
  name: string;
  baseUrl: string;
  /** Typed anew; empty keeps the one saved. */
  apiKey: string;
  generateModel: string;
  generateSize: string;
  editModel: string;
  /** As typed: "2048x2048", or empty for no limit. */
  editMaxSize: string;
  /** Only just added with nothing in it: Discard takes the record away again instead of leaving it. */
  fresh?: boolean;
}

/** What the server takes as a time limit, in seconds. */
const TIMEOUT = TIMEOUT_SECONDS;
/** Empty is the default, as it is for the model and the size: it takes a saved limit away. */
const timeoutOk = (typed: string, limits: { min: number; max: number } = TIMEOUT) => typed.trim() === "" || (/^\d+$/.test(typed.trim()) && Number(typed) >= limits.min && Number(typed) <= limits.max);

/** What the server takes as a maximum size: empty is none. */
const maxSizeOk = (typed: string) => typed.trim() === "" || MAX_SIZE.test(typed.trim());

const originOf = (address: string): string => {
  try {
    return new URL(address).origin;
  } catch {
    return "";
  }
};

/** The host of an address, for a summary: what a person knows a server by. */
const hostOf = (address: string): string => {
  try {
    return new URL(address).host;
  } catch {
    return address;
  }
};

/** Kept under the name it had while Media was the portal's own, so that each section opens as it did. */
const OPEN_KEY = "pithagoras.settings.media-open";

/**
 * Whether the section of a model is open: the person's last choice, kept in this browser, else open while the model
 * is not set up. Which of the two was decided when its settings were first read, so that saving the address does not
 * close the section under the hand. `setUp` is undefined until they are read; `locked` keeps it open.
 */
function useSectionOpen(id: "image" | "video", setUp: boolean | undefined, locked: boolean): [boolean, () => void] {
  const [picked, setPicked] = useState<boolean | null>(() => {
    try {
      const kept = JSON.parse(local.get(OPEN_KEY) ?? "{}")[id];
      return typeof kept === "boolean" ? kept : null;
    } catch {
      return null;
    }
  });
  const first = useRef<boolean | undefined>(undefined);
  if (first.current === undefined && setUp !== undefined) first.current = !setUp;
  const open = locked || (picked ?? first.current ?? true);
  const toggle = () => {
    const next = !open;
    setPicked(next);
    try {
      local.set(OPEN_KEY, JSON.stringify({ ...JSON.parse(local.get(OPEN_KEY) ?? "{}"), [id]: next }));
    } catch {
      // Not remembered, but the section works.
    }
  };
  return [open, toggle];
}

/**
 * A model's section while its settings are being read, or could not be. Not a section a search can name: one that
 * does would be found and lit up here, and the section that replaces it would be neither.
 */
function ModelPending({ title, failed, onRetry }: { title: string; failed: Error | null; onRetry: () => unknown }) {
  const { ui } = portal;
  return (
    <div className="mb-7">
      <p className="text-xs font-semibold uppercase tracking-wider text-fg-subtle">{title}</p>
      <div className="mt-2.5">{failed ? <ui.LoadFailed error={failed} onRetry={onRetry} /> : <p className="flex items-center gap-2 text-sm text-fg-subtle"><LuRefreshCw className="h-3.5 w-3.5 animate-spin" /> {t("Loading…")}</p>}</div>
    </div>
  );
}

export function ImagesAddon({ onError }: { onError: (e: string) => void }) {
  const { ui } = portal;
  const { input: inputCls, primary: primaryCls } = ui.classes;
  // Its own, apart from the video endpoint's: one that cannot be read is not the other's to wait on.
  const [images, setImages, failed, retry] = useFirstRead(() => api.imagesFeature().then((r) => r.images));
  // The provider being edited, and the copy of its settings before they are saved. Only one at a time.
  const [draft, setDraft] = useState<ProviderDraft | null>(null);
  // The one time limit of the add-on, as typed before it is saved.
  const [timeoutDraft, setTimeoutDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Saving the time limit is its own: it does not keep the endpoints from being added to or changed while it is on
  // the way, and a click on Add is not lost to it.
  const [timeoutBusy, setTimeoutBusy] = useState(false);
  // Said in the language shown, whenever it is drawn.
  const [note, setNote] = useState<(() => string) | null>(null);
  // What is changed here and not saved is in no other place.
  ui.useUnsavedDraft(!!draft || (timeoutDraft !== null && timeoutDraft !== String(images?.timeoutSeconds)));
  const [open, toggle] = useSectionOpen("image", images ? images.providers.length > 0 : undefined, !!draft);
  // The models each provider lists, for the model menus: asked of the provider when it has a saved address, and by
  // the button beside the model, which asks of the address typed there. What is added by name and what is hidden is
  // kept in the provider itself, not here. Each result is kept with the address it was found at and is shown only
  // while the form still asks of that address: a result for a discarded or moved address is not the saved one's.
  const [detected, setDetected] = useState<Record<string, { asked: string; models: string[] } | null>>({});
  const [detecting, setDetecting] = useState<Record<string, boolean>>({});
  const [detectError, setDetectError] = useState<Record<string, { asked: string; message: string } | null>>({});
  const detectSeq = useRef<Record<string, number>>({});
  /** Asks of the address a provider is saved at — what the effect does when that address changes. */
  const askSaved = (p: ImageProviderView) => {
    if (p.baseUrl) void detect(p.id, "", p.baseUrl);
    else setDetected((prev) => ({ ...prev, [p.id]: { asked: "", models: [] } }));
  };
  const detect = async (id: string, typed: string, saved: string) => {
    const seq = (detectSeq.current[id] ?? 0) + 1;
    detectSeq.current[id] = seq;
    // The address the endpoint is asked of: what is in the field, or the provider's own when the field was emptied.
    const asked = typed.trim() || saved;
    setDetecting((d) => ({ ...d, [id]: true }));
    setDetectError((e) => ({ ...e, [id]: null }));
    try {
      const { models } = await api.imageModels("generate", typed.trim() || undefined, id);
      if (detectSeq.current[id] === seq) setDetected((prev) => ({ ...prev, [id]: { asked, models } }));
    } catch (e) {
      if (detectSeq.current[id] === seq) setDetectError((prev) => ({ ...prev, [id]: { asked, message: (e as Error).message } }));
    } finally {
      if (detectSeq.current[id] === seq) setDetecting((d) => ({ ...d, [id]: false }));
    }
  };
  // Asked as soon as a provider has a saved address, and again when it moves: the models are the endpoint's, so the
  // address is what they belong to. One emptied has none: its list is taken away.
  const autoAsked = useRef<Record<string, string>>({});
  useEffect(() => {
    if (!open || !images) return;
    for (const p of images.providers) {
      if (p.baseUrl !== autoAsked.current[p.id]) {
        autoAsked.current[p.id] = p.baseUrl;
        askSaved(p);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, images]);

  if (!images) return <ModelPending title={t("Image model")} failed={failed} onRetry={retry} />;

  const active = images.providers.find((p) => p.id === images.activeId);
  // The copy of a provider's settings before they are saved: the one being edited, else the provider's own.
  const draftFor = (p: ImageProviderView): ProviderDraft =>
    draft && draft.id === p.id
      ? draft
      : { id: p.id, name: p.name, baseUrl: p.baseUrl, apiKey: "", generateModel: p.generate.model, generateSize: p.generate.size, editModel: p.edit.model, editMaxSize: p.edit.maxSize };
  const editDraft = (p: ImageProviderView, patch: Partial<ProviderDraft>) => setDraft({ ...draftFor(p), ...patch });
  // The address a provider's form asks of: what is in its field, or its saved address when that was emptied. A
  // detection or an error is shown only while the form still asks of the address they were found at.
  const askedOf = (p: ImageProviderView) => draftFor(p).baseUrl.trim() || p.baseUrl;
  const modelsFor = (p: ImageProviderView) => {
    const found = detected[p.id];
    return found && found.asked === askedOf(p) ? found.models : [];
  };
  const errorFor = (p: ImageProviderView) => {
    const failed = detectError[p.id];
    return failed && failed.asked === askedOf(p) ? failed.message : null;
  };

  /** Saves a change to a provider and takes what the server has; the key typed is not shown again. */
  const change = async (id: string, patch: ImageProviderPatch, clearDraft = false) => {
    setBusy(true);
    setNote(null);
    try {
      const { images: saved, changed, waiting } = await api.updateImageProvider(id, patch);
      setImages(saved);
      // A saved or removed key is what the endpoint is asked with from now on: what was found with the old one no
      // longer says, so the endpoint is asked again with the new one.
      if (patch.apiKey !== undefined) autoAsked.current[id] = "";
      if (clearDraft) setDraft(null);
      if (changed) setNote(() => () => reloadNote(waiting));
      // The Media page is in the sidebar while there is an endpoint to make pictures with.
      mediaChanged();
      return true;
    } catch (e) {
      onError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const addProvider = async () => {
    setBusy(true);
    setNote(null);
    try {
      const { images: saved, changed, waiting } = await api.addImageProvider({});
      setImages(saved);
      if (changed) setNote(() => () => reloadNote(waiting));
      mediaChanged();
      // The new provider is the one being edited, so its fields are there to fill in. It holds nothing yet: a Discard
      // before anything is saved takes the record away again, so an Add that was not filled in leaves nothing behind.
      const created = saved.providers[saved.providers.length - 1];
      if (created) setDraft({ id: created.id, name: "", baseUrl: "", apiKey: "", generateModel: "", generateSize: "", editModel: "", editMaxSize: "", fresh: true });
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const removeProvider = async (id: string) => {
    setBusy(true);
    setNote(null);
    try {
      const { images: saved, changed, waiting } = await api.removeImageProvider(id);
      setImages(saved);
      if (draft?.id === id) setDraft(null);
      if (changed) setNote(() => () => reloadNote(waiting));
      mediaChanged();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const makeActive = async (id: string) => {
    setBusy(true);
    setNote(null);
    try {
      const { images: saved, changed, waiting } = await api.setActiveImageProvider(id);
      setImages(saved);
      if (changed) setNote(() => () => reloadNote(waiting));
      mediaChanged();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const saveTimeout = async () => {
    if (timeoutDraft === null || !timeoutOk(timeoutDraft)) return;
    setTimeoutBusy(true);
    setNote(null);
    try {
      const { images: saved } = await api.setImageTimeout(timeoutDraft.trim() === "" ? null : Number(timeoutDraft));
      // Only the limit is this response's: an endpoint added while the save was on the way is newer than the
      // snapshot the response carries, and the snapshot must not take it back.
      setImages((prev) => (prev ? { ...prev, timeoutSeconds: saved.timeoutSeconds } : saved));
      setTimeoutDraft(null);
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setTimeoutBusy(false);
    }
  };

  const timeoutValue = timeoutDraft ?? String(images.timeoutSeconds);

  return (
    <ui.CollapsibleSection
      title={t("Image model")}
      hint={t("Making and changing pictures, on the Media page and for the agent.")}
      summary={draft ? t("Unsaved changes") : active ? [active.name || hostOf(active.baseUrl), active.generate.model].filter(Boolean).join(" · ") : t("Not set up")}
      open={open}
      onToggle={toggle}
      locked={!!draft}
      controls={
        <>
          {busy && (
            <p className="flex items-center gap-2 text-xs text-fg-subtle">
              <LuRefreshCw className="h-3.5 w-3.5 animate-spin" /> {t("Applying…")}
            </p>
          )}
          {note && !busy && <p role="status" className="text-xs text-fg-muted">{note()}</p>}
        </>
      }
    >
      {images.providers.length === 0 && (
        <p className="text-sm text-fg-subtle">{t("No image endpoint is set up. Add one to make and change pictures.")}</p>
      )}
      {images.providers.map((p) => {
        const form = draftFor(p);
        const isActive = images.activeId === p.id;
        const editing = draft?.id === p.id;
        // One draft is kept at a time: while it is open, another provider's fields are kept out of reach, so typing
        // into them cannot silently take the unsaved changes away.
        const lockedByOther = draft !== null && !editing;
        return (
          <ui.DetailsGroup
            key={p.id}
            title={form.name || hostOf(p.baseUrl) || t("The image endpoint")}
            summary={[isActive && t("In use"), p.generate.enabled && t("makes pictures"), p.edit.enabled && t("changes pictures")].filter(Boolean).join(" · ") || t("Not set up")}
            defaultOpen={isActive || editing}
          >
            <fieldset disabled={busy} className="space-y-3 p-3">
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="text-xs text-fg-muted">
                  {t("Name")}
                  <input value={form.name} onChange={(e) => editDraft(p, { name: e.target.value })} disabled={lockedByOther} placeholder={t("Shown in the menus")} spellCheck={false} autoComplete="off" className={`${inputCls} mt-1 text-xs`} />
                </label>
                <label className="text-xs text-fg-muted">
                  {t("API address")}
                  <input value={form.baseUrl} onChange={(e) => editDraft(p, { baseUrl: e.target.value })} disabled={lockedByOther} placeholder="https://images.example.com/v1" spellCheck={false} autoComplete="off" className={`${inputCls} mt-1 font-mono text-xs`} />
                </label>
                <label className="text-xs text-fg-muted sm:col-span-2">
                  {t("API key")}
                  <input type="password" value={form.apiKey} onChange={(e) => editDraft(p, { apiKey: e.target.value })} disabled={lockedByOther} placeholder={p.keySet ? t("saved — type to replace") : t("none needed for a local server")} autoComplete="off" className={`${inputCls} mt-1 text-xs`} />
                </label>
              </div>

              <ui.SwitchRow
                title={t("Make pictures")}
                detail={p.generate.enabled ? t("On: pictures are made on the Media page and by the agent.") : t("Off: no pictures are made.")}
                on={p.generate.enabled}
                onChange={(generateEnabled) => void change(p.id, { generateEnabled })}
                disabled={busy || editing}
                note={editing ? t("Save or discard the changes first.") : undefined}
              />
              {p.generate.enabled && (
                <div className="grid gap-2 sm:grid-cols-2">
                  {/* Not a label: the picker is a choice of its own. */}
                  <div className="text-xs text-fg-muted sm:col-span-2">
                    {t("Model")}
                    <div className="mt-1">
                      <ModelPicker
                        value={form.generateModel}
                        onChange={(generateModel) => editDraft(p, { generateModel })}
                        disabled={lockedByOther}
                        detected={modelsFor(p)}
                        custom={p.models}
                        hidden={p.hiddenModels}
                        onDetect={() => void detect(p.id, form.baseUrl, p.baseUrl)}
                        detecting={detecting[p.id] ?? false}
                        error={errorFor(p)}
                        onAdd={(name) => {
                          editDraft(p, { generateModel: name });
                          void change(p.id, { models: [...p.models, name] });
                        }}
                        onRemove={(name) => {
                          // A model taken away cannot stay the saved default of either switch: its default goes to
                          // none, in the form and in what is saved; the other switch's is kept.
                          const draftPatch: Partial<ProviderDraft> = {};
                          const patch: ImageProviderPatch = { models: p.models.filter((m) => m !== name) };
                          if (form.generateModel === name) draftPatch.generateModel = "";
                          if (form.editModel === name) draftPatch.editModel = "";
                          if (p.generate.model === name) patch.generateModel = "";
                          if (p.edit.model === name) patch.editModel = "";
                          if (Object.keys(draftPatch).length > 0) editDraft(p, draftPatch);
                          void change(p.id, patch);
                        }}
                        onRename={(from, to) => {
                          // A default that named the old name is given the new one, in the form and in what is saved;
                          // the other switch's default is kept unless it named the old one too.
                          const draftPatch: Partial<ProviderDraft> = {};
                          const patch: ImageProviderPatch = { models: p.models.map((m) => (m === from ? to : m)) };
                          if (form.generateModel === from) draftPatch.generateModel = to;
                          if (form.editModel === from) draftPatch.editModel = to;
                          if (p.generate.model === from) patch.generateModel = to;
                          if (p.edit.model === from) patch.editModel = to;
                          if (Object.keys(draftPatch).length > 0) editDraft(p, draftPatch);
                          void change(p.id, patch);
                        }}
                        onHide={(name) => void change(p.id, { hiddenModels: [...p.hiddenModels, name] })}
                        onUnhide={(name) => void change(p.id, { hiddenModels: p.hiddenModels.filter((m) => m !== name) })}
                      />
                    </div>
                  </div>
                  <label className="text-xs text-fg-muted">
                    {t("Picture size")}
                    <input value={form.generateSize} onChange={(e) => editDraft(p, { generateSize: e.target.value })} disabled={lockedByOther} placeholder="1024x1024" spellCheck={false} autoComplete="off" className={`${inputCls} mt-1 font-mono text-xs`} />
                  </label>
                </div>
              )}

              <ui.SwitchRow
                title={t("Change pictures")}
                detail={p.edit.enabled ? t("On: pictures are changed, and used as references for new ones, on the Media page and by the agent.") : t("Off: no pictures are changed or used as references.")}
                on={p.edit.enabled}
                onChange={(editEnabled) => void change(p.id, { editEnabled })}
                disabled={busy || editing}
                note={editing ? t("Save or discard the changes first.") : undefined}
              />
              {p.edit.enabled && (
                <>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div className="text-xs text-fg-muted sm:col-span-2">
                      {t("Editing model")}
                      <div className="mt-1">
                        <ModelPicker
                          value={form.editModel}
                          onChange={(editModel) => editDraft(p, { editModel })}
                          disabled={lockedByOther}
                          detected={modelsFor(p)}
                          custom={p.models}
                          hidden={p.hiddenModels}
                          label={t("Editing model")}
                          onDetect={() => void detect(p.id, form.baseUrl, p.baseUrl)}
                          detecting={detecting[p.id] ?? false}
                          error={errorFor(p)}
                          onAdd={(name) => {
                            editDraft(p, { editModel: name });
                            void change(p.id, { models: [...p.models, name] });
                          }}
                          onRemove={(name) => {
                            // As the making side's: a default that named the model goes to none, on both switches.
                            const draftPatch: Partial<ProviderDraft> = {};
                            const patch: ImageProviderPatch = { models: p.models.filter((m) => m !== name) };
                            if (form.generateModel === name) draftPatch.generateModel = "";
                            if (form.editModel === name) draftPatch.editModel = "";
                            if (p.generate.model === name) patch.generateModel = "";
                            if (p.edit.model === name) patch.editModel = "";
                            if (Object.keys(draftPatch).length > 0) editDraft(p, draftPatch);
                            void change(p.id, patch);
                          }}
                          onRename={(from, to) => {
                            const draftPatch: Partial<ProviderDraft> = {};
                            const patch: ImageProviderPatch = { models: p.models.map((m) => (m === from ? to : m)) };
                            if (form.generateModel === from) draftPatch.generateModel = to;
                            if (form.editModel === from) draftPatch.editModel = to;
                            if (p.generate.model === from) patch.generateModel = to;
                            if (p.edit.model === from) patch.editModel = to;
                            if (Object.keys(draftPatch).length > 0) editDraft(p, draftPatch);
                            void change(p.id, patch);
                          }}
                          onHide={(name) => void change(p.id, { hiddenModels: [...p.hiddenModels, name] })}
                          onUnhide={(name) => void change(p.id, { hiddenModels: p.hiddenModels.filter((m) => m !== name) })}
                        />
                      </div>
                    </div>
                    <label className="text-xs text-fg-muted">
                      {t("Maximum picture size")}
                      <input value={form.editMaxSize} onChange={(e) => editDraft(p, { editMaxSize: e.target.value })} disabled={lockedByOther} placeholder="2048x2048" spellCheck={false} autoComplete="off" aria-invalid={!maxSizeOk(form.editMaxSize)} className={`${inputCls} mt-1 font-mono text-xs`} />
                    </label>
                  </div>
                  <ui.SwitchRow
                    title={t("Several pictures per edit")}
                    detail={p.edit.multiple ? t("On: an edit takes up to eight pictures.") : t("Off: an edit takes one picture.")}
                    on={p.edit.multiple}
                    onChange={(editMultiple) => void change(p.id, { editMultiple })}
                    disabled={busy || editing}
                  />
                </>
              )}

              <ui.SwitchRow
                title={t("Stable Diffusion extra settings")}
                detail={p.sdExtras ? t("On: the Media page shows stable-diffusion.cpp settings under Advanced.") : t("Off: the Media page shows only the settings of the OpenAI image format.")}
                on={p.sdExtras}
                onChange={(sdExtras) => void change(p.id, { sdExtras })}
                disabled={busy || editing}
              />

              <div className="flex flex-wrap items-center gap-2">
                {editing && (
                  <button
                    type="button"
                    className={primaryCls}
                    disabled={!maxSizeOk(form.editMaxSize)}
                    onClick={() =>
                      void change(
                        p.id,
                        {
                          name: form.name,
                          baseUrl: form.baseUrl,
                          generateModel: form.generateModel,
                          generateSize: form.generateSize,
                          editModel: form.editModel,
                          ...(form.editMaxSize.trim() !== p.edit.maxSize ? { editMaxSize: form.editMaxSize.trim() } : {}),
                          ...(form.apiKey ? { apiKey: form.apiKey } : {}),
                        },
                        true,
                      )
                    }
                  >
                    {t("Save")}
                  </button>
                )}
                {editing && (
                  <button
                    type="button"
                    className="text-xs text-fg-muted hover:text-fg"
                    onClick={() => {
                      // A provider only just added with nothing in it is taken away again, so an Add that was not
                      // filled in leaves no record behind. Any other discard keeps the provider as it was, and the
                      // form asks of the saved address again: what was found for a typed address says nothing about
                      // it, and a detection still on the way was asked of that address, so it is stale.
                      if (form.fresh) void removeProvider(p.id);
                      else {
                        setDraft(null);
                        askSaved(p);
                      }
                    }}
                  >
                    {t("Discard")}
                  </button>
                )}
                {!isActive && (
                  <button type="button" className="text-xs text-fg-muted hover:text-fg" onClick={() => void makeActive(p.id)}>
                    {t("Use this endpoint")}
                  </button>
                )}
                {p.keySet && !editing && (
                  <button type="button" className="text-xs text-fg-muted hover:text-danger" onClick={() => void change(p.id, { apiKey: "" })}>
                    {t("Remove the saved key")}
                  </button>
                )}
                <button type="button" className="text-xs text-fg-muted hover:text-danger" onClick={() => void removeProvider(p.id)}>
                  {t("Remove this endpoint")}
                </button>
              </div>
            </fieldset>
          </ui.DetailsGroup>
        );
      })}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className={primaryCls} disabled={busy || draft !== null} onClick={() => void addProvider()}>
          {t("Add image endpoint")}
        </button>
        {draft && images.providers.length > 1 && (
          <span className="text-xs text-fg-muted">{t("Save or discard the changes first.")}</span>
        )}
      </div>

      <fieldset disabled={busy || timeoutBusy} className="mt-3 space-y-2 rounded-xl border border-line bg-raised/40 p-3">
        <legend className="px-1 text-xs text-fg-muted">{t("Time limit")}</legend>
        <label className="block text-xs text-fg-muted">
          {t("Time limit (seconds)")}
          <input
            inputMode="numeric"
            value={timeoutValue}
            onChange={(e) => setTimeoutDraft(e.target.value)}
            onBlur={() => void saveTimeout()}
            placeholder={String(TIMEOUT.default)}
            aria-invalid={!timeoutOk(timeoutValue)}
            className={`${inputCls} mt-1 font-mono text-xs`}
          />
        </label>
        <p className="text-[11px] text-fg-faint">
          {t("The time limit is how long the portal waits for one picture: {min} to {max} seconds, {default} by default.", TIMEOUT)}
        </p>
      </fieldset>
    </ui.CollapsibleSection>
  );
}

/** The form's copy of the video endpoint's settings, before they are saved. */
interface VideosDraft {
  baseUrl: string;
  model: string;
  size: string;
  /** As typed: whole numbers, or empty for the endpoint's own. */
  frames: string;
  fps: string;
  timeout: string;
  /** As typed: whole megabytes, or empty for no limit. */
  storage: string;
  /** Typed anew; empty keeps the one saved. */
  apiKey: string;
}

/** A setting that is a whole number in a range, or empty for none. */
const wholeOrEmpty = (typed: string, min: number, max: number) => typed.trim() === "" || (/^\d+$/.test(typed.trim()) && Number(typed) >= min && Number(typed) <= max);
const STORAGE_MB = { min: 1, max: 100_000_000 };

export function VideosAddon({ onError }: { onError: (e: string) => void }) {
  const { ui } = portal;
  const { input: inputCls, primary: primaryCls } = ui.classes;
  // Its own, as the image endpoint's is.
  const [videos, setVideos, failed, retry] = useFirstRead(() => api.videosFeature().then((r) => r.videos));
  const [draft, setDraft] = useState<VideosDraft | null>(null);
  const [busy, setBusy] = useState(false);
  // Said in the language shown, whenever it is drawn.
  const [note, setNote] = useState<(() => string) | null>(null);
  // What is changed here and not saved is in no other place.
  ui.useUnsavedDraft(!!draft);
  const [open, toggle] = useSectionOpen("video", videos ? videos.baseUrl !== "" : undefined, !!draft);

  if (!videos) return <ModelPending title={t("Video model")} failed={failed} onRetry={retry} />;
  const form: VideosDraft = draft ?? {
    baseUrl: videos.baseUrl,
    model: videos.model,
    size: videos.size,
    frames: videos.frames === null ? "" : String(videos.frames),
    fps: videos.fps === null ? "" : String(videos.fps),
    timeout: String(videos.timeoutSeconds),
    storage: videos.storageLimitMb ? String(videos.storageLimitMb) : "",
    apiKey: "",
  };
  const edit = (patch: Partial<VideosDraft>) => setDraft({ ...form, ...patch });
  const valid =
    timeoutOk(form.timeout, VIDEO_TIMEOUT_SECONDS) &&
    wholeOrEmpty(form.frames, VIDEO_LIMITS.frames.min, VIDEO_LIMITS.frames.max) &&
    wholeOrEmpty(form.fps, VIDEO_LIMITS.fps.min, VIDEO_LIMITS.fps.max) &&
    wholeOrEmpty(form.storage, STORAGE_MB.min, STORAGE_MB.max);

  const change = async (patch: VideosFeaturePatch) => {
    setBusy(true);
    setNote(null);
    try {
      const { videos: saved, changed, waiting } = await api.setVideosFeature(patch);
      setVideos(saved);
      // The form's settings are saved now, so it shows them as the server has them; the key typed is not shown again.
      if (patch.baseUrl !== undefined) setDraft(null);
      if (changed) setNote(() => () => reloadNote(waiting));
      // The Media page is in the sidebar while there is an endpoint to make videos with.
      mediaChanged();
      return true;
    } catch (e) {
      onError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  /** A number setting as it is sent: only when it differs from the saved one, so that saving the rest does not state a value the person never chose. */
  const numberPatch = <K extends "frames" | "fps" | "storageLimitMb">(name: K, typed: string, saved: number | null): Partial<Record<K, number | null>> => {
    const next = typed.trim() === "" ? null : Number(typed);
    return (next === saved ? {} : { [name]: next }) as Partial<Record<K, number | null>>;
  };

  // What a video address has to be, said where it is typed while the section is open and under its heading while it is closed, so that it is seen either way.
  const works = (
    <div role="note" className="flex items-start gap-2 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-xs text-fg-muted">
      <LuTriangleAlert aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" />
      <div className="space-y-1">
        <p>
          {tx("Only a stable-diffusion.cpp server works, through its native API ({route}) with a video model started on it. An OpenAI-style /v1 endpoint or another video server does not.", { route: <code>/sdcpp/v1</code> })}
        </p>
        <p>{tx("Through llama-swap the address is {upstream}.", { upstream: <code>{"http://host:port/upstream/<model>"}</code> })}</p>
      </div>
    </div>
  );

  return (
    <ui.CollapsibleSection
      title={t("Video model")}
      hint={t("Making videos, on the Media page and for the agent.")}
      summary={draft ? t("Unsaved changes") : videos.baseUrl ? [hostOf(videos.baseUrl), videos.model].filter(Boolean).join(" · ") : t("Not set up")}
      open={open}
      onToggle={toggle}
      locked={!!draft}
      controls={
        <>
          <ui.SwitchRow
            title={t("Video generation")}
            detail={videos.enabled ? t("On: videos are made on the Media page and by the agent.") : t("Off: no videos are made.")}
            on={videos.enabled}
            onChange={(enabled) => void change({ enabled })}
            disabled={busy || !!draft || (!videos.baseUrl && !videos.enabled)}
            note={draft ? t("Save or discard the changes first.") : !videos.baseUrl && !videos.enabled ? t("Save the address of a video endpoint first.") : undefined}
          />
          {busy && (
            <p className="flex items-center gap-2 text-xs text-fg-subtle">
              <LuRefreshCw className="h-3.5 w-3.5 animate-spin" /> {t("Applying…")}
            </p>
          )}
          {note && !busy && <p role="status" className="text-xs text-fg-muted">{note()}</p>}
        </>
      }
      whileClosed={works}
    >
      <fieldset disabled={busy} className="space-y-3 rounded-xl border border-line bg-raised/40 p-3">
        <legend className="px-1 text-xs text-fg-muted">{t("The video endpoint")}</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="text-xs text-fg-muted sm:col-span-2">
            {t("API address")}
            <input
              value={form.baseUrl}
              onChange={(e) => edit({ baseUrl: e.target.value })}
              placeholder="https://video.example.com"
              spellCheck={false}
              autoComplete="off"
              className={`${inputCls} mt-1 font-mono text-xs`}
            />
          </label>
          {open && <div className="sm:col-span-2">{works}</div>}
          <label className="text-xs text-fg-muted">
            {t("API key")}
            <input
              type="password"
              value={form.apiKey}
              onChange={(e) => edit({ apiKey: e.target.value })}
              placeholder={videos.keySet ? t("saved — type to replace") : t("none needed for a local server")}
              autoComplete="off"
              className={`${inputCls} mt-1 text-xs`}
            />
          </label>
          <label className="text-xs text-fg-muted">
            {t("Model")}
            <input
              value={form.model}
              onChange={(e) => edit({ model: e.target.value })}
              placeholder="video-model"
              spellCheck={false}
              autoComplete="off"
              className={`${inputCls} mt-1 font-mono text-xs`}
            />
          </label>
          <div className="grid gap-2 sm:col-span-2 sm:grid-cols-3">
            <label className="text-xs text-fg-muted">
              {t("Video size")}
              <input
                value={form.size}
                onChange={(e) => edit({ size: e.target.value })}
                placeholder="832x480"
                spellCheck={false}
                autoComplete="off"
                className={`${inputCls} mt-1 font-mono text-xs`}
              />
            </label>
            <label className="text-xs text-fg-muted">
              {t("Frames")}
              <input
                inputMode="numeric"
                value={form.frames}
                onChange={(e) => edit({ frames: e.target.value })}
                placeholder={t("the server's own")}
                aria-invalid={!wholeOrEmpty(form.frames, VIDEO_LIMITS.frames.min, VIDEO_LIMITS.frames.max)}
                className={`${inputCls} mt-1 font-mono text-xs`}
              />
            </label>
            <label className="text-xs text-fg-muted">
              {t("Frame rate")}
              <input
                inputMode="numeric"
                value={form.fps}
                onChange={(e) => edit({ fps: e.target.value })}
                placeholder={t("the server's own")}
                aria-invalid={!wholeOrEmpty(form.fps, VIDEO_LIMITS.fps.min, VIDEO_LIMITS.fps.max)}
                className={`${inputCls} mt-1 font-mono text-xs`}
              />
            </label>
          </div>
          <label className="text-xs text-fg-muted">
            {t("Time limit (seconds)")}
            <input
              inputMode="numeric"
              value={form.timeout}
              onChange={(e) => edit({ timeout: e.target.value })}
              placeholder={String(VIDEO_TIMEOUT_SECONDS.default)}
              aria-invalid={!timeoutOk(form.timeout, VIDEO_TIMEOUT_SECONDS)}
              className={`${inputCls} mt-1 font-mono text-xs`}
            />
          </label>
          <label className="text-xs text-fg-muted">
            {t("Disk limit (MB)")}
            <input
              inputMode="numeric"
              value={form.storage}
              onChange={(e) => edit({ storage: e.target.value })}
              placeholder={t("no limit")}
              aria-invalid={!wholeOrEmpty(form.storage, STORAGE_MB.min, STORAGE_MB.max)}
              className={`${inputCls} mt-1 font-mono text-xs`}
            />
          </label>
        </div>
        <p className="text-[11px] text-fg-faint">
          {tx("The address of a {server} server, such as {example}. The key goes only to this address. Empty model, size, frames and frame rate mean the server's own.", {
            server: <b>{(videos.backends.find((b) => b.id === videos.backend) ?? videos.backends[0])?.label ?? "stable-diffusion.cpp"}</b>,
            example: <code>http://localhost:1234</code>,
          })}
        </p>
        <p className="text-[11px] text-fg-faint">
          {t("The time limit is how long the portal waits for one video, in the server's queue and while it is made: {min} to {max} seconds, {default} by default.", VIDEO_TIMEOUT_SECONDS)}
        </p>
        <p className="text-[11px] text-fg-faint">
          {t("The disk limit is what the videos made on the Media page may take together; at the limit no new one is made there. Empty is no limit.")}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {draft && (
            <button
              type="button"
              className={primaryCls}
              disabled={!valid}
              onClick={() =>
                void change({
                  baseUrl: form.baseUrl,
                  model: form.model,
                  size: form.size,
                  ...numberPatch("frames", form.frames, videos.frames),
                  ...numberPatch("fps", form.fps, videos.fps),
                  ...numberPatch("storageLimitMb", form.storage, videos.storageLimitMb || null),
                  // Only when changed, so that saving the rest does not state a limit the person never chose.
                  ...(form.timeout.trim() === "" ? { timeoutSeconds: null } : Number(form.timeout) !== videos.timeoutSeconds ? { timeoutSeconds: Number(form.timeout) } : {}),
                  ...(form.apiKey ? { apiKey: form.apiKey } : {}),
                })
              }
            >
              {t("Save")}
            </button>
          )}
          {draft && (
            <button type="button" className="text-xs text-fg-muted hover:text-fg" onClick={() => setDraft(null)}>
              {t("Discard")}
            </button>
          )}
          {videos.keySet && !draft && (
            <button type="button" className="text-xs text-fg-muted hover:text-danger" onClick={() => void change({ apiKey: "" })}>
              {t("Remove the saved key")}
            </button>
          )}
        </div>
      </fieldset>
    </ui.CollapsibleSection>
  );
}
