import * as THREE from 'three';

// The muscle panel: show/hide checkboxes grouped by region, and controls to fire the
// selected muscle (side, action, Activate, a slider to scrub the motion, speed).

export function createMusclePanel({ lib, player, flyTo, bodyCentre }) {
  const el = {
    list: document.getElementById('muscle-list'),
    controls: document.getElementById('muscle-controls'),
    name: document.getElementById('mc-name'),
    sides: document.getElementById('mc-sides'),
    action: document.getElementById('mc-action'),
    activate: document.getElementById('mc-activate'),
    scrub: document.getElementById('mc-scrub'),
    speed: document.getElementById('mc-speed'),
    reset: document.getElementById('mc-reset'),
    focus: document.getElementById('mc-focus'),
    readout: document.getElementById('mc-readout'),
    note: document.getElementById('mc-note'),
    legend: document.querySelector('#muscle-controls .legend'),
  };

  let current = null;
  let which = 'right';
  let action = null;

  // ---- list, grouped by region then by group. Muscles can be added later (the static
  // regions load in the background), so regions and groups are made as they are needed.
  // Each region has a checkbox that shows or hides all of its muscles; each muscle keeps its own.
  const all = [];
  const regions = new Map();   // region -> { details, groups: Map(group -> last row element), muscles: [], cb }
  const rows = new Map();
  const ORDER = ['Neck', 'Trunk', 'Upper limb', 'Lower limb'];

  function regionFor(name) {
    if (regions.has(name)) return regions.get(name);
    const details = document.createElement('details');
    details.open = true;
    const summary = document.createElement('summary');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = true;
    cb.className = 'region-toggle';
    cb.title = `Show or hide every muscle of the ${name.toLowerCase()}`;
    // A box inside <summary> would also fold the region open or shut, and the browser then
    // undoes the tick: take the click over and set the box ourselves.
    cb.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const on = cb.checked;   // the state the click asked for (the browser puts it back after this handler)
      setTimeout(() => { for (const m of r.muscles) setShown(m, on); });
    });
    const title = document.createElement('span');
    title.textContent = name;
    summary.append(cb, title);
    details.appendChild(summary);
    const r = { details, groups: new Map(), muscles: [], cb };
    regions.set(name, r);
    // keep the regions in head-to-foot order whatever order they arrive in
    const rank = (n) => (ORDER.includes(n) ? ORDER.indexOf(n) : ORDER.length);
    const after = [...regions.entries()].filter(([n]) => n !== name && rank(n) > rank(name)).map(([, x]) => x.details);
    const before = [...el.list.children].find((c) => after.includes(c));
    el.list.insertBefore(details, before || null);
    return r;
  }

  function syncRegion(r) {
    const shown = r.muscles.filter((m) => rows.get(m).cb.checked).length;
    r.cb.checked = shown > 0;
    r.cb.indeterminate = shown > 0 && shown < r.muscles.length;
  }

  function addMuscles(list) {
    for (const m of list) {
      all.push(m);
      const r = regionFor(m.region);
      r.muscles.push(m);
      let anchor = r.groups.get(m.group);
      if (!anchor) {
        const h = document.createElement('div');
        h.className = 'muscle-group';
        h.textContent = m.group;
        r.details.appendChild(h);
        anchor = h;
      }
      const row = document.createElement('div');
      row.className = 'muscle-row';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = true;
      cb.id = `show-${m.id}`;
      cb.title = `Show or hide the ${m.label.toLowerCase()}`;
      cb.addEventListener('change', () => setShown(m, cb.checked));
      const name = document.createElement('button');
      name.className = 'muscle-name';
      name.textContent = m.label;
      if (m.gray) name.title = `${m.gray} in Gray's Anatomy`;
      name.addEventListener('click', () => select(m));
      row.append(cb, name);
      if (m.kind === 'static') {
        const tag = document.createElement('span');
        tag.className = 'static-tag';
        tag.textContent = 'shape';
        tag.title = 'Shape only: its actions are added later';
        row.appendChild(tag);
      }
      anchor.after(row);
      r.groups.set(m.group, row);
      rows.set(m, { row, cb, region: r });
    }
    for (const r of regions.values()) syncRegion(r);
  }

  function setShown(m, shown) {
    for (const side of Object.values(m.sides)) {
      side.group.visible = shown;
      side.attachments.forEach((a) => { a.visible = shown; });
    }
    const r = rows.get(m);
    r.cb.checked = shown;
    syncRegion(r.region);
  }

  addMuscles(lib.muscles);

  // ---- side buttons
  el.sides.querySelectorAll('button').forEach((b) => {
    b.addEventListener('click', () => {
      which = b.dataset.side;
      el.sides.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      if (current && action) player.prepare(current, action, which);
      el.scrub.value = 0;
    });
  });

  el.action.addEventListener('change', () => {
    action = current.actions.find((a) => a.id === el.action.value);
    player.prepare(current, action, which);
    el.scrub.value = 0;
  });

  el.activate.addEventListener('click', () => {
    if (!current || !action) return;
    if (!rows.get(current).cb.checked) setShown(current, true);
    player.play(current, action, which);
  });

  el.scrub.addEventListener('input', () => {
    if (!current || !action) return;
    player.scrub(current, action, which, el.scrub.value / 1000);
  });

  el.speed.addEventListener('change', () => { player.speed = parseFloat(el.speed.value); });

  el.reset.addEventListener('click', () => {
    player.prepare(current, { start: {} }, 'both');
    el.scrub.value = 0;
  });

  el.focus.addEventListener('click', () => focus());

  function select(m) {
    current = m;
    for (const [mm, r] of rows) r.row.classList.toggle('selected', mm === m);
    el.name.textContent = m.label;
    const hasBoth = m.sides.left && m.sides.right;
    el.sides.hidden = !hasBoth;
    el.action.innerHTML = '';
    for (const a of m.actions) {
      const o = document.createElement('option');
      o.value = a.id;
      o.textContent = a.label;
      el.action.appendChild(o);
    }
    action = m.actions[0] || null;
    const animated = m.actions.length > 0;
    for (const x of [el.sides.closest('.field'), el.action.closest('.field'), el.scrub.closest('.field'), el.speed.closest('.field'), el.activate, el.reset, el.legend]) {
      if (x) x.hidden = !animated;
    }
    if (!animated) el.sides.hidden = true;
    el.note.hidden = animated;
    el.note.textContent = animated ? '' : `Shape only for now: its actions are added later.${m.gray ? ` Gray's Anatomy calls it the ${m.gray.toLowerCase()}.` : ''}`;
    el.controls.hidden = false;
    if (action) player.prepare(m, action, which);
    el.scrub.value = 0;
  }

  // Look at the arm(s) that will move, from the side that shows the action best.
  function focus() {
    if (!current) return;
    if (current.kind === 'sheet') return focusTrunk();
    if (current.kind === 'static') return focusStatic();
    const sides = which === 'both' ? ['right', 'left'] : [which];
    const target = new THREE.Vector3();
    for (const s of sides) target.add(current.sides[s].rig.elbowPoint);
    target.divideScalar(sides.length);
    target.y += 0.08;
    // front for the biceps, back for the triceps; from the side for one arm
    const fz = current.outward === 'posterior' ? -1 : 1;
    let dir;
    if (which === 'both' || action?.id === 'supination') dir = new THREE.Vector3(which === 'left' ? 0.35 : which === 'right' ? -0.35 : 0, 0.15, fz);
    else dir = new THREE.Vector3(which === 'right' ? -1 : 1, 0.12, 0.55 * fz);
    dir.normalize();
    const dist = which === 'both' ? 1.25 : 0.85;
    flyTo(target, target.clone().addScaledVector(dir, dist));
  }

  // Trunk muscles: look at the back, or from behind and a little to the side for one side.
  function focusTrunk() {
    const sides = which === 'both' ? ['right', 'left'] : [which];
    const box = new THREE.Box3();
    for (const s of sides) for (const p of current.sides[s].parts) {
      p.geometry.computeBoundingBox();
      box.union(p.geometry.boundingBox);
    }
    const target = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3()).length();
    const sx = which === 'right' ? -1 : which === 'left' ? 1 : 0;
    const dir = new THREE.Vector3(0.45 * sx, 0.18, -1).normalize();
    flyTo(target, target.clone().addScaledVector(dir, Math.max(0.7, 1.9 * size)));
  }

  // Static muscles: look at the muscle from the side of the body it lies on.
  function focusStatic() {
    const sides = which === 'both' || !current.sides[which] ? Object.keys(current.sides) : [which];
    const box = new THREE.Box3();
    for (const s of sides) for (const p of current.sides[s].parts) {
      p.updateWorldMatrix(true, false);
      box.union(p.geometry.boundingBox.clone().applyMatrix4(p.matrixWorld));
    }
    const target = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3()).length();
    // from the body's long axis out through the muscle; a muscle on the midline is seen from in front or behind
    const c = bodyCentre || new THREE.Vector3();
    const out = new THREE.Vector3(sides.length > 1 ? 0 : target.x - c.x, 0, target.z - c.z);
    if (out.lengthSq() < 1e-6) out.set(0, 0, 1);
    out.normalize();
    out.y = 0.15;
    out.normalize();
    flyTo(target, target.clone().addScaledVector(out, Math.max(0.35, 1.8 * size)));
  }

  function selectByMesh(mesh) {
    for (const m of all) {
      for (const [side, ms] of Object.entries(m.sides)) {
        if (ms.meshes.includes(mesh)) {
          if (current !== m) select(m);
          const btn = el.sides.querySelector(`[data-side="${side}"]`);
          if (btn && which !== 'both') btn.click();
          return;
        }
      }
    }
  }

  // live readout of the joint angles and the belly's shortening
  function refresh() {
    if (!current) return;
    if (current.kind === 'static') { el.readout.textContent = ''; return; }
    const s = which === 'both' ? 'right' : which;
    const ms = current.sides[s];
    if (!ms) return;
    const p = ms.rig.pose;
    const len = Math.round((1 - (ms.shorteningFor ? ms.shorteningFor(action) : ms.shortening)) * 100);
    const d = (x) => `${Math.abs(x).toFixed(0)}°`;
    const sh = p.shoulder < -0.5 ? `Shoulder extension ${d(p.shoulder)}` : `Shoulder flexion ${d(p.shoulder)}`;
    const rot = p.rot < -0.5 ? `External rotation ${d(p.rot)}` : `Internal rotation ${d(p.rot)}`;
    const gir = p.elev < -0.5 ? `Girdle depression ${d(p.elev)}` : `Girdle elevation ${d(p.elev)}`;
    const hab = p.hAbd < -0.5 ? `Horizontal adduction ${d(p.hAbd)}` : `Horizontal abduction ${d(p.hAbd)}`;
    const rt = p.retr < -0.5 ? `Protraction ${d(p.retr)}` : `Retraction ${d(p.retr)}`;
    const parts = {
      biceps_brachii: [`Elbow flexion ${d(p.elbow)}`, `Pronation ${d(p.pron)}`, sh, `Abduction ${d(p.abd)}`],
      triceps_brachii: [`Elbow flexion ${d(p.elbow)}`, sh, `Abduction ${d(p.abd)}`],
      latissimus_dorsi: [sh, `Abduction ${d(p.abd)}`, rot, gir],
      trapezius: [gir, rt, `Upward rotation ${d(p.upRot)}`],
      levator_scapulae: [gir],
      rhomboid_minor: [rt],
      rhomboid_major: [rt],
      deltoid: [sh, `Abduction ${d(p.abd)}`, hab],
      supraspinatus: [`Abduction ${d(p.abd)}`],
      infraspinatus: [rot],
      teres_minor: [rot],
      subscapularis: [rot],
      teres_major: [sh, `Abduction ${d(p.abd)}`, rot],
      pectoralis_major: [sh, `Abduction ${d(p.abd)}`, hab, rot],
      pectoralis_minor: [gir, rt],
      subclavius: [gir],
      serratus_anterior: [rt, `Upward rotation ${d(p.upRot)}`],
    }[current.id] || [sh, `Elbow flexion ${d(p.elbow)}`];
    const txt = `${parts.join(' · ')} · ${current.kind === 'sheet' ? 'Fibre' : 'Belly'} length ${len} % of rest`;
    if (el.readout.textContent !== txt) el.readout.textContent = txt;
    const st = player.state[s];
    if (st && st.phase !== 'manual' && st.muscle === current && st.action === action) {
      const v = Math.round(st.progress * 1000);
      if (+el.scrub.value !== v) el.scrub.value = v;
    }
    el.activate.disabled = player.busy;
  }

  if (lib.muscles.length) select(lib.muscles[0]);
  return { select, selectByMesh, refresh, focus, addMuscles };
}
