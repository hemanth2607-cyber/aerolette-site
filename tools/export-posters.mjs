/* ============================================================
   export-posters.mjs — Aerolette poster + OG export
   Run from the site root:
     npm i playwright
     npx playwright install chromium
     node tools/export-posters.mjs
   Serves the site on 127.0.0.1, opens each set-piece page in
   Chromium at 1440x900 and 390x844, screenshots the stage's
   sticky viewport at scroll progress 0 / .25 / .5 / .75 / 1,
   and writes the poster stills (hold-frame progress per piece)
   as webp into assets/posters/, plus assets/og.jpg (1200x630).
   If Playwright is not installed, this fails with a clear
   message telling the user how to install it — it never
   silently produces nothing.
   ============================================================ */

import http from "node:http";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SITE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const POSTER_DIR = path.join(SITE_ROOT, "assets", "posters");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".hdr": "application/octet-stream",
  ".woff2": "font/woff2",
};

/* Egress proxy: this VM reaches the public internet (CDNs, fonts)
   only through an authenticated proxy set in the environment.
   Chromium cannot authenticate to it directly (see
   tools/egress-proxy.mjs), so start the local forward proxy and
   point Chromium at that instead. Returns the launch options, or
   an empty set when no egress proxy is configured. */
import { startLocalProxy } from "./egress-proxy.mjs";

let localProxy = null;
async function launchOptions() {
  if (!localProxy) localProxy = await startLocalProxy();
  if (!localProxy) return {};
  return { proxy: localProxy.proxy, args: localProxy.args };
}
/* Each set-piece page, its stage selector, its poster hold-frame
   progress, and the tier the export renders it at. The stills are
   shot at the viewport's own resolution, so a lower tier is the
   same scene with fewer pixels — and SwiftShader stays fast enough
   that the compositor can produce a screenshot. PCB renders at
   medium: at low its depth-of-field pass is off and the focus
   pulls stop reading, and the scene loses its depth. Server
   renders at low: at medium/1440 the renderer dies in this VM
   (the page is gone within seconds of the module loading, twice,
   while the same scene survives at low/390 for 40s+ and the PCB
   survives at medium/1440) — the low still is the same blade,
   sleds and bone studio, just without the depth-of-field pass and
   the grain, the same trade the keyboard poster already makes. */
const PIECES = [
  { name: "keyboard", page: "index.html", selector: '[data-setpiece="keyboard"]', posterProgress: 0.38, tier: "low", posterSettleMs: 3500 },
  { name: "pcb", page: "product.html", selector: '[data-setpiece="pcb"]', posterProgress: 0.5, tier: "medium", posterSettleMs: 8000 },
  { name: "server", page: "about.html", selector: '[data-setpiece="server"]', posterProgress: 0.82, tier: "low", posterSettleMs: 12000 },
];
const PROGRESSES = [0, 0.25, 0.5, 0.75, 1];
const VIEWPORTS = [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
];

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      try {
        const url = new URL(req.url, "http://127.0.0.1");
        let rel = decodeURIComponent(url.pathname).replace(/^\/+/, "");
        if (!rel) rel = "index.html";
        const file = path.join(SITE_ROOT, rel);
        if (!file.startsWith(SITE_ROOT)) {
          res.writeHead(403);
          res.end("Forbidden");
          return;
        }
        const data = await fs.readFile(file);
        res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
        res.end(data);
      } catch (err) {
        res.writeHead(404);
        res.end("Not found");
      }
    });
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

async function loadPlaywright() {
  /* ESM import() ignores NODE_PATH, so a plain import("playwright")
     only resolves from a node_modules next to this script. Try that
     first, then the shared /tmp/pw install this VM keeps. */
  try {
    return (await import("playwright")).chromium;
  } catch { /* fall through to the shared install */ }
  try {
    const { createRequire } = await import("node:module");
    const { pathToFileURL } = await import("node:url");
    const req = createRequire(import.meta.url);
    const resolved = req.resolve("playwright", { paths: ["/tmp/pw", SITE_ROOT] });
    const mod = await import(pathToFileURL(resolved).href);
    /* CJS module imported as ESM: named exports are not detected, the
       API lives on the default export. */
    return mod.chromium || (mod.default && mod.default.chromium) || null;
  } catch { /* fall through to the install message */ }
  return null;
}

