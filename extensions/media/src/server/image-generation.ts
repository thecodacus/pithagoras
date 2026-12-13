import { randomBytes } from "node:crypto";
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import { MAX_SIZE, TIMEOUT_SECONDS, parseSize, promptWith, type NativeSettings, type OutputFormat } from "./image-settings";
import { decodeBase64, pictureExt } from "./picture-files";
import { getSetting, putSetting } from "./store";

/**
 * Image generation as an add-on: the agent's `generate_image` tool asks an
 * image model the person has set up for a picture, and gets one back.
 *
 * The endpoint speaks the OpenAI-style `images/generations` shape — a request
 * with a model and a prompt, an answer with a picture as base64 or as an
 * address — which hosted providers and local servers alike offer. The settings
 * are Media's own, in its store (see store.ts), read each time the tool is
 * called, so a change to the address or the model needs no restart. The key
 * is kept here and goes to the endpoint it was given for, and nowhere else: not
 * into a log, not into an answer of the API (only whether one is set), and not
 * to another host.
 *
 * Editing a picture (`images/edits`, see image-editing.ts) is the same add-on
 * with a switch of its own: not every endpoint that makes pictures changes
 * them, so it is opt-in apart, and may be asked of another address.
 */

const KEY = "image_generation";

/** The agent's tool: it exists only while the add-on is ready (see imageGenerationReady). */
export const GENERATE_IMAGE_TOOL = "generate_image";
/** The agent's tool for changing a picture: it exists only while editing is ready (see imageEditingReady). */
export const EDIT_IMAGE_TOOL = "edit_image";

export interface ImageGenerationConfig {
  enabled: boolean;
  /** The API's base, such as https://host/v1: no credentials, query or fragment, so that nothing secret is in what the page is shown. */
  baseUrl: string;
  /** Sent as `model` when it is not empty. */
  model: string;
  /** Sent as `size` when it is not empty, unless the agent asks for another. */
  size: string;
  apiKey: string;
  /** Editing is opt-in apart from generation: an endpoint that makes pictures may not change them. */
  editEnabled: boolean;
  /** Where edits go, with the same rules as `baseUrl`: the endpoint that changes pictures, which may be another one than the one in use. Empty when none does. */
  editBaseUrl: string;
  /** Sent as `model` on an edit when it is not empty; never the generation model, which may be one that only makes pictures. */
  editModel: string;
  /** The key of the endpoint edits go to: its own, and never the one above where that is another endpoint. */
  editApiKey: string;
  /**
   * The edit endpoint takes several pictures in one request, so edit_image may be given a list. Endpoints differ
   * (some take one, some several), so it is off until the person says this one does, and it is said of an
   * endpoint: moving edits to another server takes it off again.
   */
  editMultiple: boolean;
  /**
   * The most pixels a picture sent to be edited may have, as `1024x1024`: the size of the box it must fit, turned
   * either way. Empty is none, as an empty `size` sends none; a request beyond it is refused before anything is sent.
   */
  editMaxSize: string;
  /** How long a request for a picture, generated or edited, may take in all; see TIMEOUT_SECONDS. */
  timeoutSeconds: number;
  /**
   * The endpoint in use is stable-diffusion.cpp's server, which reads settings the OpenAI format does not have out
   * of the prompt (see image-settings.ts). Off until the person says it is: nothing of the sort is shown on the Media
   * page or sent, to this endpoint or to any other, whatever was typed or kept. It is said of the endpoint, for
   * making pictures and for editing where edits go to it: its address moving to another server takes it off again.
   */
  sdExtras: boolean;
  /** What the endpoint edits go to says; see `sdExtras`. Where that is another endpoint than the one in use, this is its own. */
  editSdExtras: boolean;
  /**
   * Models added by name in the settings, kept past what the endpoint lists: a list can be short, wrong, or not
   * answerable at all, and a model the person knows by name is still a model to pick. The endpoint's own names, kept
   * when its address moves.
   */
  models: string[];
  /** Models the endpoint lists that the person keeps out of the model menus; see `models` for what they are kept as. */
  hiddenModels: string[];
  /** The models added by name for the endpoint edits go to; see `models`. */
  editModels: string[];
  /** Models the endpoint edits go to lists that are kept out of the model menus; see `hiddenModels`. */
  editHiddenModels: string[];
}

const text = (v: unknown): string => (typeof v === "string" ? v : "");

/** How many model names a list may hold. */
const MAX_MODEL_NAMES = 200;

/** A list of model names as it is kept: strings of at most 200 characters, deduped, in the order given. */
function parseModelNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string") continue;
    const name = item.trim();
    if (name && name.length <= 200) seen.add(name);
    if (seen.size >= MAX_MODEL_NAMES) break;
  }
  return [...seen];
}

const validTimeout = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= TIMEOUT_SECONDS.min && (v as number) <= TIMEOUT_SECONDS.max;

/** What is saved, as it is: without the defaults the config fills in. */
function savedSettings(): Record<string, unknown> {
  try {
    const parsed = JSON.parse(getSetting(KEY) || "{}");
    if (parsed && typeof parsed === "object") return parsed;
  } catch {
    // Unreadable is as good as nothing saved.
  }
  return {};
}

/**
 * One image endpoint the person has set up: an address, its key, and what it can do. A provider is a server — the
 * same address makes and changes pictures — so generation and editing are capabilities of it, not endpoints of their
 * own. Several can be set up; the one that is active is the one the Media page and the agent's tools ask for making
 * pictures, and edits go to it where it changes pictures, else to the first one set up that does.
 */
