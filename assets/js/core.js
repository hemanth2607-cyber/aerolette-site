/* ============================================================
   Aerolette — core.js
   Single source of truth (DATA), one shared fixed canvas clipped
   to the stage rect, lazy set-pieces, real-progress loader,
   Lenis on every page, rolling FPS tiers, park-to-poster fallback.
   Every page works with zero JavaScript; this file only adds motion.
   ============================================================ */

/* ---------- DATA: single source of truth ---------- */
const DATA = {
  prices: { starter: 3999, team: 9999, teamAfter: 14999, domain: 999, hosting: 1999 },
  contact: { email: "hemanthg2607@gmail.com", phone: "+91 86677 46311", phoneHref: "+918667746311" },
  panels: {
    keyboard: [
      { item: "Brief received", value: "12 Nov 2026" },
      { item: "Design approved", value: "19 Nov 2026" },
      { item: "Build complete", value: "28 Nov 2026" },
      { item: "Testing passed", value: "2 Dec 2026" },
      { item: "Site live", value: "4 Dec 2026" },
    ],
    pcb: [
      { item: "Trace routed", value: "5 Nov 2026" },
      { item: "Pads plated", value: "12 Nov 2026" },
      { item: "Silkscreen printed", value: "20 Nov 2026" },
      { item: "Board tested", value: "28 Nov 2026" },
      { item: "Shipped", value: "3 Dec 2026" },
    ],
    server: [
      { item: "First site live", value: "Jan 2026" },
      { item: "Spam classifier shipped", value: "Nov 2026" },
      { item: "Sample sites built", value: "Nov 2026" },
      { item: "First client call", value: "Dec 2026" },
      { item: "Studio open for projects", value: "Dec 2026" },
    ],
  },
};
window.AEROLETTE_DATA = DATA;

const CONFIG = {
  lenisLerp: 0.094, // 0.094 — weighty, not syrupy
  loaderMinMs: 620, // 620ms floor so the wordmark reads once
  stageRootMargin: "150% 0px 150% 0px",
  fpsSampleFrames: 45, // frames per rolling sample
  fpsDowngrade: 46, // below this average, step one tier down
  fpsPosterFallback: 34, // below this on low tier, park the 3D
  dprCaps: { high: 2, medium: 1.5, low: 1 },
  assets: { hdriPath: "assets/studio.hdr" },
  canvasId: "gl-canvas",
  storeTier: "aerolette-tier",
  storeVisited: "aerolette-visited",
  storeMotion: "aerolette-motion",
};

/* ---------- tiny session store, never throws ---------- */
const store = {
  get(key) {
    try { return window.sessionStorage.getItem(key); } catch (e) { return null; }
  },
  set(key, value) {
    try { window.sessionStorage.setItem(key, value); } catch (e) { /* private mode: state just does not persist */ }
  },
};

/* ---------- reduced motion: user choice wins, then the OS ---------- */
const mediaReduced = window.matchMedia("(prefers-reduced-motion: reduce)");
let reducedMotion = store.get(CONFIG.storeMotion) === "reduce"
  || (store.get(CONFIG.storeMotion) === null && mediaReduced.matches);

function setReducedMotion(on) {
  reducedMotion = !!on;
  store.set(CONFIG.storeMotion, on ? "reduce" : "full");
  document.documentElement.dataset.motion = on ? "reduce" : "full";
  if (on) stopAllSetpieces();
}
document.documentElement.dataset.motion = reducedMotion ? "reduce" : "full";

/* ---------- data-bind: fill prices / contact from DATA ---------- */
function bindData() {
  document.querySelectorAll("[data-bind]").forEach((el) => {
    const path = el.getAttribute("data-bind") || "";
    const parts = path.split(".");
    let value = DATA;
    for (const part of parts) {
      if (value == null) break;
      value = value[part];
    }
    if (value == null) return;
    if (typeof value === "number") {
      el.textContent = "₹" + value.toLocaleString("en-IN"); // Indian grouping: 9,999 reads as 9,999
    } else if (typeof value === "string") {
      el.textContent = value;
      if (el.tagName === "A") {
        if (path === "contact.email") el.href = "mailto:" + value;
        if (path === "contact.phone") el.href = "tel:" + DATA.contact.phoneHref;
      }
    }
  });
}

