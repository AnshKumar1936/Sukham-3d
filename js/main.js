/* ==========================================================
   CONFIGURATION: edit your details here
   ========================================================== */
const CONFIG = {

  // DEMO home types and prices. Replace with your real ones.
  // Each row covers levels "from" to "to" (inclusive).
  homes: [
    { from: 1, to: 4, type: "2 BHK Residence", price: "₹68 Lakh" },
    { from: 5, to: 8, type: "3 BHK Residence", price: "₹92 Lakh" },
    { from: 9, to: 9, type: "Penthouse",       price: "₹1.75 Crore" }
  ],
  // Shown for any level not covered above
  defaultHome: { type: "Luxury Residence", price: "On request" },

  // Level selected when the page opens (null = middle of the tower)
  startLevel: 6,

  // Small print on both screens
  legal: "RERA No. UKREP02260000715. Images are artist's impressions. Prices are indicative.",

  // Tower image (dusk), plus the same view by day, at sunset and by night for the time slider.
  // "building" is the left, top, right, bottom of the tower in image pixels. It is
  // ignored if your image is not "madeFor" in size; the floor lines are used instead.
  tower: {
    file: "building_exterior.jpg",
    day: "building_exterior_day.jpg",
    sunset: "building_exterior_sunset.jpg",
    night: "building_exterior_night.jpg",
    madeFor: [3072, 3840],
    building: [1126, 1775, 2018, 3392]
  },
  startTime: 66,        // 0 = day, 33 = sunset, 66 = dusk, 100 = night

  // Property spaces, in display order. Leave out "title" to build one from the file name.
  // photos/depth holds a depth map with the same name for the 3D view (white = near).
  // focus: the height the 3D view opens at, from 0 (top) to 1 (bottom).
  spaces: [
    { file: "building_exterior.jpg",             title: "Building Exterior", focus: 0.66 },
    { file: "pool_and_sunset.jpg",               title: "Swimming Pool", focus: 0.70 },
    { file: "lounge_and_dining_area.jpg",        title: "Lounge & Dining Area", focus: 0.48 },
    { file: "fitness_centre.jpg",                title: "Fitness Centre", focus: 0.47 },
    { file: "reception_lobby.jpg",               title: "Reception Lobby", focus: 0.47 },
    { file: "building_entrance_and_parking.jpg", title: "Building Entrance & Parking", focus: 0.80 }
  ],
  firstSpace: "lounge_and_dining_area.jpg",     // where you land after flying in

  // photos/preview holds small copies: they show first on computers and are what
  // phones use. If you replace a photo, replace its small copy too, or set this to false.
  usePreviews: true,

  // Animation lengths in seconds
  timing: { fly: 2.1, arrive: 2.9, back: 2.4, photoFade: 1.2 }
};

/* Used only when floors.json is missing or cannot be read. */
const FALLBACK_FLOORS = {
  image: [3072, 3840], firstLevel: 1,
  lines: [1783, 1950, 2095, 2236, 2377, 2517, 2667, 2812, 2965, 3034].map(y => [[1135, y], [2010, y]])
};

/* ==========================================================
   Setup
   ========================================================== */
const $ = id => document.getElementById(id);
const el = {
  tower: $("tower"), world: $("world"), img: $("towerImg"), glows: $("glows"), svg: $("floorSvg"),
  tag: $("floorTag"), panel: $("panel"), slider: $("slider"), enter: $("enterBtn"),
  explore: $("explore"), stage: $("stage"), backdrop: $("backdrop"), nav: $("spaceNav"),
  title: $("spaceTitle"), back: $("backBtn"), look: $("lookBtn"), time: $("time"),
  day: $("towerDay"), night: $("towerNight"), timeCanvas: $("towerTime"), room: $("room"), hint: $("hint"), wash: $("goldWash"), notice: $("notice")
};
const SVG = "http://www.w3.org/2000/svg";
const REDUCED = matchMedia("(prefers-reduced-motion: reduce)").matches;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const state = {
  floors: [],          // lowest first: { level, points, box, glow, edge }
  size: [3072, 3840],  // real pixel size of the tower image
  selected: 0,         // the chosen floor (index)
  hovered: null,       // the floor under the mouse, if any
  screen: "tower",     // "tower" | "moving" | "explore"
  space: -1
};
// Camera: position in screen pixels, zoom on top of the fitted size
const cam = { x: 0, y: 0, zoom: 1, base: 1 };

function notify(text) {
  el.notice.textContent = text;
  el.notice.hidden = false;
  clearTimeout(notify.timer);
  notify.timer = setTimeout(() => (el.notice.hidden = true), 9000);
}

/* ==========================================================
   Loading
   ========================================================== */
function loadImage(img, src) {
  return new Promise(done => {
    img.onload = () => done(true);
    img.onerror = () => done(false);
    img.src = src;
  });
}