export interface ImageProvider {
  id: string;
  /** Shown in the menus, beside the address; empty shows the address. */
  name: string;
  /** The API's base, such as https://host/v1: no credentials, query or fragment. */
  baseUrl: string;
  /** Sent as `Authorization` to this address only, and nowhere else. */
  apiKey: string;
  /** What the provider makes: on, with the model and size a new picture is asked with. */
  generate: { enabled: boolean; model: string; size: string };
  /** What the provider changes: on, with its own model and the options an edit has. */
  edit: { enabled: boolean; model: string; multiple: boolean; maxSize: string };
  /** The provider is stable-diffusion.cpp's server; see ImageGenerationConfig.sdExtras. */
  sdExtras: boolean;
  /** Models added by name; see ImageGenerationConfig.models. */
  models: string[];
  /** Models the endpoint lists that are kept out of the menus; see ImageGenerationConfig.hiddenModels. */
  hiddenModels: string[];
}

/** What is kept in the store: the providers, which one is active, and the one time limit of the add-on. */
interface StoredImageState {
  providers: ImageProvider[];
  activeId: string | null;
  timeoutSeconds: number;
}

/** An id for a provider, made here so that two added in one breath are still two. */
const newProviderId = (): string => randomBytes(6).toString("hex");

/** A size as it is kept: one the gallery would take, or none. */
const validSize = (v: unknown): string => (typeof v === "string" && typeof parseSize(v) === "string" ? v.trim() : "");
/** A maximum size as it is kept: one of the shape `2048x2048`, or none. */
const validMaxSize = (v: unknown): string => (typeof v === "string" && MAX_SIZE.test(v) ? v : "");

/** One stored provider as it is kept, or null when it is not one. */
function parseProvider(raw: unknown): ImageProvider | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as Record<string, any>;
  const id = typeof p.id === "string" && p.id ? p.id : newProviderId();
  const gen = (p.generate && typeof p.generate === "object" ? p.generate : {}) as Record<string, any>;
  const ed = (p.edit && typeof p.edit === "object" ? p.edit : {}) as Record<string, any>;
  return {
    id,
    name: text(p.name),
    baseUrl: text(p.baseUrl),
    apiKey: text(p.apiKey),
    generate: { enabled: gen.enabled === true, model: text(gen.model), size: validSize(gen.size) },
    edit: { enabled: ed.enabled === true, model: text(ed.model), multiple: ed.multiple === true, maxSize: validMaxSize(ed.maxSize) },
    sdExtras: p.sdExtras === true,
    models: parseModelNames(p.models),
    hiddenModels: parseModelNames(p.hiddenModels),
  };
}

/**
 * The settings saved before there were providers — one endpoint for making pictures, and an editing address and key
 * of its own — as the providers they were. Where both addresses were the same server, or the editing address was
 * empty, that is one provider with both capabilities: the edit's model and options carry over. Where the editing
 * address was another server, each address becomes a provider of its own, with its own key, and the model and
 * switches said of it: the one in use is the one that made pictures, and it does not change them, so nothing is
 * sent to a server it was not set up for and nothing is lost. A setup that only edited is kept by its editing
 * address becoming the provider's, with the key given for it: the old form allowed that setup, and dropping it
 * would silently break editing. Anything the old form kept is worth keeping — a key, a model, a size, a list of
 * models — with no address yet or none at all; a provider with no address is not in use until one is given it. A
 * key given for editing never crosses to another origin: it was given for the address it stands beside, and sending
 * it to a different endpoint would send it where it was never meant to go.
 */
function migrateFlat(raw: Record<string, unknown>): StoredImageState {
  const id = newProviderId();
  const baseUrl = text(raw.baseUrl);
  const editUrl = text(raw.editBaseUrl);
  const address = baseUrl || editUrl;
  const models = parseModelNames(raw.models);
  const hiddenModels = parseModelNames(raw.hiddenModels);
  const hasSomething =
    address !== "" ||
    text(raw.apiKey) !== "" ||
    text(raw.editApiKey) !== "" ||
    raw.enabled === true ||
    raw.editEnabled === true ||
    text(raw.model) !== "" ||
    validSize(raw.size) !== "" ||
    text(raw.editModel) !== "" ||
    validMaxSize(raw.editMaxSize) !== "" ||
    raw.sdExtras === true ||
    models.length > 0 ||
    hiddenModels.length > 0;
  const makingKey = text(raw.apiKey);
  const editKey = text(raw.editApiKey);
  // The editing address on another server than the one making pictures: two endpoints, each with what was said of it.
  const apart = baseUrl !== "" && editUrl !== "" && originOf(editUrl) !== originOf(baseUrl);
  // The key given for editing stands in for the making key only where the provider ends up asking of the address it
  // was given for — the same origin. An empty editing address was the making address all along (the old form read
  // an empty one as the generation server), so the key given for it stands in too.
  const editKeyFits = editUrl === "" ? address !== "" : originOf(editUrl) !== "" && originOf(editUrl) === originOf(address);
  // "Takes several pictures" was said of the server edits went to, and stable-diffusion.cpp of the add-on as a
  // whole: where the two addresses were one server, the provider keeps both; where they were two, each endpoint
  // keeps what was said of it.
  const provider: ImageProvider = {
    id,
    name: "",
    baseUrl: address,
    apiKey: baseUrl ? makingKey || (editKeyFits ? editKey : "") : editKey || makingKey,
    generate: { enabled: raw.enabled === true, model: text(raw.model), size: validSize(raw.size) },
    edit: { enabled: raw.editEnabled === true && !apart, model: apart ? "" : text(raw.editModel), multiple: raw.editMultiple === true && !apart, maxSize: apart ? "" : validMaxSize(raw.editMaxSize) },
    sdExtras: raw.sdExtras === true,
    models,
    hiddenModels,
  };
  // The editing endpoint of its own: its address and its key, and what was said of it. It makes nothing, and the
  // one in use changes nothing, so edits go to it (see editProvider) until the person says otherwise.
  const editing: ImageProvider = {
    id: newProviderId(),
    name: "",
    baseUrl: editUrl,
    apiKey: editKey,
    generate: { enabled: false, model: "", size: "" },
    edit: { enabled: raw.editEnabled === true, model: text(raw.editModel), multiple: raw.editMultiple === true, maxSize: validMaxSize(raw.editMaxSize) },
    sdExtras: raw.sdExtras === true,
    models,
    hiddenModels,
  };
  const providers = hasSomething ? (apart ? [provider, editing] : [provider]) : [];
  return {
    providers,
    activeId: hasSomething && provider.baseUrl ? id : null,
    timeoutSeconds: validTimeout(raw.timeoutSeconds) ? raw.timeoutSeconds : TIMEOUT_SECONDS.default,
  };
}