/* ---------- verify panel rows match DATA; never rewrite copy ---------- */
function verifyPanels() {
  document.querySelectorAll("[data-setpiece]").forEach((stageEl) => {
    const key = stageEl.dataset.setpiece;
    const expected = DATA.panels[key];
    if (!expected) return;
    /* The trio panels live beside their stage, not inside it — the
       panel is found by its data-panel name, the same as the
       stage's. The hero panel still lives inside its stage. */
    const panel = document.querySelector('[data-panel="' + key + '"]');
    const scope = panel || stageEl;
    scope.querySelectorAll("[data-panel-row]").forEach((row) => {
      const i = Number(row.getAttribute("data-panel-row"));
      const want = expected[i];
      if (!want) return;
      const itemEl = row.querySelector("[data-panel-item]");
      const valueEl = row.querySelector("[data-panel-value]");
      const itemText = itemEl ? itemEl.textContent.trim() : row.textContent;
      const valueText = valueEl ? valueEl.textContent.trim() : row.textContent;
      if (!itemText.includes(want.item) || !valueText.includes(want.value)) {
        console.warn(
          "[Aerolette] panel row mismatch on stage '" + key + "' row " + i
          + ": DOM does not match DATA.panels." + key + "[" + i + "]"
          + " (" + want.item + " / " + want.value + "). Keeping the DOM text as-is."
        );
      }
    });
  });
}

/* ---------- loader: progress follows real stages ---------- */
const loader = document.getElementById("loader");
const loaderBar = document.getElementById("loader-bar");
const loaderNote = document.getElementById("loader-note");
const loaderStarted = performance.now();
let loaderProgress = 0;
let loaderDone = false;

function setLoader(pct, note) {
  if (!loader || loaderDone) return;
  loaderProgress = Math.max(loaderProgress, Math.min(pct, 100));
  if (loaderBar) loaderBar.style.width = loaderProgress + "%";
  if (note && loaderNote) loaderNote.textContent = note;
}

function finishLoader() {
  if (!loader || loaderDone) return;
  loaderDone = true;
  const wait = Math.max(0, CONFIG.loaderMinMs - (performance.now() - loaderStarted));
  setTimeout(() => {
    setLoader(100, "Ready");
    loader.classList.add("loader--done");
    loader.setAttribute("aria-hidden", "true");
  }, wait);
}

/* First visit per session shows the loader; later visits skip it. */
const firstVisit = !store.get(CONFIG.storeVisited);
if (!firstVisit && loader) {
  loader.classList.add("loader--done");
  loader.setAttribute("aria-hidden", "true");
  loaderDone = true;
} else {
  store.set(CONFIG.storeVisited, "1");
  setLoader(12, "Setting the bench");
}

/* ---------- view transitions: instant feel, graceful no-op ---------- */
function navigateWithTransition(href) {
  if (document.startViewTransition) {
    document.startViewTransition(() => { window.location.href = href; });
  } else {
    window.location.href = href;
  }
}

document.querySelectorAll("a[data-transition]").forEach((a) => {
  a.addEventListener("click", (ev) => {
    const href = a.getAttribute("href");
    if (!href || href.startsWith("#") || a.target === "_blank") return;
    ev.preventDefault();
    navigateWithTransition(href);
  });
});

/* ---------- quality tier, persisted across pages ---------- */
let tier = store.get(CONFIG.storeTier) || "high";
if (!CONFIG.dprCaps[tier]) tier = "high";

function setTier(next) {
  if (tier === next) return;
  tier = next;
  store.set(CONFIG.storeTier, next);
  activeSetpieces.forEach((sp) => sp.applyTier && sp.applyTier(next));
}

/* ---------- shared fixed canvas ---------- */
let renderer = null; // created lazily, only when a stage needs it
let canvas = null;
let threeModule = null;
const activeSetpieces = new Set();

function ensureCanvas() {
  if (canvas) return canvas;
  canvas = document.createElement("canvas");
  canvas.id = CONFIG.canvasId;
  canvas.setAttribute("aria-hidden", "true");
  canvas.hidden = true;
  document.body.appendChild(canvas);
  return canvas;
}

/* ---------- HDRI: load only if the file exists ---------- */
let hdriCheck = null;
function checkHdri() {
  if (!hdriCheck) {
    hdriCheck = fetch(CONFIG.assets.hdriPath, { method: "HEAD" })
      .then((res) => res.ok)
      .catch(() => false);
  }
  return hdriCheck;
}

