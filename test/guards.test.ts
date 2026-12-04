import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * AGENTS.md: every Server Action and Route Handler calls the DAL. This test
 * reads the source and fails when an exported handler or action has no call to
 * a guard, so a new "small" action cannot ship without one. It proves a guard
 * is called, not that the permission is the right one; the service tests cover that.
 *
 * Checked: each exported GET/POST/... of src/app/**\/route.ts (not api/auth,
 * which Better Auth owns), each export of a file that starts with "use server",
 * and each inline "use server" function (the one in the space home page).
 * A function passes when it calls a DAL guard, or a function of the same file
 * that does (lookup, authorize, guarded, ...), or a delegate listed below.
 */

const DAL_GUARDS = ["requirePermission", "requireUser", "requireUserOrRedirect"];

/** Shared handlers that the thin route files call. Each one is checked on its own below. */
const DELEGATES: Record<string, string> = {
  downloadReviewFiles: "src/server/audits/review-files-http.ts",
  uploadReviews: "src/server/audits/review-files-http.ts",
};

const HTTP_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);
const ROOT = path.resolve(__dirname, "..");

interface Chunk {
  name: string;
  exported: boolean;
  /** `export type`, `export interface` */
  typeOnly: boolean;
  /** `export { a } from "x"` or `export * from "x"` */
  reexport: boolean;
  body: string;
}

