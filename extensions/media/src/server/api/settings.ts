import type { Router } from "express";
import { portal } from "../host";
import { ImageGenerationError, addImageProvider, imageEditTarget, imageEditingMultiple, imageEditingReady, imageGenerationConfig, imageGenerationReady, imageGenerationState, imageProviderTarget, originOf, parseBase, parseProviderPatch, removeImageProvider, setActiveImageProvider, setImageTimeout, updateImageProvider } from "../image-generation";
import { listModels } from "../image-models";
import { VideoGenerationError, parseVideoGenerationPatch, saveVideoGeneration, videoGenerationReady, videoGenerationState } from "../video-generation";

/**
 * The settings of the endpoints, for Media's page in Settings, and where Media stands, for the Media page and the
 * sidebar: the routes are the package's, at /api/x/pithagoras-media/…. A key is never in what they answer, only
 * whether one is set.
 */
export function settingsRoutes(router: Router): void {
  const { http, chats } = portal();
  // A body is read where a route asks for it, up to what the portal's own routes take: a parser's own limit is 100 kB.
  const json = http.json({ limit: "2mb" });

  /**
   * Runs a change to the image providers, reloading the idle chats when it changes what the agent has a tool for: a
   * tool is there only while a provider can make or change a picture, and a chat decides that when it loads. The rest
   * — address, model, size, key, the time limit — is read at each call and needs no reload.
   */
  const withImageReload = async (mutate: () => void) => {
    const before = [imageGenerationReady(), imageEditingReady(), imageEditingMultiple()];
    mutate();
    const changed = imageGenerationReady() !== before[0] || imageEditingReady() !== before[1] || imageEditingMultiple() !== before[2];
    const { reloaded, waiting } = changed ? await chats.reload() : { reloaded: 0, waiting: 0 };
    return { changed, reloaded, waiting };
  };

  /**
   * Only whether each is on: for the sidebar and the Media page, which need no more. Images is on when it can make
   * a picture or change one: switched on, and with an address to ask; Videos when it can make a clip.
   */
  router.get("/state", (_req, res) => {
    try {
      res.json({ images: { enabled: imageGenerationReady() || imageEditingReady() }, videos: { enabled: videoGenerationReady() } });
    } catch (e) {
      res.status(500).json({ error: (e as Error).message });
    }
  });

  router.get("/settings/images", (_req, res) => {
    try {
      res.json({ images: imageGenerationState() });
    } catch (e) {
      res.status(500).json({ error: (e as Error).message });
    }
  });

  /**
   * The models an image provider lists, for the model menus: `providerId` the provider to ask, or the one the kind
   * of request goes to when it is left out — the active one for `generate`, the one edits go to for `edit` — and
   * `baseUrl` an address that is typed but not saved yet. The key goes only to the address it was
   * given for, as everywhere else: an address asked that is not the provider's own origin gets none.
   */
  router.get("/settings/images/models", async (req, res) => {
    const providerId = typeof req.query.providerId === "string" ? req.query.providerId : "";
    const asked = typeof req.query.baseUrl === "string" ? req.query.baseUrl.trim() : "";
    const kind = req.query.kind === "edit" ? "edit" : "generate";
    const provider = providerId ? imageProviderTarget(providerId) : kind === "edit" ? imageEditTarget() : null;
    if (providerId && !provider) return res.status(404).json({ error: "That image endpoint is not set up" });
    if (!providerId && kind === "edit" && !provider) return res.status(400).json({ error: "No image endpoint is set up to change pictures" });
    const saved = provider ?? (() => { const c = imageGenerationConfig(); return { baseUrl: c.baseUrl, apiKey: c.apiKey }; })();
    let base = saved.baseUrl;
    let key = saved.apiKey;
    if (asked) {
      const parsed = parseBase(asked);
      if ("error" in parsed) return res.status(400).json({ error: parsed.error });
      base = parsed.base;
      // The key goes only to the address it was given for: an address asked that is not the provider's own gets none.
      if (originOf(base) !== originOf(saved.baseUrl)) key = "";
    }
    if (!base) return res.status(400).json({ error: "Set the address of the image endpoint first" });
    try {
      res.json({ models: await listModels(base, key) });
    } catch (e) {
      res.status(502).json({ error: (e as Error).message });
    }
  });

  router.get("/settings/videos", (_req, res) => {
    try {
      res.json({ videos: videoGenerationState() });
    } catch (e) {
      res.status(500).json({ error: (e as Error).message });
    }
  });

  /**
   * The one time limit of the add-on. Whether the agent has a tool for making or changing a picture is decided by the
   * providers below, and a change in that reloads the idle chats; the time limit is read at each call and needs none.
   */
  router.put("/settings/images", json, async (req, res) => {
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const asked = body.timeoutSeconds;
    try {
      // setImageTimeout refuses anything that is no whole number of seconds in bounds, with the bounds in the message.
      setImageTimeout(asked === undefined || asked === null ? null : (asked as number));
      res.json({ images: imageGenerationState(), changed: false, reloaded: 0, waiting: 0 });
    } catch (e) {
      res.status(e instanceof ImageGenerationError ? 400 : 500).json({ error: (e as Error).message });
    }
  });

  /** Adds an image provider; the first one added is the one that is active. */
  router.post("/settings/images/providers", json, async (req, res) => {
    const patch = parseProviderPatch(req.body);
    if (typeof patch === "string") return res.status(400).json({ error: patch });
    try {
      const { changed, reloaded, waiting } = await withImageReload(() => { addImageProvider(patch); });
      res.json({ images: imageGenerationState(), changed, reloaded, waiting });
    } catch (e) {
      res.status(e instanceof ImageGenerationError ? 400 : 500).json({ error: (e as Error).message });
    }
  });

  /** Changes an image provider, or refuses it: held to the same rules a new one is. */
  router.patch("/settings/images/providers/:id", json, async (req, res) => {
    const patch = parseProviderPatch(req.body);
    if (typeof patch === "string") return res.status(400).json({ error: patch });
    try {
      const { changed, reloaded, waiting } = await withImageReload(() => { updateImageProvider(req.params.id, patch); });
      res.json({ images: imageGenerationState(), changed, reloaded, waiting });
    } catch (e) {
      res.status(e instanceof ImageGenerationError ? 400 : 500).json({ error: (e as Error).message });
    }
  });

  /** Removes an image provider; the active one moving to the first that is left. */
  router.delete("/settings/images/providers/:id", async (req, res) => {
    try {
      const { changed, reloaded, waiting } = await withImageReload(() => { removeImageProvider(req.params.id); });
      res.json({ images: imageGenerationState(), changed, reloaded, waiting });
    } catch (e) {
      res.status(e instanceof ImageGenerationError ? 400 : 500).json({ error: (e as Error).message });
    }
  });

  /** Makes an image provider the one the Media page and the agent's tools ask. */
  router.put("/settings/images/active", json, async (req, res) => {
    const id = req.body && typeof req.body === "object" && typeof (req.body as Record<string, unknown>).id === "string" ? ((req.body as Record<string, unknown>).id as string) : "";
    if (!id) return res.status(400).json({ error: "Say which image endpoint to use" });
    try {
      const { changed, reloaded, waiting } = await withImageReload(() => { setActiveImageProvider(id); });
      res.json({ images: imageGenerationState(), changed, reloaded, waiting });
    } catch (e) {
      res.status(e instanceof ImageGenerationError ? 400 : 500).json({ error: (e as Error).message });
    }
  });

  /**
   * The video endpoint and whether the agent has the tools for it. A tool is there only while it is on and
   * has an address, and a chat decides that when it loads, so a change in that reloads the idle ones. The
   * rest — address, model, size, key, time limit — is read at each call and needs no reload.
   */
  router.put("/settings/videos", json, async (req, res) => {
    const patch = parseVideoGenerationPatch(req.body);
    if (typeof patch === "string") return res.status(400).json({ error: patch });
    try {
      const before = videoGenerationReady();
      saveVideoGeneration(patch);
      const changed = videoGenerationReady() !== before;
      const { reloaded, waiting } = changed ? await chats.reload() : { reloaded: 0, waiting: 0 };
      res.json({ videos: videoGenerationState(), changed, reloaded, waiting });
    } catch (e) {
      res.status(e instanceof VideoGenerationError ? 400 : 500).json({ error: (e as Error).message });
    }
  });
}