let envTexturePromise = null;
async function getEnvTexture() {
  if (envTexturePromise) return envTexturePromise;
  envTexturePromise = (async () => {
    const exists = await checkHdri();
    if (!exists || !threeModule) return null; // fall back: procedural emissive-panel env in each module
    try {
      const { RGBELoader } = await import("three/addons/loaders/RGBELoader.js");
      const pmrem = new threeModule.PMREMGenerator(renderer);
      const tex = await new RGBELoader().loadAsync(CONFIG.assets.hdriPath);
      const env = pmrem.fromEquirectangular(tex).texture;
      tex.dispose();
      pmrem.dispose();
      return env;
    } catch (e) {
      return null; // any HDRI failure falls back to the procedural env
    }
  })();
  return envTexturePromise;
}

/* ---------- rolling FPS monitor, drives the tiers ---------- */
const fpsState = { frames: 0, acc: 0, last: 0, lowStreak: 0 };

function fpsTick(now) {
  if (!fpsState.last) { fpsState.last = now; return; }
  const dt = now - fpsState.last;
  fpsState.last = now;
  fpsState.acc += dt;
  fpsState.frames += 1;
  if (fpsState.frames >= CONFIG.fpsSampleFrames) {
    const avg = 1000 / (fpsState.acc / fpsState.frames);
    fpsState.frames = 0;
    fpsState.acc = 0;
    if (avg < CONFIG.fpsDowngrade) {
      if (tier === "high") setTier("medium");
      else if (tier === "medium") setTier("low");
      else if (avg < CONFIG.fpsPosterFallback) {
        fpsState.lowStreak += 1;
        if (fpsState.lowStreak >= 2) parkAllSetpieces(); // honest fallback: poster + parallax
      }
    } else {
      fpsState.lowStreak = 0;
    }
  }
}

function parkAllSetpieces() {
  activeSetpieces.forEach((sp) => {
    if (sp.parked) return;
    sp.parked = true;
    sp.stageEl.classList.add("stage--parked");
    if (sp.posterEl) sp.posterEl.classList.remove("stage__poster--hidden");
    if (sp.module && sp.module.dispose) sp.module.dispose();
    sp.module = null;
    sp.fallbackPanels = true;
    flipPanelsByProgress(sp); // panel still completes, driven by scroll
  });
  if (canvas) canvas.hidden = true;
}

function stopAllSetpieces() {
  activeSetpieces.forEach((sp) => {
    if (sp.module && sp.module.dispose) sp.module.dispose();
    sp.module = null;
    if (sp.posterEl) sp.posterEl.classList.remove("stage__poster--hidden");
    sp.fallbackPanels = true;
    flipPanelsByProgress(sp);
  });
  if (canvas) canvas.hidden = true;
}

/* ---------- live panel driver ---------- */
const PANEL_THRESHOLDS = [0.22, 0.36, 0.5, 0.64, 0.78]; // five rows, five evenly spaced scroll marks

/* Fade-only visibility for the trio stages: opacity 0 → 1 over the
   first 15% of the section, hold at 1, 1 → 0 over the last 15%.
   No translate, no slide — the object appears from nothing and
   leaves the same way. Smoothstep ramps, so the fade itself is
   eased at both ends. */
function fadeFor(p) {
  const ramp = (t) => {
    const u = Math.min(1, Math.max(0, t));
    return u * u * (3 - 2 * u);
  };
  return ramp(p / 0.15) * ramp((1 - p) / 0.15);
}

function flipRow(sp, i) {
  if (!sp.stageEl) return;
  /* The trio panels live beside their stage, not inside it — the
     panel is found by its data-panel name, the same as the stage's. */
  const panel = document.querySelector('[data-panel="' + sp.name + '"]');
  const scope = panel || sp.stageEl;
  const row = scope.querySelector('[data-panel-row="' + i + '"]');
  if (!row) return;
  const status = row.querySelector(".live-panel__status");
  if (status) {
    status.textContent = "Done";
    /* The green rule keys off the attribute, not the text: update
       both, or "Done" never turns done-green. */
    status.dataset.status = "Done";
  }
  row.classList.add("is-done");
  row.dataset.state = "done";
  sp.flippedRows.add(i);
}

function flipPanelsByProgress(sp) {
  if (!sp.stageEl) return;
  PANEL_THRESHOLDS.forEach((t, i) => {
    if (sp.progress >= t) flipRow(sp, i);
  });
}

