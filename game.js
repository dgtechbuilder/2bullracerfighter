// Bull Racer: Village Stampede
// A local co-op / versus game. Bulls fight in the village football field while the
// crowd watches. Every so often the bulls stampede through the village and chase
// the crowd. Play as a bull (cause chaos) or as a villager (dodge and feed the bulls
// sleepy corn). No dependencies: open index.html in a browser.
'use strict';

// ---------------------------------------------------------------- setup
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
let VW = 0, VH = 0, DPR = 1;
function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  VW = Math.max(1, Math.round(window.innerWidth)); VH = Math.max(1, Math.round(window.innerHeight));
  canvas.style.width = VW + 'px'; canvas.style.height = VH + 'px';
  canvas.width = Math.floor(VW * DPR); canvas.height = Math.floor(VH * DPR);
}
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => { resize(); setTimeout(resize, 200); setTimeout(resize, 600); });
if (window.visualViewport) window.visualViewport.addEventListener('resize', resize);
canvas.tabIndex = 0;
window.addEventListener('pointerdown', () => { canvas.focus(); Sound.unlock(); });
resize();

// 3D isometric renderer (render3d.js); stays null if three.js could not load, then the 2D view is used
let R3 = null;
const WW = 4800, WH = 3200; // world size
const TAU = Math.PI * 2;
const rand = (a, b) => a + Math.random() * (b - a);
const randi = (a, b) => Math.floor(rand(a, b + 1));
const pick = a => a[Math.floor(Math.random() * a.length)];
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const dist2 = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
const angDiff = (a, b) => { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };

// ---------------------------------------------------------------- tuning
const T = {
  matchPhases: [['fight', 20], ['stampede', 30], ['fight', 18], ['stampede', 32], ['fight', 16], ['stampede', 40]],
  bullR: 22, personR: 9,
  bullWalk: 170, bullReturn: 240, bullCharge: 460, chargeTime: 0.7, chargeCd: 1.4,
  windUp: 0.28, windUpPlayer: 0.12,         // a bull paws the ground before it charges, so there is always a warning
  personWalk: 95, personFlee: 150, runnerSpeed: 150, runnerSprint: 215,
  staminaDrain: 0.45, staminaRegen: 0.25,
  downedNpc: 5, downedPlayer: 2.5, getUpImmune: 1.5,
  cornStart: 3, cornMax: 6, cornThrowDist: 280, cornFlight: 0.55, pileLife: 22,
  hornReach: 34, hornArc: 1.25, lungeRange: 85, lungeArc: 1.2, lungeTime: 0.26, lungeSpeed: 420, lungeCd: 1.0,
  dodgeTime: 0.24, dodgeSpeed: 560, dodgeCd: 0.65, doubleTap: 0.3,
  drowsyToSleep: 3, sleepNpc: 11, sleepPlayer: 7,
  // red cloth: thrown over a bull's head it can't see and wanders about confused
  clothStart: 1, clothMax: 3, clothThrowDist: 230, clothFlight: 0.5, clothItemLife: 14, blindNpc: 3, blindPlayer: 2.5, blindGrace: 20, // after shaking one off, a bull can't be blinded again for this long
  clothOverlay: 0.2, // how much the red cloth covers a blinded bull player's screen (0.2 = 80% see-through)
  score: { hitPerson: 10, hitPlayer: 30, hitAI: 15, hitBull: 15, cornEaten: 18, bullAsleep: 90, blind: 10, survivePerSec: 1,
    smash: { house: 12, farmhouse: 15, hut: 8, stall: 5, tree: 4, fence: 1, rail: 1 } },
  // how many hard hits each thing takes before a bull flattens it (a charge counts 2, a fast one 3)
  smashHp: { house: 3, farmhouse: 4, hut: 2, stall: 1, tree: 1, fence: 1, rail: 1 }, smashMinSpeed: 110,
};

// ---------------------------------------------------------------- closing dust and catch-up help
// Final stampede: a wall of dust closes in on the football field in four steps. The next ring is always shown first.
// In the dust everyone is slower and villagers earn nothing for surviving, so both sides are pushed together.
const ZONE = { x: 2400, y: 1575, r: Infinity, next: 0, step: -1 };
const ZONE_STEPS = [[4, 1900], [12, 1400], [20, 1000], [28, 720]]; // seconds into the final stampede, radius
const ZONE_START = 2900, ZONE_CLOSE = 5, DUST_SLOW = 0.62;
const OVER_WAIT = 0.5; // seconds before the result screen takes a button, so a held key does not skip it
const outsideZone = (x, y, edge) => ZONE.r === Infinity ? 0 : Math.hypot(x - ZONE.x, y - ZONE.y) + edge - ZONE.r;
function updateZone() {
  const last = S.phaseIdx === T.matchPhases.length - 1;
  if (!last) { ZONE.r = Infinity; ZONE.step = -1; return; }
  const t = T.matchPhases[S.phaseIdx][1] - S.phaseT;
  let r = ZONE_START, step = -1;
  ZONE_STEPS.forEach(([at, to], i) => { if (t >= at) { const from = i ? ZONE_STEPS[i - 1][1] : ZONE_START; r = from + (to - from) * clamp((t - at) / ZONE_CLOSE, 0, 1); step = i; } });
  ZONE.r = r;
  const next = ZONE_STEPS.find(([at]) => t < at + ZONE_CLOSE); ZONE.next = next ? next[1] : 0;
  if (step !== ZONE.step) { ZONE.step = step; if (step >= 0) { feed(step === 3 ? 'The dust is at the field. Nowhere left to hide!' : 'The dust is closing in. Head for the football field!', '#ffcf9a'); Sound.whistle(); } }
}
// The side that is behind gets help that grows with the gap and fades as it catches up. It is shown at the top of the screen.
// Bulls charge again sooner. For the crowd, sacks hold more corn and, when far behind, each corn counts double.
function updateHelp(dt) {
  const a = S.score.bulls, b = S.score.crowd, gap = Math.abs(a - b), k = S.t < 25 ? 0 : clamp((gap - 60) / 200, 0, 1);
  S.help.team = a < b ? 'bulls' : 'crowd';
  S.help.k += clamp(k - S.help.k, -dt * 0.5, dt * 0.25);
  if (S.help.k > 0.3 && !S.help.told) { S.help.told = true; feed(S.help.team === 'bulls' ? 'The bulls are fired up: faster charges!' : 'The crowd digs deep: fuller corn sacks!', '#7ff0a0'); }
  if (S.help.k < 0.05) S.help.told = false;
}
const helpFor = team => S.help.team === team ? S.help.k : 0;

// ---------------------------------------------------------------- input
const keys = {};
const pressed = {};
const BLOCK = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Enter', 'ShiftLeft', 'ShiftRight', 'Slash']);
window.addEventListener('keydown', e => {
  if (S.menu && S.menu.waiting) { e.preventDefault(); if (e.code !== 'Escape') applyBind(e.code); S.menu.waiting = null; Sound.pickup(); return; }
  if (!keys[e.code]) pressed[e.code] = true;
  keys[e.code] = true;
  if (BLOCK.has(e.code)) e.preventDefault();
  Sound.unlock();
});
window.addEventListener('keyup', e => { keys[e.code] = false; });
window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; });

const BINDS = [
  { up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD', act: ['KeyF', 'KeyE'], sprint: ['ShiftLeft', 'KeyG'], cloth: ['KeyQ', 'KeyR'] },
  { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', act: ['Enter', 'Slash', 'Numpad0'], sprint: ['ShiftRight', 'Period', 'NumpadDecimal'], cloth: ['Quote', 'Numpad1'] },
];
// On-screen controls (filled in by touch.js). `on` is true on phones/tablets.
const TOUCH = { on: !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches), x: 0, y: 0, act: false, actEdge: false, sprint: false, clothEdge: false,
  get compact() { return this.on || VW < 760 || VH < 640; } };   // small screens use the phone layout, whatever the input
const padPrev = [{}, {}];
function readPad(i) {
  const p = window.Pad && !Pad.busy && Pad.list[i];   // pad.js knows the button layout of each controller
  if (!p) { padPrev[i] = {}; return null; }
  const b = n => p.held[n];
  const s = { x: p.x, y: p.y, act: b(0) || b(2), sprint: b(4) || b(5) || b(6) || b(7), dodge: b(1), cloth: b(3), start: b(9), toggle: b(3) || b(2), ok: b(Pad.ok(p)), back: b(Pad.back(p)) };
  s.up = s.y < -0.5; s.down = s.y > 0.5; s.left = s.x < -0.5; s.right = s.x > 0.5;
  const prev = padPrev[i];
  for (const k of ['act', 'dodge', 'cloth', 'start', 'toggle', 'ok', 'back', 'up', 'down', 'left', 'right']) s[k + 'Pressed'] = s[k] && prev[k] === false;
  padPrev[i] = s;
  return s;
}
const usesPad = i => !!(window.Pad && Pad.active && Pad.list[i]);
const padState = [null, null];
function readInput(i) {
  const b = BINDS[i];
  let x = (keys[b.right] ? 1 : 0) - (keys[b.left] ? 1 : 0);
  let y = (keys[b.down] ? 1 : 0) - (keys[b.up] ? 1 : 0);
  let act = b.act.some(k => keys[k]);
  let actPressed = b.act.some(k => pressed[k]);
  let sprint = b.sprint.some(k => keys[k]);
  let clothPressed = (b.cloth || []).some(k => pressed[k]);
  const p = padState[i];
  if (p) { x += p.x; y += p.y; act = act || p.act; actPressed = actPressed || p.actPressed; sprint = sprint || p.sprint; clothPressed = clothPressed || p.clothPressed; }
  if (i === 0 && TOUCH.on) {
    x += TOUCH.x; y += TOUCH.y; act = act || TOUCH.act; sprint = sprint || TOUCH.sprint;
    if (TOUCH.actEdge) { actPressed = true; TOUCH.actEdge = false; }
    if (TOUCH.clothEdge) { clothPressed = true; TOUCH.clothEdge = false; }
  }
  const m = Math.hypot(x, y);
  if (m > 1) { x /= m; y /= m; }
  const sx = x, sy = y;
  // in the isometric view, screen-up is diagonal in the world: rotate the stick 45 degrees
  [x, y] = toWorld(x, y);
  return { x, y, sx, sy, act, actPressed, sprint, clothPressed };
}
function toWorld(x, y) { return R3 ? [(x + y) * Math.SQRT1_2, (y - x) * Math.SQRT1_2] : [x, y]; }

// Double-tap a direction to dodge. Keys count each press; a stick or the touch joystick
// counts each flick out from the centre.
const tapState = [{ code: null, t: -9, mag: 0, dir: 0, flickT: -9 }, { code: null, t: -9, mag: 0, dir: 0, flickT: -9 }];
const DIR_VEC = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
function detectDoubleTap(i, inp, now) {
  const st = tapState[i], b = BINDS[i];
  let dodge = null;
  for (const d of ['up', 'down', 'left', 'right']) {
    if (!b[d] || !pressed[b[d]]) continue;
    if (st.code === b[d] && now - st.t < T.doubleTap) { dodge = DIR_VEC[d]; st.code = null; }
    else { st.code = b[d]; st.t = now; }
  }
  // analog: stick / touch flicks (keyboard keys also move the vector, so ignore it if keys did it)
  const p = padState[i], m = Math.hypot(inp.sx, inp.sy);
  const analog = (p && Math.hypot(p.x, p.y) > 0.2) || (i === 0 && TOUCH.on && Math.hypot(TOUCH.x, TOUCH.y) > 0.05);
  if (analog && m > 0.75 && st.mag <= 0.35) {
    const a = Math.atan2(inp.sy, inp.sx);
    if (now - st.flickT < T.doubleTap + 0.05 && Math.abs(angDiff(a, st.dir)) < 0.7) { dodge = [Math.cos(a), Math.sin(a)]; st.flickT = -9; }
    else { st.flickT = now; st.dir = a; }
  }
  st.mag = m;
  return dodge;
}
function startDodge(p, angle) {
  p.dodge = T.dodgeTime; p.dodgeCd = T.dodgeCd; p.dodgeDir = angle;
  p.angle = angle;
  p.vx = Math.cos(angle) * T.dodgeSpeed; p.vy = Math.sin(angle) * T.dodgeSpeed;
  p.immune = Math.max(p.immune, T.dodgeTime + 0.08); // brief invincibility while diving
  dust(p.x, p.y, 6, 'rgba(220,200,160,', 0.8);
  if (p.human) { AIP.noteDodge(p, angle); Sound.tone(900, 0.12, 'triangle', 0.06, -600); S.fx.push({ type: 'ring', x: p.x, y: p.y, t: 0, max: 0.3, r0: 6, r1: 40, color: p.human.color }); }
}

// ---------------------------------------------------------------- sound
const Sound = {
  ac: null,
  unlock() {
    if (!this.ac) { try { this.ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { /* no audio */ } }
    if (this.ac && this.ac.state === 'suspended') { try { this.ac.resume(); } catch (e) { /* ignore */ } }
  },
  tone(freq, dur, type = 'sine', vol = 0.15, slide = 0) {
    const ac = this.ac; if (!ac) return;
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, ac.currentTime);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq + slide), ac.currentTime + dur);
    g.gain.setValueAtTime(vol, ac.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + dur);
    o.connect(g).connect(ac.destination); o.start(); o.stop(ac.currentTime + dur);
  },
  thud() { this.tone(110, 0.18, 'square', 0.12, -70); },
  clash() { this.tone(180, 0.12, 'sawtooth', 0.12, -120); this.tone(90, 0.25, 'square', 0.1, -50); },
  moo() { this.tone(140, 0.6, 'sawtooth', 0.07, -60); },
  crunch() { this.tone(900, 0.06, 'square', 0.05, -500); },
  whistle() { this.tone(2200, 0.25, 'sine', 0.08); setTimeout(() => this.tone(2400, 0.4, 'sine', 0.08), 260); },
  pickup() { this.tone(600, 0.08, 'triangle', 0.08, 400); },
  crash() { this.tone(70, 0.5, 'sawtooth', 0.14, -40); this.tone(320, 0.18, 'square', 0.06, -260); setTimeout(() => this.tone(180, 0.2, 'square', 0.05, -120), 90); },
  snore() { this.tone(70, 0.5, 'triangle', 0.08, 30); },
};

// ---------------------------------------------------------------- world
const FIELD = { x: 1750, y: 1150, w: 1300, h: 850 };   // main arena football field
const NORTH = { x: 1550, y: 150, w: 1550, h: 820 };     // northern hut cluster
const MARKET = { x: 3300, y: 2250, w: 560, h: 500 };
let obstacles = [], slowZones = [], fencedPlots = [], sacks = [], watchSpots = [], trees = [], roads = [], grid = null;
const GRID = 200, GW = Math.ceil(WW / GRID), GH = Math.ceil(WH / GRID);

function inRect(x, y, r, m = 0) { return x > r.x - m && x < r.x + r.w + m && y > r.y - m && y < r.y + r.h + m; }
function addRect(x, y, w, h, kind, extra = {}) { const o = { type: 'rect', x, y, w, h, kind, ...extra }; obstacles.push(o); return o; }
function addCircle(x, y, r, kind, extra = {}) { const o = { type: 'circle', x, y, r, kind, ...extra }; obstacles.push(o); return o; }

function buildGrid() {
  grid = Array.from({ length: GW * GH }, () => []);
  for (const o of obstacles) {
    const x0 = o.type === 'rect' ? o.x : o.x - o.r, y0 = o.type === 'rect' ? o.y : o.y - o.r;
    const x1 = o.type === 'rect' ? o.x + o.w : o.x + o.r, y1 = o.type === 'rect' ? o.y + o.h : o.y + o.r;
    for (let gx = clamp(Math.floor(x0 / GRID), 0, GW - 1); gx <= clamp(Math.floor(x1 / GRID), 0, GW - 1); gx++)
      for (let gy = clamp(Math.floor(y0 / GRID), 0, GH - 1); gy <= clamp(Math.floor(y1 / GRID), 0, GH - 1); gy++)
        grid[gy * GW + gx].push(o);
  }
}
function nearObstacles(x, y, r, out) {
  out.length = 0;
  const gx0 = clamp(Math.floor((x - r) / GRID), 0, GW - 1), gx1 = clamp(Math.floor((x + r) / GRID), 0, GW - 1);
  const gy0 = clamp(Math.floor((y - r) / GRID), 0, GH - 1), gy1 = clamp(Math.floor((y + r) / GRID), 0, GH - 1);
  for (let gx = gx0; gx <= gx1; gx++) for (let gy = gy0; gy <= gy1; gy++) {
    const c = grid[gy * GW + gx];
    for (let i = 0; i < c.length; i++) if (!out.includes(c[i])) out.push(c[i]);
  }
  return out;
}
const _near = [];
function blocked(x, y, r, isBull) {
  if (x < r || y < r || x > WW - r || y > WH - r) return true;
  const list = grid ? nearObstacles(x, y, r, _near) : obstacles;
  for (const o of list) {
    if (o.bullOnly && !isBull) continue;
    if (o.type === 'rect') {
      const cx = clamp(x, o.x, o.x + o.w), cy = clamp(y, o.y, o.y + o.h);
      if ((x - cx) ** 2 + (y - cy) ** 2 < r * r) return true;
    } else if ((x - o.x) ** 2 + (y - o.y) ** 2 < (r + o.r) ** 2) return true;
  }
  return false;
}
// push a circle entity out of obstacles; returns true if it hit something
// Cancel the part of the velocity that pushes into an obstacle so entities slide along it.
// Round things (trees, huts) also get a sideways nudge when hit head-on, so you glance off
// them instead of getting pinned.
function slide(e, nx, ny, round) {
  if (e.vx === undefined) return;
  const vn = e.vx * nx + e.vy * ny;
  if (vn >= 0) return;
  e.vx -= vn * nx; e.vy -= vn * ny;
  if (!round) return;
  const tx = -ny, ty = nx, vt = e.vx * tx + e.vy * ty;
  if (Math.abs(vt) < -vn * 0.6) {
    const side = vt !== 0 ? Math.sign(vt) : (e.slideSide || 1);
    e.slideSide = side;
    e.vx += tx * side * -vn * 0.9; e.vy += ty * side * -vn * 0.9;
  }
}
// returns 0 (no hit), 1 (hit a wall/fence/building) or 2 (glanced off something round)
function resolve(e, isBull) {
  let hit = false, smashO = null, smashV = 0;
  const pvx = e.vx, pvy = e.vy;
  const list = nearObstacles(e.x, e.y, e.r, _near).slice();
  for (const o of list) {
    if (o.bullOnly && !isBull) continue;
    if (o.type === 'rect') {
      const cx = clamp(e.x, o.x, o.x + o.w), cy = clamp(e.y, o.y, o.y + o.h);
      let dx = e.x - cx, dy = e.y - cy; const d2 = dx * dx + dy * dy;
      if (d2 < e.r * e.r) {
        hit = 1;
        if (d2 > 0.0001) { const d = Math.sqrt(d2); e.x = cx + dx / d * e.r; e.y = cy + dy / d * e.r;
          if (isBull && o.hp && e.vx !== undefined) { const v = -(e.vx * dx + e.vy * dy) / d; if (v > smashV) { smashV = v; smashO = o; } }
          slide(e, dx / d, dy / d, false); }
        else { // centre inside rect: push out along smallest axis
          const l = e.x - o.x, rr = o.x + o.w - e.x, t = e.y - o.y, b = o.y + o.h - e.y, m = Math.min(l, rr, t, b);
          if (m === l) e.x = o.x - e.r; else if (m === rr) e.x = o.x + o.w + e.r; else if (m === t) e.y = o.y - e.r; else e.y = o.y + o.h + e.r;
        }
      }
    } else {
      const dx = e.x - o.x, dy = e.y - o.y, d = Math.hypot(dx, dy), m = e.r + o.r;
      if (d < m) { hit = hit || 2; const nx = d > 0.001 ? dx / d : 1, ny = d > 0.001 ? dy / d : 0; e.x = o.x + nx * m; e.y = o.y + ny * m;
        if (isBull && o.hp && e.vx !== undefined) { const v = -(e.vx * nx + e.vy * ny); if (v > smashV) { smashV = v; smashO = o; } }
        slide(e, nx, ny, true); }
    }
  }
  e.x = clamp(e.x, e.r, WW - e.r); e.y = clamp(e.y, e.r, WH - e.r);
  // a bull that slams into a hut, house, stall, fence or tree damages it; if it breaks, the bull ploughs on through
  if (smashO && typeof smashObstacle === 'function' && smashObstacle(e, smashO, smashV)) { e.vx = pvx * 0.8; e.vy = pvy * 0.8; return 0; }
  return hit;
}
function slowAt(x, y, isBull) {
  for (const z of slowZones) if (inRect(x, y, z)) return isBull ? 0.7 : 0.8;
  return 1;
}
function freeSpot(x0, y0, w, h, r, avoid = [], tries = 60) {
  for (let i = 0; i < tries; i++) {
    const x = rand(x0, x0 + w), y = rand(y0, y0 + h);
    if (blocked(x, y, r + 6, true)) continue;
    if (avoid.some(a => inRect(x, y, a, r))) continue;
    return { x, y };
  }
  return null;
}