/* Small copy first, then the 4K file (computers only: phones have less memory). */
const PHONE = Math.min(screen.width, screen.height) < 700;
async function loadPhoto(img, file) {
  const full = "photos/" + file;
  if (!CONFIG.usePreviews || !(await loadImage(img, "photos/preview/" + file))) return loadImage(img, full);
  if (!PHONE) {
    const big = new Image();
    big.src = full;
    big.decode().then(() => { img.onload = img.onerror = null; img.src = full; }).catch(() => {});
  }
  return true;
}

function validFloors(d) {
  return d && Array.isArray(d.image) && d.image[0] > 0 && d.image[1] > 0 &&
    Number.isFinite(d.firstLevel) && Array.isArray(d.lines) && d.lines.length >= 2 &&
    d.lines.every(l => Array.isArray(l) && l.length >= 2 &&
      l.every(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])));
}

async function loadFloors() {
  try {
    const res = await fetch("floors.json", { cache: "no-store" });
    if (!res.ok) throw new Error(res.status);
    const data = await res.json();
    if (!validFloors(data)) throw new Error("unexpected format");
    return data;
  } catch (err) {
    console.warn("floors.json:", err);
    notify("floors.json could not be read, so sample floor positions are showing. Open the site with Live Server and check the file.");
    return FALLBACK_FLOORS;
  }
}

/* ==========================================================
   Floors: two neighbouring lines enclose one floor
   ========================================================== */
function buildFloors(data) {
  const [w, h] = state.size;
  const kx = w / data.image[0], ky = h / data.image[1];
  // Read every line left to right, whichever way it was clicked
  const lines = data.lines.map(line => {
    const l = line.map(([x, y]) => [x * kx, y * ky]);
    return l[0][0] > l[l.length - 1][0] ? l.reverse() : l;
  });

  const count = lines.length - 1;
  state.floors = [];
  el.svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  el.svg.replaceChildren();
  el.glows.replaceChildren();

  for (let i = 0; i < count; i++) {
    const top = lines[i], bottom = lines[i + 1];
    const points = [...top, ...[...bottom].reverse()];
    const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
    const box = { x: Math.min(...xs), y: Math.min(...ys), r: Math.max(...xs), b: Math.max(...ys) };
    const tagY = (top[0][1] + bottom[0][1]) / 2;    // the label sits beside the left edge
    const index = count - 1 - i;    // lines run top to bottom, levels bottom to top

    const hit = document.createElementNS(SVG, "polygon");
    hit.setAttribute("points", points.join(" "));
    hit.setAttribute("class", "hit");
    hit.dataset.index = index;

    const edge = document.createElementNS(SVG, "path");
    edge.setAttribute("d", [top, bottom].map(l => "M" + l.join("L")).join(""));
    edge.setAttribute("class", "edge");

    const band = document.createElementNS(SVG, "polygon");
    band.setAttribute("points", points.join(" "));
    band.setAttribute("class", "band");

    el.svg.append(band, hit, edge);
    const glow = makeGlow(points, box);
    el.glows.append(glow);
    state.floors[index] = { level: data.firstLevel + index, points, box, tagY, glow, edge, band };
  }
}

/* Warm light for one floor, made from the photo itself: multiplying the photo
   by itself keeps only its bright parts (windows and lamps), which are then
   tinted gold and clipped to the floor's outline. */
function makeGlow(points, box) {
  const [W, H] = state.size, k = clamp(2880 / W, .5, 4);
  const w = box.r - box.x, h = box.b - box.y;
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w * k));
  c.height = Math.max(1, Math.round(h * k));
  c.style.cssText = `left:${box.x / W * 100}%;top:${box.y / H * 100}%;width:${w / W * 100}%;height:${h / H * 100}%`;
  if (!el.img.naturalWidth) return c;

  const g = c.getContext("2d");
  const n = el.img.naturalWidth / W;       // the preview is smaller than the 4K file
  const photo = () => g.drawImage(el.img, box.x * n, box.y * n, w * n, h * n, 0, 0, c.width, c.height);
  photo();
  g.globalCompositeOperation = "multiply";
  photo();
  g.fillStyle = "#ffc873"; g.fillRect(0, 0, c.width, c.height);

  // Soft bloom: a tiny copy, enlarged and added back
  const t = document.createElement("canvas");
  t.width = Math.max(1, Math.round(w * 144 / W)); t.height = Math.max(1, Math.round(h * 144 / W));
  t.getContext("2d").drawImage(c, 0, 0, t.width, t.height);
  g.globalCompositeOperation = "lighter";
  g.globalAlpha = .75;
  g.drawImage(t, 0, 0, c.width, c.height);

  // A faint even warmth, so floors in deep shade still read as lit
  g.globalAlpha = .17;
  g.fillRect(0, 0, c.width, c.height);

  g.globalAlpha = 1;
  g.globalCompositeOperation = "destination-in";
  g.beginPath();
  points.forEach(([x, y]) => g.lineTo((x - box.x) * k, (y - box.y) * k));
  g.fill();
  return c;
}

/* ==========================================================
   Camera
   ========================================================== */