/**
 * The settings as they are kept, the saved shape before there were providers migrated to one. The migration is kept,
 * not only answered: the migrated provider has an id of its own, and a change asked of that id has to find it again.
 */
function savedState(): StoredImageState {
  const raw = savedSettings();
  if (Array.isArray(raw.providers)) {
    const providers = raw.providers.map(parseProvider).filter((p): p is ImageProvider => p !== null);
    // The one in use that is not there any more moves to the first that is; a saved none stays none — a provider
    // with no address is not in use until one is given it.
    const activeId =
      raw.activeId === null
        ? null
        : providers.some((p) => p.id === raw.activeId)
          ? (raw.activeId as string)
          : providers[0]?.id ?? null;
    return { providers, activeId, timeoutSeconds: validTimeout(raw.timeoutSeconds) ? raw.timeoutSeconds : TIMEOUT_SECONDS.default };
  }
  const migrated = migrateFlat(raw);
  saveState(migrated);
  return migrated;
}

/** Keeps the state as it is, in the shape that is kept now. */
function saveState(state: StoredImageState): void {
  putSetting(KEY, JSON.stringify(state));
}

/**
 * The endpoint edits go to: the one in use where it changes pictures, else the first one set up that does. A provider
 * changes pictures on its own address, and the one in use is the one asked for making pictures, so where it cannot
 * change them another one set up for it is asked — as a setup saved before there were providers had an editing
 * endpoint of its own.
 */
function editProvider(state: StoredImageState): ImageProvider | null {
  const changes = (p: ImageProvider) => p.edit.enabled && p.baseUrl !== "";
  const active = state.providers.find((p) => p.id === state.activeId);
  return active && changes(active) ? active : (state.providers.find(changes) ?? null);
}

/**
 * The settings the Media page and the agent's tools work with: the active provider's for making pictures, and the
 * one edits go to for changing them, in the flat shape they have always used. With no provider, or none active, this
 * is an empty config and nothing is ready.
 */
export function imageGenerationConfig(): ImageGenerationConfig {
  const state = savedState();
  const active = state.providers.find((p) => p.id === state.activeId);
  if (!active) {
    return { enabled: false, baseUrl: "", model: "", size: "", apiKey: "", editEnabled: false, editBaseUrl: "", editModel: "", editApiKey: "", editMultiple: false, editMaxSize: "", timeoutSeconds: state.timeoutSeconds, sdExtras: false, editSdExtras: false, models: [], hiddenModels: [], editModels: [], editHiddenModels: [] };
  }
  // Where nothing changes pictures, the one in use's editing settings are still told: switched off, and there to be switched on.
  const editing = editProvider(state) ?? active;
  return {
    enabled: active.generate.enabled,
    baseUrl: active.baseUrl,
    model: active.generate.model,
    size: active.generate.size,
    apiKey: active.apiKey,
    editEnabled: editing.edit.enabled,
    editBaseUrl: editing.baseUrl,
    editModel: editing.edit.model,
    editApiKey: editing.apiKey,
    editMultiple: editing.edit.multiple,
    editMaxSize: editing.edit.maxSize,
    timeoutSeconds: state.timeoutSeconds,
    sdExtras: active.sdExtras,
    editSdExtras: editing.sdExtras,
    models: active.models,
    hiddenModels: active.hiddenModels,
    editModels: editing.models,
    editHiddenModels: editing.hiddenModels,
  };
}

/** On, and told where to ask: only then is there a tool, so there is no tool that always fails. */
export const imageGenerationReady = (config: ImageGenerationConfig = imageGenerationConfig()): boolean => config.enabled && config.baseUrl !== "";

/** An endpoint that changes pictures, with an address to ask: only then is there an edit tool. */
export const imageEditingReady = (config: ImageGenerationConfig = imageGenerationConfig()): boolean => config.editEnabled && config.editBaseUrl !== "";

/**
 * Editing is ready and its endpoint takes several pictures: the shape of the
 * edit tool, which a chat decides when it loads, as it does whether there is one.
 */
export const imageEditingMultiple = (config: ImageGenerationConfig = imageGenerationConfig()): boolean => imageEditingReady(config) && config.editMultiple;

