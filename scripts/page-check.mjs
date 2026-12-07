// Opens the pages of a running app in Chrome and fails if any of them breaks: an error status, an
// uncaught exception, a console error, a failed request to the app, a loading state that never ends,
// or an error page. CI runs it on the container image after each change to the dependencies.
//
//   pnpm page-check http://127.0.0.1:3001 [--max-pages 150]
//
// Run it on a database that holds the sample data (`pnpm demo:seed`, or `./scripts/stack.sh demo`),
// with the app signed in (AUTH_DEV_BYPASS). It follows links and nothing else: it clicks no button and
// submits no form. Use a throwaway database all the same, since a page that writes when opened would
// write there.
//
// Pages are grouped by route (the src/app/**/page.tsx files) and by the names of their query
// parameters, with the value of `tab` kept, and each group is opened once. So a space with 300 assets
// costs one asset page per tab, not 300. Routes that no link reached are listed at the end.
//
// It drives the Google Chrome you have installed (playwright-core downloads no browser). Set
// CHROME_PATH to use a different Chrome or Chromium binary. Tests: scripts/page-check.test.ts.
import { appendFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** @typedef {{ template: string, re: RegExp, dynamic: number }} Route */
/** @typedef {{ path: string, keys: string[], ms: number, issues: string[] }} PageResult */
/** @typedef {{ results: PageResult[], failed: PageResult[], unreached: string[], spaceReached: boolean, stoppedAtMax: boolean }} Outcome */

export const START = ["/", "/spaces", "/settings", "/audit-log"];
const ERROR_TEXT = /Application error|This page couldn.t load|Internal Server Error|Unhandled Runtime Error/i;

/**
 * The app's routes from page file paths relative to src/app, most specific first, so /spaces/new wins over /spaces/[alias].
 * @param {string[]} pageFiles
 * @returns {Route[]}
 */
export function routesFrom(pageFiles) {
  return pageFiles
    .map((f) => {
      const segments = path
        .dirname(f)
        .split(/[\\/]/)
        .filter((s) => s !== "." && !/^\(.*\)$/.test(s));
      const template = "/" + segments.join("/");
      const pattern = segments
        .map((s) => (s.startsWith("[...") ? ".+" : s.startsWith("[") ? "[^/]+" : s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
        .join("/");
      return { template, re: new RegExp(`^/${pattern}/?$`), dynamic: segments.filter((s) => s.startsWith("[")).length };
    })
    .sort((a, b) => a.dynamic - b.dynamic || b.template.length - a.template.length);
}

/**
 * Pages that render the same components share a key: the route, the query parameter names, and the tab.
 * @param {URL} url
 * @param {Route[]} routes
 * @returns {string}
 */
export function keyOf(url, routes) {
  const route = routes.find((r) => r.re.test(url.pathname))?.template ?? url.pathname;
  const names = [...new Set(url.searchParams.keys())].sort().map((k) => (k === "tab" ? `tab=${url.searchParams.get(k)}` : k));
  return `${route}${names.length ? "?" + names.join("&") : ""}`;
}

/**
 * The link as a page to open, or null: other origins, API routes, Next.js assets and downloads are not pages.
 * @param {{ href: string, download: boolean }} link
 * @param {URL} base
 * @returns {URL | null}
 */
export function pageLink({ href, download }, base) {
  if (download) return null;
  let url;
  try {
    url = new URL(href, base);
  } catch {
    return null;
  }
  url.hash = "";
  if (url.origin !== base.origin || url.pathname.startsWith("/api/") || url.pathname.startsWith("/_next/")) return null;
  return url;
}

/**
 * Opens pages in `page` (a Playwright Page) from `start`, following links, and returns what it found.
 * Everything the browser reports while a page is open is filed under that page.
 * @param {any} page
 * @param {{ base: URL, routes: Route[], maxPages?: number, start?: string[], pageTimeoutMs?: number, loadingTimeoutMs?: number, log?: (r: PageResult) => void }} options
 * @returns {Promise<Outcome>}
 */
export async function checkPages(page, { base, routes, maxPages = 150, start = START, pageTimeoutMs = 30_000, loadingTimeoutMs = 15_000, log = () => {} }) {
  const sameOrigin = (u) => {
    try {
      return new URL(u).origin === base.origin;
    } catch {
      return false;
    }
  };
  let issues = [];
  page.on("pageerror", (err) => issues.push(`uncaught exception: ${err.message.split("\n")[0]}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") issues.push(`console error: ${msg.text().split("\n")[0].slice(0, 300)}`);
  });
  page.on("requestfailed", (req) => {
    // Next.js cancels prefetches and superseded requests when the page moves on; those are not failures.
    const reason = req.failure()?.errorText ?? "";
    if (sameOrigin(req.url()) && !reason.includes("ERR_ABORTED")) issues.push(`request failed: ${req.method()} ${new URL(req.url()).pathname} (${reason})`);
  });
  page.on("response", (res) => {
    if (sameOrigin(res.url()) && res.status() >= 400) issues.push(`${res.status()} from ${res.request().method()} ${new URL(res.url()).pathname}`);
  });

  const queue = start.map((p) => new URL(p, base));
  const seen = new Set();
  const results = [];
  while (queue.length && results.length < maxPages) {
    const url = queue.shift();
    const key = keyOf(url, routes);
    if (seen.has(key)) continue;
    seen.add(key);

    issues = [];
    const started = Date.now();
    let links = [];
    let finalKey = key;
    try {
      const res = await page.goto(url.href, { waitUntil: "networkidle", timeout: pageTimeoutMs });
      finalKey = keyOf(new URL(page.url()), routes);
      seen.add(finalKey);
      if (!res) issues.push("no response");
      else if (res.status() >= 400) issues.push(`page answered ${res.status()}`);
      // Route loading states are skeletons; a page whose data never arrives keeps them.
      await page
        .waitForFunction(() => !document.querySelector('[data-slot="skeleton"]'), null, { timeout: loadingTimeoutMs })
        .catch(() => issues.push(`still loading after ${loadingTimeoutMs / 1000} s`));
      if (!(await page.locator("h1").count())) issues.push("no h1 heading");
      if (ERROR_TEXT.test(await page.locator("body").innerText())) issues.push("shows an error page");
      links = await page.$$eval("a[href]", (as) => as.map((a) => ({ href: a.href, download: a.hasAttribute("download") })));
    } catch (err) {
      issues.push(`could not open: ${err.message.split("\n")[0]}`);
    }
    const result = { path: url.pathname + url.search, keys: [key, finalKey], ms: Date.now() - started, issues: [...new Set(issues)] };
    results.push(result);
    log(result);

    for (const link of links) {
      const next = pageLink(link, base);
      if (next && !seen.has(keyOf(next, routes))) queue.push(next);
    }
  }

  const reached = new Set(results.flatMap((r) => r.keys.map((k) => k.split("?")[0])));
  return {
    results,
    failed: results.filter((r) => r.issues.length),
    unreached: routes.map((r) => r.template).filter((t) => !reached.has(t)),
    spaceReached: reached.has("/spaces/[alias]"),
    stoppedAtMax: queue.length > 0 && results.length >= maxPages,
  };
}

/**
 * The check passes when no page failed and a space page was reached (with no space, it proves nothing).
 * @param {Outcome} outcome
 */
export const passed = (outcome) => outcome.failed.length === 0 && outcome.spaceReached;

/**
 * @param {Outcome} outcome
 * @param {number} maxPages
 * @returns {string[]}
 */
export function summaryLines(outcome, maxPages) {
  return [
    `${outcome.results.length} pages opened, ${outcome.failed.length} failed${outcome.stoppedAtMax ? ` (stopped at --max-pages ${maxPages})` : ""}.`,
    ...(outcome.spaceReached ? [] : ["No space page was reached. Seed the database first (pnpm demo:seed)."]),
    ...(outcome.unreached.length ? [`Routes no link reached: ${outcome.unreached.join(", ")}`] : []),
  ];
}

async function main(argv) {
  const args = argv.slice(2);
  const maxFlag = args.indexOf("--max-pages");
  const maxPages = maxFlag >= 0 ? Number(args.splice(maxFlag, 2)[1]) : 150;
  const [baseArg] = args;
  if (!baseArg || baseArg.startsWith("-") || !Number.isInteger(maxPages) || maxPages < 1) {
    console.error("Usage: node scripts/page-check.mjs <base URL> [--max-pages <n>]");
    console.error("Example: pnpm page-check http://127.0.0.1:3001");
    return 2;
  }
  const base = new URL(baseArg);
  if (base.protocol !== "http:" && base.protocol !== "https:") {
    console.error(`The base URL must start with http:// or https://, not ${base.protocol}`);
    return 2;
  }

  const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src/app");
  const routes = routesFrom((await readdir(appDir, { recursive: true })).filter((f) => path.basename(f) === "page.tsx"));

  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }).catch((err) => {
    console.error(`Could not start Chrome: ${err.message.split("\n")[0]}`);
    console.error("Install Google Chrome, or set CHROME_PATH to a Chrome or Chromium binary.");
    return null;
  });
  if (!browser) return 1;
  let outcome;
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-US", timezoneId: "UTC" });
    outcome = await checkPages(await context.newPage(), {
      base,
      routes,
      maxPages,
      log: (r) => {
        console.log(`${r.issues.length ? "FAIL" : "ok  "}  ${(r.ms / 1000).toFixed(1).padStart(5)} s  ${r.path}`);
        for (const issue of r.issues) console.log(`        ${issue}`);
      },
    });
  } finally {
    await browser.close();
  }

  const lines = summaryLines(outcome, maxPages);
  console.log("\n" + lines.join("\n"));
  if (process.env.GITHUB_STEP_SUMMARY) {
    const rows = outcome.results.map(
      (r) => `| ${r.issues.length ? "fail" : "ok"} | \`${r.path}\` | ${(r.ms / 1000).toFixed(1)} s | ${r.issues.join("<br>").replaceAll("|", "\\|")} |`,
    );
    const summary = ["## Page check", "", ...lines, "", "| Result | Page | Time | Issues |", "|---|---|---|---|", ...rows, ""].join("\n");
    await appendFile(process.env.GITHUB_STEP_SUMMARY, summary + "\n");
  }
  return passed(outcome) ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(await main(process.argv));
