/**
 * Which language a file's text is coloured as (see highlight.ts), by its name: kept apart from highlight.js, which is
 * fetched only once a code file is shown, so that the panel can ask without it.
 */

/** A file's language by what its name ends in. */
const BY_EXTENSION = new Map<string, string>(Object.entries({
  sh: "bash", bash: "bash", zsh: "bash",
  c: "c", h: "c",
  cc: "cpp", cpp: "cpp", cxx: "cpp", hh: "cpp", hpp: "cpp", hxx: "cpp",
  cs: "csharp",
  css: "css",
  diff: "diff", patch: "diff",
  go: "go",
  graphql: "graphql", gql: "graphql",
  ini: "ini", cfg: "ini", conf: "ini", toml: "ini",
  java: "java",
  js: "javascript", jsx: "javascript", mjs: "javascript", cjs: "javascript",
  json: "json", jsonc: "json", jsonl: "json",
  kt: "kotlin", kts: "kotlin",
  less: "less",
  lua: "lua",
  mk: "makefile",
  md: "markdown", markdown: "markdown", mdx: "markdown",
  m: "objectivec", mm: "objectivec",
  pl: "perl", pm: "perl",
  php: "php",
  py: "python", pyi: "python",
  r: "r",
  rb: "ruby",
  rs: "rust",
  scss: "scss",
  sql: "sql",
  swift: "swift",
  ts: "typescript", tsx: "typescript", mts: "typescript", cts: "typescript",
  html: "xml", htm: "xml", xml: "xml", svg: "xml", vue: "xml",
  yml: "yaml", yaml: "yaml",
}));

/** A file's language by its whole name, for those that have no extension. */
const BY_NAME = new Map<string, string>(Object.entries({ dockerfile: "dockerfile", makefile: "makefile", gnumakefile: "makefile" }));

/** The language a file is shown in, from its name, or null for one that is not code this knows. */
export function languageOf(filePath: string): string | null {
  const name = filePath.slice(filePath.lastIndexOf("/") + 1).toLowerCase();
  const dot = name.lastIndexOf(".");
  return (dot > 0 ? BY_EXTENSION.get(name.slice(dot + 1)) : undefined) ?? BY_NAME.get(name) ?? null;
}
