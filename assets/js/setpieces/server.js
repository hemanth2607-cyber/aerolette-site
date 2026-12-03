/* ============================================================
   "The Blade" — About set-piece
   A server blade in a rack frame: five drive sleds slide in one
   by one, and one status LED changes amber to green when the
   last sled seats. Anodised aluminium, steel rack, a bench that
   matches the page.
   The point: the work is done when every part is in place and
   the light says so. A site is ready the same way.
   Cost target: ~40 draw calls, ~110k tris, ~9ms on integrated GPU.
   Everything procedural. No binary assets.
   Counts are exact: 5 sleds, 1 status LED, 2 rack posts.
   ============================================================ */

import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { BokehPass } from "three/addons/postprocessing/BokehPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

/* Grade shader: film grain + vignette + edge chromatic aberration.
   Grain: hash-based, animated by uTime, kept at 0.04 so it reads as
   film, not as noise. Vignette: falls off toward the corners so the
   eye stays on the blade. Edge CA: the red/blue channels are pulled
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
      float g = hash(vUv * (uTime + 5.3)) - 0.5;
      c.rgb += g * uAmount;
      gl_FragColor = c;
    }`,
};

/* "SRV-5" engraving plate on the blade front: the scale cue, at
   real size — five sleds, one blade. */