function genWorld() {
  obstacles = []; slowZones = []; fencedPlots = []; sacks = []; watchSpots = []; trees = []; grid = null;
  roads = [
    { w: 120, pts: [[0, 1575], [1750, 1575]] },
    { w: 120, pts: [[3050, 1575], [WW, 1575]] },
    { w: 90, pts: [[2400, 800], [2400, 1150]] },
    { w: 90, pts: [[2400, 2000], [2400, WH]] },
    { w: 70, pts: [[1450, 400], [1850, 480]] },
    { w: 70, pts: [[2850, 480], [3300, 420], [WW, 420]] },
    { w: 80, pts: [[3050, 1900], [3500, 2250]] },
    { w: 70, pts: [[600, 1575], [600, 0]] },
    { w: 70, pts: [[900, 1575], [900, WH]] },
  ];

  // goal posts on both football fields (small solid obstacles)
  for (const f of [FIELD]) {
    const gy = f.y + f.h / 2;
    for (const gx of [f.x, f.x + f.w]) { addCircle(gx, gy - 55, 5, 'post'); addCircle(gx, gy + 55, 5, 'post'); }
  }
  // the arena has a low wooden barrier that bulls can't cross but people can duck under; it has gates
  // the arena wall is broken into short rail sections with wide gaps, so bulls and people
  // can run straight across the field and out into the town and village
  const fx = FIELD.x - 40, fy = FIELD.y - 40, fw = FIELD.w + 80, fh = FIELD.h + 80, seg = 90, gap = 170;
  const rail = (x, y, w, h) => addRect(x, y, w, h, 'rail', { bullOnly: true });
  for (let t = gap / 2; t + seg <= fw - gap / 2; t += seg + gap) { rail(fx + t, fy, seg, 8); rail(fx + t, fy + fh, seg, 8); }
  for (let t = gap / 2; t + seg <= fh - gap / 2; t += seg + gap) { rail(fx, fy + t, 8, seg); rail(fx + fw, fy + t, 8, seg); }

  // ---- town: narrow streets in the east
  const roofs = ['#a5512f', '#8d9aa5', '#4f7f8c', '#b8432f', '#c7b48a', '#6c7a3e', '#7b5b8c', '#b06a2c'];
  for (let x = 3240; x < WW - 130;) {
    const colW = rand(95, 160);
    for (let y = 110; y < WH - 140;) {
      const h = rand(85, 150);
      const onStreet = y < 1665 && y + h > 1485;
      const onAve = x < 4020 && x + colW > 3860;
      const onMarket = inRect(x + colW / 2, y + h / 2, MARKET, 80);
      if (!onStreet && !onAve && !onMarket) addRect(x, y, colW, h, 'house', { roof: pick(roofs), ridge: Math.random() < 0.5 });
      y += h + rand(34, 85);
    }
    x += colW + rand(36, 88);
  }
  // market stalls
  const canopy = ['#e0482f', '#f2b33d', '#2f8f5b', '#2f6fbf', '#d9476e', '#f07c1c'];
  for (let i = 0; i < 16; i++) {
    const p = freeSpot(MARKET.x + 30, MARKET.y + 30, MARKET.w - 90, MARKET.h - 70, 40);
    if (p) addRect(p.x - 26, p.y - 18, 52, 36, 'stall', { roof: pick(canopy) });
  }

  // ---- farms in the west: maize and sorghum plots, fences that only stop bulls
  for (let px = 70; px < 1420; px += 340) {
    for (let py = 90; py < WH - 200; py += 300) {
      const plot = { x: px + 50, y: py + 45, w: 230, h: 205 }; // ~110px lanes between plots so bulls never wedge
      if (plot.y < 1660 && plot.y + plot.h > 1490) continue; // main road
      if (inRect(600, plot.y + 120, plot, 45) || inRect(900, plot.y + 120, plot, 45)) { /* farm lanes cut plots */ }
      if (Math.abs(plot.x + plot.w / 2 - 600) < 175 && plot.y < 1575) continue;
      if (Math.abs(plot.x + plot.w / 2 - 900) < 175 && plot.y > 1575) continue;
      if (Math.random() < 0.14) { // farmhouse + store instead of a plot
        addRect(plot.x + 40, plot.y + 40, 130, 100, 'farmhouse', { roof: pick(['#b8432f', '#8d9aa5', '#a5512f']) });
        sacks.push({ x: plot.x + 110, y: plot.y + 175, t: 0 });
        continue;
      }
      slowZones.push({ ...plot, crop: Math.random() < 0.65 ? 'maize' : 'sorghum' });
      if (Math.random() < 0.35) {
        const s = 8, g = 120, side = randi(0, 3), side2 = side ^ 1; // gates on two opposite sides
        const segs = [
          [plot.x, plot.y, plot.w, s], [plot.x, plot.y + plot.h, plot.w + s, s],
          [plot.x, plot.y, s, plot.h], [plot.x + plot.w, plot.y, s, plot.h],
        ];
        const normals = [[0, -1], [0, 1], [-1, 0], [1, 0]];
        fencedPlots.push({ x: plot.x, y: plot.y, w: plot.w + s, h: plot.h + s, gates: [side, side2].map(k => ({
          x: k < 2 ? plot.x + plot.w / 2 : k === 2 ? plot.x : plot.x + plot.w + s,
          y: k >= 2 ? plot.y + plot.h / 2 : k === 0 ? plot.y : plot.y + plot.h + s,
          nx: normals[k][0], ny: normals[k][1] })) });
        segs.forEach((sg, i) => {
          if (i === side || i === side2) { // gate in the middle
            if (sg[2] > sg[3]) { const half = (sg[2] - g) / 2; addRect(sg[0], sg[1], half, s, 'fence', { bullOnly: true }); addRect(sg[0] + half + g, sg[1], half, s, 'fence', { bullOnly: true }); }
            else { const half = (sg[3] - g) / 2; addRect(sg[0], sg[1], s, half, 'fence', { bullOnly: true }); addRect(sg[0], sg[1] + half + g, s, half, 'fence', { bullOnly: true }); }
          } else addRect(sg[0], sg[1], sg[2], sg[3], 'fence', { bullOnly: true });
        });
      }
    }
  }

  // ---- village huts to the south
  for (let i = 0; i < 14; i++) {
    const p = freeSpot(1500, 2180, 1650, 950, 110, [FIELD]);
    if (p) addCircle(p.x, p.y, rand(26, 40), 'hut');
  }
  for (let i = 0; i < 9; i++) {
    const p = freeSpot(NORTH.x + 60, NORTH.y + 60, NORTH.w - 120, NORTH.h - 120, 110, [FIELD]);
    if (p) addCircle(p.x, p.y, rand(26, 38), 'hut');
  }
  // school + church in the north village
  addRect(1500, 120, 260, 110, 'house', { roof: '#4f7f8c', ridge: true });
  addRect(2950, 600, 180, 120, 'house', { roof: '#c7b48a', ridge: true });
  addRect(1250, 2050, 160, 110, 'house', { roof: '#b8432f', ridge: true });

  // ---- trees (acacias) everywhere open
  const keepClear = [FIELD, MARKET, { x: FIELD.x - 120, y: FIELD.y - 120, w: FIELD.w + 240, h: FIELD.h + 240 }];
  for (let i = 0; i < 55; i++) {
    const p = freeSpot(40, 40, WW - 80, WH - 80, 70, keepClear.concat(slowZones));
    if (!p) continue;
    if (p.x > 3200 && Math.random() < 0.7) continue; // fewer trees in town
    const o = addCircle(p.x, p.y, 9, 'tree');
    trees.push({ x: p.x, y: p.y, r: rand(36, 62), shade: rand(0, 1), o });
  }
  // extra corn sacks around the map
  const sackZones = [
    [1450, 1100, 250, 900], [3100, 1100, 150, 900], [1600, 2100, 1500, 900], [MARKET.x, MARKET.y, MARKET.w, MARKET.h],
    [80, 80, 1350, 3000], [3250, 80, 1450, 3000], [1700, 820, 1300, 300],
  ];
  for (const z of sackZones) for (let i = 0; i < 2; i++) { const p = freeSpot(...z, 16, [FIELD]); if (p) sacks.push({ x: p.x, y: p.y, t: 0 }); }
  buildGrid();

  // crowd watch positions around the arena (outside the barrier)
  for (let i = 0; i < 80; i++) {
    const side = i % 4, t = rand(0.05, 0.95), off = rand(60, 120);
    let x, y;
    if (side === 0) { x = FIELD.x + FIELD.w * t; y = FIELD.y - off; }
    else if (side === 1) { x = FIELD.x + FIELD.w * t; y = FIELD.y + FIELD.h + off; }
    else if (side === 2) { x = FIELD.x - off; y = FIELD.y + FIELD.h * t; }
    else { x = FIELD.x + FIELD.w + off; y = FIELD.y + FIELD.h * t; }
    if (!blocked(x, y, 12, false)) watchSpots.push({ x, y });
  }
}

// ---------------------------------------------------------------- background pre-render
let bg = null, mini = null;
const MINI_W = 210, MINI_H = 140;
// scale < 1 makes a smaller ground texture (the 3D view uses one with no obstacles baked in)
function renderBackground(scale = 1, withObstacles = true) {
  bg = document.createElement('canvas'); bg.width = Math.round(WW * scale); bg.height = Math.round(WH * scale);
  const g = bg.getContext('2d');
  g.scale(scale, scale);
  g.fillStyle = '#86a14a'; g.fillRect(0, 0, WW, WH);
  // grass + dry patches
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = pick(['rgba(70,110,40,0.10)', 'rgba(160,150,80,0.12)', 'rgba(110,140,60,0.12)', 'rgba(190,160,100,0.10)']);
    g.beginPath(); g.ellipse(rand(0, WW), rand(0, WH), rand(20, 120), rand(15, 80), rand(0, TAU), 0, TAU); g.fill();
  }
  // town and village earth
  g.fillStyle = '#c9a26f';
  roundRect(g, 3180, 60, WW - 3220, WH - 120, 60); g.fill();
  g.fillStyle = 'rgba(201,162,111,0.75)';
  g.beginPath(); g.ellipse(2320, 2650, 900, 520, 0, 0, TAU); g.fill();
  g.fillStyle = '#d8b07a'; roundRect(g, MARKET.x, MARKET.y, MARKET.w, MARKET.h, 30); g.fill();
  // roads
  for (const r of roads) {
    g.lineCap = 'round'; g.lineJoin = 'round';
    g.strokeStyle = '#b98b5c'; g.lineWidth = r.w;
    g.beginPath(); r.pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.stroke();
    g.strokeStyle = 'rgba(225,190,140,0.5)'; g.lineWidth = r.w * 0.45; g.stroke();
  }
  // football fields
  drawPitch(g, FIELD, ['#5f9a3c', '#6aa646'], 'rgba(255,255,255,0.85)');
  g.fillStyle = 'rgba(201,162,111,0.75)'; g.beginPath(); g.ellipse(NORTH.x + NORTH.w / 2, NORTH.y + NORTH.h / 2, NORTH.w / 2, NORTH.h / 2, 0, 0, TAU); g.fill();
  // crops
  for (const z of slowZones) {
    g.fillStyle = '#7b5232'; g.fillRect(z.x, z.y, z.w, z.h);
    const vertical = z.w < z.h;
    for (let r = 12; r < (vertical ? z.w : z.h); r += 18) {
      for (let s = 8; s < (vertical ? z.h : z.w); s += 14) {
        const x = vertical ? z.x + r : z.x + s, y = vertical ? z.y + s : z.y + r;
        g.fillStyle = z.crop === 'maize' ? pick(['#4f8a2c', '#5c9a33', '#447a26']) : pick(['#7c8a2c', '#8a7a2a']);
        g.beginPath(); g.arc(x + rand(-2, 2), y + rand(-2, 2), rand(4, 7), 0, TAU); g.fill();
        if (z.crop === 'sorghum' && Math.random() < 0.6) { g.fillStyle = '#a2432a'; g.beginPath(); g.arc(x, y, 2.5, 0, TAU); g.fill(); }
        if (z.crop === 'maize' && Math.random() < 0.15) { g.fillStyle = '#e8c547'; g.beginPath(); g.arc(x, y, 2, 0, TAU); g.fill(); }
      }
    }
  }
  // static obstacles
  if (withObstacles) for (const o of obstacles) drawObstacle(g, o);
  // minimap
  mini = document.createElement('canvas'); mini.width = MINI_W; mini.height = MINI_H;
  const m = mini.getContext('2d');
  m.drawImage(bg, 0, 0, MINI_W, MINI_H);
  if (!withObstacles) { m.save(); m.scale(MINI_W / WW, MINI_H / WH); for (const o of obstacles) drawObstacle(m, o); m.restore(); }
}
function roundRect(g, x, y, w, h, r) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}
function drawPitch(g, f, stripes, line) {
  const n = 12;
  for (let i = 0; i < n; i++) { g.fillStyle = stripes[i % 2]; g.fillRect(f.x + (f.w / n) * i, f.y, f.w / n + 1, f.h); }
  g.strokeStyle = line; g.lineWidth = 5;
  g.strokeRect(f.x, f.y, f.w, f.h);
  g.beginPath(); g.moveTo(f.x + f.w / 2, f.y); g.lineTo(f.x + f.w / 2, f.y + f.h); g.stroke();
  g.beginPath(); g.arc(f.x + f.w / 2, f.y + f.h / 2, f.h * 0.14, 0, TAU); g.stroke();
  const bw = f.w * 0.13, bh = f.h * 0.45;
  g.strokeRect(f.x, f.y + f.h / 2 - bh / 2, bw, bh); g.strokeRect(f.x + f.w - bw, f.y + f.h / 2 - bh / 2, bw, bh);
}
function drawObstacle(g, o) {
  if (o.kind === 'house' || o.kind === 'farmhouse') {
    g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(o.x + 7, o.y + 9, o.w, o.h);
    g.fillStyle = '#e9dcc0'; g.fillRect(o.x - 2, o.y - 2, o.w + 4, o.h + 4);
    g.fillStyle = o.roof; g.fillRect(o.x, o.y, o.w, o.h);
    g.strokeStyle = 'rgba(0,0,0,0.14)'; g.lineWidth = 2;
    for (let x = o.x + 8; x < o.x + o.w; x += 9) { g.beginPath(); g.moveTo(x, o.y); g.lineTo(x, o.y + o.h); g.stroke(); }
    if (o.ridge) { g.strokeStyle = 'rgba(255,255,255,0.25)'; g.lineWidth = 4; g.beginPath(); g.moveTo(o.x, o.y + o.h / 2); g.lineTo(o.x + o.w, o.y + o.h / 2); g.stroke(); }
  } else if (o.kind === 'stall') {
    g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(o.x + 4, o.y + 6, o.w, o.h);
    g.fillStyle = o.roof; g.fillRect(o.x, o.y, o.w, o.h);
    g.fillStyle = 'rgba(255,255,255,0.35)';
    for (let x = o.x; x < o.x + o.w; x += 13) g.fillRect(x, o.y, 6, o.h);
  } else if (o.kind === 'hut') {
    g.fillStyle = 'rgba(0,0,0,0.25)'; g.beginPath(); g.arc(o.x + 6, o.y + 8, o.r, 0, TAU); g.fill();
    const grd = g.createRadialGradient(o.x - o.r * 0.3, o.y - o.r * 0.3, 2, o.x, o.y, o.r);
    grd.addColorStop(0, '#d8b46a'); grd.addColorStop(1, '#94703a');
    g.fillStyle = grd; g.beginPath(); g.arc(o.x, o.y, o.r, 0, TAU); g.fill();
    g.strokeStyle = 'rgba(80,55,20,0.45)'; g.lineWidth = 1.5;
    for (let a = 0; a < TAU; a += TAU / 14) { g.beginPath(); g.moveTo(o.x, o.y); g.lineTo(o.x + Math.cos(a) * o.r, o.y + Math.sin(a) * o.r); g.stroke(); }
    g.fillStyle = '#6e4f22'; g.beginPath(); g.arc(o.x, o.y, 4, 0, TAU); g.fill();
  } else if (o.kind === 'fence' || o.kind === 'rail') {
    g.fillStyle = o.kind === 'rail' ? '#efe6d0' : '#7a5530'; g.fillRect(o.x, o.y, o.w, o.h);
    g.fillStyle = o.kind === 'rail' ? '#a33' : '#5a3a1e';
    const horiz = o.w > o.h;
    for (let t = 0; t < (horiz ? o.w : o.h); t += 26) g.fillRect(horiz ? o.x + t : o.x - 2, horiz ? o.y - 2 : o.y + t, o.kind === 'rail' ? 6 : 5, o.kind === 'rail' ? 12 : 5);
  } else if (o.kind === 'post') {
    g.fillStyle = '#fff'; g.beginPath(); g.arc(o.x, o.y, o.r, 0, TAU); g.fill();
  } else if (o.kind === 'tree') {
    g.fillStyle = '#5b3d22'; g.beginPath(); g.arc(o.x, o.y, o.r, 0, TAU); g.fill();
  }
}