function towerAreas() {
  const t = CONFIG.tower, [w, h] = state.size;
  if (t.madeFor[0] === w && t.madeFor[1] === h) return t.building;
  const b = state.floors.map(f => f.box);
  const x = Math.min(...b.map(o => o.x)), y = Math.min(...b.map(o => o.y));
  const r = Math.max(...b.map(o => o.r)), low = Math.max(...b.map(o => o.b));
  return [x, y, r, Math.min(h, low + (low - y) * .15)];
}

/* The resting view: photo covers the window, tower centred and as whole as possible */
function restView() {
  const [W, H] = state.size, vw = innerWidth, vh = innerHeight;
  const [bx, by, br, bb] = towerAreas();
  const mid = (bx + br) / 2, bh = bb - by;
  const panelBelow = getComputedStyle(el.panel).display === "grid";
  let s, y;

  if (panelBelow) {
    // Mobile: stand the tower on the top edge of the panel
    const room = vh - el.panel.offsetHeight, header = 74;
    s = Math.max(vw / W, room / bb, Math.min((room - header) / bh, vw * .9 / (br - bx)));
    y = room - bb * s;                           // the panel covers whatever is below the photo
    return { base: s, zoom: 1, x: clamp(vw / 2 - mid * s, vw - W * s, 0), y: Math.min(y, 0) };
  } else {
    s = Math.max(vw / W, vh / H);
    const view = vh / s;
    // Very wide windows cannot fit the whole tower: follow the selected floor
    const f = state.floors[state.selected];
    const gap = bh * .06, spare = bh + gap - view;
    const cy = spare > 0 && f
      ? clamp((f.box.y + f.box.b) / 2, by - gap + view / 2, bb - view / 2)
      : (by + bb) / 2;
    y = -(cy - view / 2) * s;
  }
  return { base: s, zoom: 1, x: clamp(vw / 2 - mid * s, vw - W * s, 0), y: clamp(y, vh - H * s, 0) };
}

/* A real approach: size grows by the same factor every moment, while the
   floor travels to the centre. p = 0 is the resting view, p = 1 is at the window. */
function flight(f) {
  const from = restView(), vw = innerWidth, vh = innerHeight;
  const fx = (f.box.x + f.box.r) / 2, fy = (f.box.y + f.box.b) / 2;
  const zoomTo = clamp(vh * .5 / ((f.box.b - f.box.y) * from.base), 3, 7);
  const sx = from.x + fx * from.base, sy = from.y + fy * from.base;
  const [W, H] = state.size;
  return p => {
    const zoom = Math.pow(zoomTo, p), s = from.base * zoom;
    const q = zoomTo > 1 ? (1 - 1 / zoom) / (1 - 1 / zoomTo) : p;   // centring keeps pace with the zoom
    cam.zoom = zoom;
    cam.x = clamp(sx + (vw / 2 - sx) * q - fx * s, vw - W * s, 0);
    cam.y = clamp(sy + (vh / 2 - sy) * q - fy * s, Math.min(vh - H * s, from.y), 0);
    drawCamera();
  };
}

function drawCamera() {
  el.world.style.transform = `translate3d(${cam.x}px,${cam.y}px,0) scale(${cam.zoom})`;
  placeTag();
}

function placeTag() {
  const f = state.floors[state.hovered ?? state.selected];
  if (!f) return;
  const s = cam.base * cam.zoom;
  const x = Math.max(cam.x + f.box.x * s - el.tag.offsetWidth, 6);
  el.tag.style.transform = `translate(${x}px,${cam.y + f.tagY * s}px)`;
}

function layout() {
  if (state.screen !== "tower") return;
  gsapKill(cam);
  Object.assign(cam, restView());
  el.world.style.width = state.size[0] * cam.base + "px";
  el.world.style.height = state.size[1] * cam.base + "px";
  drawCamera();
}

const gsapKill = t => window.gsap && gsap.killTweensOf(t);

/* ==========================================================
   Selecting a floor. Everything (glow, label, panel, slider)
   is drawn from this one function, so they can never disagree.
   ========================================================== */
const homeFor = level => CONFIG.homes.find(h => level >= h.from && level <= h.to) || CONFIG.defaultHome;

function showFloor() {
  // The panel always shows the CHOSEN floor. Pointing at another floor only
  // lights it softly and names it; a click chooses it.
  const chosen = state.sweep ? state.hovered : state.selected;
  const pointed = state.hovered ?? chosen;
  const f = state.floors[chosen];
  if (!f) return;
  state.floors.forEach((o, i) => {
    for (const n of [o.glow, o.band]) {
      n.classList.toggle("lit", i === chosen);
      n.classList.toggle("peek", i === pointed && i !== chosen);
    }
    o.edge.classList.toggle("selected", i === state.selected);
  });

  const num = $("levelNum"), home = homeFor(f.level);
  if (num.textContent !== String(f.level)) {
    num.textContent = f.level;
    if (window.gsap && !REDUCED) gsap.fromTo(num, { opacity: .25, y: 8 }, { opacity: 1, y: 0, duration: .5, ease: "power2.out", overwrite: true });
  }
  $("homeType").textContent = home.type;
  $("homePrice").textContent = home.price;

  el.slider.value = f.level;
  const span = el.slider.max - el.slider.min || 1;
  el.slider.style.setProperty("--fill", (f.level - el.slider.min) / span * 100 + "%");
  el.slider.setAttribute("aria-valuetext", `Level ${f.level}, ${home.type}`);

  el.tag.firstElementChild.textContent = "Level " + state.floors[pointed].level;
  el.tag.classList.add("show");
  placeTag();
}

