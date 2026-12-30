// Bull Racer: on-screen touch controls.
// Floating joystick (left), action + sprint buttons (right), tap menus.
// It only feeds the same TOUCH / pressed objects the keyboard code already reads.
(function () {
  'use strict';
  const ui = document.getElementById('touch-ui');
  const zone = document.getElementById('tc-stickzone');
  const base = document.getElementById('tc-base');
  const knob = document.getElementById('tc-knob');
  const act = document.getElementById('tc-act');
  const run = document.getElementById('tc-run');
  const R = 52;                       // joystick travel in px
  let stickId = null, ox = 0, oy = 0;

  function setTouchMode(on) {
    TOUCH.on = on;
    document.body.classList.toggle('touch', on);
    if (!on) { TOUCH.x = TOUCH.y = 0; TOUCH.act = TOUCH.sprint = false; }
  }
  setTouchMode(TOUCH.on);
  // Controllers: hide the thumb controls while one is in use, bring them back if it drops out on a phone.
  const pause = () => { if (S.mode === 'play' && !S.paused) openPause(); };
  Pad.init({
    onmode(on) { if (on) { setTouchMode(false); Sound.unlock(); } },
    onlost() { pause(); if (!Pad.list.length && matchMedia('(pointer: coarse)').matches) setTouchMode(true); },
    onpanel(open) { if (open) pause(); },
    rows: [['Move', 'Left stick or d-pad', 'WASD (player 2: arrows)'], ['Bull: charge. Villager: throw corn', '{0} or {2}', 'F or E (player 2: Enter)'], ['Sprint, or trot as a bull', '{7} or {5}', 'Left Shift (player 2: right Shift)'], ['Villager: dive', '{1}, or flick the stick twice', 'Double-tap a direction'],
      ['Switch role on the title', '{3}', 'F (player 2: Enter)'], ['Start a match', '{ok} or {9}', 'Space'], ['Pause', '{9}', 'Esc or P'], ['This list', '{8}', 'F2']],
  });
  // A real finger turns the controls on, a real key press turns them off (hybrid laptops/tablets).
  window.addEventListener('pointerdown', e => { if (e.pointerType === 'touch' && !TOUCH.on) setTouchMode(true); }, true);
  window.addEventListener('keydown', e => { if (e.isTrusted && TOUCH.on && /^(Key[WASDFEGP]|Arrow|Space|Enter|Shift)/.test(e.code)) setTouchMode(false); }, true);

  // ---- default stick position (a faint hint of where to put the thumb)
  function homeStick() {
    base.style.left = base.style.top = ''; base.style.bottom = '';   // back to the CSS default spot
    knob.style.left = knob.style.top = '60px';
    base.classList.remove('active');
  }
  homeStick();
  window.addEventListener('resize', () => { if (stickId === null) homeStick(); });
  window.addEventListener('orientationchange', () => setTimeout(() => { if (stickId === null) homeStick(); }, 250));

  function moveStick(e) {
    let dx = e.clientX - ox, dy = e.clientY - oy;
    const d = Math.hypot(dx, dy);
    if (d > R) { dx = dx / d * R; dy = dy / d * R; }
    knob.style.left = (60 + dx) + 'px'; knob.style.top = (60 + dy) + 'px';
    const m = Math.min(1, d / R);
    if (m < 0.18) { TOUCH.x = TOUCH.y = 0; }            // dead zone
    else { const k = (m - 0.18) / 0.82; TOUCH.x = (dx / (d || 1)) * k; TOUCH.y = (dy / (d || 1)) * k; }
  }
  zone.addEventListener('pointerdown', e => {
    if (stickId !== null) return;
    stickId = e.pointerId; zone.setPointerCapture(e.pointerId);
    ox = e.clientX; oy = e.clientY;
    base.style.left = ox + 'px'; base.style.top = oy + 'px'; base.style.bottom = 'auto'; base.classList.add('active');
    moveStick(e); Sound.unlock(); e.preventDefault();
  });
  zone.addEventListener('pointermove', e => { if (e.pointerId === stickId) { moveStick(e); e.preventDefault(); } });
  const endStick = e => { if (e.pointerId !== stickId) return; stickId = null; TOUCH.x = TOUCH.y = 0; homeStick(); };
  zone.addEventListener('pointerup', endStick); zone.addEventListener('pointercancel', endStick); zone.addEventListener('lostpointercapture', endStick);

  // ---- hold buttons
  function holdButton(el, onDown, onUp) {
    let id = null;
    el.addEventListener('pointerdown', e => { if (id !== null) return; id = e.pointerId; el.setPointerCapture(id); el.classList.add('held'); onDown(); Sound.unlock(); e.preventDefault(); });
    const up = e => { if (e.pointerId !== id) return; id = null; el.classList.remove('held'); onUp(); };
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); el.addEventListener('lostpointercapture', up);
  }
  holdButton(act, () => { TOUCH.act = true; TOUCH.actEdge = true; }, () => { TOUCH.act = false; });
  holdButton(run, () => { TOUCH.sprint = true; }, () => { TOUCH.sprint = false; });
  const clothBtn = document.getElementById('tc-cloth');
  if (clothBtn) holdButton(clothBtn, () => { TOUCH.clothEdge = true; }, () => {});

  // ---- tap buttons (feed the same one-frame `pressed` flags as the keyboard)
  function tap(id, fn) {
    const el = document.getElementById(id);
    el.addEventListener('click', e => { Sound.unlock(); fn(); e.preventDefault(); });
  }
  tap('tc-role', () => { pressed['KeyF'] = true; });
  tap('tc-start', () => { pressed['Space'] = true; });
  tap('tc-again', () => { pressed['Space'] = true; });
  tap('tc-menu', () => { pressed['Escape'] = true; });
  tap('tc-pause', () => { pressed['KeyP'] = true; });
  tap('tc-resume', () => { pressed['KeyP'] = true; });
  tap('tc-quit', () => { S.paused = false; S.mode = 'title'; });

  // ---- keep the overlay in step with the game
  function sync() {
    // the pause menu is drawn on the canvas and is tappable, so hide the old overlay buttons
    const mode = S.mode === 'play' && S.paused ? 'none' : (S.mode === 'over' && S.overT <= OVER_WAIT ? 'none' : S.mode);
    if (ui.dataset.mode !== mode) ui.dataset.mode = mode;
    const pl = S.players[0];
    if (S.mode === 'play' && pl) {
      const bull = pl.role === 'bull';
      const aT = bull ? 'CHARGE' : 'THROW', rT = bull ? 'TROT' : 'SPRINT';
      if (act.textContent !== aT) act.textContent = aT;
      if (run.textContent !== rT) run.textContent = rT;
      act.classList.toggle('cool', bull && pl.ent.chargeCd > 0);
      const cb = document.getElementById('tc-cloth');
      if (cb) { cb.classList.toggle('hide', bull); if (!bull) { const ct = 'CLOTH ' + pl.ent.cloths; if (cb.textContent !== ct) cb.textContent = ct; } }
    }
    requestAnimationFrame(sync);
  }
  requestAnimationFrame(sync);

  // ---- never let the page scroll, zoom or bounce under the controls
  const stop = e => e.preventDefault();
  document.addEventListener('touchmove', stop, { passive: false });
  document.addEventListener('gesturestart', stop); document.addEventListener('gesturechange', stop);
  document.addEventListener('contextmenu', stop);

  // ---- pause if the player switches apps / tabs; drop held inputs
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { if (S.mode === 'play') S.paused = true; TOUCH.x = TOUCH.y = 0; TOUCH.act = TOUCH.sprint = false; }
  });
})();
