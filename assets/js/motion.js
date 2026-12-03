/* ============================================================
   Aerolette — motion.js
   Page-specific motion graphics and interactive labs.
   Respects reduced-motion and degrades cleanly.
   ============================================================ */

const isReducedMotion = () =>
  document.documentElement.dataset.motion === "reduce" ||
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/* ---------- 1. HOME: Timeline step observer ---------- */
function initHomeTimeline() {
  const rows = document.querySelectorAll(".how--timeline .how__row");
  if (!rows.length) return;
  const io = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) entry.target.classList.add("is-active");
      });
    },
    { threshold: 0.45 }
  );
  rows.forEach((row) => io.observe(row));
}

/* ---------- 2. PRODUCT: Workbench chapters + Live Code Terminal ---------- */
function initProductLab() {
  const chapters = document.querySelectorAll(".chapter-card");
  if (chapters.length) {
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            chapters.forEach((c) => c.classList.remove("is-active"));
            entry.target.classList.add("is-active");
          }
        });
      },
      { threshold: 0.6 }
    );
    chapters.forEach((c) => io.observe(c));
  }

  const runBtn = document.getElementById("terminal-run");
  const outEl = document.getElementById("terminal-out");
  if (!runBtn || !outEl) return;

  runBtn.addEventListener("click", () => {
    const payload = JSON.stringify(
      {
        status: 200,
        latency: "14ms",
        items: ["Filter Coffee — ₹90", "Masala Chai — ₹60", "Bun Maska — ₹75"],
      },
      null,
      2
    );
    if (isReducedMotion()) {
      outEl.textContent = "> 200 OK (14ms)\n" + payload;
      return;
    }
    runBtn.disabled = true;
    outEl.textContent = "> Fetching /api/menu.json ...";
    setTimeout(() => {
      outEl.textContent = "> 200 OK (14ms)\n" + payload;
      runBtn.disabled = false;
    }, 340);
  });
}