async function main() {
  const chromium = await loadPlaywright();
  if (!chromium) {
    console.error(
      "\nPlaywright is not installed, so no posters were exported.\n"
      + "Install it from the site root, then run this script again:\n"
      + "  npm i playwright\n"
      + "  npx playwright install chromium\n"
      + "  node tools/export-posters.mjs\n"
    );
    process.exit(1);
  }

  /* --only pcb,server re-exports just those pieces (used after a
     crash mid-run, or after editing one set-piece). Without it,
     every piece is exported. */
  const onlyIdx = process.argv.indexOf("--only");
  const only = onlyIdx >= 0
    ? process.argv[onlyIdx + 1].split(",").map((s) => s.trim())
    : null;
  const pieces = only ? PIECES.filter((p) => only.includes(p.name)) : PIECES;
  if (only && !pieces.length) {
    console.error(`No pieces match --only ${process.argv[onlyIdx + 1]}. Known: ${PIECES.map((p) => p.name).join(", ")}`);
    process.exit(1);
  }

  await fs.mkdir(POSTER_DIR, { recursive: true });
  const server = await serve();
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  const exported = [];
  const skipped = [];

  const launchOpts = await launchOptions();
  try {
    for (const piece of pieces) {
      /* Skip a page that does not exist yet instead of failing the
         whole run; the summary says so plainly. */
      const pagePath = path.join(SITE_ROOT, piece.page);
      try {
        await fs.access(pagePath);
      } catch {
        skipped.push(`${piece.name}: ${piece.page} does not exist yet`);
        continue;
      }

      for (const vp of VIEWPORTS) {
        /* A fresh browser per viewport: the GPU process accumulates
           memory across WebGL contexts, and on this VM a browser
           that has already shot a 1440 set-piece dies on the next
           390 capture (twice, at the first pcb-390 screenshot).
           One browser per viewport keeps each lifetime to six
           screenshots, and a crash in one viewport cannot take
           the other viewport's stills with it. */
        const browser = await chromium.launch(launchOpts);
        try {
        const context = await browser.newContext({ viewport: vp });
        /* Posters are stills at the viewport's own resolution, so
           render at the piece's export tier (see PIECES): the same
           scene, fewer pixels, and SwiftShader stays fast enough
           that the compositor can actually produce a screenshot.
           Without this the capture times out while the GPU process
           is saturated — the failure this run kept hitting. */
        await context.addInitScript((tier) => {
          try { sessionStorage.setItem("aerolette-tier", tier); } catch (e) { /* ignore */ }
        }, piece.tier);
        const page = await context.newPage();
        const url = `${base}/${piece.page}`;
        const response = await page.goto(url, { waitUntil: "load", timeout: 30000 });
        if (!response || response.status() >= 400) {
          skipped.push(`${piece.name} @ ${vp.width}: ${url} returned ${response ? response.status() : "no response"}`);
          await context.close();
          continue;
        }

        /* Find the stage. */
        const selector = piece.selector;
        if (!await page.locator(selector).count()) {
          skipped.push(`${piece.name} @ ${vp.width}: no stage element found on ${piece.page}`);
          await context.close();
          continue;
        }

        /* Scroll the stage to a progress, wait for the module to
           load and the frame to settle, then shoot the sticky
           viewport (the stage fills it while pinned). */
        const shootAt = async (progress, outFile, waitMs = 3500) => {
          await page.evaluate(({ selector, progress }) => {
            const el = document.querySelector(selector);
            const rect = el.getBoundingClientRect();
            const top = window.scrollY + rect.top;
            const total = rect.height - window.innerHeight;
            window.scrollTo(0, top + Math.max(0, total) * progress);
          }, { selector, progress });
          /* Let the lazy module load and the damped camera settle.
             The camera chases scroll progress with a critically-
             damped follow, and the tick caps dt at 0.05s — so at
             SwiftShader frame rates the simulated time runs far
             slower than real time, and 3.5s only carries the
             damped progress part-way to the target. The poster
             still gets the piece's longer posterSettleMs: the
             server hold frame needs the damped progress past 0.78
             (last sled seated, LED green), which takes ~12s here.
             Progress shots keep the short wait; they are states
             along the scroll, not the hold frame. */
          await page.waitForTimeout(waitMs);
          /* The poster is the scene, not the page: hide the header,
             the DOM headline/panel and the caption before shooting,
             or the still would bake in a second nav bar and a second
             headline. The trio copy and panel are hidden with
             visibility, not display: removing them from the grid
             would reflow the stage out of the centre column, and
             the poster crop is cut from the centre of the frame.
             The overlay and panel are DOM — they render on
             top of the poster at runtime, so the poster must not
             carry them. The hero bottom fade is also part of the
             live sticky, not the still: blank it so it is not
             doubled when the real fade sits over the poster. */
          await page.addStyleTag({
            content: ".site-nav,.stage__overlay,.stage__poster figcaption,.loader{display:none!important}.live-panel,.setpiece-trio__copy{visibility:hidden!important}.stage--hero .stage__sticky::after{background:none!important}",
          });
          /* Screenshots stall while SwiftShader is saturated; give
             the capture two minutes and one retry instead of dying
             on the 30s default. */
          try {
            await page.screenshot({ path: outFile, type: "webp", quality: 82, timeout: 120000 });
          } catch (err) {
            await page.waitForTimeout(2000);
            await page.screenshot({ path: outFile, type: "webp", quality: 82, timeout: 120000 });
          }
          exported.push(outFile);
        };

        /* The poster still: the hold frame, shot BEFORE the progress
           sweep. Panel rows flip to "Done" and never un-flip, so a
           hold frame shot after the p100 step would show every row
           Done instead of the hold frame's own state. */
        await shootAt(
          piece.posterProgress,
          path.join(POSTER_DIR, `${piece.name}-${vp.width}.webp`),
          piece.posterSettleMs || 3500
        );
        /* OG image: Home hero at desktop size, 1200x630 crop,
           taken from the hold frame while we are still on it —
           before the progress sweep scrolls the page on. */
        if (piece.name === "keyboard" && vp.width === 1440) {
          const ogPath = path.join(SITE_ROOT, "assets", "og.jpg");
          await page.screenshot({
            path: ogPath,
            type: "jpeg",
            quality: 84,
            timeout: 120000,
            clip: { x: 120, y: 0, width: 1200, height: 630 }, // centred crop of the 1440x900 hero
          });
          exported.push(ogPath);
        }
        for (const p of PROGRESSES) {
          const pct = Math.round(p * 100);
          await shootAt(p, path.join(POSTER_DIR, `${piece.name}-${vp.width}-p${pct}.webp`));
        }

        await context.close();
        } finally {
          /* A crashed viewport must not leave its browser behind:
             orphaned headless-shell processes kept the GPU spinning
             at 140% CPU and the VM out of memory after a failed run. */
          await browser.close().catch(() => {});
        }
      }
    }
  } finally {
    server.close();
    if (localProxy) localProxy.server.close();
  }

  console.log("\nAerolette poster export — summary");
  console.log(`  Exported ${exported.length} file(s):`);
  for (const f of exported) console.log(`    ${path.relative(SITE_ROOT, f)}`);
  if (skipped.length) {
    console.log(`  Skipped ${skipped.length}:`);
    for (const s of skipped) console.log(`    ${s}`);
  }
  console.log("  Done.\n");
}

main().catch((err) => {
  console.error("Poster export failed:", err.message || err);
  process.exit(1);
});