function makeBladePlate(THREE) {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 96;
  const x = c.getContext("2d");
  x.fillStyle = "#b9b3a4";
  x.fillRect(0, 0, 256, 96);
  x.fillStyle = "#23211d";
  x.font = "700 44px Georgia, serif";
  x.textAlign = "center";
  x.textBaseline = "middle";
  x.fillText("SRV-5", 128, 52);
  x.strokeStyle = "rgba(35,33,29,0.53)";
  x.lineWidth = 2;
  x.strokeRect(6, 6, 244, 84);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/* Soft blob shadow: cheap contact grounding under the rack. */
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
  panel(0xeaf0ff, 3.1, 4.3, 2.9, -3.9, 3.4, 2.3, 0.83); // cool softbox key panel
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
   the scroll target and settles without overshoot. Lambda 3.9 —
   firm, the rack is a machine and the camera should feel bolted
   down. */
const damp = (current, target, lambda, dt) => lerp(current, target, 1 - Math.exp(-lambda * dt));

/* Five sleds, exactly. Their seating thresholds share the panel
   marks in core.js (PANEL_THRESHOLDS), so the row flips the moment
   its sled seats. */
const SLED_X = [-1.28, -0.64, 0, 0.64, 1.28];
const SEAT_T = [0.22, 0.36, 0.5, 0.64, 0.78];
const SLED_OUT_Z = 2.1; // sleds out, in front of the blade
const SLED_IN_Z = 0.78; // seated: front face flush with the blade

export function create(THREE, renderer, opts = {}) {
  const stageEl = opts.stageEl || document.querySelector('[data-setpiece="server"]');
  const onEvent = typeof opts.onEvent === "function" ? opts.onEvent : () => {};
  const scene = new THREE.Scene();
  /* Bone backdrop, the page colour: a light studio render whose
     floor and wall match the page, so the rack sits natively on
     it. No dark rectangle against the bone page. */
  scene.background = new THREE.Color(0xede8dc);
  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 60); // 50mm: FOV ~38
  camera.position.set(-0.55, 1.7, 9);

  scene.environment = opts.envTexture || makePanelEnvironment(THREE, renderer);
  const ownEnv = !opts.envTexture;

  /* ---------- materials ---------- */
  const aluminium = new THREE.MeshStandardMaterial({
    color: 0xb8bdc2, // anodised aluminium blade
    metalness: 0.85,
    roughness: 0.4, // 0.4 — brushed, not polished
    envMapIntensity: 1.03,
  });
  const steel = new THREE.MeshStandardMaterial({
    color: 0x9aa0a3, // steel rack frame
    metalness: 1.0,
    roughness: 0.27,
    envMapIntensity: 1.03,
  });
  const sledFrontMat = new THREE.MeshStandardMaterial({
    color: 0x2a2d31, // dark sled fronts against the pale blade
    metalness: 0.73,
    roughness: 0.43,
    envMapIntensity: 0.93,
  });
  const sledBodyMat = new THREE.MeshStandardMaterial({
    color: 0x6d7276,
    metalness: 0.9,
    roughness: 0.38,
    envMapIntensity: 0.97,
  });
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
  blobShadow.position.set(0, 0.006, 0.6);
  scene.add(blobShadow);

  /* ---------- the rack: two posts, two rails ---------- */
  const rack = new THREE.Group();
  scene.add(rack);
  const postGeo = new THREE.BoxGeometry(0.2, 3.0, 0.2);
  const postL = new THREE.Mesh(postGeo, steel);
  postL.position.set(-1.95, 1.5, 0);
  const postR = new THREE.Mesh(postGeo, steel);
  postR.position.set(1.95, 1.5, 0);
  postL.castShadow = true;
  postR.castShadow = true;
  postL.receiveShadow = true;
  postR.receiveShadow = true;
  rack.add(postL, postR);
  const railGeo = new THREE.BoxGeometry(4.1, 0.18, 0.24);
  const railTop = new THREE.Mesh(railGeo, steel);
  railTop.position.set(0, 2.95, 0);
  const railBottom = new THREE.Mesh(railGeo, steel);
  railBottom.position.set(0, 0.09, 0);
  railTop.castShadow = true;
  railBottom.castShadow = true;
  rack.add(railTop, railBottom);

  /* ---------- the blade ---------- */
  const blade = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.55, 2.0), aluminium);
  blade.position.set(0, 1.15, 0);
  blade.castShadow = true;
  blade.receiveShadow = true;
  scene.add(blade);

  /* "SRV-5" plate on the bottom rail's front face, centred. It
     cannot sit on the blade front: the five sleds span the blade
     and the first sled's front (z 1.04) stands proud of the plate
     (z 1.01), so a plate there is half-hidden behind a sled. On
     the rail it is fully legible in every frame. */
  const plate = new THREE.Mesh(
    new THREE.BoxGeometry(0.5, 0.16, 0.02),
    new THREE.MeshStandardMaterial({ map: makeBladePlate(THREE), roughness: 0.53, metalness: 0.41 })
  );
  plate.position.set(0, 0.09, 0.13);
  scene.add(plate);

  /* ---------- the status LED: amber until the last sled seats ---------- */
  const ledMat = new THREE.MeshStandardMaterial({
    color: 0x332200,
    emissive: 0xff9f1c, // amber: work in progress
    emissiveIntensity: 2.3,
    roughness: 0.3,
    metalness: 0,
  });
  const led = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.03, 20), ledMat);
  led.rotation.x = Math.PI / 2; // face forward, out of the blade front
  led.position.set(1.62, 1.32, 1.01);
  scene.add(led);

  /* ---------- the five sleds ---------- */
  const sleds = []; // { group, x }
  const sledBodyGeo = new THREE.BoxGeometry(0.56, 0.42, 0.5);
  const sledFrontGeo = new THREE.BoxGeometry(0.56, 0.42, 0.03);
  const handleGeo = new THREE.BoxGeometry(0.34, 0.05, 0.04);
  for (let i = 0; i < 5; i++) {
    const group = new THREE.Group();
    const body = new THREE.Mesh(sledBodyGeo, sledBodyMat);
    const front = new THREE.Mesh(sledFrontGeo, sledFrontMat);
    front.position.z = 0.26;
    const handle = new THREE.Mesh(handleGeo, steel);
    handle.position.set(0, -0.09, 0.29);
    body.castShadow = true;
    front.castShadow = true;
    group.add(body, front, handle);
    group.position.set(SLED_X[i], 1.15, SLED_OUT_Z);
    scene.add(group);
    sleds.push({ group, x: SLED_X[i] });
  }

  /* ---------- light: cool softbox key, weak fill, one rim ---------- */
  const key = new THREE.DirectionalLight(0xeaf0ff, 2.03);
  key.position.set(-4.13, 5.17, 3.23); // cool softbox, camera-left, high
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

  const fill = new THREE.DirectionalLight(0xffffff, 0.45); // weak fill, from the right
  fill.position.set(5.07, 2.23, 2.47);
  scene.add(fill);

  const rim = new THREE.DirectionalLight(0xdfe8f2, 0.55); // low cool kicker for separation
  rim.position.set(1.43, 3.31, -4.47);
  scene.add(rim);

  scene.add(new THREE.HemisphereLight(0xf2ede3, 0xcfc6b4, 0.45));

  /* ---------- post, in documented order ----------
     RenderPass -> BokehPass (rack focus on the sled line) -> grade
     ShaderPass (grain / vignette / edge CA) -> OutputPass. */
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bokeh = new BokehPass(scene, camera, { focus: 9, aperture: 0.0016, maxblur: 0.0071 });
  composer.addPass(bokeh);
  const grade = new ShaderPass(GradeShader);
  composer.addPass(grade);
  composer.addPass(new OutputPass());

  const tmpCam = new THREE.Vector3();
  const tmpLook = new THREE.Vector3();
  const tmpFocus = new THREE.Vector3();

  let time = 0;
  let paused = false;
  let smoothP = 0; // critically-damped scroll progress, drives the camera
  let tier = opts.tier || "high";
  const firedEvents = [false, false, false, false, false];
  let ledGreen = false;
  /* Fit distance: the canvas renders the full viewport but is
     clipped to the stage strip (the centre column on desktop, the
     full width on mobile), so the camera must fit the blade inside
     the strip, not the frame. FIT_W is the world width that must
     fit across the strip: the blade (3.6) plus the LED at +1.62
     and the plate at -1.55, with margin for the lateral drift at
     full pan — the rack posts at ±1.95 land just inside the strip
     edges. The distance is recomputed from the stage's real rect
     on every resize, so it holds at any viewport width. */
  const FIT_W = 4.6;
  let fitDist = 9;
  function frameDistance() {
    const rect = stageEl.getBoundingClientRect();
    const f = Math.min(1, Math.max(0.2, rect.width / window.innerWidth));
    const halfV = THREE.MathUtils.degToRad(camera.fov / 2);
    return (FIT_W / 2) / (Math.tan(halfV) * camera.aspect * f);
  }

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
    fitDist = frameDistance();
    bokeh.uniforms.focus.value = fitDist;
    camera.position.set(-0.55, 1.7, fitDist);
  }
  resize(window.innerWidth, window.innerHeight);

  function update(progress, velocity, dt) {
    if (paused) return;
    time += dt;
    const p = progress;
    /* Critically-damped follow: the camera chases scroll progress and
       settles, never snapping to the raw scroll value. */
    smoothP = damp(smoothP, p, 3.9, dt);
    const sp = smoothP;

    /* Sleds seat one by one: each sled eases from out to seated
       across a short window around its threshold, so the motion is
       a sequence of snaps, not one long glide. */
    for (let i = 0; i < 5; i++) {
      const seat = easeInOutCubic(clamp01((sp - (SEAT_T[i] - 0.08)) / 0.12));
      sleds[i].group.position.z = lerp(SLED_OUT_Z, SLED_IN_Z, seat);
      /* One-sided test: at low frame rates the damped scroll can
         jump a whole seating in one frame, and a narrow window
         would never fire — a sled that has seated has seated. */
      if (!firedEvents[i] && sp >= SEAT_T[i]) {
        firedEvents[i] = true;
        onEvent(i);
      }
    }
    /* The LED flips green with the last sled, and only then. */
    if (!ledGreen && sp >= SEAT_T[4]) {
      ledGreen = true;
      ledMat.emissive.setHex(0x2e7d52); // done-green, the same green as the panel
      ledMat.emissiveIntensity = 2.7;
    }

    /* Camera: 50mm, a slow lateral drift across the sleds as they
       seat, then a small pull-back. The drift is absolute (±0.55),
       not scaled to the fit distance: the blade now fits the strip
       with margin, so a wide pan would slide it out of frame.
       Height never changes — lateral and along-track only, nothing
       rises from below. */
    const exit = easeInOutCubic(clamp01((sp - 0.85) / 0.13));
    tmpCam.set(
      lerp(-0.55, 0.55, clamp01(sp)) + Math.sin(time * 0.21) * 0.013,
      1.7 + Math.sin(time * 0.27) * 0.01,
      lerp(fitDist, fitDist * 1.15, exit)
    );
    camera.position.copy(tmpCam);
    tmpLook.set(0, 1.35, 0.4);
    camera.lookAt(tmpLook);
    /* Handheld drift, kept under 0.3 degrees so it reads as a held shot. */
    camera.rotation.x += Math.sin(time * 0.24) * 0.0017;
    camera.rotation.y += Math.sin(time * 0.18) * 0.0019;
    camera.fov = clamp(lerp(38, 40.7, exit), 24, 48); // 38 -> 40.7 as the rack pulls back
    camera.updateProjectionMatrix();

    /* Rack focus: the sled that is seating, or the blade face once
       all five are in. */
    let focusIdx = 4;
    for (let i = 0; i < 5; i++) if (sp < SEAT_T[i]) { focusIdx = i; break; }
    tmpFocus.set(SLED_X[focusIdx], 1.15, 0.9);
    bokeh.uniforms.focus.value = camera.position.distanceTo(tmpFocus);

    grade.uniforms.uTime.value = time;
    composer.render();
  }

  function poster() {
    try {
      /* All sleds in, LED green: the hold frame. */
      update(0.82, 0, 1 / 60);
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