/* Light runs up the tower to the starting floor when the page opens */
function sweepIn() {
  if (REDUCED) return;
  let i = 0;
  state.hovered = 0;
  state.sweep = setInterval(() => {
    if (++i >= state.selected) { stopSweep(); state.hovered = null; }
    else state.hovered = i;
    showFloor();
  }, 170);
  showFloor();
}
const stopSweep = () => { clearInterval(state.sweep); state.sweep = null; };

function selectFloor(index) {
  stopSweep();
  state.selected = clamp(index, 0, state.floors.length - 1);
  state.hovered = null;
  showFloor();
  // Glide only if the view needs to follow the floor
  const v = restView();
  if (window.gsap && Math.abs(v.y - cam.y) > 1) {
    gsap.to(cam, { y: v.y, x: v.x, duration: REDUCED ? 0 : 1.1, ease: "power2.out", overwrite: true, onUpdate: drawCamera });
  }
}

function hoverFloor(index) {
  if (state.sweep) { if (index === null) return; stopSweep(); }
  if (state.hovered === index) return;
  state.hovered = index;
  showFloor();
}

/* Time of day. The light glides towards the slider, so even a jump looks natural. */
const clock = { now: CONFIG.startTime / 100, to: CONFIG.startTime / 100, frame: 0, scene: null };
function setTime(v, jump = false) {
  clock.to = v / 100;
  el.time.style.setProperty("--fill", v + "%");
  el.time.setAttribute("aria-valuetext", v < 18 ? "Day" : v < 50 ? "Sunset" : v < 82 ? "Dusk" : "Night");
  if (jump || REDUCED) clock.now = clock.to;
  cancelAnimationFrame(clock.frame);
  tick();
}
function tick() {
  clock.now += (clock.to - clock.now) * .11;
  const moving = Math.abs(clock.to - clock.now) > .0015;
  if (!moving) clock.now = clock.to;
  const t = clock.now, day = clamp(1 - t / .5, 0, 1);
  if (clock.scene) clock.scene.draw(t, moving);
  else {                                          // simple blend, without WebGL
    const night = clamp((t - .66) / .34, 0, 1), d = clamp(1 - t / .66, 0, 1);
    [[el.day, d], [el.night, night]].forEach(([img, o]) => {
      img.style.opacity = o;
      img.style.visibility = o && img.naturalWidth ? "visible" : "hidden";
    });
  }
  el.svg.style.setProperty("--band", .2 + day * .34);
  if (moving) clock.frame = requestAnimationFrame(tick);
}
async function startClock() {
  const t = CONFIG.tower, [W, H] = state.size, b = towerAreas();
  const dir = "photos/" + (PHONE && CONFIG.usePreviews ? "preview/" : "");
  el.timeCanvas.ratio = H / W;
  clock.scene = await TimeOfDay(el.timeCanvas, [t.day, t.sunset, t.file, t.night].map(f => dir + f),
    [b[0] / W, b[1] / H, b[2] / W, b[3] / H], PHONE ? 1536 : 3072);
  if (clock.scene) {
    setTime(+el.time.value, true);
    el.timeCanvas.style.visibility = "visible";
    if (window.gsap) gsap.to(el.timeCanvas, { opacity: 1, duration: .6 }); else el.timeCanvas.style.opacity = 1;
    return true;
  }
  const [day, night] = await Promise.all([loadPhoto(el.day, t.day), loadPhoto(el.night, t.night)]);
  if (day && night) setTime(+el.time.value, true);
  return day && night;
}

function bindTower() {
  el.time.addEventListener("input", () => setTime(+el.time.value));
  const indexAt = e => {
    const t = document.elementFromPoint(e.clientX, e.clientY);
    return t && t.dataset.index !== undefined ? +t.dataset.index : null;
  };
  const ready = () => state.screen === "tower";

  el.svg.addEventListener("pointermove", e => {
    if (!ready()) return;
    const i = indexAt(e);
    if (e.pointerType === "mouse") hoverFloor(i);
    else if (i !== null && i !== state.selected) selectFloor(i);   // slide a finger up the tower
  });
  el.svg.addEventListener("pointerleave", e => { if (ready() && e.pointerType === "mouse") hoverFloor(null); });
  el.svg.addEventListener("pointerdown", e => {
    const i = indexAt(e);
    if (ready() && i !== null) selectFloor(i);
  });
  el.slider.addEventListener("input", () => selectFloor(+el.slider.value - state.floors[0].level));
  el.enter.addEventListener("click", enter);
}

