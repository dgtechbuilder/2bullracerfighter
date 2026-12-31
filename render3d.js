// Bull Racer: isometric 3D renderer (three.js).
// The game simulation stays 2D (x, y on the ground). This file draws it in 3D:
// game (x, y) -> three.js (x, 0, y), with an orthographic camera looking down the
// (1, 1, 1) diagonal for a classic isometric view. Characters are chunky, rounded,
// big-eyed villagers and Ankole-horned bulls built from simple shapes.
'use strict';
(function () {
  if (!window.THREE) return; // game.js falls back to the flat 2D view
  const THREE = window.THREE;
  const V3 = THREE.Vector3, M4 = THREE.Matrix4;

  const glc = document.getElementById('gl');
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ canvas: glc, antialias: true, powerPreference: 'high-performance' }); }
  catch (e) { return; }
  renderer.setClearColor(0x6f8a3c);
  renderer.autoClear = false;

  const scene = new THREE.Scene();
  scene.fog = null;
  const camera = new THREE.OrthographicCamera(-100, 100, 100, -100, -4000, 8000);
  const ISO = new V3(1, 1.05, 1).normalize();
  const CAM_DIST = 2400;

  // ---- lights: warm late-afternoon sun with a soft sky fill
  scene.add(new THREE.HemisphereLight(0xfff1d6, 0x6b5a3a, 0.72));
  const sun = new THREE.DirectionalLight(0xfff0d8, 0.62);
  sun.position.set(0.6, 1, 0.9);
  scene.add(sun);

  // ---------------------------------------------------------------- materials
  const matCache = {};
  const mat = (hex, opts) => {
    const k = hex + (opts ? JSON.stringify(opts) : '');
    if (!matCache[k]) matCache[k] = new THREE.MeshStandardMaterial(Object.assign({ color: hex, roughness: 0.78, metalness: 0 }, opts || {}));
    return matCache[k];
  };

  // ---------------------------------------------------------------- static geometry merge
  // Everything that never moves is baked into one vertex-coloured mesh: one draw call.
  let parts = [], vcount = 0;
  const _m = new M4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new V3(), _s = new V3(), _c = new THREE.Color();
  function place(geo, x, y, z, color, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    _e.set(rx, ry, rz); _q.setFromEuler(_e); _p.set(x, y, z); _s.set(sx, sy, sz);
    g.applyMatrix4(_m.compose(_p, _q, _s));
    _c.set(color);
    const n = g.attributes.position.count, col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { col[i * 3] = _c.r; col[i * 3 + 1] = _c.g; col[i * 3 + 2] = _c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    parts.push(g); vcount += n;
  }
  function mergeParts() {
    let n = 0; for (const g of parts) n += g.attributes.position.count;
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3);
    let o = 0;
    for (const g of parts) {
      pos.set(g.attributes.position.array, o * 3); nor.set(g.attributes.normal.array, o * 3); col.set(g.attributes.color.array, o * 3);
      o += g.attributes.position.count; g.dispose();
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    out.setAttribute('color', new THREE.BufferAttribute(col, 3));
    parts = []; vcount = 0;
    return out;
  }
  const G = {
    box: new THREE.BoxGeometry(1, 1, 1),
    cyl: new THREE.CylinderGeometry(1, 1, 1, 14),
    cyl6: new THREE.CylinderGeometry(1, 1, 1, 6),
    cone: new THREE.ConeGeometry(1, 1, 16),
    sphere: new THREE.SphereGeometry(1, 18, 14),
    sphereLo: new THREE.SphereGeometry(1, 10, 8),
  };
  function prism(len, width, peak) { // gable roof, ridge along x, base at y=0
    const sh = new THREE.Shape();
    sh.moveTo(-width / 2, 0); sh.lineTo(width / 2, 0); sh.lineTo(0, peak); sh.closePath();
    const g = new THREE.ExtrudeGeometry(sh, { depth: len, bevelEnabled: false });
    g.translate(0, 0, -len / 2); g.rotateY(Math.PI / 2);
    return g;
  }
  const WALLS = ['#efe3c4', '#e0a06e', '#a9cfd0', '#e9c46a', '#cfdca9', '#eab0b0', '#f4f1e8', '#d7b98e'];
  const boxAt = (x, y, z, w, h, d, color, ry = 0) => place(G.box, x, y + h / 2, z, color, 0, ry, 0, w, h, d);

  // ---------------------------------------------------------------- world build
  let worldGroup = null, staticGeo = null, origPos = null, origCol = null, lastT = 0;
  const collapsing = [];
  // a smashed building or tree: its part of the static mesh slumps and topples over in the push direction
  function smash(o, ang, tree) {
    if (o._v1 > o._v0) collapsing.push({ o, ang, t: 0, tree: !!tree, seed: Math.random() * 10 });
    if (tree) { const c = canopies.find(c => c.t === tree); if (c) c.fall = { t: 0, ang, x: c.m.position.x, z: c.m.position.z, ry: c.m.rotation.y }; }
  }
  function syncCollapse(dt) {
    if (!collapsing.length || !staticGeo) return;
    const pos = staticGeo.attributes.position.array, col = staticGeo.attributes.color.array;
    for (const c of collapsing) {
      c.t += dt;
      const k = Math.min(1, c.t / (c.tree ? 0.7 : 0.45)), e = k * k, ca = Math.cos(c.ang), sa = Math.sin(c.ang);
      const squash = c.tree ? 0.88 : 0.9, lean = c.tree ? 0.95 : 0.25, shake = k < 1 ? Math.sin(c.t * 60 + c.seed) * 2 * (1 - k) : 0;
      for (let i = c.o._v0 * 3; i < c.o._v1 * 3; i += 3) {
        const y0 = origPos[i + 1];
        const h = Math.sin(i * 12.9898 + c.seed) * 43758.5453, jit = (h - Math.floor(h) - 0.5) * (y0 > 1 ? 1 : 0) * (c.tree ? 0 : 1); // crumple: rubble is uneven
        pos[i] = origPos[i] + y0 * e * lean * ca + shake + jit * 8 * e; pos[i + 1] = Math.max(0.3, y0 * (1 - e * squash) + jit * 9 * e); pos[i + 2] = origPos[i + 2] + y0 * e * lean * sa - jit * 6 * e;
        for (let j = 0; j < 3; j++) col[i + j] = origCol[i + j] + (0.42 - origCol[i + j]) * e * 0.35;
      }
    }
    for (let i = collapsing.length - 1; i >= 0; i--) if (collapsing[i].t > 1) collapsing.splice(i, 1);
    staticGeo.attributes.position.needsUpdate = true; staticGeo.attributes.color.needsUpdate = true;
  }
  const canopies = [];
  let crops = null;

  function build(groundCanvas) {
    if (worldGroup) { scene.remove(worldGroup); worldGroup.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material && o.material.map) o.material.map.dispose(); }); }
    worldGroup = new THREE.Group(); scene.add(worldGroup);
    canopies.length = 0;

    // ground: the painted 2D map as a texture, on a big plane with savanna beyond the edges
    const tex = new THREE.CanvasTexture(groundCanvas);
    tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(WW, WH), new THREE.MeshBasicMaterial({ map: tex }));
    ground.rotation.x = -Math.PI / 2; ground.position.set(WW / 2, 0, WH / 2);
    worldGroup.add(ground);
    const outer = new THREE.Mesh(new THREE.PlaneGeometry(WW * 4, WH * 4), new THREE.MeshBasicMaterial({ color: 0x7d9443 }));
    outer.rotation.x = -Math.PI / 2; outer.position.set(WW / 2, -1, WH / 2);
    worldGroup.add(outer);

    parts = []; vcount = 0; collapsing.length = 0;
    for (const o of obstacles) { o._v0 = vcount; buildObstacle(o); o._v1 = vcount; }
    // trees: trunk into the static mesh, canopy as its own mesh so it can fade when a player is behind it
    for (const t of trees) {
      const lean = (Math.random() - 0.5) * 0.25;
      t.o._v0 = vcount; place(G.cyl6, t.x, 26, t.y, '#6b4a2b', lean, 0, lean, 4.5, 52, 4.5); t.o._v1 = vcount;
      const m = new THREE.Mesh(G.sphere, new THREE.MeshStandardMaterial({ color: t.shade > 0.5 ? 0x4e7d2c : 0x5d8f33, roughness: 0.9, transparent: true, opacity: 1 }));
      m.scale.set(t.r, t.r * 0.3, t.r * 0.82); m.position.set(t.x, 58, t.y); m.rotation.y = Math.random() * 3;
      const top = new THREE.Mesh(G.sphere, m.material);
      top.scale.set(0.55, 0.9, 0.55); top.position.set(-0.25, 0.55, 0.1); m.add(top);
      worldGroup.add(m); canopies.push({ t, m });
    }
    // corn sacks
    for (const s of sacks) {
      const g = new THREE.Group();
      const bag = new THREE.Mesh(G.sphere, mat('#b8935f')); bag.scale.set(10, 12, 9); bag.position.y = 11; g.add(bag);
      const corn = new THREE.Mesh(G.sphere, mat('#f2c94c')); corn.scale.set(7, 3.5, 6); corn.position.y = 22; g.add(corn);
      const ring = new THREE.Mesh(new THREE.RingGeometry(16, 21, 28), new THREE.MeshBasicMaterial({ color: 0xffe14d, transparent: true, opacity: 0.5 }));
      ring.rotation.x = -Math.PI / 2; ring.position.y = 0.8; g.add(ring);
      g.position.set(s.x, 0, s.y); s.g3 = { g, corn, ring }; worldGroup.add(g);
    }
    // crops: instanced maize / sorghum stalks, one draw call
    let n = 0; const spots = [];
    for (const z of slowZones) for (let x = z.x + 12; x < z.x + z.w - 6; x += 20) for (let y = z.y + 12; y < z.y + z.h - 6; y += 20) { spots.push([x + rand(-3, 3), y + rand(-3, 3), z.crop]); n++; }
    crops = new THREE.InstancedMesh(G.cone, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }), n);
    spots.forEach(([x, y, crop], i) => {
      const h = crop === 'maize' ? rand(24, 32) : rand(16, 22);
      _e.set(rand(-0.1, 0.1), rand(0, 6), rand(-0.1, 0.1)); _q.setFromEuler(_e); _p.set(x, h / 2, y); _s.set(rand(4, 6), h, rand(4, 6));
      crops.setMatrixAt(i, _m.compose(_p, _q, _s));
      crops.setColorAt(i, _c.set(crop === 'maize' ? pick(['#5a9a34', '#4c8a2b', '#67a83c']) : pick(['#8a6a2c', '#9a4f2a', '#7f7a2e'])));
    });
    worldGroup.add(crops);

    staticGeo = mergeParts();
    origPos = staticGeo.attributes.position.array.slice(); origCol = staticGeo.attributes.color.array.slice();
    staticGeo.attributes.position.setUsage(THREE.DynamicDrawUsage); staticGeo.attributes.color.setUsage(THREE.DynamicDrawUsage);
    const staticMesh = new THREE.Mesh(staticGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }));
    worldGroup.add(staticMesh);

    buildCharacters();
  }

  function buildObstacle(o) {
    if (o.kind === 'house' || o.kind === 'farmhouse') {
      const h = o.kind === 'farmhouse' ? 40 : rand(34, 50), wall = pick(WALLS);
      const cx = o.x + o.w / 2, cz = o.y + o.h / 2;
      boxAt(cx, 0, cz, o.w, h, o.h, wall);
      boxAt(cx, 0, cz, o.w + 1, 5, o.h + 1, '#8a6a48'); // plinth
      if (o.ridge || o.kind === 'farmhouse') {
        const along = o.w >= o.h;
        place(prism(along ? o.w + 10 : o.h + 10, (along ? o.h : o.w) + 10, Math.min(o.w, o.h) * 0.32), cx, h, cz, o.roof, 0, along ? 0 : Math.PI / 2, 0);
      } else {
        boxAt(cx, h, cz, o.w + 10, 5, o.h + 10, o.roof);
        boxAt(cx, h + 5, cz, o.w - 10, 3, o.h - 10, shadeHex(o.roof, -18));
      }
      // door + windows on the two faces the camera sees
      boxAt(cx + rand(-o.w / 4, o.w / 4), 0, o.y + o.h + 0.6, 13, 22, 2, pick(['#2f5d8a', '#7a3b22', '#2e6b4f', '#4a2f20']));
      for (const wx of [-0.32, 0.32]) boxAt(cx + o.w * wx, 16, o.y + o.h + 0.6, 11, 9, 2, '#2b3440');
      boxAt(o.x + o.w + 0.6, 16, cz, 2, 9, 11, '#2b3440');
    } else if (o.kind === 'stall') {
      const cx = o.x + o.w / 2, cz = o.y + o.h / 2;
      for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) place(G.cyl6, cx + dx * (o.w / 2 - 2), 14, cz + dz * (o.h / 2 - 2), '#7a5530', 0, 0, 0, 1.6, 28, 1.6);
      boxAt(cx, 28, cz, o.w + 8, 3, o.h + 8, o.roof);
      boxAt(cx, 0, cz, o.w - 6, 13, o.h - 10, '#9a6a3c');
      for (let i = 0; i < 4; i++) place(G.sphereLo, cx - o.w / 3 + i * o.w / 5, 15, cz + rand(-4, 4), pick(['#e8452c', '#f2b33d', '#6fbf3f', '#f07c1c', '#c23b6a']), 0, 0, 0, 4, 4, 4);
    } else if (o.kind === 'hut') {
      const r = o.r;
      place(G.cyl, o.x, 11, o.y, '#b37c4e', 0, 0, 0, r, 22, r);
      place(G.cone, o.x, 22 + r * 0.45 + 4, o.y, '#c9a35c', 0, rand(0, 3), 0, r * 1.3, r * 0.9 + 8, r * 1.3);
      boxAt(o.x + r * 0.45, 0, o.y + r * 0.89, 10, 16, 3, '#3a2616', -0.47);
    } else if (o.kind === 'fence' || o.kind === 'rail') {
      const rail = o.kind === 'rail';
      const horiz = o.w > o.h, len = horiz ? o.w : o.h;
      const postC = rail ? '#b8382c' : '#6e4a2a', railC = rail ? '#f2ecdc' : '#8c6239';
      for (let t = 0; t <= len; t += 26) boxAt(horiz ? o.x + Math.min(t, len) : o.x + o.w / 2, 0, horiz ? o.y + o.h / 2 : o.y + Math.min(t, len), 4, rail ? 17 : 14, 4, postC);
      for (const hy of rail ? [6, 13] : [5, 11]) boxAt(o.x + o.w / 2, hy, o.y + o.h / 2, horiz ? len : 2.5, 2.5, horiz ? 2.5 : len, railC);
    } else if (o.kind === 'post') {
      place(G.cyl6, o.x, 17, o.y, '#ffffff', 0, 0, 0, 2.2, 34, 2.2);
      if (o.y < FIELD.y + FIELD.h / 2) place(G.cyl6, o.x, 34, o.y + 55, '#ffffff', Math.PI / 2, 0, 0, 2, 110, 2);
    }
    // trees are added separately (trunk + fading canopy)
  }
  function shadeHex(hex, amt) { _c.set(hex); return '#' + _c.offsetHSL(0, 0, amt / 255).getHexString(); }

  // ---------------------------------------------------------------- characters
  // Villagers use instanced meshes: one draw call per body part for the whole crowd.
  const PART = {}; let peopleCap = 0;
  const legGeo = new THREE.CapsuleGeometry(3.4, 5, 4, 8); legGeo.translate(0, -5.9, 0);
  const armGeo = new THREE.CapsuleGeometry(2.7, 7, 4, 8); armGeo.translate(0, -6.2, 0);
  const shadowGeo = new THREE.CircleGeometry(1, 20); shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.22, depthWrite: false });
  const PANTS = ['#2d3a5a', '#3b3b3b', '#5a4a32', '#2f4f3f', '#6b5b4a', '#1f2a44'];
  const HAIR = '#1c120b';

  function instanced(geo, material, count) { const m = new THREE.InstancedMesh(geo, material, count); m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.frustumCulled = false; worldGroup.add(m); return m; }
  const whiteMat = () => new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7 });

  let bull3 = [], rings = [], dustMesh, kernels, shadows, sparks, clothPool = [];
  function buildCharacters() {
    const n = S.people.length; peopleCap = n;
    PART.legs = instanced(legGeo, whiteMat(), n * 2);
    PART.body = instanced(G.sphere, whiteMat(), n);
    PART.head = instanced(G.sphere, whiteMat(), n);
    PART.top = instanced(G.sphere, whiteMat(), n);
    PART.arms = instanced(armGeo, whiteMat(), n * 2);
    PART.eyes = instanced(G.sphereLo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35 }), n * 2);
    PART.pupils = instanced(G.sphereLo, new THREE.MeshStandardMaterial({ color: 0x1a120c, roughness: 0.3 }), n * 2);
    S.people.forEach((p, i) => {
      const pants = p.human ? '#2a2a2a' : pick(PANTS);
      PART.body.setColorAt(i, _c.set(p.shirt));
      PART.head.setColorAt(i, _c.set(p.skin));
      PART.top.setColorAt(i, _c.set(p.hat || HAIR));
      for (let k = 0; k < 2; k++) { PART.legs.setColorAt(i * 2 + k, _c.set(pants)); PART.arms.setColorAt(i * 2 + k, _c.set(p.skin)); }
      p.chunk = rand(0.92, 1.12);
    });
    for (const k in PART) if (PART[k].instanceColor) PART[k].instanceColor.needsUpdate = true;
    shadows = instanced(shadowGeo, shadowMat, n + S.bulls.length + 8);
    shadows.renderOrder = 1;

    bull3 = S.bulls.map(buildBull);
    rings = S.players.map(pl => {
      const r = pl.role === 'bull' ? [40, 46] : [17, 21];
      const m = new THREE.Mesh(new THREE.RingGeometry(r[0], r[1], 36), new THREE.MeshBasicMaterial({ color: pl.color, transparent: true, opacity: 0.9, depthWrite: false }));
      m.rotation.x = -Math.PI / 2; m.renderOrder = 2; worldGroup.add(m); return m;
    });
    dustMesh = instanced(G.sphereLo, new THREE.MeshStandardMaterial({ color: 0xd8bf94, transparent: true, opacity: 0.45, roughness: 1, depthWrite: false }), 400);
    kernels = instanced(G.sphereLo, new THREE.MeshStandardMaterial({ color: 0xf2c94c, roughness: 0.5 }), 600);
    const clothGeo = new THREE.PlaneGeometry(24, 20, 4, 3);
    clothPool = Array.from({ length: 24 }, () => { const m = new THREE.Mesh(clothGeo, new THREE.MeshStandardMaterial({ color: 0xd62828, side: THREE.DoubleSide, roughness: 0.9, transparent: true })); m.visible = false; worldGroup.add(m); return m; });
    sparks = instanced(G.sphereLo, new THREE.MeshBasicMaterial({ color: 0xffffff }), 300);
  }

  function buildBull(b) {
    const [hide, patch] = b.hide;
    const g = new THREE.Group(), body = new THREE.Group(); g.add(body);
    const hideM = mat(hide), patchM = mat(patch), dark = mat(shadeHex(hide, -40));
    const add = (parent, geo, m, x, y, z, sx, sy, sz, rx = 0, ry = 0, rz = 0) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.scale.set(sx, sy, sz); o.rotation.set(rx, ry, rz); parent.add(o); return o; };
    const torso = add(body, G.sphere, hideM, -2, 27, 0, 31, 18.5, 17.5);
    add(body, G.sphere, patchM, -12, 33, 9, 11, 9, 9.5);
    add(body, G.sphere, patchM, 6, 38, -6, 9, 7, 8);
    add(body, G.sphere, dark, 15, 38, 0, 11, 10, 10); // hump
    // legs (pivot at the hip)
    const legGeoB = new THREE.CapsuleGeometry(4.2, 9, 4, 8); legGeoB.translate(0, -8.7, 0);
    const legs = [[18, 9], [18, -9], [-20, 9], [-20, -9]].map(([x, z]) => add(body, legGeoB, dark, x, 17, z, 1, 1, 1));
    const tailGeo = new THREE.CapsuleGeometry(1.4, 16, 3, 6); tailGeo.translate(0, -9, 0);
    const tail = add(body, tailGeo, hideM, -32, 33, 0, 1, 1, 1, 0, 0, -0.5);
    // head group pivots at the neck so it can drop for a charge
    const head = new THREE.Group(); head.position.set(24, 30, 0); body.add(head);
    add(head, G.sphere, hideM, 9, 2, 0, 12.5, 11.5, 10.5);
    add(head, G.sphere, mat('#d6a08e'), 18, -3, 0, 7.5, 6.5, 8.5); // muzzle
    for (const s of [1, -1]) {
      add(head, G.sphere, dark, 5, 7, s * 11, 5.5, 2.2, 3.4, s * 0.5, 0, 0.3); // ears
    }
    const eyes = [], pupils = [];
    for (const s of [1, -1]) {
      eyes.push(add(head, G.sphereLo, mat('#ffffff', { roughness: 0.3 }), 14, 7, s * 6.2, 4.6, 4.6, 4.6));
      pupils.push(add(head, G.sphereLo, mat('#1a120c', { roughness: 0.3 }), 17.6, 7.6, s * 6.6, 2.5, 2.8, 2.5));
      // big Ankole lyre horns
      const curve = new THREE.CatmullRomCurve3([new V3(6, 10, s * 6), new V3(6, 16, s * 18), new V3(2, 30, s * 28), new V3(8, 44, s * 30)]);
      add(head, new THREE.TubeGeometry(curve, 18, 2.9, 7, false), mat('#efe2c4'), 0, 0, 0, 1, 1, 1);
      add(head, G.sphereLo, mat('#3a2a1a'), 8, 44, s * 30, 2.6, 2.6, 2.6);
    }
    worldGroup.add(g);
    // red cloth over the head (shown while blinded): a dome over the eyes and two hanging flaps
    const cloth = new THREE.Group(); head.add(cloth);
    const clothM = mat('#d62828', { side: THREE.DoubleSide, roughness: 0.9 }), clothDark = mat('#9b1020', { side: THREE.DoubleSide, roughness: 0.9 });
    add(cloth, G.sphere, clothM, 12, 6, 0, 13.5, 11, 12.5);
    for (const sd of [1, -1]) add(cloth, G.box, clothDark, 10, -4, sd * 11.5, 16, 16, 1.2, sd * 0.15, 0, 0);
    add(cloth, G.box, clothM, 23, -2, 0, 1.2, 14, 18);
    cloth.visible = false;
    return { b, g, body, torso, legs, tail, head, eyes, pupils, hideM, cloth, baseColor: new THREE.Color(hide) };
  }

  // ---------------------------------------------------------------- per-frame sync
  const mRoot = new M4(), mPart = new M4(), mOut = new M4();
  function compose(out, x, y, z, rx, ry, rz, sx, sy, sz) { _e.set(rx, ry, rz); _q.setFromEuler(_e); _p.set(x, y, z); _s.set(sx, sy, sz); return out.compose(_p, _q, _s); }
  function setPart(mesh, i, x, y, z, rx, ry, rz, sx, sy, sz) { compose(mPart, x, y, z, rx, ry, rz, sx, sy, sz); mOut.multiplyMatrices(mRoot, mPart); mesh.setMatrixAt(i, mOut); }
  const HIDE = new M4().makeScale(0, 0, 0);
  const _zAxis = new V3(0, 0, 1), _dir = new V3();
  const _tUp = new M4().makeTranslation(0, -18, 0);

  function syncPeople(t) {
    const ps = S.people;
    let si = 0;
    for (let i = 0; i < peopleCap; i++) {
      const p = ps[i];
      if (!p) { for (const k in PART) { PART[k].setMatrixAt(i, HIDE); } continue; }
      const sp = Math.hypot(p.vx, p.vy), moving = sp > 15 && p.downed <= 0;
      const swing = moving ? Math.sin(p.anim * 2.4) * Math.min(1, sp / 120) * 0.9 : 0;
      const cheering = !moving && p.downed <= 0 && S.phase === 'fight' && p.home.type === 'watch' && !p.human && !p.bot;
      const hop = cheering ? Math.max(0, Math.sin(p.cheer)) * 4 : moving ? Math.abs(Math.sin(p.anim * 2.4)) * 2 : 0;
      const k = 1.12 * p.chunk;
      if (p.downed > 0) {
        const air = p.z || 0, spin = air > 0 ? S.t * (p.spin || 10) : 0;
        compose(mRoot, p.x, 9 * k + air, p.y, spin, -p.angle, Math.PI / 2, k, k, k);
      } else if (p.dodge > 0) { // dive roll: hop up and somersault about the body's middle
        const prog = 1 - p.dodge / T.dodgeTime;
        compose(mRoot, p.x, 18 * k + Math.sin(prog * Math.PI) * 16, p.y, 0, -p.angle, -prog * TAU, k, k, k);
        mRoot.multiply(_tUp);
      } else compose(mRoot, p.x, hop, p.y, 0, -p.angle, 0, k, k, k);
      setPart(PART.legs, i * 2, 0, 11, 4.6, 0, 0, swing, 1, 1, 1);
      setPart(PART.legs, i * 2 + 1, 0, 11, -4.6, 0, 0, -swing, 1, 1, 1);
      setPart(PART.body, i, 0, 18, 0, 0, 0, 0, 11, 12.5, 12);
      setPart(PART.head, i, 0.5, 31, 0, 0, 0, 0, 10, 9.6, 10);
      setPart(PART.top, i, -1, 36.5, 0, 0, 0, p.hat ? 0 : 0.25, p.hat ? 12 : 10, p.hat ? 3.6 : 5.2, p.hat ? 12 : 10.2);
      const armUp = cheering && Math.sin(p.cheer) > 0;
      for (const [j, s] of [[0, 1], [1, -1]]) {
        if (armUp) setPart(PART.arms, i * 2 + j, 1, 25, s * 11, s * (Math.PI - 0.5), 0, 0, 1, 1, 1);
        else if (p.downed > 0) setPart(PART.arms, i * 2 + j, 1, 25, s * 11, s * 1.3, 0, 0, 1, 1, 1);
        else setPart(PART.arms, i * 2 + j, 1, 25, s * 11.5, s * 0.22, 0, (j ? swing : -swing) * 1.1, 1, 1, 1);
        setPart(PART.eyes, i * 2 + j, 7.4, 32, s * 4.1, 0, 0, 0, 4, p.downed > 0 ? 0.8 : 4.4, 4);
        setPart(PART.pupils, i * 2 + j, 10.8, 32.4, s * 4.3, 0, 0, 0, 1.6, p.downed > 0 ? 0.3 : 2.4, 2);
      }
      // blob shadow
      const sh = (p.downed > 0 ? 15 : 11) / (1 + (p.z || 0) / 60);
      compose(mOut, p.x + 2, 0.7, p.y + 2, 0, 0, 0, sh, 1, sh);
      shadows.setMatrixAt(si++, mOut);
    }
    for (const k in PART) PART[k].instanceMatrix.needsUpdate = true;
    return si;
  }

  function syncBulls(t, si) {
    for (const B of bull3) {
      const b = B.b, sleeping = b.sleep > 0;
      B.g.position.set(b.x, 0, b.y); B.g.rotation.y = -b.angle; B.g.scale.setScalar(1.2);
      const sp = Math.hypot(b.vx, b.vy);
      const gait = Math.sin(b.anim * 3);
      B.legs.forEach((l, i) => { l.visible = !sleeping; l.rotation.z = gait * (i === 0 || i === 3 ? 1 : -1) * Math.min(1, sp / 150) * 0.7; });
      B.body.position.y = sleeping ? -12 : Math.abs(gait) * Math.min(1, sp / 200) * 3;
      B.body.rotation.z = sleeping ? 0 : b.wind > 0 ? 0.1 : b.charge > 0 ? -0.08 : 0;
      const toss = b.toss > 0 ? Math.sin((1 - b.toss / 0.4) * Math.PI) * 0.75 : 0;
      B.head.rotation.z = b.lunge > 0 ? -0.55 : toss > 0 ? toss : b.wind > 0 ? -0.6 : b.charge > 0 ? -0.45 : sleeping ? -0.25 : Math.sin(t * 1.3 + b.i) * 0.06;
      B.body.rotation.z = b.lunge > 0 ? -0.12 : B.body.rotation.z;
      B.tail.rotation.x = Math.sin(t * 4 + b.i) * 0.5;
      for (const e of B.eyes) e.scale.y = sleeping ? 0.7 : 4.6;
      for (const p of B.pupils) p.visible = !sleeping;
      B.cloth.visible = b.blind > 0;
      if (b.blind > 0) B.cloth.rotation.x = Math.sin(t * 9 + b.i) * 0.12;
      B.hideM.emissive.setRGB(b.charge > 0 ? 0.35 : b.wind > 0 ? 0.2 + 0.25 * (Math.sin(t * 40) > 0) : 0, 0, 0);
      compose(mOut, b.x + 4, 0.6, b.y + 4, 0, -b.angle, 0, 44, 1, 28);
      shadows.setMatrixAt(si++, mOut);
    }
    return si;
  }

  function syncCloths(t) {
    let n = 0;
    for (const c of S.cloths) { if (n >= clothPool.length) break; const m = clothPool[n++]; m.visible = true; m.material.opacity = 1;
      m.position.set(c.x, 14 + c.h, c.y); m.rotation.set(-Math.PI / 2 + Math.sin(t * 14) * 0.5, c.t * 10, Math.sin(t * 11) * 0.4); }
    for (const it of S.clothItems) { if (n >= clothPool.length) break; const m = clothPool[n++]; m.visible = true; m.material.opacity = Math.min(1, it.life);
      m.position.set(it.x, 1.2, it.y); m.rotation.set(-Math.PI / 2, 0, it.angle); }
    for (; n < clothPool.length; n++) clothPool[n].visible = false;
  }
  function syncFx(t) {
    syncCloths(t);
    let n = 0;
    for (const p of S.parts) {
      if (n >= 400) break;
      const k = p.t / p.max, r = p.r * (0.5 + (1 - k)) * Math.sqrt(k) * 1.2;
      compose(mOut, p.x, 4 + (1 - k) * 10, p.y, 0, 0, 0, r, r * 0.8, r);
      dustMesh.setMatrixAt(n++, mOut);
    }
    dustMesh.count = n; dustMesh.instanceMatrix.needsUpdate = true;
    n = 0;
    const kernel = (x, y, z, r) => { if (n < 600) { compose(mOut, x, y, z, 0, 0, 0, r, r, r); kernels.setMatrixAt(n++, mOut); } };
    for (const p of S.piles) { const f = Math.min(1, p.life / 2); for (let i = 0; i < 7; i++) { const a = i * 2.4, r = (i % 3) * 4; kernel(p.x + Math.cos(a) * r, 2, p.y + Math.sin(a) * r, 3 * f); } }
    for (const c of S.corns) for (let i = 0; i < 4; i++) kernel(c.x + (i % 2) * 4 - 2, 12 + c.h + Math.floor(i / 2) * 4, c.y + (i % 2) * 2, 2.8);
    kernels.count = n; kernels.instanceMatrix.needsUpdate = true;
    n = 0;
    for (const p of S.sparks) {
      if (n >= 300) break;
      const r = 2.2 + 2.5 * Math.min(1, p.t / p.max * 1.5);
      const vlen = Math.hypot(p.vx, p.vy, p.vz) || 1;
      // stretch each spark along its motion for a streaky look
      _p.set(p.x, p.z + 4, p.y); _s.set(r, r, r * (1 + vlen / 120)); _q.setFromUnitVectors(_zAxis, _dir.set(p.vx, p.vz, p.vy).normalize());
      sparks.setMatrixAt(n, mOut.compose(_p, _q, _s)); sparks.setColorAt(n, _c.set(p.c)); n++;
    }
    sparks.count = n; sparks.instanceMatrix.needsUpdate = true; if (sparks.instanceColor) sparks.instanceColor.needsUpdate = true;
    for (const s of sacks) if (s.g3) {
      s.g3.corn.visible = s.t <= 0; s.g3.ring.visible = s.t <= 0;
      const k = 1 + 0.12 * Math.sin(t * 5); s.g3.ring.scale.set(k, k, k);
    }
  }

  function syncCanopies(dt) {
    for (const c of canopies) {
      if (c.fall) { // falling tree: the canopy swings down to the ground, rests, then fades away
        const f = c.fall; f.t += dt;
        const k = Math.min(1, f.t / 0.7), e = k * k, ca = Math.cos(f.ang), sa = Math.sin(f.ang);
        c.m.position.set(f.x + ca * 52 * e, 58 - 46 * e, f.z + sa * 52 * e);
        c.m.rotation.set(sa * 1.3 * e, f.ry, -ca * 1.3 * e);
        const op = f.t < 3 ? 1 : Math.max(0, 1 - (f.t - 3) / 1.5);
        c.m.material.opacity = op; c.m.material.depthWrite = op > 0.95; c.m.visible = op > 0;
        continue;
      }
      let fade = false;
      for (const pl of S.players) {
        const dx = c.t.x - pl.ent.x, dz = c.t.y - pl.ent.y;
        const along = (dx + dz) * Math.SQRT1_2, side = Math.abs(dx - dz) * Math.SQRT1_2;
        if (along > -c.t.r && along < c.t.r + 120 && side < c.t.r + 18) fade = true;
      }
      const target = fade ? 0.3 : 1;
      c.m.material.opacity += (target - c.m.material.opacity) * 0.15;
      c.m.material.depthWrite = c.m.material.opacity > 0.95;
    }
  }

  // ---------------------------------------------------------------- render a frame
  let shown = false;
  function resize() {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, VW * VH > 1.5e6 ? 1.25 : 1.75));
    renderer.setSize(VW, VH, false);
    glc.style.width = VW + 'px'; glc.style.height = VH + 'px';
  }
  let lastW = 0, lastH = 0;
  const pv = new V3();
  function makeProject(vx, vy, vw, vh) {
    return (x, y, h = 0) => { pv.set(x, h, y).project(camera); return [vx + (pv.x + 1) / 2 * vw, vy + (1 - pv.y) / 2 * vh]; };
  }
  function render() {
    if (!worldGroup) return;
    if (!shown) { glc.style.display = 'block'; shown = true; }
    if (VW !== lastW || VH !== lastH) { resize(); lastW = VW; lastH = VH; }
    const t = S.t;
    let si = syncPeople(t); si = syncBulls(t, si);
    shadows.count = si; shadows.instanceMatrix.needsUpdate = true;
    const dt = Math.min(0.1, Math.max(0, t - lastT)); lastT = t;
    syncFx(t); syncCanopies(dt); syncCollapse(dt);
    S.players.forEach((pl, i) => { const r = rings[i]; if (r) { r.position.set(pl.ent.x, 0.9, pl.ent.y); r.visible = !(pl.role === 'runner' && pl.ent.downed > 0); } });

    renderer.setScissorTest(true);
    const n = S.players.length;
    const views = n <= 1 ? [[S.players[0], 0, 0, VW, VH]] : [[S.players[0], 0, 0, Math.floor(VW / 2) - 2, VH], [S.players[1], Math.floor(VW / 2) + 2, 0, VW - Math.floor(VW / 2) - 2, VH]];
    renderer.setScissor(0, 0, VW, VH); renderer.setViewport(0, 0, VW, VH); renderer.clear();
    for (const [pl, vx, vy, vw, vh] of views) {
      const cam = pl ? pl.cam : { x: FIELD.x + FIELD.w / 2, y: FIELD.y + FIELD.h / 2 };
      const zoom = clamp(Math.min(vw / (n > 1 ? 600 : 820), vh / 560), 0.55, 1.9);
      let cx = clamp(cam.x, 150, WW - 150), cz = clamp(cam.y, 150, WH - 150);
      if (S.shake > 0) { cx += rand(-1, 1) * Feel.shake(S.shake) * 14; cz += rand(-1, 1) * Feel.shake(S.shake) * 14; }
      cx += Feel.kx; cz += Feel.ky;
      const hw = vw / zoom / 2, hh = vh / zoom / 2;
      camera.left = -hw; camera.right = hw; camera.top = hh; camera.bottom = -hh;
      camera.position.set(cx + ISO.x * CAM_DIST, 10 + ISO.y * CAM_DIST, cz + ISO.z * CAM_DIST);
      camera.lookAt(cx, 10, cz);
      camera.updateProjectionMatrix(); camera.updateMatrixWorld();
      const glY = VH - vy - vh;
      renderer.setScissor(vx, glY, vw, vh); renderer.setViewport(vx, glY, vw, vh);
      renderer.render(scene, camera);
      drawViewOverlay(pl, vx, vy, vw, vh, makeProject(vx, vy, vw, vh));
    }
    renderer.setScissorTest(false);
    if (n > 1) { ctx.fillStyle = '#1b140d'; ctx.fillRect(Math.floor(VW / 2) - 2, 0, 4, VH); }
  }
  function hide() { if (shown) { glc.style.display = 'none'; shown = false; } }

  // ---------------------------------------------------------------- 2D overlay for one view
  function drawViewOverlay(pl, vx, vy, vw, vh, P) {
    ctx.save();
    ctx.beginPath(); ctx.rect(vx, vy, vw, vh); ctx.clip();
    drawWindups(P);
    // aim helpers
    if (pl && pl.role === 'bull' && pl.ent.chargeCd <= 0 && pl.ent.sleep <= 0) {
      const b = pl.ent, a = P(b.x + Math.cos(b.angle) * 40, b.y + Math.sin(b.angle) * 40, 2), c = P(b.x + Math.cos(b.angle) * 170, b.y + Math.sin(b.angle) * 170, 2);
      ctx.strokeStyle = 'rgba(255,80,50,0.6)'; ctx.lineWidth = 4; ctx.setLineDash([10, 10]);
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(c[0], c[1]); ctx.stroke(); ctx.setLineDash([]);
    }
    if (pl && pl.role === 'runner' && pl.ent.corn > 0 && pl.ent.downed <= 0) {
      const p = pl.ent, tx = p.x + Math.cos(p.angle) * T.cornThrowDist, ty = p.y + Math.sin(p.angle) * T.cornThrowDist;
      ctx.fillStyle = 'rgba(255,225,77,0.45)'; ctx.beginPath();
      for (let i = 0; i <= 16; i++) { const a = i / 16 * TAU, q = P(tx + Math.cos(a) * 12, ty + Math.sin(a) * 12); i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); }
      ctx.fill();
    }
    // bull status
    for (const b of S.bulls) {
      const [x, y] = P(b.x, b.y, 95);
      if (x < vx - 50 || x > vx + vw + 50 || y < vy - 50 || y > vy + vh + 50) continue;
      if (b.sleep > 0) {
        for (let i = 0; i < 3; i++) { const k = (S.t * 0.8 + i / 3) % 1; ctx.globalAlpha = 1 - k; outlinedText('z', x + 14 + k * 20, y - k * 30, 15 + k * 10, '#dfe6ff'); }
        ctx.globalAlpha = 1;
      } else if (b.drowsy > 0) {
        for (let i = 0; i < T.drowsyToSleep; i++) { ctx.fillStyle = i < b.drowsy ? '#f2c94c' : 'rgba(0,0,0,0.4)'; ctx.beginPath(); ctx.arc(x - 12 + i * 12, y, 4.5, 0, TAU); ctx.fill(); }
      }
      if (b.blind > 0) for (let i = 0; i < 2; i++) { const k = (S.t * 0.9 + i / 2) % 1; ctx.globalAlpha = 1 - k; outlinedText('?', x - 10 + i * 20, y - k * 24, 20, '#ffd0d0'); ctx.globalAlpha = 1; }
      if (b.stun > 0 && b.sleep <= 0) for (let i = 0; i < 3; i++) { const a = S.t * 6 + i * TAU / 3; outlinedText('*', x + Math.cos(a) * 18, y + 6 + Math.sin(a) * 5, 16, '#fff6a0'); }
      if (b.human) outlinedText('P' + (b.human.idx + 1), x, y - 16, 15, b.human.color);
      else if (b.bot) AIP.drawTag(b.bot, x, y - 16);
    }
    for (const p of S.people) {
      if (p.downed > 0) {
        const [x, y] = P(p.x, p.y, 26); if (x < vx || x > vx + vw || y < vy || y > vy + vh) continue;
        for (let i = 0; i < 3; i++) { const a = S.t * 5 + i * TAU / 3; outlinedText('*', x + Math.cos(a) * 12, y + Math.sin(a) * 4, 12, '#fff6a0'); }
      }
      if (p.bot) { const [x, y] = P(p.x, p.y, 64); if (x > vx - 40 && x < vx + vw + 40 && y > vy && y < vy + vh + 40) AIP.drawTag(p.bot, x, y); }
      if (p.human) { const [x, y] = P(p.x, p.y, 64); outlinedText('P' + (p.human.idx + 1), x, y, 14, p.human.color); }
      if (p.immune > 0 && Math.floor(S.t * 10) % 2) { const [x, y] = P(p.x, p.y, 18); ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, 16, 0, TAU); ctx.stroke(); }
    }
    drawZone(P);
    drawHitFx(P, false);
    for (const f of S.floaters) { const [x, y] = P(f.x, f.y, 50 + (1.2 - f.t) * 30); ctx.globalAlpha = Math.min(1, f.t * 2); outlinedText(f.txt, x, y, 18, f.color); ctx.globalAlpha = 1; }
    ctx.restore();

    if (!pl) return;
    // offscreen pointer to the other human player
    const other = S.players.find(o => o !== pl);
    if (other) {
      const [ox, oy] = P(other.ent.x, other.ent.y, 20);
      if (ox < vx || ox > vx + vw || oy < vy || oy > vy + vh) {
        const a = Math.atan2(oy - (vy + vh / 2), ox - (vx + vw / 2));
        const px = vx + vw / 2 + Math.cos(a) * (vw / 2 - 30), py = vy + vh / 2 + Math.sin(a) * (vh / 2 - 30);
        ctx.save(); ctx.translate(clamp(px, vx + 20, vx + vw - 20), clamp(py, vy + 20, vy + vh - 20)); ctx.rotate(a);
        ctx.fillStyle = other.color; ctx.beginPath(); ctx.moveTo(14, 0); ctx.lineTo(-8, -9); ctx.lineTo(-8, 9); ctx.fill(); ctx.restore();
      }
    }
    if (TOUCH.compact) { const k = 0.6; ctx.save(); ctx.translate(vx + vw - MINI_W * k - 8, vy + 62); ctx.scale(k, k); drawMinimap(pl, 0, 0); ctx.restore(); }
    else drawMinimap(pl, vx + vw - MINI_W - 12, vy + vh - MINI_H - 12);
    drawPlayerHUD(pl, vx, vy, vw, vh);
    if (pl.role === 'bull' && pl.ent.sleep > 0) { ctx.fillStyle = 'rgba(20,20,60,0.45)'; ctx.fillRect(vx, vy, vw, vh); bigText('Zzz... ' + Math.ceil(pl.ent.sleep), vx + vw / 2, vy + vh / 2, 40, '#cfd8ff'); }
    if (pl.role === 'runner' && pl.ent.downed > 0) { ctx.fillStyle = 'rgba(120,20,10,0.3)'; ctx.fillRect(vx, vy, vw, vh); bigText('FLATTENED!', vx + vw / 2, vy + vh / 2, 40, '#ffd0c0'); }
    drawClothOverlay(pl, vx, vy, vw, vh);
  }

  R3 = { build, render, hide, renderer, scene, smash };
})();
