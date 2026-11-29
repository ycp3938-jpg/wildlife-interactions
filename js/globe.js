/* Wildlife Interactions — 3D map view (Figma reference 6002:2113: light globe, flag markers)
   - Toggle « Liste ⟷ Carte 3D » at the bottom of the hero (Home list state, Missions, Éducation)
   - Orthographic globe drawn on canvas with d3-geo + world-atlas (js/vendor), draggable
     (mouse / touch / arrow keys), with inertia and a slow drift when idle
   - Orange flags = places of the missions / programmes; click → detail page
     (a place with several items opens a small chooser first)
*/
(() => {
  const hero = document.querySelector('[data-hero]');
  const d3 = window.d3;
  if (!hero || !d3 || !d3.geoOrthographic || !window.topojson || !window.WI_WORLD || !window.WI_ZONES) return;

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const category = hero.dataset.category || 'all';
  const bySlug = new Map(window.WI_ZONES.map((z) => [z.slug, z]));
  const CATS = window.WI_CATEGORIES || {};
  const T = (key, fallback) => (window.WI_I18N && window.WI_I18N[key]) || fallback;

  /* Places (lon, lat). stem = flag height in px, side = label side — so close places don't overlap.
     Éducation programmes are placed in Monaco (assumption: run from the association's base). */
  const PLACES = (window.WI_PLACES || [
    { name: 'Sanctuaire Pelagos', lon: 8.6, lat: 43.3, stem: 34, slugs: ['mer-mediterranee', 'citizen-pelagos'] },
    { name: 'Monaco', lon: 7.42, lat: 43.74, stem: 78, slugs: ['primaire', 'college', 'handicap'] },
    { name: 'Camargue', lon: 4.6, lat: 43.5, stem: 52, side: 'left', slugs: ['camargue'] },
    { name: 'Mer Rouge', lon: 35.2, lat: 27.0, stem: 48, slugs: ['mer-rouge'] },
    { name: 'Polynésie française', lon: -149.8, lat: -17.5, stem: 48, slugs: ['polynesie-francaise'] },
    { name: 'Spitzberg', lon: 15.6, lat: 78.2, stem: 44, slugs: ['spitzberg'] },
    { name: 'Groenland', lon: -24, lat: 70.5, stem: 44, side: 'left', slugs: ['groenland'] },
    { name: 'Péninsule Antarctique', lon: -62, lat: -64.5, stem: 48, slugs: ['peninsule-antarctique'] },
  ]).map((p) => ({ ...p, items: p.slugs.map((s) => bySlug.get(s)).filter((z) => z && (category === 'all' || z.category === category)) }))
   .filter((p) => p.items.length);

  /* ---------- markup: toggle + globe ---------- */
  const toggle = document.createElement('div');
  toggle.className = 'view-toggle';
  toggle.setAttribute('role', 'group');
  toggle.setAttribute('aria-label', T('view', 'Affichage'));
  toggle.innerHTML = `
    <button class="view-toggle__label" type="button" data-view="list" aria-pressed="true">${esc(T('list', 'Liste'))}</button>
    <button class="view-toggle__label" type="button" data-view="map" aria-pressed="false">${esc(T('map', 'Carte 3D'))}</button>`;
  const wrap = document.createElement('div');
  wrap.className = 'hero__globe';
  wrap.innerHTML = `
    <canvas class="globe__water" aria-hidden="true"></canvas>
    <canvas class="globe__canvas" tabindex="0" aria-label="${esc(T('globeLabel', 'Carte 3D interactive : glisser pour faire tourner le globe, flèches du clavier pour le faire pivoter'))}"></canvas>
    <div class="globe__markers"></div>
    <div class="globe__chooser" hidden></div>
    <p class="globe__hint">${esc(T('globeHint', 'Glisser pour faire tourner'))}</p>`;
  hero.querySelector('[data-hero-bgs]').after(wrap);
  // Home: the switch sits small under the active item's name; elsewhere at the bottom of the hero
  const slot = hero.querySelector('[data-view-toggle-slot]');
  if (slot) toggle.classList.add('view-toggle--inline');
  (slot || hero).appendChild(toggle);

  const canvas = wrap.querySelector('.globe__canvas');
  const ctx = canvas.getContext('2d');
  const layer = wrap.querySelector('.globe__markers');
  const chooser = wrap.querySelector('.globe__chooser');

  const markers = PLACES.map((p) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `globe-flag${p.side === 'left' ? ' globe-flag--left' : ''}`;
    b.style.setProperty('--stem', `${p.stem}px`);
    const n = String(p.items.length).padStart(2, '0');
    b.setAttribute('aria-label', `${p.name} — ${p.items.length > 1 ? `${p.items.length} ${T('projects', 'projets')}` : p.items[0].name}`);
    b.innerHTML = `<span class="globe-flag__label"><span class="globe-flag__count">${n}</span><span class="globe-flag__name">${esc(p.name)}</span></span><span class="globe-flag__stem"></span><span class="globe-flag__dot"></span>`;
    layer.appendChild(b);
    return { p, el: b };
  });

  /* ---------- geo ---------- */
  const world = window.WI_WORLD;
  const land = window.topojson.feature(world, world.objects.countries);
  const borders = window.topojson.mesh(world, world.objects.countries, (a, b) => a !== b);
  const graticule = d3.geoGraticule10();
  const sphere = { type: 'Sphere' };
  const projection = d3.geoOrthographic().clipAngle(90).precision(0.6);
  const path = d3.geoPath(projection, ctx);

  // start centred on the Mediterranean (Éducation: on Monaco), slightly tilted
  const rot = category === 'education' ? [-8, -40] : [-12, -32];
  let W = 0; let H = 0; let R = 0; let dpr = 1;

  const resize = () => {
    W = wrap.clientWidth; H = wrap.clientHeight;   // layout size (not affected by the scale-in)
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    canvas.style.width = `${W}px`; canvas.style.height = `${H}px`;
    // whole globe visible between the header (top) and the switch (bottom)
    const top = 120; const bottom = 96;
    R = Math.max(80, Math.min(W * 0.36, (H - top - bottom) / 2));
    projection.scale(R).translate([W / 2, top + (H - top - bottom) / 2]);
    sea.resize();
    draw();
  };

  const draw = () => {
    if (!W) return;
    projection.rotate(rot);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const [cx, cy] = projection.translate();
    // sphere (Figma: light grey globe)
    ctx.beginPath(); path(sphere); ctx.fillStyle = '#8fd3f4'; ctx.fill();
    ctx.beginPath(); path(graticule); ctx.strokeStyle = 'rgba(4, 33, 74, 0.05)'; ctx.lineWidth = 0.6; ctx.stroke();
    ctx.beginPath(); path(land); ctx.fillStyle = '#f9fdff'; ctx.fill();
    ctx.beginPath(); path(borders); ctx.strokeStyle = 'rgba(4, 33, 74, 0.14)'; ctx.lineWidth = 0.5; ctx.stroke();
    // soft light from the top left → feels like a sphere
    const g = ctx.createRadialGradient(cx - R * 0.35, cy - R * 0.45, R * 0.1, cx, cy, R);
    g.addColorStop(0, 'rgba(255,255,255,0.35)');
    g.addColorStop(0.6, 'rgba(255,255,255,0)');
    g.addColorStop(1, 'rgba(4,33,74,0.18)');
    ctx.beginPath(); path(sphere); ctx.fillStyle = g; ctx.fill();
    ctx.beginPath(); path(sphere); ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 1; ctx.stroke();
    // flags
    const centre = [-rot[0], -rot[1]];
    markers.forEach((m) => {
      const ll = [m.p.lon, m.p.lat];
      const dist = d3.geoDistance(ll, centre);              // 0 = facing us, π/2 = edge
      const [x, y] = projection(ll);
      const visible = dist < Math.PI / 2 - 0.04;
      m.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
      m.el.style.opacity = visible ? String(Math.min(1, (Math.PI / 2 - dist) / 0.25)) : '0';
      m.el.style.visibility = visible ? 'visible' : 'hidden';
      m.el.style.zIndex = String(Math.round((Math.PI - dist) * 100));
    });
    if (openMarker) placeChooser(openMarker);
  };

  /* ---------- sea behind the globe: still image of the sea from above, drawn once (no photo) ----------
     Glints are laid out on a 2000 × 1250 sheet that covers the hero; they are left out under the
     menu and the switch so their text stays readable. */
  const sea = (() => {
    const cv = wrap.querySelector('.globe__water');
    const SW = 2000; const SH = 1250;
    // groups of glints: x, y, length, width, how many
    const GROUPS = [
      [85, 290, 120, 22, 9], [115, 470, 170, 55, 24], [130, 590, 110, 36, 12], [345, 235, 120, 40, 15], [305, 345, 105, 40, 13], [375, 70, 70, 20, 6],
      [510, 140, 60, 24, 8], [540, 245, 150, 24, 13], [555, 335, 80, 30, 9], [385, 390, 100, 60, 11], [505, 432, 55, 18, 6], [385, 508, 45, 18, 5],
      [592, 540, 90, 45, 15], [602, 130, 110, 24, 8], [652, 182, 50, 14, 4], [695, 75, 60, 28, 7], [745, 165, 60, 14, 4], [740, 485, 50, 18, 4],
      [870, 130, 240, 80, 40], [960, 190, 240, 80, 46], [815, 270, 190, 46, 26], [935, 400, 200, 70, 26], [1000, 500, 260, 120, 60], [1070, 570, 190, 90, 36],
      [1230, 40, 130, 60, 18], [1310, 110, 140, 60, 20], [1185, 325, 40, 28, 8], [1250, 270, 150, 36, 13], [1345, 250, 150, 60, 26], [1420, 290, 180, 100, 48],
      [1470, 70, 110, 50, 18], [1545, 45, 90, 46, 12], [1605, 180, 90, 32, 12], [1690, 70, 230, 120, 64], [1745, 250, 210, 100, 46], [1850, 160, 250, 130, 70],
      [1895, 240, 130, 70, 28], [1830, 320, 100, 50, 14], [1620, 290, 100, 42, 14], [1660, 365, 100, 42, 14], [1550, 440, 160, 30, 16], [1790, 570, 160, 60, 24],
      [1830, 640, 110, 50, 14], [1905, 520, 170, 60, 22], [1985, 600, 110, 30, 12], [1700, 640, 170, 100, 24], [1605, 660, 100, 44, 12], [1240, 640, 180, 46, 20],
      [1292, 700, 160, 40, 18], [1360, 650, 90, 55, 18], [1480, 640, 150, 60, 14], [1555, 760, 100, 40, 12], [1600, 830, 150, 60, 20], [1400, 820, 140, 50, 16],
      [1450, 915, 110, 40, 14], [1190, 820, 190, 60, 24], [1750, 810, 170, 70, 26], [1800, 880, 120, 50, 18], [1890, 870, 100, 44, 12], [1955, 760, 90, 34, 9],
      [1665, 1000, 130, 50, 16], [1710, 1050, 110, 40, 12], [1430, 1050, 80, 34, 8], [1200, 1000, 170, 60, 22], [960, 940, 120, 50, 14], [870, 850, 110, 44, 14],
      [440, 950, 170, 80, 30], [385, 890, 120, 44, 16], [232, 875, 70, 24, 7], [42, 830, 70, 30, 8], [22, 905, 60, 24, 6], [840, 1060, 70, 34, 7],
      [1845, 980, 90, 34, 8], [1975, 960, 110, 34, 10], [8, 700, 50, 18, 4], [85, 735, 60, 18, 4], [345, 700, 80, 30, 9], [455, 740, 90, 26, 8],
      [200, 1080, 120, 44, 14], [560, 1120, 140, 50, 18], [330, 1190, 90, 34, 9], [60, 1150, 80, 28, 8], [1120, 1160, 130, 50, 16], [1520, 1170, 150, 56, 20],
      [1780, 1130, 130, 50, 16], [1940, 1180, 100, 40, 12], [760, 1200, 100, 40, 10],
    ];
    return {
      resize() {
        const px = Math.round(W * 0.05); const py = Math.round(H * 0.05);   // a little larger than the hero (scale-in)
        const w = W + 2 * px; const h = H + 2 * py;
        cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
        Object.assign(cv.style, { left: `${-px}px`, top: `${-py}px`, width: `${w}px`, height: `${h}px` });
        const c = cv.getContext('2d');
        c.setTransform(dpr, 0, 0, dpr, 0, 0);
        let seed = 20251;                                                    // same sea every time
        const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
        const gauss = () => (rnd() + rnd() + rnd() - 1.5) / 1.5;
        const k = Math.max(w / SW, h / SH);
        const ox = (w - SW * k) / 2; const oy = (h - SH * k) / 2;

        // deep water, darker on the left
        const bg = c.createLinearGradient(0, 0, w, h * 0.35);
        bg.addColorStop(0, '#02152a'); bg.addColorStop(0.3, '#051d36'); bg.addColorStop(0.62, '#092444'); bg.addColorStop(1, '#082141');
        c.fillStyle = bg; c.fillRect(0, 0, w, h);
        // large soft patches, then the fine grain of the surface
        for (let n = 0; n < 60; n++) {
          const x = rnd() * w; const y = rnd() * h; const r = (90 + rnd() * 260) * k;
          const g = c.createRadialGradient(x, y, 0, x, y, r);
          const col = rnd() < 0.5 ? '1, 12, 28' : '22, 62, 108';
          g.addColorStop(0, `rgba(${col}, 0.16)`); g.addColorStop(1, `rgba(${col}, 0)`);
          c.fillStyle = g; c.fillRect(x - r, y - r, 2 * r, 2 * r);
        }
        c.lineCap = 'round';
        for (let n = 0; n < 9000; n++) {
          const x = rnd() * w; const y = rnd() * h; const l = (3 + rnd() * 12) * k; const a = 0.95 + gauss() * 0.5;
          c.strokeStyle = rnd() < 0.6 ? `rgba(0, 8, 22, ${0.05 + rnd() * 0.12})` : `rgba(70, 125, 185, ${0.02 + rnd() * 0.06})`;
          c.lineWidth = (0.6 + rnd() * 1.6) * k;
          c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); c.stroke();
        }

        // how much light is allowed at a point (0 under the menu and the switch)
        const ss = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
        const calm = (x, y) => {
          const X = x - px; const Y = y - py;
          return ss(105, 160, Y) * ss(0.8, 1.25, Math.hypot((X - (W - 130)) / 190, (Y - (H - 82)) / 70));
        };
        // one facet of light: a small angular chip
        const chip = (x, y, z, a, fill) => {
          const f = 0.55 + rnd() * 0.9;
          c.fillStyle = fill;
          c.beginPath();
          c.moveTo(x + Math.cos(a) * z * f * 1.5, y + Math.sin(a) * z * f * 1.5);
          c.lineTo(x - Math.sin(a) * z * (0.4 + rnd() * 0.5), y + Math.cos(a) * z * (0.4 + rnd() * 0.5));
          c.lineTo(x - Math.cos(a) * z * (0.7 + rnd() * 0.7), y - Math.sin(a) * z * (0.7 + rnd() * 0.7));
          c.lineTo(x + Math.sin(a) * z * (0.4 + rnd() * 0.5), y - Math.cos(a) * z * (0.4 + rnd() * 0.5));
          c.fill();
        };
        // a glint: scattered blue chips around, a tight white-blue heart when it is bright
        const glint = (x, y, size, power, a) => {
          const on = calm(x, y); if (on < 0.02) return;
          const z = size * k;
          const r = z * 2.2;
          const g = c.createRadialGradient(x, y, 0, x, y, r);
          g.addColorStop(0, `rgba(52, 120, 205, ${0.42 * power * on})`); g.addColorStop(1, 'rgba(30, 80, 160, 0)');
          c.fillStyle = g; c.fillRect(x - r, y - r, 2 * r, 2 * r);
          const around = 2 + Math.floor(rnd() * 4);
          for (let b = 0; b < around; b++) {
            const t = gauss() * z * 2.6; const q = gauss() * z * 1.5;
            chip(x + Math.cos(a) * t - Math.sin(a) * q, y + Math.sin(a) * t + Math.cos(a) * q, z * (0.3 + rnd() * 0.5), a + gauss() * 0.8, `rgba(${60 + rnd() * 70}, ${135 + rnd() * 65}, ${215 + rnd() * 35}, ${(0.25 + 0.5 * rnd()) * on})`);
          }
          if (power < 0.42) return;
          const heart = 1 + Math.floor(rnd() * 4);
          for (let b = 0; b < heart; b++) {
            const t = gauss() * z * 1.2; const q = gauss() * z * 0.8;
            chip(x + Math.cos(a) * t - Math.sin(a) * q, y + Math.sin(a) * t + Math.cos(a) * q, z * (0.45 + rnd() * 0.55), a + gauss() * 1.2, `rgba(${205 + rnd() * 50}, ${236 + rnd() * 19}, 255, ${(0.8 + 0.2 * rnd()) * on})`);
          }
        };
        GROUPS.forEach(([gx, gy, len, wid, count]) => {
          const a = 1.22 - 0.3 * (gx / SW) + gauss() * 0.16;                  // steep on the left, more slanted on the right
          const dx = Math.cos(a); const dy = Math.sin(a);
          // the group is made of a few uneven clumps, so its outline is never an oval
          const clumps = Array.from({ length: 3 + Math.floor(count / 9) }, () => [gauss() * len * 0.75, gauss() * wid * 1.15, 0.35 + rnd() * 0.9]);
          const at = (t, q) => [ox + (gx + dx * t - dy * q) * k, oy + (gy + dy * t + dx * q) * k];
          // faint wave lines
          for (let n = 0; n < count * 1.6; n++) {
            const [ct, cq] = clumps[Math.floor(rnd() * clumps.length)];
            const [x, y] = at(ct + gauss() * 60, cq + gauss() * 34); const on = calm(x, y);
            const l = (6 + rnd() * 22) * k; const b = a + gauss() * 0.4;
            c.strokeStyle = `rgba(84, 140, 205, ${(0.04 + rnd() * 0.15) * on})`; c.lineWidth = (0.7 + rnd() * 1.5) * k;
            c.beginPath(); c.moveTo(x, y); c.quadraticCurveTo(x + Math.cos(b) * l * 0.5 + gauss() * 4 * k, y + Math.sin(b) * l * 0.5, x + Math.cos(b - 0.3) * l, y + Math.sin(b - 0.3) * l); c.stroke();
          }
          for (let n = 0; n < count * 2.6; n++) {
            const [ct, cq, dense] = clumps[Math.floor(rnd() * clumps.length)];
            const far = rnd() < 0.24 ? 2.2 : 1;                               // some stray away from the clump
            const [x, y] = at(ct + gauss() * 62 * dense * far, cq + gauss() * 15 * dense * far);
            const big = rnd();
            glint(x, y, 1.5 + big * big * big * 4.2, 0.15 + rnd() * 0.85, a);
          }
        });
        // lone glints and dim flecks everywhere
        for (let n = 0; n < 260; n++) glint(rnd() * w, rnd() * h, 1.2 + rnd() * rnd() * 3, rnd() * rnd(), 1.05);

        // soft shadow of the globe on the water
        const [cx, cy] = projection.translate();
        const sx = cx + px + R * 0.06; const sy = cy + py + R * 0.12;
        const sg = c.createRadialGradient(sx, sy, R * 0.85, sx, sy, R * 1.28);
        sg.addColorStop(0, 'rgba(1, 8, 20, 0.6)'); sg.addColorStop(1, 'rgba(1, 8, 20, 0)');
        c.fillStyle = sg; c.fillRect(sx - R * 1.3, sy - R * 1.3, R * 2.6, R * 2.6);
      },
    };
  })();

  /* ---------- interaction: drag with inertia, idle drift, keys ---------- */
  let dragging = false; let last = null; let vel = [0, 0]; let idleSince = performance.now(); let raf = 0;
  const shown = () => hero.dataset.view === 'map' && hero.dataset.state === 'list';
  const k = () => 70 / R; // degrees per pixel, so the surface follows the pointer roughly

  const loop = (t) => {
    raf = 0;
    if (!shown()) return;
    let moving = false;
    if (!dragging && (Math.abs(vel[0]) > 0.01 || Math.abs(vel[1]) > 0.01)) {
      rot[0] += vel[0]; rot[1] = Math.max(-80, Math.min(80, rot[1] + vel[1]));
      vel = [vel[0] * 0.93, vel[1] * 0.93]; moving = true;
    } else if (!dragging && !reduce && !openMarker && !wrap.matches(':hover') && !document.documentElement.classList.contains('has-detail-open') && t - idleSince > 2500) {
      rot[0] += 0.06; moving = true;                        // slow drift when nobody touches it
    }
    if (moving || dragging) draw();
    raf = requestAnimationFrame(loop);
  };
  const start = () => { if (!raf) raf = requestAnimationFrame(loop); };

  canvas.addEventListener('pointerdown', (e) => {
    dragging = true; last = [e.clientX, e.clientY]; vel = [0, 0];
    canvas.setPointerCapture(e.pointerId); wrap.classList.add('is-dragging'); closeChooser();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - last[0]; const dy = e.clientY - last[1];
    last = [e.clientX, e.clientY];
    vel = [dx * k(), -dy * k()];
    rot[0] += vel[0]; rot[1] = Math.max(-80, Math.min(80, rot[1] + vel[1]));
    draw();
  });
  const end = () => { if (!dragging) return; dragging = false; idleSince = performance.now(); wrap.classList.remove('is-dragging'); wrap.classList.add('was-dragged'); start(); };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -8], ArrowDown: [0, 8] }[e.key];
    if (!step) return;
    e.preventDefault();
    vel = [step[0] * 0.08, step[1] * 0.08]; idleSince = performance.now(); start();
  });

  /* ---------- flags: hover = background of that place, click = detail / chooser ---------- */
  let openMarker = null;
  const placeChooser = (m) => {
    const r = m.el.getBoundingClientRect(); const w = wrap.getBoundingClientRect();
    chooser.style.left = `${r.left - w.left + (m.p.side === 'left' ? -8 : r.width + 8)}px`;
    chooser.style.top = `${r.top - w.top}px`;
    chooser.classList.toggle('globe__chooser--left', m.p.side === 'left');
  };
  const closeChooser = () => { openMarker = null; chooser.hidden = true; markers.forEach((m) => m.el.setAttribute('aria-expanded', 'false')); };
  markers.forEach((m) => {
    m.el.addEventListener('mouseenter', () => window.WI_HERO?.setActiveZone(m.p.items[0].slug));
    m.el.addEventListener('focus', () => window.WI_HERO?.setActiveZone(m.p.items[0].slug));
    m.el.addEventListener('click', (e) => {
      e.stopPropagation();
      if (m.p.items.length === 1) { window.WI_HERO?.openDetail(m.p.items[0].slug, m.el); return; }
      if (openMarker === m) { closeChooser(); return; }
      openMarker = m;
      chooser.innerHTML = `<p class="globe__chooser-title">${esc(m.p.name)}</p>` + m.p.items.map((z) => `
        <button type="button" class="globe__chooser-item" data-slug="${z.slug}">
          <span class="globe__chooser-cat">${esc(CATS[z.category]?.label || '')}</span>${esc(z.name)}
        </button>`).join('');
      chooser.hidden = false;
      m.el.setAttribute('aria-expanded', 'true');
      placeChooser(m);
      chooser.querySelector('button')?.focus({ preventScroll: true });
    });
  });
  chooser.addEventListener('click', (e) => {
    const b = e.target.closest('[data-slug]');
    if (!b) return;
    const from = openMarker?.el;
    closeChooser();
    window.WI_HERO?.openDetail(b.dataset.slug, from);
  });
  document.addEventListener('click', (e) => { if (openMarker && !chooser.contains(e.target)) closeChooser(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && openMarker) { const el = openMarker.el; closeChooser(); el.focus(); } });

  /* ---------- toggle ---------- */
  const setView = (view) => {
    hero.dataset.view = view;
    toggle.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === view)));
    toggle.dataset.view = view;
    closeChooser();
    if (view === 'map') { resize(); idleSince = performance.now(); start(); }
  };
  toggle.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    setView(b.dataset.view);
  });
  document.addEventListener('wi:hero-state', () => { closeChooser(); if (shown()) { resize(); start(); } });
  window.addEventListener('resize', () => { if (shown()) resize(); });
  // no 3D map on mobile: back to the list when the screen gets narrow
  const mobile = window.matchMedia('(max-width: 760px)');
  mobile.addEventListener('change', (e) => { if (e.matches) setView('list'); });
  setView('list');
})();