// ---------------------------------------------------------------- entities
const HIDES = [['#3a2418', '#f1e8d8'], ['#8a4a22', '#f3ead9'], ['#1e1a17', '#ffffff'], ['#a8632f', '#5a2c12'], ['#d9cdb6', '#6b3b1d'], ['#5a3320', '#e4d2b0']];
const SHIRTS = ['#e0482f', '#f2b33d', '#2f8f5b', '#2f6fbf', '#d9476e', '#f07c1c', '#7d4fb0', '#1aa3a3', '#ffffff', '#c23b6a', '#3f8f2f', '#e8d24a'];
const SKINS = ['#5a3520', '#6b4026', '#4a2c1a', '#7a4a2a', '#3e2516'];

class Bull {
  constructor(x, y, i) {
    this.x = x; this.y = y; this.vx = 0; this.vy = 0; this.r = T.bullR; this.i = i;
    this.angle = rand(0, TAU); this.hide = HIDES[i % HIDES.length];
    this.blind = 0; this.blindSafe = 0; this.blindDir = 0; this.blindT = 0; this.charge = 0; this.wind = 0; this.lunge = 0; this.lungeCd = 0; this.lungeDir = 0; this.toss = 0; this.chargeCd = rand(0, 1.5); this.stun = 0; this.sleep = 0; this.drowsy = 0; this.drowsyDecay = 0;
    this.human = null; this.ai = { t: 0, target: null, wander: null, circle: Math.random() < 0.5 ? 1 : -1 };
    this.name = 'Bull ' + (i + 1); this.hits = 0; this.mooT = rand(3, 10); this.anim = 0; this.hitBy = new Map();
  }
}
class Person {
  constructor(x, y, home) {
    this.x = x; this.y = y; this.vx = 0; this.vy = 0; this.r = T.personR; this.angle = rand(0, TAU);
    this.shirt = pick(SHIRTS); this.skin = pick(SKINS); this.hat = Math.random() < 0.3 ? pick(['#e8d7a8', '#c23b2f', '#222', '#2f6fbf']) : null;
    this.home = home; this.downed = 0; this.immune = 0; this.anim = rand(0, 10);
    this.speed = rand(0.85, 1.15); this.dodge = 0; this.dodgeCd = 0; this.human = null; this.brave = Math.random() < 0.12; this.corn = this.brave ? 2 : 0; this.cloths = this.brave && Math.random() < 0.2 ? 1 : 0; this.throwCd = rand(0, 3);
    this.ai = { t: rand(0, 0.3), dir: null, wander: null, flee: false };
    this.stamina = 1; this.cheer = rand(0, TAU);
  }
}

// ---------------------------------------------------------------- game state
const S = {
  mode: 'title', // title | play | over
  roles: ['bull', null], // P1 role, P2 role (null = not joined)
  t: 0, phaseIdx: 0, phaseT: 0, phase: 'fight',
  bulls: [], people: [], corns: [], piles: [], parts: [], floaters: [], feed: [],
  score: { bulls: 0, crowd: 0 }, help: { team: 'bulls', k: 0, told: false }, players: [], banner: null, shake: 0,
  stats: { peopleHit: 0, bullClashes: 0, bullsSlept: 0, cornThrown: 0 },
};

function startMatch() {
  genWorld();
  for (const o of obstacles) { const hp = T.smashHp[o.kind]; if (hp) o.hp = o.maxHp = hp; }
  if (R3) renderBackground(0.75, false); else renderBackground();
  S.t = 0; S.phaseIdx = 0; S.phase = T.matchPhases[0][0]; S.phaseT = T.matchPhases[0][1];
  S.bulls = []; S.people = []; S.corns = []; S.piles = []; S.parts = []; S.floaters = []; S.feed = []; S.fx = []; S.sparks = []; S.cloths = []; S.clothItems = []; S.hitStop = 0; S.banner = null; S.shake = 0;
  S.help = { team: 'bulls', k: 0, told: false }; ZONE.r = Infinity; ZONE.step = -1; Feel.kx = Feel.ky = 0;
  S.score = { bulls: 0, crowd: 0 }; S.stats = { peopleHit: 0, bullClashes: 0, bullsSlept: 0, cornThrown: 0, bullsBlinded: 0, smashed: 0 };
  for (let i = 0; i < 5; i++) S.bulls.push(new Bull(FIELD.x + 250 + (i % 3) * 400 + rand(-40, 40), FIELD.y + 250 + Math.floor(i / 3) * 350 + rand(-40, 40), i));
  // crowd: watchers, farmers, townsfolk, villagers
  const spots = watchSpots.slice().sort(() => Math.random() - 0.5);
  for (let i = 0; i < Math.min(48, spots.length); i++) { const s = spots[i]; S.people.push(new Person(s.x, s.y, { type: 'watch', x: s.x, y: s.y })); }
  const areas = [['farm', 80, 80, 1350, 3000, 14], ['town', 3250, 100, 1450, 3000, 14], ['village', 1500, 2150, 1650, 950, 10], ['village', NORTH.x, NORTH.y, NORTH.w, NORTH.h, 8]];
  for (const [type, x, y, w, h, n] of areas) for (let i = 0; i < n; i++) {
    const p = freeSpot(x, y, w, h, 12); if (p) S.people.push(new Person(p.x, p.y, { type, x: p.x, y: p.y, area: { x, y, w, h } }));
  }
  // humans
  S.players = [];
  const activeRoles = S.roles.map((r, i) => [r, i]).filter(([r]) => r);
  let bullSlot = 0;
  for (const [role, idx] of activeRoles) {
    const pl = { idx, role, cam: { x: 0, y: 0 }, ent: null, color: idx === 0 ? '#ffd23f' : '#3fd2ff' };
    if (role === 'bull') {
      const b = S.bulls[bullSlot++]; b.human = pl; b.name = 'P' + (idx + 1) + ' Bull'; pl.ent = b;
    } else {
      const s = watchSpots[(idx * 17) % watchSpots.length];
      const p = new Person(s.x, s.y, { type: 'watch', x: s.x, y: s.y });
      p.human = pl; p.corn = T.cornStart; p.cloths = T.clothStart; p.shirt = pl.color; S.people.push(p); pl.ent = p;
    }
    pl.cam.x = pl.ent.x; pl.cam.y = pl.ent.y;
    S.players.push(pl);
  }
  AIP.join(); // AI players fill the empty places (players.js)
  for (const p of S.people) if (p.bot) p.cloths = T.clothStart;
  if (R3) R3.build(bg);
  S.mode = 'play';
  announce('BULL FIGHT!', 'The crowd gathers at the football field');
  Sound.whistle();
}

function announce(title, sub) { S.banner = { title, sub, t: 2.6 }; }
function feed(msg, color = '#fff') { S.feed.unshift({ msg, color, t: 4 }); if (S.feed.length > 5) S.feed.pop(); }
function floater(x, y, txt, color) { S.floaters.push({ x, y, txt, color, t: 1.2 }); }
function addScore(team, n, x, y) {
  S.score[team] += n;
  if (x !== undefined) floater(x, y, '+' + n, team === 'bulls' ? '#ff5a3c' : '#ffe14d');
}
function dust(x, y, n, color = 'rgba(190,160,110,', spread = 1) {
  for (let i = 0; i < n; i++) S.parts.push({ x, y, vx: rand(-60, 60) * spread, vy: rand(-60, 60) * spread, t: rand(0.4, 0.9), max: 0.9, r: rand(4, 10), c: color });
}

// ---------------------------------------------------------------- update
function update(dt) {
  for (let i = 0; i < 2; i++) padState[i] = readPad(i);
  if (S.mode !== 'play') { updateMenus(); return; }
  const padStart = (padState[0] && padState[0].startPressed) || (padState[1] && padState[1].startPressed);
  if (pressed['Escape'] || pressed['KeyP'] || padStart) {
    if (!S.paused) openPause();
    else if (!S.menu || S.menu.screen === 'main' || pressed['KeyP'] || padStart) closePause();
    else S.menu = { screen: 'main', sel: 1 };
  } else if (S.paused) updatePauseMenu();
  if (S.paused) return;
  updateFx(dt); Feel.update(dt);
  if (S.hitStop > 0) { S.hitStop -= dt; return; } // a tiny freeze-frame sells a big hit

  S.t += dt; S.phaseT -= dt;
  if (S.phaseT <= 0) {
    S.phaseIdx++;
    if (S.phaseIdx >= T.matchPhases.length) { endMatch(); return; }
    S.phase = T.matchPhases[S.phaseIdx][0]; S.phaseT = T.matchPhases[S.phaseIdx][1];
    Sound.whistle();
    const last = S.phaseIdx === T.matchPhases.length - 1;
    if (S.phase === 'stampede') { announce(last ? 'FINAL STAMPEDE!' : 'STAMPEDE!', last ? 'Dust is closing in. Get to the football field!' : 'The bulls break loose! Run, dodge, throw corn!'); Sound.moo(); S.shake = 0.6; }
    else announce('BULL FIGHT!', 'Bulls return to the field. Crowd: back to the stands');
  }

  updateZone(); updateHelp(dt);
  for (const pl of S.players) updatePlayer(pl, dt);
  AIP.update(dt);
  for (const b of S.bulls) updateBull(b, dt);
  for (const p of S.people) updatePerson(p, dt);
  separatePeople();
  bullCollisions();
  updateCorn(dt);
  updateCloth(dt);
  for (const s of sacks) if (s.t > 0) s.t -= dt;

  if (S.phase === 'stampede') for (const pl of S.players) if (pl.role === 'runner' && pl.ent.downed <= 0 && outsideZone(pl.ent.x, pl.ent.y, 0) <= 0) { pl.survive = (pl.survive || 0) + dt; if (pl.survive >= 1) { pl.survive -= 1; addScore('crowd', T.score.survivePerSec); pl.pts = (pl.pts || 0) + T.score.survivePerSec; } }

  for (const p of S.parts) { p.t -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.92; p.vy *= 0.92; }
  S.parts = S.parts.filter(p => p.t > 0);
  for (const f of S.floaters) { f.t -= dt; f.y -= 30 * dt; }
  S.floaters = S.floaters.filter(f => f.t > 0);
  for (const f of S.feed) f.t -= dt;
  S.feed = S.feed.filter(f => f.t > 0);
  if (S.banner) { S.banner.t -= dt; if (S.banner.t <= 0) S.banner = null; }
  S.shake = Math.max(0, S.shake - dt);

  for (const pl of S.players) { pl.cam.x += (pl.ent.x - pl.cam.x) * Math.min(1, dt * 5); pl.cam.y += (pl.ent.y - pl.cam.y) * Math.min(1, dt * 5); }
}

function updatePlayer(pl, dt) {
  const inp = readInput(pl.idx);
  pl.input = inp;
  const e = pl.ent;
  if (pl.role === 'bull') {
    if (e.sleep > 0 || e.stun > 0) return;
    if (inp.actPressed && e.chargeCd <= 0 && e.charge <= 0) startCharge(e);
  } else {
    if (e.downed > 0) return;
    let tap = detectDoubleTap(pl.idx, inp, S.t);
    const pd = padState[pl.idx];
    if (pd && pd.dodgePressed) {   // one-button dive: the way you are steering, or the way you face
      if (Math.hypot(inp.x, inp.y) > 0.2) tap = [inp.sx, inp.sy];
      else if (e.dodgeCd <= 0 && e.dodge <= 0) startDodge(e, e.angle);
    }
    if (tap && e.dodgeCd <= 0 && e.dodge <= 0) { const [wx, wy] = toWorld(tap[0], tap[1]); startDodge(e, Math.atan2(wy, wx)); }
    if (inp.actPressed) {
      if (e.corn > 0) throwCorn(e, e.angle);
      else feed('P' + (pl.idx + 1) + ': out of corn! Grab a sack', pl.color);
    }
    if (inp.clothPressed) {
      if (e.cloths > 0) throwCloth(e, e.angle);
      else feed('P' + (pl.idx + 1) + ': no red cloth! Sacks have them', pl.color);
    }
  }
}

function startCharge(b) {
  b.wind = b.human ? T.windUpPlayer : T.windUp; b.windMax = b.wind; b.chargeCd = T.chargeCd + T.chargeTime;
  dust(b.x, b.y, 8);
  if (Math.random() < 0.5 || b.human) Sound.moo();
}

function steer(e, dx, dy, isBull, probe) {
  // choose a direction close to (dx,dy) that isn't blocked a short distance ahead
  const base = Math.atan2(dy, dx);
  if (!blocked(e.x + Math.cos(base) * probe, e.y + Math.sin(base) * probe, e.r, isBull)) return base;
  for (let k = 1; k <= 6; k++) {
    // keep detouring round the same side as last time, so we slide along a fence instead of dithering
    const first = e.steerSide || 1;
    for (const s of [first, -first]) {
      const a = base + s * k * 0.42;
      if (!blocked(e.x + Math.cos(a) * probe, e.y + Math.sin(a) * probe, e.r, isBull)) { e.steerSide = s; e.steerHold = 1.2; return a; }
    }
  }
  return base + Math.PI;
}

function moveEntity(e, desiredAngle, speed, accel, dt, isBull) {
  if (e.steerHold > 0 && (e.steerHold -= dt) <= 0) e.steerSide = 0;
  const slow = slowAt(e.x, e.y, isBull) * (outsideZone(e.x, e.y, 0) > 0 ? DUST_SLOW : 1);
  const tx = desiredAngle === null ? 0 : Math.cos(desiredAngle) * speed * slow;
  const ty = desiredAngle === null ? 0 : Math.sin(desiredAngle) * speed * slow;
  const k = Math.min(1, accel * dt);
  e.vx += (tx - e.vx) * k; e.vy += (ty - e.vy) * k;
  e.x += e.vx * dt; e.y += e.vy * dt;
  return resolve(e, isBull);
}

function updateBull(b, dt) {
  b.chargeCd = Math.max(0, b.chargeCd - dt * (b.charge > 0 ? 1 : 1 + 0.7 * helpFor('bulls')));
  if (b.stun > 0 || b.sleep > 0) b.wind = 0;
  b.lungeCd = Math.max(0, b.lungeCd - dt); b.toss = Math.max(0, b.toss - dt); b.smashCd = Math.max(0, (b.smashCd || 0) - dt);
  b.stun = Math.max(0, b.stun - dt);
  for (const [k, v] of b.hitBy) { if (v - dt <= 0) b.hitBy.delete(k); else b.hitBy.set(k, v - dt); }
  if (b.drowsy > 0) { b.drowsyDecay += dt; if (b.drowsyDecay > 18) { b.drowsy--; b.drowsyDecay = 0; } }
  if (b.sleep > 0) {
    b.sleep -= dt; b.vx *= 0.85; b.vy *= 0.85; b.x += b.vx * dt; b.y += b.vy * dt; resolve(b, true);
    if (Math.random() < dt * 0.6) Sound.snore();
    if (b.sleep <= 0) { feed(b.name + ' woke up!', '#ff8a5c'); b.stun = 0.5; }
    return;
  }
  if (b.stun > 0) { b.vx *= 0.9; b.vy *= 0.9; b.x += b.vx * dt; b.y += b.vy * dt; resolve(b, true); return; }

  let desired = null, speed = T.bullWalk, accel = 3.2;
  b.blindSafe = Math.max(0, b.blindSafe - dt);
  if (b.blind > 0) {
    b.blind -= dt;
    if (b.blind <= 0) shakeOffCloth(b);
  }
  // a bull lunges at anyone who strays right in front of its horns (not with a cloth over its eyes)
  if (b.blind <= 0 && b.wind <= 0 && b.charge <= 0 && b.lunge <= 0 && b.lungeCd <= 0) {
    let best = null, bd = T.lungeRange;
    for (const p of S.people) {
      if (p.downed > 0 || p.immune > 0) continue;
      const dx = p.x - b.x, dy = p.y - b.y, d = Math.hypot(dx, dy);
      if (d < bd && Math.abs(angDiff(b.angle, Math.atan2(dy, dx))) < T.lungeArc) { bd = d; best = p; }
    }
    if (best) { b.lunge = T.lungeTime; b.lungeCd = T.lungeCd; b.lungeDir = Math.atan2(best.y - b.y, best.x - b.x); b.toss = 0.35; dust(b.x, b.y, 5); }
  }
  if (b.wind > 0) { // pawing the ground: it can still turn a little, then it goes
    b.wind -= dt;
    const ctl = b.human || b.bot, inp = ctl && ctl.input;
    const to = inp ? (inp.x || inp.y ? Math.atan2(inp.y, inp.x) : null) : b.ai.target ? Math.atan2(b.ai.target.y - b.y, b.ai.target.x - b.x) : null;
    if (to !== null) b.angle += clamp(angDiff(b.angle, to), -1, 1) * 3.2 * dt;
    b.anim += dt * 9; speed = 0; accel = 10;
    if (Math.random() < dt * 22) S.parts.push({ x: b.x - Math.cos(b.angle) * 16 + rand(-8, 8), y: b.y - Math.sin(b.angle) * 16 + rand(-8, 8), vx: rand(-50, 50) - Math.cos(b.angle) * 60, vy: rand(-50, 50) - Math.sin(b.angle) * 60, t: 0.5, max: 0.5, r: rand(4, 9), c: 'rgba(200,170,120,' });
    if (b.wind <= 0) { b.wind = 0; b.charge = T.chargeTime; }
  } else if (b.lunge > 0) {
    b.lunge -= dt;
    b.angle += angDiff(b.angle, b.lungeDir) * Math.min(1, dt * 18);
    desired = b.lungeDir; speed = T.lungeSpeed; accel = 16;
  } else if (b.charge > 0) {
    b.charge -= dt;
    let turn = 0;
    const ctl = b.human || b.bot;
    if (ctl) { const inp = ctl.input; if (inp && (inp.x || inp.y)) turn = clamp(angDiff(b.angle, Math.atan2(inp.y, inp.x)), -1, 1) * 1.6 * dt; }
    else if (b.ai.target) turn = clamp(angDiff(b.angle, Math.atan2(b.ai.target.y - b.y, b.ai.target.x - b.x)), -1, 1) * 1.2 * dt;
    b.angle += turn;
    desired = b.angle; speed = T.bullCharge; accel = 9;
    if (Math.random() < 0.6) S.parts.push({ x: b.x - Math.cos(b.angle) * 20 + rand(-8, 8), y: b.y - Math.sin(b.angle) * 20 + rand(-8, 8), vx: rand(-30, 30), vy: rand(-30, 30), t: 0.6, max: 0.6, r: rand(6, 12), c: 'rgba(200,170,120,' });
  } else if (b.human || b.bot) {
    const inp = (b.human || b.bot).input;
    if (inp.x || inp.y) desired = Math.atan2(inp.y, inp.x);
    speed = T.bullWalk * (inp.sprint ? 1.25 : 1);
    if (b.blind > 0 && desired !== null) { desired += Math.sin(S.t * 2.7 + b.i) * 0.9; speed *= 0.75; } // can't see: steering wobbles
  } else if (b.blind > 0) { // confused: stumble about in random directions
    b.blindT -= dt;
    if (b.blindT <= 0) { b.blindT = rand(0.4, 1.0); b.blindDir = b.angle + rand(-2, 2); }
    desired = steer(b, Math.cos(b.blindDir), Math.sin(b.blindDir), true, 40); speed = T.bullWalk * 0.6;
    if (Math.random() < dt * 0.8) Sound.moo();
  } else {
    [desired, speed] = bullAI(b, dt);
    const sp0 = Math.hypot(b.vx, b.vy);
    b.ai.stuck = desired !== null && sp0 < 40 ? (b.ai.stuck || 0) + dt : 0;
    if (b.ai.stuck > 1.2) { // give up on this target for a bit and wander somewhere else
      b.ai.stuck = 0; b.ai.target = null; b.ai.t = 2.5;
      b.ai.wander = { x: clamp(b.x + rand(-500, 500), 100, WW - 100), y: clamp(b.y + rand(-500, 500), 100, WH - 100) };
    }
  }
  const hitWall = moveEntity(b, desired, speed, accel, dt, true);
  if (desired !== null && b.wind <= 0 && b.charge <= 0 && b.lunge <= 0) b.angle += angDiff(b.angle, desired) * Math.min(1, dt * 6);
  const sp = Math.hypot(b.vx, b.vy);
  b.anim += sp * dt * 0.08;
  if (b.charge > 0 && hitWall === 1 && sp < T.bullCharge * 0.6) { // rammed a wall
    b.charge = 0; b.stun = 0.8; S.shake = Math.max(S.shake, 0.25); dust(b.x + Math.cos(b.angle) * 22, b.y + Math.sin(b.angle) * 22, 10); Sound.thud();
  }
  b.mooT -= dt; if (b.mooT < 0) { b.mooT = rand(6, 14); if (!b.human) Sound.moo(); }
}

