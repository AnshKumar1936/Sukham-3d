/* ==========================================================
   Floor marking tool
   Lines are stored in pixels of the ORIGINAL image, whatever
   the zoom, and are listed from the top of the building down.
   ========================================================== */
const IMAGE_FILE = "photos/building_exterior.jpg";
const SAVE_KEY = "sukham-floor-marks";     // unfinished work survives a page reload

const $ = id => document.getElementById(id);
const view = $("view"), sheet = $("sheet"), photo = $("photo"), overlay = $("overlay");
const NS = "http://www.w3.org/2000/svg";

let W = 0, H = 0;
let lines = [[]];         // every line is a list of [x, y]
let active = 0;           // the line now receiving points
const cam = { x: 0, y: 0, s: 1 };

const round = n => Math.round(n * 10) / 10;
const done = () => lines.filter(l => l.length >= 2);

/* ---------- Drawing ---------- */
function shape(tag, attrs, cls, text) {
  const n = document.createElementNS(NS, tag);
  for (const k in attrs) n.setAttribute(k, attrs[k]);
  n.setAttribute("class", cls);
  if (text !== undefined) n.textContent = text;
  overlay.append(n);
  return n;
}
const leftToRight = l => (l[0][0] > l[l.length - 1][0] ? [...l].reverse() : l);

function draw() {
  overlay.replaceChildren();
  const ready = done(), first = Math.round(+$("firstLevel").value) || 0;

  // Shade each floor between two neighbouring lines
  for (let i = 0; i + 1 < ready.length; i++) {
    const pts = [...leftToRight(ready[i]), ...[...leftToRight(ready[i + 1])].reverse()];
    shape("polygon", { points: pts.join(" ") }, "band" + (i % 2 ? " alt" : ""));
    const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length, cy = pts.reduce((a, p) => a + p[1], 0) / pts.length;
    shape("text", { x: cx, y: cy, "font-size": 14 / cam.s }, "band-label", "Level " + (first + ready.length - 2 - i));
  }
  lines.forEach((l, i) => {
    const on = i === active ? " active" : "";
    if (l.length > 1) shape("polyline", { points: l.join(" ") }, "line" + on);
    l.forEach((p, j) => {
      const dot = shape("circle", { cx: p[0], cy: p[1], r: 4.5 / cam.s }, "dot" + on);
      dot.dataset.line = i; dot.dataset.point = j;
    });
  });
}

function drawList() {
  const list = $("list");
  list.replaceChildren();
  lines.forEach((l, i) => {
    if (!l.length && i !== active) return;
    const li = document.createElement("li"), name = document.createElement("span");
    name.textContent = `Line ${i + 1}: ${l.length} point${l.length === 1 ? "" : "s"}`;
    if (i === active) name.className = "on";
    li.append(name);
    if (l.length) {
      li.append(
        button("Restart", () => { lines[i] = []; active = i; prune(); }, `Restart line ${i + 1}`),
        button("Delete", () => { lines.splice(i, 1); if (active >= i) active--; prune(); }, `Delete line ${i + 1}`)
      );
    }
    list.append(li);
  });
  list.querySelector(".on")?.scrollIntoView({ block: "nearest" });
}
function button(text, fn, label) {
  const b = document.createElement("button");
  b.type = "button"; b.textContent = text; b.setAttribute("aria-label", label);
  b.onclick = fn;
  return b;
}

/* Keep exactly one line open for new points */
function prune() {
  const open = lines[active];
  lines = lines.filter(l => l.length || l === open);
  active = lines.indexOf(open);
  if (active < 0) { lines.push([]); active = lines.length - 1; }
  refresh();
}

function refresh(message) {
  draw(); drawList();
  $("output").hidden = true;      // shown again by Copy Floor Data
  const n = done().length, l = lines[active];
  $("status").textContent = message || (l.length === 0
    ? `Click along ${active === 0 ? "the top edge of the highest floor" : "boundary " + (active + 1)}.`
    : l.length === 1 ? "Add at least one more point to this line."
    : "Keep clicking along the edge, or press Enter to finish.") +
    (n > 1 ? ` ${n - 1} floor${n > 2 ? "s" : ""} marked.` : "");
  $("copy").disabled = n < 2;
  try { localStorage.setItem(SAVE_KEY, JSON.stringify({ image: [W, H], firstLevel: +$("firstLevel").value, lines: lines.filter(x => x.length) })); } catch {}
}

