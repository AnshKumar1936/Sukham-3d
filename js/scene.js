/* ==========================================================
   WebGL parts of the site
     TimeOfDay : blends day, sunset, dusk and night on the tower
     Room      : curved 3D view you can look around in
   Both return null when the browser cannot run them, and
   main.js then uses a simpler version.
   ========================================================== */

function glStart(canvas, fragment) {
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, premultipliedAlpha: true });
  if (!gl) return null;
  const make = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, "#version 300 es\nprecision highp float;\n" + src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const p = gl.createProgram();
  gl.attachShader(p, make(gl.VERTEX_SHADER,
    "out vec2 uv;void main(){vec2 q=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);uv=vec2(q.x*.5+.5,.5-q.y*.5);gl_Position=vec4(q,0,1);}"));
  gl.attachShader(p, make(gl.FRAGMENT_SHADER, fragment));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  gl.useProgram(p);
  gl.bindVertexArray(gl.createVertexArray());
  const at = {};
  return { gl, u: n => (at[n] ??= gl.getUniformLocation(p, n)) };
}

/* Read through fetch, so the pixels may be used by WebGL */
async function glTexture(gl, url, maxWidth) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(url + " " + res.status);
  let bmp = await createImageBitmap(await res.blob());
  const k = Math.min(maxWidth / bmp.width, gl.getParameter(gl.MAX_TEXTURE_SIZE) / Math.max(bmp.width, bmp.height));
  if (k < 1) bmp = await createImageBitmap(bmp, { resizeWidth: Math.round(bmp.width * k), resizeHeight: Math.round(bmp.height * k), resizeQuality: "high" });
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, bmp);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const ext = gl.getExtension("EXT_texture_filter_anisotropic");
  if (ext) gl.texParameteri(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, 4);
  bmp.close();
  return t;
}

/* ---------- Time of day ----------
   Light is mixed the way real light adds up (linear colour), the sky changes
   from the top down, and the windows switch on one by one as it gets dark. */
async function TimeOfDay(canvas, urls, building, width) {
  try {
    const c = glStart(canvas, `
      in vec2 uv; out vec4 o;
      uniform sampler2D day, sunset, dusk, night; uniform float t; uniform vec4 box;
      vec3 lin(vec3 c){ return pow(c, vec3(2.2)); }
      float rnd(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
      void main(){
        float T = clamp(t + (.45 - uv.y) * .3 * t * (1. - t), 0., 1.);
        vec3 raw = texture(dusk, uv).rgb;
        vec3 D = lin(texture(day, uv).rgb), S = lin(texture(sunset, uv).rgb), B = lin(raw), N = lin(texture(night, uv).rgb);
        float a = smoothstep(0., .34, T), b = smoothstep(.30, .66, T), c = smoothstep(.66, 1., T);
        vec3 col = mix(mix(mix(D, S, a), B, b), N, c);

        // Lit glass inside the tower: one random moment per window
        vec2 q = (uv - box.xy) / (box.zw - box.xy);
        float inside = step(0., q.x) * step(q.x, 1.) * step(0., q.y) * step(q.y, 1.);
        float lamp = smoothstep(.22, .40, raw.r - raw.b) * smoothstep(.56, .74, dot(raw, vec3(.3, .59, .11))) * inside;
        float when = .14 + .30 * rnd(floor(q * vec2(6., 11.)));
        float on = smoothstep(when, when + .05, t);
        vec3 off = D * mix(vec3(1.), vec3(.62, .46, .36), smoothstep(.05, .4, t));
        col = mix(col, mix(off, col, on), lamp);
        o = vec4(pow(col, vec3(1. / 2.2)), 1.);
      }`);
    if (!c) return null;
    const { gl, u } = c;
    const maps = await Promise.all(urls.map(x => glTexture(gl, x, width)));
    ["day", "sunset", "dusk", "night"].forEach((n, i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, maps[i]);
      gl.uniform1i(u(n), i);
    });
    gl.uniform4f(u("box"), ...building);
    let w = 0;
    return {
      draw(t, moving) {
        const want = moving ? Math.min(width, 1536) : width;      // lighter while the slider moves
        if (want !== w) { w = want; canvas.width = w; canvas.height = Math.round(w * canvas.ratio); gl.viewport(0, 0, canvas.width, canvas.height); }
        gl.uniform1f(u("t"), t);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
    };
  } catch (err) { console.warn("Time of day: using the simple blend.", err); return null; }
}

/* ---------- Curved 3D room ----------
   The photo is wrapped around the inside of a cylinder with the viewer in the
   middle. A depth map moves near things more than far ones as you turn. */