/* ==========================================================
   Flying in, and coming back
   ========================================================== */
const IN_FRAME = window.self !== window.top;    // inside a preview, leave browser history alone
const HUD = ["#controls", "#timeBar", "#tower .brand", "#tower .legal"];

function setScreen(name) {
  state.screen = name;
  el.tower.inert = name !== "tower";
  el.explore.inert = name !== "explore";
}

function enter() {
  if (state.screen !== "tower") return;
  stopSweep();
  const f = state.floors[state.selected], home = homeFor(f.level);
  state.hovered = null;
  showFloor();
  setScreen("moving");
  $("chosenHome").textContent = `Level ${f.level}, ${home.type}` + (/\d/.test(home.price) ? `, from ${home.price}` : "");
  setMode("full");
  const first = Math.max(0, CONFIG.spaces.findIndex(s => s.file === CONFIG.firstSpace));
  showSpace(first, true);
  if (!IN_FRAME) history.pushState({ explore: true }, "");

  const arrived = () => { setScreen("explore"); el.back.focus({ preventScroll: true }); };
  if (!window.gsap || REDUCED) {
    el.explore.style.cssText = "visibility:visible;opacity:1";
    return arrived();
  }
  const t = CONFIG.timing, move = flight(f), p = { v: 0 };
  const cut = t.fly * .8;                       // the room appears while we are still moving
  const wide = lookView(CONFIG.spaces[first], 1.45);
  Object.assign(eye, wide);
  drawEye();
  gsap.killTweensOf(cam);
  el.tag.classList.remove("show");
  gsap.timeline({ onComplete: arrived })
    .to(HUD, { autoAlpha: 0, duration: .55, ease: "power2.out" }, 0)
    .to(p, { v: 1, duration: t.fly, ease: "power2.in", onUpdate: () => move(p.v) }, 0)
    .to(el.wash, { opacity: .42, duration: .45, ease: "power2.in" }, cut - .3)
    .fromTo(el.explore, { autoAlpha: 0 }, { autoAlpha: 1, duration: .5, ease: "power1.inOut" }, cut)
    .to(el.wash, { opacity: 0, duration: 1.1, ease: "power2.out" }, cut + .2)
    .to(eye, { ...fullView(CONFIG.spaces[first]), duration: t.arrive, ease: "power2.inOut", onUpdate: drawEye }, cut)
    .fromTo([".explore-head", ".explore-text"], { opacity: 0, y: 18 }, { opacity: 1, y: 0, duration: 1.1, stagger: .12, ease: "power2.out" }, cut + .9)
    .fromTo(".explore-shade", { opacity: 0 }, { opacity: 1, duration: 1.2 }, cut + .7);
}

function leave() {
  if (state.screen !== "explore") return;
  setScreen("moving");
  gsapKill(eye);
  closeRoom(.6);
  // The window may have been resized meanwhile: refit while the tower is out of sight
  const v = restView();
  cam.base = v.base;
  el.world.style.width = state.size[0] * v.base + "px";
  el.world.style.height = state.size[1] * v.base + "px";
  const landed = () => { setScreen("tower"); layout(); showFloor(); el.enter.focus({ preventScroll: true }); };
  if (!window.gsap || REDUCED) {
    el.explore.style.cssText = "";
    return landed();
  }
  const move = flight(state.floors[state.selected]), p = { v: 1 };
  move(1);
  el.tag.classList.remove("show");
  const s = CONFIG.spaces[state.space], near = zoomAbout(eye, 1.3);
  gsap.timeline({ onComplete: landed })
    .to(eye, { ...near, duration: .8, ease: "power2.in", onUpdate: drawEye }, 0)
    .to(el.wash, { opacity: .35, duration: .5, ease: "power2.in" }, .2)
    .to(el.explore, { autoAlpha: 0, duration: .55 }, .4)
    .to(el.wash, { opacity: 0, duration: 1, ease: "power2.out" }, .75)
    .to(p, { v: 0, duration: CONFIG.timing.back, ease: "power3.out", onUpdate: () => move(p.v) }, .45)
    .to(HUD, { autoAlpha: 1, duration: .9 }, CONFIG.timing.back - .5);
}

/* ==========================================================
   Property spaces. "eye" is the camera inside a photo:
     full : the whole photo, nothing cut off
     look : fills the window, drag to look around
   ========================================================== */
const eye = { x: 0, y: 0, s: 1 };
const drift = { x: 0, y: 0 };                 // glide after letting go
let mode = "full";
const BASE = 1536;                            // layout width of a photo, before scaling

const titleFromFile = file => file.replace(/\.\w+$/, "").split(/[_-]+/)
  .map(w => w === "and" ? "&" : w[0].toUpperCase() + w.slice(1)).join(" ");