function stripComments(src: string): string {
  return src.replace(/(^|\s)\/\*[\s\S]*?\*\//g, "$1").replace(/(^|\s)\/\/.*$/gm, "$1");
}

// Prettier puts every top-level declaration at column 0, so a chunk runs from one such line to the next.
const DECLARATION = /^(?:export\b|(?:async\s+)?function\b|(?:const|let|var|class|type|interface|enum)\b)/;

function chunksOf(src: string): Chunk[] {
  const chunks: Chunk[] = [];
  let lines: string[] = [];
  const flush = () => {
    const head = lines[0];
    if (head === undefined) return;
    const reexport = /^export\s*(?:\{|\*)/.test(head);
    const name = reexport ? head : (/^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\s*\*?\s*|const\s+|let\s+|var\s+|class\s+)(\w+)/.exec(head)?.[1] ?? "default");
    chunks.push({
      name,
      exported: /^export\b/.test(head),
      typeOnly: /^export\s+(?:type|interface)\b/.test(head),
      reexport,
      body: lines.join("\n"),
    });
  };
  for (const line of src.split("\n")) {
    if (DECLARATION.test(line)) {
      flush();
      lines = [line];
    } else if (lines.length) {
      lines.push(line);
    }
  }
  flush();
  return chunks;
}

function callsAny(text: string, names: ReadonlySet<string>): boolean {
  return new RegExp(`\\b(?:${[...names].join("|")})\\s*\\(`).test(text);
}

/** The DAL guards, the delegates, and every function of the file that calls one of them (to a fixed point). */
function guardNames(chunks: readonly Chunk[]): Set<string> {
  const names = new Set([...DAL_GUARDS, ...Object.keys(DELEGATES)]);
  for (let changed = true; changed; ) {
    changed = false;
    for (const c of chunks) {
      if (!names.has(c.name) && callsAny(c.body, names)) {
        names.add(c.name);
        changed = true;
      }
    }
  }
  return names;
}

/** The body of each function that starts with an indented "use server" directive, up to its closing brace. */
function inlineActions(src: string): { name: string; body: string }[] {
  const out: { name: string; body: string }[] = [];
  for (const m of src.matchAll(/^[ \t]+["']use server["'];?[ \t]*$/gm)) {
    let depth = 1;
    let end = m.index + m[0].length;
    while (end < src.length && depth > 0) {
      const ch = src[end++];
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
    }
    const before = [...src.slice(0, m.index).matchAll(/function\s+(\w+)/g)].at(-1)?.[1] ?? "(anonymous)";
    out.push({ name: `${before} (inline action)`, body: src.slice(m.index, end) });
  }
  return out;
}

/** Names of the exported handlers and actions in `source` that call no guard. */
function unguarded(source: string, isRoute: boolean): string[] {
  const src = stripComments(source);
  const chunks = chunksOf(src);
  const guards = guardNames(chunks);
  const moduleLevel = /^["']use server["']/m.test(src);
  const missing: string[] = [];
  for (const c of chunks) {
    if (!c.exported || c.typeOnly) continue;
    const checked = isRoute ? HTTP_METHODS.has(c.name) || c.reexport : moduleLevel;
    if (checked && !callsAny(c.body, guards)) missing.push(c.name);
  }
  for (const a of inlineActions(src)) if (!callsAny(a.body, guards)) missing.push(a.name);
  return missing;
}

describe("the guard scanner", () => {
  it("flags an exported action with no guard", () => {
    const src = `"use server";\nexport async function saveAction(id: string) {\n  return id;\n}\n`;
    expect(unguarded(src, false)).toEqual(["saveAction"]);
  });

  it("passes a direct guard and a guard reached through a function of the same file", () => {
    const src = `"use server";
async function lookup(alias: string) {
  return requirePermission("x.y", alias);
}
export async function a() {
  await requireUser();
}
export const b = async () => {
  await lookup("s");
};
`;
    expect(unguarded(src, false)).toEqual([]);
  });

  it("does not count a guard named only in a comment, or a helper that does not guard", () => {
    const src = `"use server";
/** Calls requirePermission( later. */
async function spaceFor(alias: string) {
  return alias;
}
export async function a() {
  // requirePermission("x", null)
  return spaceFor("s");
}
`;
    expect(unguarded(src, false)).toEqual(["a"]);
  });

  it("checks route methods only, and flags a re-exported handler", () => {
    expect(unguarded(`export const dynamic = "force-dynamic";\nexport async function GET() {\n  await requireUser();\n}\nexport async function POST() {\n  return 1;\n}\n`, true)).toEqual(["POST"]);
    expect(unguarded(`export { GET } from "./other";\n`, true)).toEqual([`export { GET } from "./other";`]);
  });

  it("passes a route that calls a listed delegate", () => {
    expect(unguarded(`export async function GET() {\n  return downloadReviewFiles({});\n}\n`, true)).toEqual([]);
  });

  it("checks an inline action inside a page", () => {
    const guarded = `export default async function Page() {\n  async function go() {\n    "use server";\n    await requirePermission("x", "s");\n  }\n  return go;\n}\n`;
    const open = `export default async function Page() {\n  await requireUserOrRedirect();\n  async function go() {\n    "use server";\n    return 1;\n  }\n  return go;\n}\n`;
    expect(unguarded(guarded, false)).toEqual([]);
    expect(unguarded(open, false)).toEqual(["go (inline action)"]);
  });
});

const sourceFiles = readdirSync(path.join(ROOT, "src"), { recursive: true, encoding: "utf8" })
  .map((f) => f.split(path.sep).join("/"))
  .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && !f.startsWith("app/api/auth/"));
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
const isRouteFile = (f: string) => /^app\/.*\/route\.ts$/.test(f);
const checkedFiles = sourceFiles.filter((f) => isRouteFile(f) || /["']use server["']/.test(read(`src/${f}`)));

describe("every Route Handler and Server Action calls a guard", () => {
  it("finds both kinds of file to check", () => {
    expect(checkedFiles.some(isRouteFile)).toBe(true);
    expect(checkedFiles.some((f) => f.endsWith("actions.ts"))).toBe(true);
  });

  it.each(checkedFiles)("src/%s", (f) => {
    const source = read(`src/${f}`);
    expect(unguarded(source, isRouteFile(f)), "exported without a call to requirePermission, requireUser or a function that calls one").toEqual([]);
    // The scanner has teeth on this file: take the guard calls out and it must report something.
    const names = [...DAL_GUARDS, ...Object.keys(DELEGATES)].join("|");
    expect(unguarded(source.replace(new RegExp(`\\b(?:${names})(?=\\s*\\()`, "g"), "noop"), isRouteFile(f))).not.toEqual([]);
  });

  it.each(Object.entries(DELEGATES))("the delegate %s calls a guard itself", (name, file) => {
    const chunks = chunksOf(stripComments(read(file)));
    const chunk = chunks.find((c) => c.exported && c.name === name);
    expect(chunk, `${name} is exported from ${file}`).toBeDefined();
    expect(callsAny(chunk!.body, new Set(DAL_GUARDS))).toBe(true);
  });
});
