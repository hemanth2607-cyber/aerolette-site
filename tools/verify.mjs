/* ============================================================
   verify.mjs — Aerolette Playwright verification pass
   Run from the site root:
     node tools/verify.mjs [--out dir] [--only <name,...>]
   Serves the site on 127.0.0.1 and runs the checks the brief
   asks for, writing screenshots to tools/verify-shots/ (or
   --out) and printing a PASS/FAIL line per check with the
   measured number where there is one. Exits non-zero when any
   check fails. Needs Playwright + Chromium (see
   tools/export-posters.mjs for the install); in this sandbox
   the CDN/fonts traffic goes through tools/egress-proxy.mjs.
   ============================================================ */

import http from "node:http";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startLocalProxy } from "./egress-proxy.mjs";

const SITE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.resolve(process.argv.includes("--out")
  ? process.argv[process.argv.indexOf("--out") + 1]
  : path.join(SITE_ROOT, "tools", "verify-shots"));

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

const SETPIECES = [
  { name: "keyboard", page: "index.html", selector: '[data-setpiece="keyboard"]' },
  { name: "pcb", page: "product.html", selector: '[data-setpiece="pcb"]' },
  { name: "server", page: "about.html", selector: '[data-setpiece="server"]' },
];
const PROGRESSES = [0, 0.25, 0.5, 0.75, 1];
const VIEWPORTS = [
  { name: "1440", width: 1440, height: 900 },
  { name: "390", width: 390, height: 844 },
];