/* ---------- stage manager ---------- */
const stages = [];
let rafId = 0;
let lenis = null;
let gsapLib = null;
let scrollTriggerLib = null;
let lastTick = 0;

function sizeCanvasToViewport() {
  if (!renderer || !canvas) return;
  const dpr = Math.min(window.devicePixelRatio || 1, CONFIG.dprCaps[tier]);
  renderer.setPixelRatio(dpr);
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  activeSetpieces.forEach((sp) => {
    if (sp.module && sp.module.resize) sp.module.resize(window.innerWidth, window.innerHeight);
  });
}

/* One rAF loop for every live set-piece; nothing renders off-screen.
   The rect is cached on scroll/resize and reused here, so the hot loop
   allocates nothing per frame. */
function tick(now) {
  rafId = requestAnimationFrame(tick);
  fpsTick(now);
  const dt = lastTick ? Math.min(0.1, (now - lastTick) / 1000) : 1 / 60; // 0.1 cap: a tab switch never jumps the scene, but on a slow device the damped camera still catches the scroll within a second — at 0.05 it trailed a full beat behind
  lastTick = now;

  let anyVisible = false;
  activeSetpieces.forEach((sp) => {
    if (sp.fallbackPanels) flipPanelsByProgress(sp);
    if (!sp.module || sp.parked || !sp.inView) return;
    const rect = sp.rect;
    if (!rect || rect.bottom <= 0 || rect.top >= window.innerHeight) return;
    anyVisible = true;
    const progress = sp.progress;
    const velocity = lenis ? Math.abs(lenis.velocity) / 1000 : 0;
    /* Clip the fixed canvas to the stage's visible rect, so the 3D never
       paints outside its own section. CSS clip, not GL scissor: the
       EffectComposer resets the GL viewport on every pass. */
    const top = Math.max(0, rect.top);
    const left = Math.max(0, rect.left);
    const bottom = Math.max(0, window.innerHeight - rect.bottom);
    const right = Math.max(0, window.innerWidth - rect.right);
    canvas.style.clipPath = "inset(" + top + "px " + right + "px " + bottom + "px " + left + "px)";
    /* Trio stages fade the canvas too: the shared canvas is not
       inside the stage element, so the stage's own opacity cannot
       fade it. The hero keeps full opacity. */
    if (sp.stageEl.classList.contains("stage--fade")) {
      canvas.style.opacity = String(fadeFor(progress));
    } else {
      canvas.style.opacity = "";
    }
    /* The module renders itself through its own composer; nothing here
       draws over it. */
    sp.module.update(progress, velocity, dt);
  });

  if (canvas) canvas.hidden = !anyVisible;
}

function startLoop() {
  if (!rafId) rafId = requestAnimationFrame(tick);
}

/* Load a set-piece module only when its stage is near the viewport.
   Loader progress is real: module load, then compileAsync, then ready. */
async function loadSetpiece(sp) {
  if (sp.loading || sp.module || sp.parked) return;
  sp.loading = true;
  setLoader(42, "Loading the workshop");
  try {
    if (!threeModule) {
      threeModule = await import("three");
      ensureCanvas();
      renderer = new threeModule.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: true,
        powerPreference: "high-performance",
      });
      renderer.outputColorSpace = threeModule.SRGBColorSpace;
      renderer.toneMapping = threeModule.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.04; // 1.04 — paper stays paper, brass stays warm
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = threeModule.PCFSoftShadowMap;
      sizeCanvasToViewport();
      window.addEventListener("resize", sizeCanvasToViewport);
    }
    setLoader(58, "Three is ready");
    const mod = await import("./setpieces/" + sp.name + ".js");
    setLoader(66, "Assembling the set-piece");
    const envTexture = await getEnvTexture();
    const instance = mod.create(threeModule, renderer, {
      tier,
      reducedMotion,
      stageEl: sp.stageEl,
      envTexture,
      onEvent: (i) => flipRow(sp, i),
    });
    sp.module = instance;
    /* Real compile: shaders build now, while the loader is still up,
       instead of stalling the first visible frame. */
    if (instance.scene && instance.camera && renderer.compileAsync) {
      setLoader(78, "Compiling shaders");
      await renderer.compileAsync(instance.scene, instance.camera);
    }
    setLoader(88, "Polishing");
    if (sp.posterEl) sp.posterEl.classList.add("stage__poster--hidden");
    if (sp.module && sp.module.resize) sp.module.resize(window.innerWidth, window.innerHeight);
    startLoop();
    setLoader(92, "Ready");
  } catch (err) {
    /* WebGL failure, blocked CDN, old browser: the poster stays and
       the page is fully usable. Nothing depends on the 3D. */
    console.warn("[Aerolette] set-piece '" + sp.name + "' failed to load; showing poster.", err);
    sp.parked = true;
    sp.stageEl.classList.add("stage--parked");
    if (sp.posterEl) sp.posterEl.classList.remove("stage__poster--hidden");
    if (canvas) canvas.hidden = true;
    sp.fallbackPanels = true;
    flipPanelsByProgress(sp);
  } finally {
    sp.loading = false;
  }
}