// fenced farm plots only have two gates; route bulls through the best one so they
// don't wedge against a fence chasing someone on the other side
function routeThrough(b, tx, ty, rect, gates) {
  const inB = inRect(b.x, b.y, rect), tIn = inRect(tx, ty, rect);
  if (inB === tIn) return null;
  let g = null, gd = Infinity;
  for (const G of gates) { const d = Math.hypot(G.x - b.x, G.y - b.y) + Math.hypot(tx - G.x, ty - G.y); if (d < gd) { gd = d; g = G; } }
  const side = inB ? 1 : -1; // +1 heading out along the normal, -1 heading in
  const along = (b.x - g.x) * g.nx + (b.y - g.y) * g.ny; // signed distance from the fence line (outward positive)
  const lateral = Math.abs((b.x - g.x) * g.ny - (b.y - g.y) * g.nx);
  if (lateral < 40 && Math.abs(along) < 60) return [g.x + g.nx * 80 * side, g.y + g.ny * 80 * side];
  return [g.x - g.nx * 50 * side, g.y - g.ny * 50 * side];
}
function viaGate(b, tx, ty) {
  for (const p of fencedPlots) {
    if (!inRect(b.x, b.y, p, 30) && !inRect(tx, ty, p, 0)) continue;
    const r = routeThrough(b, tx, ty, p, p.gates);
    if (r) return r;
  }
  return [tx, ty];
}

function bullAI(b, dt) {
  const ai = b.ai;
  ai.t -= dt;
  // hungry bulls are lured by corn on the ground
  let lure = null, ld = 280 * 280;
  for (const p of S.piles) { const d = dist2(b, p); if (d < ld) { ld = d; lure = p; } }
  if (lure) { ai.target = lure; return [steer(b, lure.x - b.x, lure.y - b.y, true, 40), T.bullWalk * 0.9]; }

  if (ai.t <= 0) {
    ai.t = rand(0.4, 0.8);
    ai.target = null;
    if (S.phase === 'fight') {
      let best = null, bd = Infinity;
      for (const o of S.bulls) if (o !== b && o.sleep <= 0 && inRect(o.x, o.y, FIELD, 60)) { const d = dist2(b, o); if (d < bd) { bd = d; best = o; } }
      // people wandering onto the pitch get chased
      for (const p of S.people) if (p.downed <= 0 && inRect(p.x, p.y, FIELD, -20)) { const d = dist2(b, p) * 0.6; if (d < bd && d < 300 * 300) { bd = d; best = p; } }
      ai.target = best;
    } else {
      let best = null, bd = 650 * 650;
      for (const p of S.people) {
        if (p.downed > 0 || p.immune > 0) continue;
        const d = dist2(b, p) * (p.human ? 0.6 : 1);
        if (d < bd) { bd = d; best = p; }
      }
      ai.target = best;
      // nobody close: go and wreck something instead (huts, houses, stalls, trees)
      if ((!best || bd > 300 * 300) && Math.random() < 0.6) { const o = nearestBreakable(b, 420); if (o) ai.target = { x: obsX(o), y: obsY(o), obs: o }; }
      if (!best && (!ai.wander || dist2(b, ai.wander) < 80 * 80)) {
        // head for a random crowd member far away
        const p = pick(S.people); ai.wander = { x: p.x, y: p.y };
      }
    }
  }
  // fight phase: return to the arena first (through a gate in the barrier)
  if (S.phase === 'fight' && !inRect(b.x, b.y, FIELD, -30)) {
    const [tx, ty] = viaGate(b, FIELD.x + FIELD.w / 2, FIELD.y + FIELD.h / 2);
    return [steer(b, tx - b.x, ty - b.y, true, 45), T.bullReturn];
  }
  let t = ai.target;
  if (t && t.obs && t.obs.dead) t = ai.target = null;
  if (t && t.obs) { // lining up a building or tree to smash
    const dx = t.x - b.x, dy = t.y - b.y, d = Math.hypot(dx, dy), a = Math.atan2(dy, dx);
    if (b.chargeCd <= 0 && d < 280 && Math.abs(angDiff(b.angle, a)) < 0.3) { startCharge(b); return [a, T.bullCharge]; }
    if (d < 140) { ai.t = Math.min(ai.t, 0.2); return [steer(b, -dx, -dy, true, 40), T.bullWalk]; } // back off for a run-up
    return [steer(b, dx, dy, true, 45), T.bullWalk];
  }
  if (t) {
    const dx = t.x - b.x, dy = t.y - b.y, d = Math.hypot(dx, dy), a = Math.atan2(dy, dx);
    if (b.chargeCd <= 0 && d < (t instanceof Bull ? 300 : 240) && Math.abs(angDiff(b.angle, a)) < 0.35 &&
        !blocked(b.x + dx / d * Math.min(d, 90), b.y + dy / d * Math.min(d, 90), b.r * 0.8, true)) {
      startCharge(b);
      return [a, T.bullCharge];
    }
    if (t instanceof Bull && d < 170) {
      // circle the rival, waiting for an opening
      return [steer(b, -dy * ai.circle + dx * 0.15, dx * ai.circle + dy * 0.15, true, 40), T.bullWalk * 0.7];
    }
    const [gx, gy] = viaGate(b, t.x, t.y);
    return [steer(b, gx - b.x, gy - b.y, true, 45), S.phase === 'stampede' ? T.bullWalk * 1.2 : T.bullWalk];
  }
  if (ai.wander) { const [gx, gy] = viaGate(b, ai.wander.x, ai.wander.y); return [steer(b, gx - b.x, gy - b.y, true, 45), T.bullWalk * 0.8]; }
  return [null, 0];
}

function updatePerson(p, dt) {
  p.immune = Math.max(0, p.immune - dt);
  p.throwCd = Math.max(0, p.throwCd - dt);
  p.cheer += dt * 6;
  if (p.downed > 0) {
    if (p.z > 0 || p.vz > 0) { p.vz -= 1100 * dt; p.z = Math.max(0, (p.z || 0) + p.vz * dt); if (p.z === 0) { if (p.vz < -150) { p.vz *= -0.35; dust(p.x, p.y, 4); } else p.vz = 0; } }
    const fr = p.z > 0 ? 0.99 : 0.85; // flying through the air keeps momentum
    p.downed -= dt; p.vx *= fr; p.vy *= fr; p.x += p.vx * dt; p.y += p.vy * dt; resolve(p, false);
    if (p.downed <= 0) p.immune = T.getUpImmune;
    return;
  }
  // sacks
  for (const s of sacks) if (s.t <= 0 && (p.human || p.bot || (p.brave && p.corn === 0)) && dist2(p, s) < 26 * 26) {
    const max = p.human || p.bot ? T.cornMax : 2;
    const wantCloth = (p.human || p.bot) && p.cloths < T.clothMax;
    if (p.corn < max || wantCloth) {
      const n = helpFor('crowd') > 0.3 ? 5 : 3, had = p.corn; p.corn = Math.min(max, p.corn + n); s.t = 15 - 6 * helpFor('crowd');
      if (wantCloth) p.cloths++;
      if (p.human) { Sound.pickup(); floater(s.x, s.y - 10, 'CORN +' + (p.corn - had) + (wantCloth ? '  CLOTH +1' : ''), '#ffe14d'); }
    }
  }
  p.dodgeCd = Math.max(0, (p.dodgeCd || 0) - dt);
  if (p.dodge > 0) { // mid dive-roll: keep the burst of speed, ignore steering
    p.dodge -= dt;
    const k = 1 - Math.min(1, dt * 4); p.vx *= k; p.vy *= k;
    p.x += p.vx * dt; p.y += p.vy * dt; resolve(p, false);
    p.anim += Math.hypot(p.vx, p.vy) * dt * 0.12;
    if (p.dodge <= 0) { p.vx *= 0.4; p.vy *= 0.4; }
    return;
  }
  // nimble villagers sometimes dive out of the way of a charging or lunging bull
  if (!p.human && !p.bot && p.dodgeCd <= 0 && p.brave !== undefined) {
    for (const b of S.bulls) {
      if (!(b.charge > 0 || b.lunge > 0)) continue;
      const dx = p.x - b.x, dy = p.y - b.y, d = Math.hypot(dx, dy);
      if (d > 90 || Math.abs(angDiff(b.angle, Math.atan2(dy, dx))) > 0.6) continue;
      p.dodgeCd = 1.2;
      if (Math.random() < 0.35) { const side = (dx * Math.sin(b.angle) - dy * Math.cos(b.angle)) > 0 ? 1 : -1; startDodge(p, b.angle + side * Math.PI / 2); return; }
    }
  }
  let desired = null, speed = T.personWalk * p.speed;
  if (p.human || p.bot) {
    const inp = (p.human || p.bot).input;
    if (inp.x || inp.y) desired = Math.atan2(inp.y, inp.x);
    const sprinting = inp.sprint && p.stamina > 0.05 && desired !== null;
    p.stamina = clamp(p.stamina + (sprinting ? -T.staminaDrain : T.staminaRegen) * dt, 0, 1);
    speed = sprinting ? T.runnerSprint : T.runnerSpeed;
    moveEntity(p, desired, speed, 10, dt, false);
    if (desired !== null) p.angle = desired;
  } else {
    [desired, speed] = personAI(p, dt);
    moveEntity(p, desired, speed, 6, dt, false);
    if (desired !== null) p.angle += angDiff(p.angle, desired) * Math.min(1, dt * 10);
  }
  p.anim += Math.hypot(p.vx, p.vy) * dt * 0.12;
}

function nearestBull(p, maxD) {
  let best = null, bd = maxD * maxD;
  for (const b of S.bulls) { if (b.sleep > 0) continue; const d = dist2(p, b); if (d < bd) { bd = d; best = b; } }
  return best ? [best, Math.sqrt(bd)] : [null, Infinity];
}

function personAI(p, dt) {
  const ai = p.ai;
  ai.t -= dt;
  const [nb, nd] = nearestBull(p, S.phase === 'stampede' ? 420 : 190);
  // a few brave villagers carry a red cloth for a bull that charges at them
  if (nb && p.cloths > 0 && nb.blind <= 0 && nb.blindSafe <= 0 && (nb.charge > 0 || nd < 150) && nd < 200 && nd > 60 && p.throwCd <= 0) {
    throwCloth(p, Math.atan2(nb.y - p.y, nb.x - p.x), nd); p.throwCd = rand(2, 4);
  }
  // brave villagers throw corn at nearby bulls
  if (nb && p.corn > 0 && p.throwCd <= 0 && nd < 260 && nd > 110) {
    throwCorn(p, Math.atan2(nb.y - p.y, nb.x - p.x) + rand(-0.15, 0.15), nd);
    p.throwCd = rand(3, 5);
  }
  if (nb) {
    if (ai.t <= 0 || !ai.flee) {
      ai.t = rand(0.15, 0.3); ai.flee = true;
      let ax = p.x - nb.x, ay = p.y - nb.y;
      // also dodge sideways out of a charging bull's line
      if (nb.charge > 0) { const fx = Math.cos(nb.angle), fy = Math.sin(nb.angle); const side = (ax * fy - ay * fx) > 0 ? 1 : -1; ax += fy * side * 120; ay += -fx * side * 120; }
      ai.dir = steer(p, ax, ay, false, 30);
    }
    return [ai.dir, T.personFlee * p.speed];
  }
  ai.flee = false;
  const h = p.home;
  if (S.phase === 'fight' && h.type === 'watch') {
    const d = Math.hypot(h.x - p.x, h.y - p.y);
    if (d < 10) { p.angle += angDiff(p.angle, Math.atan2(FIELD.y + FIELD.h / 2 - p.y, FIELD.x + FIELD.w / 2 - p.x)) * 0.1; return [null, 0]; }
    if (ai.t <= 0) { ai.t = rand(0.3, 0.6); ai.dir = steer(p, h.x - p.x, h.y - p.y, false, 25); }
    return [ai.dir, T.personWalk * p.speed * (d > 400 ? 1.3 : 1)];
  }
  // wander (townsfolk, farmers, or watchers during a stampede with no bull close by)
  if (!ai.wander || dist2(p, ai.wander) < 20 * 20 || ai.t < -6) {
    ai.t = 0;
    const a = h.area || { x: h.x - 250, y: h.y - 250, w: 500, h: 500 };
    ai.wander = Math.random() < 0.3 ? null : { x: rand(a.x, a.x + a.w), y: rand(a.y, a.y + a.h) };
    ai.dir = null; ai.pause = rand(0.5, 2.5);
  }
  if (!ai.wander) { ai.pause -= dt; if (ai.pause <= 0) ai.t = -10; return [null, 0]; }
  if (ai.t <= 0 && ai.t > -0.05 || !ai.dir || Math.random() < dt * 3) ai.dir = steer(p, ai.wander.x - p.x, ai.wander.y - p.y, false, 25);
  return [ai.dir, T.personWalk * p.speed * 0.7];
}

function separatePeople() {
  const ps = S.people;
  for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
    const a = ps[i], b = ps[j]; const dx = b.x - a.x, dy = b.y - a.y; const d2 = dx * dx + dy * dy, m = a.r + b.r;
    if (d2 < m * m && d2 > 0.01) { const d = Math.sqrt(d2), push = (m - d) / 2, nx = dx / d, ny = dy / d; a.x -= nx * push; a.y -= ny * push; b.x += nx * push; b.y += ny * push; }
  }
}

function bullCollisions() {
  const bs = S.bulls;
  // bull vs bull
  for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) {
    const a = bs[i], b = bs[j];
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy), m = a.r + b.r;
    if (d >= m || d < 0.01) continue;
    const nx = dx / d, ny = dy / d, push = (m - d) / 2;
    a.x -= nx * push; a.y -= ny * push; b.x += nx * push; b.y += ny * push;
    for (const [atk, def, sx] of [[a, b, 1], [b, a, -1]]) {
      if (atk.charge > 0 && !atk.hitBy.has(def)) {
        atk.hitBy.set(def, 0.8);
        def.vx += nx * sx * 380; def.vy += ny * sx * 380; def.stun = Math.max(def.stun, 0.7);
        atk.charge = Math.min(atk.charge, 0.1); atk.vx *= 0.3; atk.vy *= 0.3;
        if (def.sleep > 0) def.sleep = Math.max(0, def.sleep - 3); // rude awakening
        S.stats.bullClashes++; atk.hits++;
        addScore('bulls', T.score.hitBull, (a.x + b.x) / 2, (a.y + b.y) / 2 - 20); AIP.credit(atk, T.score.hitBull, 'clash', def);
        dust((a.x + b.x) / 2, (a.y + b.y) / 2, 18, 'rgba(230,210,170,', 1.8);
        hitFx('bull', (a.x + b.x) / 2, (a.y + b.y) / 2, true); def.toss = 0.4; atk.toss = 0.4;
        S.shake = Math.max(S.shake, 0.5); Sound.clash();
        if (atk.human) feed(atk.name + ' rammed ' + def.name + '!', atk.human.color);
      }
    }
  }
  // bull vs people
  for (const b of bs) {
    if (b.sleep > 0) continue;
    const sp = Math.hypot(b.vx, b.vy);
    const attacking = b.charge > 0 || b.lunge > 0;
    for (const p of S.people) {
      if (p.downed > 0 || p.immune > 0) continue;
      const dx = p.x - b.x, dy = p.y - b.y, d = Math.hypot(dx, dy), m = b.r + p.r + 2;
      // the long horns reach further than the body, in a wide arc in front
      const inHorns = d < m + T.hornReach && Math.abs(angDiff(b.angle, Math.atan2(dy, dx))) < T.hornArc && (attacking || sp > 70);
      if (d >= m && !inHorns) continue;
      if (!inHorns && sp < 70 && !attacking) { const nx = dx / (d || 1), ny = dy / (d || 1); p.x = b.x + nx * m; p.y = b.y + ny * m; continue; }
      const nx = dx / (d || 1), ny = dy / (d || 1), force = b.charge > 0 ? 440 : attacking ? 360 : 250;
      p.vx = nx * force + b.vx * 0.4; p.vy = ny * force + b.vy * 0.4;
      p.z = 0; p.vz = b.charge > 0 ? 330 : attacking ? 270 : 190; p.spin = rand(8, 14) * (Math.random() < 0.5 ? -1 : 1);
      b.toss = 0.35;
      hitFx('person', p.x, p.y, b.charge > 0 || p.human);
      if (b.human || p.human) Feel.kick(nx, ny, b.charge > 0 ? 26 : 14);
      p.downed = p.human || p.bot ? T.downedPlayer : T.downedNpc;
      S.stats.peopleHit++; b.hits++;
      { const n = p.human ? T.score.hitPlayer : p.bot ? T.score.hitAI : T.score.hitPerson; addScore('bulls', n, p.x, p.y - 16); AIP.credit(b, n, 'flat', p); }
      dust(p.x, p.y, 10, 'rgba(200,170,120,', 1.4);
      Sound.thud(); S.shake = Math.max(S.shake, p.human ? 0.45 : 0.22);
      if (p.human) feed('P' + (p.human.idx + 1) + ' got flattened by ' + b.name + '!', '#ff5a3c');
      else if (b.human && Math.random() < 0.3) feed(b.name + ': ' + pick(['Chaos!', 'Out of the way!', 'Yeehaa!', 'Stampede!']), b.human.color);
    }
  }
}