const results = [];
function check(name, pass, evidence) {
  results.push({ name, pass, evidence });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${evidence ? " — " + evidence : ""}`);
}

async function loadPlaywright() {
  try { return (await import("playwright")).chromium; } catch { /* shared install */ }
  try {
    const { createRequire } = await import("node:module");
    const { pathToFileURL: toUrl } = await import("node:url");
    const req = createRequire(import.meta.url);
    const resolved = req.resolve("playwright", { paths: ["/tmp/pw", SITE_ROOT] });
    const mod = await import(toUrl(resolved).href);
    return mod.chromium || (mod.default && mod.default.chromium) || null;
  } catch { return null; }
}

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      try {
        const url = new URL(req.url, "http://127.0.0.1");
        let rel = decodeURIComponent(url.pathname).replace(/^\/+/, "");
        if (!rel) rel = "index.html";
        const file = path.join(SITE_ROOT, rel);
        if (!file.startsWith(SITE_ROOT)) { res.writeHead(403); res.end("Forbidden"); return; }
        const data = await fs.readFile(file);
        res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
        res.end(data);
      } catch { res.writeHead(404); res.end("Not found"); }
    });
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

/* Scroll the stage to a progress with plain scroll math (the same
   formula core.js uses), then wait for the module and the damped
   camera to settle. */
async function scrollToProgress(page, selector, progress) {
  await page.evaluate(({ selector, progress }) => {
    const el = document.querySelector(selector);
    const rect = el.getBoundingClientRect();
    const top = window.scrollY + rect.top;
    const total = rect.height - window.innerHeight;
    window.scrollTo(0, top + Math.max(0, total) * progress);
  }, { selector, progress });
  await page.waitForTimeout(1600);
}

async function panelStates(page) {
  return page.evaluate(() => [...document.querySelectorAll(".live-panel__status")]
    .map((s) => s.textContent.trim()));
}

/* Screenshot with a generous timeout and one retry: captures stall
   while SwiftShader is saturated by the live 3D, and the 30s
   default dies on it. */
async function shot(page, file, type = "webp") {
  const opts = { path: file, type, quality: 82, timeout: 120000 };
  try {
    await page.screenshot(opts);
  } catch (err) {
    await page.waitForTimeout(2000);
    await page.screenshot(opts);
  }
}

async function main() {
  const chromium = await loadPlaywright();
  if (!chromium) {
    console.error("Playwright is not installed. Run: npm i playwright && npx playwright install chromium");
    process.exit(1);
  }
  const only = process.argv.includes("--only")
    ? process.argv[process.argv.indexOf("--only") + 1].split(",").map((s) => s.trim())
    : null;
  const want = (name) => !only || only.some((o) => name.startsWith(o));

  await fs.mkdir(OUT, { recursive: true });
  const server = await serve();
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  const localProxy = await startLocalProxy();
  const launchOpts = localProxy ? { proxy: localProxy.proxy, args: localProxy.args } : {};
  const browser = await chromium.launch(launchOpts);

  try {
    /* ---------- 1. Set-piece screenshots at every progress ---------- */
    if (want("shots")) {
      for (const piece of SETPIECES) {
        for (const vp of VIEWPORTS) {
          /* A fresh browser per (piece, viewport): the GPU process
             accumulates memory across WebGL contexts, and on this VM
             a browser that has already shot several set-pieces times
             out on the next capture (the run died on pcb@1440 p25
             after keyboard completed). One browser per viewport
             keeps each lifetime to five screenshots. */
          const shotBrowser = await chromium.launch(launchOpts);
          try {
          const ctx = await shotBrowser.newContext({ viewport: { width: vp.width, height: vp.height } });
          /* Screenshots are for the live 3D, not the tier system: pin
             the low tier so SwiftShader keeps the piece alive instead
             of parking it mid-sweep (the perf section below measures
             the default tier separately, honestly). */
          await ctx.addInitScript(() => {
            try { sessionStorage.setItem("aerolette-tier", "low"); } catch (e) { /* ignore */ }
          });
          const page = await ctx.newPage();
          const errors = [];
          page.on("pageerror", (e) => errors.push(e.message));
          /* The optional HDRI probe 404s by design (assets/studio.hdr
             does not ship; the set-pieces fall back to a procedural
             environment). The console message for a failed resource
             carries no URL in its text, so whitelist by location.
             Every other console error is a failure. */
          page.on("console", (m) => {
            if (m.type() !== "error") return;
            const loc = m.location();
            if ((loc && loc.url && loc.url.includes("studio.hdr"))
              || m.text().includes("studio.hdr")) return;
            errors.push(m.text() + (loc && loc.url ? ` [${loc.url}]` : ""));
          });
          await page.goto(`${base}/${piece.page}`, { waitUntil: "load", timeout: 60000 });
          await page.waitForTimeout(4000); // loader + lazy module + compile
          const canvas = await page.evaluate(() => !!document.getElementById("gl-canvas"));
          check(`shots/${piece.name}@${vp.name} canvas created`, canvas,
            canvas ? "gl-canvas exists" : "no canvas — set-piece did not boot");
          let lastDone = 0;
          for (const p of PROGRESSES) {
            await scrollToProgress(page, piece.selector, p);
            const pct = Math.round(p * 100);
            await shot(page, path.join(OUT, `${piece.name}-${vp.name}-p${pct}.webp`));
            const states = await panelStates(page);
            /* The panel is driven by the set-piece's own events in
               live mode and by evenly-spaced thresholds in fallback
               mode, and the damped camera trails the scroll at low
               frame rates — so the counts at a given progress are
               NOT the threshold schedule. What must hold: rows flip
               in order, never un-flip, and all five are Done by p100. */
            const doneIdx = states.map((s, i) => (s === "Done" ? i : -1)).filter((i) => i >= 0);
            const inOrder = doneIdx.every((v, j) => v === j);
            const done = doneIdx.length;
            const monotonic = done >= lastDone;
            lastDone = done;
            check(`shots/${piece.name}@${vp.name} p${pct} panel rows`,
              inOrder && monotonic && (p === 1 ? done === 5 : true),
              `${done}/5 Done (${states.join(",")})`);
          }
          if (errors.length) check(`shots/${piece.name}@${vp.name} console errors`, false, errors.slice(0, 3).join(" | "));
          await ctx.close();
          } finally {
            /* A crashed viewport must not leave its browser behind:
               orphaned headless-shell processes kept the GPU spinning
               and the VM out of memory after a failed run. */
            await shotBrowser.close().catch(() => {});
          }
        }
      }
    }

    /* ---------- 2. CLS + frame time at the default tier ---------- */
    if (want("perf")) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await ctx.newPage();
      await page.goto(`${base}/index.html`, { waitUntil: "load", timeout: 60000 });
      await page.evaluate(() => {
        window.__cls = 0;
        new PerformanceObserver((list) => {
          for (const e of list.getEntries()) if (!e.hadRecentInput) window.__cls += e.value;
        }).observe({ type: "layout-shift", buffered: true });
        window.__frames = [];
        let last = performance.now();
        const loop = (t) => { window.__frames.push(t - last); last = t; requestAnimationFrame(loop); };
        requestAnimationFrame(loop);
      });
      await page.waitForTimeout(4000);
      await scrollToProgress(page, '[data-setpiece="keyboard"]', 0.5);
      await page.waitForTimeout(3000);
      const perf = await page.evaluate(() => {
        const f = window.__frames.slice(10); // skip warm-up
        f.sort((a, b) => a - b);
        return {
          cls: window.__cls,
          medianMs: f.length ? f[Math.floor(f.length / 2)] : null,
          p95Ms: f.length ? f[Math.floor(f.length * 0.95)] : null,
          frames: f.length,
        };
      });
      check("perf/CLS index", perf.cls < 0.1, `CLS=${perf.cls.toFixed(4)} (target < 0.1)`);
      check("perf/frame time median", perf.medianMs !== null && perf.medianMs < 16,
        `median=${perf.medianMs?.toFixed(1)}ms p95=${perf.p95Ms?.toFixed(1)}ms over ${perf.frames} frames (target <16ms)`);
      await ctx.close();
    }

    /* ---------- 3. Reduced motion: poster frames, panel completes ---------- */
    if (want("reduced-motion")) {
      const ctx = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        reducedMotion: "reduce",
      });
      const page = await ctx.newPage();
      await page.goto(`${base}/index.html`, { waitUntil: "load", timeout: 60000 });
      await page.waitForTimeout(2500);
      const rm = await page.evaluate(() => ({
        motion: document.documentElement.dataset.motion,
        canvas: !!document.getElementById("gl-canvas"),
        posterHidden: document.querySelector(".stage__poster")?.classList.contains("stage__poster--hidden"),
      }));
      check("reduced-motion/no canvas", rm.motion === "reduce" && !rm.canvas,
        `data-motion=${rm.motion}, canvas=${rm.canvas}`);
      check("reduced-motion/poster visible", rm.posterHidden === false, "poster not hidden");
      await scrollToProgress(page, '[data-setpiece="keyboard"]', 1);
      const states = await panelStates(page);
      check("reduced-motion/panel completes", states.every((s) => s === "Done"),
        states.join(","));
      await shot(page, path.join(OUT, "reduced-motion-p100.webp"));
      await ctx.close();
    }

    /* ---------- 4. WebGL disabled: poster stays, content intact ---------- */
    if (want("webgl-off")) {
      const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page2 = await ctx2.newPage();
      await page2.addInitScript(() => {
        HTMLCanvasElement.prototype.getContext = function (type, ...args) {
          if (typeof type === "string" && type.includes("webgl")) return null;
          return HTMLCanvasElement.prototype.getContext.call(this, type, ...args);
        };
      });
      await page2.goto(`${base}/index.html`, { waitUntil: "load", timeout: 60000 });
      await page2.waitForTimeout(3000);
      const st = await page2.evaluate(() => {
        const c = document.getElementById("gl-canvas");
        return {
          /* The canvas element may exist (created before the renderer
             constructor threw); what matters is that it is hidden. */
          canvasHidden: c ? !!c.hidden : true,
          posterHidden: document.querySelector(".stage__poster")?.classList.contains("stage__poster--hidden"),
          headline: document.querySelector("h1")?.textContent?.trim().slice(0, 40),
          navLinks: [...document.querySelectorAll("header nav a")].map((a) => a.textContent.trim()),
        };
      });
      check("webgl-off/poster stays", st.canvasHidden === true && st.posterHidden === false,
        `canvasHidden=${st.canvasHidden}, posterHidden=${st.posterHidden}`);
      check("webgl-off/content intact", !!st.headline && st.navLinks.length >= 5,
        `h1="${st.headline}", nav=${st.navLinks.join("|")}`);
      await shot(page2, path.join(OUT, "webgl-off.webp"));
      await ctx2.close();
    }

    /* ---------- 5. JavaScript disabled ---------- */
    if (want("js-off")) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, javaScriptEnabled: false });
      const page = await ctx.newPage();
      await page.goto(`${base}/index.html`, { waitUntil: "load", timeout: 60000 });
      await page.waitForTimeout(1500);
      const st = await page.evaluate(() => ({
        headline: document.querySelector("h1")?.textContent?.trim().slice(0, 40),
        navLinks: [...document.querySelectorAll("header nav a")].map((a) => a.getAttribute("href")),
        cta: [...document.querySelectorAll("a")].some((a) => a.textContent.includes("Book a demo")),
        posterVisible: (() => {
          const img = document.querySelector(".stage__poster img");
          return img ? img.complete && img.naturalWidth > 0 : false;
        })(),
        panelRows: document.querySelectorAll("[data-panel-row]").length,
        /* The loader is hidden by JS; with JS off it must not trap
           the page behind it (a <noscript> style hides it). */
        loaderCovers: (() => {
          const l = document.getElementById("loader");
          if (!l) return false;
          const cs = getComputedStyle(l);
          const r = l.getBoundingClientRect();
          return cs.display !== "none" && cs.visibility !== "hidden"
            && parseFloat(cs.opacity) > 0.5 && r.width > 100 && r.height > 100;
        })(),
      }));
      check("js-off/content renders", !!st.headline && st.navLinks.length >= 5,
        `h1="${st.headline}", nav hrefs=${st.navLinks.join(",")}`);
      check("js-off/loader does not cover content", st.loaderCovers === false,
        st.loaderCovers ? "loader still covers the viewport" : "loader hidden");
      check("js-off/CTA present", st.cta, "Book a demo link present");
      check("js-off/poster image loads", st.posterVisible, "poster img complete");
      check("js-off/panel rows present", st.panelRows === 5, `${st.panelRows} rows`);
      await shot(page, path.join(OUT, "js-off.webp"));
      await ctx.close();
    }

    /* ---------- 6. Slow 3G ---------- */
    if (want("slow-3g")) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await ctx.newPage();
      const cdp = await ctx.newCDPSession(page);
      await cdp.send("Network.enable");
      await cdp.send("Network.emulateNetworkConditions", {
        offline: false, latency: 400, downloadThroughput: (400 * 1024) / 8, uploadThroughput: (400 * 1024) / 8,
      });
      await page.goto(`${base}/index.html`, { waitUntil: "domcontentloaded", timeout: 60000 });
      const loaderAt1s = await page.evaluate(() => {
        const l = document.getElementById("loader");
        return l ? !l.classList.contains("loader--done") : null;
      });
      await page.waitForTimeout(9000);
      const st = await page.evaluate(() => ({
        loaderDone: document.getElementById("loader")?.classList.contains("loader--done"),
        headline: document.querySelector("h1")?.textContent?.trim().slice(0, 30),
      }));
      check("slow-3g/loader shows then clears", loaderAt1s !== false && st.loaderDone === true,
        `loader visible early=${loaderAt1s}, done after 9s=${st.loaderDone}, h1="${st.headline}"`);
      await shot(page, path.join(OUT, "slow-3g.webp"));
      await ctx.close();
    }

    /* ---------- 7. Anchor + skip links under Lenis ---------- */
    if (want("anchors")) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await ctx.newPage();
      await page.goto(`${base}/index.html`, { waitUntil: "load", timeout: 60000 });
      await page.waitForTimeout(3000);
      /* The only hash link is the skip link to #main, and scrolling
         to it from the top is a no-op — so scroll down first, then
         take the keyboard path: Tab to the skip link, Enter. */
      await scrollToProgress(page, '[data-setpiece="keyboard"]', 0.5);
      const before = await page.evaluate(() => window.scrollY);
      await page.keyboard.press("Tab");
      const focused = await page.evaluate(() => document.activeElement?.className);
      await page.keyboard.press("Enter");
      await page.waitForTimeout(3000);
      const after = await page.evaluate(() => ({
        scrollY: window.scrollY,
        hash: window.location.hash,
        active: document.activeElement?.id || document.activeElement?.tagName,
      }));
      check("anchors/skip link scrolls to top", after.scrollY < before && after.hash === "#main",
        `scrollY ${Math.round(before)} → ${Math.round(after.scrollY)}, hash=${after.hash}, focused link=${focused}`);
      check("anchors/skip link moves focus to main", after.active === "main",
        `activeElement=${after.active}`);
      await ctx.close();
    }

    /* ---------- 8. ?tier=Team prefill ---------- */
    if (want("tier-prefill")) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await ctx.newPage();
      await page.goto(`${base}/contact.html?tier=Team`, { waitUntil: "load", timeout: 60000 });
      await page.waitForTimeout(1500);
      const note = await page.evaluate(() => document.getElementById("note")?.value);
      check("tier-prefill/Team", note === "I'm interested in the Team plan.",
        `note="${note}"`);
      await ctx.close();
    }

    /* ---------- 9. Pricing at 819px (stacked) vs 821px (table) ---------- */
    if (want("pricing-breakpoint")) {
      for (const w of [819, 821]) {
        const ctx = await browser.newContext({ viewport: { width: w, height: 900 } });
        const page = await ctx.newPage();
        await page.goto(`${base}/pricing.html`, { waitUntil: "load", timeout: 60000 });
        await page.waitForTimeout(2000);
        const layout = await page.evaluate(() => {
          /* At ≤820px the table is restyled into stacked rows (tr
             becomes display:block, thead is clipped); the table
             element itself stays visible, so read the row display. */
          const tr = document.querySelector(".price-table tbody tr");
          const thead = document.querySelector(".price-table thead");
          return {
            rowDisplay: tr ? getComputedStyle(tr).display : null,
            theadWidth: thead?.getBoundingClientRect().width,
            vw: window.innerWidth,
          };
        });
        await shot(page, path.join(OUT, `pricing-${w}.webp`));
        const stacked = layout.rowDisplay === "block";
        check(`pricing-breakpoint/${w}px`, w === 819 ? stacked : !stacked,
          `tr display=${layout.rowDisplay}, thead width=${layout.theadWidth?.toFixed(0)}px`);
        await ctx.close();
      }
    }
  } finally {
    await browser.close();
    server.close();
    if (localProxy) localProxy.server.close();
  }

  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
  if (failed.length) {
    console.log("Failures:");
    for (const f of failed) console.log(`  - ${f.name}: ${f.evidence || ""}`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("Verify failed:", err.message || err);
  process.exit(1);
});
