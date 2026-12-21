import * as THREE from 'three';
import { roleOf, describePose, spineSideWorks, OPPOSITE, SIDED } from './movements.js?v=41';

// The app's shell: the top bar (search, theme, menu), the panel (Browse and the muscle or
// action detail), the playback bar over the model, the camera and layer controls, and the
// colour coding of the muscles in the chosen action. Nothing here changes the model: it calls
// the player (play, scrub, reset, speed), shows and hides muscles, and tints their materials.

const REGIONS = ['Neck', 'Trunk', 'Upper limb', 'Lower limb'];
const JOINT_REGION = {
  neck: 'Neck', head: 'Neck', spine: 'Trunk',
  shoulder_girdle: 'Upper limb', shoulder: 'Upper limb', elbow: 'Upper limb', radio_ulnar: 'Upper limb', wrist: 'Upper limb', fingers: 'Upper limb', thumb: 'Upper limb',
  hip: 'Lower limb', knee: 'Lower limb', ankle: 'Lower limb', subtalar: 'Lower limb', toes: 'Lower limb',
};
const JOINT_NAME = {
  neck: 'Neck', head: 'Head', spine: 'Spine', shoulder_girdle: 'Shoulder girdle', shoulder: 'Shoulder', elbow: 'Elbow', radio_ulnar: 'Forearm',
  wrist: 'Wrist', fingers: 'Fingers', thumb: 'Thumb', hip: 'Hip', knee: 'Knee', ankle: 'Ankle', subtalar: 'Foot (subtalar)', toes: 'Toes',
};
// (OPPOSITE, the movement that undoes each one, and SIDED, the movements that go to one side,
// come from movements.js)
const TRUNK_JOINTS = new Set(['spine', 'neck', 'head']);
// The sides a movement can fire on. A limb's movements: the left, the right or both. The trunk's
// (the spine, the neck, the head) are one movement of the midline: flexion and extension only both,
// lateral flexion and rotation only to the left or the right (both at once would cancel out).
const ALL_SIDES = ['left', 'both', 'right'];
function sidesFor(mv) {
  if (!mv || !TRUNK_JOINTS.has(mv.joint)) return ALL_SIDES;
  return SIDED.has(mv.movement) ? ['left', 'right'] : ['both'];
}

const TINT = {
  prime: { emissive: 0x7a0a00, color: [1, 1, 1] },
  helper: { emissive: 0x7a4a00, color: [1, 1, 1] },
  length: { emissive: 0x0a2f80, color: [0.25, 0.55, 1.0] },
};

const ICON = {
  eye: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  eyeoff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4M6.6 6.6A17 17 0 0 0 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6"/></svg>',
  play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l13-7.5z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4.5" width="4" height="15" rx="1"/><rect x="14" y="4.5" width="4" height="15" rx="1"/></svg>',
  target: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2.5"/><path d="M12 1v3M12 20v3M1 12h3M20 12h3"/></svg>',
  chevL: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m15 6-6 6 6 6"/></svg>',
  chevR: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m9 6 6 6-6 6"/></svg>',
  expand: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>',
  shrink: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/></svg>',
  moon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>',
  sun: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
};

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const base = (id) => id.split('.')[0];
const $ = (id) => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem(`mav.${k}`); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(`mav.${k}`, JSON.stringify(v)); } catch { /* private mode */ } },
};

