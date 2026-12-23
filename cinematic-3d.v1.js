
/* Inner Turn cinematic 3D, v1 (23 Dec 2026). Raw WebGL, no library.
   Loaded lazily by cinematic-3d-boot.v1.js after load + idle, only when motion is allowed.
   - One offscreen WebGL context draws the page's own photos with depth: a pseudo-depth
     parallax (near pixels move more than far ones), a slow light sweep and a gentle drift,
     tied to scroll. Each photo is copied to a 2D canvas laid exactly over the original
     image, so the page stacking (hero veil, copy, captions) is untouched.
   - A fixed background canvas behind the page adds a restrained ambient light that drifts
     with scroll; it shows only where the page background is transparent.
   - Decorative only (aria-hidden, pointer-events none). The quote form is never touched.
   - Fallbacks: no WebGL, context loss, reduced motion or JS off leave the original images. */
(() => {
  'use strict';
  const root = document.documentElement;
  const mqReduce = matchMedia('(prefers-reduced-motion: reduce)');
  if (mqReduce.matches || !root.classList.contains('js-motion')) return;
  const path = (location.pathname.replace(/\.html$/, '') || '/').replace(/\/+$/, '') || '/';
  if (path === '/app' || path === '/dash' || path === '/login') return;

  const mobile = matchMedia('(max-width: 759px), (pointer: coarse)').matches;
  const lowPower = !!((navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4 && mobile) || (navigator.deviceMemory && navigator.deviceMemory <= 2));
  const DPR = Math.min(window.devicePixelRatio || 1, mobile ? 1.25 : 1.5);

  const VERT = 'attribute vec2 aPos; varying vec2 vUv; void main(){ vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }';
  const FRAG = [
    'precision mediump float;',
    'varying vec2 vUv;',
    'uniform sampler2D uTex;',
    'uniform vec2 uCover;',
    'uniform vec2 uShift;',
    'uniform float uDepth;',
    'uniform float uLight;',
    'uniform float uLightAmt;',
    'uniform float uZoom;',
    'uniform vec3 uFilter;',
    'uniform float uDark;',
    'uniform float uRadius;',
    'uniform vec2 uSize;',
    'void main(){',
    '  vec2 s = vec2(vUv.x, 1.0 - vUv.y);', // image rows are top-down
    '  vec2 uv = (s - 0.5) / uZoom + 0.5;',
    '  uv = (uv - 0.5) * uCover + 0.5;',
    '  float l = dot(texture2D(uTex, uv).rgb, vec3(0.299, 0.587, 0.114));',
    '  float depth = mix(l, s.y, 0.45);',
    '  uv += uShift * uDepth * (depth - 0.45);',
    '  uv = clamp(uv, 0.001, 0.999);',
    '  vec3 c = texture2D(uTex, uv).rgb;',
    '  float band = (s.x * 0.75 + s.y * 0.45) - uLight;',
    '  float glow = exp(-band * band * 26.0) * uLightAmt;',
    '  c += glow * vec3(1.0, 0.93, 0.8);',
    '  vec2 q = s - 0.5;',
    '  c *= 1.0 - dot(q, q) * (0.22 + 0.12 * uDark);',
    '  c *= uFilter.x;',
    '  float g = dot(c, vec3(0.299, 0.587, 0.114));',
    '  c = mix(vec3(g), c, uFilter.y);',
    '  c = (c - 0.5) * uFilter.z + 0.5;',
    '  vec2 p = abs(s - 0.5) * uSize - (uSize * 0.5 - vec2(uRadius));',
    '  float d = length(max(p, 0.0)) - uRadius;',
    '  float a = uRadius > 0.0 ? 1.0 - smoothstep(-1.0, 1.0, d) : 1.0;',
    '  gl_FragColor = vec4(clamp(c, 0.0, 1.0), a);',
    '}'
  ].join('\n');

  function program(gl, vs, fs) {
    const mk = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const p = gl.createProgram();
    gl.attachShader(p, mk(gl.VERTEX_SHADER, vs)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('link');
    return p;
  }
  function quad(gl, p) {
    const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(p, 'aPos'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  }

  const glCanvas = document.createElement('canvas');
  let gl;
  try { gl = glCanvas.getContext('webgl', { alpha: true, antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: true, powerPreference: lowPower ? 'low-power' : 'default' }); } catch (e) { gl = null; }
  if (!gl) return;
  let prog, U = {};
  const NAMES = ['uTex', 'uCover', 'uShift', 'uDepth', 'uLight', 'uLightAmt', 'uZoom', 'uFilter', 'uDark', 'uRadius', 'uSize'];
  function setup() {
    prog = program(gl, VERT, FRAG); gl.useProgram(prog); quad(gl, prog);
    NAMES.forEach((n) => { U[n] = gl.getUniformLocation(prog, n); });
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);
  }
  try { setup(); } catch (e) { return; }

  /* ---------- ambient background ---------- */
  const bgFrag = [
    'precision mediump float;',
    'varying vec2 vUv;',
    'uniform float uScroll; uniform float uTime; uniform vec3 uBase; uniform vec3 uGlow; uniform float uAmt;',
    'float hash(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }',
    'void main(){',
    '  vec2 uv = vUv; float s = uScroll;',
    '  vec2 a = vec2(0.22 + 0.08 * sin(s * 3.1 + uTime * 0.05), 0.78 - s * 0.55);',
    '  vec2 b = vec2(0.82 - 0.06 * cos(s * 2.3 + uTime * 0.04), 0.25 + (1.0 - s) * 0.5);',
    '  float la = exp(-dot(uv - a, uv - a) * 5.0);',
    '  float lb = exp(-dot(uv - b, uv - b) * 7.0);',
    '  float edge = mix(0.84, 1.0, 1.0 - smoothstep(0.25, 0.9, distance(uv, vec2(0.5))));',
    '  vec3 c = uBase * edge + uGlow * (la * 0.9 + lb * 0.6) * uAmt;',
    '  c += (hash(uv * 900.0 + uTime * 0.01) - 0.5) * 0.018;',
    '  gl_FragColor = vec4(c, 1.0);',
    '}'
  ].join('\n');
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  let bg = null;
  function setupBg() {
    const c = document.createElement('canvas');
    c.className = 'c3d c3d-bg'; c.setAttribute('aria-hidden', 'true');
    let g; try { g = c.getContext('webgl', { alpha: false, antialias: false, powerPreference: 'low-power' }); } catch (e) { g = null; }
    if (!g) return null;
    let p, u = {};
    const init = () => { p = program(g, VERT, bgFrag); g.useProgram(p); quad(g, p); ['uScroll', 'uTime', 'uBase', 'uGlow', 'uAmt'].forEach((n) => { u[n] = g.getUniformLocation(p, n); }); };
    try { init(); } catch (e) { return null; }
    document.body.prepend(c);
    root.classList.add("c3d-bg-on");
    const size = () => { c.width = Math.round(innerWidth * 0.6); c.height = Math.round(innerHeight * 0.6); g.viewport(0, 0, c.width, c.height); };
    size();
    c.addEventListener('webglcontextlost', (e) => { e.preventDefault(); c.style.display = 'none'; root.classList.remove('c3d-bg-on'); });
    c.addEventListener('webglcontextrestored', () => { try { init(); size(); c.style.display = ''; } catch (e) {} });
    return { c, g, u, size, scroll: 0 };
  }

  /* ---------- targets: the site's own photos ---------- */
  const SEL = ['.hero-figure img', '.tg-item img', '.suburb-photo img', '.em-hero > img', '.pack-grid img', '.map-figure img', '.rs-card img'].join(',');
  const targets = [];
  function hostFor(img) { return img.parentElement && img.parentElement.tagName === 'PICTURE' ? img.parentElement : img.parentElement; }
  function parseFilter(img) {
    const f = getComputedStyle(img).filter; const out = [1, 1, 1];
    if (f && f !== 'none') {
      const b = f.match(/brightness\(([\d.]+)\)/); if (b) out[0] = +b[1];
      const s = f.match(/saturate\(([\d.]+)\)/); if (s) out[1] = +s[1];
      const c = f.match(/contrast\(([\d.]+)\)/); if (c) out[2] = +c[1];
    }
    return out;
  }
  function radiusOf(el) {
    let n = el;
    for (let i = 0; n && i < 3; i++, n = n.parentElement) { const r = parseFloat(getComputedStyle(n).borderTopLeftRadius); if (r > 0) return r; }
    return 0;
  }
  function addTarget(img) {
    if (img.closest('form, .uf, #lq')) return;
    const host = hostFor(img); if (!host) return;
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
    const hero = host.classList.contains('em-hero');
    const c = document.createElement('canvas');
    c.setAttribute('aria-hidden', 'true');
    c.className = hero ? 'c3d-hero' : 'c3d-layer';
    if (!hero) c.style.position = 'absolute';
    const ctx = c.getContext('2d', { alpha: true }); if (!ctx) return;
    img.after(c);
    targets.push({ img, host, c, ctx, tex: null, loading: false, ready: false, live: false, hero, radius: radiusOf(host) });
  }
  function loadTex(t) {
    if (t.loading) return;
    t.loading = true;
    const im = new Image();
    im.decoding = 'async';
    im.onload = () => {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, im); t.tex = tex; t.ready = true; } catch (e) { t.failed = true; }
      schedule();
    };
    im.onerror = () => { t.failed = true; };
    im.src = t.img.currentSrc || t.img.src;
  }
  function sizeLayer(t, w, h) {
    const W = Math.max(1, Math.round(w * DPR)), H = Math.max(1, Math.round(h * DPR));
    if (t.c.width !== W || t.c.height !== H) { t.c.width = W; t.c.height = H; }
    if (!t.hero) {
      const hr = t.host.getBoundingClientRect(), ir = t.img.getBoundingClientRect();
      t.c.style.left = (ir.left - hr.left + t.host.scrollLeft - t.host.clientLeft) + 'px'; t.c.style.top = (ir.top - hr.top + t.host.scrollTop - t.host.clientTop) + 'px';
      t.c.style.width = ir.width + 'px'; t.c.style.height = ir.height + 'px';
    }
  }

  let raf = 0, lost = false;
  const ptr = { x: 0, y: 0, tx: 0, ty: 0 };
  if (!mobile) addEventListener('pointermove', (e) => { ptr.tx = (e.clientX / innerWidth - 0.5) * 2; ptr.ty = (e.clientY / innerHeight - 0.5) * 2; schedule(); }, { passive: true });
  const start = performance.now();
  const isDark = () => root.getAttribute('data-theme') === 'dark';
  function scrollP() { const max = document.documentElement.scrollHeight - innerHeight; return max > 0 ? Math.min(1, Math.max(0, scrollY / max)) : 0; }

  function renderTarget(t, time) {
    const r = t.img.getBoundingClientRect();
    const vh = innerHeight;
    if (r.bottom < -80 || r.top > vh + 80 || r.width < 2 || r.height < 2) return false;
    if (!t.img.complete || !t.img.naturalWidth) return false;
    if (!t.ready) { loadTex(t); return false; }
    sizeLayer(t, r.width, r.height);
    const W = t.c.width, H = t.c.height;
    if (glCanvas.width < W || glCanvas.height < H) { glCanvas.width = Math.max(glCanvas.width, W); glCanvas.height = Math.max(glCanvas.height, H); }
    gl.viewport(0, 0, W, H);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const ia = t.img.naturalWidth / t.img.naturalHeight, ba = r.width / r.height;
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t.tex); gl.uniform1i(U.uTex, 0);
    if (ba > ia) gl.uniform2f(U.uCover, 1, ia / ba); else gl.uniform2f(U.uCover, ba / ia, 1);
    const prog = Math.max(-1, Math.min(1, ((r.top + r.height / 2) - vh / 2) / (vh / 2 + r.height / 2)));
    ptr.x += (ptr.tx - ptr.x) * 0.06; ptr.y += (ptr.ty - ptr.y) * 0.06;
    const drift = Math.sin(time * 0.00018) * (mobile ? 0.004 : 0.008);
    const show = t.img.closest('.rs-card') ? 0.012 : 0.004;
    gl.uniform2f(U.uShift, drift + ptr.x * show, prog * (mobile ? 0.5 : 1) + Math.cos(time * 0.00014) * 0.004 + ptr.y * show * 0.6);
    gl.uniform1f(U.uDepth, (mobile || lowPower) ? 0.022 : 0.04);
    gl.uniform1f(U.uLight, 0.1 + (1 - (prog + 1) / 2) * 1.1 + Math.sin(time * 0.0001) * 0.05);
    gl.uniform1f(U.uLightAmt, isDark() ? 0.06 : 0.075);
    gl.uniform1f(U.uZoom, 1.07 + (t.hero ? 0.02 : 0) - prog * 0.012);
    const f = parseFilter(t.img);
    gl.uniform3f(U.uFilter, f[0], f[1], f[2]);
    gl.uniform1f(U.uDark, isDark() ? 1 : 0);
    gl.uniform1f(U.uRadius, t.hero ? 0 : t.radius * DPR);
    gl.uniform2f(U.uSize, W, H);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    t.ctx.clearRect(0, 0, W, H);
    t.ctx.drawImage(glCanvas, 0, glCanvas.height - H, W, H, 0, 0, W, H);
    if (!t.live) {
      t.live = true; t.img.classList.add('c3d-host-img');
      if (t.c.animate) t.c.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 700, easing: 'ease-out' });
    }
    return true;
  }

  function frame(now) {
    raf = 0;
    if (lost || document.hidden) return;
    if (mqReduce.matches) { teardown(); return; }
    const time = now - start;
    let any = false;
    for (const t of targets) { if (!t.failed && renderTarget(t, time)) any = true; }
    if (bg && bg.c.style.display !== 'none') {
      const dark = isDark();
      bg.scroll += (scrollP() - bg.scroll) * 0.08;
      bg.g.uniform1f(bg.u.uScroll, bg.scroll);
      bg.g.uniform1f(bg.u.uTime, time * 0.001);
      bg.g.uniform3fv(bg.u.uBase, hex(dark ? '#0e0d0b' : '#f6f4ef'));
      bg.g.uniform3fv(bg.u.uGlow, hex(dark ? '#8a6a33' : '#d9b878'));
      bg.g.uniform1f(bg.u.uAmt, mobile ? 0.1 : 0.16);
      bg.g.drawArrays(bg.g.TRIANGLE_STRIP, 0, 4);
    }
    if (Math.abs(ptr.tx - ptr.x) > 0.002 || Math.abs(ptr.ty - ptr.y) > 0.002) any = true;
    if (any || bg) raf = requestAnimationFrame(frame);
  }
  function schedule() { if (!raf && !lost && !document.hidden) raf = requestAnimationFrame(frame); }

  function restoreImages() { targets.forEach((t) => { t.live = false; t.img.classList.remove('c3d-host-img'); }); }
  function teardown() {
    restoreImages();
    targets.forEach((t) => t.c.remove());
    if (bg) bg.c.remove();
    root.classList.remove('c3d-bg-on');
    root.classList.remove('c3d-on');
  }

  glCanvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost = true; restoreImages(); targets.forEach((t) => t.ctx.clearRect(0, 0, t.c.width, t.c.height)); });
  glCanvas.addEventListener('webglcontextrestored', () => { try { setup(); } catch (e) { return; } lost = false; targets.forEach((t) => { t.ready = false; t.loading = false; t.tex = null; }); schedule(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) schedule(); });
  addEventListener('scroll', schedule, { passive: true, capture: true });
  addEventListener('resize', () => { if (bg) bg.size(); schedule(); }, { passive: true });
  mqReduce.addEventListener?.('change', (e) => { if (e.matches) teardown(); });
  new MutationObserver(() => schedule()).observe(root, { attributes: true, attributeFilter: ['data-theme'] });

  function init() {
    const link = document.createElement('link');
    link.rel = 'stylesheet'; link.href = '/cinematic-3d.v1.css';
    link.onload = () => {
      document.querySelectorAll(SEL).forEach(addTarget);
      if (lowPower) targets.filter((t) => t.img.closest('.pack-grid')).forEach((t) => { t.c.remove(); t.failed = true; });
      if (!mobile) bg = setupBg();
      root.classList.add('c3d-on');
      root.setAttribute('data-c3d', targets.length ? 'photos' : 'ambient');
      schedule();
    };
    document.head.appendChild(link);
  }
  init();
  window.__c3d = { targets, get bg() { return bg; }, glCanvas };
})();