/* ---------- 3. PRICING: Harmonic Wave Canvas + Scope Estimator ---------- */
function initPricingStudio() {
  const canvas = document.getElementById("pricing-canvas");
  const cards = document.querySelectorAll(".tier-card");
  const toggles = document.querySelectorAll(".addon-toggle");
  const totalEl = document.getElementById("estimator-total");
  const breakdownEl = document.getElementById("estimator-breakdown");
  const ctaEl = document.getElementById("estimator-cta");

  let activeTier = "team";
  let waveEnergy = 1.6;
  const tierConfig = {
    starter: { base: 3999, label: "Starter landing page", energy: 1.0 },
    team: { base: 9999, label: "Team business website (launch offer)", energy: 1.75 },
    enterprise: { base: null, label: "Enterprise app / software", energy: 2.5 },
  };
  const addons = { domain: false, hosting: false };

  function updateEstimator() {
    if (!totalEl) return;
    const cfg = tierConfig[activeTier] || tierConfig.team;
    const yearly = (addons.domain ? 999 : 0) + (addons.hosting ? 1999 : 0);
    if (cfg.base == null) {
      totalEl.textContent = "Custom quote";
      if (breakdownEl) {
        breakdownEl.textContent =
          cfg.label + (yearly ? ` + ₹${yearly.toLocaleString("en-IN")}/yr add-ons` : "");
      }
    } else {
      const oneTime = cfg.base;
      totalEl.textContent = "₹" + oneTime.toLocaleString("en-IN");
      if (breakdownEl) {
        breakdownEl.textContent =
          cfg.label +
          (yearly ? ` + ₹${yearly.toLocaleString("en-IN")}/yr (domain/hosting)` : " (one-time)");
      }
    }
    if (ctaEl) ctaEl.href = "contact.html?tier=" + encodeURIComponent(activeTier);
  }

  cards.forEach((card) => {
    const select = () => {
      cards.forEach((c) => c.classList.remove("is-selected"));
      card.classList.add("is-selected");
      activeTier = card.dataset.tier || "team";
      waveEnergy = (tierConfig[activeTier] && tierConfig[activeTier].energy) || 1.6;
      updateEstimator();
    };
    card.addEventListener("click", select);
    card.addEventListener("mouseenter", () => {
      const t = card.dataset.tier;
      if (tierConfig[t]) waveEnergy = tierConfig[t].energy;
    });
  });

  toggles.forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.addon;
      addons[key] = !addons[key];
      btn.setAttribute("aria-pressed", String(addons[key]));
      updateEstimator();
    });
  });
  updateEstimator();

  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  let w = 0;
  let h = 0;
  let t = 0;
  let currentEnergy = waveEnergy;

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = rect.width;
    h = rect.height;
    canvas.width = Math.max(1, Math.floor(w * dpr));
    canvas.height = Math.max(1, Math.floor(h * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  resize();
  window.addEventListener("resize", resize);

  function draw() {
    ctx.clearRect(0, 0, w, h);
    currentEnergy += (waveEnergy - currentEnergy) * 0.06;
    const lines = 4;
    for (let l = 0; l < lines; l++) {
      ctx.beginPath();
      const alpha = 0.16 + l * 0.11;
      ctx.strokeStyle = l === lines - 1 ? `rgba(96, 165, 250, ${alpha})` : `rgba(148, 163, 184, ${alpha * 0.6})`;
      ctx.lineWidth = l === lines - 1 ? 2 : 1;
      const amp = (14 + l * 9) * currentEnergy * 0.6;
      const freq = 0.004 + l * 0.0016;
      const yBase = h * (0.48 + (l - 1.5) * 0.08);
      for (let x = 0; x <= w; x += 12) {
        const y =
          yBase +
          Math.sin(x * freq + t * (0.9 + l * 0.25)) * amp +
          Math.cos(x * freq * 0.5 - t * 0.6) * (amp * 0.4);
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    if (!isReducedMotion()) {
      t += 0.022;
      requestAnimationFrame(draw);
    }
  }
  draw();
}

/* ---------- 4. CONTACT: Signal & Orbit Radar Canvas ---------- */
function initContactSignal() {
  const canvas = document.getElementById("contact-canvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  let w = 0;
  let h = 0;
  let t = 0;
  let boost = 0;

  const form = document.getElementById("enquiry-form");
  if (form) {
    form.addEventListener("input", () => {
      boost = Math.min(1.5, boost + 0.45);
    });
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = rect.width;
    h = rect.height;
    canvas.width = Math.max(1, Math.floor(w * dpr));
    canvas.height = Math.max(1, Math.floor(h * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  resize();
  window.addEventListener("resize", resize);

  function draw() {
    ctx.clearRect(0, 0, w, h);
    const cx = w * 0.72;
    const cy = h * 0.46;
    const maxR = Math.min(w, h) * 0.55;

    for (let i = 1; i <= 4; i++) {
      const pulse = ((t * 0.45 + i * 0.25) % 1);
      const r = maxR * (0.22 + pulse * 0.85);
      const alpha = (1 - pulse) * (0.28 + boost * 0.2);
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(255, 107, 74, ${Math.max(0.03, alpha)})`;
      ctx.lineWidth = 1.25;
      ctx.stroke();
    }

    // Orbiting studio node
    const orbitR = maxR * 0.52;
    const ox = cx + Math.cos(t * 1.1) * orbitR;
    const oy = cy + Math.sin(t * 1.1) * orbitR;
    ctx.beginPath();
    ctx.arc(ox, oy, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = "#FF6B4A";
    ctx.fill();

    // Core beacon
    ctx.beginPath();
    ctx.arc(cx, cy, 5, 0, Math.PI * 2);
    ctx.fillStyle = "#F4F0E8";
    ctx.fill();

    boost *= 0.94;
    if (!isReducedMotion()) {
      t += 0.018 + boost * 0.015;
      requestAnimationFrame(draw);
    }
  }
  draw();
}

/* ---------- Boot ---------- */
function bootMotion() {
  initHomeTimeline();
  initProductLab();
  initPricingStudio();
  initContactSignal();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootMotion);
} else {
  bootMotion();
}