// ---------------------------------------------------------------- smashing the town
const BREAKABLE = { house: 1, farmhouse: 1, hut: 1, stall: 1, tree: 1 };
const obsX = o => o.type === 'rect' ? o.x + o.w / 2 : o.x, obsY = o => o.type === 'rect' ? o.y + o.h / 2 : o.y;
function nearestBreakable(b, range) {
  let best = null, bd = range * range;
  for (const o of nearObstacles(b.x, b.y, range, [])) {
    if (!o.hp || !BREAKABLE[o.kind] || o.dead) continue;
    const d = (obsX(o) - b.x) ** 2 + (obsY(o) - b.y) ** 2;
    if (d < bd) { bd = d; best = o; }
  }
  return best;
}
function smashObstacle(b, o, v) {
  if (!(b instanceof Bull) || o.dead || v < T.smashMinSpeed || b.smashCd > 0) return false;
  b.smashCd = 0.3;
  const power = (b.charge > 0 || b.lunge > 0 ? 2 : 1) + (v > T.bullCharge * 0.8 ? 1 : 0);
  o.hp -= power;
  const x = b.x + Math.cos(b.angle) * b.r, y = b.y + Math.sin(b.angle) * b.r;
  if (o.hp > 0) { // cracked, still standing
    debris(o, x, y, 10); dust(x, y, 8);
    S.fx.push({ type: 'pop', x, y: y - 10, t: 0, max: 0.7, text: 'CRACK!', color: '#ffe0b0', rot: rand(-0.3, 0.3), big: false });
    S.shake = Math.max(S.shake, 0.2); Sound.thud();
    return false;
  }
  destroyObstacle(o, b);
  return true;
}
function debrisColors(o) {
  if (o.kind === 'tree') return ['#4e7d2c', '#5d8f33', '#6b4a2b', '#7aa83c'];
  if (o.kind === 'hut') return ['#c9a35c', '#b37c4e', '#e0c27a', '#8a6a48'];
  if (o.kind === 'fence' || o.kind === 'rail') return o.kind === 'rail' ? ['#b8382c', '#f2ecdc'] : ['#6e4a2a', '#8c6239'];
  return [o.roof || '#b8432f', '#efe3c4', '#d7b98e', '#8a6a48', '#e0a06e'];
}
function debris(o, x, y, n) {
  const cols = debrisColors(o);
  for (let i = 0; i < n; i++) {
    const a = rand(0, TAU), sp = rand(80, 300);
    S.sparks.push({ x, y, z: rand(8, 40), vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, vz: rand(120, 380), t: rand(0.6, 1.2), max: 1.2, c: pick(cols) });
  }
}
function destroyObstacle(o, b) {
  o.dead = true; o.hp = 0;
  const i = obstacles.indexOf(o); if (i >= 0) obstacles.splice(i, 1);
  if (grid) for (const cell of grid) { const k = cell.indexOf(o); if (k >= 0) cell.splice(k, 1); }
  const cx = obsX(o), cy = obsY(o), ang = Math.atan2(cy - b.y, cx - b.x);
  const tree = o.kind === 'tree' ? trees.find(t => t.o === o) : null;
  if (tree) { tree.dead = true; tree.fallA = ang; }
  const big = o.kind === 'house' || o.kind === 'farmhouse' || o.kind === 'hut';
  debris(o, cx, cy, big ? 40 : o.kind === 'tree' ? 22 : 10);
  dust(cx, cy, big ? 34 : 12, 'rgba(190,160,110,', big ? 2.6 : 1.4);
  S.fx.push({ type: 'ring', x: cx, y: cy, t: 0, max: 0.6, r0: 10, r1: big ? 150 : 70, color: '#f3d9a8' });
  if (o.kind !== 'fence' && o.kind !== 'rail')
    S.fx.push({ type: 'pop', x: cx, y: cy - 20, t: 0, max: 1.1, text: tree ? 'TIMBER!' : pick(['CRASH!', 'KABOOM!', 'SMASH!', 'KER-RUNCH!']), color: tree ? '#b6f06a' : '#ffb02e', rot: rand(-0.3, 0.3), big });
  S.shake = Math.max(S.shake, big ? 0.55 : 0.25); S.hitStop = Math.max(S.hitStop || 0, big ? 0.07 : 0.03);
  if (big || o.kind === 'stall') Sound.crash(); else Sound.thud();
  const n = T.score.smash[o.kind] || 0;
  if (n) { addScore('bulls', n, cx, cy - 30); AIP.credit(b, n, 'smash', o); }
  S.stats.smashed++;
  if (big) feed(b.name + ' smashed ' + (o.kind === 'hut' ? 'a hut' : o.kind === 'farmhouse' ? 'a farmhouse' : 'a house') + '!', '#ffb02e');
  // people next to it jump back
  for (const p of S.people) { const dx = p.x - cx, dy = p.y - cy, d = Math.hypot(dx, dy); if (d < 110 && d > 0.1) { p.vx += dx / d * 220; p.vy += dy / d * 220; } }
  paintRubble(o, ang);
  if (R3 && R3.smash) R3.smash(o, ang, tree);
}
// rubble and fallen trees are painted into the ground image (2D) and the minimap
function paintRubble(o, ang) {
  const draw = (g, chunks) => {
    const cols = debrisColors(o);
    if (o.kind === 'tree') {
      const ex = o.x + Math.cos(ang) * 60, ey = o.y + Math.sin(ang) * 60;
      g.strokeStyle = '#6b4a2b'; g.lineWidth = 8; g.lineCap = 'round'; g.beginPath(); g.moveTo(o.x, o.y); g.lineTo(ex, ey); g.stroke();
      g.fillStyle = '#4e7d2c'; g.beginPath(); g.ellipse(ex, ey, 30, 20, ang, 0, TAU); g.fill();
      return;
    }
    const x0 = o.type === 'rect' ? o.x : o.x - o.r, y0 = o.type === 'rect' ? o.y : o.y - o.r;
    const w = o.type === 'rect' ? o.w : o.r * 2, h = o.type === 'rect' ? o.h : o.r * 2;
    g.fillStyle = '#a08260'; g.beginPath(); g.ellipse(x0 + w / 2, y0 + h / 2, w / 2 + 8, h / 2 + 6, 0, 0, TAU); g.fill();
    for (let i = 0; i < chunks; i++) { g.fillStyle = pick(cols); const s = rand(4, 11); g.fillRect(x0 + rand(0, w) - s / 2, y0 + rand(0, h) - s / 2, s, s * rand(0.5, 1)); }
  };
  if (bg && !R3) { const g = bg.getContext('2d'); g.save(); g.scale(bg.width / WW, bg.height / WH); draw(g, 30); g.restore(); }
  if (mini) { const m = mini.getContext('2d'); m.save(); m.scale(MINI_W / WW, MINI_H / WH); draw(m, 6); m.restore(); }
}

// ---------------------------------------------------------------- hit effects
const POW_PERSON = ['POW!', 'BAM!', 'WHAM!', 'BONK!', 'OOF!', 'YEET!'], POW_BULL = ['CLASH!', 'BOOM!', 'CRACK!', 'KA-THUD!'];
function hitFx(kind, x, y, big) {
  const bull = kind === 'bull';
  S.fx.push({ type: 'ring', x, y, t: 0, max: bull ? 0.55 : 0.4, r0: 8, r1: bull ? 120 : big ? 80 : 60, color: bull ? '#fff1b0' : '#ffffff' });
  if (bull) S.fx.push({ type: 'ring', x, y, t: -0.08, max: 0.5, r0: 6, r1: 80, color: '#ff8a3c' });
  if (Feel.level) S.fx.push({ type: 'flash', x, y, t: 0, max: 0.18, r: Feel.flash(bull ? 60 : 38) });
  S.fx.push({ type: 'pop', x, y, t: 0, max: 0.9, text: pick(bull ? POW_BULL : POW_PERSON), color: bull ? '#ffd23f' : pick(['#ff5a3c', '#ffe14d', '#ffffff', '#ff8ad8']), rot: rand(-0.3, 0.3), big: bull || big });
  const n = bull ? 26 : big ? 16 : 10;
  for (let i = 0; i < n; i++) {
    const a = rand(0, TAU), sp = rand(120, bull ? 380 : 280);
    S.sparks.push({ x, y, z: rand(10, 30), vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, vz: rand(80, 320), t: rand(0.35, 0.7), max: 0.7,
      c: bull ? pick(['#ffffff', '#ffe14d', '#ffb02e', '#ff7a2e']) : pick(['#ffffff', '#ffe14d', '#ff9a8a', '#fff3c4']) });
  }
  S.hitStop = Math.max(S.hitStop || 0, bull ? 0.09 : big ? 0.06 : 0.035);
}
function updateFx(dt) {
  for (const f of S.fx) f.t += dt;
  S.fx = S.fx.filter(f => f.t < f.max);
  for (const p of S.sparks) { p.t -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.vz -= 700 * dt; p.vx *= 0.96; p.vy *= 0.96; if (p.z < 0) { p.z = 0; p.vz *= -0.4; } }
  S.sparks = S.sparks.filter(p => p.t > 0);
}
// the dust wall for one view: a thick band at the edge, and a dashed line where it will stop next
function drawZone(P) {
  if (ZONE.r === Infinity) return;
  const ring = (r, dash, width, color) => {
    ctx.setLineDash(dash); ctx.lineWidth = width; ctx.strokeStyle = color; ctx.beginPath();
    let pen = false;
    for (let i = 0; i <= 120; i++) {
      const a = i / 120 * TAU, x = ZONE.x + Math.cos(a) * r, y = ZONE.y + Math.sin(a) * r;
      if (x < 0 || y < 0 || x > WW || y > WH) { pen = false; continue; }
      const q = P(x, y, 0); pen ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); pen = true;
    }
    ctx.stroke();
  };
  ctx.save(); ctx.lineCap = 'round';
  ring(ZONE.r + 34, [], 46, 'rgba(214,160,92,0.28)'); ring(ZONE.r + 14, [], 22, 'rgba(226,176,110,0.42)'); ring(ZONE.r, [], 5, 'rgba(255,226,170,0.95)');
  if (ZONE.next && ZONE.next < ZONE.r - 4) ring(ZONE.next, [16, 14], 4, 'rgba(255,255,255,0.7)');
  ctx.restore();
}
// draws rings / flashes / POW text for one view; P(x, y, h) projects world to screen
function drawHitFx(P, flat) {
  for (const f of S.fx) {
    if (f.t < 0) continue;
    const k = f.t / f.max;
    if (f.type === 'ring') {
      const r = f.r0 + (f.r1 - f.r0) * (1 - (1 - k) ** 3);
      ctx.globalAlpha = (1 - k) * 0.9; ctx.strokeStyle = f.color; ctx.lineWidth = 6 * (1 - k) + 1;
      ctx.beginPath();
      for (let i = 0; i <= 28; i++) { const a = i / 28 * TAU, q = P(f.x + Math.cos(a) * r, f.y + Math.sin(a) * r, 3); i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); }
      ctx.stroke();
    } else if (f.type === 'flash') {
      const [x, y] = P(f.x, f.y, flat ? 0 : 24), r = f.r * (0.6 + k);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(255,255,240,' + (1 - k) + ')'); g.addColorStop(0.4, 'rgba(255,220,120,' + (0.7 * (1 - k)) + ')'); g.addColorStop(1, 'rgba(255,160,60,0)');
      ctx.globalAlpha = 1; ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
      // starburst spikes
      ctx.fillStyle = 'rgba(255,255,255,' + (1 - k) + ')'; ctx.beginPath();
      for (let i = 0; i < 16; i++) { const a = i / 16 * TAU + f.x, rr = i % 2 ? r * 0.35 : r * 1.1; i ? ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr) : ctx.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
      ctx.fill();
    } else if (f.type === 'pop') {
      const [x, y] = P(f.x, f.y, flat ? 0 : 70 + k * 30);
      const s = (k < 0.15 ? k / 0.15 * 1.35 : k < 0.25 ? 1.35 - (k - 0.15) * 3.5 : 1) * (f.big ? 1.25 : 1);
      ctx.save(); ctx.translate(x, y - (flat ? 30 + k * 20 : 0)); ctx.rotate(f.rot); ctx.scale(s, s);
      ctx.globalAlpha = k > 0.7 ? (1 - k) / 0.3 : 1;
      ctx.font = '900 30px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round'; ctx.lineWidth = 9; ctx.strokeStyle = '#2a1206'; ctx.strokeText(f.text, 0, 0);
      ctx.fillStyle = f.color; ctx.fillText(f.text, 0, 0);
      ctx.restore();
    }
  }
  ctx.globalAlpha = 1;
  if (flat) for (const p of S.sparks) { ctx.fillStyle = p.c; ctx.globalAlpha = Math.min(1, p.t * 3); const [x, y] = P(p.x, p.y - p.z * 0.6, 0); ctx.fillRect(x - 2, y - 2, 4, 4); }
  ctx.globalAlpha = 1;
}

// ---------------------------------------------------------------- corn
function throwCorn(p, angle, dist = T.cornThrowDist) {
  p.corn--; S.stats.cornThrown++;
  const d = Math.min(dist, T.cornThrowDist);
  S.corns.push({ x: p.x, y: p.y, sx: p.x, sy: p.y, ex: p.x + Math.cos(angle) * d, ey: p.y + Math.sin(angle) * d, t: 0, dur: T.cornFlight * (0.5 + 0.5 * d / T.cornThrowDist), from: p });
  if (p.human) Sound.tone(500, 0.08, 'triangle', 0.06, 200);
}
function feedBull(b, x, y, from) {
  b.drowsy += helpFor('crowd') > 0.7 ? 2 : 1; b.drowsyDecay = 0;
  addScore('crowd', T.score.cornEaten, x, y - 14); AIP.credit(from, T.score.cornEaten, 'corn', b);
  Sound.crunch();
  for (let i = 0; i < 6; i++) S.parts.push({ x, y, vx: rand(-50, 50), vy: rand(-50, 50), t: 0.5, max: 0.5, r: 3, c: 'rgba(240,200,60,' });
  if (b.drowsy >= T.drowsyToSleep) {
    b.drowsy = 0; b.wind = 0; b.sleep = b.human || b.bot ? T.sleepPlayer : T.sleepNpc; b.charge = 0;
    S.stats.bullsSlept++;
    addScore('crowd', T.score.bullAsleep, b.x, b.y - 30); AIP.credit(from, T.score.bullAsleep, 'sleep', b);
    feed(b.name + ' fell asleep! Zzz', '#ffe14d');
    Sound.snore();
  }
}
function updateCorn(dt) {
  for (const c of S.corns) {
    c.t += dt;
    const k = Math.min(1, c.t / c.dur);
    c.x = c.sx + (c.ex - c.sx) * k; c.y = c.sy + (c.ey - c.sy) * k; c.h = Math.sin(k * Math.PI) * 40;
    if (c.h < 26) for (const b of S.bulls) if (b.sleep <= 0 && dist2(c, b) < (b.r + 8) ** 2) { feedBull(b, c.x, c.y, c.from); c.done = true; break; }
    if (!c.done && k >= 1) { c.done = true; S.piles.push({ x: c.ex, y: c.ey, life: T.pileLife, from: c.from }); }
  }
  S.corns = S.corns.filter(c => !c.done);
  for (const p of S.piles) {
    p.life -= dt;
    for (const b of S.bulls) if (b.sleep <= 0 && dist2(p, b) < (b.r + 6) ** 2) { feedBull(b, p.x, p.y, p.from); p.life = 0; break; }
  }
  S.piles = S.piles.filter(p => p.life > 0);
}

// ---------------------------------------------------------------- red cloth
function throwCloth(p, angle, dist = T.clothThrowDist) {
  p.cloths--;
  const d = Math.min(dist, T.clothThrowDist);
  S.cloths.push({ x: p.x, y: p.y, sx: p.x, sy: p.y, ex: p.x + Math.cos(angle) * d, ey: p.y + Math.sin(angle) * d, t: 0, h: 0, dur: T.clothFlight * (0.5 + 0.5 * d / T.clothThrowDist), angle, from: p });
  if (p.human) Sound.tone(300, 0.15, 'sawtooth', 0.04, 200);
}
function blindBull(b, from, x, y) {
  b.blind = b.human || b.bot ? T.blindPlayer : T.blindNpc; b.charge = 0; b.wind = 0; b.lunge = 0; b.blindT = 0;
  S.stats.bullsBlinded++;
  addScore('crowd', T.score.blind, x, y - 20); AIP.credit(from, T.score.blind, 'blind', b);
  S.fx.push({ type: 'pop', x, y, t: 0, max: 0.9, text: pick(['OLÉ!', 'BLINDED!', 'WHO TURNED OFF THE LIGHTS?']), color: '#ff4d4d', rot: rand(-0.2, 0.2), big: true });
  S.fx.push({ type: 'ring', x, y, t: 0, max: 0.4, r0: 8, r1: 70, color: '#ff4d4d' });
  feed(b.name + ' has a red cloth over its eyes!', '#ff6b6b');
  Sound.tone(220, 0.3, 'sawtooth', 0.06, -120);
}
function shakeOffCloth(b) {
  b.blind = 0; b.blindSafe = T.blindGrace;
  // the cloth drops on the ground where anyone on the crowd's side can pick it up again
  S.clothItems.push({ x: b.x + rand(-30, 30), y: b.y + rand(-30, 30), life: T.clothItemLife, angle: rand(0, TAU) });
  dust(b.x, b.y, 6); feed(b.name + ' shook off the red cloth', '#ff8a5c');
}
function updateCloth(dt) {
  for (const c of S.cloths) {
    c.t += dt;
    const k = Math.min(1, c.t / c.dur);
    c.x = c.sx + (c.ex - c.sx) * k; c.y = c.sy + (c.ey - c.sy) * k; c.h = Math.sin(k * Math.PI) * 30;
    for (const b of S.bulls) if (b.sleep <= 0 && b.blind <= 0 && b.blindSafe <= 0 && dist2(c, b) < (b.r + 16) ** 2) { blindBull(b, c.from, b.x, b.y); c.done = true; break; }
    if (!c.done && k >= 1) { c.done = true; S.clothItems.push({ x: c.ex, y: c.ey, life: T.clothItemLife, angle: c.angle }); }
  }
  S.cloths = S.cloths.filter(c => !c.done);
  for (const it of S.clothItems) {
    it.life -= dt;
    for (const p of S.people) if ((p.human || p.bot) && p.downed <= 0 && p.cloths < T.clothMax && dist2(p, it) < 22 * 22) {
      p.cloths++; it.life = 0; if (p.human) { Sound.pickup(); floater(it.x, it.y - 10, 'CLOTH +1', '#ff6b6b'); } break;
    }
  }
  S.clothItems = S.clothItems.filter(it => it.life > 0);
}
// a blinded bull player's own view gets the red cloth over it
function drawClothOverlay(pl, vx, vy, vw, vh) {
  if (pl.role !== 'bull' || !(pl.ent.blind > 0)) return;
  ctx.save();
  ctx.globalAlpha = T.clothOverlay;
  ctx.fillStyle = '#c1121f'; ctx.fillRect(vx, vy, vw, vh);
  // folds in the fabric
  const g = ctx.createLinearGradient(vx, 0, vx + vw, 0);
  for (let i = 0; i <= 10; i++) g.addColorStop(i / 10, i % 2 ? 'rgba(90,0,8,0.9)' : 'rgba(255,70,70,0.6)');
  ctx.fillStyle = g; ctx.fillRect(vx, vy, vw, vh);
  ctx.restore();
  outlinedText('Red cloth over your eyes! ' + Math.ceil(pl.ent.blind) + 's', vx + vw / 2, vy + 96, 20, '#ffd0d0');
}

