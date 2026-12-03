/* ============================================================
   "The Board" — Product set-piece
   A macro PCB flyover: the camera glides along one copper trace
   while the focus pulls from checkpoint to checkpoint, five gold
   pads in turn. Deep-green solder mask with an orange-peel
   texture, ENIG gold, white silkscreen that says real things.
   The point: a board is checked trace by trace before it ships.
   A website gets the same treatment.
   Cost target: ~45 draw calls, ~120k tris, ~9ms on integrated GPU.
   Everything procedural. No binary assets.
   Board scale: 4.6 units wide is 100 mm, so 1 unit is about
   21.7 mm — the 0805 resistor is drawn at its real 2 mm size.
   ============================================================ */

import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { BokehPass } from "three/addons/postprocessing/BokehPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

/* Grade shader: film grain + vignette + edge chromatic aberration.
   Grain: hash-based, animated by uTime, kept at 0.04 so it reads as
   film, not as noise. Vignette: falls off toward the corners so the
   eye stays on the trace. Edge CA: the red/blue channels are pulled
   apart only near the frame edge, mimicking real optics. */
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uAmount: { value: 0.04 }, // 0.04 — grain you feel, not grain you see
    uCa: { value: 0.0015 }, // 0.0015 — edge fringing, barely there
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uAmount;
    uniform float uCa;
    varying vec2 vUv;
    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }
    void main() {
      vec2 centre = vUv - vec2(0.5, 0.46);
      float r2 = dot(centre, centre);
      /* Edge CA: offset grows with distance from centre, so only the
         frame edge fringes, like real optics wide open. */
      vec2 ca = centre * r2 * uCa * 18.0;
      vec4 c;
      c.r = texture2D(tDiffuse, vUv + ca).r;
      c.g = texture2D(tDiffuse, vUv).g;
      c.b = texture2D(tDiffuse, vUv - ca).b;
      c.a = 1.0;
      float d = sqrt(r2);
      c.rgb *= 1.0 - smoothstep(0.61, 1.04, d) * 0.21; // falloff into the corners
      float g = hash(vUv * (uTime + 7.9)) - 0.5;
      c.rgb += g * uAmount;
      gl_FragColor = c;
    }`,
};

/* Orange-peel noise: the solder mask's micro texture, used as a
   bump map and a roughness map so the green is never flat. */
function makeOrangePeel(THREE) {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const x = c.getContext("2d");
  x.fillStyle = "#808080";
  x.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 5200; i++) {
    const g = 110 + Math.floor(Math.random() * 36);
    x.fillStyle = `rgb(${g},${g},${g})`;
    x.beginPath();
    x.arc(Math.random() * 256, Math.random() * 256, 0.7 + Math.random() * 1.9, 0, Math.PI * 2);
    x.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(3, 2);
  return t;
}

/* Silkscreen: white ink on the green mask. Board coords map to the
   canvas directly — x -2.3..2.3 across, z -1.55..1.55 top to
   bottom — so a label drawn at a board position sits on that spot
   in the scene. Text reads correctly from the camera side. */
const BOARD_W = 4.6;
const BOARD_D = 3.1;
function makeSilkscreen(THREE) {
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = 690;
  const x = c.getContext("2d");
  x.fillStyle = "#0e5c2e";
  x.fillRect(0, 0, 1024, 690);
  const px = (bx) => ((bx + BOARD_W / 2) / BOARD_W) * 1024;
  const py = (bz) => ((bz + BOARD_D / 2) / BOARD_D) * 690;
  x.fillStyle = "rgba(255,255,255,0.93)";
  x.textAlign = "center";
  x.textBaseline = "middle";
  x.font = "700 58px Georgia, serif";
  x.fillText("AEROLETTE", px(-1.15), py(1.32));
  x.font = "600 30px Georgia, serif";
  x.fillText("REV 1.2", px(1.55), py(1.32));
  x.font = "400 24px Georgia, serif";
  x.fillText("PCB-2026-12", px(0.2), py(-1.36));
  /* Component designators, each beside its own part. */
  x.font = "600 27px Georgia, serif";
  const labels = [
    ["R1", -1.9, -0.3], ["R2", 0.0, -0.82], ["R3", 1.95, 0.68],
    ["C1", 0.4, 1.42], ["C2", -0.9, 1.38], ["U1", -1.5, 1.08],
    ["J1", 1.95, -1.08],
  ];
  for (const [t, bx, bz] of labels) x.fillText(t, px(bx), py(bz));
  x.font = "400 22px Georgia, serif";
  x.fillText("0805", px(-1.52), py(-0.3));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/* Ruler engraving on the bench beside the board: 0–10 cm, the
   scale cue, at real size — the board is 4.6 units, 10 cm. */
function makeRuler(THREE) {
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = 96;
  const x = c.getContext("2d");
  x.fillStyle = "#e3d9c2";
  x.fillRect(0, 0, 1024, 96);
  x.fillStyle = "#23211d";
  x.font = "600 26px Georgia, serif";
  for (let i = 0; i <= 10; i++) {
    const px = 12 + i * 100;
    const tall = i % 5 === 0;
    x.fillRect(px, 0, 2.4, tall ? 40 : 22);
    if (tall) x.fillText(String(i), px + 6, 74);
    for (let m = 1; m < 10; m++) {
      const mx = px + m * 10;
      if (mx < 1012) x.fillRect(mx, 0, 1.2, m === 5 ? 30 : 12);
    }
  }
  x.font = "400 22px Georgia, serif";
  x.fillText("cm", 985, 74);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/* Soft blob shadow: cheap contact grounding under the board. */
function makeBlobShadow(THREE) {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const x = c.getContext("2d");
  const g = x.createRadialGradient(128, 128, 8, 128, 128, 126);
  g.addColorStop(0, "rgba(23,27,33,0.34)");
  g.addColorStop(0.6, "rgba(23,27,33,0.13)");
  g.addColorStop(1, "rgba(23,27,33,0)");
  x.fillStyle = g;
  x.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(c);
}

/* Procedural environment: bright emissive panels in a light room,
   baked through PMREM. No HDRI file needed; core.js passes a real
   HDRI texture in opts.envTexture when assets/studio.hdr exists. */
function makePanelEnvironment(THREE, renderer) {
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0xede8dc);
  const panel = (color, intensity, w, h, px, py, pz, ry) => {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity) })
    );
    m.position.set(px, py, pz);
    m.rotation.y = ry;
    envScene.add(m);
  };
  panel(0xfff6e8, 3.1, 4.3, 2.9, -3.9, 3.4, 2.3, 0.83); // warm softbox key panel
  panel(0xffffff, 1.1, 2.7, 1.7, 4.1, 2.4, 1.3, -0.89); // bright fill panel, camera-right
  panel(0xdfe8f2, 0.9, 2.1, 1.4, 0.7, 2.7, -4.1, 0.12); // cool rim panel, behind
  const pmrem = new THREE.PMREMGenerator(renderer);
  const tex = pmrem.fromScene(envScene, 0.041).texture; // 0.041 — soft enough to lose panel edges
  pmrem.dispose();
  envScene.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
  return tex;
}

const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const lerp = (a, b, t) => a + (b - a) * t;
/* Critically-damped follow: exponential damp, so the camera chases
   the scroll target and settles without overshoot. Lambda 3.7 —
   firm, the flyover should feel guided, not loose. */
const damp = (current, target, lambda, dt) => lerp(current, target, 1 - Math.exp(-lambda * dt));

/* The trace: one copper path with 45-degree bends, the way real
   boards are routed. Five checkpoints sit on it, one gold pad each. */
const TRACE_POINTS = [
  [-2.15, -1.15], [-1.0, -1.15], [-0.4, -0.55],
  [0.8, -0.55], [1.4, 0.05], [1.4, 0.95], [2.15, 0.95],
];
const CHECKPOINTS = [
  [-1.55, -1.15], [-0.7, -0.85], [0.2, -0.55], [1.1, -0.25], [1.4, 0.5],
];
/* Panel thresholds live in core.js (PANEL_THRESHOLDS); the focus
   pull and the panel flip share them, so the row flips the moment
   the focus lands on its pad. */

export function create(THREE, renderer, opts = {}) {
  const stageEl = opts.stageEl || document.querySelector('[data-setpiece="pcb"]');
  const onEvent = typeof opts.onEvent === "function" ? opts.onEvent : () => {};
  const scene = new THREE.Scene();
  /* Bone backdrop, the page colour: a light studio render whose
     floor and wall match the page, so the board sits natively on
     it. No dark rectangle against the bone page. */
  scene.background = new THREE.Color(0xede8dc);
  const camera = new THREE.PerspectiveCamera(38, 1, 0.05, 60); // 50mm: FOV ~38
  camera.position.set(-1.6, 1.25, 0.35);

  scene.environment = opts.envTexture || makePanelEnvironment(THREE, renderer);
  const ownEnv = !opts.envTexture;

  /* ---------- materials ---------- */
  const orangePeel = makeOrangePeel(THREE);
  const maskMat = new THREE.MeshStandardMaterial({
    color: 0x0e5c2e, // deep-green solder mask
    roughness: 0.53,
    metalness: 0.03,
    bumpMap: orangePeel,
    bumpScale: 0.6, // 0.6 — orange peel you can see at macro range
    roughnessMap: orangePeel,
    envMapIntensity: 0.83,
  });
  const goldMat = new THREE.MeshStandardMaterial({
    color: 0xd4af37, // ENIG gold
    metalness: 1.0,
    roughness: 0.25, // 0.25 — plated gold, not mirror chrome
    envMapIntensity: 1.13,
  });
  const silkMat = new THREE.MeshStandardMaterial({
    map: makeSilkscreen(THREE),
    roughness: 0.58,
    metalness: 0,
  });
  const resistorBody = new THREE.MeshStandardMaterial({ color: 0x1c1a18, roughness: 0.47, metalness: 0.1 });
  const capBody = new THREE.MeshStandardMaterial({ color: 0xb08d57, roughness: 0.53, metalness: 0.05 });
  const chipBody = new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.38, metalness: 0.2 });
  const silverMat = new THREE.MeshStandardMaterial({ color: 0xc9ccd0, metalness: 1.0, roughness: 0.31 });
  const boneFloorMat = new THREE.MeshStandardMaterial({ color: 0xede8dc, roughness: 0.96, metalness: 0 });

  /* ---------- bone floor + contact shadow ---------- */
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), boneFloorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  const blobShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(5.9, 4.3),
    new THREE.MeshBasicMaterial({ map: makeBlobShadow(THREE), transparent: true, opacity: 0.71, depthWrite: false })
  );
  blobShadow.rotation.x = -Math.PI / 2;
  blobShadow.position.set(0, 0.006, 0.1);
  scene.add(blobShadow);

  /* ---------- the board ---------- */
  const board = new THREE.Mesh(new THREE.BoxGeometry(BOARD_W, 0.07, BOARD_D), maskMat);
  board.position.y = 0.035;
  board.castShadow = true;
  board.receiveShadow = true;
  scene.add(board);

  /* Silkscreen plane on the board's top face. */
  const silk = new THREE.Mesh(new THREE.PlaneGeometry(BOARD_W, BOARD_D), silkMat);
  silk.rotation.x = -Math.PI / 2;
  silk.position.y = 0.0715;
  silk.receiveShadow = true;
  scene.add(silk);

  /* Ruler on the bench beside the board, 0–10 cm. */
  const ruler = new THREE.Mesh(
    new THREE.BoxGeometry(4.6, 0.02, 0.5),
    new THREE.MeshStandardMaterial({ map: makeRuler(THREE), roughness: 0.79 })
  );
  ruler.position.set(0, 0.011, 2.35);
  ruler.rotation.y = -0.011; // left slightly askew: a working bench, not a set
  ruler.receiveShadow = true;
  scene.add(ruler);

  /* ---------- the trace: gold ribbon, 45-degree bends ---------- */
  const traceGroup = new THREE.Group();
  scene.add(traceGroup);
  const TRACE_Y = 0.077;
  const TRACE_W = 0.09;
  for (let i = 0; i < TRACE_POINTS.length - 1; i++) {
    const [x1, z1] = TRACE_POINTS[i];
    const [x2, z2] = TRACE_POINTS[i + 1];
    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.hypot(dx, dz);
    const seg = new THREE.Mesh(new THREE.BoxGeometry(len + TRACE_W * 0.7, 0.012, TRACE_W), goldMat);
    seg.position.set((x1 + x2) / 2, TRACE_Y, (z1 + z2) / 2);
    seg.rotation.y = Math.atan2(-dz, dx); // box +x maps onto the segment direction
    seg.castShadow = true;
    seg.receiveShadow = true;
    traceGroup.add(seg);
  }
  /* Five checkpoint pads, one per panel row. */
  const pads = [];
  const padGeo = new THREE.CylinderGeometry(0.14, 0.14, 0.02, 24);
  for (const [px, pz] of CHECKPOINTS) {
    const pad = new THREE.Mesh(padGeo, goldMat);
    pad.position.set(px, 0.081, pz);
    pad.castShadow = true;
    pad.receiveShadow = true;
    traceGroup.add(pad);
    pads.push(pad);
  }

  /* ---------- vias: ten, off the trace ---------- */
  const viaGeo = new THREE.CylinderGeometry(0.05, 0.05, 0.012, 14);
  const viaSpots = [
    [-2.0, 1.25], [-1.0, 1.3], [0.0, 1.25], [1.0, 1.3], [2.0, 1.25],
    [-2.0, -1.35], [-0.8, -1.35], [0.5, -1.35], [1.9, -1.35], [-1.5, 0.2],
  ];
  for (const [vx, vz] of viaSpots) {
    const via = new THREE.Mesh(viaGeo, goldMat);
    via.position.set(vx, 0.077, vz);
    via.receiveShadow = true;
    traceGroup.add(via);
  }

  /* ---------- components: real sizes, real places ---------- */
  const board3d = new THREE.Group();
  scene.add(board3d);
  function resistor(x, z) {
    /* 0805: 2.0 x 1.25 mm at the board's scale — a dark body with
       two silver end caps. */
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.092, 0.04, 0.058), resistorBody);
    const capL = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.042, 0.058), silverMat);
    const capR = capL.clone();
    capL.position.x = -0.056;
    capR.position.x = 0.056;
    body.castShadow = true;
    g.add(body, capL, capR);
    g.position.set(x, 0.09, z);
    return g;
  }
  function capacitor(x, z) {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.05, 0.06), capBody);
    body.castShadow = true;
    g.add(body);
    g.position.set(x, 0.095, z);
    return g;
  }
  board3d.add(resistor(-1.9, -0.55), resistor(0.0, -1.05), resistor(1.95, 0.45));
  board3d.add(capacitor(0.4, 1.2), capacitor(-0.9, 1.15));
  /* U1: one chip, black, with a white pin-1 dot. */
  const chip = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.06, 0.55), chipBody);
  chip.position.set(-1.5, 0.1, 0.75);
  chip.castShadow = true;
  board3d.add(chip);
  const dot = new THREE.Mesh(
    new THREE.CircleGeometry(0.045, 16),
    new THREE.MeshBasicMaterial({ color: 0xffffff })
  );
  dot.rotation.x = -Math.PI / 2;
  dot.position.set(-1.68, 0.131, 0.57);
  board3d.add(dot);
  /* J1: a pin header at the board edge. */
  const header = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.12, 0.2), chipBody);
  header.position.set(1.95, 0.13, -1.3);
  header.castShadow = true;
  board3d.add(header);
  const pinGeo = new THREE.CylinderGeometry(0.018, 0.018, 0.09, 8);
  for (let i = 0; i < 4; i++) {
    const pin = new THREE.Mesh(pinGeo, goldMat);
    pin.position.set(1.83 + i * 0.08, 0.2, -1.3);
    board3d.add(pin);
  }

  /* ---------- light: softbox key, weak fill, one rim ---------- */
  const key = new THREE.DirectionalLight(0xfff6e8, 2.13);
  key.position.set(-4.13, 5.17, 3.23); // softbox, camera-left, high
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.left = -5;
  key.shadow.camera.right = 5;
  key.shadow.camera.top = 5;
  key.shadow.camera.bottom = -5;
  key.shadow.camera.near = 1;
  key.shadow.camera.far = 17;
  key.shadow.bias = -0.0004;
  scene.add(key);

  const fill = new THREE.DirectionalLight(0xffffff, 0.47); // weak fill, from the right
  fill.position.set(5.07, 2.23, 2.47);
  scene.add(fill);

  const rim = new THREE.DirectionalLight(0xdfe8f2, 0.53); // low cool kicker for separation
  rim.position.set(1.43, 3.31, -4.47);
  scene.add(rim);

  scene.add(new THREE.HemisphereLight(0xf2ede3, 0xcfc6b4, 0.47));

  /* ---------- post, in documented order ----------
     RenderPass -> BokehPass (tilt-shift focus pulls along the
     trace) -> grade ShaderPass (grain / vignette / edge CA) ->
     OutputPass. */
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bokeh = new BokehPass(scene, camera, { focus: 2.1, aperture: 0.0016, maxblur: 0.0071 });
  composer.addPass(bokeh);
  const grade = new ShaderPass(GradeShader);
  composer.addPass(grade);
  composer.addPass(new OutputPass());

  /* Trace polyline: point-at-fraction for the flyover. */
  const segLens = [];
  let traceLen = 0;
  for (let i = 0; i < TRACE_POINTS.length - 1; i++) {
    const [x1, z1] = TRACE_POINTS[i];
    const [x2, z2] = TRACE_POINTS[i + 1];
    const len = Math.hypot(x2 - x1, z2 - z1);
    segLens.push(len);
    traceLen += len;
  }
  const tmpTarget = new THREE.Vector3();
  const tmpCam = new THREE.Vector3();
  const tmpFocus = new THREE.Vector3();
  function tracePoint(f, out) {
    const d = clamp01(f) * traceLen;
    let acc = 0;
    for (let i = 0; i < segLens.length; i++) {
      if (d <= acc + segLens[i] || i === segLens.length - 1) {
        const t = segLens[i] ? (d - acc) / segLens[i] : 0;
        const [x1, z1] = TRACE_POINTS[i];
        const [x2, z2] = TRACE_POINTS[i + 1];
        out.set(lerp(x1, x2, clamp01(t)), 0.07, lerp(z1, z2, clamp01(t)));
        return out;
      }
      acc += segLens[i];
    }
    out.set(TRACE_POINTS[TRACE_POINTS.length - 1][0], 0.07, TRACE_POINTS[TRACE_POINTS.length - 1][1]);
    return out;
  }

  let time = 0;
  let paused = false;
  let smoothP = 0; // critically-damped scroll progress, drives the camera
  let tier = opts.tier || "high";
  const firedEvents = [false, false, false, false, false];
  const PANEL_T = [0.22, 0.36, 0.5, 0.64, 0.78]; // same marks as core.js

  function applyTier(next) {
    tier = next;
    /* Medium drops the depth-of-field pass, the heaviest single pass.
       Low drops post entirely and renders direct. */
    bokeh.enabled = next === "high";
    grade.enabled = next !== "low";
  }
  applyTier(tier);

  function resize(w, h) {
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    composer.setSize(w, h);
  }
  resize(window.innerWidth, window.innerHeight);

  function update(progress, velocity, dt) {
    if (paused) return;
    time += dt;
    const p = progress;
    /* Critically-damped follow: the camera chases scroll progress and
       settles, never snapping to the raw scroll value. */
    smoothP = damp(smoothP, p, 3.7, dt);
    const sp = smoothP;

    /* Flyover: the camera glides along the trace from 10% to 85% of
       the scroll, eased so it starts and stops like a dolly, not a
       lerp. Camera height never changes — lateral and along-track
       only, nothing rises from below. */
    const f = easeInOutCubic(clamp01((sp - 0.1) / 0.75));
    tracePoint(f, tmpTarget);
    const exit = easeInOutCubic(clamp01((sp - 0.85) / 0.13)); // pull back, not up
    tmpCam.set(
      tmpTarget.x + 0.55 + Math.sin(time * 0.21) * 0.011,
      1.25 + Math.sin(time * 0.27) * 0.009,
      tmpTarget.z + lerp(1.5, 2.6, exit)
    );
    camera.position.copy(tmpCam);
    camera.lookAt(tmpTarget);
    /* Handheld drift, kept under 0.3 degrees so it reads as a held shot. */
    camera.rotation.x += Math.sin(time * 0.24) * 0.0016;
    camera.rotation.y += Math.sin(time * 0.19) * 0.0018;
    camera.fov = clamp(lerp(38, 41.3, exit), 24, 48); // 38 -> 41.3 as the board pulls back
    camera.updateProjectionMatrix();

    /* Focus pulls: the focus lands on the checkpoint whose threshold
       the scroll just passed, and the matching panel row flips at
       the same moment. One-sided test: at low frame rates the
       damped scroll can jump a whole checkpoint in one frame, and a
       narrow window would never fire. */
    let focusIdx = 0;
    for (let i = 0; i < 5; i++) {
      if (sp >= PANEL_T[i]) {
        focusIdx = i;
        if (!firedEvents[i]) {
          firedEvents[i] = true;
          onEvent(i);
        }
      }
    }
    tmpFocus.set(CHECKPOINTS[focusIdx][0], 0.08, CHECKPOINTS[focusIdx][1]);
    bokeh.uniforms.focus.value = camera.position.distanceTo(tmpFocus);

    grade.uniforms.uTime.value = time;
    composer.render();
  }

  function poster() {
    try {
      /* Trace mid-flight, a gold pad in focus: the hold frame. */
      update(0.5, 0, 1 / 60);
      return renderer.domElement.toDataURL("image/png");
    } catch (e) {
      return "";
    }
  }

  function dispose() {
    paused = true;
    composer.dispose();
    scene.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        mats.forEach((m) => {
          Object.values(m).forEach((v) => { if (v && v.isTexture) v.dispose(); });
          m.dispose();
        });
      }
    });
    if (ownEnv && scene.environment) scene.environment.dispose();
  }

  if (opts.onReady) opts.onReady();

  return {
    scene,
    camera,
    update,
    resize,
    dispose,
    poster,
    applyTier,
    pause() { paused = true; },
    resume() { paused = false; },
  };
}
