// Seabed, built with the compile_art method (the same as the jellyfish): every object is a 3D mesh that is born as
// particles -> wireframe -> point cloud -> shaded surface. three.js r128. Used only by ocean.html (<canvas id="bgOcean">).
(function () {
  const canvas = document.getElementById("bgOcean");
  if (!canvas || !window.THREE) return;
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, powerPreference: "high-performance" });
  } catch (e) {
    return;
  }
  const DPR = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(DPR);
  renderer.setClearColor(0x000000, 1);

  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const TAU = Math.PI * 2;
  const clamp = (x, a, b) => Math.min(Math.max(x, a), b);
  const smooth = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
  const lerp = (a, b, t) => a + (b - a) * t;
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const C = (h) => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };

  // ================================================================ shaders
  const SM = "float sm(float x){ x = clamp(x, 0.0, 1.0); return x * x * (3.0 - 2.0 * x); }\n";
  // water movement: a travelling wave that grows along an axis (kelp from the root up, fish from the head back)
  const SWAY = `uniform vec4 uSw1; uniform vec4 uSw2; uniform vec3 uSwD; uniform float uT;
    vec3 swayP(vec3 p) {
      if (uSw1.x == 0.0) return p;
      float h = dot(p, uSw2.xyz) + uSw2.w;
      float w = clamp(h, 0.0, 1.0); w *= w;
      return p + uSwD * (uSw1.x * w * sin(uT * uSw1.y + h * uSw1.z + uSw1.w));
    }
  `;

  const SURF_VS = `
    ${SWAY}
    attribute vec3 aCol; attribute float aOrder; attribute float aEmit; attribute float aGloss;
    varying vec3 vN; varying vec3 vCol; varying float vOrder; varying float vEmit; varying float vGloss;
    varying vec3 vView; varying vec2 vUv; varying vec3 vLocal; varying vec3 vLocalN; varying vec3 vW;
    void main() {
      vLocal = position; vLocalN = normal;
      vW = (modelMatrix * vec4(swayP(position), 1.0)).xyz;
      vN = normalize(normalMatrix * normal);
      vCol = aCol; vOrder = aOrder; vEmit = aEmit; vGloss = aGloss; vUv = uv;
      vec4 mv = modelViewMatrix * vec4(swayP(position), 1.0);
      vView = -mv.xyz;
      gl_Position = projectionMatrix * mv;
    }`;
  // phase 4: faces materialise (dithered dissolve) and get a glossy studio look
  const SURF_FS = `
    uniform float uP; uniform sampler2D uMap; uniform float uUseMap;
    varying vec3 vN; varying vec3 vCol; varying float vOrder; varying float vEmit; varying float vGloss;
    varying vec3 vView; varying vec2 vUv; varying vec3 vLocal; varying vec3 vLocalN; varying vec3 vW;
    uniform float uT; uniform float uGlass;
    //PAINT_FN
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    // the moving net of light that the surface of the water throws on the bottom
    float caustic(vec2 p, float t) {
      p += vec2(sin(p.y * 0.9 + t * 0.6), cos(p.x * 0.8 + t * 0.5));
      float c = abs(sin(p.x * 1.3 + t * 0.4) + sin(p.y * 1.5 - t * 0.3) + sin((p.x + p.y) * 0.9 + t * 0.5));
      return pow(clamp(1.0 - c * 0.6, 0.0, 1.0), 3.0);
    }
    void main() {
      float f = clamp(((uP - 0.35) / 0.65 * 1.2 - vOrder) / 0.18, 0.0, 1.0);
      f = f * f * (3.0 - 2.0 * f);
      if (f < 0.002 || f < hash(gl_FragCoord.xy)) discard;
      vec3 base = vCol; float emitV = vEmit, glossV = vGloss;
      if (uUseMap > 0.5) base *= texture2D(uMap, vUv).rgb;
      #ifdef PAINT
      paint(vLocal, normalize(vLocalN), base, emitV, glossV);
      #endif
      vec3 N = normalize(vN);
      if (!gl_FrontFacing) N = -N;
      vec3 V = normalize(vView);
      vec3 L = normalize(vec3(-0.35, 0.85, 0.45));
      float lam = max(dot(N, L), 0.0);
      float spec = pow(max(dot(N, normalize(L + V)), 0.0), 90.0);
      float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);
      vec3 R = reflect(-V, N);
      float sky = smoothstep(-0.2, 0.45, R.y);
      vec3 env = mix(vec3(0.01, 0.008, 0.01), vec3(0.20, 0.36, 0.44), sky);
      env += vec3(1.0, 0.94, 0.85) * (1.0 - smoothstep(0.0, 0.07, abs(R.y - 0.42))) * 1.1;
      env += vec3(1.0, 0.85, 0.6) * (1.0 - smoothstep(0.0, 0.05, abs(R.x - 0.55))) * 0.35 * sky;
      // moonlight from above, cool in the shadows, with caustics and a blue rim
      vec3 col = base * (vec3(0.06, 0.11, 0.17) + vec3(0.7, 0.82, 0.92) * lam * 0.8) + glossV * (spec * 0.9 + env * (0.08 + 0.7 * fres));
      col += base * vec3(0.55, 0.9, 1.0) * caustic(vW.xz * 0.85 + vW.y * 0.25, uT) * (0.25 + lam) * 0.55;
      col += vec3(0.06, 0.34, 0.5) * fres * 0.4;
      col *= 1.0 - 0.72 * smoothstep(5.0, 24.0, length(vec2(vW.x * 0.85, vW.z + 2.0)));
      col = mix(col, base * 1.8, emitV);
      vec3 water = vec3(0.004, 0.035, 0.062);
      float fog = smoothstep(18.0, 54.0, length(vView));
      if (uGlass > 0.0) {   // jellyfish: see-through body, glowing edges
        vec3 gc = base * (0.4 + 1.3 * fres + emitV) + vec3(0.65, 0.85, 1.0) * spec;
        gl_FragColor = vec4(mix(gc, water, fog * 0.6), clamp(uGlass + fres * 0.8 + spec, 0.0, 1.0));
        return;
      }
      gl_FragColor = vec4(mix(col, water, fog), 1.0);
    }`;
  // phase 2: wireframe traced in build order, fading as the faces come in
  const WIRE_VS = `
    attribute float aOrder; uniform float uP; varying float vA; varying float vD;
    ${SM}
    ${SWAY}
    void main() {
      float on = sm((uP / 0.55 * 1.15 - aOrder) / 0.12);
      float fill = sm(((uP - 0.35) / 0.65 * 1.2 - aOrder) / 0.18);
      vA = on * (1.0 - fill);
      vec4 mv = modelViewMatrix * vec4(swayP(position), 1.0);
      vD = length(mv.xyz);
      gl_Position = projectionMatrix * mv;
    }`;
  const WIRE_FS = `
    uniform vec3 uCol; uniform float uAlpha; varying float vA; varying float vD;
    void main() {
      float fog = 1.0 - smoothstep(24.0, 66.0, vD);
      gl_FragColor = vec4(uCol * vA * uAlpha * fog, 1.0);
    }`;
  // phase 3: the vertices light up as a point cloud
  const PT_VS = `
    attribute float aOrder; uniform float uP; uniform float uSize; uniform float uScale; varying float vA;
    ${SM}
    ${SWAY}
    void main() {
      float a = sm((uP / 0.35 * 1.15 - aOrder) / 0.15) * (1.0 - sm((uP - 0.45) / 0.35));
      vA = a;
      vec4 mv = modelViewMatrix * vec4(swayP(position), 1.0);
      gl_PointSize = a > 0.001 ? max(uSize * uScale / -mv.z, 1.0) : 0.0;
      gl_Position = projectionMatrix * mv;
    }`;
  const PT_FS = `
    uniform vec3 uCol; varying float vA;
    void main() {
      float d = length(gl_PointCoord - 0.5);
      gl_FragColor = vec4(uCol * smoothstep(0.5, 0.0, d) * vA, 1.0);
    }`;
  // soft light sprites (headlights, lamps, city lights, dust)
  const GLOW_VS = `
    attribute float aPh; uniform float uSize; uniform float uScale; uniform float uTime; uniform float uTw;
    varying float vT;
    void main() {
      vT = mix(1.0, pow(0.5 + 0.5 * sin(6.2831 * (uTime * (0.3 + aPh) + aPh * 7.0)), 3.0), uTw);
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_PointSize = max(uSize * uScale / -mv.z, 1.0);
      gl_Position = projectionMatrix * mv;
    }`;
  const GLOW_FS = `
    uniform vec3 uCol; uniform float uI; varying float vT;
    void main() {
      float d = length(gl_PointCoord - 0.5) * 2.0;
      float g = exp(-d * d * 5.0) * (1.0 - smoothstep(0.8, 1.0, d));
      gl_FragColor = vec4(uCol * g * uI * vT, 1.0);
    }`;

  const SCALE = { value: 600 };
  const TIME = { value: 0 };
  const WHITE = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  WHITE.needsUpdate = true;

  // ================================================================ the compile_art engine
  // build(nu, nv, pos, opt): pos(u, v) -> [x, y, z] on a (nu x nv) grid.
  // opt.color(u, v, p) -> [r, g, b, emit, gloss] per face; opt.order(u, v) -> build order 0..1
  function build(nu, nv, pos, opt) {
    opt = opt || {};
    const n = nu * nv;
    const P = new Float32Array(n * 3), VO = new Float32Array(n);
    for (let i = 0; i < nu; i++) {
      for (let j = 0; j < nv; j++) {
        const u = i / (nu - 1), v = j / (nv - 1), k = i * nv + j;
        const p = pos(u, v);
        P[k * 3] = p[0]; P[k * 3 + 1] = p[1]; P[k * 3 + 2] = p[2];
        VO[k] = (opt.order ? opt.order(u, v) : u) * 0.85 + rnd() * 0.15;
      }
    }
    const idx = [];
    for (let i = 0; i < nu - 1; i++) {
      for (let j = 0; j < nv - 1; j++) {
        const a = i * nv + j, b = a + nv;
        idx.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
    const g0 = new THREE.BufferGeometry();
    g0.setAttribute("position", new THREE.BufferAttribute(P, 3));
    g0.setIndex(idx);
    g0.computeVertexNormals();
    const NN = g0.attributes.normal.array;
    g0.dispose();

    const m = (nu - 1) * (nv - 1) * 6;
    const pos3 = new Float32Array(m * 3), nor = new Float32Array(m * 3), col = new Float32Array(m * 3);
    const uv = new Float32Array(m * 2), ord = new Float32Array(m), emit = new Float32Array(m), gloss = new Float32Array(m);
    const us = opt.uv || [1, 1];
    const avg = [0, 0, 0];
    let VC = null;
    if (opt.smooth && opt.color) {
      VC = [];
      for (let k = 0; k < n; k++) VC.push(opt.color(Math.floor(k / nv) / (nu - 1), (k % nv) / (nv - 1), [P[k * 3], P[k * 3 + 1], P[k * 3 + 2]]));
    }
    let w = 0;
    for (let i = 0; i < nu - 1; i++) {
      for (let j = 0; j < nv - 1; j++) {
        const uc = (i + 0.5) / (nu - 1), vc = (j + 0.5) / (nv - 1);
        const c = opt.color ? opt.color(uc, vc, pos(uc, vc)) : opt.base || [0.8, 0.8, 0.8];
        const o = (opt.order ? opt.order(uc, vc) : uc) * 0.85 + rnd() * 0.15;
        avg[0] += c[0]; avg[1] += c[1]; avg[2] += c[2];
        const q = [i * nv + j, (i + 1) * nv + j, i * nv + j + 1, (i + 1) * nv + j, (i + 1) * nv + j + 1, i * nv + j + 1];
        for (const k of q) {
          const cc = VC ? VC[k] : c;
          pos3[w * 3] = P[k * 3]; pos3[w * 3 + 1] = P[k * 3 + 1]; pos3[w * 3 + 2] = P[k * 3 + 2];
          nor[w * 3] = NN[k * 3]; nor[w * 3 + 1] = NN[k * 3 + 1]; nor[w * 3 + 2] = NN[k * 3 + 2];
          col[w * 3] = cc[0]; col[w * 3 + 1] = cc[1]; col[w * 3 + 2] = cc[2];
          emit[w] = cc[3] || 0;
          gloss[w] = cc[4] !== undefined ? cc[4] : opt.gloss !== undefined ? opt.gloss : 0.3;
          ord[w] = o;
          const U = Math.floor(k / nv) / (nu - 1), V = (k % nv) / (nv - 1);
          if (opt.swapUV) { uv[w * 2] = V * us[0]; uv[w * 2 + 1] = U * us[1]; }
          else { uv[w * 2] = U * us[0]; uv[w * 2 + 1] = V * us[1]; }
          w++;
        }
      }
    }
    const nq = (nu - 1) * (nv - 1);
    const tint = new THREE.Color(0.62 * 0.9 + 0.38 * avg[0] / nq, 0.62 * 0.95 + 0.38 * avg[1] / nq, 0.62 + 0.38 * avg[2] / nq);
    if (opt.wire) tint.set(opt.wire);
    const U = { value: 0 };
    const sw = opt.sway || {};
    const SW = {
      uSw1: { value: new THREE.Vector4(sw.amp || 0, sw.speed || 1, sw.freq || 1, sw.phase || 0) },
      uSw2: { value: new THREE.Vector4(...(sw.axis || [0, 1, 0]), sw.off || 0) },
      uSwD: { value: new THREE.Vector3(...(sw.dir || [1, 0, 0])) },
      uT: TIME,
    };

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos3, 3));
    geo.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
    geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    geo.setAttribute("aCol", new THREE.BufferAttribute(col, 3));
    geo.setAttribute("aOrder", new THREE.BufferAttribute(ord, 1));
    geo.setAttribute("aEmit", new THREE.BufferAttribute(emit, 1));
    geo.setAttribute("aGloss", new THREE.BufferAttribute(gloss, 1));
    const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      uniforms: Object.assign({ uP: U, uMap: { value: opt.map || WHITE }, uUseMap: { value: opt.map ? 1 : 0 }, uGlass: { value: opt.glass || 0 } }, SW),
      vertexShader: SURF_VS, side: THREE.DoubleSide, transparent: !!opt.glass, depthWrite: !opt.glass,
      fragmentShader: opt.paint ? SURF_FS.replace("//PAINT_FN", opt.paint) : SURF_FS,
      defines: opt.paint ? { PAINT: 1 } : {},
    }));

    const LP = [], LO = [];
    const seg = (a, b) => {
      LP.push(P[a * 3], P[a * 3 + 1], P[a * 3 + 2], P[b * 3], P[b * 3 + 1], P[b * 3 + 2]);
      LO.push(VO[a], VO[b]);
    };
    const su = opt.wu || 1, sv = opt.wv || 1;
    for (let i = 0; i < nu; i += su) for (let j = 0; j < nv - 1; j++) seg(i * nv + j, i * nv + j + 1);
    for (let j = 0; j < nv; j += sv) for (let i = 0; i < nu - 1; i++) seg(i * nv + j, (i + 1) * nv + j);
    const lg = new THREE.BufferGeometry();
    lg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(LP), 3));
    lg.setAttribute("aOrder", new THREE.BufferAttribute(new Float32Array(LO), 1));
    const lines = new THREE.LineSegments(lg, new THREE.ShaderMaterial({
      uniforms: Object.assign({ uP: U, uCol: { value: tint }, uAlpha: { value: opt.wireAlpha || 0.85 } }, SW),
      vertexShader: WIRE_VS, fragmentShader: WIRE_FS,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));

    const pg = new THREE.BufferGeometry();
    pg.setAttribute("position", new THREE.BufferAttribute(P, 3));
    pg.setAttribute("aOrder", new THREE.BufferAttribute(VO, 1));
    const points = new THREE.Points(pg, new THREE.ShaderMaterial({
      uniforms: Object.assign({ uP: U, uCol: { value: tint.clone().multiplyScalar(1.15) }, uSize: { value: opt.pt || 0.06 }, uScale: SCALE }, SW),
      vertexShader: PT_VS, fragmentShader: PT_FS,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));

    const group = new THREE.Group();
    group.add(mesh, lines, points);
    group.setP = (p) => { U.value = p; group.visible = p > 0; };
    group.setP(0);
    return group;
  }

  function glow(pts, col, size, opt) {
    opt = opt || {};
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pts.flat()), 3));
    g.setAttribute("aPh", new THREE.BufferAttribute(new Float32Array(pts.map(() => rnd())), 1));
    const I = { value: opt.i === undefined ? 1 : opt.i };
    const o = new THREE.Points(g, new THREE.ShaderMaterial({
      uniforms: { uCol: { value: new THREE.Color(col) }, uSize: { value: size }, uScale: SCALE, uTime: TIME,
        uTw: { value: opt.twinkle || 0 }, uI: I },
      vertexShader: GLOW_VS, fragmentShader: GLOW_FS,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    o.I = I;
    return o;
  }

  // smooth profile through control points [[u, value], ...]
  function curve(pts) {
    const n = pts.length;
    return (u) => {
      u = clamp(u, 0, 1);
      let i = 1;
      while (i < n - 1 && u > pts[i][0]) i++;
      const a = pts[i - 1], b = pts[i];
      const t = (u - a[0]) / (b[0] - a[0] || 1);
      const p0 = (pts[i - 2] || a)[1], p1 = a[1], p2 = b[1], p3 = (pts[i + 1] || b)[1];
      const t2 = t * t, t3 = t2 * t;
      return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
    };
  }

  // revolve a polyline profile [[r, y], ...] around the y axis
  function revolve(profile, nu, nv, opt) {
    const segL = [];
    let tot = 0;
    for (let i = 1; i < profile.length; i++) {
      tot += Math.hypot(profile[i][0] - profile[i - 1][0], profile[i][1] - profile[i - 1][1]);
      segL.push(tot);
    }
    const at = (u) => {
      const d = u * tot;
      let i = 0;
      while (i < segL.length - 1 && segL[i] < d) i++;
      const d0 = i ? segL[i - 1] : 0;
      const f = (d - d0) / (segL[i] - d0 || 1);
      return [lerp(profile[i][0], profile[i + 1][0], f), lerp(profile[i][1], profile[i + 1][1], f)];
    };
    return build(nu, nv, (u, v) => {
      const p = at(u), th = v * TAU;
      return [p[0] * Math.cos(th), p[1], p[0] * Math.sin(th)];
    }, opt);
  }

  // tube along a polyline of 3D points
  function tube(pts, radius, nu, nv, opt) {
    const path = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
    const frames = path.computeFrenetFrames(nu - 1, false);
    return build(nu, nv, (u, v) => {
      const i = Math.round(u * (nu - 1));
      const c = path.getPointAt(u), N = frames.normals[i], B = frames.binormals[i];
      const r = typeof radius === "function" ? radius(u) : radius, th = v * TAU;
      return [c.x + r * (Math.cos(th) * N.x + Math.sin(th) * B.x), c.y + r * (Math.cos(th) * N.y + Math.sin(th) * B.y),
        c.z + r * (Math.cos(th) * N.z + Math.sin(th) * B.z)];
    }, opt);
  }

  function canvasTex(w, h, draw) {
    const cv = document.createElement("canvas");
    cv.width = w; cv.height = h;
    draw(cv.getContext("2d"), w, h);
    const t = new THREE.CanvasTexture(cv);
    t.anisotropy = renderer.capabilities.getMaxAnisotropy();
    return t;
  }
  // ===SCENE===
  // ================================================================ the sea
  const LITE = Math.min(window.screen.width, window.screen.height) < 600;   // real phones only, not small windows
  const PORTRAIT = window.innerHeight > window.innerWidth * 1.1;
  const FX = PORTRAIT ? 0.5 : 1;          // narrow screens: pull everything towards the centre
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 400);
  const look = new THREE.Vector3();
  const camBase = new THREE.Vector3();
  const timeline = [];
  const at = (obj, start, dur) => { timeline.push([obj, start, dur]); return obj; };
  const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  const rgb = (a, b, k) => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
  const f3 = (v) => v.toFixed(3);

  // a group whose parts compile one after the other: parts = [[object, start, duration], ...] with times in 0..1
  function assemble(g, parts) {
    g.setP = (p) => { parts.forEach(([o, a, d]) => o.setP(clamp((p - a) / d, 0, 1))); g.visible = p > 0; };
    g.setP(0);
    return g;
  }

  // ---------------------------------------------------------------- lofted bodies (fish, turtle)
  // u runs tail (0) -> nose (1); every section is a superellipse with its own height above/below the axis and half width
  function loft(S) {
    const f = (pts) => { const c = curve(pts); return (u) => Math.max(0.0006, c(u)); };
    const top = f(S.top), bot = f(S.bot), w = f(S.w);
    const tw = S.topW ? curve(S.topW) : () => 1, bw = S.botW ? curve(S.botW) : () => 1;
    const capT = S.capT || 0, capN = S.capN || 0.04, n = S.n || 2;
    const cap = (u) => (capT > 0 && u < capT ? Math.sqrt(Math.sin((Math.PI / 2) * u / capT))
      : u > 1 - capN ? Math.sqrt(Math.sin((Math.PI / 2) * (1 - u) / capN)) : 1);
    return (u, v) => {
      const th = v * TAU, c = Math.cos(th), s = Math.sin(th);
      const pc = Math.sign(c) * Math.pow(Math.abs(c), 2 / n), ps = Math.sign(s) * Math.pow(Math.abs(s), 2 / n);
      const e = cap(u);
      let z = w(u) * pc, y;
      if (s >= 0) { z *= lerp(1, tw(u), Math.pow(s, 1.3)); y = top(u) * ps; }
      else { z *= lerp(1, bw(u), Math.pow(-s, 1.3)); y = bot(u) * ps; }
      return [(u - 0.5) * S.len, y * e, z * e];
    };
  }

  // ---------------------------------------------------------------- sand
  const SAND_Y = -5;
  function sandY(x, z) {
    return SAND_Y + 0.42 * Math.sin(x * 0.19 + 1.0) * Math.cos(z * 0.15) + 0.14 * Math.sin(x * 0.8 + z * 0.45)
      + 0.05 * Math.sin(x * 2.9 + z * 1.3 + Math.sin(z * 0.7) * 2);
  }
  const sand = build(96, 170, (u, v) => { const z = lerp(-48, 18, u), x = lerp(-34, 34, v); return [x, sandY(x, z), z]; }, {
    smooth: true,
    paint: `
      float grain(vec2 q) { return fract(sin(dot(q, vec2(41.3, 289.1))) * 17358.5453); }
      void paint(vec3 p, vec3 n, inout vec3 c, inout float e, inout float g) {
        float rip = sin(p.x * 3.1 + p.z * 1.5 + sin(p.z * 0.8 + p.x * 0.3) * 2.2);
        c *= 0.86 + 0.14 * rip;                        // ripples drawn by the current
        c *= 0.88 + 0.24 * grain(floor(p.xz * 16.0));  // grains
      }`,
    color: (u, v, p) => {
      const hh = clamp((p[1] - SAND_Y + 0.4) / 1.0, 0, 1) * 0.1;
      return [0.74 + hh, 0.63 + hh, 0.45 + hh, 0, 0.02];
    },
    wu: 4, wv: 6, wire: "#7fb6c8", pt: 0.05,
  });
  scene.add(at(sand, 0, 5.5));

  // ---------------------------------------------------------------- rocks
  function rock(x, z, R, sy, rot) {
    const b = build(16, 26, (u, v) => {
      const th = v * TAU, ph = u * Math.PI;
      const k = 1 + 0.2 * Math.sin(3 * th + u * 5) + 0.12 * Math.sin(5 * th - ph * 2) + 0.06 * Math.sin(9 * th + ph * 4);
      return [R * k * Math.sin(ph) * Math.cos(th), R * sy * (-Math.cos(ph)) * k * 0.9 + R * 0.2, R * k * Math.sin(ph) * Math.sin(th)];
    }, {
      color: (u, v) => { const s = 0.6 + 0.4 * Math.sin(u * 11 + v * 23); return [0.1 * s + 0.03, 0.14 * s + 0.04, 0.2 * s + 0.06, 0, 0.12]; },
      wu: 2, wv: 3, pt: 0.04, wire: "#6f8fa6",
    });
    b.position.set(x * FX, sandY(x * FX, z) + R * sy * 0.45, z);
    b.rotation.y = rot;
    return b;
  }

  // ---------------------------------------------------------------- seaweed
  function kelp(x, z, H, n, pal) {
    const g = new THREE.Group();
    g.position.set(x * FX, sandY(x * FX, z) - 0.1, z);
    const parts = [];
    for (let k = 0; k < n; k++) {
      const ph = rnd() * TAU, h = H * (0.65 + rnd() * 0.5), ox = (rnd() - 0.5) * 0.9, oz = (rnd() - 0.5) * 0.9;
      const a = rnd() * TAU, wd = 0.2 + rnd() * 0.12, lean = (rnd() - 0.5) * 0.8;
      const b = build(34, 4, (u, v) => {
        const y = u * h;
        const cx = ox + lean * u * u * 1.6 + 0.22 * Math.sin(u * 3.2 + ph) * u;
        const cz = oz + 0.22 * Math.cos(u * 2.6 + ph) * u;
        const ww = wd * (1 - 0.55 * u), tw = a + u * 2.5;
        return [cx + (v - 0.5) * ww * Math.cos(tw), y, cz + (v - 0.5) * ww * Math.sin(tw)];
      }, {
        color: (u) => { const c = rgb(pal[0], pal[1], smooth(u * 1.3)); return [c[0], c[1], c[2], u > 0.9 ? 0.3 : 0, 0.3]; },
        wu: 4, wv: 1, pt: 0.04,
        sway: { amp: 0.6, speed: 1.0 + rnd() * 0.5, freq: 2.2, phase: ph, axis: [0, 1 / h, 0], off: 0, dir: [Math.cos(a), 0, Math.sin(a)] },
      });
      parts.push([b, (k / n) * 0.35, 0.65]);
      g.add(b);
    }
    return assemble(g, parts);
  }

  // ---------------------------------------------------------------- corals
  function staghorn(x, z, H, pal, levels, kids) {
    const g = new THREE.Group();
    g.position.set(x * FX, sandY(x * FX, z) - 0.12, z);
    const parts = [];
    const swp = rnd() * TAU;
    const grow = (p0, dir, len, rad, lv) => {
      const pts = [];
      for (let i = 0; i <= 4; i++) {
        const t = i / 4;
        pts.push([p0[0] + dir[0] * len * t + 0.05 * len * Math.sin(t * 5 + lv), p0[1] + dir[1] * len * t, p0[2] + dir[2] * len * t + 0.05 * len * Math.cos(t * 4 + lv)]);
      }
      const last = lv === levels, mix = lv / levels;
      const t = tube(pts, (u) => rad * (1 - 0.4 * u), 8, 6, {
        color: (u) => { const c = rgb(pal[0], pal[1], clamp(mix * 0.55 + u * (last ? 0.9 : 0.25), 0, 1)); return [c[0], c[1], c[2], last && u > 0.75 ? 0.5 : 0, 0.3]; },
        pt: 0.04, wu: 2, wv: 3,
        sway: { amp: 0.16, speed: 0.9, freq: 1.4, phase: swp, axis: [0, 1 / H, 0], off: 0, dir: [1, 0, 0.4] },
      });
      parts.push([t, (lv * 0.6) / levels, 0.4]);
      g.add(t);
      if (lv < levels) {
        for (let k = 0; k < kids; k++) {
          const i = Math.round((0.45 + rnd() * 0.5) * 4);
          const nd = norm([dir[0] + (rnd() - 0.5) * 1.5, dir[1] * 0.8 + 0.25, dir[2] + (rnd() - 0.5) * 1.5]);
          grow(pts[i], nd, len * 0.7, rad * 0.62, lv + 1);
        }
      }
    };
    grow([0, 0, 0], norm([(rnd() - 0.5) * 0.2, 1, (rnd() - 0.5) * 0.2]), H * 0.36, H * 0.06, 0);
    return assemble(g, parts);
  }

  function brain(x, z, R, c1, c2) {
    const b = build(36, 72, (u, v) => {
      const th = v * TAU, ph = u * Math.PI / 2;
      const pat = Math.sin(34 * (u + 0.06 * Math.sin(5 * th + 12 * u) + 0.04 * Math.sin(9 * th - 7 * u)));
      const rr = R * (1 + 0.045 * pat);
      return [rr * Math.sin(ph) * Math.cos(th), rr * 0.62 * Math.cos(ph) - 0.05 * R, rr * Math.sin(ph) * Math.sin(th)];
    }, {
      color: (u, v) => {
        const th = v * TAU;
        const pat = Math.sin(34 * (u + 0.06 * Math.sin(5 * th + 12 * u) + 0.04 * Math.sin(9 * th - 7 * u)));
        const c = rgb(c2, c1, 0.5 + 0.5 * pat);
        return [c[0], c[1], c[2], 0, 0.35];
      },
      wu: 2, wv: 4, pt: 0.04,
    });
    b.position.set(x * FX, sandY(x * FX, z) - 0.05 * R, z);
    b.rotation.y = rnd() * TAU;
    return b;
  }

  const FAN_PAINT = `
    void paint(vec3 p, vec3 n, inout vec3 c, inout float e, inout float g) {
      if (p.y > 0.4) {
        float a = abs(fract(p.x * 4.6 + p.y * 1.5) - 0.5), b = abs(fract(p.x * 4.6 - p.y * 1.5) - 0.5);
        if (min(a, b) > 0.12) discard;
      }
    }`;
  function fan(x, z, H, W, c1, c2, rot) {
    const b = build(30, 36, (u, v) => {
      const k = 2 * v - 1;
      return [k * 0.5 * W * (0.25 + 0.75 * u), u * H * (1 - 0.3 * k * k), 0.3 * k * k * W * u * 0.5 + 0.18 * Math.sin(u * 3)];
    }, {
      color: (u) => { const c = rgb(c1, c2, u); return [c[0], c[1], c[2], u > 0.86 ? 0.55 : 0.05, 0.3]; },
      paint: FAN_PAINT, wu: 2, wv: 2, pt: 0.035,
      sway: { amp: 0.22, speed: 0.8, freq: 1.6, phase: rnd() * TAU, axis: [0, 1 / H, 0], off: 0, dir: [0, 0, 1] },
    });
    b.position.set(x * FX, sandY(x * FX, z) - 0.1, z);
    b.rotation.y = rot;
    return b;
  }

  function pipes(x, z, n, H, col) {
    const g = new THREE.Group();
    g.position.set(x * FX, sandY(x * FX, z) - 0.1, z);
    const parts = [];
    for (let k = 0; k < n; k++) {
      const a = rnd() * TAU, d = 0.25 + rnd() * 0.45, h = H * (0.5 + rnd() * 0.5);
      const bx = Math.cos(a) * d, bz = Math.sin(a) * d, lx = (rnd() - 0.5) * 0.5, lz = (rnd() - 0.5) * 0.5;
      const t = tube([[bx, 0, bz], [bx + lx * 0.5, h * 0.5, bz + lz * 0.5], [bx + lx, h, bz + lz]], (u) => 0.13 * (1 + 0.2 * u), 14, 10, {
        color: (u) => (u > 0.93 ? [1.0, 0.7, 0.5, 1.0, 1.0] : [col[0] * (0.7 + 0.3 * u), col[1] * (0.7 + 0.3 * u), col[2] * (0.7 + 0.3 * u), 0, 0.35]),
        pt: 0.035, wu: 2, wv: 2,
        sway: { amp: 0.06, speed: 0.9, freq: 1.2, phase: k, axis: [0, 1 / H, 0], off: 0, dir: [1, 0, 0] },
      });
      parts.push([t, (k / n) * 0.4, 0.6]);
      g.add(t);
    }
    return assemble(g, parts);
  }

  // ---------------------------------------------------------------- shells and a starfish
  function spiral(x, z, S, pal, rot, lay, gold) {
    const pts = [], N = 70, turns = 3.2;
    for (let i = 0; i <= N; i++) {
      const t = i / N, th = t * turns * TAU, A = 0.42 * Math.pow(1 - t, 0.9);
      pts.push([A * Math.cos(th), 1.25 * Math.pow(t, 0.95), A * Math.sin(th)]);
    }
    const b = tube(pts, (u) => 0.34 * Math.pow(1 - u, 0.85) + 0.02, 100, 16, {
      color: (u, v) => {
        const band = 0.5 + 0.5 * Math.sin(u * 70);
        const dark = Math.sin(v * TAU * 5 + u * 40) > 0.8 ? 0.7 : 1;
        const c = rgb(pal[0], pal[1], u);
        const m = gold ? 0.72 + 0.28 * band : (0.78 + 0.22 * band) * dark;
        return [c[0] * m, c[1] * m, c[2] * m, gold ? 0.2 : 0, gold ? 1 : 0.8];   // gold keeps its own glow under the blue water
      },
      wu: 4, wv: 4, pt: 0.03,
    });
    b.scale.setScalar(S);
    b.position.set(x * FX, sandY(x * FX, z) + 0.28 * S, z);
    b.rotation.set(lay, rot, 0.0, "YXZ");
    return b;
  }

  function scallop(x, z, R, rot, c1, c2) {
    const g = new THREE.Group();
    g.position.set(x * FX, sandY(x * FX, z) + 0.04, z);
    g.rotation.y = rot;
    const valve = (sign) => build(24, 44, (u, v) => {
      const phi = (v - 0.5) * 2.2, r = u * R;
      const dome = 0.3 * R * Math.sin(Math.min(u, 1) * 1.6) * (1 - 0.35 * Math.abs(phi) / 1.1);
      const ridge = 0.04 * R * Math.sin(phi * 12) * u;
      return [r * Math.cos(phi), sign > 0 ? dome + ridge : 0.28 * R * u * u * (1 - 0.3 * Math.abs(phi)) + ridge, r * Math.sin(phi)];
    }, {
      color: (u, v) => { const s = 0.5 + 0.5 * Math.sin((v - 0.5) * 2.2 * 12); const c = rgb(c1, c2, s); return [c[0], c[1], c[2], 0, 0.6]; },
      wu: 2, wv: 3, pt: 0.03,
    });
    const low = valve(-1), lid = valve(1);
    lid.rotation.z = 0.9;
    g.add(low, lid);
    return assemble(g, [[low, 0, 0.7], [lid, 0.3, 0.7]]);
  }

  function star(x, z, R, rot, col) {
    const b = build(14, 80, (u, v) => {
      const th = v * TAU, arm = Math.pow(Math.abs(Math.cos(2.5 * th)), 1.1);
      const rr = R * (0.3 + 0.7 * arm) * u;
      return [rr * Math.cos(th), R * 0.2 * Math.pow(1 - u * u, 0.7) * (0.45 + 0.55 * arm), rr * Math.sin(th)];
    }, {
      color: (u, v) => {
        const th = v * TAU, arm = Math.pow(Math.abs(Math.cos(2.5 * th)), 1.1);
        if (arm > 0.93 && u > 0.15 && u < 0.92 && (u * 7) % 1 < 0.4) return [1.0, 0.88, 0.7, 0, 0.3];
        return [col[0] * (0.85 + 0.15 * arm), col[1] * (0.85 + 0.15 * arm), col[2], 0, 0.35];
      },
      wu: 2, wv: 4, pt: 0.03,
    });
    b.position.set(x * FX, sandY(x * FX, z) + 0.02, z);
    b.rotation.y = rot;
    return b;
  }

  // ---------------------------------------------------------------- fish
  const eye = (ex, ey, r) => `
    { float de = length(vec2(x - ${f3(ex)}, y - ${f3(ey)}));
      if (abs(n.z) > 0.3 && de < ${f3(r)}) { c = vec3(0.92, 0.92, 0.85); g = 1.0; e = 0.0; if (de < ${f3(r * 0.55)}) c = vec3(0.01); } }`;
  const PAINT_HEAD = "void paint(vec3 p, vec3 n, inout vec3 c, inout float e, inout float g) { float x = p.x, y = p.y; e = 0.0;\n";

  const TANG = {
    len: 1, n: 2.3,
    top: [[0, 0.36], [0.05, 0.3], [0.12, 0.11], [0.2, 0.1], [0.32, 0.27], [0.48, 0.31], [0.62, 0.27], [0.78, 0.2], [0.92, 0.11], [1, 0.03]],
    bot: [[0, 0.36], [0.05, 0.3], [0.12, 0.11], [0.2, 0.1], [0.32, 0.24], [0.48, 0.27], [0.62, 0.25], [0.78, 0.17], [0.92, 0.09], [1, 0.03]],
    w: [[0, 0.006], [0.1, 0.012], [0.18, 0.035], [0.3, 0.08], [0.5, 0.095], [0.7, 0.08], [0.88, 0.05], [0.97, 0.02], [1, 0.004]],
    topW: [[0, 1], [0.25, 1], [0.34, 0.25], [0.48, 0.15], [0.62, 0.2], [0.74, 0.5], [0.8, 1], [1, 1]],
    botW: [[0, 1], [0.4, 1], [0.46, 0.3], [0.55, 0.2], [0.64, 0.3], [0.7, 1], [1, 1]],
    paint: PAINT_HEAD + `
      c = vec3(0.03, 0.2, 0.9); g = 0.75;
      float cy = 0.06 - 0.9 * (x + 0.02) * (x + 0.02);
      if (x > -0.33 && x < 0.27 && abs(y - cy) < 0.06 - 0.04 * abs(x)) c = vec3(0.01, 0.02, 0.1);
      if (x < -0.37) { c = vec3(1.0, 0.82, 0.05); e = 0.15; }
      if (y > 0.19 && x > -0.2 && x < 0.28) c = vec3(0.02, 0.03, 0.12);
      if (y < -0.2 && x > -0.1 && x < 0.2) c = vec3(0.9, 0.78, 0.05);
      ${eye(0.33, 0.045, 0.03)} }`,
  };
  const CLOWN = {
    len: 1, n: 2.1,
    top: [[0, 0.16], [0.06, 0.12], [0.14, 0.06], [0.22, 0.08], [0.4, 0.2], [0.52, 0.23], [0.7, 0.2], [0.88, 0.12], [1, 0.04]],
    bot: [[0, 0.16], [0.06, 0.12], [0.14, 0.06], [0.22, 0.07], [0.4, 0.15], [0.55, 0.17], [0.75, 0.14], [0.9, 0.09], [1, 0.03]],
    w: [[0, 0.006], [0.08, 0.012], [0.16, 0.04], [0.3, 0.1], [0.5, 0.14], [0.72, 0.12], [0.9, 0.07], [1, 0.01]],
    topW: [[0, 1], [0.3, 1], [0.4, 0.35], [0.55, 0.3], [0.7, 0.45], [0.78, 1], [1, 1]],
    botW: [[0, 1], [0.35, 1], [0.45, 0.4], [0.6, 0.4], [0.7, 1], [1, 1]],
    paint: PAINT_HEAD + `
      c = vec3(1.0, 0.36, 0.03); g = 0.6;
      bool band = (x > 0.22 && x < 0.3) || (x > -0.06 && x < 0.02) || (x > -0.34 && x < -0.3);
      bool edge = (x > 0.205 && x <= 0.22) || (x >= 0.3 && x < 0.315) || (x > -0.075 && x <= -0.06) || (x >= 0.02 && x < 0.035) || (x > -0.35 && x <= -0.34) || (x >= -0.3 && x < -0.285);
      if (band) c = vec3(0.97, 0.96, 0.92);
      if (edge) c = vec3(0.02);
      if (abs(y) > 0.16) c *= 0.6;
      ${eye(0.38, 0.03, 0.026)} }`,
  };
  const SCHOOL = {
    len: 1, n: 2.0,
    top: [[0, 0.2], [0.06, 0.14], [0.16, 0.05], [0.3, 0.1], [0.5, 0.13], [0.7, 0.11], [0.9, 0.06], [1, 0.02]],
    bot: [[0, 0.2], [0.06, 0.14], [0.16, 0.05], [0.3, 0.08], [0.5, 0.1], [0.7, 0.09], [0.9, 0.05], [1, 0.02]],
    w: [[0, 0.005], [0.1, 0.01], [0.2, 0.03], [0.4, 0.06], [0.6, 0.065], [0.8, 0.045], [0.95, 0.02], [1, 0.004]],
    topW: [[0, 1], [0.4, 1], [0.5, 0.45], [0.6, 1], [1, 1]],
    paint: PAINT_HEAD + `
      c = mix(vec3(0.85, 0.95, 1.0), vec3(0.15, 0.62, 0.85), smoothstep(-0.03, 0.08, y)); g = 0.9;
      if (abs(y) < 0.012 && x > -0.3 && x < 0.38) { c = vec3(1.0, 0.85, 0.2); e = 0.2; }
      if (x < -0.36) c = vec3(0.7, 0.4, 0.9);
      ${eye(0.4, 0.035, 0.022)} }`,
  };

  function fishMesh(S, pt, phase, amp, speed) {
    return build(44, 24, loft(S), {
      base: [1, 1, 1, 0, 0.7], paint: S.paint, pt: pt, wu: 2, wv: 3, wire: "#9fe8ff", order: (u) => 1 - u,
      sway: { amp: amp, speed: speed, freq: 5, phase: phase, axis: [-1.3, 0, 0], off: 0.25, dir: [0, 0, 1] },
    });
  }

  // paths: a lazy Lissajous curve; the fish always looks where it is going
  const swimmers = [];
  const path = (f, t) => {
    const a = f.wx * t + f.px, b = f.wy * t + f.py, c = f.wz * t + f.pz;
    return {
      x: f.cx + f.ax * Math.sin(a), y: f.cy + f.ay * Math.sin(b), z: f.cz + f.az * Math.sin(c),
      vx: f.ax * f.wx * Math.cos(a), vy: f.ay * f.wy * Math.cos(b), vz: f.az * f.wz * Math.cos(c),
    };
  };
  const P = (cx, cy, cz, ax, ay, az, wx, wy, wz) => ({ cx: cx * FX, cy, cz, ax: ax * FX, ay, az, wx, wy, wz, px: rnd() * TAU, py: rnd() * TAU, pz: rnd() * TAU });
  function addFish(g, scale, f) { g.scale.setScalar(scale); g.rotation.order = "YZX"; scene.add(g); swimmers.push({ g: g, f: f }); }

  // three royal blue tangs
  const tangs = [0, 1, 2].map((i) => fishMesh(TANG, 0.03, i * 2, 0.1, 7));
  addFish(at(tangs[0], 6.5, 3), 2.3, P(-3, 0.6, -2, 8, 1.4, 4, 0.16, 0.3, 0.21));
  addFish(at(tangs[1], 7.6, 3), 1.9, P(4, 1.8, -7, 9, 1.2, 3, 0.14, 0.27, 0.17));
  if (!LITE) addFish(at(tangs[2], 8.4, 3), 1.6, P(0, 2.6, -11, 11, 1.5, 3, 0.12, 0.33, 0.19));

  // clownfish hovering around the brain corals
  const clowns = [0, 1].map((i) => fishMesh(CLOWN, 0.02, i * 3, 0.12, 9));
  const clownSpots = [[-4.6, 1.0], [5.6, 1.4]];
  at(clowns[0], 7, 3);
  at(clowns[1], 7.3, 3);
  clownSpots.forEach((s, i) => {
    const g = i ? clowns[1].clone() : clowns[0];
    const f = P(s[0], sandY(s[0] * FX, -2) + 2.2, -2, 1.3, 0.35, 1.3, 0.55, 0.4, 0.5);
    addFish(g, 1.15, f);
  });
  if (!LITE) {
    const g3 = clowns[1].clone(), g4 = clowns[0].clone();
    addFish(g3, 0.95, P(-5.2, sandY(-5.2 * FX, -2) + 1.6, -1.5, 1.1, 0.3, 1.1, 0.7, 0.5, 0.6));
    addFish(g4, 0.9, P(5.0, sandY(5 * FX, -2) + 2.0, -2.5, 1.2, 0.3, 1.2, 0.65, 0.45, 0.55));
  }

  // a school of small silver-blue fish following a leader
  const schoolV = [0, 1, 2].map((i) => fishMesh(SCHOOL, 0.02, i * 2.1, 0.09, 11));
  const leader = P(0, 0.6, -3, 10, 1.6, 5.5, 0.13, 0.26, 0.17);
  const schoolN = LITE ? 8 : 16;
  const school = [];
  for (let i = 0; i < schoolN; i++) {
    const g = i < 3 ? schoolV[i] : schoolV[i % 3].clone();
    if (i < 3) at(g, 8.2 + i * 0.3, 3);
    g.scale.setScalar(0.85 + rnd() * 0.3);
    g.rotation.order = "YZX";
    scene.add(g);
    school.push({ g: g, ox: -1.2 * (i % 4) - rnd() * 0.6, oy: (rnd() - 0.5) * 1.8, oz: (rnd() - 0.5) * 2.4, ph: rnd() * TAU });
  }

  // ---------------------------------------------------------------- jellyfish (the one from compile_art.py)
  function makeJelly(nT, nA, sc) {
    const g = new THREE.Group(), bellG = new THREE.Group();
    g.add(bellG);
    const stops = [C("#ffc2ec"), C("#d48cff"), C("#7ad7ff")];
    const grad = (u) => { const f = clamp(u, 0, 1) * 2, i = Math.min(Math.floor(f), 1); return rgb(stops[i], stops[i + 1], f - i); };
    const bell = build(26, 48, (u, v) => {
      const th = v * TAU, a = u * Math.PI / 2 * 1.12;
      const r = 0.62 * Math.sin(a) * (1 + 0.07 * Math.pow(u, 3) * Math.sin(8 * th));
      return [r * Math.cos(th), 0.55 * Math.cos(a) + 0.45 - 0.05 * Math.pow(u, 3) * Math.cos(8 * th), r * Math.sin(th)];
    }, { color: (u) => { const c = grad(u); return [c[0], c[1], c[2], u > 0.93 ? 0.7 : 0.05, 0.6]; }, wu: 2, wv: 3, pt: 0.03 * sc, glass: 0.3 });
    const inner = build(14, 32, (u, v) => {
      const th = v * TAU, r = 0.28 * Math.sin(u * Math.PI / 2) * (1 + 0.15 * Math.sin(4 * th));
      return [r * Math.cos(th), 0.3 * Math.cos(u * Math.PI / 2) + 0.55, r * Math.sin(th)];
    }, { color: (u) => { const c = rgb(C("#ff4fa8"), C("#ff9bd2"), u); return [c[0], c[1], c[2], 0.2, 0.5]; }, wu: 2, wv: 2, pt: 0.03 * sc, glass: 0.28 });
    bellG.add(inner, bell);
    const halo = glow([[0, 0.62, 0]], "#7b52e0", 2.1 * sc, { i: 0 });   // soft bioluminescence around the bell
    bellG.add(halo);
    const parts = [[bell, 0.02, 0.55], [inner, 0.12, 0.45], [{ setP: (p) => { halo.I.value = 0.42 * smooth(p); } }, 0.3, 0.5]];
    for (let k = 0; k < nT; k++) {
      const a = (TAU * k) / nT + (rnd() - 0.5) * 0.2, L = 1.3 + rnd() * 0.45, ph = rnd() * TAU, pts = [];
      for (let i = 0; i <= 10; i++) {
        const s = i / 10, r = 0.6 - 0.15 * s;
        pts.push([r * Math.cos(a) + 0.06 * Math.sin(6 * s + ph) * s, 0.42 - L * s, r * Math.sin(a) + 0.06 * Math.cos(5 * s + ph) * s]);
      }
      const t = tube(pts, (u) => 0.018 * (1 - 0.7 * u), 24, 5, {
        color: (u) => { const c = rgb(C("#bfefff"), C("#6fc8ff"), u); return [c[0], c[1], c[2], 0.15, 0.4]; }, wu: 3, wv: 1, pt: 0.02 * sc, glass: 0.55,
        sway: { amp: 0.2, speed: 1.6, freq: 4, phase: ph, axis: [0, -1 / L, 0], off: 0.42 / L, dir: [Math.cos(a + 1.57), 0, Math.sin(a + 1.57)] },
      });
      parts.push([t, 0.25 + (0.015 * 16 * k) / nT, 0.35]);
      g.add(t);
    }
    for (let k = 0; k < nA; k++) {
      const a = (TAU * k) / nA + 0.4, ph = rnd() * TAU, pts = [];
      for (let i = 0; i <= 12; i++) {
        const s = i / 12;
        pts.push([0.1 * Math.cos(a) + 0.12 * s * Math.sin(9 * s + ph), 0.4 - 1.25 * s, 0.1 * Math.sin(a) + 0.12 * s * Math.cos(7 * s + ph)]);
      }
      const t = tube(pts, (u) => 0.045 * (1 - 0.6 * u) * (1 + 0.25 * Math.sin(30 * u)), 30, 10, {
        color: (u) => { const c = rgb(C("#ff7cc4"), C("#ffc0e4"), u); return [c[0], c[1], c[2], 0.25, 0.5]; }, wu: 3, wv: 2, pt: 0.02 * sc, glass: 0.62,
        sway: { amp: 0.12, speed: 1.3, freq: 3, phase: ph, axis: [0, -1 / 1.25, 0], off: 0.4 / 1.25, dir: [Math.cos(a + 1.2), 0, Math.sin(a + 1.2)] },
      });
      parts.push([t, 0.3 + 0.04 * k * (4 / nA), 0.4]);
      g.add(t);
    }
    const norm1 = 1 / 0.85;
    g.setP = (p) => { parts.forEach(([o, a, d]) => o.setP(clamp((p * 0.85 * norm1 - a) / d, 0, 1))); g.visible = p > 0; };
    g.setP(0);
    g.scale.setScalar(sc);
    g.bell = bellG;
    return g;
  }
  const jelly = [
    { g: makeJelly(16, 4, 2.8), amp: 0.5, x: 2.6, y: -0.1, z: 3, ph: 0, start: 2.5, dur: 6 },
    // little ones far away, to give the water depth
    { g: makeJelly(8, 3, 0.9), x: 9.5, y: 2.6, z: -13, ph: 4.0, start: 6, dur: 5 },
    ...(LITE ? [] : [{ g: makeJelly(8, 3, 0.7), x: -2.5, y: 3.2, z: -18, ph: 1.3, start: 7, dur: 5 },
      { g: makeJelly(8, 3, 0.75), x: -12, y: 0.8, z: -12, ph: 5.2, start: 6.5, dur: 5 }]),
    { g: makeJelly(LITE ? 8 : 12, 3, 1.5), x: -6.5, y: 3.3, z: -10, ph: 2.1, start: 5, dur: 6 },
  ];
  jelly.forEach((j) => { scene.add(j.g); at(j.g, j.start, j.dur); });

  // ---------------------------------------------------------------- sea turtle
  const SKIN = `
    float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    void paint(vec3 p, vec3 n, inout vec3 c, inout float e, inout float g) {
      float s = h21(floor(vec2(p.x, p.z + p.y) * 22.0));
      c = mix(vec3(0.34, 0.4, 0.2), vec3(0.62, 0.58, 0.3), smoothstep(0.1, 0.9, s) * 0.55);
      if (n.y < -0.3) c = vec3(0.8, 0.74, 0.5);
      g = 0.35; e = 0.0;
    }`;
  const SHELL = `
    float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    void paint(vec3 p, vec3 n, inout vec3 c, inout float e, inout float g) {
      e = 0.0;
      if (n.y < -0.25) { c = vec3(0.86, 0.78, 0.52); g = 0.3; return; }
      vec2 q = vec2(p.x, p.z) * 2.6;
      vec2 r = vec2(1.0, 1.7320508), hh = r * 0.5;
      vec2 a = mod(q, r) - hh, b = mod(q - hh, r) - hh;
      vec2 gv = dot(a, a) < dot(b, b) ? a : b;
      vec2 id = q - gv, ag = abs(gv);
      float d = max(dot(ag, normalize(vec2(1.0, 1.7320508))), ag.x);
      float edge = smoothstep(0.42, 0.5, d);
      float k = h21(id);
      vec3 base = mix(vec3(0.2, 0.3, 0.13), vec3(0.5, 0.34, 0.12), k);
      base = mix(base, vec3(0.62, 0.5, 0.2), smoothstep(0.25, 0.0, length(gv)) * 0.5);
      c = mix(base, vec3(0.05, 0.07, 0.04), edge);
      g = 0.75;
      if (n.y < 0.25) { c = vec3(0.16, 0.2, 0.1); g = 0.5; }
    }`;
  const HEAD = `
    float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    void paint(vec3 p, vec3 n, inout vec3 c, inout float e, inout float g) {
      float x = p.x, y = p.y;
      float s = h21(floor(vec2(x, p.z + y) * 26.0));
      c = mix(vec3(0.34, 0.4, 0.2), vec3(0.7, 0.62, 0.3), smoothstep(0.1, 0.9, s) * 0.5);
      if (n.y < -0.3) c = vec3(0.8, 0.74, 0.5);
      g = 0.35; e = 0.0;
      float de = length(vec2(x - 0.08, y - 0.035));
      if (abs(n.z) > 0.4 && de < 0.04) { c = vec3(0.85, 0.7, 0.2); if (de < 0.026) c = vec3(0.01); g = 1.0; }
    }`;
  const turtle = new THREE.Group();
  const carapace = build(56, 40, loft({
    len: 1.3, n: 2.6, capT: 0.03, capN: 0.03,
    top: [[0, 0.02], [0.04, 0.08], [0.15, 0.17], [0.35, 0.27], [0.55, 0.29], [0.75, 0.24], [0.9, 0.14], [0.97, 0.07], [1, 0.03]],
    bot: [[0, 0.01], [0.5, 0.06], [1, 0.02]],
    w: [[0, 0.05], [0.05, 0.2], [0.2, 0.42], [0.4, 0.52], [0.55, 0.52], [0.72, 0.46], [0.88, 0.34], [0.97, 0.2], [1, 0.1]],
  }), { base: [1, 1, 1, 0, 0.7], paint: SHELL, pt: 0.05, wu: 2, wv: 3, wire: "#a8e0c0" });
  const head = build(20, 18, loft({
    len: 0.4, n: 2, capT: 0.06, capN: 0.1,
    top: [[0, 0.09], [0.3, 0.1], [0.7, 0.1], [0.9, 0.07], [1, 0.03]], bot: [[0, 0.08], [0.5, 0.07], [1, 0.03]],
    w: [[0, 0.09], [0.4, 0.1], [0.8, 0.08], [1, 0.03]],
  }), { base: [1, 1, 1, 0, 0.5], paint: HEAD, pt: 0.04, wu: 2, wv: 3, wire: "#a8e0c0" });
  head.position.set(0.8, 0.02, 0);
  const flipper = (len, w, sweep, side, pivot) => {
    const m = build(18, 14, loft({ len: len, n: 2, capT: 0, capN: 0.06, top: [[0, 0.03], [0.5, 0.022], [1, 0.008]], bot: [[0, 0.03], [0.5, 0.022], [1, 0.008]], w: w }),
      { base: [1, 1, 1, 0, 0.4], paint: SKIN, pt: 0.04, wu: 2, wv: 2, wire: "#a8e0c0" });
    m.position.x = len / 2;
    const holder = new THREE.Group();
    holder.add(m);
    holder.rotation.y = -side * (Math.PI / 2 + sweep);
    const piv = new THREE.Group();
    piv.add(holder);
    piv.position.set(pivot[0], pivot[1], pivot[2] * side);
    piv.mesh = m;
    return piv;
  };
  const FW = [[0, 0.09], [0.25, 0.15], [0.6, 0.12], [0.9, 0.05], [1, 0.012]], RW = [[0, 0.06], [0.4, 0.08], [1, 0.012]];
  const fl = [flipper(0.85, FW, 0.5, 1, [0.3, -0.02, 0.36]), flipper(0.85, FW, 0.5, -1, [0.3, -0.02, 0.36]),
    flipper(0.38, RW, 1.0, 1, [-0.45, -0.02, 0.26]), flipper(0.38, RW, 1.0, -1, [-0.45, -0.02, 0.26])];
  turtle.add(carapace, head, ...fl);
  const tParts = [[carapace, 0, 0.55], [head, 0.25, 0.5], ...fl.map((f, i) => [f.mesh, 0.35 + i * 0.05, 0.55])];
  turtle.setP = (p) => { tParts.forEach(([o, a, d]) => o.setP(clamp((p - a) / d, 0, 1))); turtle.visible = p > 0; };
  turtle.setP(0);
  turtle.rotation.order = "YZX";
  turtle.scale.setScalar(3.1);
  scene.add(turtle);

  // ---------------------------------------------------------------- bubbles, plankton and light from above
  const NB = LITE ? 40 : 90;
  const bub = [];
  for (let i = 0; i < NB; i++) bub.push([(rnd() - 0.5) * 40 * FX, SAND_Y + rnd() * 13, -rnd() * 30 + 4]);
  const bubV = bub.map(() => 0.5 + rnd() * 0.9);
  const bubbles = glow(bub, "#bfe9ff", 0.2, { twinkle: 0.2, i: 0 });
  scene.add(bubbles);
  const snowPts = [];
  for (let i = 0; i < (LITE ? 160 : 320); i++) snowPts.push([(rnd() - 0.5) * 44 * FX, SAND_Y + rnd() * 16, 6 - rnd() * 42]);
  const snow = glow(snowPts, "#cfe8ff", 0.07, { twinkle: 1, i: 0 });
  scene.add(snow);

  // the water itself: deep blue near the surface fading into the dark
  scene.background = canvasTex(4, 512, (g, w, h) => {
    const v = g.createLinearGradient(0, 0, 0, h);
    v.addColorStop(0, "#0b4766"); v.addColorStop(0.28, "#06283f"); v.addColorStop(0.5, "#010910"); v.addColorStop(1, "#010910");
    g.fillStyle = v; g.fillRect(0, 0, w, h);
  });
  // living lights near the bottom
  const lumPts = [];
  for (let i = 0; i < (LITE ? 50 : 110); i++) lumPts.push([(rnd() - 0.5) * 30 * FX, SAND_Y + 0.4 + rnd() * 4.5, 8 - rnd() * 28]);
  const lum = glow(lumPts, "#35e6d0", 0.17, { twinkle: 1, i: 0 });
  scene.add(lum);

  // sea anemones: a crown of soft tentacles with glowing tips
  function anemone(x, z, S, c1, c2) {
    const g = new THREE.Group();
    g.position.set(x * FX, sandY(x * FX, z) - 0.05, z);
    const parts = [], n = LITE ? 11 : 18;
    for (let k = 0; k < n; k++) {
      const a = k * 2.39996, r = Math.sqrt((k + 0.5) / n), h = S * (1.25 - 0.45 * r) * (0.85 + rnd() * 0.3);
      const bx = Math.cos(a) * r * S * 0.4, bz = Math.sin(a) * r * S * 0.4, ox = Math.cos(a) * r * S * 0.75, oz = Math.sin(a) * r * S * 0.75;
      const t = tube([[bx, 0, bz], [bx + ox * 0.35, h * 0.55, bz + oz * 0.35], [bx + ox, h, bz + oz]], (u) => 0.085 * S * (1 - 0.45 * u), 12, 7, {
        color: (u) => { const c = rgb(c1, c2, u); return [c[0], c[1], c[2], u > 0.82 ? 0.75 : 0.05, 0.5]; }, wu: 3, wv: 2, pt: 0.03,
        sway: { amp: 0.3 * S, speed: 1.1 + rnd() * 0.4, freq: 1.8, phase: a, axis: [0, 1 / h, 0], off: 0, dir: [1, 0, 0.5] },
      });
      parts.push([t, (k / n) * 0.45, 0.55]);
      g.add(t);
    }
    scene.add(g);
    return assemble(g, parts);
  }
  at(anemone(-5.4, -0.4, 1.7, C("#8c1f6e"), C("#ff8fd8")), 3.2, 4);
  at(anemone(7.4, -2.6, 1.5, C("#0f6f5e"), C("#b6ffd0")), 3.8, 4);
  if (!LITE) at(anemone(-1.2, -9, 1.3, C("#a8401a"), C("#ffd08a")), 4.2, 4);

  const shaftTex = canvasTex(64, 256, (g, w, h) => {
    const v = g.createLinearGradient(0, 0, 0, h);
    v.addColorStop(0, "rgba(120,220,255,.9)"); v.addColorStop(1, "rgba(120,220,255,0)");
    g.fillStyle = v; g.fillRect(0, 0, w, h);
    const hz = g.createLinearGradient(0, 0, w, 0);
    hz.addColorStop(0, "rgba(0,0,0,0)"); hz.addColorStop(0.5, "rgba(0,0,0,1)"); hz.addColorStop(1, "rgba(0,0,0,0)");
    g.globalCompositeOperation = "destination-in";
    g.fillStyle = hz; g.fillRect(0, 0, w, h);
  });
  const shafts = [[-9, 6, -20, 0.28, 7], [2, 7, -26, -0.2, 9], [10, 6, -22, 0.18, 6]].map((s) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(s[4], 28), new THREE.MeshBasicMaterial({
      map: shaftTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0,
    }));
    m.position.set(s[0] * FX, s[1], s[2]);
    m.rotation.z = s[3];
    scene.add(m);
    return m;
  });

  // ---------------------------------------------------------------- crabs
  function blob(rx, ry, rz, col, nu, nv, gloss) {
    return build(nu, nv, (u, v) => {
      const ph = u * Math.PI, th = v * TAU;
      return [rx * Math.sin(ph) * Math.cos(th), ry * Math.cos(ph), rz * Math.sin(ph) * Math.sin(th)];
    }, { color: () => [col[0], col[1], col[2], 0, gloss === undefined ? 0.5 : gloss], wu: 2, wv: 3, pt: 0.03 });
  }
  function makeCrab() {
    const g = new THREE.Group();
    const RED = C("#d0431f"), RED2 = C("#f08a3a"), BELLY = C("#f3d9b0");
    const shell = build(22, 40, (u, v) => {
      const ph = u * Math.PI, th = v * TAU;
      return [0.5 * Math.sin(ph) * Math.cos(th), 0.17 * Math.cos(ph) + 0.03 * Math.sin(ph) * Math.cos(2 * th), 0.36 * Math.sin(ph) * Math.sin(th)];
    }, {
      color: (u, v) => {
        const spot = Math.sin(v * TAU * 7) * Math.sin(u * 14) > 0.55;
        const c = u > 0.62 ? BELLY : rgb(RED, RED2, spot ? 0.9 : 0.25 + 0.3 * u);
        return [c[0], c[1], c[2], 0, 0.55];
      }, wu: 2, wv: 3, pt: 0.03,
    });
    g.add(shell);
    const parts = [[shell, 0, 0.5]];
    const eyes = [1, -1].map((s) => {
      const e = blob(0.05, 0.05, 0.05, [0.02, 0.02, 0.02], 8, 12, 1);
      e.position.set(0.15 * s, 0.2, 0.28);
      g.add(e);
      parts.push([e, 0.45, 0.4]);
      return e;
    });
    const legs = [];
    for (const s of [1, -1]) {
      for (let i = 0; i < 3; i++) {
        const z = -0.14 + i * 0.14, pv = new THREE.Group();
        pv.position.set(0.4 * s, 0.02, z);
        const t = tube([[0, 0, 0], [0.4 * s, 0.26, 0.04 * (i - 1)], [0.66 * s, 0.05, 0.08 * (i - 1)], [0.76 * s, -0.2, 0.1 * (i - 1)]],
          (u) => 0.04 * (1 - 0.55 * u), 14, 6, {
            color: (u) => { const c = rgb(RED, RED2, u * 0.5); return [c[0], c[1], c[2], 0, 0.5]; }, wu: 3, wv: 1, pt: 0.025,
          });
        pv.add(t);
        g.add(pv);
        parts.push([t, 0.2 + i * 0.06, 0.45]);
        legs.push({ pv: pv, s: s, i: i });
      }
    }
    const claws = [];
    for (const s of [1, -1]) {
      const arm = tube([[0.34 * s, 0.05, 0.22], [0.62 * s, 0.12, 0.5], [0.56 * s, 0.14, 0.78]], (u) => 0.055 * (1 - 0.2 * u), 14, 8, {
        color: (u) => { const c = rgb(RED, RED2, u * 0.6); return [c[0], c[1], c[2], 0, 0.5]; }, wu: 3, wv: 2, pt: 0.03,
      });
      const pv = new THREE.Group();
      pv.position.set(0.56 * s, 0.15, 0.78);
      const hand = blob(0.12, 0.085, 0.2, RED2, 12, 20), finger = blob(0.055, 0.045, 0.15, RED, 8, 14);
      hand.position.set(0, 0, 0.12);
      finger.position.set(0.045 * -s, 0.05, 0.3);
      pv.add(hand, finger);
      g.add(arm, pv);
      parts.push([arm, 0.3, 0.4], [hand, 0.45, 0.4], [finger, 0.55, 0.4]);
      claws.push({ pv: pv, finger: finger, s: s });
    }
    g.setP = (p) => { parts.forEach(([o, a, d]) => o.setP(clamp((p - a) / d, 0, 1))); g.visible = p > 0; };
    g.setP(0);
    g.legs = legs; g.claws = claws;
    return g;
  }
  const crabs = [
    { g: makeCrab(), cx: -3.5, z: 1.2, A: 2.2, w: 0.3, ph: 0.4, s: 1.5, start: 3.8 },
    { g: makeCrab(), cx: 6.2, z: -1.2, A: 2.6, w: 0.24, ph: 2.6, s: 1.2, start: 4.2 },
  ];
  crabs.forEach((c) => { c.g.scale.setScalar(c.s); scene.add(at(c.g, c.start, 4)); });
  // ---------------------------------------------------------------- layout of the sea floor
  // everything is scattered over the whole floor, from the foreground to the far dark
  let nAdd = 0;
  const put = (obj, dur) => { scene.add(at(obj, 1.2 + (nAdd++ % 24) * 0.2, dur)); };
  [[-1.5, -14, 1.7, 0.7, 0.3], [3.4, -9, 0.8, 0.8, 1.2], [-11, -5, 1.0, 0.7, 2.1], [8, -19, 1.9, 0.6, 0.8], [-6, 0.5, 0.45, 0.8, 1.7]]
    .forEach((r) => put(rock(r[0], r[1], r[2], r[3], r[4]), 3));
  [[-14, -8, 9, 0], [-10.5, -17, 10, 1], [-5, -6.5, 6, 2], [-1, -21, 11, 3], [4.5, -13, 7.5, 0], [9.5, -8, 8, 1], [13, -17, 9.5, 2], [1.5, -5, 5, 3]]
    .forEach((k, i) => {
      if (LITE && i % 2) return;
      const pal = [[C("#0b4a38"), C("#2fbf6f")], [C("#18503a"), C("#6fcf5a")], [C("#0a4440"), C("#2fb6a0")], [C("#1c4f33"), C("#7ed46a")]][k[3]];
      put(kelp(k[0], k[1], k[2], LITE ? 3 : 4, pal), 5);
    });
  put(staghorn(-9, -6, 9, [C("#7a3b8c"), C("#ff7ad0")], 2, LITE ? 2 : 3), 5);
  put(staghorn(10.5, -8, 8.4, [C("#b8521a"), C("#ffd25a")], 2, LITE ? 2 : 3), 5);
  if (!LITE) {
    put(staghorn(-2, -16, 10, [C("#1f6f7a"), C("#9ae8e0")], 2, 3), 5);
    put(staghorn(4.5, -3.5, 5.5, [C("#a8203a"), C("#ff8a9a")], 2, 2), 5);
  }
  [[-4.6, -2, 1.1, "#58d6b0", "#1f7a6a"], [6.2, -4, 1.3, "#ff9ab0", "#b8405f"], [-12, -10, 1.6, "#ffb347", "#a8541a"],
    [1, -11, 1.4, "#9ad86a", "#3a7a2a"], [-1.5, 1.5, 0.6, "#ff9ab0", "#b8405f"], [12, -2, 0.9, "#58d6b0", "#1f7a6a"]]
    .forEach((b, i) => { if (!(LITE && i > 3)) put(brain(b[0], b[1], b[2], C(b[3]), C(b[4])), 3.5); });
  put(pipes(-2.4, -5, LITE ? 5 : 8, 2.0, [0.9, 0.3, 0.12]), 4);
  put(pipes(1.2, -7.5, LITE ? 4 : 6, 1.5, [0.95, 0.55, 0.2]), 4);
  put(pipes(-8, -1, LITE ? 4 : 6, 1.3, [0.85, 0.2, 0.3]), 4);
  if (!LITE) put(pipes(8.8, -13, 7, 1.8, [0.95, 0.6, 0.15]), 4);
  // the golden spiral shell: the way into the hidden followers page
  const goldShell = spiral(0.1, 3.6, 1.15, [C("#c77c00"), C("#ffc21f")], 0.5, 1.2, true);
  scene.add(at(goldShell, 5.5, 3.5));
  const goldGlint = glow([[goldShell.position.x, goldShell.position.y + 0.35, goldShell.position.z + 0.2]], "#ffab1f", 1.9, { i: 0 });
  scene.add(goldGlint);
  const shellLink = document.querySelector(".sea-shell");
  const shellAt = new THREE.Vector3();
  function placeShellLink(t) {   // an invisible real link that follows the shell on screen (works with mouse, touch and keyboard)
    if (!shellLink) return;
    shellAt.copy(goldShell.position);
    shellAt.y += 0.15;
    shellAt.project(camera);
    shellLink.style.left = ((shellAt.x + 1) / 2) * canvas.clientWidth + "px";
    shellLink.style.top = ((1 - shellAt.y) / 2) * canvas.clientHeight + "px";
    shellLink.hidden = t < 6;
  }

  put(spiral(-2.6, 2.3, 0.9,[C("#ffe6cf"), C("#e8a06a")], 0.6, 1.25), 3);
  put(spiral(7.6, 1.8, 0.65, [C("#fff0e0"), C("#d98aa0")], 2.4, 1.4), 3);
  put(spiral(-11.5, 0.5, 0.7, [C("#f6e8d0"), C("#b98a5a")], 1.2, 1.3), 3);
  put(scallop(1.6, 3, 0.8, 1.9, C("#ffb08a"), C("#ff6f5a")), 3);
  put(scallop(-7.2, 3.4, 0.7, 0.7, C("#ffe0a0"), C("#e8a060")), 3);
  if (!LITE) put(scallop(12.5, -4, 0.75, 3.8, C("#f0a0b0"), C("#c0607a")), 3);
  put(star(3.8, 2.3, 0.85, 0.4, C("#ff7a3c")), 2.5);
  put(star(-6.5, 1.5, 0.7, 2.0, C("#ff5a6a")), 2.5);
  put(star(-1, -6, 0.8, 1.1, C("#ffb03c")), 2.5);
  if (!LITE) put(star(9.5, -1, 0.75, 2.6, C("#ff5a6a")), 2.5);

  // ================================================================ layout
  let qual = 1;                            // drops by itself when the machine struggles (see frame())
  function resize() {
    const W = canvas.clientWidth || window.innerWidth, H = canvas.clientHeight || window.innerHeight;
    renderer.setPixelRatio(DPR * qual);
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    if (camera.aspect >= 1) { camera.fov = 38; camBase.set(0, 1.2, 18); look.set(0, -1.3, 0); }
    else { camera.fov = 58; camBase.set(0, 1.6, 21); look.set(0, -1.0, 0); }
    camera.updateProjectionMatrix();
    SCALE.value = (H * DPR * qual) / (2 * Math.tan((camera.fov * Math.PI) / 360));
  }
  resize();
  window.addEventListener("resize", () => { resize(); if (still) render(30, 0); });

  // ================================================================ choreography
  let px = 0, py = 0, tx = 0, ty = 0;
  window.addEventListener("pointermove", (e) => {
    tx = (e.clientX / window.innerWidth - 0.5) * 2;
    ty = (e.clientY / window.innerHeight - 0.5) * 2;
  }, { passive: true });

  const place = (g, st) => {
    g.position.set(st.x, st.y, st.z);
    const hv = Math.hypot(st.vx, st.vz) || 1e-6;
    g.rotation.y = Math.atan2(-st.vz, st.vx);
    g.rotation.z = Math.atan2(st.vy, hv) * 0.7;
  };

  const TURTLE_START = 10, TURTLE_PERIOD = 56, TURTLE_TIME = 26;

  function render(t, dt) {
    TIME.value = t;
    for (const [o, a, d] of timeline) o.setP(clamp((t - a) / d, 0, 1));
    bubbles.I.value = smooth((t - 3) / 2);
    snow.I.value = smooth(t / 2);
    shafts.forEach((m, i) => { m.material.opacity = smooth((t - 1) / 4) * (0.13 + 0.07 * Math.sin(t * 0.3 + i * 2)); });
    lum.I.value = smooth((t - 2) / 3);
    lum.position.set(0.4 * Math.sin(t * 0.13), 0.25 * Math.sin(t * 0.21), 0);

    // fish
    for (const s of swimmers) place(s.g, path(s.f, t));
    const L = path(leader, t), ang = Math.atan2(-L.vz, L.vx), ca = Math.cos(ang), sa = Math.sin(ang);
    for (const s of school) {
      const wob = Math.sin(t * 0.9 + s.ph);
      const ox = s.ox + 0.5 * wob, oz = s.oz + 0.4 * Math.sin(t * 0.7 + s.ph * 2);
      s.g.position.set(L.x + ox * ca + oz * sa, L.y + s.oy + 0.3 * Math.sin(t * 0.8 + s.ph), L.z - ox * sa + oz * ca);
      s.g.rotation.y = ang + 0.15 * Math.sin(t * 1.3 + s.ph);
      s.g.rotation.z = Math.atan2(L.vy, Math.hypot(L.vx, L.vz)) * 0.7;
    }

    // crabs scuttle sideways along the sand, claws raised
    for (const c of crabs) {
      const a = c.w * t + c.ph, x = (c.cx + c.A * Math.sin(a)) * FX, v = c.A * c.w * Math.cos(a) * FX;
      c.g.position.set(x, sandY(x, c.z) + 0.2 * c.s, c.z);
      c.g.rotation.y = 0.35 * Math.sin(t * 0.2 + c.ph) + (v > 0 ? 0.1 : -0.1);
      const mv = Math.min(Math.abs(v) * 1.6, 1);
      for (const l of c.g.legs) l.pv.rotation.z = l.s * 0.3 * mv * Math.sin(t * 7 + l.i * 2.1 + (l.s > 0 ? 0 : Math.PI));
      for (const k of c.g.claws) {
        k.pv.rotation.x = -0.15 + 0.1 * Math.sin(t * 1.3 + k.s);
        k.finger.rotation.x = 0.35 * Math.max(0, Math.sin(t * 2.2 + k.s * 1.5));
      }
    }

    // jellyfish: pulse, drift
    for (const j of jelly) {
      const s = Math.sin(t * 2.3 + j.ph);
      j.g.bell.scale.set(1 - 0.05 * s, 1 + 0.09 * s, 1 - 0.05 * s);
      j.g.position.set(j.x * FX + 1.6 * Math.sin(t * 0.13 + j.ph), j.y + (j.amp || 0.8) * Math.sin(t * 0.25 + j.ph) + 0.2 * s, j.z);
      j.g.rotation.set(0.08 * Math.sin(t * 0.3 + j.ph), t * 0.08, 0.1 * Math.sin(t * 0.27 + j.ph));
    }

    // turtle: crosses the scene, compiling as it comes, and swims away; again after a while
    const k = (t - TURTLE_START) / TURTLE_PERIOD, tt = (t - TURTLE_START) - Math.floor(k) * TURTLE_PERIOD;
    let s = still ? 0.5 : tt / TURTLE_TIME;
    if (t < TURTLE_START && !still) s = -1;
    if (s < 0 || s > 1) turtle.setP(0);
    else {
      const x = lerp(-17, 17, s) * (PORTRAIT ? 0.6 : 1), z = -10 + 14.5 * Math.sin(Math.PI * s), y = 0.8 + 0.8 * Math.sin(TAU * s * 0.9 + 0.5);
      const dx = (34 / TURTLE_TIME) * (PORTRAIT ? 0.6 : 1), dz = (14.5 * Math.PI * Math.cos(Math.PI * s)) / TURTLE_TIME;
      turtle.position.set(x, y, z);
      turtle.rotation.y = Math.atan2(-dz, dx);
      turtle.rotation.z = 0.05 * Math.sin(t * 0.9);
      turtle.rotation.x = 0.06 * Math.sin(t * 1.1);
      turtle.setP(still ? 1 : smooth(s / 0.3) * (1 - smooth((s - 0.84) / 0.16)));
      const a = 0.55 * Math.sin(t * 2.4);
      fl[0].rotation.x = a; fl[1].rotation.x = -a;
      fl[2].rotation.x = 0.25 * Math.sin(t * 2.4 + 1); fl[3].rotation.x = -0.25 * Math.sin(t * 2.4 + 1);
      head.position.y = 0.02 + 0.03 * Math.sin(t * 1.2);
      head.rotation.z = 0.12 * Math.sin(t * 1.2 + 1);
    }

    // bubbles rise
    if (dt > 0) {
      const a = bubbles.geometry.attributes.position.array;
      for (let i = 0; i < NB; i++) {
        a[i * 3 + 1] += bubV[i] * dt;
        a[i * 3] += 0.25 * Math.sin(t * 1.7 + i) * dt;
        if (a[i * 3 + 1] > 9) a[i * 3 + 1] = SAND_Y + 0.5;
      }
      bubbles.geometry.attributes.position.needsUpdate = true;
    }
    snow.rotation.y = t * 0.01;
    snow.position.y = 0.3 * Math.sin(t * 0.1);

    // camera: slow drift + pointer parallax
    px += (tx - px) * Math.min(dt * 2, 1);
    py += (ty - py) * Math.min(dt * 2, 1);
    camera.position.set(camBase.x + px * 1.0 + Math.sin(t * 0.12) * 0.5, camBase.y - py * 0.5 + Math.sin(t * 0.17) * 0.2, camBase.z);
    camera.lookAt(look);
    const over = shellLink && shellLink.matches(":hover, :focus-visible") ? 1 : 0;
    goldGlint.I.value = smooth((t - 7) / 2) * (0.22 + 0.12 * Math.sin(t * 1.8) + 0.4 * over);
    renderer.render(scene, camera);
    placeShellLink(t);
  }

  let start = performance.now(), last = start, slowAcc = 0, slowN = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    if (document.hidden) { last = now; return; }
    const raw = (now - last) / 1000;
    const dt = Math.min(raw, 0.1);
    last = now;
    // slow machine: lower the resolution step by step (never below 45%) until it runs smoothly
    slowAcc += Math.min(raw, 0.5); slowN++;
    if (slowN === 12) {
      if (slowAcc / slowN > 0.045 && qual > 0.45) { qual = Math.max(0.45, qual * 0.8); resize(); }
      slowAcc = 0; slowN = 0;
    }
    render((now - start) / 1000, dt);
  }
  if (still) render(30, 0);
  else requestAnimationFrame(frame);
})();
