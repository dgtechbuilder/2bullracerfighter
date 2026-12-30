// Bull Racer: AI players.
// These are not crowd NPCs. Each one holds a virtual stick and buttons and plays through the same code path as a
// human (same speed, stamina, corn limit, cooldowns and knock-downs). What makes them feel like people:
//  - they react late (every one has a reaction time) and their aim wobbles
//  - they commit to a plan for a while, get tunnel vision, hold grudges, and look after team mates
//  - AI bulls learn which way YOU like to dive and start aiming there
// Loaded after game.js, which calls the hooks: join, update, credit, noteDodge.
'use strict';
const AIP = (() => {
  // react: seconds to notice something new. aim: aiming error in radians. dive: chance a dive comes off.
  // team: how much they care about helping you. greed: how much they chase points. chat: how much they talk.
  const CAST = [
    { name: 'KofiClutch',  color: '#ff9f43', react: 0.22, aim: 0.09, dive: 0.82, team: 0.5, greed: 0.8, chat: 0.6 },
    { name: 'zuri.plays',  color: '#7bed9f', react: 0.18, aim: 0.06, dive: 0.88, team: 1.0, greed: 0.5, chat: 0.5 },
    { name: 'tendai_tricks', color: '#c39bff', react: 0.26, aim: 0.12, dive: 0.76, team: 0.3, greed: 0.7, chat: 1.0 },
    { name: 'nal3di',      color: '#70a1ff', react: 0.15, aim: 0.05, dive: 0.92, team: 0.6, greed: 0.9, chat: 0.15 },
    { name: 'babaBaraka',  color: '#ffb8d0', react: 0.4,  aim: 0.2,  dive: 0.5,  team: 0.8, greed: 0.4, chat: 0.9 },
    { name: 'WamboRush',   color: '#ff6b81', react: 0.24, aim: 0.13, dive: 0.7,  team: 0.4, greed: 1.0, chat: 0.8 },
    { name: 'AmaraQ',      color: '#5ee7df', react: 0.2,  aim: 0.08, dive: 0.84, team: 0.9, greed: 0.6, chat: 0.4 },
    { name: 'ochi_ng',     color: '#d4e157', react: 0.32, aim: 0.15, dive: 0.65, team: 0.9, greed: 0.5, chat: 0.7 },
  ];
  const LINES = {
    startBull: ['gl hf', 'someone is getting flattened', 'ok bulls, field first'],
    startRun: ['gl hf', 'grab corn before the whistle', 'stick together this time'],
    flatten: ['sorry not sorry', 'too slow!', 'boom', 'who parked there?'],
    flattenYou: ['got you!', 'saw that dive coming', 'read you like a book', 'gg next'],
    ouch: ['eish', 'nooo', 'ok that hurt', 'how did that hit me', 'again?!'],
    sleep: ['night night', 'sleep tight', 'one down', 'corn works every time'],
    slept: ['who keeps feeding me', 'zzz... rude'],
    help: ['behind you!', 'I got this one, run!', 'dive! dive!', 'coming to you'],
    corn: ['need corn', 'out, going to a sack'],
    dodge: ['haha missed', 'too easy', 'olé'],
    clash: ['horns first!', 'move over', 'my field'],
    revenge: ['you again', 'I remember you', 'my turn'],
    last: ['last one, go go', 'final stampede, focus'],
  };
  const LEVELS = [['Off', 0], ['Chill', 0.55], ['Sharp', 1], ['Pro', 1.35]];
  const KEY = 'bullRacerAI.v1';
  let level = 2;
  try { const v = parseInt(localStorage.getItem(KEY), 10); if (v >= 0 && v < LEVELS.length) level = v; } catch (e) { /* storage unavailable */ }

  let bots = [], quiet = 0, lastPhase = -1;
  const habit = { side: 0, n: 0 }; // which way the human dives: -1 left of the bull, +1 right
  const skill = () => LEVELS[level][1];
  const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;
  const len = Math.hypot;

  class Bot {
    constructor(persona, role, ent) {
      const k = 1 / Math.max(0.5, skill());
      this.p = persona; this.role = role; this.ent = ent; this.name = persona.name; this.color = persona.color;
      this.react = persona.react * k; this.aim = persona.aim * k; this.dive = clamp(persona.dive * (0.55 + 0.45 * skill()), 0.15, 0.96);
      this.input = { x: 0, y: 0, act: false, actPressed: false, sprint: false };
      this.pts = 0; this.think = rand(0, 0.3); this.plan = null; this.planT = 0; this.dir = null; this.seen = new Map();
      this.wait = 0; this.grudge = null; this.talkT = rand(3, 8); this.bubble = null; this.bubbleT = 0; this.stuck = 0; this.pause = 0;
    }
  }

  function say(b, key, always) {
    if (!always && (quiet > 0 || b.talkT > 0 || Math.random() > b.p.chat)) return;
    const line = pick(LINES[key]);
    quiet = 2.6; b.talkT = rand(7, 14);
    const me = S.players[0] && S.players[0].ent;
    b.bubble = line; b.bubbleT = 2.2;
    if (always || !me || dist2(me, b.ent) > 520 * 520) feed(b.name + ': ' + line, b.color);
  }
  const awake = e => e.sleep <= 0;
  const up = e => e.downed <= 0;
  const played = e => !!(e.human || e.bot);

  // ------------------------------------------------------------ villagers
  // Look in 16 directions and take the one that is open, safest and closest to where we want to go.
  function pickDir(b, gx, gy, pull, fear) {
    const p = b.ent; let best = null, bs = -Infinity;
    const gl = len(gx - p.x, gy - p.y) || 1, ux = (gx - p.x) / gl, uy = (gy - p.y) / gl;
    for (let i = 0; i < 16; i++) {
      const a = i / 16 * TAU, cx = Math.cos(a), cy = Math.sin(a), x = p.x + cx * 70, y = p.y + cy * 70;
      if (blocked(p.x + cx * 30, p.y + cy * 30, p.r, false)) continue;
      let s = (cx * ux + cy * uy) * pull;
      if (blocked(x, y, p.r, false)) s -= 0.5;
      if (b.dir !== null) s += Math.cos(angDiff(a, b.dir)) * 0.25; // people don't zig-zag every step
      if (fear > 0) for (const bl of S.bulls) {
        if (!awake(bl)) continue;
        const fx = bl.x + bl.vx * 0.3, fy = bl.y + bl.vy * 0.3, d = len(x - fx, y - fy);
        if (d < 360) s -= fear * (360 - d) / 130;
        // stay out of the line in front of the horns
        const off = Math.abs(angDiff(bl.angle, Math.atan2(y - bl.y, x - bl.x)));
        if (d < 330 && off < 0.35) s -= fear * 0.9;
      }
      if (x < 60 || y < 60 || x > WW - 60 || y > WH - 60) s -= 1.5;
      const out = outsideZone(x, y, 60); if (out > 0) s -= 1.2 + Math.min(2, out / 150); // stay out of the dust
      if (s > bs) { bs = s; best = a; }
    }
    return best;
  }
  function nearestSack(p) {
    let best = null, bd = Infinity;
    for (const s of sacks) {
      if (s.t > 0) continue;
      let d = len(s.x - p.x, s.y - p.y);
      for (const bl of S.bulls) if (awake(bl) && len(bl.x - s.x, bl.y - s.y) < 220) d += 500;
      if (outsideZone(s.x, s.y, 0) > 0) d += 1500;
      if (d < bd) { bd = d; best = s; }
    }
    return best;
  }
  function hunted(e) { // is a bull bearing down on this villager?
    for (const bl of S.bulls) {
      if (!awake(bl)) continue;
      const d = len(e.x - bl.x, e.y - bl.y);
      if (d < 330 && Math.abs(angDiff(bl.angle, Math.atan2(e.y - bl.y, e.x - bl.x))) < 0.45) return bl;
    }
    return null;
  }
  function runnerPlan(b) {
    const p = b.ent;
    b.planT = rand(0.9, 2);
    if (p.corn === 0) { const s = nearestSack(p); if (b.plan && b.plan.kind !== 'sack') say(b, 'corn'); return { kind: 'sack', s }; }
    // someone on our side is in trouble: go and feed that bull
    for (const pl of S.players) if (pl.role === 'runner' && up(pl.ent) && dist2(pl.ent, p) < 800 * 800) {
      const bl = hunted(pl.ent);
      if (bl && Math.random() < b.p.team) { say(b, 'help'); return { kind: 'bull', bl }; }
    }
    if (p.corn < 3 && Math.random() < 0.6) { const s = nearestSack(p); if (s && dist2(s, p) < 300 * 300) return { kind: 'sack', s }; }
    let best = null, bs = -Infinity;
    for (const bl of S.bulls) {
      if (!awake(bl)) continue;
      const d = len(bl.x - p.x, bl.y - p.y);
      const s = bl.drowsy * 260 * b.p.greed + (b.grudge === bl ? 180 : 0) - d * 0.6 + rand(-80, 80);
      if (s > bs) { bs = s; best = bl; }
    }
    if (!best) return { kind: 'sack', s: nearestSack(p) };
    return { kind: 'bull', bl: best };
  }
  function playRunner(b, dt) {
    const p = b.ent, inp = b.input;
    inp.x = inp.y = 0; inp.act = inp.actPressed = inp.sprint = false;
    if (p.downed > 0) { b.plan = null; b.dir = null; return; }
    // 1. a charge is coming. Notice it (late), then dive across it if the timing is right.
    let near = null, nd = Infinity;
    for (const bl of S.bulls) {
      if (!awake(bl)) { b.seen.delete(bl); continue; }
      const dx = p.x - bl.x, dy = p.y - bl.y, d = len(dx, dy);
      if (d < nd) { nd = d; near = bl; }
      const hot = (bl.charge > 0 || bl.lunge > 0) && d < 320 && Math.abs(angDiff(bl.angle, Math.atan2(dy, dx))) < 0.5;
      if (!hot) { if (bl.charge <= 0 && bl.lunge <= 0) b.seen.delete(bl); continue; }
      let w = b.seen.get(bl);
      if (!w) b.seen.set(bl, w = { t: b.react * rand(0.8, 1.5), will: Math.random() < b.dive, at: rand(95, 165) });
      w.t -= dt;
      if (w.t <= 0 && w.will && !w.done && d < w.at && p.dodgeCd <= 0) {
        w.done = true;
        const side = dx * Math.sin(bl.angle) - dy * Math.cos(bl.angle) > 0 ? -1 : 1;
        startDodge(p, bl.angle + side * Math.PI / 2 + rand(-0.25, 0.25));
        w.brag = 0.8; b.dir = p.angle; b.plan = null;
        return;
      }
    }
    for (const w of b.seen.values()) if (w.brag > 0) { w.brag -= dt; if (w.brag <= 0) say(b, 'dodge'); }

    // 2. finish a throw we already lined up
    if (b.wait > 0) {
      b.wait -= dt;
      inp.x = Math.cos(b.aimAt); inp.y = Math.sin(b.aimAt);
      if (b.wait <= 0 && p.corn > 0) { p.angle = b.aimAt; inp.act = inp.actPressed = true; b.throwCd = rand(0.5, 1.3); }
      return;
    }
    b.throwCd = Math.max(0, (b.throwCd || 0) - dt);

    // 3. plan
    b.planT -= dt;
    const pl = b.plan;
    if (!pl || b.planT <= 0 || (pl.kind === 'bull' && (!awake(pl.bl) || p.corn === 0)) || (pl.kind === 'sack' && (!pl.s || pl.s.t > 0))) b.plan = runnerPlan(b);
    let gx = p.x, gy = p.y, pull = 0.4; const lost = outsideZone(p.x, p.y, 40) > 0;
    const scared = near && nd < (S.phase === 'stampede' ? 270 : 170);
    if (b.plan.kind === 'sack' && b.plan.s) { gx = b.plan.s.x; gy = b.plan.s.y; pull = 1.5; }
    else if (b.plan.kind === 'bull') {
      const bl = b.plan.bl, d = len(p.x - bl.x, p.y - bl.y) || 1;
      gx = bl.x + (p.x - bl.x) / d * 250; gy = bl.y + (p.y - bl.y) / d * 250; // corn comes down 220-280 away
      pull = Math.abs(d - 250) > 45 ? 1.4 : 0.3;
      if (b.throwCd <= 0 && !p.dodge) {
        const lead = 0.48, tx = bl.x + bl.vx * lead, ty = bl.y + bl.vy * lead, td = len(tx - p.x, ty - p.y);
        if (td > 205 && td < 290) { b.aimAt = Math.atan2(ty - p.y, tx - p.x) + gauss() * b.aim * 1.6; b.wait = rand(0.05, 0.14); }
      }
    }
    if (lost) { gx = ZONE.x; gy = ZONE.y; pull = 1.8; b.pause = 0; }
    b.think -= dt;
    if (b.think <= 0) {
      b.think = rand(0.09, 0.17);
      b.dir = pickDir(b, gx, gy, pull, S.phase === 'stampede' ? 1 : 0.7);
      // now and then a person just stands and looks around
      if (!scared && b.pause <= 0 && Math.random() < 0.012) b.pause = rand(0.3, 1.1);
    }
    b.pause -= dt;
    if (b.dir === null || (b.pause > 0 && !scared)) return;
    if (len(gx - p.x, gy - p.y) < 14 && !scared) return;
    inp.x = Math.cos(b.dir); inp.y = Math.sin(b.dir);
    if (scared) b.run = true; else if (p.stamina < 0.2 || pull < 1) b.run = false; else if (p.stamina > 0.85) b.run = true;
    inp.sprint = !!b.run;
    unstick(b, dt, 95);
  }

  // ------------------------------------------------------------ bulls
  function bullTarget(b) {
    const e = b.ent; let best = null, bs = -Infinity;
    if (S.phase === 'fight') {
      for (const o of S.bulls) {
        if (o === e || !awake(o) || !inRect(o.x, o.y, FIELD, 80)) continue;
        const d = len(o.x - e.x, o.y - e.y);
        const open = o.stun > 0 || (o.chargeCd > 0.4 && o.charge <= 0 && !(o.wind > 0)); // it just spent its charge
        const s = (open ? 220 : 0) + (b.grudge === o ? 160 : 0) - d * 0.5 + rand(-60, 60);
        if (s > bs) { bs = s; best = o; }
      }
      for (const p of S.people) if (up(p) && p.immune <= 0 && inRect(p.x, p.y, FIELD, 0)) {
        const s = 260 - len(p.x - e.x, p.y - e.y) * 0.5; if (s > bs) { bs = s; best = p; }
      }
      return best;
    }
    for (const p of S.people) {
      if (!up(p) || p.immune > 0) continue;
      const dx = p.x - e.x, dy = p.y - e.y, d = len(dx, dy);
      if (d > 900) continue;
      let s = (played(p) ? 90 + 70 * b.p.greed : 40) + (b.grudge === p ? 150 : 0) - d * 0.35 + rand(-40, 40);
      if (outsideZone(p.x, p.y, 0) > 0) s -= 140; // not worth going into the dust for
      // a line of people is worth more than one person: count who else stands behind them
      if (d < 500) for (const q of S.people) if (q !== p && up(q)) {
        const k = ((q.x - e.x) * dx + (q.y - e.y) * dy) / (d * d);
        if (k > 0.3 && k < 1.6 && Math.abs((q.x - e.x) * dy - (q.y - e.y) * dx) / d < 45) s += 16;
      }
      if (s > bs) { bs = s; best = p; }
    }
    return best;
  }
  function lead(b, t, time) {
    const e = b.ent; let x = t.x + t.vx * time, y = t.y + t.vy * time;
    if (t.human && habit.n >= 2) { // they always dive the same way, so aim a little to that side
      const a = Math.atan2(y - e.y, x - e.x), k = 55 * habit.side * Math.min(1, skill());
      x += -Math.sin(a) * k; y += Math.cos(a) * k;
    }
    return [x, y];
  }
  function playBull(b, dt) {
    const e = b.ent, inp = b.input;
    inp.act = inp.actPressed = inp.sprint = false;
    if (e.sleep > 0 || e.stun > 0) { inp.x = inp.y = 0; b.plan = null; b.wait = 0; return; }
    const go = (a) => { inp.x = Math.cos(a); inp.y = Math.sin(a); };
    let t = b.plan;
    if (e.charge > 0) { if (t) { const [x, y] = lead(b, t, 0.12); go(Math.atan2(y - e.y, x - e.x)); } return; }
    b.planT -= dt;
    if (!t || b.planT <= 0 || (t instanceof Bull ? !awake(t) : !up(t) || t.immune > 0)) {
      t = b.plan = bullTarget(b); b.planT = rand(1.2, 2.8); b.feint = Math.random() < 0.35 * skill();
      if (t && t === b.grudge && Math.random() < 0.5) say(b, 'revenge');
    }
    // a rival is charging at me: step off the line
    if (S.phase === 'fight') for (const o of S.bulls) {
      if (o === e || o.charge <= 0) continue;
      const dx = e.x - o.x, dy = e.y - o.y, d = len(dx, dy);
      if (d < 260 && Math.abs(angDiff(o.angle, Math.atan2(dy, dx))) < 0.4) {
        let w = b.seen.get(o); if (!w) b.seen.set(o, w = { t: b.react * rand(1, 1.8) });
        w.t -= dt;
        if (w.t <= 0) { const side = dx * Math.sin(o.angle) - dy * Math.cos(o.angle) > 0 ? -1 : 1; go(steer(e, Math.cos(o.angle + side * 1.5), Math.sin(o.angle + side * 1.5), true, 45)); inp.sprint = true; return; }
      } else b.seen.delete(o);
    }
    let gx, gy;
    if (S.phase === 'fight' && !inRect(e.x, e.y, FIELD, -30)) { gx = FIELD.x + FIELD.w / 2; gy = FIELD.y + FIELD.h / 2; t = null; }
    else if (t) [gx, gy] = lead(b, t, 0.3);
    else {
      if (!b.roam || dist2(e, b.roam) < 90 * 90 || (b.roamT -= dt) < 0) { const q = pick(S.people); b.roam = { x: q.x, y: q.y }; b.roamT = 8; }
      gx = b.roam.x; gy = b.roam.y;
    }
    if (outsideZone(e.x, e.y, 0) > 0 && !(t && len(t.x - e.x, t.y - e.y) < 260)) { gx = ZONE.x; gy = ZONE.y; t = null; }
    const d = len(gx - e.x, gy - e.y) || 1;
    if (t && e.chargeCd <= 0) {
      const a = Math.atan2(gy - e.y, gx - e.x), ready = d < 290 && d > 60 && Math.abs(angDiff(e.angle, a)) < 0.28 &&
        !blocked(e.x + (gx - e.x) / d * Math.min(d, 90), e.y + (gy - e.y) / d * Math.min(d, 90), e.r * 0.8, true);
      // against a real player with a dive ready, hold the charge and get closer first
      const hold = b.feint && !(t instanceof Bull) && played(t) && t.dodgeCd <= 0 && d > 150;
      if (ready && !hold) { b.wait += dt; if (b.wait > b.react * 0.8) { b.wait = 0; go(a + gauss() * b.aim); inp.act = inp.actPressed = true; return; } }
      else b.wait = 0;
    }
    const [vx, vy] = viaGate(e, gx, gy);
    let dx = vx - e.x, dy = vy - e.y;
    if (t instanceof Bull && e.chargeCd > 0 && d < 200) { const c = e.ai.circle; [dx, dy] = [-dy * c - dx * 0.25, dx * c - dy * 0.25]; } // circle until ready
    // clever bulls walk round the corn on the ground
    for (const c of S.piles) {
      const cx = c.x - e.x, cy = c.y - e.y, cd = len(cx, cy);
      if (cd > 130 || cd < 1 || Math.abs(angDiff(Math.atan2(dy, dx), Math.atan2(cy, cx))) > 0.7 || b.p.react > 0.35) continue;
      const side = dx * cy - dy * cx > 0 ? -1 : 1, l = len(dx, dy); dx += -cy / cd * -side * l * 0.8; dy += cx / cd * -side * l * 0.8;
      break;
    }
    b.think -= dt;
    if (b.think <= 0 || b.dir === null) { b.think = rand(0.06, 0.12); b.dir = steer(e, dx, dy, true, 45); }
    go(b.dir); inp.sprint = S.phase === 'stampede' || d > 200;
    unstick(b, dt, 60);
  }
  function unstick(b, dt, least) {
    const e = b.ent;
    b.stuck = len(e.vx, e.vy) < least * 0.4 ? b.stuck + dt : 0;
    if (b.stuck > 0.8) { b.stuck = -0.5; b.plan = null; b.dir = rand(0, TAU); b.think = 0.6; e.steerSide = -(e.steerSide || 1); }
  }

  // ------------------------------------------------------------ hooks used by game.js
  return {
    get bots() { return bots; }, habit, LEVELS,
    get label() { return 'AI players: ' + LEVELS[level][0]; },
    cycle() { level = (level + 1) % LEVELS.length; try { localStorage.setItem(KEY, String(level)); } catch (e) { /* ignore */ } },
    set level(v) { level = v; },
    get on() { return level > 0; },
    // fill the match up to four bulls and four villagers, counting the humans
    join() {
      bots = []; quiet = 2; lastPhase = -1; habit.side = 0; habit.n = 0;
      if (!skill()) return;
      const cast = CAST.slice().sort(() => Math.random() - 0.5);
      const have = r => S.players.filter(p => p.role === r).length;
      let nBulls = 4 - have('bull'), nRun = 4 - have('runner');
      for (const bl of S.bulls) if (!bl.human && nBulls-- > 0) { const b = new Bot(cast.pop(), 'bull', bl); bl.bot = b; bl.name = b.name; bots.push(b); }
      while (nRun-- > 0) {
        const s = pick(watchSpots), p = new Person(s.x, s.y, { type: 'watch', x: s.x, y: s.y });
        const b = new Bot(cast.pop(), 'runner', p);
        p.bot = b; p.corn = T.cornStart; p.shirt = b.color; p.brave = false; S.people.push(p); bots.push(b);
      }
      feed(bots.length + ' AI players joined', '#fff');
    },
    update(dt) {
      quiet -= dt;
      if (S.phaseIdx !== lastPhase) {
        lastPhase = S.phaseIdx;
        for (const b of bots) { b.plan = null; b.planT = 0; }
        const b = bots.length && pick(bots);
        if (b && lastPhase === 0) say(b, b.role === 'bull' ? 'startBull' : 'startRun', true);
        else if (b && lastPhase === T.matchPhases.length - 1) say(b, 'last', true);
      }
      for (const b of bots) {
        b.talkT -= dt; b.bubbleT -= dt;
        if (b.role === 'bull') { playBull(b, dt); if (b.input.actPressed && b.ent.chargeCd <= 0 && b.ent.charge <= 0) startCharge(b.ent); }
        else {
          playRunner(b, dt); if (b.input.actPressed && b.ent.corn > 0) throwCorn(b.ent, b.ent.angle);
          // red cloth: thrown at a bull bearing down on them, aimed with the same wobble as corn
          const e = b.ent; b.clothCd = (b.clothCd || 0) - dt;
          if (e.cloths > 0 && e.downed <= 0 && b.clothCd <= 0) {
            for (const bl of S.bulls) {
              if (bl.blind > 0 || bl.blindSafe > 0 || bl.sleep > 0) continue;
              const d = Math.hypot(bl.x - e.x, bl.y - e.y);
              if (d < 210 && d > 60 && (bl.charge > 0 || bl.lunge > 0 || d < 120)) {
                b.clothCd = rand(1.5, 3);
                if (Math.random() < 0.6) throwCloth(e, Math.atan2(bl.y - e.y, bl.x - e.x) + gauss() * b.aim, d);
                break;
              }
            }
          }
        }
      }
    },
    // personal points for the final table, plus the talk that goes with big moments
    credit(ent, n, what, other) {
      const who = ent && (ent.human || ent.bot); if (who) who.pts = (who.pts || 0) + n;
      const a = ent && ent.bot, v = other && other.bot;
      if (what === 'flat') {
        if (v) { v.grudge = ent; if (Math.random() < 0.5) say(v, 'ouch'); if (ent.bot || ent.human) feed((ent.human ? 'P' + (ent.human.idx + 1) : ent.name) + ' flattened ' + v.name, '#ffb0a0'); }
        if (a && other) say(a, other.human ? 'flattenYou' : 'flatten');
      } else if (what === 'clash') { if (v) v.grudge = ent; if (a) say(a, 'clash'); }
      else if (what === 'sleep') { if (v) { v.grudge = ent; say(v, 'slept'); } if (a) say(a, 'sleep'); }
    },
    noteDodge(p, angle) { // which side of the charge did the human pick?
      let near = null, nd = 260 * 260;
      for (const bl of S.bulls) if (bl.charge > 0 || bl.lunge > 0) { const d = dist2(bl, p); if (d < nd) { nd = d; near = bl; } }
      if (!near) return;
      const side = Math.sin(angle - near.angle) > 0 ? 1 : -1;
      habit.n++; habit.side = habit.side * 0.65 + side * 0.35;
    },
    table() {
      const rows = S.players.map(p => ({ name: 'P' + (p.idx + 1) + ' (you)', color: p.color, pts: p.pts || 0, role: p.role }))
        .concat(bots.map(b => ({ name: b.name, color: b.color, pts: b.pts, role: b.role, ai: true })));
      if (S.players.length > 1) rows.forEach(r => { r.name = r.name.replace(' (you)', ''); });
      return rows.sort((a, b) => b.pts - a.pts);
    },
    drawTag(b, x, y) {
      outlinedText(b.name, x, y, 12, b.color);
      if (b.bubbleT > 0) {
        ctx.font = '700 13px system-ui, sans-serif'; const w = ctx.measureText(b.bubble).width + 16;
        ctx.fillStyle = 'rgba(255,255,255,0.94)'; roundRect(ctx, x - w / 2, y - 34, w, 22, 10); ctx.fill();
        smallText(b.bubble, x, y - 23, 13, '#2a1a0a');
      }
    },
    drawTable(y, small) {
      if (!bots.length) return;
      const rows = this.table(), w = Math.min(small ? 340 : 460, VW - 24), rh = small ? 17 : 22, x = VW / 2 - w / 2, half = Math.ceil(rows.length / 2);
      ctx.fillStyle = 'rgba(32,20,10,0.8)'; roundRect(ctx, x, y, w, half * rh + (small ? 24 : 34), 10); ctx.fill();
      rows.forEach((r, i) => {
        const cx = x + (i < half ? 12 : w / 2 + 8), cy = y + 14 + (i % half) * rh, fs = small ? 11 : 14;
        smallText((i + 1) + '. ' + r.name, cx, cy, fs, r.color, 'left');
        smallText(String(r.pts), cx + w / 2 - 22, cy, fs, '#fff', 'right');
      });
      smallText('Player points. Everyone except you is an AI player.', VW / 2, y + half * rh + (small ? 13 : 20), small ? 10 : 12, 'rgba(255,255,255,0.6)');
    },
  };
})();
window.__aip = AIP;