/** Where an edit goes, and what goes with it. */
export interface ImageEditingTarget {
  baseUrl: string;
  model: string;
  apiKey: string;
  /** Whether the endpoint takes more than one picture: otherwise an edit with several is refused before anything is sent. */
  multiple: boolean;
  /** The most pixels a picture may have, as `1024x1024`, or empty for no limit; see ImageGenerationConfig.editMaxSize. */
  maxSize: string;
  /** How long the request may take; see TIMEOUT_SECONDS. */
  timeoutSeconds: number;
  /** Whether what only stable-diffusion.cpp reads may be sent with an edit; see ImageGenerationConfig.sdExtras. */
  sdExtras: boolean;
}

/**
 * Where an edit goes: the endpoint that changes pictures, with that endpoint's own key — which is the one in use
 * where it changes pictures, and another one set up for it where it does not (see editProvider).
 */
export function imageEditingTarget(config: ImageGenerationConfig = imageGenerationConfig()): ImageEditingTarget {
  return { baseUrl: config.editBaseUrl, model: config.editModel, apiKey: config.editApiKey, multiple: config.editMultiple, maxSize: config.editMaxSize, timeoutSeconds: config.timeoutSeconds, sdExtras: config.editSdExtras };
}

/** A provider as the page is told it: never a key itself, only whether one is set. */
export interface ImageProviderView {
  id: string;
  name: string;
  baseUrl: string;
  keySet: boolean;
  generate: { enabled: boolean; model: string; size: string };
  edit: { enabled: boolean; model: string; multiple: boolean; maxSize: string };
  sdExtras: boolean;
  models: string[];
  hiddenModels: string[];
}

const providerView = (p: ImageProvider): ImageProviderView => ({ id: p.id, name: p.name, baseUrl: p.baseUrl, keySet: p.apiKey !== "", generate: { ...p.generate }, edit: { ...p.edit }, sdExtras: p.sdExtras, models: p.models, hiddenModels: p.hiddenModels });

/**
 * What the page is told of the settings: the providers to manage, which one is active, which one edits go to, and
 * the settings of both in the flat shape the Media page has always read. Never a key itself.
 */
export function imageGenerationState() {
  const state = savedState();
  const config = imageGenerationConfig();
  const { apiKey, editApiKey, ...rest } = config;
  return {
    ...rest,
    keySet: apiKey !== "",
    editKeySet: editApiKey !== "",
    ready: imageGenerationReady(config),
    editReady: imageEditingReady(config),
    providers: state.providers.map(providerView),
    activeId: state.activeId,
    editId: editProvider(state)?.id ?? null,
  };
}

/**
 * What may change of a provider when one is added or changed: only the fields a request sends. A key is not sent
 * again either, and `apiKey: ""` takes the saved one away. The model lists are the whole list: a change replaces it.
 */
export interface ImageProviderPatch {
  name?: string;
  baseUrl?: string;
  /** "" takes the saved one away. */
  apiKey?: string;
  generateEnabled?: boolean;
  generateModel?: string;
  /** `1024x1024`; "" takes it away. */
  generateSize?: string;
  editEnabled?: boolean;
  editModel?: string;
  editMultiple?: boolean;
  /** `2048x2048`; "" takes the limit away. */
  editMaxSize?: string;
  sdExtras?: boolean;
  /** The models added by name, as the whole list: a change replaces it. */
  models?: string[];
  /** The models kept out of the menus, as the whole list: a change replaces it. */
  hiddenModels?: string[];
}