/* ---------- wire up every stage on the page ---------- */
function initStages() {
  const stageEls = document.querySelectorAll("[data-setpiece]");
  if (!stageEls.length) return;

  stageEls.forEach((stageEl) => {
    const rawName = stageEl.dataset.setpiece;
    const sp = {
      name: rawName,
      stageEl,
      stickyEl: stageEl.querySelector(".stage__sticky") || stageEl,
      posterEl: stageEl.querySelector(".stage__poster"),
      progress: 0,
      rect: null,
      inView: false,
      loading: false,
      module: null,
      parked: false,
      fallbackPanels: reducedMotion, // reduced motion: rows flip by scroll, never by the 3D
      flippedRows: new Set(),
      applyTier(next) {
        if (this.module && this.module.applyTier) this.module.applyTier(next);
        sizeCanvasToViewport();
      },
    };
    stages.push(sp);
    activeSetpieces.add(sp);

    /* Progress from plain scroll math; ScrollTrigger only refreshes
       layout. Scroll is never hijacked; the stage is just a tall section.
       Stage heights come from CSS (aspect-ratio / min-height classes);
       this file never sets a stage height. */
    const computeProgress = () => {
      const r = stageEl.getBoundingClientRect();
      sp.rect = r;
      const total = r.height - window.innerHeight;
      sp.progress = total > 0
        ? Math.min(1, Math.max(0, -r.top / total))
        : 0;
      /* Trio stages fade, never slide: the stage element (poster)
         fades here, on scroll, so the fade works in poster and
         reduced-motion mode too; the live canvas fades in tick(). */
      if (stageEl.classList.contains("stage--fade")) {
        stageEl.style.opacity = String(fadeFor(sp.progress));
      }
      if (sp.fallbackPanels) flipPanelsByProgress(sp);
    };
    computeProgress();
    window.addEventListener("scroll", computeProgress, { passive: true });
    window.addEventListener("resize", computeProgress);

    /* IntersectionObserver: near-viewport starts the lazy import,
       in-viewport marks the piece live. */
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          sp.inView = true;
          if (sp.module && sp.module.resume) sp.module.resume();
          if (!reducedMotion) loadSetpiece(sp);
          startLoop();
        } else {
          sp.inView = false;
          if (sp.module && sp.module.pause) sp.module.pause();
        }
      });
    }, { rootMargin: CONFIG.stageRootMargin });
    io.observe(stageEl);
  });
}

/* ---------- smooth scroll (Lenis + ScrollTrigger) on EVERY page ---------- */
async function initScroll() {
  try {
    const [lenisMod, gsapMod, stMod] = await Promise.all([
      import("lenis"),
      import("gsap"),
      import("gsap/ScrollTrigger"),
    ]);
    const Lenis = lenisMod.default || lenisMod.Lenis;
    gsapLib = gsapMod.gsap || gsapMod.default;
    scrollTriggerLib = stMod.ScrollTrigger || stMod.default;
    gsapLib.registerPlugin(scrollTriggerLib);
    /* Reduced motion still gets Lenis, with lerp 1: effectively native
       scroll, so behaviour stays consistent across the whole site. */
    lenis = new Lenis({
      lerp: reducedMotion ? 1 : CONFIG.lenisLerp,
      wheelMultiplier: 1.0,
    });
    lenis.on("scroll", scrollTriggerLib.update);
    gsapLib.ticker.add((time) => lenis.raf(time * 1000));
    gsapLib.ticker.lagSmoothing(0); // no catch-up lurch after a tab switch
    setLoader(30, "Smoothing the scroll");
    initAnchors();
    refreshScrollTrigger();
  } catch (e) {
    /* Lenis/GSAP blocked: native scroll is fine. Nothing depends on it. */
    lenis = null;
    initAnchors();
  }
}

