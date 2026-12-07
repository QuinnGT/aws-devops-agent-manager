import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkPages, keyOf, pageLink, passed, routesFrom, summaryLines } from "./page-check.mjs";

const routes = routesFrom([
  "(app)/page.tsx",
  "(app)/settings/page.tsx",
  "(app)/audit-log/page.tsx",
  "(app)/spaces/page.tsx",
  "(app)/spaces/new/page.tsx",
  "(app)/spaces/[alias]/page.tsx",
  "(app)/spaces/[alias]/assets/page.tsx",
  "(app)/spaces/[alias]/assets/[assetId]/page.tsx",
  "docs/[...slug]/page.tsx",
]);

describe("routesFrom", () => {
  it("drops route groups and puts the most specific route first", () => {
    expect(routes.map((r) => r.template)).toEqual([
      "/spaces/new",
      "/audit-log",
      "/settings",
      "/spaces",
      "/",
      "/spaces/[alias]/assets",
      "/spaces/[alias]",
      "/docs/[...slug]",
      "/spaces/[alias]/assets/[assetId]",
    ]);
  });

  it("matches a static segment before a dynamic one, and a catch-all over several segments", () => {
    const route = (p: string) => routes.find((r) => r.re.test(p))?.template;
    expect(route("/spaces/new")).toBe("/spaces/new");
    expect(route("/spaces/acme")).toBe("/spaces/[alias]");
    expect(route("/docs/a/b/c")).toBe("/docs/[...slug]");
    expect(route("/spaces/acme/unknown")).toBeUndefined();
  });
});

describe("keyOf", () => {
  const key = (p: string) => keyOf(new URL(p, "http://127.0.0.1:3001"), routes);

  it("gives two pages of one route the same key", () => {
    expect(key("/spaces/acme/assets/a-1")).toBe(key("/spaces/other/assets/b-2"));
  });

  it("keeps the tab's value and only the names of other query parameters", () => {
    expect(key("/spaces/acme/assets/a-1?tab=versions&to=3&from=2")).toBe("/spaces/[alias]/assets/[assetId]?from&tab=versions&to");
    expect(key("/spaces/acme/assets/a-1?tab=content")).not.toBe(key("/spaces/acme/assets/a-1?tab=versions"));
    expect(key("/spaces/acme/assets?state=all")).toBe(key("/spaces/acme/assets?state=open"));
  });

  it("falls back to the path for a page that matches no route", () => {
    expect(key("/nowhere")).toBe("/nowhere");
  });
});

describe("pageLink", () => {
  const base = new URL("http://127.0.0.1:3001");

  it("keeps links to pages of the app, without the hash", () => {
    expect(pageLink({ href: "http://127.0.0.1:3001/spaces/acme#top", download: false }, base)?.href).toBe("http://127.0.0.1:3001/spaces/acme");
  });

  it("drops other origins, API routes, Next.js assets, downloads and bad URLs", () => {
    expect(pageLink({ href: "https://docs.aws.amazon.com/", download: false }, base)).toBeNull();
    expect(pageLink({ href: "http://127.0.0.1:3001/api/jobs/1", download: false }, base)).toBeNull();
    expect(pageLink({ href: "http://127.0.0.1:3001/_next/static/a.js", download: false }, base)).toBeNull();
    expect(pageLink({ href: "http://127.0.0.1:3001/spaces/acme/export", download: true }, base)).toBeNull();
    expect(pageLink({ href: "http://[bad", download: false }, base)).toBeNull();
  });
});

// A stand-in for a Playwright Page: each path of `site` describes what the browser would load and report.
type FakeEvent =
  | { type: "pageerror"; message: string }
  | { type: "console"; level: string; text: string }
  | { type: "response"; url: string; status: number }
  | { type: "requestfailed"; url: string; errorText: string };
type FakePage = {
  status?: number;
  h1?: boolean;
  text?: string;
  skeleton?: boolean;
  redirectTo?: string;
  throws?: string;
  links?: { href: string; download?: boolean }[];
  events?: FakeEvent[];
};

const ORIGIN = "http://127.0.0.1:3001";
const base = new URL(ORIGIN);