/** An API address as the settings keep it, or the reason it is not one. */
export function parseBase(value: unknown): { base: string } | { error: string } {
  if (typeof value !== "string") return { error: "The address must be text" };
  const given = value.trim();
  if (!given) return { base: "" };
  let url: URL;
  try {
    url = new URL(given);
  } catch {
    return { error: "The address must be an http or https URL" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { error: "The address must be an http or https URL" };
  if (url.username || url.password || url.search || url.hash) return { error: "The address is the API's base, such as https://host/v1: the key goes in the key field, not in the address" };
  return { base: url.toString().replace(/\/+$/, "") };
}

/** What a request may change of a provider, checked; the reason when it may not. */
export function parseProviderPatch(body: unknown): ImageProviderPatch | string {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const patch: ImageProviderPatch = {};
  for (const field of ["generateEnabled", "editEnabled", "editMultiple", "sdExtras"] as const) {
    if (b[field] === undefined) continue;
    if (typeof b[field] !== "boolean") return `${field} must be true or false`;
    patch[field] = b[field];
  }
  if (b.name !== undefined) {
    if (typeof b.name !== "string" || b.name.length > 200) return "The name must be text of at most 200 characters";
    patch.name = b.name.trim();
  }
  if (b.baseUrl !== undefined) {
    const parsed = parseBase(b.baseUrl);
    if ("error" in parsed) return parsed.error;
    patch.baseUrl = parsed.base;
  }
  for (const field of ["generateModel", "editModel"] as const) {
    if (b[field] === undefined) continue;
    const given = b[field];
    if (typeof given !== "string" || given.length > 200) return "The model must be text of at most 200 characters";
    patch[field] = given.trim();
  }
  for (const field of ["models", "hiddenModels"] as const) {
    if (b[field] === undefined) continue;
    if (!Array.isArray(b[field]) || b[field].length > MAX_MODEL_NAMES) return `The ${field === "models" ? "added" : "hidden"} models must be a list of at most ${MAX_MODEL_NAMES} names`;
    for (const item of b[field]) {
      if (typeof item !== "string" || !item.trim() || item.trim().length > 200) return "A model name must be text of at most 200 characters";
    }
    patch[field] = parseModelNames(b[field]);
  }
  if (b.generateSize !== undefined) {
    if (typeof b.generateSize !== "string") return 'The size looks like "1024x1024"';
    // The same sizes the Media page and the agent's tool take: a default that the gallery refuses is none.
    const size = b.generateSize.trim() ? parseSize(b.generateSize) : "";
    if (typeof size !== "string") return size.error;
    patch.generateSize = size;
  }
  if (b.editMaxSize !== undefined) {
    if (typeof b.editMaxSize !== "string" || (b.editMaxSize.trim() && !MAX_SIZE.test(b.editMaxSize.trim()))) return 'The maximum size looks like "2048x2048"';
    patch.editMaxSize = b.editMaxSize.trim();
  }
  if (b.apiKey !== undefined) {
    const given = b.apiKey;
    if (typeof given !== "string" || given.length > 4000) return "The key must be text of at most 4000 characters";
    patch.apiKey = given.trim();
  }
  return patch;
}

/**
 * Applies a provider patch to a provider, with the rules a save has. A key belongs to the server it was given for:
 * moving to a server of another origin without one of its own takes the saved key off, rather than sending it to a
 * server it was never meant for. So do "takes several pictures" and "stable-diffusion.cpp", which were said of one
 * server and are not assumed of another. The model lists are the person's own names and stay through a move.
 */
function applyProviderPatch(provider: ImageProvider, patch: ImageProviderPatch): ImageProvider {
  const next: ImageProvider = { ...provider, generate: { ...provider.generate }, edit: { ...provider.edit } };
  if (patch.name !== undefined) next.name = patch.name;
  if (patch.baseUrl !== undefined) {
    const moved = provider.baseUrl !== "" && originOf(patch.baseUrl) !== originOf(provider.baseUrl);
    next.baseUrl = patch.baseUrl;
    if (patch.apiKey === undefined && moved) next.apiKey = "";
    if (moved) {
      next.edit.multiple = false;
      next.sdExtras = false;
    }
  }
  if (patch.apiKey !== undefined) next.apiKey = patch.apiKey;
  if (patch.generateEnabled !== undefined) next.generate.enabled = patch.generateEnabled;
  if (patch.generateModel !== undefined) next.generate.model = patch.generateModel;
  if (patch.generateSize !== undefined) next.generate.size = patch.generateSize;
  if (patch.editEnabled !== undefined) next.edit.enabled = patch.editEnabled;
  if (patch.editModel !== undefined) next.edit.model = patch.editModel;
  if (patch.editMultiple !== undefined) next.edit.multiple = patch.editMultiple;
  if (patch.editMaxSize !== undefined) next.edit.maxSize = patch.editMaxSize;
  if (patch.sdExtras !== undefined) next.sdExtras = patch.sdExtras;
  if (patch.models !== undefined) next.models = patch.models;
  if (patch.hiddenModels !== undefined) next.hiddenModels = patch.hiddenModels;
  return next;
}

/** A provider with nothing set, for a patch to be applied to. */
const emptyProvider = (): ImageProvider => ({ id: newProviderId(), name: "", baseUrl: "", apiKey: "", generate: { enabled: false, model: "", size: "" }, edit: { enabled: false, model: "", multiple: false, maxSize: "" }, sdExtras: false, models: [], hiddenModels: [] });

/** A provider that is to make or change pictures needs an address to ask. */
function requireAddress(provider: ImageProvider): void {
  if (provider.generate.enabled && !provider.baseUrl) throw new ImageGenerationError("Set the address of the image endpoint before switching generation on");
  if (provider.edit.enabled && !provider.baseUrl) throw new ImageGenerationError("Set the address of the image endpoint before switching editing on");
}

export const originOf = (address: string): string => {
  try {
    return new URL(address).origin;
  } catch {
    return "";
  }
};

/** Adds a provider, or refuses it: the first one added is the one that is active. */
export function addImageProvider(patch: ImageProviderPatch): ImageProvider {
  const state = savedState();
  const provider = applyProviderPatch(emptyProvider(), patch);
  requireAddress(provider);
  state.providers.push(provider);
  if (!state.activeId) state.activeId = provider.id;
  saveState(state);
  return provider;
}

/** Changes a provider, or refuses it: held to the same rules a new one is. */
export function updateImageProvider(id: string, patch: ImageProviderPatch): ImageProvider {
  const state = savedState();
  const index = state.providers.findIndex((p) => p.id === id);
  if (index < 0) throw new ImageGenerationError("That image endpoint is not set up");
  const next = applyProviderPatch(state.providers[index], patch);
  requireAddress(next);
  state.providers[index] = next;
  saveState(state);
  return next;
}

/** Removes a provider; the active one moving to the first that is left, and none when that was the last. */
export function removeImageProvider(id: string): void {
  const state = savedState();
  state.providers = state.providers.filter((p) => p.id !== id);
  if (state.activeId === id) state.activeId = state.providers[0]?.id ?? null;
  saveState(state);
}

/** Makes a provider the one the Media page and the agent's tools ask. */
export function setActiveImageProvider(id: string): void {
  const state = savedState();
  if (!state.providers.some((p) => p.id === id)) throw new ImageGenerationError("That image endpoint is not set up");
  state.activeId = id;
  saveState(state);
}

/** Sets the one time limit of the add-on; null is the default again. */
export function setImageTimeout(seconds: number | null): void {
  if (seconds !== null && !validTimeout(seconds)) throw new ImageGenerationError(`The time limit must be a whole number of seconds from ${TIMEOUT_SECONDS.min} to ${TIMEOUT_SECONDS.max}`);
  const state = savedState();
  state.timeoutSeconds = seconds === null ? TIMEOUT_SECONDS.default : seconds;
  saveState(state);
}

/** A provider's address and key, for asking its endpoint about its models; null when there is no such provider. */
export function imageProviderTarget(id: string): { baseUrl: string; apiKey: string } | null {
  const provider = savedState().providers.find((p) => p.id === id);
  return provider ? { baseUrl: provider.baseUrl, apiKey: provider.apiKey } : null;
}

/** The address and key of the endpoint edits go to, for asking it about its models; null when none changes pictures. */
export function imageEditTarget(): { baseUrl: string; apiKey: string } | null {
  const provider = editProvider(savedState());
  return provider ? { baseUrl: provider.baseUrl, apiKey: provider.apiKey } : null;
}

/** What went wrong with a picture, in words the agent can pass on: nothing in it is secret. */
export class ImageGenerationError extends Error {}

/** After decoding: what the portal serves back as a picture, with room to spare. */
export const MAX_GENERATED_BYTES = 20 * 1024 * 1024;

export interface GenerateOptions {
  /** The chat being stopped. */
  signal?: AbortSignal;
  /** The limit of the request in milliseconds; without it, the default of TIMEOUT_SECONDS; the callers pass the one of the settings. */
  timeoutMs?: number;
  maxBytes?: number;
}

/** Where the request goes: the base, with the route the OpenAI-style APIs have unless it is already there. */
export function endpointUrl(baseUrl: string): URL {
  const url = new URL(baseUrl);
  const base = url.pathname.replace(/\/+$/, "");
  url.pathname = base.endsWith("/images/generations") ? base : `${base}/images/generations`;
  return url;
}

/** `message` without the key, in case the server repeated it. */
export const without = (message: string, key: string): string => (key ? message.split(key).join("[key]") : message);

const seconds = (ms: number) => Math.round(ms / 1000);

/** What the endpoints take of a prompt: DALL-E 3's four thousand characters is the least. */
export const MAX_PROMPT = 4000;

/**
 * A field of the request that an older version of the Media page sent as it was typed. Not sent any more: what
 * is not in the OpenAI format goes in the prompt (see image-settings.ts). Pictures made then still have theirs,
 * which the page shows as they were.
 */
export type ExtraValue = string | number | boolean;

/** What a request for a picture says, on top of the settings it is made with. */
export interface GenerateRequest {
  prompt: string;
  /** Instead of the saved size. */
  size?: string;
  /** Instead of the saved model, for the Media page: the agent's tool has the saved one only. */
  model?: string;
  /** Sent as `output_format`, and `output_compression` with it. */
  outputFormat?: OutputFormat;
  outputCompression?: number;
  /** Not in the OpenAI format: put in the prompt as stable-diffusion.cpp's server reads them, and only where one is set. */
  native?: NativeSettings;
}

/**
 * Asks for a picture and returns it, checked: what comes back is a PNG, JPEG,
 * GIF or WebP by its first bytes, whatever the server calls it, and not larger
 * than the limit. The request has the fields of the OpenAI image format and no
 * other; what the format does not have is in the prompt (see image-settings.ts).
 */
export async function generateImage(
  config: ImageGenerationConfig,
  request: GenerateRequest,
  options: GenerateOptions = {},
): Promise<{ bytes: Buffer; ext: string }> {
  const size = request.size || config.size;
  const model = request.model || config.model;
  const body = JSON.stringify({
    ...(model ? { model } : {}),
    // Where the switch is off nothing of the kind goes, whatever the request holds: the one place that holds for every caller.
    prompt: promptWith(request.prompt, config.sdExtras ? (request.native ?? {}) : {}),
    n: 1,
    ...(size ? { size } : {}),
    ...(request.outputFormat ? { output_format: request.outputFormat } : {}),
    ...(request.outputCompression !== undefined ? { output_compression: request.outputCompression } : {}),
  });
  return requestPicture(endpointUrl(config.baseUrl), config.apiKey, body, { timeoutMs: config.timeoutSeconds * 1000, ...options });
}

/**
 * Sends a request to an image endpoint and returns the picture it answers
 * with, as generation and editing both do. `body` is the JSON text of a
 * generation, or the form of an edit, whose type fetch sets itself with its
 * boundary. The key goes with this request to this address, and is not
 * followed anywhere else.
 */
export async function requestPicture(
  endpoint: URL,
  apiKey: string,
  body: string | FormData,
  options: GenerateOptions = {},
): Promise<{ bytes: Buffer; ext: string }> {
  const timeoutMs = options.timeoutMs ?? TIMEOUT_SECONDS.default * 1000;
  const max = options.maxBytes ?? MAX_GENERATED_BYTES;
  const signal = AbortSignal.any([...(options.signal ? [options.signal] : []), AbortSignal.timeout(timeoutMs)]);
  const failed = (e: unknown): Error => {
    // The chat was stopped: nobody is told it failed.
    if (options.signal?.aborted) return e as Error;
    if (signal.aborted) return new ImageGenerationError(
        `The image endpoint did not answer within ${seconds(timeoutMs)} seconds. Raise the time limit under Media in Settings if it needs longer.`,
      );
    if (e instanceof ImageGenerationError) return e;
    const why = (e as { code?: string })?.code ?? (e as { cause?: { code?: string } })?.cause?.code ?? (e as Error)?.message ?? "unknown error";
    return new ImageGenerationError(without(`Could not reach the image endpoint at ${endpoint.origin} (${why})`, apiKey));
  };

  try {
    const res = await post(endpoint, apiKey, body, signal);
    // The picture as base64 is a third larger than itself, and wrapped in JSON.
    const answer = await readBody(res, Math.ceil((max * 4) / 3) + 64 * 1024, "The image endpoint's answer");
    const ok = (res.statusCode ?? 0) >= 200 && (res.statusCode ?? 0) < 300;
    let parsed: any;
    try {
      parsed = JSON.parse(answer.toString("utf8"));
    } catch {
      if (!ok) throw new ImageGenerationError(`The image endpoint answered ${res.statusCode}`);
      throw new ImageGenerationError("The image endpoint did not answer with JSON");
    }
    if (!ok) {
      const said = text(parsed?.error?.message) || text(parsed?.error) || text(parsed?.message);
      // The key out first, then the cut: one that starts before the cut and ends after it would be found by neither.
      const shown = without(said, apiKey).replace(/\s+/g, " ").slice(0, 300);
      throw new ImageGenerationError(`The image endpoint answered ${res.statusCode}${shown ? `: ${shown}` : ""}`);
    }
    const first = Array.isArray(parsed?.data) ? parsed.data[0] : undefined;
    let bytes: Buffer;
    if (typeof first?.b64_json === "string" && first.b64_json) bytes = fromBase64(first.b64_json, max);
    else if (typeof first?.url === "string" && first.url.startsWith("data:")) bytes = fromBase64(first.url, max);
    else if (typeof first?.url === "string" && first.url) bytes = await download(first.url, endpoint, apiKey, signal, max);
    else throw new ImageGenerationError("The image endpoint answered, but with no picture in it");
    return picture(bytes, max);
  } catch (e) {
    throw failed(e);
  }
}

/**
 * POSTs to the endpoint and returns its answer once the headers are in. Not
 * `fetch`: its headers timeout is five minutes whatever the signal says, which
 * would cut off a request the person gave longer. Never followed elsewhere: the
 * key goes with this request, to this address, and a redirect is refused.
 */
async function post(endpoint: URL, apiKey: string, body: string | FormData, signal: AbortSignal): Promise<http.IncomingMessage> {
  // A form has its type, with the boundary, from the Response that encodes it.
  const sent = typeof body === "string" ? undefined : new Response(body);
  const bytes = sent ? Buffer.from(await sent.arrayBuffer()) : Buffer.from(body as string);
  const type = sent ? sent.headers.get("content-type") : "application/json";
  return sendRequest(endpoint, apiKey, { method: "POST", signal, body: bytes, type: type ?? undefined, what: "image endpoint" });
}

/**
 * One request to an endpoint, answered once the headers are in: the way every request to an image or video endpoint
 * is made (see `post`). `body` is the bytes of a request that has one, and `type` its content type. The key goes with
 * this request to this address and is not followed anywhere else: a redirect is refused, naming `what` the endpoint is,
 * as the error `fail` makes of it.
 */
export function sendRequest(
  endpoint: URL,
  apiKey: string,
  options: { method: "GET" | "POST"; signal: AbortSignal; body?: Buffer; type?: string; what: string; fail?: (message: string) => Error },
): Promise<http.IncomingMessage> {
  const { method, signal, body, type, what, fail = (message) => new ImageGenerationError(message) } = options;
  return new Promise((resolve, reject) => {
    const request = endpoint.protocol === "https:" ? https.request : http.request;
    const req = request(
      endpoint,
      {
        method,
        signal,
        // fetch sent one, and some endpoints sit behind a firewall that refuses a request with none.
        headers: {
          "user-agent": "pithagoras",
          ...(type ? { "content-type": type } : {}),
          ...(body ? { "content-length": body.length } : {}),
          accept: "application/json",
          ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          return reject(fail(`The ${what} answered with a redirect, which is not followed: give the address it redirects to`));
        }
        resolve(res);
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

/** A picture, if these bytes are one. */
function picture(bytes: Buffer, max: number): { bytes: Buffer; ext: string } {
  if (bytes.length > max) throw new ImageGenerationError(`The picture is over ${max / 1024 / 1024} MB`);
  const ext = pictureExt(bytes.subarray(0, 12));
  if (!ext) throw new ImageGenerationError("What the image endpoint sent is not a PNG, JPEG, GIF or WebP picture");
  return { bytes, ext };
}

/** Base64, or a data: URL holding it, decoded. */
function fromBase64(given: string, max: number): Buffer {
  const decoded = decodeBase64(given, max);
  if ("error" in decoded) {
    throw new ImageGenerationError(decoded.error === "invalid" ? "The picture the image endpoint sent is not base64" : `The picture is over ${max / 1024 / 1024} MB`);
  }
  return decoded.bytes;
}

/** A body read up to a limit, which is not read past; `fail` makes the error of one that is over it. */
export async function readBody(stream: AsyncIterable<Uint8Array> | null, max: number, what: string, fail: (message: string) => Error = (message) => new ImageGenerationError(message)): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  if (!stream) return Buffer.alloc(0);
  for await (const chunk of stream) {
    total += chunk.length;
    if (total > max) throw fail(`${what} is over ${Math.round(max / 1024 / 1024)} MB`);
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

// --- a picture sent as an address ---

/** Not somewhere on the public internet: this machine, its network, the places that are reserved. */
const NOT_PUBLIC = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3],
] as const) NOT_PUBLIC.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [["::", 128], ["::1", 128], ["64:ff9b::", 96], ["100::", 64], ["2001:db8::", 32], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]] as const) {
  NOT_PUBLIC.addSubnet(net, bits, "ipv6");
}

/** Whether `address`, as an IP address, is one on the public internet. Anything that is not an address is not. */
export function isPublicAddress(address: string): boolean {
  const bare = address.replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  const family = isIP(bare);
  if (!family) return false;
  try {
    // An IPv4 address written the IPv6 way (::ffff:10.0.0.1) is judged as the IPv4 one.
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(bare);
    return mapped ? !NOT_PUBLIC.check(mapped[1], "ipv4") : !NOT_PUBLIC.check(bare, family === 6 ? "ipv6" : "ipv4");
  } catch {
    return false;
  }
}

/**
 * Why a picture may not be fetched from `url`, or undefined when it may.
 *
 * The address comes from the endpoint, which the person chose to trust with
 * their prompts, but it names a place the endpoint picked: a signed link on a
 * storage service of the provider's, usually, and not the API's own host. So
 * two places are fetched from. The endpoint's own origin, which is the
 * person's own choice — a local server on this machine hands out its pictures
 * itself. And, over https, any host on the public internet. Never another place
 * on this machine or its network: an endpoint answering with
 * http://169.254.169.254/… or http://localhost:8080/admin would otherwise have
 * the portal fetch it. A host given by name is checked where it is connected
 * to (publicLookup); one given as an address, here.
 */
export function pictureUrlRefusal(url: URL, endpoint: URL): string | undefined {
  if (url.protocol !== "http:" && url.protocol !== "https:") return "The picture's address is not http or https";
  if (url.username || url.password) return "The picture's address has a login in it";
  if (url.origin === endpoint.origin) return undefined;
  if (url.protocol !== "https:") return `The picture is on ${url.host}, another host than the endpoint, and is only fetched from there over https`;
  if (isIP(url.hostname.replace(/^\[|\]$/g, "")) && !isPublicAddress(url.hostname)) return `The picture is at ${url.host}, which is not on the public internet`;
  return undefined;
}

/** Connects only to public addresses: checked where the connection is made, so that a name cannot answer one way here and another there. */
const publicLookup = (host: string, options: dns.LookupOptions, callback: (...args: any[]) => void): void => {
  dns.lookup(host, { ...options, all: true }, (err, found) => {
    if (err) return callback(err);
    const addresses = found as dns.LookupAddress[];
    if (!addresses.length || addresses.some((a) => !isPublicAddress(a.address))) {
      return callback(new ImageGenerationError(`The picture is on ${host}, which is not on the public internet`));
    }
    if (options.all) callback(null, addresses);
    else callback(null, addresses[0].address, addresses[0].family);
  });
};

const MAX_REDIRECTS = 3;

/** What is sent with a request for a picture: the key only to the endpoint's own origin, which is the server it was given for. */
export function downloadHeaders(url: URL, endpoint: URL, key: string): Record<string, string> {
  return { accept: "image/*", ...(url.origin === endpoint.origin && key ? { authorization: `Bearer ${key}` } : {}) };
}

/**
 * Fetches a picture from an address the endpoint gave. The key is sent only
 * to the endpoint's own origin, and each redirect is judged like the address
 * itself, so one cannot lead anywhere the address could not.
 */
function download(address: string, endpoint: URL, key: string, signal: AbortSignal, max: number, hops = 0, from: URL = endpoint): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let url: URL;
    try {
      url = new URL(address, from);
    } catch {
      return reject(new ImageGenerationError("The picture's address is not an address"));
    }
    const refusal = pictureUrlRefusal(url, endpoint);
    if (refusal) return reject(new ImageGenerationError(refusal));
    const own = url.origin === endpoint.origin;
    const get = url.protocol === "https:" ? https.get : http.get;
    const req = get(
      url,
      {
        signal,
        // A connection of its own, so what is known of one host is never taken for another's.
        agent: false,
        headers: downloadHeaders(url, endpoint, key),
        ...(own ? {} : { lookup: publicLookup }),
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const next = res.headers.location;
        if (status >= 300 && status < 400 && next) {
          res.resume();
          if (hops >= MAX_REDIRECTS) return reject(new ImageGenerationError("The picture's address redirects too often"));
          return void download(next, endpoint, key, signal, max, hops + 1, url).then(resolve, reject);
        }
        if (status !== 200) {
          res.resume();
          return reject(new ImageGenerationError(`The picture's address answered ${status}`));
        }
        if (Number(res.headers["content-length"]) > max) {
          res.destroy();
          return reject(new ImageGenerationError(`The picture is over ${max / 1024 / 1024} MB`));
        }
        const chunks: Buffer[] = [];
        let total = 0;
        res.on("data", (chunk: Buffer) => {
          total += chunk.length;
          if (total > max) {
            res.destroy();
            reject(new ImageGenerationError(`The picture is over ${max / 1024 / 1024} MB`));
          } else chunks.push(chunk);
        });
        res.on("end", () => resolve(Buffer.concat(chunks)));
        res.on("error", reject);
        res.on("close", () => {
          if (!res.complete) reject(new ImageGenerationError("The picture's download ended early"));
        });
      },
    );
    req.on("error", (e: NodeJS.ErrnoException) => {
      if (e instanceof ImageGenerationError || signal.aborted) return reject(e);
      reject(new ImageGenerationError(without(`Could not download the picture from ${url.host} (${e.code ?? e.message})`, key)));
    });
  });
}