function refreshScrollTrigger() {
  if (scrollTriggerLib && scrollTriggerLib.refresh) scrollTriggerLib.refresh();
}

/* Anchor links and the skip link under Lenis. Only hash clicks are
   intercepted; keyboard scrolling, find-in-page and back/forward
   position restore are left to the browser. scrollRestoration is
   left alone: we only scrollTo on explicit hash clicks. */
function initAnchors() {
  document.querySelectorAll('a[href^="#"]').forEach((a) => {
    a.addEventListener("click", (ev) => {
      const hash = a.getAttribute("href");
      if (!hash || hash === "#") return;
      const target = document.querySelector(hash);
      if (!target) return;
      ev.preventDefault();
      if (lenis) lenis.scrollTo(target, { offset: -72 }); // -72px clears the fixed header
      else target.scrollIntoView();
      /* Move keyboard focus to the target as well as scrolling: a
         skip link that only scrolls strands keyboard users on the
         (now off-screen) link. */
      if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
      target.focus({ preventScroll: true });
      if (history.pushState) history.pushState(null, "", hash);
    });
  });
  if (window.location.hash) {
    const target = document.querySelector(window.location.hash);
    if (target) {
      requestAnimationFrame(() => {
        if (lenis) lenis.scrollTo(target, { offset: -72, immediate: true });
        else target.scrollIntoView();
      });
    }
  }
}

/* ---------- contact form: honest, no backend ---------- */
function initContactForm() {
  /* ?tier= prefill: allowlist only, sanitised, .value only — the raw
     param is never injected into the DOM as HTML. */
  const params = new URLSearchParams(window.location.search);
  const rawTier = (params.get("tier") || "").trim().toLowerCase().replace(/[^a-z]/g, "");
  const allowedTiers = { starter: "Starter", team: "Team", enterprise: "Enterprise" };
  const note = document.getElementById("note");
  if (note && allowedTiers[rawTier]) {
    note.value = "I'm interested in the " + allowedTiers[rawTier] + " plan.";
  }

  const form = document.getElementById("enquiry-form");
  if (!form) return;
  const status = document.getElementById("form-status");
  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const data = new FormData(form);
    const lines = [
      "New Aerolette enquiry",
      "Name: " + (data.get("name") || ""),
      "Phone: " + (data.get("phone") || ""),
      "Need: " + (data.get("need") || ""),
      "About the business: " + (data.get("about") || ""),
    ].join("\n");
    const done = () => {
      if (status) {
        status.hidden = false;
        status.textContent = "Copied. Paste it into WhatsApp or an email to us and we will reply the same day.";
      }
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(lines).then(done, done);
    } else {
      done();
    }
  });
  const wa = document.getElementById("whatsapp-cta");
  if (wa) {
    wa.addEventListener("click", () => {
      const data = new FormData(form);
      const msg = "Hi Aerolette, I am " + (data.get("name") || "interested")
        + ". I need: " + (data.get("need") || "a website")
        + ". About my business: " + (data.get("about") || "");
      wa.href = "https://wa.me/" + DATA.contact.phoneHref + "?text=" + encodeURIComponent(msg);
    });
  }
}

/* Pause the 3D on a hidden tab; resume when the tab is visible again. */
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    activeSetpieces.forEach((sp) => { if (sp.module && sp.module.pause) sp.module.pause(); });
  } else {
    activeSetpieces.forEach((sp) => {
      if (sp.module && sp.inView && sp.module.resume) sp.module.resume();
    });
  }
});

/* Full disposal when the page is left. */
window.addEventListener("pagehide", () => {
  activeSetpieces.forEach((sp) => {
    if (sp.module && sp.module.dispose) sp.module.dispose();
    sp.module = null;
  });
  if (rafId) cancelAnimationFrame(rafId);
  rafId = 0;
});

/* ---------- boot ---------- */
function boot() {
  setLoader(18, "Warming up");
  bindData();
  verifyPanels();
  initContactForm();
  initStages();
  initScroll().finally(() => {
    setLoader(58, "Almost there");
    finishLoader();
  });
  /* Fonts in: the display headline is the LCP, never the canvas. */
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      setLoader(72, "Type is set");
      refreshScrollTrigger();
    });
  }
  window.addEventListener("load", () => {
    setLoader(96, "Ready");
    refreshScrollTrigger();
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot);
} else {
  boot();
}
