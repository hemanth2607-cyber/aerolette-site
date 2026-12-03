/* ============================================================
   "The Keyboard" — Home hero set-piece
   A mechanical keyboard, macro shot. 24 keys, 4 rows x 6 columns;
   the bottom row is 5 standard keys + 1 wide spacebar (one key).
   The point: a brief becomes a build, one key at a time.
   Cost target: ~70 draw calls, ~160k tris, ~9ms on integrated GPU.
   Everything procedural. No binary assets.
   No motion blur (budget — a blur pass costs a full extra sample
   chain for a scroll-driven shot that is already damped), and no
   GTAO (budget — the contact shadow + AO blob carry the grounding
   for a tenth of the cost).
   ============================================================ */

import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { BokehPass } from "three/addons/postprocessing/BokehPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

/* Grade shader: film grain + vignette + edge chromatic aberration.
   Grain: hash-based, animated by uTime, kept at 0.043 so it reads as
   film, not as noise. Vignette: falls off toward the corners so the
   eye stays on the keys. Edge CA: the red/blue channels are pulled
   apart only near the frame edge, mimicking real macro optics. */
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uAmount: { value: 0.043 }, // 0.043 — grain you feel, not grain you see
    uCa: { value: 0.0017 }, // 0.0017 — edge fringing, barely there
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
         frame edge fringes, like real macro optics wide open. */
      vec2 ca = centre * r2 * uCa * 18.0;
      vec4 c;
      c.r = texture2D(tDiffuse, vUv + ca).r;
      c.g = texture2D(tDiffuse, vUv).g;
      c.b = texture2D(tDiffuse, vUv - ca).b;
      c.a = 1.0;
      float d = sqrt(r2);
      c.rgb *= 1.0 - smoothstep(0.61, 1.04, d) * 0.23; // falloff into the corners
      float g = hash(vUv * (uTime + 13.7)) - 0.5;
      c.rgb += g * uAmount;
      gl_FragColor = c;
    }`,
};

/* Dark walnut desk: warm brown base, long grain strokes, a few knots. */
function makeWalnut(THREE) {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 512;
  const x = c.getContext("2d");
  x.fillStyle = "#4a3220";
  x.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 137; i++) {
    const y = Math.random() * 512;
    x.strokeStyle = Math.random() > 0.5
      ? "rgba(24, 14, 7, 0.13)"
      : "rgba(122, 88, 54, 0.11)";
    x.lineWidth = 0.6 + Math.random() * 2.3;
    x.beginPath();
    x.moveTo(0, y);
    x.bezierCurveTo(170, y + (Math.random() * 13 - 6.5), 340, y + (Math.random() * 13 - 6.5), 512, y + (Math.random() * 9 - 4.5));
    x.stroke();
  }
  for (let i = 0; i < 4; i++) {
    const kx = Math.random() * 512;
    const ky = Math.random() * 512;
    x.strokeStyle = "rgba(20, 11, 5, 0.24)";
    x.lineWidth = 1.3;
    x.beginPath();
    x.ellipse(kx, ky, 6 + Math.random() * 8, 3 + Math.random() * 4, 0, 0, Math.PI * 2);
    x.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/* Micro-scratches run along the machining direction, so wear reads as
   made, not as noise. Used as a roughness map: scratches are rougher. */
function makeScratchRoughness(THREE) {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const x = c.getContext("2d");
  x.fillStyle = "#5e5e5e";
  x.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 263; i++) {
    const sx = Math.random() * 256;
    const sy = Math.random() * 256;
    const len = 11 + Math.random() * 58;
    x.strokeStyle = Math.random() > 0.4
      ? "rgba(210,210,210,0.15)"
      : "rgba(30,30,30,0.15)";
    x.lineWidth = 0.5 + Math.random() * 0.9;
    x.beginPath();
    x.moveTo(sx, sy);
    x.lineTo(sx + len * 0.31, sy + len); // one direction only: along the cut
    x.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/* Fingerprint smudge on the spacebar: a faint whorled patch in the
   roughness map, so the most-touched key reads as touched. */
function makeFingerprintRoughness(THREE) {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 128;
  const x = c.getContext("2d");
  x.fillStyle = "#9c9c9c"; // base roughness for the PBT cap
  x.fillRect(0, 0, 256, 128);
  for (let a = 0; a < 7; a++) {
    x.strokeStyle = "rgba(70,70,70,0.17)"; // smoother whorls: skin oil polishes
    x.lineWidth = 1.1 + Math.random() * 1.4;
    x.beginPath();
    x.arc(128 + (Math.random() * 24 - 12), 64 + (Math.random() * 16 - 8), 9 + a * 4.7, Math.random() * 2, Math.random() * 2 + 3.9);
    x.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  return t;
}

/* Steel ruler engraving along the desk edge: the scale cue, so the
   keyboard reads at real-world size. */
function makeRuler(THREE) {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 64;
  const x = c.getContext("2d");
  x.fillStyle = "#c9c2b2";
  x.fillRect(0, 0, 512, 64);
  x.fillStyle = "#23211d";
  x.font = "600 15px Georgia, serif";
  for (let i = 0; i <= 20; i++) {
    const px = 12 + i * 24.4;
    const tall = i % 5 === 0;
    x.fillRect(px, 0, 1.6, tall ? 26 : 14);
    if (tall) x.fillText(String(i), px + 3, 46);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/* Soft blob shadow: cheap contact grounding under the keyboard. */
function makeBlobShadow(THREE) {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const x = c.getContext("2d");
  const g = x.createRadialGradient(128, 128, 8, 128, 128, 126);
  g.addColorStop(0, "rgba(12,9,5,0.52)");
  g.addColorStop(0.6, "rgba(12,9,5,0.21)");
  g.addColorStop(1, "rgba(12,9,5,0)");
  x.fillStyle = g;
  x.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(c);
}

/* Procedural environment: emissive panels in a dark room, baked through
   PMREM. No HDRI file needed; core.js passes a real HDRI texture in
   opts.envTexture when assets/studio.hdr exists. */
function makePanelEnvironment(THREE, renderer) {
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x0d0b09);
  const panel = (color, intensity, w, h, px, py, pz, ry) => {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity) })
    );
    m.position.set(px, py, pz);
    m.rotation.y = ry;
    envScene.add(m);
  };
  panel(0xfff1d8, 5.3, 4.1, 2.7, -3.9, 3.4, 2.1, 0.83); // warm softbox, camera-left
  panel(0xbfd0e0, 1.7, 3.2, 2.1, 4.3, 2.6, 1.4, -0.91); // cool fill, camera-right
  panel(0xffe6b8, 1.1, 2.3, 1.6, 0.7, 2.9, -4.2, 0.13); // low rim panel, behind
  const pmrem = new THREE.PMREMGenerator(renderer);
  const tex = pmrem.fromScene(envScene, 0.041).texture; // 0.041 — soft enough to lose panel edges
  pmrem.dispose();
  envScene.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
  return tex;
}

const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const lerp = (a, b, t) => a + (b - a) * t;
/* Critically-damped follow: exponential damp, so the camera chases the
   scroll target and settles without overshoot. Lambda 3.7 — firm, not stiff. */
const damp = (current, target, lambda, dt) => lerp(current, target, 1 - Math.exp(-lambda * dt));

export function create(THREE, renderer, opts = {}) {
  const stageEl = opts.stageEl || document.querySelector('[data-setpiece="keyboard"]');
  const onEvent = typeof opts.onEvent === "function" ? opts.onEvent : () => {};
  const scene = new THREE.Scene();
  /* Opaque dark backdrop, same tone as the procedural room: without
     it the canvas is transparent (alpha:true) and the low tier —
     which renders direct, no grade pass — shows the bone page
     behind the keys, and the bone headline vanishes against it. */
  scene.background = new THREE.Color(0x0d0b09);
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 60); // 85mm macro feel: FOV ~32
  camera.position.set(0.37, 2.31, 5.83);

  scene.environment = opts.envTexture || makePanelEnvironment(THREE, renderer);
  const ownEnv = !opts.envTexture;

  /* ---------- materials ---------- */
  const scratch = makeScratchRoughness(THREE);
  const pbt = new THREE.MeshPhysicalMaterial({
    color: 0xe8e2d4, // warm off-white PBT doubleshot caps
    roughness: 0.62, // 0.62 — matte PBT, a little sheen, never glossy
    metalness: 0,
    clearcoat: 0.18, // 0.18 — just enough sheen to catch the softbox
    clearcoatRoughness: 0.53,
    envMapIntensity: 0.83,
  });
  const pbtDark = new THREE.MeshPhysicalMaterial({
    color: 0x3a3630,
    roughness: 0.62,
    metalness: 0,
    clearcoat: 0.18,
    clearcoatRoughness: 0.53,
    envMapIntensity: 0.83,
  });
  /* Enter, worn smooth by use: lower roughness patch on one key. */
  const pbtWorn = new THREE.MeshPhysicalMaterial({
    color: 0x3a3630,
    roughness: 0.41, // 0.41 — polished by thousands of presses
    metalness: 0,
    clearcoat: 0.31,
    clearcoatRoughness: 0.37,
    envMapIntensity: 1.07,
  });
  /* Spacebar, fingerprinted: the smudge lives in its roughness map. */
  const pbtSpace = new THREE.MeshPhysicalMaterial({
    color: 0xe8e2d4,
    roughness: 0.62,
    roughnessMap: makeFingerprintRoughness(THREE),
    metalness: 0,
    clearcoat: 0.18,
    clearcoatRoughness: 0.53,
    envMapIntensity: 0.83,
  });
  const absStem = new THREE.MeshStandardMaterial({
    color: 0x1f1d1a, // ABS switch stems, near-black
    roughness: 0.47,
    metalness: 0.13,
  });
  const aluCase = new THREE.MeshStandardMaterial({
    color: 0x8f9296, // anodised aluminium case
    roughness: 0.34, // 0.34 — brushed, not mirror
    metalness: 0.87, // 0.87 — anodised, still clearly metal
    roughnessMap: scratch, // micro-scratches along the machining direction
    envMapIntensity: 1.13,
  });
  const brass = new THREE.MeshStandardMaterial({
    color: 0xa97e3f, // brass plate under the caps
    metalness: 0.93,
    roughness: 0.38,
    envMapIntensity: 0.97,
  });
  const walnut = new THREE.MeshStandardMaterial({
    map: makeWalnut(THREE),
    roughness: 0.83, // 0.83 — oiled walnut, soft highlights only
    metalness: 0,
  });

  /* ---------- desk, ruler, contact shadow ---------- */
  const desk = new THREE.Mesh(new THREE.BoxGeometry(11.7, 0.31, 6.7), walnut);
  desk.position.y = -0.155;
  desk.receiveShadow = true;
  scene.add(desk);

  const ruler = new THREE.Mesh(
    new THREE.BoxGeometry(4.37, 0.028, 0.53),
    new THREE.MeshStandardMaterial({ map: makeRuler(THREE), roughness: 0.79 })
  );
  ruler.position.set(0.41, 0.017, 2.83);
  ruler.rotation.y = -0.017; // left slightly askew: a working desk, not a set
  ruler.receiveShadow = true;
  scene.add(ruler);

  const blobShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(4.63, 3.41),
    new THREE.MeshBasicMaterial({ map: makeBlobShadow(THREE), transparent: true, opacity: 0.57, depthWrite: false })
  );
  blobShadow.rotation.x = -Math.PI / 2;
  blobShadow.position.set(0, 0.011, 0.23);
  scene.add(blobShadow);

  /* ---------- the keyboard: 24 keys, 4 rows x 6 columns ---------- */
  const board = new THREE.Group();
  scene.add(board);

  const plate = new THREE.Mesh(new THREE.BoxGeometry(4.07, 0.11, 2.47), brass);
  plate.position.y = 0.19;
  plate.castShadow = true;
  plate.receiveShadow = true;
  board.add(plate);

  const caseMesh = new THREE.Mesh(new THREE.BoxGeometry(4.37, 0.27, 2.77), aluCase);
  caseMesh.position.y = 0.135;
  caseMesh.castShadow = true;
  caseMesh.receiveShadow = true;
  board.add(caseMesh);

  /* Tiny warm LED on the case corner: the only emissive in the scene,
     so it is the only thing that blooms. */
  const led = new THREE.Mesh(
    new THREE.SphereGeometry(0.043, 12, 8),
    new THREE.MeshStandardMaterial({ color: 0xffb45e, emissive: 0xff9a2e, emissiveIntensity: 2.73 })
  );
  led.position.set(1.83, 0.29, -1.23);
  board.add(led);

  /* Keycap: a slightly tapered box with a dished top, via a lathed
     profile scaled to a rounded square. Simpler honest build: a box
     with a bevelled top plate, plus an ABS stem underneath. */
  const capGeo = new THREE.BoxGeometry(0.53, 0.29, 0.53);
  const capTopGeo = new THREE.BoxGeometry(0.47, 0.07, 0.47);
  const capNarrowGeo = new THREE.BoxGeometry(0.47, 0.29, 0.53); // bottom-row modifiers, narrower so the spacebar fits
  const capNarrowTopGeo = new THREE.BoxGeometry(0.41, 0.07, 0.47);
  const capSpaceGeo = new THREE.BoxGeometry(1.13, 0.29, 0.53); // the wide spacebar: 1.13, about twice a standard cap
  const capSpaceTopGeo = new THREE.BoxGeometry(1.05, 0.07, 0.47);
  const stemGeo = new THREE.CylinderGeometry(0.083, 0.083, 0.19, 12);

  const keys = []; // { group, restY, cascade, isSpace }
  const ROWS = 4;
  const COLS = 6;
  const PITCH_X = 0.61; // 0.61 — real key pitch, keys almost touching
  const PITCH_Z = 0.61;
  let keyIndex = 0;
  for (let row = 0; row < ROWS; row++) {
    for (let col = 0; col < COLS; col++) {
      const isBottom = row === ROWS - 1;
      const isSpace = isBottom && col === COLS - 1; // bottom row: 5 standard + 1 wide spacebar
      const isEnter = row === 2 && col === COLS - 1; // Enter, third row, right end
      const group = new THREE.Group();
      const mat = isSpace ? pbtSpace : isEnter ? pbtWorn : (row % 2 === 0 ? pbt : pbtDark);
      const cap = new THREE.Mesh(isSpace ? capSpaceGeo : isBottom ? capNarrowGeo : capGeo, mat);
      cap.castShadow = true;
      cap.receiveShadow = true;
      const top = new THREE.Mesh(isSpace ? capSpaceTopGeo : isBottom ? capNarrowTopGeo : capTopGeo, mat);
      top.position.y = 0.17;
      top.castShadow = true;
      const stem = new THREE.Mesh(stemGeo, absStem);
      stem.position.y = -0.23;
      group.add(cap, top, stem);
      /* Bottom row: 5 narrower standards on a 0.54 pitch, then the
         1.13-wide spacebar — the row spans -1.915..1.915, a touch
         wider than the rows above, like a real board, and the count
         stays 24: 5 standard keys + 1 wide spacebar. */
      const x = isSpace
        ? 1.35
        : isBottom
          ? -1.68 + col * 0.54
          : -((COLS - 1) * PITCH_X) / 2 + col * PITCH_X;
      const z = -((ROWS - 1) * PITCH_Z) / 2 + row * PITCH_Z;
      /* Slight asymmetry in key heights: no two caps sit exactly level,
         the way a hand-assembled board actually sits. */
      const restY = 0.47 + (keyIndex % 5 === 0 ? 0.013 : keyIndex % 3 === 0 ? -0.009 : 0.004);
      group.position.set(x, restY, z);
      board.add(group);
      /* Cascade order is column-major: the wave travels left to right,
         top to bottom within each column. */
      keys.push({ group, restY, cascade: col * ROWS + row, isSpace });
      keyIndex++;
    }
  }
  /* Dust in the gaps between keys: visible only where lit, slow drift. */
  const DUST = 127;
  const dustPos = new Float32Array(DUST * 3);
  const dustSeed = new Float32Array(DUST);
  for (let i = 0; i < DUST; i++) {
    dustPos[i * 3] = -1.9 + Math.random() * 3.8;
    dustPos[i * 3 + 1] = 0.31 + Math.random() * 0.23;
    dustPos[i * 3 + 2] = -1.2 + Math.random() * 2.4;
    dustSeed[i] = Math.random() * Math.PI * 2;
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute("position", new THREE.BufferAttribute(dustPos, 3));
  const dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({
    color: 0xffe9c0, size: 0.019, transparent: true, opacity: 0.37, depthWrite: false,
  }));
  scene.add(dust);

  /* ---------- light: single softbox key, camera-left, 45 degrees up ---------- */
  const key = new THREE.DirectionalLight(0xfff1d8, 2.63);
  key.position.set(-4.37, 5.13, 3.41); // camera-left, 45 degrees up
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

  const fill = new THREE.DirectionalLight(0xbfd0e0, 0.31); // cool, weak, from the right
  fill.position.set(5.1, 2.17, 2.53);
  scene.add(fill);

  const rim = new THREE.DirectionalLight(0xffe6b8, 0.67); // low kicker for separation
  rim.position.set(1.47, 3.37, -4.53);
  scene.add(rim);

  scene.add(new THREE.HemisphereLight(0xf2ede3, 0x3a3128, 0.29));

  /* ---------- post, in documented order ----------
     RenderPass -> BokehPass (rack focus) -> UnrealBloomPass
     (threshold 0.86, emissive only: the LED) -> grade ShaderPass
     (grain / vignette / edge CA) -> OutputPass. */
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bokeh = new BokehPass(scene, camera, { focus: 5.9, aperture: 0.0017, maxblur: 0.0073 });
  composer.addPass(bokeh);
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.33, 0.53, 0.86); // threshold 0.86: the LED only
  composer.addPass(bloom);
  const grade = new ShaderPass(GradeShader);
  composer.addPass(grade);
  composer.addPass(new OutputPass());

  /* Reused temps: the hot loop allocates nothing per frame. */
  const tmpFocus = new THREE.Vector3();
  const tmpCam = new THREE.Vector3();
  const tmpLook = new THREE.Vector3();
  const tmpKey = new THREE.Vector3(0, 0.47, 0.23);

  let time = 0;
  let paused = false;
  let smoothP = 0; // critically-damped scroll progress, drives the camera
  let tier = opts.tier || "high";
  const firedEvents = [false, false, false, false, false];
  /* Five panel events, evenly spaced through the 20–55% cascade. */
  const EVENT_AT = [0.227, 0.293, 0.361, 0.427, 0.493];

  function applyTier(next) {
    tier = next;
    /* Medium drops the depth-of-field pass, the heaviest single pass.
       Low drops post entirely and renders direct. */
    bloom.enabled = next !== "low";
    bokeh.enabled = next === "high";
    grade.enabled = next !== "low";
    dust.visible = next !== "low";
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

    /* Beat 1 — ENTER (0–20%): keys at rest, camera settles. */
    const enter = easeOutCubic(clamp01(sp / 0.2));

    /* Beat 2 — HOLD (20–55%): switches depress in a left-to-right
       cascade. Each key's depress is its column's wavefront passing. */
    const cascadeT = clamp01((sp - 0.2) / 0.35);
    for (let k = 0; k < keys.length; k++) {
      const kd = keys[k];
      const wave = clamp01(cascadeT * 1.83 - kd.cascade / 24 * 0.83); // 1.83 wave speed, 0.83 stagger spread — last key fully down by the end of the hold
      const depress = easeInOutCubic(wave);
      kd.group.position.y = kd.restY - depress * 0.083; // 0.083 — a real switch travel, not a cartoon squash
    }
    /* Five events fire at five evenly spaced moments in the cascade. */
    for (let e = 0; e < 5; e++) {
      if (!firedEvents[e] && sp >= EVENT_AT[e]) {
        firedEvents[e] = true;
        onEvent(e);
      }
    }

    /* Beat 3 — EXIT (55–75%): keys release, camera pulls back. */
    const exit = easeInOutCubic(clamp01((sp - 0.55) / 0.2));
    const release = 1 - exit;
    for (let k = 0; k < keys.length; k++) {
      const kd = keys[k];
      const wave = clamp01(cascadeT * 1.83 - kd.cascade / 24 * 0.83);
      const depress = easeInOutCubic(wave) * release;
      kd.group.position.y = kd.restY - depress * 0.083;
    }

    /* Camera: 85mm macro feel, FOV clamped 24–48 degrees. Settles in
       during the enter, pulls back on the exit. */
    const fov = clamp(lerp(lerp(32, 29.4, enter), 24.7, exit), 24, 48); // 32 -> 29.4 settle, 24.7 pull-back
    camera.fov = fov;
    camera.updateProjectionMatrix();
    tmpCam.set(
      lerp(lerp(0.37, 0.11, enter), -0.23, exit) + Math.sin(time * 0.23) * 0.017,
      lerp(lerp(2.31, 1.87, enter), 2.53, exit) + Math.sin(time * 0.31) * 0.013,
      lerp(lerp(5.83, 4.91, enter), 6.47, exit)
    );
    camera.position.copy(tmpCam);
    /* Handheld drift, kept under 0.3 degrees so it reads as a held shot. */
    tmpLook.set(0, 0.47, 0.23);
    camera.lookAt(tmpLook);
    camera.rotation.x += Math.sin(time * 0.27) * 0.0019;
    camera.rotation.y += Math.sin(time * 0.19) * 0.0021;

    /* Rack focus: the board early, the depressing keys at the hold,
       the LED corner as the camera pulls back. */
    tmpFocus.copy(tmpKey);
    tmpFocus.x = lerp(-1.37, 0.83, cascadeT); // focus walks with the cascade
    if (exit > 0.53) tmpFocus.set(1.83, 0.29, -1.23);
    bokeh.uniforms.focus.value = camera.position.distanceTo(tmpFocus);

    /* The key light tints the DOM headline through --keyglow: the 3D
       light and the page copy share one warmth. */
    const glow = 0.53 + 0.47 * (1 - exit) * (0.63 + 0.37 * cascadeT);
    if (stageEl) stageEl.style.setProperty("--keyglow", glow.toFixed(3));
    led.material.emissiveIntensity = 2.13 + Math.sin(time * 1.7) * 0.37; // 1.7 — a slow, calm blink, not a strobe

    /* Dust drifts on its own slow clock. */
    const pos = dustGeo.attributes.position;
    for (let i = 0; i < DUST; i++) {
      pos.array[i * 3 + 1] += Math.sin(time * 0.37 + dustSeed[i]) * 0.00053;
    }
    pos.needsUpdate = true;
    grade.uniforms.uTime.value = time;

    composer.render();
  }

  function poster() {
    try {
      /* One key mid-depress, headline lit by the key light. */
      update(0.38, 0, 1 / 60);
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
