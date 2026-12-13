import * as gen from "../src/server/image-generation.ts";
import { getSetting } from "../src/server/store.ts";
import { addImageProvider, parseProviderPatch, setImageTimeout, updateImageProvider } from "../src/server/image-generation.ts";

/**
 * Configures the one provider the tests ask with, as the old saveImageGeneration configured the one endpoint:
 * generation and editing are capabilities of it, and edits go to its address. The old flat field names are mapped
 * onto the provider's, and a patch merges into whatever is stored, so a test can set the address once and toggle a
 * switch on its own. What the settings would refuse throws, as the old save threw it.
 */
const RENAMED: Record<string, string> = { enabled: "generateEnabled", model: "generateModel", size: "generateSize" };

export function saveImages(patch: Record<string, any> = {}): void {
  const mapped: Record<string, any> = {};
  let timeout: unknown;
  for (const [name, value] of Object.entries(patch)) {
    if (name === "timeoutSeconds") { timeout = value; continue; }
    // There is no second address any more: edits go to the provider's own.
    if (name === "editBaseUrl" || name === "editApiKey") continue;
    mapped[RENAMED[name] ?? name] = value;
  }
  const parsed = parseProviderPatch(mapped);
  if (typeof parsed === "string") throw new Error(parsed);
  let raw: any = read();
  if (!Array.isArray(raw.providers)) {
    // A setup saved before there were providers: let it migrate and be kept, so a change goes to it and not beside it.
    gen.imageGenerationState();
    raw = read();
  }
  const existing = Array.isArray(raw.providers) && raw.providers.length > 0 ? raw.providers[0] : null;
  if (existing) updateImageProvider(existing.id, parsed);
  else if (Object.keys(parsed).length > 0) addImageProvider(parsed);
  if (timeout !== undefined) setImageTimeout(timeout === null ? null : timeout);
}

function read(): any {
  try { return JSON.parse(getSetting("image_generation") || "{}"); } catch { return {}; }
}