function fakePage(site: Record<string, FakePage>) {
  const listeners = new Map<string, ((arg: unknown) => void)[]>();
  const emit = (name: string, arg: unknown) => (listeners.get(name) ?? []).forEach((fn) => fn(arg));
  let current: FakePage | undefined;
  let currentUrl = ORIGIN + "/";
  const opened: string[] = [];
  const response = (url: string, status: number) => ({ url: () => url, status: () => status, request: () => ({ method: () => "GET" }) });
  return {
    opened,
    on(name: string, fn: (arg: unknown) => void) {
      listeners.set(name, [...(listeners.get(name) ?? []), fn]);
    },
    async goto(href: string) {
      const url = new URL(href);
      opened.push(url.pathname + url.search);
      const first = site[url.pathname + url.search] ?? site[url.pathname];
      if (first?.throws) throw new Error(first.throws);
      const final = first?.redirectTo ? new URL(first.redirectTo, ORIGIN) : url;
      current = first?.redirectTo ? site[final.pathname] : first;
      currentUrl = final.href;
      const status = current ? (current.status ?? 200) : 404;
      emit("response", response(final.href, status));
      for (const e of current?.events ?? []) {
        if (e.type === "pageerror") emit("pageerror", new Error(e.message));
        if (e.type === "console") emit("console", { type: () => e.level, text: () => e.text });
        if (e.type === "response") emit("response", response(e.url, e.status));
        if (e.type === "requestfailed") emit("requestfailed", { url: () => e.url, method: () => "GET", failure: () => ({ errorText: e.errorText }) });
      }
      return { status: () => status };
    },
    url: () => currentUrl,
    async waitForFunction() {
      if (current?.skeleton) throw new Error("Timeout exceeded");
    },
    locator(selector: string) {
      return {
        count: async () => (selector === "h1" && current && current.h1 !== false ? 1 : 0),
        innerText: async () => current?.text ?? "",
      };
    },
    async $$eval() {
      return (current?.links ?? []).map((l) => ({ href: new URL(l.href, ORIGIN).href, download: l.download ?? false }));
    },
  };
}

const link = (href: string, download = false) => ({ href, download });
const issuesOf = (outcome: Awaited<ReturnType<typeof checkPages>>) => Object.fromEntries(outcome.results.map((r) => [r.path, r.issues]));

describe("checkPages", () => {
  it("opens each route once, follows only links to app pages, and passes a clean site", async () => {
    const page = fakePage({
      "/": { redirectTo: "/spaces/acme" },
      "/spaces": { links: [link("/spaces/acme"), link("/spaces/new")] },
      "/spaces/new": {},
      "/spaces/acme": { links: [link("/spaces/acme/assets")] },
      "/spaces/acme/assets": {
        links: [
          link("/spaces/acme/assets/a-1"),
          link("/spaces/acme/assets/a-2"),
          link("/spaces/acme/assets/a-1?tab=versions"),
          link("/spaces/acme/assets/a-2?tab=versions"),
          link("/api/spaces/acme/assets/a-1/file"),
          link("/spaces/acme/export", true),
          link("https://docs.aws.amazon.com/"),
        ],
      },
      "/spaces/acme/assets/a-1": {},
      "/spaces/acme/assets/a-1?tab=versions": {},
      "/settings": {},
      "/audit-log": {},
    });
    const outcome = await checkPages(page, { base, routes });

    expect(page.opened).toEqual([
      "/",
      "/spaces",
      "/settings",
      "/audit-log",
      "/spaces/acme/assets",
      "/spaces/new",
      "/spaces/acme/assets/a-1",
      "/spaces/acme/assets/a-1?tab=versions",
    ]);
    expect(outcome.failed).toEqual([]);
    expect(outcome.spaceReached).toBe(true);
    expect(outcome.unreached).toEqual(["/docs/[...slug]"]);
    expect(passed(outcome)).toBe(true);
  });

  it("reports each way a page can break, and ignores what is not the app's failure", async () => {
    const page = fakePage({
      "/": { redirectTo: "/spaces/acme" },
      "/spaces": { links: [link("/spaces/acme/assets"), link("/spaces/acme/assets/gone"), link("/spaces/new")] },
      "/spaces/acme": {
        events: [
          { type: "pageerror", message: "Cannot read properties of undefined (reading 'id')\n    at Component" },
          { type: "console", level: "error", text: "Minified React error #418" },
          { type: "console", level: "warning", text: "a warning is not a failure" },
          { type: "response", url: `${ORIGIN}/api/spaces/acme/models`, status: 500 },
          { type: "response", url: "https://example.com/pixel.gif", status: 500 },
          { type: "requestfailed", url: `${ORIGIN}/spaces/acme/plans?_rsc=1`, errorText: "net::ERR_ABORTED" },
          { type: "requestfailed", url: `${ORIGIN}/api/jobs/1`, errorText: "net::ERR_CONNECTION_RESET" },
        ],
      },
      "/spaces/acme/assets": { status: 500, h1: false, text: "Application error: a server-side exception has occurred" },
      "/spaces/acme/assets/gone": { throws: "net::ERR_CONNECTION_REFUSED at http://127.0.0.1:3001/spaces/acme/assets/gone" },
      "/settings": { skeleton: true },
      "/audit-log": { h1: false },
    });
    const outcome = await checkPages(page, { base, routes, loadingTimeoutMs: 15_000 });

    expect(issuesOf(outcome)).toEqual({
      "/": [
        "uncaught exception: Cannot read properties of undefined (reading 'id')",
        "console error: Minified React error #418",
        "500 from GET /api/spaces/acme/models",
        "request failed: GET /api/jobs/1 (net::ERR_CONNECTION_RESET)",
      ],
      "/spaces": [],
      "/settings": ["still loading after 15 s"],
      "/audit-log": ["no h1 heading"],
      "/spaces/acme/assets": ["500 from GET /spaces/acme/assets", "page answered 500", "no h1 heading", "shows an error page"],
      "/spaces/acme/assets/gone": ["could not open: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:3001/spaces/acme/assets/gone"],
      "/spaces/new": ["404 from GET /spaces/new", "page answered 404", "no h1 heading"],
    });
    expect(passed(outcome)).toBe(false);
  });

  it("stops at maxPages and says so", async () => {
    const page = fakePage({ "/": { redirectTo: "/spaces/acme" }, "/spaces/acme": {}, "/spaces": {}, "/settings": {}, "/audit-log": {} });
    const outcome = await checkPages(page, { base, routes, maxPages: 2 });

    expect(outcome.results.map((r) => r.path)).toEqual(["/", "/spaces"]);
    expect(outcome.stoppedAtMax).toBe(true);
    expect(summaryLines(outcome, 2)[0]).toBe("2 pages opened, 0 failed (stopped at --max-pages 2).");
  });

  it("fails when no space page was reached, since an empty database proves nothing", async () => {
    const page = fakePage({ "/": {}, "/spaces": {}, "/settings": {}, "/audit-log": {} });
    const outcome = await checkPages(page, { base, routes });

    expect(outcome.failed).toEqual([]);
    expect(passed(outcome)).toBe(false);
    expect(summaryLines(outcome, 150)).toContain("No space page was reached. Seed the database first (pnpm demo:seed).");
  });
});