/* ---------- Actions ---------- */
function finish() {
  if (lines[active].length < 2) return refresh("A line needs at least two points before you can finish it.");
  // After restarting an earlier line, carry on at the bottom of the list
  if (lines[lines.length - 1].length) lines.push([]);
  active = lines.length - 1;
  refresh();
}
function undo() {
  if (!lines[active].length && active > 0) {       // nothing here: reopen the line before
    lines.splice(active, 1);
    active--;
  }
  lines[active].pop();
  refresh();
}
function floorData() {
  // One line of text per boundary keeps floors.json readable
  const rows = done().map(l => "    " + JSON.stringify(l));
  return `{\n  "image": [${W}, ${H}],\n  "firstLevel": ${Math.round(+$("firstLevel").value) || 0},\n  "lines": [\n${rows.join(",\n")}\n  ]\n}\n`;
}
async function copy() {
  const text = floorData(), out = $("output");
  out.value = text; out.hidden = false;   // must be visible for the fallback copy
  let ok = true;
  try { await navigator.clipboard.writeText(text); }
  catch { out.select(); ok = document.execCommand("copy"); }
  const avg = l => l.reduce((a, p) => a + p[1], 0) / l.length, d = done();
  const ordered = d.every((l, i) => !i || avg(l) > avg(d[i - 1]));
  refresh((ok ? "Copied. Paste it over everything in floors.json and save." : "Select the text below and copy it into floors.json.") +
    (ordered ? "" : " Warning: the lines do not run from top to bottom, so check their order."));
  out.hidden = false;
}
async function load() {
  if (done().length && !confirm("Replace the lines you have marked with those in floors.json?")) return;
  try {
    const d = await (await fetch("floors.json", { cache: "no-store" })).json();
    const kx = W / d.image[0], ky = H / d.image[1];
    lines = d.lines.map(l => l.map(([x, y]) => [round(x * kx), round(y * ky)]));
    $("firstLevel").value = d.firstLevel;
    lines.push([]); active = lines.length - 1;
    refresh("Loaded. Drag any point to adjust it.");
  } catch { refresh("floors.json could not be read. Open this page with Live Server."); }
}

$("finish").onclick = finish;
$("undo").onclick = undo;
$("copy").onclick = copy;
$("load").onclick = load;
$("clear").onclick = () => { if (!done().length || confirm("Delete every line?")) { lines = [[]]; active = 0; refresh(); } };
$("firstLevel").oninput = () => refresh();

addEventListener("keydown", e => {
  if (e.target.matches("input, textarea")) return;
  if (e.key === "Enter") { e.preventDefault(); finish(); }
  else if (e.key === "Backspace" || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z")) { e.preventDefault(); undo(); }
});
// Give the keyboard back to the photo, so Enter always finishes the line
document.addEventListener("click", e => { if (e.target.closest("button") && e.detail) e.target.closest("button").blur(); });

/* ---------- Zoom, move, click ---------- */
function place() {
  sheet.style.width = W * cam.s + "px"; sheet.style.height = H * cam.s + "px";
  sheet.style.transform = `translate(${cam.x}px,${cam.y}px)`;
  draw();
}
function fit() {
  cam.s = Math.min(view.clientWidth / W, view.clientHeight / H) * .97;
  cam.x = (view.clientWidth - W * cam.s) / 2; cam.y = (view.clientHeight - H * cam.s) / 2;
  place();
}
function zoom(k, px = view.clientWidth / 2, py = view.clientHeight / 2) {
  const s = Math.max(.1, Math.min(24, cam.s * k)); k = s / cam.s;
  cam.x = px - (px - cam.x) * k; cam.y = py - (py - cam.y) * k; cam.s = s;
  place();
}
$("zoomIn").onclick = () => zoom(1.5);
$("zoomOut").onclick = () => zoom(1 / 1.5);
$("zoomFit").onclick = fit;
view.addEventListener("wheel", e => {
  e.preventDefault();
  const r = view.getBoundingClientRect();
  zoom(Math.exp(-e.deltaY * .0016), e.clientX - r.left, e.clientY - r.top);
}, { passive: false });

const toImage = e => {
  const r = view.getBoundingClientRect();
  return [round(Math.max(0, Math.min(W, (e.clientX - r.left - cam.x) / cam.s))),
          round(Math.max(0, Math.min(H, (e.clientY - r.top - cam.y) / cam.s)))];
};
let press = null;
view.addEventListener("pointerdown", e => {
  if (e.target.closest(".zoom") || !W) return;
  document.activeElement?.blur();
  const d = e.target.dataset;
  press = { x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y, button: e.button, moved: false,
            dot: d.point !== undefined ? [+d.line, +d.point] : null };
  view.setPointerCapture(e.pointerId);
});
view.addEventListener("pointermove", e => {
  if (!press) return;
  const dx = e.clientX - press.x, dy = e.clientY - press.y;
  if (!press.moved && Math.hypot(dx, dy) < 5) return;
  press.moved = true;
  if (press.dot) { lines[press.dot[0]][press.dot[1]] = toImage(e); draw(); }
  else { view.classList.add("dragging"); cam.x = press.cx + dx; cam.y = press.cy + dy; place(); }
});
view.addEventListener("pointerup", e => {
  if (!press) return;
  if (!press.moved && !press.dot && press.button === 0) lines[active].push(toImage(e));
  press = null;
  view.classList.remove("dragging");
  refresh();
});
view.addEventListener("pointercancel", () => { press = null; view.classList.remove("dragging"); });

/* ---------- Start ---------- */
photo.onload = () => {
  W = photo.naturalWidth; H = photo.naturalHeight;
  overlay.setAttribute("viewBox", `0 0 ${W} ${H}`);
  try {
    const s = JSON.parse(localStorage.getItem(SAVE_KEY));
    if (s && s.lines.length && s.image[0] === W && s.image[1] === H) {
      lines = [...s.lines, []]; active = lines.length - 1;
      $("firstLevel").value = s.firstLevel;
    }
  } catch {}
  fit(); refresh();
  addEventListener("resize", fit);
};
photo.onerror = () => ($("status").textContent = `The image is missing. Add ${IMAGE_FILE} and reload.`);
photo.src = IMAGE_FILE;
