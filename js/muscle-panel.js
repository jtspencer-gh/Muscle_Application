import * as THREE from 'three';
import { roleOf, describePose } from './movements.js?v=28';

// The muscle panel: show/hide checkboxes grouped by region and by the joints each muscle
// crosses, and the controls. The Action list holds the movements of the joints that move so
// far (all of them until a muscle is chosen, then the ones that muscle takes part in).
// Activate plays the chosen movement on the side(s) picked under Fire: every muscle of the
// movement works together. Motion scrubs through it, Speed sets its pace, Reset pose
// returns the arms to the anatomical position.

export function createMusclePanel({ flyTo, bodyCentre, player, movements }) {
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
      if (m.kind !== 'animated') {
        const tag = document.createElement('span');
        tag.className = 'static-tag';
        tag.textContent = 'shape';
        tag.title = 'Shape only: its actions are added joint by joint (it may still be carried along by a joint that moves)';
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

  // ---- controls
  el.sides.querySelectorAll('button').forEach((b) => {
    b.addEventListener('click', () => {
      which = b.dataset.side;
      el.sides.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    });
  });
  el.focus.addEventListener('click', () => focus());

  let options = [];   // the movements in the Action list
  const chosen = () => options[el.action.selectedIndex] || null;
  const firing = () => {
    if (which === 'both') return ['right', 'left'];
    return [which];
  };

  function fillActions() {
    options = current ? (current.movements || []) : movements;
    el.action.innerHTML = '';
    for (const mv of options) {
      const o = document.createElement('option');
      const role = current ? roleOf(mv, current.id) : null;
      o.textContent = role ? `${mv.label} (${role})` : mv.label;
      el.action.appendChild(o);
    }
    if (!options.length) el.action.innerHTML = '<option>No actions yet</option>';
    const none = !options.length;
    for (const x of [el.action, el.activate, el.scrub]) x.disabled = none;
    el.reset.disabled = false;
    el.speed.disabled = false;
    describe();
  }

  // the note says who does the chosen movement
  function describe() {
    const mv = chosen();
    el.note.hidden = false;
    if (!mv) {
      el.note.textContent = current
        ? `Shape only for now: its actions are added joint by joint.${current.gray ? ` Gray's Anatomy calls it the ${current.gray.toLowerCase()}.` : ''}`
        : 'Click a muscle in the list or in the 3D view.';
      return;
    }
    const name = (id) => {
      const m = all.find((x) => x.id === id.split('.')[0]);
      return m ? m.label.toLowerCase() : id.replace(/_/g, ' ');
    };
    const r = mv.range;
    const span = mv.span ? mv.span : mv.joint === 'radio_ulnar'
      ? 'Elbow bent to 90°; the forearm turns the whole way, from full supination to full pronation or back (90° each side of mid-way).'
      : mv.joint === 'wrist'
        ? `${r.from}° to ${r.to}°${r.approx ? ' (approximate)' : ''}, from a straight wrist, the forearm in the anatomical position (palm forward).`
        : mv.joint === 'fingers'
          ? `${r.from}° to ${r.to}°${r.approx ? ' (approximate)' : ''} at the knuckles (MCP), all four fingers together, ${fingerJoints(mv)}; the wrist straight.`
          : mv.joint === 'thumb' && mv.movement === 'abduction'
            ? `${r.from}° to ${r.to}°${r.approx ? ' (approximate)' : ''} at the thumb's carpometacarpal joint, from where it rests: the thumb moves forward, away from the palm (palmar abduction).`
            : mv.joint === 'thumb'
              ? `${r.from}° to ${r.to}°${r.approx ? ' (approximate)' : ''} at the thumb's IP joint (its end joint), 0° being straight.`
              : mv.joint === 'knee' && mv.movement.includes('rotation')
                ? `Knee bent to 90°; the leg below it turns about the tibia's long axis, ${r.from}° to ${r.to}°${r.approx ? ' (approximate)' : ''} from facing straight forward.`
                : mv.joint === 'knee'
                  ? `${r.from}° to ${r.to}°${r.approx ? ' (approximate)' : ''}, 0° being a straight knee, the hip at rest (the leg hangs, so the foot swings back).`
                  : mv.joint === 'ankle'
                    ? `${r.from}° to ${r.to}°${r.approx ? ' (approximate)' : ''} from neutral (the sole at right angles to the leg); the foot turns as one piece at the ankle joint, the knee nearly straight.`
                    : mv.joint === 'subtalar'
                      ? `${r.from}° to ${r.to}°${r.approx ? ' (approximate)' : ''} about the subtalar joint's axis, from the rest pose (the sole flat); the foot below the talus turns as one piece, the ankle as the skeleton stands.`
                      : mv.joint === 'toes'
                        ? `${r.from}° to ${r.to}°${r.approx ? ' (approximate)' : ''} at the MTP joints (where the toes meet the foot), all five toes together, from the rest pose (the toes flat); the toes' other joints stay still.`
                        : `${r.from}° to ${r.to}°${r.approx ? ' (approximate)' : ''}.`;
    const lines = [
      `${mv.label}: ${span}`,
      `Prime movers: ${mv.prime.map(name).join(', ')}.`,
    ];
    if (mv.assist.length) lines.push(`Assisting: ${mv.assist.map(name).join(', ')}.`);
    if (mv.note) lines.push(mv.note);
    el.note.textContent = lines.join(' ');
  }

  // "the middle joints (PIP) through 100° and the end joints (DIP) through 90°", from the table
  function fingerJoints(mv) {
    const J = mv.joints || {};
    const name = { PIP: 'the middle joints (PIP)', DIP: 'the end joints (DIP)' };
    return Object.keys(name).filter((j) => J[j] !== undefined).map((j) => `${name[j]} through ${J[j]}°`).join(' and ');
  }

  el.action.addEventListener('change', describe);
  el.activate.addEventListener('click', () => {
    const mv = chosen();
    if (mv) player.play(mv, firing());
  });
  el.reset.addEventListener('click', () => player.reset());
  el.scrub.addEventListener('input', () => {
    const mv = chosen();
    if (mv) player.scrub(mv, firing(), el.scrub.value / 1000);
  });
  el.speed.addEventListener('change', () => player.setSpeed(Number(el.speed.value)));

  // called by the player whenever the pose changes
  function showProgress(info) {
    if (document.activeElement !== el.scrub) el.scrub.value = Math.round(info.p * 1000);
    el.readout.textContent = info.phase === 'idle' ? '' : describePose(info.pose, info.rest, info.movement && info.movement.joint);
  }

  function select(m) {
    current = m;
    for (const [mm, r] of rows) r.row.classList.toggle('selected', mm === m);
    el.name.textContent = m.label;
    el.focus.disabled = false;
    const hasBoth = m.sides.left && m.sides.right;
    for (const b of el.sides.querySelectorAll('button')) b.disabled = !hasBoth && b.dataset.side !== 'right';
    fillActions();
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

  // Nothing is chosen at first: the Action list holds every movement so far.
  el.name.textContent = 'Choose a muscle, or play a movement';
  el.focus.disabled = true;
  fillActions();
  el.controls.hidden = false;

  return { select, selectByMesh, focus, addMuscles, showProgress };
}