function fullView(sp) {
  const vw = innerWidth, vh = innerHeight, h = BASE / sp.ratio;
  const text = document.querySelector(".explore-text"), head = document.querySelector(".explore-head");
  const below = head.offsetTop + head.offsetHeight + 18;     // under the Back button
  const fit = (l, t, r, b) => {
    const s = Math.min((r - l) / BASE, (b - t) / h);
    return { s, x: l + (r - l - BASE * s) / 2, y: t + (b - t - h * s) / 2 };
  };
  if (stacked()) return fit(0, below, vw, vh - text.offsetHeight - 34);
  const left = text.offsetLeft + text.offsetWidth + 40, gap = 26;
  const v = fit(left, gap, vw - gap, vh - gap);
  const button = vw - head.offsetLeft - el.back.offsetWidth - 16;
  return v.x + BASE * v.s <= button || v.y > below ? v : fit(left, below, vw - gap, vh - gap);
}
function lookView(sp, more = 1.2) {
  const vw = innerWidth, vh = innerHeight, h = BASE / sp.ratio;
  const s = Math.max(vw / BASE, vh / h) * more;
  return { s, x: (vw - BASE * s) / 2, y: (vh - h * s) * .45 };
}
const viewFor = sp => (mode === "look" ? lookView(sp) : fullView(sp));
const stacked = () => matchMedia("(max-width: 820px), (orientation: portrait)").matches;
const zoomAbout = (e, k) => ({ s: e.s * k, x: innerWidth / 2 - (innerWidth / 2 - e.x) * k, y: innerHeight / 2 - (innerHeight / 2 - e.y) * k });

function drawEye() {
  const sp = CONFIG.spaces[state.space];
  if (sp) sp.slide.style.transform = `translate(${eye.x}px,${eye.y}px) scale(${eye.s})`;
}
function keepInside() {
  const sp = CONFIG.spaces[state.space], w = BASE * eye.s, h = w / sp.ratio;
  eye.x = clamp(eye.x, Math.min(0, innerWidth - w), 0);
  eye.y = clamp(eye.y, Math.min(0, innerHeight - h), 0);
}
function moveEye(to, duration, ease = "power3.inOut", done) {
  gsapKill(eye);
  if (!window.gsap || REDUCED) { Object.assign(eye, to); drawEye(); done && done(); return; }
  gsap.to(eye, { ...to, duration, ease, onUpdate: drawEye, onComplete: done });
}

function setMode(next) {
  mode = next;
  drift.x = drift.y = 0;
  const look = mode === "look";
  el.explore.classList.toggle("looking", look);
  el.look.textContent = look ? "Show full photo" : "Look around in 3D";
  if (window.gsap) gsap.to(el.nav, { height: look ? 0 : "auto", opacity: look ? 0 : 1, duration: REDUCED ? 0 : .8, ease: "power3.inOut", overwrite: true });
  el.nav.inert = look;
}

/* In look mode the view wanders slowly by itself until you take over */
function wander() {
  if (mode !== "look" || !window.gsap || REDUCED) return;
  const sp = CONFIG.spaces[state.space], w = BASE * eye.s, h = w / sp.ratio;
  const to = { x: (innerWidth - w) * .85, y: (innerHeight - h) * .7 };
  gsap.to(eye, { ...to, duration: 16, ease: "sine.inOut", yoyo: true, repeat: -1, onUpdate: drawEye });
}
let room, roomOpen = false;                   // the 3D viewer, made on first use
async function openRoom() {
  const sp = CONFIG.spaces[state.space];
  room ??= Room(el.room);
  if (!room || !sp.ready) return false;
  const dir = "photos/" + (PHONE && CONFIG.usePreviews ? "preview/" : "");
  const ok = await room.open(dir + sp.file, "photos/depth/" + sp.file, sp.ratio, PHONE ? 1536 : 3840, sp.focus);
  if (!ok || mode !== "look" || sp !== CONFIG.spaces[state.space]) return false;
  roomOpen = true;
  gsapKill(eye);
  if (window.gsap) {
    gsap.to(el.room, { autoAlpha: 1, duration: REDUCED ? 0 : .8, ease: "power1.inOut", overwrite: true });
    gsap.timeline().to(el.hint, { opacity: 1, duration: .6, delay: .9, overwrite: true }).to(el.hint, { opacity: 0, duration: .8, delay: 2.6 });
  } else el.room.style.cssText = "opacity:1;visibility:visible";
  return true;
}
function closeRoom(duration = .7) {
  if (!room) return;
  roomOpen = false;
  const stop = () => { if (!roomOpen) room.close(); };
  if (!window.gsap || REDUCED) { el.room.style.cssText = ""; return stop(); }
  gsap.to(el.hint, { opacity: 0, duration: .2, overwrite: true });
  gsap.to(el.room, { autoAlpha: 0, duration, ease: "power1.inOut", overwrite: true, onComplete: stop });
}
async function toggleLook() {
  setMode(mode === "look" ? "full" : "look");
  const sp = CONFIG.spaces[state.space];
  if (mode === "look") {
    moveEye(lookView(sp, 1.05), 1.3, "power2.inOut");
    if (!(await openRoom()) && mode === "look" && !room) wander();   // no WebGL: flat version
  } else {
    closeRoom();
    setTimeout(() => moveEye(fullView(CONFIG.spaces[state.space]), 1.6), window.gsap && !REDUCED ? 60 : 0);
  }
}

