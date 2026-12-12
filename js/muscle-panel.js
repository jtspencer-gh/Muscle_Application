import * as THREE from 'three';

// The muscle panel: show/hide checkboxes grouped by region and by the joints each muscle
// crosses, and the controls for the chosen muscle. No muscle has actions yet, so the action
// controls (side, action, Activate, Reset pose, Motion, Speed) are shown but inactive; only
// Focus works. They come to life when muscles are given actions again.

export function createMusclePanel({ flyTo, bodyCentre }) {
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

  // ---- list, grouped by region then by group. Muscles can be added later (the static
  // regions load in the background), so regions and groups are made as they are needed.
  // Each region, and each joint heading within it, has a checkbox that shows or hides all of
  // its muscles; each muscle keeps its own.
  const all = [];
  // region -> { details, groups: Map(heading -> { last row element, muscles, cb }), muscles, cb }
  const regions = new Map();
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

  // A box is ticked when any of its muscles is shown, and shows a dash when only some are.
  function syncBox(cb, muscles) {
    const shown = muscles.filter((m) => rows.get(m).cb.checked).length;
    cb.checked = shown > 0;
    cb.indeterminate = shown > 0 && shown < muscles.length;
  }

  function syncRegion(r) {
    syncBox(r.cb, r.muscles);
    for (const g of r.groups.values()) syncBox(g.cb, g.muscles);
  }

  function addMuscles(list) {
    for (const m of list) {
      all.push(m);
      const r = regionFor(m.region);
      r.muscles.push(m);
      let g = r.groups.get(m.group);
      if (!g) {
        const h = document.createElement('label');
        h.className = 'muscle-group';
        const gcb = document.createElement('input');
        gcb.type = 'checkbox';
        gcb.checked = true;
        gcb.className = 'group-toggle';
        gcb.title = `Show or hide every muscle under ${m.group.toLowerCase()} in the ${m.region.toLowerCase()}`;
        const title = document.createElement('span');
        title.textContent = m.group;
        h.append(gcb, title);
        r.details.appendChild(h);
        g = { last: h, muscles: [], cb: gcb };
        const group = g;
        gcb.addEventListener('change', () => {
          const on = gcb.checked;
          for (const x of group.muscles) setShown(x, on);
        });
        r.groups.set(m.group, g);
      }
      g.muscles.push(m);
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
      g.last.after(row);
      g.last = row;
      rows.set(m, { row, cb, region: r });
    }
    for (const r of regions.values()) syncRegion(r);
  }

  function setShown(m, shown) {
    for (const side of Object.values(m.sides)) side.group.visible = shown;
    const r = rows.get(m);
    r.cb.checked = shown;
    syncRegion(r.region);
  }

  // ---- controls: side buttons pick the side Focus looks at; the action controls stay inactive
  el.sides.querySelectorAll('button').forEach((b) => {
    b.addEventListener('click', () => {
      which = b.dataset.side;
      el.sides.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    });
  });
  el.focus.addEventListener('click', () => focus());

  function setInactive() {
    el.action.innerHTML = '<option>No actions yet</option>';
    for (const x of [el.action, el.activate, el.reset, el.scrub, el.speed]) x.disabled = true;
    el.scrub.value = 0;
    el.readout.textContent = '';
  }

  function select(m) {
    current = m;
    for (const [mm, r] of rows) r.row.classList.toggle('selected', mm === m);
    el.name.textContent = m.label;
    el.focus.disabled = false;
    const hasBoth = m.sides.left && m.sides.right;
    for (const b of el.sides.querySelectorAll('button')) b.disabled = !hasBoth && b.dataset.side !== 'right';
    setInactive();
    el.note.hidden = false;
    el.note.textContent = `Shape only for now: its actions are added later.${m.gray ? ` Gray's Anatomy calls it the ${m.gray.toLowerCase()}.` : ''}`;
  }

  // Look at the muscle from the side of the body it lies on.
  function focus() {
    if (!current) return;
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

  // Nothing is chosen at first, but every control is on show.
  el.name.textContent = 'Choose a muscle';
  el.focus.disabled = true;
  setInactive();
  el.note.hidden = false;
  el.note.textContent = 'Click a muscle in the list or in the 3D view.';
  el.controls.hidden = false;

  return { select, selectByMesh, focus, addMuscles };
}
