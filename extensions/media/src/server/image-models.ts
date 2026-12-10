import { ImageGenerationError, readBody, sendRequest, without } from "./image-generation";

/**
 * The models an image endpoint lists, for the model menus of the settings and of the Media page: the endpoint is
 * asked at `{base}/models`, the OpenAI-style route every image server that lists models answers at, the way the
 * portal asks an LLM provider for its models. What comes back is the OpenAI shape `{ data: [{ id }] }`, or a plain
 * list of ids; anything else is said to be no list. The ids are what the settings and the page keep as a model, so
 * they are kept as they are, deduped and sorted.
 *
 * The key goes with this request, to this address, and nowhere else — the route in api/settings.ts decides when it
 * goes along, as everywhere else in this extension.
 */

/** How long the endpoint may take to answer: a list is small and quick, unlike a picture. */
const MODELS_TIMEOUT_MS = 15_000;

const text = (v: unknown): string => (typeof v === "string" ? v : "");

/** The ids of the models `json` lists, in the OpenAI shape or a plain list, deduped and sorted. */
export function parseModelList(json: unknown): string[] {
  const list: unknown[] = Array.isArray((json as { data?: unknown })?.data)
    ? ((json as { data: unknown[] }).data)
    : Array.isArray(json)
      ? json
      : [];
  const seen = new Set<string>();
  for (const item of list) {
    const id = typeof item === "string" ? item : text((item as { id?: unknown })?.id);
    if (id && id.length <= 200) seen.add(id);
  }
  return [...seen].sort();
}

/** Asks `baseUrl` for its models and returns their ids. The key goes with this request, to this address. */
export async function listModels(baseUrl: string, apiKey: string): Promise<string[]> {
  const url = new URL(baseUrl);
  // An address may already end with an image route — the one it was saved with, as endpointUrl and editEndpointUrl
  // take it off themselves: the models are listed at the base's /models, not inside a route.
  url.pathname = `${url.pathname.replace(/\/+$/, "").replace(/\/images\/(generations|edits)$/, "").replace(/\/models$/, "")}/models`;
  const signal = AbortSignal.timeout(MODELS_TIMEOUT_MS);
  let res;
  try {
    res = await sendRequest(url, apiKey, { method: "GET", signal, what: "image endpoint" });
  } catch (e) {
    throw new ImageGenerationError(
      without(`Could not reach the image endpoint at ${url.origin} (${(e as { code?: string })?.code ?? (e as Error).message})`, apiKey),
    );
  }
  const answer = await readBody(res, 1024 * 1024, "The image endpoint's answer");
  const ok = (res.statusCode ?? 0) >= 200 && (res.statusCode ?? 0) < 300;
  let parsed: unknown;
  try {
    parsed = JSON.parse(answer.toString("utf8"));
  } catch {
    throw new ImageGenerationError(
      ok ? "The image endpoint did not answer with JSON when asked for its models" : `The image endpoint answered ${res.statusCode} when asked for its models`,
    );
  }
  if (!ok) {
    const said = text((parsed as { error?: { message?: unknown } })?.error?.message) || text((parsed as { error?: unknown })?.error) || text((parsed as { message?: unknown })?.message);
    const shown = without(said, apiKey).replace(/\s+/g, " ").slice(0, 300);
    throw new ImageGenerationError(`The image endpoint answered ${res.statusCode} when asked for its models${shown ? `: ${shown}` : ""}`);
  }
  return parseModelList(parsed);
}