function Room(canvas) {
  let c;
  try {
    c = glStart(canvas, `
      in vec2 uv; out vec4 o;
      uniform sampler2D photo, depth;
      uniform vec2 look, lens, arc, shift; uniform float dim;
      void main(){
        vec2 s = (uv * 2. - 1.) * lens;                    // lens = tan of half the view
        vec3 d = vec3(s.x, -s.y, 1.);
        float cp = cos(look.y), sp = sin(look.y);
        d = vec3(d.x, d.y * cp + d.z * sp, d.z * cp - d.y * sp);
        float yaw = atan(d.x, d.z) + look.x;
        vec2 p = vec2(yaw / arc.x + .5, .5 - d.y / length(d.xz) / arc.y);
        vec2 q = p;
        for (int i = 0; i < 9; i++) q = p - (texture(depth, clamp(q, 0., 1.)).r - .35) * shift;
        vec2 over = max(max(-q, q - 1.), 0.);
        vec3 col = texture(photo, 1. - abs(1. - abs(q))).rgb;   // soft mirrored edge, just in case
        col *= 1. - smoothstep(0., .06, max(over.x, over.y));
        col *= 1. - dim * dot(uv - .5, uv - .5);
        o = vec4(col, 1.);
      }`);
  } catch (err) { console.warn("3D view: not available.", err); }
  if (!c) return null;
  const { gl, u } = c;
  gl.uniform1i(u("photo"), 0); gl.uniform1i(u("depth"), 1); gl.uniform1f(u("dim"), .5);

  const v = { yaw: 0, pitch: 0, vy: 0, vp: 0, fov: 1, zoom: 1, px: 0, py: 0, tx: 0, ty: 0 };
  let maps = [], arc = [2.5, 3.1], frame = 0, held = false, roam = null, ticket = 0, home = 0;
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const lim = (x, a) => Math.max(-a, Math.min(a, x));

  function optics() {
    const r = innerWidth / innerHeight;
    const up = Math.tan((r > 1 ? .56 : .64) * v.fov * v.zoom);
    let lens = [up * r, up];
    const widest = Math.tan(Math.min(arc[0] * .38, 1.1));                // never show past the photo
    if (lens[0] > widest) lens = [widest, widest / r];
    const tall = arc[1] / 2 * .93;
    if (lens[1] > tall) lens = [tall * r, tall];
    const pitch = Math.max(0, Math.atan(arc[1] / 2 * .985) - Math.atan(lens[1]));
    const p = Math.abs(v.pitch);
    const side = Math.atan2(lens[0], Math.max(.12, Math.cos(p) - lens[1] * Math.sin(p)));
    return { lens, pitch, yaw: Math.max(0, arc[0] / 2 * .985 - side) };
  }
  function draw(now) {
    frame = requestAnimationFrame(draw);
    const W = Math.round(innerWidth * Math.min(devicePixelRatio, 1.75)), H = Math.round(innerHeight * Math.min(devicePixelRatio, 1.75));
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; gl.viewport(0, 0, W, H); }
    let k = optics();
    if (roam !== null && !calm) {                      // a slow look around until you take over
      const s = (now - roam) / 1000, ease = Math.min(1, s / 4);
      v.yaw += (Math.sin(s * .26) * k.yaw * .8 - v.yaw) * .03 * ease;
      v.pitch += (home + Math.sin(s * .19) * k.pitch * .16 - v.pitch) * .03 * ease;
    } else if (!held) {
      v.yaw += v.vy; v.pitch += v.vp; v.vy *= .94; v.vp *= .94;
    }
    v.pitch = lim(v.pitch, k.pitch);
    k = optics();
    v.yaw = lim(v.yaw, k.yaw);
    v.px += (v.tx - v.px) * .06; v.py += (v.ty - v.py) * .06;
    v.fov += (1 - v.fov) * .035;
    gl.uniform2f(u("look"), v.yaw, v.pitch);
    gl.uniform2f(u("lens"), ...k.lens);
    gl.uniform2f(u("arc"), ...arc);
    gl.uniform2f(u("shift"), -(v.yaw * .055 + v.px * .012), v.pitch * .05 - v.py * .010);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  return {
    view: v,
    /* Resolves true once the photo is ready to show */
    async open(photoUrl, depthUrl, ratio, width, focus = .5) {
      const mine = ++ticket;
      try {
        const next = await Promise.all([glTexture(gl, photoUrl, width), glTexture(gl, depthUrl, 1024)]);
        if (mine !== ticket) { next.forEach(t => gl.deleteTexture(t)); return false; }
        maps.forEach(t => gl.deleteTexture(t));
        maps = next;
      } catch (err) { console.warn("3D view:", err); return false; }
      maps.forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); });
      arc = ratio > 1 ? [2.9, 2.9 / ratio] : [2.5, 2.5 / ratio];
      home = -Math.atan((focus - .5) * arc[1]);
      Object.assign(v, { yaw: 0, pitch: home, vy: 0, vp: 0, zoom: 1, fov: calm ? 1 : .8 });
      roam = performance.now();
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(draw);
      return true;
    },
    close() { ticket++; cancelAnimationFrame(frame); },
    hold(on) { held = on; if (on) { roam = null; v.vy = v.vp = 0; } },
    drag(dx, dy) {
      const k = optics().lens[1] * 2 / innerHeight;
      v.vy = -dx * k; v.vp = dy * k;
      v.yaw += v.vy; v.pitch += v.vp;
    },
    turn(y, p) { roam = null; v.vy += y; v.vp += p; },
    point(x, y) { v.tx = x; v.ty = y; },
    zoom(k) { v.zoom = Math.max(.6, Math.min(1.12, v.zoom * k)); }
  };
}