// ---------------------------------------------------------------- menus
function updateMenus() {
  const p0 = padState[0], p1 = padState[1];
  if (S.mode === 'title') {
    if (BINDS[0].act.some(k => pressed[k]) || pressed['KeyF'] || (p0 && (p0.togglePressed || p0.leftPressed || p0.rightPressed))) { S.roles[0] = S.roles[0] === 'bull' ? 'runner' : 'bull'; Sound.pickup(); }
    if (BINDS[1].act.some(k => pressed[k]) || pressed['Enter'] || (p1 && (p1.togglePressed || p1.okPressed))) {
      S.roles[1] = S.roles[1] === null ? 'runner' : S.roles[1] === 'runner' ? 'bull' : null; Sound.pickup();
    }
    if (pressed['Space'] || (p0 && (p0.startPressed || p0.okPressed)) || (p1 && p1.startPressed)) startMatch();
  } else if (S.mode === 'over') {
    S.overT += 1 / 60;
    if (S.overT <= OVER_WAIT) return;
    if (pressed['Space'] || pressed['Enter'] || [p0, p1].some(p => p && (p.startPressed || p.okPressed))) startMatch(); // straight back in, same sides
    else if (pressed['Escape'] || pressed['KeyM'] || [p0, p1].some(p => p && p.backPressed)) S.mode = 'title';
  }
}
function endMatch() {
  S.mode = 'over'; S.overT = 0; Sound.whistle();
}

// ---------------------------------------------------------------- render
function render() {
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  if (R3 && S.mode !== 'title') { ctx.clearRect(0, 0, VW, VH); R3.render(); drawHUD(); if (S.mode === 'over') drawOver(); drawPausedOverlay(); return; }
  if (R3) R3.hide();
  ctx.fillStyle = '#1b140d'; ctx.fillRect(0, 0, VW, VH);
  if (S.mode === 'title') { drawTitle(); return; }
  const n = S.players.length;
  if (n <= 1) {
    const pl = S.players[0];
    drawView(pl, 0, 0, VW, VH, pl ? pl.cam : { x: FIELD.x + FIELD.w / 2, y: FIELD.y + FIELD.h / 2 });
  } else {
    const w = Math.floor(VW / 2);
    drawView(S.players[0], 0, 0, w - 2, VH, S.players[0].cam);
    drawView(S.players[1], w + 2, 0, VW - w - 2, VH, S.players[1].cam);
    ctx.fillStyle = '#1b140d'; ctx.fillRect(w - 2, 0, 4, VH);
  }
  drawHUD();
  if (S.mode === 'over') drawOver();
  drawPausedOverlay();
}
function drawPausedOverlay() { if (S.paused) drawPauseMenu(); }

function drawView(pl, vx, vy, vw, vh, cam) {
  const zoom = clamp(Math.min(vw / (S.players.length > 1 ? 760 : 1000), vh / 620), 0.6, 1.5);
  let cx = clamp(cam.x, vw / zoom / 2, WW - vw / zoom / 2), cy = clamp(cam.y, vh / zoom / 2, WH - vh / zoom / 2);
  if (S.shake > 0) { cx += rand(-1, 1) * Feel.shake(S.shake) * 14; cy += rand(-1, 1) * Feel.shake(S.shake) * 14; }
  cx += Feel.kx; cy += Feel.ky;
  const left = cx - vw / zoom / 2, top = cy - vh / zoom / 2, right = left + vw / zoom, bottom = top + vh / zoom;
  const vis = (x, y, m = 80) => x > left - m && x < right + m && y > top - m && y < bottom + m;

  ctx.save();
  ctx.beginPath(); ctx.rect(vx, vy, vw, vh); ctx.clip();
  ctx.translate(vx + vw / 2, vy + vh / 2); ctx.scale(zoom, zoom); ctx.translate(-cx, -cy);
  // background slice
  const sx = Math.max(0, Math.floor(left)), sy = Math.max(0, Math.floor(top));
  const sw = Math.min(WW - sx, Math.ceil(right - sx) + 2), sh = Math.min(WH - sy, Math.ceil(bottom - sy) + 2);
  ctx.drawImage(bg, sx, sy, sw, sh, sx, sy, sw, sh);

  // corn sacks
  for (const s of sacks) if (vis(s.x, s.y)) drawSack(s);
  for (const p of S.piles) if (vis(p.x, p.y)) drawPile(p);
  // dust under entities
  for (const p of S.parts) if (vis(p.x, p.y)) { ctx.fillStyle = p.c + (0.45 * p.t / p.max).toFixed(3) + ')'; ctx.beginPath(); ctx.arc(p.x, p.y, p.r * (1.6 - p.t / p.max), 0, TAU); ctx.fill(); }
  drawWindups((x, y) => [x, y]);
  // entities sorted by y
  const ents = [];
  for (const p of S.people) if (vis(p.x, p.y)) ents.push(p);
  for (const b of S.bulls) if (vis(b.x, b.y)) ents.push(b);
  ents.sort((a, b) => a.y - b.y);
  for (const e of ents) e instanceof Bull ? drawBull(e) : drawPerson(e);
  for (const c of S.corns) if (vis(c.x, c.y)) drawCornFlying(c);
  for (const c of S.cloths) if (vis(c.x, c.y)) { ctx.save(); ctx.translate(c.x, c.y - c.h); ctx.rotate(c.t * 9); ctx.fillStyle = '#d62828'; ctx.fillRect(-9, -9, 18, 18); ctx.restore(); }
  for (const it of S.clothItems) if (vis(it.x, it.y)) { ctx.save(); ctx.translate(it.x, it.y); ctx.rotate(it.angle); ctx.globalAlpha = Math.min(1, it.life); ctx.fillStyle = '#d62828'; ctx.fillRect(-10, -8, 20, 16); ctx.restore(); }
  for (const b of S.bulls) if (b.blind > 0 && vis(b.x, b.y)) { ctx.fillStyle = '#d62828'; ctx.beginPath(); ctx.ellipse(b.x + Math.cos(b.angle) * 28, b.y + Math.sin(b.angle) * 28, 16, 14, b.angle, 0, TAU); ctx.fill(); }
  // tree canopies on top (you can hide under them)
  for (const t of trees) if (!t.dead && vis(t.x, t.y, t.r)) drawCanopy(t, pl);
  // charge aim line for a human bull
  if (pl && pl.role === 'bull' && pl.ent.chargeCd <= 0 && pl.ent.sleep <= 0) {
    const b = pl.ent; ctx.strokeStyle = 'rgba(255,80,50,0.35)'; ctx.lineWidth = 4; ctx.setLineDash([10, 10]);
    ctx.beginPath(); ctx.moveTo(b.x + Math.cos(b.angle) * 30, b.y + Math.sin(b.angle) * 30); ctx.lineTo(b.x + Math.cos(b.angle) * 160, b.y + Math.sin(b.angle) * 160); ctx.stroke(); ctx.setLineDash([]);
  }
  if (pl && pl.role === 'runner' && pl.ent.corn > 0 && pl.ent.downed <= 0) {
    const p = pl.ent; ctx.fillStyle = 'rgba(255,225,77,0.35)';
    ctx.beginPath(); ctx.arc(p.x + Math.cos(p.angle) * T.cornThrowDist, p.y + Math.sin(p.angle) * T.cornThrowDist, 10, 0, TAU); ctx.fill();
  }
  for (const b of AIP.bots) if (vis(b.ent.x, b.ent.y)) AIP.drawTag(b, b.ent.x, b.ent.y - (b.role === 'bull' ? 54 : 26));
  for (const f of S.floaters) if (vis(f.x, f.y)) { ctx.globalAlpha = Math.min(1, f.t * 2); outlinedText(f.txt, f.x, f.y, 18, f.color); ctx.globalAlpha = 1; }
  drawZone((x, y) => [x, y]);
  drawHitFx((x, y) => [x, y], true);
  ctx.restore();

  // offscreen pointer to the other human player
  if (pl) {
    const other = S.players.find(o => o !== pl);
    if (other && !vis(other.ent.x, other.ent.y, -20)) {
      const a = Math.atan2(other.ent.y - cy, other.ent.x - cx);
      const px = vx + vw / 2 + Math.cos(a) * (vw / 2 - 30), py = vy + vh / 2 + Math.sin(a) * (vh / 2 - 30);
      ctx.save(); ctx.translate(clamp(px, vx + 20, vx + vw - 20), clamp(py, vy + 20, vy + vh - 20)); ctx.rotate(a);
      ctx.fillStyle = other.color; ctx.beginPath(); ctx.moveTo(14, 0); ctx.lineTo(-8, -9); ctx.lineTo(-8, 9); ctx.fill(); ctx.restore();
    }
    if (TOUCH.compact) { const k = 0.6; ctx.save(); ctx.translate(vx + vw - MINI_W * k - 8, vy + 62); ctx.scale(k, k); drawMinimap(pl, 0, 0); ctx.restore(); }
    else drawMinimap(pl, vx + vw - MINI_W - 12, vy + vh - MINI_H - 12);
    drawPlayerHUD(pl, vx, vy, vw, vh);
    if (pl.role === 'bull' && pl.ent.sleep > 0) { ctx.fillStyle = 'rgba(20,20,60,0.45)'; ctx.fillRect(vx, vy, vw, vh); bigText('Zzz... ' + Math.ceil(pl.ent.sleep), vx + vw / 2, vy + vh / 2, 40, '#cfd8ff'); }
    if (pl.role === 'runner' && pl.ent.downed > 0) { ctx.fillStyle = 'rgba(120,20,10,0.3)'; ctx.fillRect(vx, vy, vw, vh); bigText('FLATTENED!', vx + vw / 2, vy + vh / 2, 40, '#ffd0c0'); }
    drawClothOverlay(pl, vx, vy, vw, vh);
  }
}