// The same checks in a real Chrome, on pages served from this process on 127.0.0.1, to prove the
// Playwright events are wired as the fakes above assume. Skipped where Chrome is not installed,
// except in CI, where the runner has it and a missing Chrome is a failure.
describe("checkPages in Chrome", () => {
  const pages: Record<string, string> = {
    "/": '<h1>Home</h1><a href="/spaces">Spaces</a>',
    "/spaces": '<h1>Spaces</h1><a href="/spaces/acme">Acme</a>',
    "/spaces/acme":
      '<h1>Acme</h1><a href="/spaces/acme/missing">Missing</a>' +
      '<script>console.error("Minified React error #418"); setTimeout(() => { throw new Error("boom in render") }, 0)</script>',
    "/settings": '<h1>Settings</h1><div data-slot="skeleton"></div>',
    "/audit-log": "<h1>Audit log</h1>",
  };
  let server: http.Server;
  let browser: import("playwright-core").Browser | null = null;
  let origin = "";

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const body = pages[new URL(req.url ?? "/", "http://x").pathname];
      res.writeHead(body ? 200 : 404, { "content-type": "text/html" });
      // An inline icon, so Chrome requests no /favicon.ico whose 404 would land on whichever page is open.
      res.end(`<html><head><link rel="icon" href="data:,"></head><body>${body ?? "<p>Not found</p>"}</body></html>`);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const { chromium } = await import("playwright-core");
    browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }).catch((err) => {
      if (process.env.CI) throw err;
      return null;
    });
  }, 30_000);

  afterAll(async () => {
    await browser?.close();
    await new Promise((resolve) => server.close(resolve));
  });

  it("reports the console error, the uncaught exception, the 404 and the endless skeleton", async (ctx) => {
    if (!browser) return ctx.skip();
    const page = await browser.newPage();
    const outcome = await checkPages(page, { base: new URL(origin), routes, loadingTimeoutMs: 1_000 });
    const issues = issuesOf(outcome);

    expect(issues["/spaces"]).toEqual([]);
    expect(issues["/audit-log"]).toEqual([]);
    expect(issues["/settings"]).toEqual(["still loading after 1 s"]);
    expect(issues["/spaces/acme"]).toEqual(
      expect.arrayContaining(["console error: Minified React error #418", "uncaught exception: boom in render"]),
    );
    expect(issues["/spaces/acme/missing"]).toEqual(expect.arrayContaining(["404 from GET /spaces/acme/missing", "page answered 404"]));
    expect(passed(outcome)).toBe(false);
  }, 30_000);
});
