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
// CHROME_PATH to use a different Chrome or Chromium binary.
import { appendFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const args = process.argv.slice(2);
const maxFlag = args.indexOf("--max-pages");
const maxPages = maxFlag >= 0 ? Number(args.splice(maxFlag, 2)[1]) : 150;
const [baseArg] = args;
if (!baseArg || baseArg.startsWith("-") || !Number.isInteger(maxPages) || maxPages < 1) {
  console.error("Usage: node scripts/page-check.mjs <base URL> [--max-pages <n>]");
  console.error("Example: pnpm page-check http://127.0.0.1:3001");
  process.exit(2);
}
const base = new URL(baseArg);
if (base.protocol !== "http:" && base.protocol !== "https:") {
  console.error(`The base URL must start with http:// or https://, not ${base.protocol}`);
  process.exit(2);
}

const PAGE_TIMEOUT_MS = 30_000;
const LOADING_TIMEOUT_MS = 15_000;
const ERROR_TEXT = /Application error|This page couldn.t load|Internal Server Error|Unhandled Runtime Error/i;
const START = ["/", "/spaces", "/settings", "/audit-log"];

/** The app's routes, most specific first, so /spaces/new wins over /spaces/[alias]. */
async function routes() {
  const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src/app");
  const files = (await readdir(appDir, { recursive: true })).filter((f) => path.basename(f) === "page.tsx");
  return files
    .map((f) => {
      const segments = path
        .dirname(f)
        .split(path.sep)
        .filter((s) => s !== "." && !/^\(.*\)$/.test(s));
      const template = "/" + segments.join("/");
      const pattern = segments
        .map((s) => (s.startsWith("[...") ? ".+" : s.startsWith("[") ? "[^/]+" : s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
        .join("/");
      return { template, re: new RegExp(`^/${pattern}/?$`), dynamic: segments.filter((s) => s.startsWith("[")).length };
    })
    .sort((a, b) => a.dynamic - b.dynamic || b.template.length - a.template.length);
}

const appRoutes = await routes();
const routeOf = (pathname) => appRoutes.find((r) => r.re.test(pathname))?.template;
/** Pages that render the same components share a key. */
function keyOf(url) {
  const names = [...new Set(url.searchParams.keys())].sort().map((k) => (k === "tab" ? `tab=${url.searchParams.get(k)}` : k));
  return `${routeOf(url.pathname) ?? url.pathname}${names.length ? "?" + names.join("&") : ""}`;
}

const browser = await chromium
  .launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" })
  .catch((err) => {
    console.error(`Could not start Chrome: ${err.message.split("\n")[0]}`);
    console.error("Install Google Chrome, or set CHROME_PATH to a Chrome or Chromium binary.");
    process.exit(1);
  });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-US", timezoneId: "UTC" });
const page = await context.newPage();

// Everything the browser reports is filed under the page being checked.
let issues = [];
const sameOrigin = (u) => {
  try {
    return new URL(u).origin === base.origin;
  } catch {
    return false;
  }
};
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

const queue = START.map((p) => new URL(p, base));
const seen = new Set();
const results = [];
while (queue.length && results.length < maxPages) {
  const url = queue.shift();
  const key = keyOf(url);
  if (seen.has(key)) continue;
  seen.add(key);

  issues = [];
  const started = Date.now();
  let links = [];
  let finalKey = key;
  try {
    const res = await page.goto(url.href, { waitUntil: "networkidle", timeout: PAGE_TIMEOUT_MS });
    const final = new URL(page.url());
    finalKey = keyOf(final);
    seen.add(finalKey);
    if (!res) issues.push("no response");
    else if (res.status() >= 400) issues.push(`page answered ${res.status()}`);
    // Route loading states are skeletons; a page whose data never arrives keeps them.
    await page
      .waitForFunction(() => !document.querySelector('[data-slot="skeleton"]'), null, { timeout: LOADING_TIMEOUT_MS })
      .catch(() => issues.push(`still loading after ${LOADING_TIMEOUT_MS / 1000} s`));
    if (!(await page.locator("h1").count())) issues.push("no h1 heading");
    if (ERROR_TEXT.test(await page.locator("body").innerText())) issues.push("shows an error page");
    links = await page.$$eval("a[href]", (as) => as.filter((a) => !a.hasAttribute("download")).map((a) => a.href));
  } catch (err) {
    issues.push(`could not open: ${err.message.split("\n")[0]}`);
  }
  const ms = Date.now() - started;
  results.push({ path: url.pathname + url.search, keys: [key, finalKey], ms, issues: [...new Set(issues)] });
  const last = results.at(-1);
  console.log(`${last.issues.length ? "FAIL" : "ok  "}  ${(ms / 1000).toFixed(1).padStart(5)} s  ${last.path}`);
  for (const issue of last.issues) console.log(`        ${issue}`);

  for (const href of links) {
    const next = new URL(href);
    next.hash = "";
    if (next.origin !== base.origin || next.pathname.startsWith("/api/") || next.pathname.startsWith("/_next/")) continue;
    if (!seen.has(keyOf(next))) queue.push(next);
  }
}
await browser.close();

const failed = results.filter((r) => r.issues.length);
const reached = new Set(results.flatMap((r) => r.keys.map((k) => k.split("?")[0])));
const unreached = appRoutes.map((r) => r.template).filter((t) => !reached.has(t));
const spaceReached = reached.has("/spaces/[alias]");
const lines = [
  `${results.length} pages opened, ${failed.length} failed${queue.length && results.length >= maxPages ? ` (stopped at --max-pages ${maxPages})` : ""}.`,
  ...(spaceReached ? [] : ["No space page was reached. Seed the database first (pnpm demo:seed)."]),
  ...(unreached.length ? [`Routes no link reached: ${unreached.join(", ")}`] : []),
];
console.log("\n" + lines.join("\n"));

if (process.env.GITHUB_STEP_SUMMARY) {
  const rows = results.map((r) => `| ${r.issues.length ? "fail" : "ok"} | \`${r.path}\` | ${(r.ms / 1000).toFixed(1)} s | ${r.issues.join("<br>").replaceAll("|", "\\|")} |`);
  const summary = ["## Page check", "", ...lines, "", "| Result | Page | Time | Issues |", "|---|---|---|---|", ...rows, ""].join("\n");
  await appendFile(process.env.GITHUB_STEP_SUMMARY, summary + "\n");
}
process.exit(failed.length || !spaceReached ? 1 : 0);