export function createUI({ player, movements, table, flyTo, bodyCentre, view }) {
  // (view: what the shell may do to the camera and the model, main.js's viewApi)
  const app = $('app');
  const el = {
    panel: $('panel'), browse: $('browse'), tree: $('tree'), detail: $('detail'), tabs: $('browse-tabs'),
    search: $('search'), searchInput: $('search-input'), results: $('search-results'),
    transport: $('transport'), play: $('tp-play'), tpName: $('tp-name'), tpReadout: $('tp-readout'),
    scrub: $('tp-scrub'), from: $('tp-from'), to: $('tp-to'), sides: $('tp-sides'), speed: $('tp-speed'), reset: $('tp-reset'),
    legend: $('legend'), loadLine: $('load-line'), boneChip: $('bone-chip'),
  };

  // ---------- state ----------
  const all = [];                       // loaded muscles (static-muscles.js records)
  const byId = new Map();
  const shown = new Map();              // muscle id -> shown
  const openRegions = new Set(store.get('openRegions', []));
  const state = {
    tab: 'muscles',
    page: null,                         // { kind: 'muscle' | 'action', id }
    history: [],                        // the pages reached from inside the detail, for Back
    closed: false,                      // the detail closed (Back from the top: "All muscles", "All actions")
    action: null,                       // the movement in the playback bar (the one chosen, or none)
    which: 'right',                     // the side or sides that fire (one the action allows)
    pick: 'right',                      // the side last chosen under Fire
    single: 'right',                    // the one side last chosen (for movements that need one)
    playing: false, phase: 'idle', p: 0,
    resume: null,                       // { t0, p0 } while carrying on after a pause
    focus: null,                        // { kind: 'muscle' | 'action', id } in focus (the rest faded)
    layers: { onlyAction: false, colour: true, grid: false },
    pane: 'browse',                     // which pane shows when the panel has room for one
  };
  for (const k of Object.keys(state.layers)) {
    const v = store.get('layers', {})[k];
    if (typeof v === 'boolean') state.layers[k] = v;
  }
  const actionHidden = new Set();       // muscles hidden from the action detail (until the action changes)
  const firing = () => (state.which === 'both' ? ['right', 'left'] : [state.which]);
  const movementById = new Map(movements.map((mv) => [mv.id, mv]));
  const labelOf = (id) => (byId.get(id) || {}).label || (table.muscles[id] || {}).label || id.replace(/_/g, ' ');
  const partLabel = (id, part) => {
    const p = ((table.muscles[id] || {}).parts || {})[part];
    return p ? p.label : part.replace(/_/g, ' ');
  };

  // ---------- roles: who works in a movement, and who lengthens ----------
  function opposite(mv) {
    if (SIDED.has(mv.movement)) return mv;
    const o = OPPOSITE[mv.movement];
    return o ? movementById.get(`${mv.joint}.${o}`) || null : null;
  }

  // muscle id -> { prime: [parts], helper: [parts] } for a movement ('' is the whole muscle)
  function membersOf(mv) {
    const out = new Map();
    const add = (list, role) => {
      for (const m of list) {
        const [b, part] = m.split('.');
        if (!out.has(b)) out.set(b, { prime: [], helper: [] });
        out.get(b)[role].push(part || '');
      }
    };
    add(mv.prime, 'prime');
    add(mv.assist, 'helper');
    return out;
  }

  // the muscles that lengthen in a movement: those of its opposite, less the ones working in it
  function lengtheningOf(mv) {
    const opp = opposite(mv);
    if (!opp || opp === mv) return [];
    const working = membersOf(mv);
    return [...membersOf(opp).keys()].filter((id) => !working.has(id));
  }

  // "id|side" -> 'prime' | 'helper' | 'length', for the colour coding
  function rolesFor(mv, sides) {
    const roles = new Map();
    const trunk = TRUNK_JOINTS.has(mv.joint);
    const toward = sides.length === 1 && sides[0] === 'left' ? 'left' : 'right';
    const away = toward === 'left' ? 'right' : 'left';
    const works = (m, id, s, tw) => (trunk ? spineSideWorks(m, id, s, tw) : sides.includes(s));
    const members = membersOf(mv);
    for (const m of all) {
      const mem = members.get(m.id);
      for (const s of Object.keys(m.sides)) {
        if (mem && works(mv, m.id, s, toward)) roles.set(`${m.id}|${s}`, mem.prime.length ? 'prime' : 'helper');
      }
    }
    const opp = opposite(mv);
    if (opp) {
      const oppMembers = membersOf(opp);
      for (const m of all) {
        if (!oppMembers.has(m.id)) continue;
        for (const s of Object.keys(m.sides)) {
          const key = `${m.id}|${s}`;
          if (roles.has(key)) continue;
          const len = opp === mv ? spineSideWorks(mv, m.id, s, away) : works(opp, m.id, s, toward);
          if (len) roles.set(key, 'length');
        }
      }
    }
    return roles;
  }

  // ---------- muscles: visibility, layers, colour ----------
  const tinted = new Map();   // mesh -> its shared material
  function tintMesh(mesh, role) {
    if (!role) {
      if (tinted.has(mesh)) { mesh.material.dispose(); mesh.material = tinted.get(mesh); tinted.delete(mesh); }
      return;
    }
    if (!tinted.has(mesh)) { tinted.set(mesh, mesh.material); mesh.material = mesh.material.clone(); }
    const t = TINT[role];
    mesh.material.emissive.setHex(t.emissive);
    mesh.material.color.setRGB(...t.color);
  }

  // While an action's joint is in focus, the muscles that take no part in it are drawn faint
  // (one shared see-through material for each of the model's own).
  const faded = new Map();    // mesh -> the material it had
  const faint = new Map();    // material -> its see-through copy
  function fadeMesh(mesh, on) {
    if (on && !faded.has(mesh)) {
      const mat = mesh.material;
      if (!faint.has(mat)) {
        const f = mat.clone();
        f.transparent = true; f.opacity = 0.07; f.depthWrite = false;
        faint.set(mat, f);
      }
      faded.set(mesh, mat);
      mesh.material = faint.get(mat);
    } else if (!on && faded.has(mesh)) {
      mesh.material = faded.get(mesh);
      faded.delete(mesh);
    }
  }

  // Layer 1 holds every muscle, layer 4 those of the action (main.js shows one of them).
  let roles = new Map();
  function refreshMuscles() {
    const mv = state.action;
    roles = mv ? rolesFor(mv, firing()) : new Map();
    const f = state.focus;
    const focusing = !!(mv && f && f.kind === 'action' && f.id === mv.id);
    // a muscle in focus: only it stays (on the sides it was framed on), every other muscle and bone fades
    const fm = f && f.kind === 'muscle' ? byId.get(f.id) : null;
    const keep = fm ? focusSides(fm) : null;
    for (const m of all) {
      for (const [s, side] of Object.entries(m.sides)) {
        const role = roles.get(`${m.id}|${s}`) || null;
        for (const mesh of side.meshes) {
          fadeMesh(mesh, false);
          tintMesh(mesh, state.layers.colour ? role : null);
          if (focusing && !role) fadeMesh(mesh, true);
          if (fm && !(m === fm && keep.includes(s))) fadeMesh(mesh, true);
          if (role) mesh.layers.enable(4); else mesh.layers.disable(4);
        }
      }
    }
    view.setLayers({ only: state.layers.onlyAction && mv ? 4 : 1 });
    view.fadeBones(focusing ? mv : fm ? 'all' : null, firing());
    view.setGrid(state.layers.grid);
    el.legend.hidden = !mv || !state.layers.colour;
    el.legend.querySelector('[data-role="length"]').hidden = !mv || ![...roles.values()].includes('length');
  }

  // a muscle is drawn when it is shown (Browse, the muscle detail) and not hidden from the action
  const visible = (id) => shown.get(id) !== false && !actionHidden.has(id);
  function applyShown(id) {
    const m = byId.get(id);
    if (!m) return;
    const on = visible(id);
    for (const side of Object.values(m.sides)) side.group.visible = on;
  }
  function setShown(id, on) {
    if (!byId.has(id)) return;
    shown.set(id, on);
    applyShown(id);
  }
  const eyeState = (ids) => {
    const n = ids.filter((id) => shown.get(id) !== false).length;
    return n === 0 ? 'off' : n === ids.length ? 'on' : 'mixed';
  };
  const eyeBtn = (stateName, attrs, label) => `<button class="eye ${stateName}" ${attrs} aria-label="${esc(label)}" aria-pressed="${stateName !== 'off'}" title="${esc(label)}">${stateName === 'off' ? ICON.eyeoff : ICON.eye}</button>`;

  // ---------- Browse ----------
  function musclesByRegion() {
    const out = new Map(REGIONS.map((r) => [r, new Map()]));
    for (const m of all) {
      if (!out.has(m.region)) out.set(m.region, new Map());
      const groups = out.get(m.region);
      if (!groups.has(m.group)) groups.set(m.group, []);
      groups.get(m.group).push(m);
    }
    return out;
  }

  function actionsByRegion() {
    const out = new Map(REGIONS.map((r) => [r, new Map()]));
    for (const mv of movements) {
      const r = JOINT_REGION[mv.joint] || 'Trunk';
      const groups = out.get(r);
      const g = JOINT_NAME[mv.joint] || mv.joint;
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(mv);
    }
    return out;
  }

  function renderBrowse() {
    const scroll = el.tree.scrollTop;
    el.tabs.querySelectorAll('button').forEach((b) => {
      const on = b.dataset.tab === state.tab;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', String(on));
    });
    $('count-muscles').textContent = all.length;
    $('count-actions').textContent = movements.length;
    let html = '';
    const muscles = state.tab === 'muscles';
    const regions = muscles ? musclesByRegion() : actionsByRegion();
    for (const [region, groups] of regions) {
      const items = [...groups.values()].flat();
      if (!items.length) continue;
      const key = `${state.tab}:${region}`;
      const open = openRegions.has(key);
      const ids = muscles ? items.map((m) => m.id) : null;
      html += `<div class="reg-row">
        <button class="reg" data-region="${esc(key)}" aria-expanded="${open}"><span class="chev">${open ? '▾' : '▸'}</span><span class="reg-name">${esc(region)}</span><span class="count">${items.length}</span></button>
        ${muscles ? eyeBtn(eyeState(ids), `data-eye-region="${esc(region)}"`, `Show or hide the ${region.toLowerCase()}`) : ''}
      </div>`;
      if (!open) continue;
      for (const [group, list] of groups) {
        html += `<div class="grp"><span>${esc(group)}</span>${muscles ? eyeBtn(eyeState(list.map((m) => m.id)), `data-eye-group="${esc(region)}|${esc(group)}"`, `Show or hide ${group.toLowerCase()}`) : ''}</div>`;
        for (const it of list) {
          if (muscles) {
            const sel = state.page && state.page.kind === 'muscle' && state.page.id === it.id;
            const still = !(it.movements && it.movements.length);
            html += `<div class="row ${sel ? 'sel' : ''} ${still ? 'dim' : ''}">
              <button class="row-name" data-open-muscle="${it.id}" ${it.gray ? `title="${esc(it.gray)} in Gray's Anatomy"` : ''}>${esc(it.label)}</button>
              ${eyeBtn(shown.get(it.id) === false ? 'off' : 'on', `data-eye-muscle="${it.id}"`, `Show or hide the ${it.label.toLowerCase()}`)}
            </div>`;
          } else {
            const sel = state.page && state.page.kind === 'action' && state.page.id === it.id;
            html += `<div class="row ${sel ? 'sel' : ''}"><button class="row-name" data-open-action="${it.id}">${esc(it.label)}</button></div>`;
          }
        }
      }
    }
    el.tree.innerHTML = html || '<p class="empty">Loading muscles…</p>';
    el.tree.scrollTop = scroll;
  }

  el.tabs.addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (!b) return;
    state.tab = b.dataset.tab;
    renderBrowse();
  });

  el.tree.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.region) {
      const k = t.dataset.region;
      if (openRegions.has(k)) openRegions.delete(k); else openRegions.add(k);
      store.set('openRegions', [...openRegions]);
      renderBrowse();
    } else if (t.dataset.openMuscle) {
      open({ kind: 'muscle', id: t.dataset.openMuscle }, { from: 'list' });
    } else if (t.dataset.openAction) {
      open({ kind: 'action', id: t.dataset.openAction }, { from: 'list' });
    } else if (t.dataset.eyeMuscle) {
      const id = t.dataset.eyeMuscle;
      setShown(id, shown.get(id) === false);
      renderBrowse(); renderDetail();
    } else if (t.dataset.eyeRegion || t.dataset.eyeGroup) {
      let ids;
      if (t.dataset.eyeRegion) ids = all.filter((m) => m.region === t.dataset.eyeRegion).map((m) => m.id);
      else {
        const [r, g] = t.dataset.eyeGroup.split('|');
        ids = all.filter((m) => m.region === r && m.group === g).map((m) => m.id);
      }
      const on = eyeState(ids) !== 'on';
      ids.forEach((id) => setShown(id, on));
      renderBrowse(); renderDetail();
    }
  });

  // ---------- detail ----------
  // Open a muscle or an action. `from` says where it was picked:
  //   'detail' a link in the detail: Back returns to the page it was picked on;
  //   'list'   Browse, search or the model: the way back starts again (Back goes to "All muscles"
  //            or "All actions");
  //   'back'   Back itself.
  // Leaving a page ends its focus. Opening a muscle leaves the action that was chosen (the playback
  // bar then reads "No action chosen"); opening an action chooses it.
  function open(page, { from = 'detail', scroll = true } = {}) {
    const same = !!(state.page && state.page.kind === page.kind && state.page.id === page.id);
    if (from === 'list') state.history = [];
    else if (from === 'detail' && state.page && !same) {
      state.history.push(state.page);
      if (state.history.length > 50) state.history.shift();
    }
    if (!same) state.focus = null;
    state.page = page;
    state.closed = false;
    state.pane = 'detail';
    if (detailMin) setDetailMin(false);
    else applySplit();
    if (page.kind === 'action') setAction(movementById.get(page.id) || null);
    else if (!same) setAction(null);
    refreshMuscles();
    renderDetail();
    renderBrowse();
    applyPane();
    if (scroll) el.detail.scrollTop = 0;
    if (app.classList.contains('phone') && sheet.state === 'peek') setSheet('half');
  }

  // Back steps along the pages reached from inside the detail; from the top ("All muscles", "All
  // actions") it closes the detail: the muscle or action is left, the way back is cleared and any
  // focus ends. (Minimising, from the tab on the detail's edge, keeps all of that.)
  function back() {
    const prev = state.history.pop();
    if (prev) open(prev, { from: 'back' });
    else closeDetail();
  }

  function closeDetail() {
    state.page = null;
    state.history = [];
    state.focus = null;
    state.closed = true;
    state.pane = 'browse';
    detailMin = false;
    setAction(null);
    refreshMuscles();
    renderDetail();
    renderBrowse();
    applySplit();
    applyPane();
  }

  const chev = ICON.chevR;
  const pageTitle = (p) => (p.kind === 'muscle' ? labelOf(p.id) : (movementById.get(p.id) || {}).label || p.id);

  function crumbs() {
    const prev = state.history[state.history.length - 1];
    const label = prev ? pageTitle(prev) : state.tab === 'muscles' ? 'All muscles' : 'All actions';
    return `<div class="crumbs"><button class="back" data-back>${ICON.chevL}<span>${esc(label)}</span></button></div>`;
  }

  function notesOf(id) {
    const t = table.muscles[id];
    if (!t) return [];
    const out = [];
    if (t.note) out.push({ who: '', text: t.note });
    for (const [, p] of Object.entries(t.parts || {})) if (p.note) out.push({ who: p.label, text: p.note });
    return out;
  }

  function tableActions(id) {
    const t = table.muscles[id];
    if (!t) return { primary: [], secondary: [] };
    const out = { primary: [...(t.primary || [])], secondary: [...(t.secondary || [])] };
    for (const p of Object.values(t.parts || {})) {
      for (const a of p.primary || []) if (!out.primary.includes(a)) out.primary.push(a);
      for (const a of p.secondary || []) if (!out.secondary.includes(a)) out.secondary.push(a);
    }
    return out;
  }

  function muscleDetail(id) {
    const m = byId.get(id);
    const t = table.muscles[id] || {};
    const mvs = (m && m.movements) || movements.filter((mv) => membersOf(mv).has(id));
    const lengthens = movements.filter((mv) => !SIDED.has(mv.movement) && lengtheningOf(mv).includes(id));
    const isShown = visible(id);
    const focused = !!(state.focus && state.focus.kind === 'muscle' && state.focus.id === id);
    let html = crumbs();
    html += `<div class="kicker">Muscle${m ? ` · ${esc(m.region)}` : ''}</div>
      <h2 class="title">${esc(labelOf(id))}</h2>
      <div class="subtitle">${m ? esc(m.group) : ''}${m && m.gray ? ` · Gray's Anatomy: ${esc(m.gray)}` : ''}</div>
      <div class="actions-bar">
        <button class="btn ${isShown ? '' : 'off'}" data-toggle-shown ${m ? '' : 'disabled'}>${isShown ? ICON.eye : ICON.eyeoff}${isShown ? 'Shown' : 'Hidden'}</button>
        <button class="btn ${focused ? 'on' : ''}" data-focus aria-pressed="${focused}" ${m ? '' : 'disabled'} title="Frame the ${esc(labelOf(id).toLowerCase())} and fade everything else (F)">${ICON.target}Focus</button>
      </div>`;
    if (mvs.length) {
      html += `<section class="section"><h3>Actions <span class="c">${mvs.length}</span></h3><div class="list">`;
      for (const mv of mvs) {
        const mem = membersOf(mv).get(id) || { prime: [], helper: [] };
        const prime = roleOf(mv, id) === 'prime mover';
        const parts = (prime ? mem.prime : mem.helper).filter(Boolean).map((p) => partLabel(id, p));
        const cur = state.action === mv;
        html += `<div class="li ${cur ? 'on' : ''}">
          <button class="li-main" data-open-action="${mv.id}"><span class="name">${esc(mv.label)}</span><span class="badge ${prime ? 'prime' : 'helper'}">${prime ? 'Prime mover' : 'Helper'}</span>${parts.length ? `<span class="meta">${esc(parts.join(', '))}</span>` : ''}</button>
          <button class="play" data-play="${mv.id}" aria-label="${cur && state.playing ? 'Pause' : 'Play'} ${esc(mv.label)}">${cur && state.playing ? ICON.pause : ICON.play}</button>
          <span class="go">${chev}</span>
        </div>`;
      }
      html += '</div></section>';
    } else {
      const ta = tableActions(id);
      html += `<section class="section"><h3>Actions</h3><div class="note">No animated movement uses this muscle yet${t.later ? ` (planned: ${esc(t.later)})` : ''}.${ta.primary.length ? `<br><b>Primary in the table:</b> ${esc(ta.primary.join(', '))}.` : ''}${ta.secondary.length ? `<br><b>Secondary:</b> ${esc(ta.secondary.join(', '))}.` : ''}</div></section>`;
    }
    if (lengthens.length) {
      html += `<section class="section"><h3>Lengthens during <span class="c">${lengthens.length}</span></h3><div class="list">`;
      for (const mv of lengthens) {
        html += `<div class="li ${state.action === mv ? 'on' : ''}"><button class="li-main" data-open-action="${mv.id}"><span class="name">${esc(mv.label)}</span><span class="badge length">Lengthening</span></button><span class="go">${chev}</span></div>`;
      }
      html += '</div></section>';
    }
    const notes = notesOf(id);
    if (notes.length) {
      html += `<section class="section"><h3>Table notes</h3><div class="note">${notes.map((n) => `<p>${n.who ? `<b>${esc(n.who)}:</b> ` : ''}${esc(n.text)}</p>`).join('')}</div></section>`;
    }
    return html;
  }

  // the eye on a muscle of the action, and on each of its groups (prime movers, helpers, lengthening)
  const actEye = (mid) => (byId.has(mid)
    ? eyeBtn(visible(mid) ? 'on' : 'off', `data-eye-act="${mid}"`, `Show or hide the ${labelOf(mid).toLowerCase()}`)
    : '<span class="eye-gap"></span>');
  const groupEye = (ids, role, label) => {
    const have = ids.filter((id) => byId.has(id));
    if (!have.length) return '';
    const n = have.filter(visible).length;
    return eyeBtn(n === 0 ? 'off' : n === have.length ? 'on' : 'mixed', `data-eye-act-group="${role}"`, `Show or hide the ${label}`);
  };
  function memberList(entries, role) {
    return entries.map(([mid, mem]) => {
      const parts = mem[role === 'prime' ? 'prime' : 'helper'].filter(Boolean).map((p) => partLabel(mid, p));
      const sel = state.page && state.page.kind === 'muscle' && state.page.id === mid;
      return `<div class="li ${sel ? 'on' : ''} ${visible(mid) ? '' : 'hid'}"><button class="li-main" data-open-muscle="${mid}"><span class="name">${esc(labelOf(mid))}</span>${parts.length ? `<span class="meta">${esc(parts.join(', '))}</span>` : ''}</button>${actEye(mid)}<span class="go">${chev}</span></div>`;
    }).join('');
  }
  // the muscle ids of each group of an action
  function actionGroups(mv) {
    const members = [...membersOf(mv).entries()];
    return {
      prime: members.filter(([, m]) => m.prime.length),
      helper: members.filter(([, m]) => !m.prime.length && m.helper.length),
      length: lengtheningOf(mv),
    };
  }

  function actionDetail(id) {
    const mv = movementById.get(id);
    if (!mv) return crumbs();
    const g = actionGroups(mv);
    const prime = g.prime, helpers = g.helper, length = g.length;
    const r = mv.range;
    const cur = state.action === mv;
    const focused = cur && !!state.focus && state.focus.kind === 'action' && state.focus.id === mv.id;
    const [a, b] = rangeEnds(mv, true);
    let html = crumbs();
    html += `<div class="kicker">Action · ${esc(JOINT_NAME[mv.joint] || mv.joint)}</div>
      <h2 class="title">${esc(mv.label)}</h2>
      <div class="actions-bar">
        <button class="btn primary" data-play="${mv.id}">${cur && state.playing ? ICON.pause : ICON.play}${cur && state.playing ? 'Pause' : 'Play'}</button>
        <button class="btn ${focused ? 'on' : ''}" data-focus-action="${mv.id}" aria-pressed="${focused}" title="Frame the ${esc((JOINT_NAME[mv.joint] || mv.joint).toLowerCase())} and fade what takes no part (F)">${ICON.target}Focus</button>
      </div>
      <div class="stats">
        <div><span class="v">${esc(a)} → ${esc(b)}${r.approx ? '*' : ''}</span><span class="k">Range played${r.approx ? ' (approx.)' : ''}</span></div>
        <div><span class="v">${prime.length}</span><span class="k">Prime movers</span></div>
        <div><span class="v">${helpers.length}</span><span class="k">Helpers</span></div>
        ${length.length ? `<div><span class="v">${length.length}</span><span class="k">Lengthening</span></div>` : ''}
      </div>
      <div class="cols">
        <section class="section"><h3><i class="dot prime"></i>Prime movers${groupEye(prime.map(([id]) => id), 'prime', 'prime movers')}</h3><div class="list">${memberList(prime, 'prime')}</div></section>
        ${helpers.length ? `<section class="section"><h3><i class="dot helper"></i>Helpers${groupEye(helpers.map(([id]) => id), 'helper', 'helpers')}</h3><div class="list">${memberList(helpers, 'helper')}</div></section>` : ''}
      </div>`;
    if (length.length) {
      html += `<section class="section"><h3><i class="dot length"></i>Lengthening${groupEye(length, 'length', 'lengthening muscles')}</h3><div class="list">${length.map((mid) => {
        const sel = state.page && state.page.kind === 'muscle' && state.page.id === mid;
        return `<div class="li ${sel ? 'on' : ''} ${visible(mid) ? '' : 'hid'}"><button class="li-main" data-open-muscle="${mid}"><span class="name">${esc(labelOf(mid))}</span></button>${actEye(mid)}<span class="go">${chev}</span></div>`;
      }).join('')}</div></section>`;
    } else if (SIDED.has(mv.movement)) {
      html += '<section class="section"><h3><i class="dot length"></i>Lengthening</h3><div class="note">The same muscles of the other side lengthen.</div></section>';
    }
    const played = mv.whole
      ? `The whole range, once: from ${a} to ${b}${SIDED.has(mv.movement) ? ' (toward the side chosen under Fire)' : ''}.`
      : `From ${a} to ${b}, once.`;
    html += `<section class="section"><h3>How it is played</h3><div class="note"><p><b>Played:</b> ${esc(played)}</p><p><b>Table range:</b> ${esc(spanOf(mv))}</p>${mv.note ? `<p><b>Table note:</b> ${esc(mv.note)}</p>` : ''}</div></section>`;
    return html;
  }

  function emptyDetail() {
    return `<div class="empty-detail">
      <h2 class="title">Explore muscle actions</h2>
      <p>Pick a muscle to see what it does, or an action to see which muscles do it. Search finds both: press <span class="kbd">/</span> to start typing.</p>
      <p>Click a muscle on the model to open it, too.</p>
    </div>`;
  }

  function renderDetail() {
    const p = state.page;
    el.detail.innerHTML = !p ? emptyDetail() : p.kind === 'muscle' ? muscleDetail(p.id) : actionDetail(p.id);
    $('detail-collapse').hidden = !p;
  }

  el.detail.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t || t.disabled) return;
    if (t.dataset.back !== undefined) back();
    else if (t.dataset.openAction) open({ kind: 'action', id: t.dataset.openAction });
    else if (t.dataset.openMuscle) open({ kind: 'muscle', id: t.dataset.openMuscle });
    else if (t.dataset.play) {
      const mv = movementById.get(t.dataset.play);
      if (state.action === mv && state.playing) pause();
      else { setAction(mv); play(); }
    } else if (t.dataset.focus !== undefined) focus();
    else if (t.dataset.focusAction) focusAction(movementById.get(t.dataset.focusAction));
    else if (t.dataset.toggleShown !== undefined) {
      const id = state.page.id;
      if (visible(id)) setShown(id, false);
      else { actionHidden.delete(id); setShown(id, true); }
      renderDetail(); renderBrowse();
    } else if (t.dataset.eyeAct) {
      const id = t.dataset.eyeAct;
      if (visible(id)) actionHidden.add(id);
      else { actionHidden.delete(id); if (shown.get(id) === false) shown.set(id, true); }
      applyShown(id);
      renderDetail(); renderBrowse();
    } else if (t.dataset.eyeActGroup) {
      const mv = movementById.get(state.page.id);
      if (!mv) return;
      const g = actionGroups(mv);
      const ids = (t.dataset.eyeActGroup === 'length' ? g.length : g[t.dataset.eyeActGroup].map(([id]) => id)).filter((id) => byId.has(id));
      const hide = ids.every(visible);
      for (const id of ids) {
        if (hide) actionHidden.add(id);
        else { actionHidden.delete(id); if (shown.get(id) === false) shown.set(id, true); }
        applyShown(id);
      }
      renderDetail(); renderBrowse();
    }
  });

  // The span the note gives each movement (how the movement is played), as the old panel gave it.
  function spanOf(mv) {
    const r = mv.range;
    const span = mv.span ? mv.span : mv.joint === 'radio_ulnar'
      ? 'Elbow bent to 90°; the forearm turns the whole way, from full supination to full pronation or back (90° each side of mid-way).'
      : mv.joint === 'wrist'
        ? `${r.from}° to ${r.to}°${r.approx ? ' (approximate)' : ''}, from a straight wrist, the forearm in the anatomical position (palm forward).${mv.movement === 'flexion' || mv.movement === 'extension' ? ' The relaxed fingers curl a little as the wrist extends and open as it flexes (tenodesis).' : ''}`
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
                    ? `${r.from}° to ${r.to}°${r.approx ? ' (approximate)' : ''} from neutral (the sole at right angles to the leg); the foot turns as one piece at the ankle joint, the knee nearly straight. As it points down the sole turns a little inward at the subtalar joint (up to 5°), as it comes up a little outward (up to 3°), and the toes lift up to 10° at the end of dorsiflexion.`
                    : mv.joint === 'subtalar'
                      ? `${r.from}° to ${r.to}°${r.approx ? ' (approximate)' : ''} about the subtalar joint's axis, from the rest pose (the sole flat); the foot below the talus turns as one piece, the ankle as the skeleton stands.`
                      : mv.joint === 'toes'
                        ? `${r.from}° to ${r.to}°${r.approx ? ' (approximate)' : ''} at the MTP joints (where the toes meet the foot), all five toes together, from the rest pose (the toes flat); the toes' other joints stay still.`
                        : `${r.from}° to ${r.to}°${r.approx ? ' (approximate)' : ''}.`;
    return span;
  }
  // "the middle joints (PIP) through 100° and the end joints (DIP) through 90°", from the table
  function fingerJoints(mv) {
    const J = mv.joints || {};
    const name = { PIP: 'the middle joints (PIP)', DIP: 'the end joints (DIP)' };
    return Object.keys(name).filter((j) => J[j] !== undefined).map((j) => `${name[j]} through ${J[j]}°`).join(' and ');
  }

  // ---------- playback ----------
  const SWEEP = 3.2;   // seconds for a sweep at normal speed (as in the player)
  function setAction(mv) {
    if (state.action !== mv) {
      state.action = mv;
      state.playing = false; state.resume = null;
      // a new action (or none): the muscles hidden from the last one show again, and its focus ends
      if (state.focus && state.focus.kind === 'action') state.focus = null;
      const was = [...actionHidden];
      actionHidden.clear();
      was.forEach(applyShown);
      // the playback bar starts again with it: the body goes back to rest and the slider to its start
      if (player.busy) player.reset();
      state.p = 0;
      el.scrub.value = 0;
      el.scrub.style.setProperty('--p', '0%');
      fitSide();
    }
    renderTransport();
    refreshMuscles();
  }

  // the side that fires: the one last chosen, if the action allows it; Both otherwise, or (for a
  // movement to one side) the one side last chosen
  function fitSide() {
    const ok = sidesFor(state.action);
    state.which = ok.includes(state.pick) ? state.pick : ok.includes('both') ? 'both' : state.single;
  }
  function chooseSide(side) {
    state.pick = side;
    if (side !== 'both') state.single = side;
    const was = state.which;
    fitSide();
    return state.which !== was;
  }

  function play() {
    const mv = state.action;
    if (!mv) return;
    if (state.phase === 'hold' && state.p > 0.001 && state.p < 0.999 && !state.playing) {
      // carry on from where it was paused
      state.resume = { t0: performance.now(), p0: state.p };
    } else {
      state.resume = null;
      player.play(mv, firing());
    }
    state.playing = true;
    renderTransport(); renderDetail();
  }

  function pause() {
    const mv = state.action;
    if (!mv) return;
    state.resume = null;
    state.playing = false;
    player.scrub(mv, firing(), state.p);
    renderTransport(); renderDetail();
  }

  // called every frame by main.js, to carry on a resumed sweep
  function tick(now) {
    if (!state.resume || !state.action) return;
    const speed = Number(el.speed.value);
    const p = Math.min(1, state.resume.p0 + ((now - state.resume.t0) / 1000) * speed / SWEEP);
    player.scrub(state.action, firing(), p);
    if (p >= 1) { state.resume = null; state.playing = false; renderTransport(); renderDetail(); }
  }

  // The two ends of the sweep, as the scrub slider and the detail name them: "50° extension" and
  // "180° flexion"; the side for the movements that go to one side; long names in words ("long").
  function rangeEnds(mv, long = false) {
    if (mv.joint === 'radio_ulnar') return mv.movement === 'pronation' ? ['Supinated', 'Pronated'] : ['Pronated', 'Supinated'];
    const { from, to } = mv.ends;
    const say = (e) => `${e.value}${e.unit}${e.word ? ` ${e.word}` : ''}`;
    if (SIDED.has(mv.movement)) {
      const toward = state.which === 'left' ? 'left' : 'right';
      const away = toward === 'left' ? 'right' : 'left';
      return [`${to.value}${to.unit} ${long ? 'to the ' : ''}${away}`, `${to.value}${to.unit} ${long ? 'to the ' : ''}${toward}`];
    }
    return [say(from), say(to)];
  }

  function renderTransport() {
    const mv = state.action;
    el.transport.classList.toggle('empty', !mv);
    el.tpName.textContent = mv ? mv.label : 'No action chosen';
    if (!mv) el.tpReadout.textContent = 'Pick an action to play it here';
    else if (state.phase === 'idle') el.tpReadout.textContent = `Press play, or drag the slider · ${state.which === 'both' ? 'both sides' : `${state.which} side`}`;
    el.play.innerHTML = state.playing ? ICON.pause : ICON.play;
    el.play.setAttribute('aria-label', state.playing ? 'Pause' : 'Play');
    el.play.disabled = !mv;
    el.scrub.disabled = !mv;
    const [a, b] = mv ? rangeEnds(mv) : ['', ''];
    el.from.textContent = a; el.to.textContent = b;
    const ok = sidesFor(mv);
    el.sides.querySelectorAll('button').forEach((x) => {
      const on = x.dataset.side === state.which;
      const can = ok.includes(x.dataset.side);
      x.classList.toggle('on', on);
      x.setAttribute('aria-pressed', String(on));
      x.disabled = !can;
      x.title = can ? x.dataset.title : x.dataset.side === 'both'
        ? `${mv.label} goes to one side: choose left or right`
        : `${mv.label} is one movement of the midline: both sides`;
    });
  }

  el.play.addEventListener('click', () => (state.playing ? pause() : play()));
  el.scrub.addEventListener('input', () => {
    if (!state.action) return;
    state.resume = null;
    state.playing = false;
    player.scrub(state.action, firing(), el.scrub.value / 1000);
    renderTransport();
  });
  el.sides.querySelectorAll('button').forEach((x) => { x.dataset.title = x.title; });
  el.sides.addEventListener('click', (e) => {
    const b = e.target.closest('[data-side]');
    if (!b || b.disabled) return;
    chooseSide(b.dataset.side);
    renderTransport();
    refreshMuscles();
    renderDetail();
    // play the pose again on the new side(s)
    if (state.action && state.phase !== 'idle') {
      if (state.playing && !state.resume) player.play(state.action, firing());
      else player.scrub(state.action, firing(), state.p);
    }
  });
  el.speed.addEventListener('change', () => player.setSpeed(Number(el.speed.value)));
  el.reset.addEventListener('click', () => { state.resume = null; state.playing = false; player.reset(); renderTransport(); renderDetail(); });

  // called by the player whenever the pose changes
  function showProgress(info) {
    state.phase = info.phase;
    state.p = info.p;
    // (going home to rest, the slider is already back at its start)
    const p = info.phase === 'home' || info.phase === 'idle' ? 0 : info.p;
    if (document.activeElement !== el.scrub) el.scrub.value = Math.round(p * 1000);
    el.scrub.style.setProperty('--p', `${p * 100}%`);
    if (state.action) {
      el.tpReadout.textContent = info.phase === 'idle' ? 'At rest' : `${describePose(info.pose, info.rest, info.movement && info.movement.joint)} · ${state.which === 'both' ? 'both sides' : `${state.which} side`}`;
    }
    const playing = state.resume ? true : info.playing && info.phase !== 'home';
    if (info.phase === 'idle' || info.phase === 'hold') {
      if (!state.resume && state.playing) { state.playing = false; renderTransport(); renderDetail(); }
    } else if (playing !== state.playing && info.phase !== 'home') { state.playing = playing; renderTransport(); renderDetail(); }
  }

  // ---------- focus ----------
  // the sides of a muscle that focus frames: those under Fire (both for Both, or for a muscle of the midline)
  const focusSides = (m) => (state.which === 'both' || !m.sides[state.which] ? Object.keys(m.sides) : [state.which]);

  // Focus on the muscle that is open: frame the whole muscle, from the side of the body it lies on,
  // and fade every other muscle and bone. Pressing it again ends the focus; the camera stays put.
  function focus() {
    const id = state.page && state.page.kind === 'muscle' ? state.page.id : null;
    const m = id && byId.get(id);
    if (!m) return;
    if (state.focus && state.focus.kind === 'muscle' && state.focus.id === id) {
      state.focus = null;
      refreshMuscles(); renderDetail();
      return;
    }
    state.focus = { kind: 'muscle', id };
    const sides = focusSides(m);
    const box = new THREE.Box3();
    for (const s of sides) for (const p of m.sides[s].parts) {
      p.updateWorldMatrix(true, false);
      if (!p.geometry.boundingBox) p.geometry.computeBoundingBox();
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
    refreshMuscles(); renderDetail();
  }

  // Focus on an action: frame the joint where it happens (the side or sides under Fire) and fade
  // what takes no part in it. Pressing it again ends the focus; the camera stays where it is.
  function focusAction(mv) {
    if (!mv) return;
    if (state.action !== mv) setAction(mv);
    if (state.focus && state.focus.kind === 'action' && state.focus.id === mv.id) state.focus = null;
    else {
      state.focus = { kind: 'action', id: mv.id };
      view.frameJoint(mv, firing());
    }
    refreshMuscles();
    renderDetail();
  }

  // ---------- search: one box for muscles and actions ----------
  let hits = [];
  let active = 0;
  function score(text, q) {
    const t = text.toLowerCase();
    if (t === q) return 100;
    if (t.startsWith(q)) return 80;
    if (t.split(/[\s(),-]+/).some((w) => w.startsWith(q))) return 60;
    if (t.includes(q)) return 40;
    return 0;
  }
  function find(qRaw) {
    const q = qRaw.trim().toLowerCase();
    if (!q) return [];
    const words = q.split(/\s+/);
    const match = (texts) => {
      let total = 0;
      for (const w of words) {
        const s = Math.max(...texts.map((x) => score(x, w)));
        if (!s) return 0;
        total += s;
      }
      return total + (score(texts[0], q) ? 30 : 0);
    };
    const out = [];
    for (const mv of movements) {
      const s = match([mv.label, JOINT_NAME[mv.joint] || '', mv.movement]);
      if (s) out.push({ kind: 'action', id: mv.id, label: mv.label, sub: `${JOINT_NAME[mv.joint] || ''} · ${rangeEnds(mv).join('–')}`, s });
    }
    const seen = new Set();
    for (const m of all) {
      seen.add(m.id);
      const s = match([m.label, m.gray || '', m.region || '']);
      if (s) out.push({ kind: 'muscle', id: m.id, label: m.label, sub: m.region, s });
    }
    for (const [id, t] of Object.entries(table.muscles)) {
      if (seen.has(id)) continue;
      const s = match([t.label]);
      if (s) out.push({ kind: 'muscle', id, label: t.label, sub: 'Loading…', s });
    }
    return out.sort((a, b) => b.s - a.s || a.label.localeCompare(b.label));
  }
  const highlight = (label, q) => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    let h = esc(label);
    for (const w of words) {
      const i = label.toLowerCase().indexOf(w);
      if (i >= 0) { h = `${esc(label.slice(0, i))}<mark>${esc(label.slice(i, i + w.length))}</mark>${esc(label.slice(i + w.length))}`; break; }
    }
    return h;
  };
  function renderResults() {
    const q = el.searchInput.value;
    hits = find(q);
    const actions = hits.filter((h) => h.kind === 'action').slice(0, 6);
    const muscles = hits.filter((h) => h.kind === 'muscle').slice(0, 8);
    const shownHits = [...actions, ...muscles];
    if (!q.trim()) { el.results.hidden = true; el.searchInput.setAttribute('aria-expanded', 'false'); return; }
    active = Math.min(active, Math.max(0, shownHits.length - 1));
    let html = '';
    let i = 0;
    const row = (h) => `<button class="res ${i === active ? 'active' : ''}" role="option" id="res-${i}" aria-selected="${i === active}" data-i="${i++}"><span class="ic">${h.kind === 'action' ? 'A' : 'M'}</span><span class="res-name">${highlight(h.label, q)}</span><span class="sub">${esc(h.sub || '')}</span></button>`;
    if (actions.length) html += `<h6>Actions</h6>${actions.map(row).join('')}`;
    if (muscles.length) html += `<h6>Muscles</h6>${muscles.map(row).join('')}`;
    const more = hits.length - shownHits.length;
    html += shownHits.length ? `<div class="res-foot">↑↓ to move · Enter to open${more > 0 ? ` · ${more} more` : ''}</div>` : '<div class="res-foot">No muscle or action matches.</div>';
    el.results.innerHTML = html;
    el.results.hidden = false;
    el.searchInput.setAttribute('aria-expanded', 'true');
    el.searchInput.setAttribute('aria-activedescendant', shownHits.length ? `res-${active}` : '');
    hits = shownHits;
  }
  function choose(i) {
    const h = hits[i];
    if (!h) return;
    el.searchInput.value = '';
    el.results.hidden = true;
    el.searchInput.blur();
    open({ kind: h.kind, id: h.id }, { from: 'list' });
  }
  el.searchInput.addEventListener('input', () => { active = 0; renderResults(); });
  el.searchInput.addEventListener('focus', renderResults);
  el.searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { active = Math.min(hits.length - 1, active + 1); renderResults(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { active = Math.max(0, active - 1); renderResults(); e.preventDefault(); }
    else if (e.key === 'Enter') { choose(active); e.preventDefault(); }
    else if (e.key === 'Escape') { el.searchInput.value = ''; el.results.hidden = true; el.searchInput.blur(); }
  });
  el.results.addEventListener('pointerdown', (e) => e.preventDefault());   // keep focus in the box
  el.results.addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (b) choose(Number(b.dataset.i)); });
  el.searchInput.addEventListener('blur', () => { setTimeout(() => { el.results.hidden = true; }, 100); });

  // ---------- menus: layers, more, views (phone) ----------
  function closeMenus(except) {
    document.querySelectorAll('.menu').forEach((m) => { if (m !== except) m.hidden = true; });
    document.querySelectorAll('[data-menu]').forEach((b) => b.classList.toggle('on', except && b.dataset.menu === except.id));
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-menu]');
    if (b) {
      const m = $(b.dataset.menu);
      const opening = m.hidden;
      closeMenus(opening ? m : null);
      m.hidden = !opening;
      e.stopPropagation();
      return;
    }
    if (!e.target.closest('.menu')) closeMenus(null);
  });

  function renderLayers() {
    document.querySelectorAll('[data-layer]').forEach((b) => {
      const on = !!state.layers[b.dataset.layer];
      b.setAttribute('aria-checked', String(on));
      b.classList.toggle('on', on);
    });
  }
  $('layers-menu').addEventListener('click', (e) => {
    const b = e.target.closest('[data-layer]');
    if (!b) return;
    const k = b.dataset.layer;
    state.layers[k] = !state.layers[k];
    store.set('layers', state.layers);
    renderLayers();
    refreshMuscles();
  });

  const display = { fps: store.get('fps', false), pivots: false };
  function renderDisplay() {
    document.querySelectorAll('[data-display]').forEach((b) => {
      const on = display[b.dataset.display];
      b.setAttribute('aria-checked', String(on));
      b.classList.toggle('on', on);
    });
    view.setFps(display.fps);
    view.setPivots(display.pivots);
  }
  $('more-menu').addEventListener('click', (e) => {
    const b = e.target.closest('[data-display]');
    if (b) {
      display[b.dataset.display] = !display[b.dataset.display];
      if (b.dataset.display === 'fps') store.set('fps', display.fps);
      renderDisplay();
      return;
    }
    const d = e.target.closest('[data-dialog]');
    if (d) { closeMenus(null); $(d.dataset.dialog).showModal(); }
  });


  // ---------- theme ----------
  function setTheme(t) {
    document.documentElement.dataset.theme = t;
    store.set('theme', t);
    $('theme-btn').innerHTML = t === 'dark' ? ICON.sun : ICON.moon;
    $('theme-btn').setAttribute('aria-label', t === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
    view.setTheme(t);
  }
  $('theme-btn').addEventListener('click', () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));

  // ---------- layout: split, the detail minimised, single pane, phone sheet ----------
  // On a desktop, Browse always stays open; the detail beside it minimises (Back from the top),
  // and a tab on the panel's edge opens it again.
  const main = $('main');
  let split = store.get('split', 0.5);
  let detailMin = false;
  function applySplit() {
    const phone = app.classList.contains('phone');
    main.style.setProperty('--split', `${(split * 100).toFixed(2)}%`);
    // minimised (the tab on the edge opens it again as it was) or closed (nothing to open again)
    app.classList.toggle('detail-min', (detailMin || state.closed) && !phone);
    app.classList.toggle('detail-closed', state.closed && !phone);
    requestAnimationFrame(() => view.resize());
  }
  function setDetailMin(v) {
    detailMin = v;
    applySplit();
    if (v) state.pane = 'browse';
    else if (state.page) state.pane = 'detail';
    applyPane();
  }
  $('detail-tab').addEventListener('click', () => setDetailMin(false));
  $('detail-collapse').addEventListener('click', () => setDetailMin(true));
  // phone: the button in the model's corner lowers or raises the sheet
  $('expand-btn').addEventListener('click', () => setSheet(sheet.state === 'peek' ? 'half' : 'peek'));
  function renderSheetBtn() {
    const low = sheet.state === 'peek';
    $('expand-btn').innerHTML = low ? ICON.shrink : ICON.expand;
    $('expand-btn').setAttribute('aria-label', low ? 'Raise the panel' : 'Lower the panel');
  }

  const handle = $('split-handle');
  handle.addEventListener('pointerdown', (e) => {
    handle.setPointerCapture(e.pointerId);
    const rect = main.getBoundingClientRect();
    const move = (ev) => {
      split = Math.min(0.7, Math.max(0.28, (ev.clientX - rect.left) / rect.width));
      applySplit();
    };
    const up = () => { handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up); store.set('split', split); };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
  });
  handle.addEventListener('dblclick', () => { split = 0.5; store.set('split', split); applySplit(); });
  handle.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      split = Math.min(0.7, Math.max(0.28, split + (e.key === 'ArrowLeft' ? -0.02 : 0.02)));
      store.set('split', split); applySplit(); e.preventDefault();
    }
  });

  // with room for one pane only (a phone, or a narrow panel), Browse and the detail take turns
  function applyPane() {
    const single = app.classList.contains('phone') || (!detailMin && !state.closed && el.panel.clientWidth < 520);
    el.panel.classList.toggle('single', single);
    el.panel.dataset.pane = state.page ? state.pane : 'browse';
  }
  new ResizeObserver(applyPane).observe(el.panel);

  // phone: the panel is a bottom sheet, dragged between peek, half and full
  const sheet = { state: 'half' };
  function setSheet(s) {
    sheet.state = s;
    app.dataset.sheet = s;
    el.panel.style.removeProperty('height');
    renderSheetBtn();
    requestAnimationFrame(() => view.resize());
  }
  const grab = $('sheet-grab');
  grab.addEventListener('pointerdown', (e) => {
    grab.setPointerCapture(e.pointerId);
    const y0 = e.clientY, h0 = el.panel.getBoundingClientRect().height, H = main.getBoundingClientRect().height;
    let moved = false;
    el.panel.classList.add('dragging');
    const move = (ev) => {
      if (Math.abs(ev.clientY - y0) > 4) moved = true;
      el.panel.style.height = `${Math.min(H, Math.max(70, h0 - (ev.clientY - y0)))}px`;
    };
    const up = () => {
      grab.removeEventListener('pointermove', move); grab.removeEventListener('pointerup', up);
      el.panel.classList.remove('dragging');
      if (!moved) { setSheet(sheet.state === 'peek' ? 'half' : sheet.state === 'half' ? 'full' : 'peek'); return; }
      const f = el.panel.getBoundingClientRect().height / H;
      setSheet(f < 0.3 ? 'peek' : f < 0.72 ? 'half' : 'full');
    };
    grab.addEventListener('pointermove', move);
    grab.addEventListener('pointerup', up);
  });
  grab.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { setSheet(sheet.state === 'peek' ? 'half' : sheet.state === 'half' ? 'full' : 'peek'); e.preventDefault(); }
  });

  const phoneQuery = window.matchMedia('(max-width: 700px)');
  function applyDevice() {
    app.classList.toggle('phone', phoneQuery.matches);
    if (!app.dataset.sheet) setSheet('half');
    applySplit();
    applyPane();
  }
  phoneQuery.addEventListener('change', applyDevice);

  // ---------- keyboard ----------
  document.addEventListener('keydown', (e) => {
    const typing = e.target.closest('input, select, textarea') && e.target.type !== 'range';
    if (e.key === 'Escape') { closeMenus(null); return; }
    if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === '/') { el.searchInput.focus(); e.preventDefault(); }
    else if (e.key === ' ' && !e.target.closest('button')) { if (state.action) (state.playing ? pause() : play()); e.preventDefault(); }
    else if (e.key === 'f' || e.key === 'F') {
      if (state.page && state.page.kind === 'action') focusAction(movementById.get(state.page.id));
      else focus();
    }
    else if (e.key === 'Backspace' && state.page) back();
  });

  // ---------- picking from the 3D view ----------
  function selectByMesh(mesh) {
    for (const m of all) {
      for (const [side, ms] of Object.entries(m.sides)) {
        if (ms.meshes.includes(mesh)) {
          if (!state.page || state.page.kind !== 'muscle' || state.page.id !== m.id) open({ kind: 'muscle', id: m.id }, { from: 'list' });
          if (state.which !== 'both' && state.which !== side && m.sides.left && m.sides.right && chooseSide(side)) {
            renderTransport(); refreshMuscles(); renderDetail();
          }
          return;
        }
      }
    }
  }

  function showBone(d) {
    if (!d) { el.boneChip.hidden = true; return; }
    $('bone-name').textContent = d.label;
    $('bone-meta').textContent = [d.region, d.kind === 'cartilage' ? 'Cartilage' : 'Bone', d.parent ? `attached to ${d.parent}` : ''].filter(Boolean).join(' · ');
    el.boneChip.hidden = false;
  }
  $('bone-close').addEventListener('click', () => view.clearBone());

  // ---------- muscles arrive region by region ----------
  function addMuscles(list) {
    for (const m of list) {
      all.push(m);
      byId.set(m.id, m);
      if (!shown.has(m.id)) shown.set(m.id, true);
      applyShown(m.id);
    }
    renderBrowse();
    refreshMuscles();
    if (state.page) renderDetail();
  }

  function setLoading(text) {
    el.loadLine.textContent = text || '';
    el.loadLine.hidden = !text;
  }

  // ---------- start ----------
  setTheme(document.documentElement.dataset.theme || 'dark');
  applyDevice();
  renderLayers();
  renderDisplay();
  renderBrowse();
  renderDetail();
  renderTransport();
  refreshMuscles();

  return { addMuscles, showProgress, selectByMesh, showBone, setLoading, focus, tick, open, state, rolesFor };
}