function buildSpaces() {
  CONFIG.spaces.forEach((sp, i) => {
    sp.title = sp.title || titleFromFile(sp.file);
    sp.ratio = sp.file.includes("entrance") ? 1.52 : .8;    // until the photo has loaded

    const b = document.createElement("button");
    b.type = "button";
    b.textContent = sp.title;
    b.addEventListener("click", () => showSpace(i));
    el.nav.append(b);

    const slide = document.createElement("div");
    slide.className = "slide whole";
    const img = new Image(), blur = document.createElement("canvas");
    img.alt = sp.title + " at Sukham Luxury Living";
    img.draggable = false;
    slide.append(img);
    el.stage.append(slide);
    el.backdrop.append(blur);
    Object.assign(sp, { button: b, slide, img, blur });
    sizeSlide(sp);
  });
}
const sizeSlide = sp => { sp.slide.style.width = BASE + "px"; sp.slide.style.height = BASE / sp.ratio + "px"; };

/* Soft backdrop: blurred once into a small canvas, so it costs nothing while moving */
function drawBlur({ blur, img }) {
  blur.width = 160; blur.height = 100;
  const g = blur.getContext("2d"), t = document.createElement("canvas");
  t.width = 12; t.height = 8;
  t.getContext("2d").drawImage(img, 0, img.naturalHeight * .15, img.naturalWidth, img.naturalHeight * .6, 0, 0, 12, 8);
  g.imageSmoothingQuality = "high";
  g.filter = "blur(9px)";                      // browsers without this still get a soft image
  g.drawImage(t, -14, -10, 188, 120);
  g.filter = "none";
  g.fillStyle = "rgba(18,18,21,.58)";
  g.fillRect(0, 0, 160, 100);
}

/* Photos load one after another, once the tower is on screen */
async function loadSpaces() {
  for (const sp of CONFIG.spaces) {
    const ok = await loadPhoto(sp.img, sp.file);
    if (!ok) {
      const m = document.createElement("div");
      m.className = "missing";
      m.textContent = `This image is not available yet. Add ${sp.file} to the photos folder.`;
      sp.slide.replaceChildren(m);
      continue;
    }
    sp.ratio = sp.img.naturalWidth / sp.img.naturalHeight;
    drawBlur(sp);
    sp.ready = true;
    sizeSlide(sp);
  }
}

function showSpace(index, instant = false) {
  if (index === state.space && !instant) return;
  const next = CONFIG.spaces[index];
  state.space = index;
  CONFIG.spaces.forEach((s, i) => s.button.setAttribute("aria-current", i === index));
  gsapKill(eye);
  drift.x = drift.y = 0;

  if (!window.gsap || instant || REDUCED) {
    CONFIG.spaces.forEach(s => {
      gsapKill(s.slide); gsapKill(s.blur);
      s.slide.style.opacity = s.blur.style.opacity = s === next ? 1 : 0;
      s.slide.style.visibility = s === next ? "inherit" : "hidden";
    });
    el.title.textContent = next.title;
    Object.assign(eye, viewFor(next));
    return drawEye();
  }
  const fade = CONFIG.timing.photoFade;
  CONFIG.spaces.forEach(s => {
    if (s !== next) gsap.to(s.slide, { autoAlpha: 0, duration: fade, ease: "power2.inOut", overwrite: true });
    gsap.to(s.blur, { opacity: s === next ? 1 : 0, duration: fade, overwrite: true });
  });
  gsap.killTweensOf(el.title);
  gsap.timeline()
    .to(el.title, { opacity: 0, y: -8, duration: .3, ease: "power1.in" })
    .call(() => { el.title.textContent = CONFIG.spaces[state.space].title; })
    .fromTo(el.title, { y: 12 }, { opacity: 1, y: 0, duration: .8, ease: "power2.out" });

  // Step forward into the new space, then settle
  const rest = viewFor(next);
  Object.assign(eye, zoomAbout(rest, 1.12));
  drawEye();
  gsap.to(next.slide, { autoAlpha: 1, duration: fade, ease: "power2.inOut", overwrite: true });
  moveEye(rest, 2.2, "power3.out");
  if (mode === "look") {
    closeRoom(.35);
    openRoom().then(ok => { if (!ok && !room) wander(); });
  }
}