function drawSack(s) {
  ctx.globalAlpha = s.t > 0 ? 0.35 : 1;
  ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.beginPath(); ctx.ellipse(s.x + 3, s.y + 5, 13, 8, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = '#b89462'; ctx.beginPath(); ctx.ellipse(s.x, s.y, 12, 14, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = '#f2c94c'; ctx.beginPath(); ctx.ellipse(s.x, s.y - 6, 8, 5, 0, 0, TAU); ctx.fill();
  ctx.globalAlpha = 1;
  if (s.t <= 0) { ctx.fillStyle = 'rgba(255,225,77,' + (0.25 + 0.2 * Math.sin(S.t * 5)) + ')'; ctx.beginPath(); ctx.arc(s.x, s.y, 22, 0, TAU); ctx.fill(); }
}
function drawPile(p) {
  ctx.globalAlpha = Math.min(1, p.life / 2);
  ctx.fillStyle = '#f2c94c';
  for (let i = 0; i < 7; i++) { const a = i * 2.4, r = (i % 3) * 3.5; ctx.beginPath(); ctx.arc(p.x + Math.cos(a) * r, p.y + Math.sin(a) * r, 2.6, 0, TAU); ctx.fill(); }
  ctx.globalAlpha = 1;
}
function drawCornFlying(c) {
  ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.beginPath(); ctx.arc(c.x, c.y, 4, 0, TAU); ctx.fill();
  ctx.fillStyle = '#f2c94c'; for (let i = 0; i < 4; i++) { ctx.beginPath(); ctx.arc(c.x + (i % 2) * 4 - 2, c.y - c.h + Math.floor(i / 2) * 4 - 2, 2.6, 0, TAU); ctx.fill(); }
}
function drawCanopy(t, pl) {
  const near = pl && dist2(pl.ent, t) < (t.r + 10) ** 2;
  ctx.globalAlpha = near ? 0.45 : 0.92;
  ctx.fillStyle = 'rgba(0,0,0,0.18)'; ctx.beginPath(); ctx.ellipse(t.x + 14, t.y + 16, t.r, t.r * 0.7, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = t.shade > 0.5 ? '#4d7a2a' : '#5b8a30';
  ctx.beginPath(); ctx.ellipse(t.x, t.y, t.r, t.r * 0.72, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = 'rgba(160,200,90,0.35)';
  ctx.beginPath(); ctx.ellipse(t.x - t.r * 0.25, t.y - t.r * 0.2, t.r * 0.55, t.r * 0.35, 0, 0, TAU); ctx.fill();
  ctx.globalAlpha = 1;
}

// The lane a bull is about to charge down, drawn on the ground in both the flat and the 3D view
function drawWindups(P) {
  for (const b of S.bulls) {
    if (!(b.wind > 0) || b.sleep > 0) continue;
    const k = 1 - b.wind / b.windMax, c = Math.cos(b.angle), s = Math.sin(b.angle), len = 90 + 210 * k, w = 20;
    const at = (d, o) => P(b.x + c * d - s * o, b.y + s * d + c * o, 1);
    const q = [at(26, -w), at(len, -w), at(len + 26, 0), at(len, w), at(26, w)];
    ctx.beginPath(); q.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath();
    ctx.fillStyle = 'rgba(255,60,30,' + (0.18 + 0.3 * k).toFixed(3) + ')'; ctx.fill();
    ctx.strokeStyle = 'rgba(255,235,210,0.85)'; ctx.lineWidth = 2; ctx.stroke();
  }
}
function drawBull(b) {
  const sleeping = b.sleep > 0;
  ctx.save(); ctx.translate(b.x, b.y);
  ctx.fillStyle = 'rgba(0,0,0,0.28)'; ctx.beginPath(); ctx.ellipse(4, 7, 32, 20, b.angle, 0, TAU); ctx.fill();
  if (b.human) { ctx.strokeStyle = b.human.color; ctx.lineWidth = 3; ctx.beginPath(); ctx.ellipse(0, 0, 36, 36, 0, 0, TAU); ctx.stroke(); }
  ctx.rotate(b.angle);
  const [hide, patch] = b.hide;
  // legs
  if (!sleeping) {
    const s = Math.sin(b.anim * 3) * 6;
    ctx.fillStyle = '#2a1a10';
    for (const [lx, ly, ph] of [[14, -13, 1], [14, 13, -1], [-16, -13, -1], [-16, 13, 1]]) { ctx.beginPath(); ctx.ellipse(lx + s * ph, ly, 5, 4, 0, 0, TAU); ctx.fill(); }
  }
  // body
  ctx.fillStyle = b.charge > 0 || b.wind > 0 ? shade(hide, 30) : hide;
  ctx.beginPath(); ctx.ellipse(-2, 0, 28, 17, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = patch; ctx.globalAlpha = 0.9;
  ctx.beginPath(); ctx.ellipse(-10, -6, 8, 6, 0.4, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.ellipse(6, 7, 6, 4, -0.3, 0, TAU); ctx.fill();
  ctx.globalAlpha = 1;
  // hump + tail
  ctx.fillStyle = shade(hide, -20); ctx.beginPath(); ctx.ellipse(12, 0, 8, 9, 0, 0, TAU); ctx.fill();
  ctx.strokeStyle = hide; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(-29, 0); ctx.quadraticCurveTo(-38, Math.sin(S.t * 4 + b.i) * 8, -42, Math.sin(S.t * 4 + b.i) * 4); ctx.stroke();
  // head
  ctx.fillStyle = shade(hide, -10); ctx.beginPath(); ctx.ellipse(28, 0, 11, 9, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = '#d9a99a'; ctx.beginPath(); ctx.ellipse(37, 0, 4, 6, 0, 0, TAU); ctx.fill();
  // big Ankole-style horns
  ctx.strokeStyle = '#efe3c8'; ctx.lineWidth = 5; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(26, -6); ctx.quadraticCurveTo(22, -30, 40, -36); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(26, 6); ctx.quadraticCurveTo(22, 30, 40, 36); ctx.stroke();
  ctx.strokeStyle = '#3a2a1a'; ctx.lineWidth = 5;
  ctx.beginPath(); ctx.moveTo(38, -35); ctx.lineTo(41, -36); ctx.stroke(); ctx.beginPath(); ctx.moveTo(38, 35); ctx.lineTo(41, 36); ctx.stroke();
  // eyes
  ctx.fillStyle = sleeping ? '#000' : b.charge > 0 ? '#ff3b1f' : '#111';
  if (sleeping) { ctx.fillRect(28, -6, 4, 1.5); ctx.fillRect(28, 5, 4, 1.5); }
  else { ctx.beginPath(); ctx.arc(30, -5, 2, 0, TAU); ctx.arc(30, 5, 2, 0, TAU); ctx.fill(); }
  ctx.restore();
  // status
  if (sleeping) {
    for (let i = 0; i < 3; i++) { const k = (S.t * 0.8 + i / 3) % 1; ctx.globalAlpha = 1 - k; outlinedText('z', b.x + 16 + k * 20, b.y - 30 - k * 30, 14 + k * 10, '#dfe6ff'); }
    ctx.globalAlpha = 1;
  } else if (b.drowsy > 0) {
    for (let i = 0; i < T.drowsyToSleep; i++) { ctx.fillStyle = i < b.drowsy ? '#f2c94c' : 'rgba(0,0,0,0.35)'; ctx.beginPath(); ctx.arc(b.x - 12 + i * 12, b.y - 40, 4.5, 0, TAU); ctx.fill(); }
  }
  if (b.stun > 0 && !sleeping) for (let i = 0; i < 3; i++) { const a = S.t * 6 + i * TAU / 3; outlinedText('*', b.x + Math.cos(a) * 16, b.y - 32 + Math.sin(a) * 5, 14, '#fff6a0'); }
  if (b.human) outlinedText('P' + (b.human.idx + 1), b.x, b.y - 52, 14, b.human.color);
}

function drawPerson(p) {
  ctx.save(); ctx.translate(p.x, p.y);
  if (p.downed > 0) {
    ctx.rotate(p.angle);
    ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.beginPath(); ctx.ellipse(2, 3, 14, 7, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = p.shirt; ctx.beginPath(); ctx.ellipse(0, 0, 11, 6, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = p.skin; ctx.beginPath(); ctx.arc(11, 0, 5, 0, TAU); ctx.fill();
    ctx.restore();
    for (let i = 0; i < 3; i++) { const a = S.t * 5 + i * TAU / 3; outlinedText('*', p.x + Math.cos(a) * 12, p.y - 14 + Math.sin(a) * 4, 12, '#fff6a0'); }
  } else {
    const moving = Math.hypot(p.vx, p.vy) > 15;
    const bob = !moving && S.phase === 'fight' && p.home.type === 'watch' && !p.human ? Math.max(0, Math.sin(p.cheer)) * 3 : 0;
    ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.beginPath(); ctx.ellipse(2, 4, 9, 6, 0, 0, TAU); ctx.fill();
    if (p.human) { ctx.strokeStyle = p.human.color; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(0, 0, 16, 0, TAU); ctx.stroke(); }
    ctx.rotate(p.angle);
    if (moving) { const s = Math.sin(p.anim * 2.4) * 5; ctx.fillStyle = '#2a1a10'; ctx.beginPath(); ctx.arc(s, -4, 2.6, 0, TAU); ctx.arc(-s, 4, 2.6, 0, TAU); ctx.fill(); }
    ctx.translate(0, 0);
    ctx.fillStyle = p.shirt; ctx.beginPath(); ctx.ellipse(0, 0, 6, 9, 0, 0, TAU); ctx.fill();
    // arms up when cheering
    if (bob > 0.5) { ctx.fillStyle = p.skin; ctx.beginPath(); ctx.arc(5, -9, 2.5, 0, TAU); ctx.arc(5, 9, 2.5, 0, TAU); ctx.fill(); }
    ctx.fillStyle = p.skin; ctx.beginPath(); ctx.arc(1, 0, 5 + bob * 0.3, 0, TAU); ctx.fill();
    if (p.hat) { ctx.fillStyle = p.hat; ctx.beginPath(); ctx.arc(0, 0, 4.5, 0, TAU); ctx.fill(); }
    if (p.corn > 0 && !p.human) { ctx.fillStyle = '#f2c94c'; ctx.beginPath(); ctx.arc(4, 7, 2.5, 0, TAU); ctx.fill(); }
    ctx.restore();
  }
  if (p.human) outlinedText('P' + (p.human.idx + 1), p.x, p.y - 24, 13, p.human.color);
  if (p.immune > 0 && Math.floor(S.t * 10) % 2) { ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(p.x, p.y, 13, 0, TAU); ctx.stroke(); }
}

function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const r = clamp((n >> 16) + amt, 0, 255), g = clamp(((n >> 8) & 255) + amt, 0, 255), b = clamp((n & 255) + amt, 0, 255);
  return 'rgb(' + r + ',' + g + ',' + b + ')';
}
function outlinedText(t, x, y, size, color) {
  ctx.font = 'bold ' + size + 'px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.lineWidth = Math.max(2, size / 5); ctx.strokeStyle = 'rgba(0,0,0,0.75)'; ctx.strokeText(t, x, y);
  ctx.fillStyle = color; ctx.fillText(t, x, y);
}
function bigText(t, x, y, size, color) { ctx.font = '900 ' + size + 'px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineWidth = size / 6; ctx.strokeStyle = 'rgba(0,0,0,0.8)'; ctx.strokeText(t, x, y); ctx.fillStyle = color; ctx.fillText(t, x, y); }
function smallText(t, x, y, size, color, align = 'center') { ctx.font = '600 ' + size + 'px system-ui, sans-serif'; ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.fillStyle = color; ctx.fillText(t, x, y); }

function drawMinimap(pl, x, y) {
  ctx.save();
  ctx.globalAlpha = 0.9; ctx.drawImage(mini, x, y); ctx.globalAlpha = 1;
  ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = 2; ctx.strokeRect(x, y, MINI_W, MINI_H);
  const sx = MINI_W / WW, sy = MINI_H / WH;
  if (ZONE.r !== Infinity) { // where the dust is, and where it stops next
    ctx.save(); ctx.beginPath(); ctx.rect(x, y, MINI_W, MINI_H); ctx.clip();
    ctx.fillStyle = 'rgba(226,170,96,0.5)'; ctx.beginPath(); ctx.rect(x, y, MINI_W, MINI_H); ctx.ellipse(x + ZONE.x * sx, y + ZONE.y * sy, ZONE.r * sx, ZONE.r * sy, 0, 0, TAU, true); ctx.fill('evenodd');
    if (ZONE.next) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 1; ctx.beginPath(); ctx.ellipse(x + ZONE.x * sx, y + ZONE.y * sy, ZONE.next * sx, ZONE.next * sy, 0, 0, TAU); ctx.stroke(); }
    ctx.restore();
  }
  ctx.fillStyle = 'rgba(255,255,255,0.7)';
  for (const p of S.people) if (!p.human && p.downed <= 0) ctx.fillRect(x + p.x * sx - 0.75, y + p.y * sy - 0.75, 1.5, 1.5);
  for (const b of S.bulls) { ctx.fillStyle = b.sleep > 0 ? '#8fa0ff' : '#ff4b2b'; ctx.beginPath(); ctx.arc(x + b.x * sx, y + b.y * sy, 3, 0, TAU); ctx.fill(); }
  for (const o of AIP.bots) { ctx.fillStyle = o.color; ctx.beginPath(); ctx.arc(x + o.ent.x * sx, y + o.ent.y * sy, o.role === 'bull' ? 1.6 : 2.6, 0, TAU); ctx.fill(); }
  for (const o of S.players) { ctx.fillStyle = o.color; ctx.strokeStyle = '#000'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(x + o.ent.x * sx, y + o.ent.y * sy, 4, 0, TAU); ctx.fill(); ctx.stroke(); }
  ctx.restore();
}

function drawPlayerHUD(pl, vx, vy, vw, vh) {
  if (TOUCH.compact && S.players.length === 1) { drawPlayerHUDTouch(pl, vx + 8, vy + 62); return; }
  const x = vx + 14, y = vy + vh - 78;
  ctx.fillStyle = 'rgba(20,14,8,0.65)'; roundRect(ctx, x, y, 250, 64, 10); ctx.fill();
  smallText('P' + (pl.idx + 1) + ' · ' + (pl.role === 'bull' ? 'BULL' : 'VILLAGER'), x + 12, y + 16, 15, pl.color, 'left');
  const e = pl.ent;
  if (pl.role === 'bull') {
    const ready = e.chargeCd <= 0;
    smallText(ready ? 'CHARGE READY' : 'Charge…', x + 12, y + 38, 13, ready ? '#ff6b4a' : '#bbb', 'left');
    ctx.fillStyle = 'rgba(255,255,255,0.15)'; ctx.fillRect(x + 120, y + 32, 115, 10);
    ctx.fillStyle = '#ff6b4a'; ctx.fillRect(x + 120, y + 32, 115 * (1 - e.chargeCd / (T.chargeCd + T.chargeTime)), 10);
    smallText('Drowsy ' + '●'.repeat(e.drowsy) + '○'.repeat(T.drowsyToSleep - e.drowsy) + '   Hits ' + e.hits, x + 12, y + 54, 12, '#ddd', 'left');
  } else {
    smallText('Corn ' + e.corn + '/' + T.cornMax + '   Cloth ' + e.cloths, x + 12, y + 38, 13, '#ffe14d', 'left');
    ctx.fillStyle = 'rgba(255,255,255,0.15)'; ctx.fillRect(x + 120, y + 32, 115, 10);
    ctx.fillStyle = e.stamina > 0.25 ? '#5fd35f' : '#e0a030'; ctx.fillRect(x + 120, y + 32, 115 * e.stamina, 10);
    smallText(S.phase === 'stampede' ? 'Dodge the bulls! Feed them corn.' : 'Watch the fight, grab corn sacks', x + 12, y + 54, 12, '#ddd', 'left');
  }
  const ctl = moveName(pl.idx) + ' move · ' + bindName(pl.idx, 'act', 1) + (pl.role === 'bull' ? ' charge · ' : ' throw corn · ') +
              bindName(pl.idx, 'sprint', 1) + (pl.role === 'bull' ? ' trot' : (usesPad(pl.idx) ? ' sprint · ' + Pad.name(1, pl.idx) + ' dive · ' + Pad.name(3, pl.idx) : ' sprint · double-tap to dodge · ' + bindName(pl.idx, 'cloth', 1)) + ' red cloth') + (usesPad(pl.idx) ? ' · ' + Pad.name(9, pl.idx) : ' · Esc') + ' pause';
  smallText(ctl, x + 4, y - 10, 11, 'rgba(255,255,255,0.7)', 'left');
}

function drawPlayerHUDTouch(pl, x, y) {
  const e = pl.ent, w = 200;
  ctx.fillStyle = 'rgba(20,14,8,0.65)'; roundRect(ctx, x, y, w, 56, 10); ctx.fill();
  smallText(pl.role === 'bull' ? 'BULL' : 'VILLAGER', x + 10, y + 13, 13, pl.color, 'left');
  if (pl.role === 'bull') {
    const ready = e.chargeCd <= 0;
    smallText(ready ? 'CHARGE READY' : 'Charge…', x + 10, y + 32, 12, ready ? '#ff6b4a' : '#bbb', 'left');
    ctx.fillStyle = 'rgba(255,255,255,0.15)'; ctx.fillRect(x + 112, y + 27, 78, 9);
    ctx.fillStyle = '#ff6b4a'; ctx.fillRect(x + 112, y + 27, 78 * (1 - e.chargeCd / (T.chargeCd + T.chargeTime)), 9);
    smallText('Drowsy ' + '●'.repeat(e.drowsy) + '○'.repeat(T.drowsyToSleep - e.drowsy) + '  Hits ' + e.hits, x + 10, y + 46, 11, '#ddd', 'left');
  } else {
    smallText('Corn ' + e.corn + ' · Cloth ' + e.cloths, x + 10, y + 32, 12, '#ffe14d', 'left');
    ctx.fillStyle = 'rgba(255,255,255,0.15)'; ctx.fillRect(x + 112, y + 27, 78, 9);
    ctx.fillStyle = e.stamina > 0.25 ? '#5fd35f' : '#e0a030'; ctx.fillRect(x + 112, y + 27, 78 * e.stamina, 9);
    smallText(usesPad(pl.idx) ? Pad.name(0, pl.idx) + ' throw · ' + Pad.name(1, pl.idx) + ' dive' : TOUCH.on ? 'Flick the stick twice to dive' : 'Double-tap a direction to dive', x + 10, y + 46, 11, '#ddd', 'left');
  }
}

function drawHUD() {
  // top bar
  const tc = TOUCH.compact;
  const w = tc ? Math.min(420, VW - 68) : Math.min(420, VW - 16), x = tc ? 8 : VW / 2 - w / 2, y = tc ? 6 : 10, mx = x + w / 2;
  ctx.fillStyle = 'rgba(20,14,8,0.75)'; roundRect(ctx, x, y, w, 52 + (tc ? 0 : 6), 12); ctx.fill();
  const total = T.matchPhases.reduce((a, p) => a + p[1], 0), left = Math.max(0, total - S.t);
  smallText(S.phase === 'stampede' ? 'STAMPEDE' : 'BULL FIGHT', mx, y + (tc ? 15 : 17), tc ? 13 : 15, S.phase === 'stampede' ? '#ff6b4a' : '#ffe14d');
  const clock = Math.floor(left / 60) + ':' + String(Math.floor(left % 60)).padStart(2, '0');
  smallText(tc ? Math.ceil(S.phaseT) + 's · ' + clock : Math.ceil(S.phaseT) + 's · match ' + clock, mx, y + (tc ? 36 : 40), tc ? 11 : 13, '#ddd');
  const fs = tc ? 15 : 20;
  smallText('BULLS ' + S.score.bulls, x + 14, y + (tc ? 26 : 29), fs, '#ff5a3c', 'left');
  smallText(S.score.crowd + ' CROWD', x + w - 14, y + (tc ? 26 : 29), fs, '#ffe14d', 'right');
  if (S.help.k > 0.3) { const l = S.help.team === 'bulls'; smallText(l ? '▲ FIRED UP' : 'DIGGING DEEP ▲', l ? x + 14 : x + w - 14, y + (tc ? 42 : 48), tc ? 9 : 11, '#7ff0a0', l ? 'left' : 'right'); }
  // feed (on phones it hides while the banner is up, so they never overlap)
  let fy = tc ? 140 : 84;
  if (!(tc && S.banner)) for (const f of S.feed.slice(0, tc ? 3 : 5)) { ctx.globalAlpha = Math.min(1, f.t); outlinedText(f.msg, VW / 2, fy, tc ? 13 : 15, f.color); fy += tc ? 19 : 22; }
  ctx.globalAlpha = 1;
  if (S.banner) {
    const b = S.banner, a = Math.min(1, b.t, (2.6 - b.t) * 4);
    const by = tc ? Math.max(VH * 0.32, 150) : VH * 0.32;
    ctx.globalAlpha = a; bigText(b.title, VW / 2, by, Math.min(72, VW / (tc ? 9 : 10), tc ? VH / 6 : 72), S.phase === 'stampede' ? '#ff6b4a' : '#ffe14d');
    outlinedText(b.sub, VW / 2, by + (tc ? 36 : 50), tc ? Math.min(16, VW / 26) : 18, '#fff'); ctx.globalAlpha = 1;
  }
}

function drawTitleTouch() {
  const land = VW > VH;
  const tsz = Math.min(96, VW / 8, VH * 0.17);
  bigText('BULL RACER', VW / 2, VH * 0.12, tsz, '#ffe14d');
  outlinedText('Village Stampede', VW / 2, VH * 0.12 + tsz * 0.7, Math.min(30, tsz * 0.42), '#fff');
  const role = S.roles[0] === 'runner' ? 'runner' : 'bull';
  const cw = Math.min(340, VW - 32), ch = land ? 104 : 124, cx = VW / 2 - cw / 2, cy = VH * (land ? 0.34 : 0.3);
  ctx.fillStyle = 'rgba(20,12,6,0.82)'; roundRect(ctx, cx, cy, cw, ch, 14); ctx.fill();
  ctx.strokeStyle = '#ffd23f'; ctx.lineWidth = 3; roundRect(ctx, cx, cy, cw, ch, 14); ctx.stroke();
  smallText('YOU PLAY AS', cx + cw / 2, cy + 20, 14, '#ffd23f');
  smallText(role === 'bull' ? '🐂  BULL' : '🏃  VILLAGER', cx + cw / 2, cy + 52, 26, '#fff');
  smallText(role === 'bull' ? 'Ram bulls, flatten the crowd' : 'Dodge bulls, throw sleepy corn', cx + cw / 2, cy + 82, 13, '#ddd');
  if (AIP.on) smallText('With 7 AI players, 4 bulls against 4 villagers', VW / 2, cy + ch + (land ? 16 : 70), 12, '#ffe14d');
  if (!land) smallText(usesPad(0) ? 'Stick to move · ' + Pad.name(0) + (role === 'bull' ? ' to ram' : ' to throw · ' + Pad.name(1) + ' to dive') : !TOUCH.on ? moveName(0) + ' to move · ' + bindName(0, 'act', 1) + (role === 'bull' ? ' to ram' : ' to throw corn') : role === 'bull' ? 'Stick to steer · CHARGE to ram' : 'Stick to run · THROW to feed bulls', cx + cw / 2, cy + 104, 12, '#ffcf9a');
  if (!TOUCH.on) {   // small window or clip-on controller: no on-screen buttons, so say what to press
    const y0 = cy + ch + (land ? 44 : 100);
    smallText(usesPad(0) ? Pad.name(3) + ' switch role   ·   ' + Pad.okName() + ' or ' + Pad.name(9) + ' to start' : bindName(0, 'act', 1) + ' switch role   ·   SPACE to start', VW / 2, y0, 16, '#fff');
    smallText('Player 2: ' + (S.roles[1] ? (S.roles[1] === 'bull' ? 'BULL' : 'VILLAGER') : 'not playing') + '  ·  ' + (usesPad(1) ? Pad.okName() + ' on controller 2' : bindName(1, 'act', 1)) + ' to join / switch', VW / 2, y0 + 24, 13, '#3fd2ff');
  }
  if (!land) {
    smallText('Bulls score by ramming people and bulls.', VW / 2, cy + ch + 26, 12, 'rgba(255,255,255,0.8)');
    smallText('The crowd scores by feeding bulls corn: 3 and they sleep.', VW / 2, cy + ch + 46, 12, 'rgba(255,255,255,0.8)');
  }
}

function drawTitle() {
  const t = performance.now() / 1000;
  const grd = ctx.createLinearGradient(0, 0, 0, VH);
  grd.addColorStop(0, '#f08a3c'); grd.addColorStop(0.55, '#c9542a'); grd.addColorStop(0.56, '#6b3d1f'); grd.addColorStop(1, '#3b2312');
  ctx.fillStyle = grd; ctx.fillRect(0, 0, VW, VH);
  // sun + acacia silhouettes
  ctx.fillStyle = '#ffd36b'; ctx.beginPath(); ctx.arc(VW * 0.72, VH * 0.42, Math.min(VW, VH) * 0.13, 0, TAU); ctx.fill();
  ctx.fillStyle = '#2b170b';
  for (const [tx, s] of [[0.12, 1], [0.86, 0.8], [0.5, 0.55]]) {
    const X = VW * tx, Y = VH * 0.56, S2 = Math.min(VW, VH) * 0.12 * s;
    ctx.fillRect(X - 3, Y - S2 * 0.9, 6, S2 * 0.9);
    ctx.beginPath(); ctx.ellipse(X, Y - S2, S2 * 1.3, S2 * 0.28, 0, 0, TAU); ctx.fill();
  }
  // running bull silhouettes
  for (let i = 0; i < 4; i++) {
    const X = ((t * 120 + i * VW / 4) % (VW + 200)) - 100, Y = VH * 0.585 + (i % 2) * 14;
    ctx.save(); ctx.translate(X, Y); ctx.fillStyle = '#1b0f07';
    ctx.beginPath(); ctx.ellipse(0, 0, 26, 12, 0, 0, TAU); ctx.fill(); ctx.beginPath(); ctx.ellipse(28, -4, 9, 7, 0, 0, TAU); ctx.fill();
    ctx.strokeStyle = '#1b0f07'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(30, -8); ctx.quadraticCurveTo(28, -26, 44, -28); ctx.stroke();
    const l = Math.sin(t * 14 + i) * 6; ctx.lineWidth = 4;
    for (const lx of [-16, 14]) { ctx.beginPath(); ctx.moveTo(lx, 6); ctx.lineTo(lx + l, 20); ctx.stroke(); ctx.beginPath(); ctx.moveTo(lx + 5, 6); ctx.lineTo(lx + 5 - l, 20); ctx.stroke(); }
    ctx.restore();
  }
  if (TOUCH.compact) { drawTitleTouch(); return; }
  bigText('BULL RACER', VW / 2, VH * 0.15, Math.min(96, VW / 8), '#ffe14d');
  outlinedText('Village Stampede', VW / 2, VH * 0.15 + Math.min(60, VW / 13), Math.min(30, VW / 26), '#fff');

  const cy = VH * 0.66, cw = Math.min(330, VW / 2 - 30);
  for (let i = 0; i < 2; i++) {
    const role = S.roles[i], cx = VW / 2 + (i ? 12 : -12 - cw), col = i ? '#3fd2ff' : '#ffd23f';
    ctx.fillStyle = 'rgba(20,12,6,0.8)'; roundRect(ctx, cx, cy, cw, 150, 14); ctx.fill();
    ctx.strokeStyle = role ? col : 'rgba(255,255,255,0.2)'; ctx.lineWidth = 3; roundRect(ctx, cx, cy, cw, 150, 14); ctx.stroke();
    smallText('PLAYER ' + (i + 1), cx + cw / 2, cy + 22, 16, col);
    smallText(role === 'bull' ? '🐂  BULL' : role === 'runner' ? '🏃  VILLAGER' : '— not playing —', cx + cw / 2, cy + 55, 24, role ? '#fff' : '#888');
    smallText(role === 'bull' ? 'Ram bulls, flatten the crowd' : role === 'runner' ? 'Double-tap a direction to dive, throw sleepy corn' : '', cx + cw / 2, cy + 84, 13, '#ddd');
    smallText(i === 0 ? 'Press ' + (usesPad(0) ? Pad.name(3) : bindName(0, 'act', 1)) + ' to switch role' : 'Press ' + (usesPad(1) ? Pad.okName() : bindName(1, 'act', 1)) + ' to join / switch', cx + cw / 2, cy + 112, 13, '#ffcf9a');
    smallText(moveName(i) + ' · ' + bindName(i, 'act', 1) + ' action · ' + bindName(i, 'sprint', 1), cx + cw / 2, cy + 132, 12, '#aaa');
  }
  const r = S.roles.filter(Boolean);
  const modeTxt = r.length < 2 ? AIP.on ? 'You and 7 AI players' : 'Solo game' : r[0] === r[1] ? 'Co-op: both on team ' + (r[0] === 'bull' ? 'BULLS' : 'CROWD') : 'Versus: Bull vs Villager';
  outlinedText(modeTxt, VW / 2, cy - 24, 18, '#fff');
  if (Math.floor(t * 2) % 2) bigText('Press ' + (usesPad(0) ? Pad.okName() : 'SPACE') + ' to start', VW / 2, cy + 190, 28, '#fff');
  smallText('Keyboard, touch or controller. ' + (usesPad(0) ? Pad.name(8) : 'F2') + ' shows the controls', VW / 2, cy + 222, 12, 'rgba(255,255,255,0.6)');
  smallText('Bulls score for every person and bull they hit. The crowd scores by surviving stampedes and feeding bulls corn: 3 corn and a bull falls asleep.', VW / 2, VH - 22, 13, 'rgba(255,255,255,0.75)');
}

// how near the losing side came: their points against the winners' points
function drawClose(y, w) {
  const a = S.score.bulls, b = S.score.crowd, hi = Math.max(a, b), lo = Math.min(a, b);
  if (!hi || hi === lo) return;
  Feel.bar(ctx, { x: VW / 2 - w / 2, y, w, h: 12, value: lo / hi, color: a < b ? '#ff5a3c' : '#ffe14d', label: (a < b ? 'The bulls' : 'The crowd') + ' came within ' + (hi - lo) + ' points', size: 13 });
}
function drawOver() {
  ctx.fillStyle = 'rgba(10,6,3,0.72)'; ctx.fillRect(0, 0, VW, VH);
  const bw = S.score.bulls > S.score.crowd, tie = S.score.bulls === S.score.crowd;
  if (TOUCH.compact) {
    const y0 = VH * (VH < 420 ? 0.1 : 0.2);
    bigText(tie ? 'A DRAW!' : bw ? 'THE BULLS WIN!' : 'THE CROWD WINS!', VW / 2, y0, Math.min(72, VW / 9, VH / 6), tie ? '#fff' : bw ? '#ff5a3c' : '#ffe14d');
    outlinedText(bw ? 'Total chaos in the village.' : tie ? 'Nobody is quite sure what happened.' : 'Every bull is snoring in the maize.', VW / 2, y0 + 38, Math.min(18, VW / 22), '#fff');
    smallText('Bulls ' + S.score.bulls + '   ·   Crowd ' + S.score.crowd, VW / 2, y0 + 68, 22, '#fff');
    drawClose(y0 + 86, Math.min(300, VW - 60));
    smallText('Flattened ' + S.stats.peopleHit + '  ·  Clashes ' + S.stats.bullClashes + '  ·  Asleep ' + S.stats.bullsSlept + '  ·  Corn ' + S.stats.cornThrown, VW / 2, y0 + 130, 12, '#ddd');
    AIP.drawTable(y0 + (VH < 420 ? 140 : 148), true);
    if (S.overT > OVER_WAIT && !TOUCH.on) smallText((usesPad(0) ? Pad.okName() : 'SPACE') + ' rematch  ·  ' + (usesPad(0) ? Pad.backName() : 'ESC') + ' menu', VW / 2, VH - 14, 14, '#ffcf9a');
    return;
  }
  bigText(tie ? 'A DRAW!' : bw ? 'THE BULLS WIN!' : 'THE CROWD WINS!', VW / 2, VH * 0.3, Math.min(72, VW / 10), tie ? '#fff' : bw ? '#ff5a3c' : '#ffe14d');
  outlinedText(bw ? 'Total chaos in the village.' : tie ? 'Nobody is quite sure what happened.' : 'Every bull is snoring in the maize.', VW / 2, VH * 0.3 + 54, 20, '#fff');
  smallText('Bulls ' + S.score.bulls + '   ·   Crowd ' + S.score.crowd, VW / 2, VH * 0.48, 26, '#fff');
  smallText('People flattened ' + S.stats.peopleHit + '  ·  Bull clashes ' + S.stats.bullClashes + '  ·  Bulls put to sleep ' + S.stats.bullsSlept + '  ·  Corn thrown ' + S.stats.cornThrown, VW / 2, VH * 0.48 + 82, 16, '#ddd');
  drawClose(VH * 0.48 + 24, 380);
  AIP.drawTable(VH * 0.48 + 104, false);
  if (S.overT > OVER_WAIT) smallText((usesPad(0) ? Pad.okName() : 'SPACE') + ' for a rematch   ·   ' + (usesPad(0) ? Pad.backName() : 'ESC') + ' for the menu', VW / 2, Math.min(VH - 20, VH * 0.48 + 256), 18, '#ffcf9a');
}

// ---------------------------------------------------------------- pause menu + key rebinding
const DEFAULT_BINDS = JSON.parse(JSON.stringify(BINDS));
const BIND_KEY = 'bullRacerBinds.v1';
(function loadBinds() {
  try {
    const saved = JSON.parse(localStorage.getItem(BIND_KEY) || 'null');
    if (Array.isArray(saved) && saved.length === 2) saved.forEach((b, i) => { for (const k in DEFAULT_BINDS[i]) if (b && b[k] !== undefined) BINDS[i][k] = b[k]; });
  } catch (e) { /* storage unavailable: keep defaults */ }
})();
function saveBinds() { try { localStorage.setItem(BIND_KEY, JSON.stringify(BINDS)); } catch (e) { /* ignore */ } }
const BIND_ROWS = [['up', 'Move up'], ['down', 'Move down'], ['left', 'Move left'], ['right', 'Move right'], ['act', 'Charge / throw corn'], ['sprint', 'Trot / sprint'], ['cloth', 'Throw red cloth']];
const KEY_NAMES = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', ShiftLeft: 'L-Shift', ShiftRight: 'R-Shift', ControlLeft: 'L-Ctrl', ControlRight: 'R-Ctrl',
  AltLeft: 'L-Alt', AltRight: 'R-Alt', Space: 'Space', Enter: 'Enter', NumpadEnter: 'Num Enter', Slash: '/', Period: '.', Comma: ',', Semicolon: ';', Quote: "'",
  BracketLeft: '[', BracketRight: ']', Backslash: '\\', Minus: '-', Equal: '=', Backquote: '`', Tab: 'Tab', Backspace: 'Backspace', NumpadDecimal: 'Num .', CapsLock: 'Caps' };
function keyName(code) {
  if (!code) return '—';
  if (KEY_NAMES[code]) return KEY_NAMES[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return 'Num ' + code.slice(6);
  return code;
}
function bindName(i, action, max = 3, keysOnly = false) {
  if (!keysOnly && usesPad(i)) return action === 'act' ? Pad.name(0, i) : Pad.name(7, i);
  const v = BINDS[i][action];
  const list = (Array.isArray(v) ? v : [v]).filter(Boolean);
  return list.length ? list.slice(0, max).map(keyName).join(' / ') : '—';
}
function moveName(i) {
  if (usesPad(i)) return 'Stick';
  const b = BINDS[i];
  if (b.up === 'KeyW' && b.left === 'KeyA' && b.down === 'KeyS' && b.right === 'KeyD') return 'WASD';
  if (b.up === 'ArrowUp' && b.left === 'ArrowLeft' && b.down === 'ArrowDown' && b.right === 'ArrowRight') return 'Arrows';
  return [b.up, b.left, b.down, b.right].map(keyName).join('');
}
function applyBind(code) {
  const { player, action } = S.menu.waiting;
  // a key does one job: take it off anything else that used it
  for (const b of BINDS) for (const k in b) {
    if (Array.isArray(b[k])) b[k] = b[k].filter(c => c !== code);
    else if (b[k] === code) b[k] = '';
  }
  BINDS[player][action] = Array.isArray(DEFAULT_BINDS[player][action]) ? [code] : code;
  saveBinds();
}
function openPause() { S.paused = true; S.menu = { screen: 'main', sel: 0 }; for (const k in keys) keys[k] = false; }
function closePause() { S.paused = false; S.menu = null; }
const PAUSE_ITEMS = [
  ['Resume', () => closePause()],
  ['Controls', () => { S.menu = { screen: 'controls', sel: 0, player: 0 }; }],
  [() => AIP.label, () => { AIP.cycle(); feed('Applies from the next match', '#ffe14d'); }],
  [() => Feel.label, () => { Feel.cycle(); }],
  ['Restart match', () => { closePause(); startMatch(); }],
  ['Exit to main menu', () => { closePause(); S.mode = 'title'; }],
];
function controlRows() {
  const rows = BIND_ROWS.map(([action, label]) => ({ label, value: bindName(S.menu.player, action, 3, true), fn: () => { S.menu.waiting = { player: S.menu.player, action }; } }));
  rows.push({ label: 'Reset to defaults', fn: () => { BINDS.forEach((b, i) => Object.assign(b, JSON.parse(JSON.stringify(DEFAULT_BINDS[i])))); saveBinds(); Sound.pickup(); } });
  rows.push({ label: 'Back', fn: () => { S.menu = { screen: 'main', sel: 1 }; } });
  return rows;
}
function menuInput() {
  const p = [padState[0], padState[1]].filter(Boolean);
  const any = (codes, f) => codes.some(c => pressed[c]) || p.some(q => q[f]);
  const navUp = ['ArrowUp', 'KeyW', BINDS[0].up, BINDS[1].up], navDown = ['ArrowDown', 'KeyS', BINDS[0].down, BINDS[1].down];
  const navLeft = ['ArrowLeft', 'KeyA', BINDS[0].left, BINDS[1].left], navRight = ['ArrowRight', 'KeyD', BINDS[0].right, BINDS[1].right];
  return {
    up: any(navUp, 'upPressed'), down: any(navDown, 'downPressed'), left: any(navLeft, 'leftPressed'), right: any(navRight, 'rightPressed'),
    ok: any(['Enter', 'NumpadEnter', 'Space', 'KeyF', ...BINDS[0].act, ...BINDS[1].act], 'okPressed'),
    back: any(['Backspace'], 'backPressed'),
  };
}
function updatePauseMenu() {
  const m = S.menu; if (!m) return;
  if (m.waiting) { if (padState.some(p => p && (p.backPressed || p.okPressed))) m.waiting = null; return; }   // a controller can always back out of "press a key"
  const inp = menuInput();
  const items = m.screen === 'main' ? PAUSE_ITEMS.map(([label, fn]) => ({ label: typeof label === 'function' ? label() : label, fn })) : controlRows();
  if (inp.up) { m.sel = (m.sel + items.length - 1) % items.length; Sound.tone(500, 0.04, 'triangle', 0.05); }
  if (inp.down) { m.sel = (m.sel + 1) % items.length; Sound.tone(500, 0.04, 'triangle', 0.05); }
  if (m.screen === 'controls' && (inp.left || inp.right)) { m.player = 1 - m.player; Sound.tone(600, 0.04, 'triangle', 0.05); }
  if (inp.back) { if (m.screen === 'main') closePause(); else S.menu = { screen: 'main', sel: 1 }; return; }
  if (inp.ok) { Sound.pickup(); items[m.sel].fn(); }
}
// clickable / tappable regions of the pause menu, rebuilt every frame it is drawn
let menuHits = [];
canvas.addEventListener('pointerdown', e => {
  if (!S.paused || !S.menu) return;
  if (S.menu.waiting) { S.menu.waiting = null; return; } // tap elsewhere cancels "press a key"
  const x = e.clientX, y = e.clientY;
  const h = menuHits.find(r => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);
  if (h) { e.preventDefault(); Sound.pickup(); h.fn(); }
});
function drawPauseMenu() {
  menuHits = [];
  const m = S.menu || { screen: 'main', sel: 0 };
  ctx.fillStyle = 'rgba(10,6,3,0.66)'; ctx.fillRect(0, 0, VW, VH);
  const main = m.screen === 'main';
  const items = main ? PAUSE_ITEMS.map(([label, fn]) => ({ label: typeof label === 'function' ? label() : label, fn })) : controlRows();
  const rowH = main ? Math.min(52, (VH - 130) / items.length) : 40, pw = Math.min(main ? 380 : 540, VW - 24);
  const head = main ? 70 : 118, ph = head + items.length * rowH + 44;
  const px = VW / 2 - pw / 2, py = Math.max(8, VH / 2 - ph / 2);
  ctx.fillStyle = 'rgba(32,20,10,0.96)'; roundRect(ctx, px, py, pw, ph, 18); ctx.fill();
  ctx.strokeStyle = '#ffd23f'; ctx.lineWidth = 3; roundRect(ctx, px, py, pw, ph, 18); ctx.stroke();
  bigText(main ? 'PAUSED' : 'CONTROLS', VW / 2, py + 38, 34, '#ffe14d');
  if (!main) {
    for (let i = 0; i < 2; i++) {
      const tw = 130, tx = VW / 2 + (i ? 6 : -6 - tw), ty = py + 66, on = m.player === i, col = i ? '#3fd2ff' : '#ffd23f';
      ctx.fillStyle = on ? col : 'rgba(255,255,255,0.08)'; roundRect(ctx, tx, ty, tw, 34, 10); ctx.fill();
      smallText('Player ' + (i + 1), tx + tw / 2, ty + 17, 15, on ? '#2a1a0a' : '#ddd');
      menuHits.push({ x: tx, y: ty, w: tw, h: 34, fn: () => { m.player = i; } });
    }
  }
  items.forEach((it, i) => {
    const y = py + head + i * rowH, sel = i === m.sel;
    if (sel) { ctx.fillStyle = 'rgba(255,210,63,0.22)'; roundRect(ctx, px + 14, y + 3, pw - 28, rowH - 6, 10); ctx.fill(); }
    const waiting = m.waiting && !main && i < BIND_ROWS.length && BIND_ROWS[i][0] === m.waiting.action;
    if (main || it.value === undefined) smallText((sel ? '▶  ' : '') + it.label, VW / 2, y + rowH / 2, main ? 20 : 16, sel ? '#fff' : '#d8c8b0');
    else {
      smallText(it.label, px + 32, y + rowH / 2, 16, sel ? '#fff' : '#d8c8b0', 'left');
      smallText(waiting ? 'Press a key… (Esc cancels)' : it.value, px + pw - 32, y + rowH / 2, 16, waiting ? '#ffe14d' : sel ? '#ffe14d' : '#fff', 'right');
    }
    menuHits.push({ x: px + 14, y, w: pw - 28, h: rowH, fn: () => { m.sel = i; it.fn(); } });
  });
  const hint = main ? (TOUCH.on ? 'Tap an option' : usesPad(0) ? Pad.okName() + ' select · ' + Pad.backName() + ' resume · ' + Pad.name(8) + ' controller buttons' : '↑ ↓ choose · Enter select · Esc resume')
    : (TOUCH.on || usesPad(0) ? 'These are the keyboard keys. Changing one needs a keyboard.' : '↑ ↓ choose · Enter change key · ← → switch player · Esc back');
  smallText(hint, VW / 2, py + ph - 22, 13, 'rgba(255,255,255,0.65)');
}

// ---------------------------------------------------------------- loop
let last = performance.now(), acc = 0;
const STEP = 1 / 60;
function frame(now) {
  acc += Math.min(0.1, (now - last) / 1000); last = now;
  while (acc >= STEP) { update(STEP); for (const k in pressed) delete pressed[k]; acc -= STEP; }
  render();
  requestAnimationFrame(frame);
}
// test hook for automated checks
window.__bullRacer = { S, T, startMatch, update, render, get bulls() { return S.bulls; } };
// start once every script is in: on a slow connection the first frame could otherwise run before players.js
if (document.readyState === 'loading') addEventListener('DOMContentLoaded', () => requestAnimationFrame(frame)); else requestAnimationFrame(frame);