function bindExplore() {
  const goBack = () => (!IN_FRAME && history.state && history.state.explore ? history.back() : leave());
  el.back.addEventListener("click", goBack);
  el.look.addEventListener("click", toggleLook);
  addEventListener("popstate", leave);          // the browser's own Back button works too
  addEventListener("keydown", e => {
    if (state.screen !== "explore") return;
    const n = CONFIG.spaces.length;
    if (e.key === "Escape") goBack();
    if (roomOpen) {                             // arrow keys turn your head in the 3D view
      const k = { ArrowLeft: [-.02, 0], ArrowRight: [.02, 0], ArrowUp: [0, .015], ArrowDown: [0, -.015] }[e.key];
      if (k) { e.preventDefault(); room.turn(...k); }
      return;
    }
    if (e.key === "ArrowRight") showSpace((state.space + 1) % n);
    if (e.key === "ArrowLeft") showSpace((state.space + n - 1) % n);
  });

  // Drag to look around. A drag or click on the full photo opens look mode first.
  let press = null;
  el.stage.addEventListener("pointerdown", e => {
    if (state.screen !== "explore") return;
    press = { x: e.clientX, y: e.clientY, moved: 0 };
    el.stage.setPointerCapture(e.pointerId);
    if (roomOpen) room.hold(true);
    else if (mode === "look") { gsapKill(eye); drift.x = drift.y = 0; }
  });
  el.stage.addEventListener("pointermove", e => {
    if (roomOpen && e.pointerType === "mouse") room.point(e.clientX / innerWidth * 2 - 1, e.clientY / innerHeight * 2 - 1);
    if (!press) return;
    const dx = e.clientX - press.x, dy = e.clientY - press.y;
    press.moved += Math.hypot(dx, dy); press.x = e.clientX; press.y = e.clientY;
    if (mode !== "look") { if (press.moved > 8) { press = null; toggleLook(); } return; }
    el.stage.classList.add("dragging");
    if (roomOpen) return room.drag(dx, dy);
    eye.x += dx * 1.25; eye.y += dy * 1.25;
    drift.x = dx; drift.y = dy;
    keepInside(); drawEye();
  });
  const release = () => {
    if (roomOpen) room.hold(false);
    if (press && mode === "full" && press.moved <= 8) toggleLook();
    else if (press && mode === "look" && !roomOpen && window.gsap && !REDUCED) {
      gsap.to(drift, { x: 0, y: 0, duration: 1.1, ease: "power2.out", overwrite: true,
        onUpdate: () => { if (mode === "look") { eye.x += drift.x * .6; eye.y += drift.y * .6; keepInside(); drawEye(); } } });
    }
    press = null;
    el.stage.classList.remove("dragging");
  };
  el.stage.addEventListener("pointerup", release);
  el.stage.addEventListener("pointercancel", () => { if (roomOpen) room.hold(false); press = null; el.stage.classList.remove("dragging"); });
  el.stage.addEventListener("wheel", e => { if (roomOpen) { e.preventDefault(); room.zoom(Math.exp(e.deltaY * .0008)); } }, { passive: false });
  addEventListener("resize", () => {
    if (state.screen !== "explore") return;
    gsapKill(eye);
    Object.assign(eye, viewFor(CONFIG.spaces[state.space]));
    drawEye();
  });
}

/* ==========================================================
   Start
   ========================================================== */
(async function start() {
  document.querySelectorAll("[data-legal]").forEach(p => (p.textContent = CONFIG.legal));
  if (!IN_FRAME && history.state) history.replaceState(null, "");
  buildSpaces();

  const t = CONFIG.tower;
  const [ok, data] = await Promise.all([loadPhoto(el.img, t.file), loadFloors()]);
  if (!ok) {
    el.img.style.visibility = "hidden";
    notify(`The tower image is missing. Add ${t.file} to the photos folder.`);
  }
  // Floors are measured on the full image; the preview only differs in size
  state.size = data.image;
  const shape = el.img.naturalWidth / el.img.naturalHeight;
  if (ok && Math.abs(shape / (data.image[0] / data.image[1]) - 1) > .01) {
    state.size = [el.img.naturalWidth, el.img.naturalHeight];
    notify("The tower image has different proportions from the one floors.json was marked on. Please mark the floors again.");
  }

  buildFloors(data);
  const levels = state.floors.map(f => f.level), min = levels[0], max = levels[levels.length - 1];
  el.slider.min = min; el.slider.max = max;
  $("minLevel").textContent = "Level " + min;
  $("maxLevel").textContent = "Level " + max;
  const wanted = levels.indexOf(CONFIG.startLevel);
  state.selected = wanted >= 0 ? wanted : Math.floor(levels.length / 2);

  showFloor();
  layout();
  bindTower();
  bindExplore();
  addEventListener("resize", layout);
  document.fonts?.ready.then(layout);

  if (window.gsap && !REDUCED) {
    gsap.from(el.tower, { opacity: 0, duration: 1.4, ease: "power1.out" });
    setTimeout(sweepIn, 700);
  }

  // Day and night, then the rooms
  el.time.value = CONFIG.startTime;
  setTime(CONFIG.startTime, true);
  if (!(await startClock())) $("timeBar").hidden = true;    // no day or night image: no slider
  loadSpaces();
})();
