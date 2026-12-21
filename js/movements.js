// Joint movements, played from the master muscle action table (models/muscle_actions.json).
//
// Each movement there names its joint, its range of motion and the muscles that do it (prime
// movers and assisting muscles). All of them work together: prime movers at full effort,
// assisting muscles at about half. The joints are built one at a time; ANIMATED lists the
// ones that move so far, and how each movement's range becomes a pose of the arm (see
// joint-rig.js for the pose).

const ASSIST = 0.55;

const JOINT_LABELS = { spine: 'Spine', neck: 'Neck', head: 'Head', shoulder_girdle: 'Shoulder girdle', shoulder: 'Shoulder', hip: 'Hip', elbow: 'Elbow', radio_ulnar: 'Forearm', wrist: 'Wrist', fingers: 'Finger', thumb: 'Thumb', knee: 'Knee', ankle: 'Ankle', subtalar: 'Foot', toes: 'Toe' };
const LEG_JOINTS = new Set(['knee', 'ankle', 'subtalar', 'toes']);
const TOES = [1, 2, 3, 4, 5];
const FINGERS = [2, 3, 4, 5];

// Movement -> the pose at the start and the end of the sweep.
//   Elbow: flexion and extension within the listed range, the forearm in the anatomical position.
//   Forearm: the elbow bent to 90 degrees (so the arm can't help by turning at the shoulder), and
//   the forearm turned the whole way: pronation from full supination (the anatomical position)
//   through mid-way to full pronation, supination back again. The table gives each half from
//   mid-way (pronation 0 to 90, supination 0 to 90), so the sweep covers both.
//   Wrist: from straight to the end of the listed range, the arm otherwise at rest (the elbow as
//   the skeleton stands, the forearm in the anatomical position, palm forward).
//   Fingers: all four together, at their MCP, PIP and DIP joints, each in proportion to its own
//   range at the top of the movement's range (the table's `joints`: MCP 90, PIP 100, DIP 90), from
//   straight fingers (flexion) or back to them (extension); the wrist straight.
//   Thumb: flexion and extension at its IP joint, abduction at its CMC joint, from where the thumb
//   rests in the source skeleton (palmar abduction: the thumb moves forward, away from the palm).
//   Knee: flexion and extension within the listed range, from or to a straight knee, the hip at
//   rest (the leg hangs, so the foot swings back and up). Medial and lateral rotation "(bent)":
//   the knee bent to 90 degrees, the leg below it turning about the tibia's long axis from facing
//   straight forward to the end of the listed range.
//   Ankle: dorsiflexion and plantarflexion from neutral (the sole at right angles to the tibia) to
//   the end of the listed range, the knee as the skeleton stands (nearly straight, so the
//   gastrocnemius works at its full length).
//   Subtalar: inversion and eversion of the foot below the talus about the subtalar joint's axis,
//   from the rest pose (the sole flat on the ground) to the end of the listed range, the ankle
//   as the skeleton stands.
//   Toes: flexion and extension of all five toes together at their MTP joints, from the rest pose
//   (the toes flat on the ground) to the end of the listed range (the table gives the big toe's;
//   the other toes go through the same angle), the foot otherwise at rest.
//   Shoulder girdle: from the anatomical position. Elevation and depression move the acromioclavicular
//   joint up or down by the listed distance; upward rotation turns the scapula from rest to the
//   end of the listed range, downward rotation back from there. Protraction and retraction move
//   the root of the scapula's spine round the chest wall; the listed 15 cm is more than the
//   skeleton allows, so they stop at the joints' limits (models/joint_axes.json, "girdle"):
//   protraction where the sternoclavicular joint stops (30 degrees), retraction where the root
//   of the spine comes within 3 cm of the midline. The arm hangs on the scapula and goes with it.
//   Shoulder: the arm's direction relative to the trunk, from true angles (0 is the arm hanging
//   straight down beside the trunk; the source skeleton's arm stands 14 degrees out). Flexion,
//   extension and abduction from there to the end of the listed range; as the arm rises the
//   scapula turns upward by a third of the rise (the scapulohumeral rhythm, shoulder-rig.js).
//   Adduction carries the arm across the front of the trunk, from SHOULDER_ADDUCTION_FLEXION
//   of flexion, as the trunk is in the way of the arm hanging at the side. Medial and lateral
//   rotation with the arm out to the side at 90 degrees and the elbow bent to 90 (the forearm
//   pointing forward, mid-way between pronation and supination), as they are measured, so the
//   forearm turns down or up. Horizontal adduction and abduction from the arm out to the side at
//   90 degrees, swinging forward across the chest or back.
//   Hip: the thigh's direction relative to the pelvis, from the anatomical position (0 degrees).
//   Flexion from there to the end of the listed range, the knee bending to HIP_FLEXION_KNEE on the
//   way (hip flexion is measured with the knee bent: with it straight, the hamstrings stop it near
//   90 degrees). Extension, abduction from there, the knee as the skeleton stands. Adduction
//   carries the thigh across in front of the other one, from HIP_ADDUCTION_FLEXION of flexion,
//   as the other leg is in the way. Medial and lateral rotation about the femur's long axis with
//   the knee bent to 90 degrees and the hip otherwise at rest (as measured lying face down), so the
//   leg below the knee swings out (medial rotation) or in (lateral rotation).
//   Spine: the trunk's pose relative to the pelvis, from the anatomical position (0 degrees), spread
//   over the thoracic and lumbar vertebrae (spine-rig.js). Flexion and extension from there to the
//   end of the listed range; lateral flexion and rotation to the side chosen under Fire (Both
//   plays them to the right). The pelvis, the legs, the neck and the head keep their poses, and the
//   arms keep theirs relative to the trunk.
//   Neck: the head and neck's pose relative to T1, from the anatomical position (0 degrees), spread
//   over the joints from C7-T1 up (spine-rig.js): flexion, extension and lateral flexion over C7-T1
//   to C2-C3, rotation over those and the atlanto-axial joint (C1-C2), which takes half of it. The
//   head rides on the atlas. Lateral flexion and rotation to the side chosen under Fire (Both plays
//   them to the right). The trunk and the arms stay at rest.
//   Head: the head's pose relative to the top of the neck (spine-rig.js): nodding flexion and
//   extension and lateral flexion at the atlanto-occipital joint, rotation at the atlanto-axial
//   joint (the atlas turning about the dens, the head with it), from the anatomical position (0
//   degrees). Lateral flexion and rotation to the side chosen under Fire (Both plays them to the
//   right). The neck below the atlas, the trunk and the arms stay at rest.
// A pose names only the joints it sets; the others stay at rest.
const SHOULDER_ADDUCTION_FLEXION = 30;
const HIP_FLEXION_KNEE = 90;
// The companions of hip flexion and extension (createPlayer's apply):
//   * The knee stays straight through extension, then bends smoothly from HIP_KNEE_BEND[0] degrees
//     of flexion to HIP_FLEXION_KNEE at HIP_KNEE_BEND[1] (before, it bent at an even rate over the
//     whole sweep, so it was bent through extension too; the knee's contact pass is found on a grid
//     of the knee's angle here, so it doesn't wobble as the knee bends: main.js).
//   * The pelvis tilts backward from HIP_TILT_FLEX[0] degrees of flexion, by HIP_TILT_FLEX[2]
//     degrees at HIP_TILT_FLEX[1] (the end of the range), so the hip joint itself stops at 105
//     degrees, and forward by HIP_TILT_EXT[2] degrees over the last of extension; the lumbar spine
//     bends the other way by as much (SpineRig: spFlex), so the trunk stays upright, and the other
//     hip turns back by as much, so the standing leg stays put. A pure function of the thigh's
//     angle, none from HIP_TILT_EXT[0] to HIP_TILT_FLEX[0], so no other movement (adduction is
//     played at 25 degrees of flexion) sees it.
const HIP_KNEE_BEND = [0, 120];
const HIP_TILT_FLEX = [70, 120, 15];
const HIP_TILT_EXT = [-5, -20, 5];
// (C2-smooth, so the knee and the pelvis start and stop moving without a jolt)
const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * t * (t * (6 * t - 15) + 10); };
export function pelvicTilt(hipFlex) {
  return HIP_TILT_FLEX[2] * smoothstep(HIP_TILT_FLEX[0], HIP_TILT_FLEX[1], hipFlex) - HIP_TILT_EXT[2] * smoothstep(HIP_TILT_EXT[0], HIP_TILT_EXT[1], hipFlex);
}
// the knee's angle that goes with the hip's flexion f (the thigh's angle) in those movements
export const companionKnee = (f, rest) => rest + (HIP_FLEXION_KNEE - rest) * smoothstep(HIP_KNEE_BEND[0], HIP_KNEE_BEND[1], f);
// The same for the hip joint's own angle j (the thigh's less the pelvis' tilt, which the thigh's
// angle gives: j = f - pelvicTilt(f), rising with f), for the hip's contact pass (main.js).
export function companionKneeAtJoint(j, rest) {
  let lo = -60, hi = 200;
  for (let k = 0; k < 60; k++) { const m = (lo + hi) / 2; if (m - pelvicTilt(m) < j) lo = m; else hi = m; }
  return companionKnee((lo + hi) / 2, rest);
}
// whether a movement is the hip's flexion or extension
export const isHipFlexion = (mv) => !!mv && mv.joint === 'hip' && (mv.movement === 'flexion' || mv.movement === 'extension');
const HIP_ADDUCTION_FLEXION = 25;
const ANIMATED = {
  spine: (mv) => {
    const key = { flexion: ['spFlex', 1], extension: ['spFlex', -1], 'lateral flexion': ['spLat', 1], rotation: ['spRot', 1] }[mv.movement];
    if (!key) return null;
    const [k, sign] = key;
    return { start: { [k]: sign * mv.range.from }, end: { [k]: sign * mv.range.to } };
  },
  neck: (mv) => {
    const key = { flexion: ['nkFlex', 1], extension: ['nkFlex', -1], 'lateral flexion': ['nkLat', 1], rotation: ['nkRot', 1] }[mv.movement];
    if (!key) return null;
    const [k, sign] = key;
    return { start: { [k]: sign * mv.range.from }, end: { [k]: sign * mv.range.to } };
  },
  head: (mv) => {
    const key = { 'nodding flexion': ['hdFlex', 1], 'nodding extension': ['hdFlex', -1], 'lateral flexion': ['hdLat', 1], rotation: ['hdRot', 1] }[mv.movement];
    if (!key) return null;
    const [k, sign] = key;
    return { start: { [k]: sign * mv.range.from }, end: { [k]: sign * mv.range.to } };
  },
  hip: (mv) => {
    const r = mv.range;
    const sw = (base, key, sign, more = {}) => ({ start: { ...base, [key]: sign * r.from }, end: { ...base, ...more, [key]: sign * r.to } });
    switch (mv.movement) {
      case 'flexion': return sw({}, 'hipFlex', 1, { knee: HIP_FLEXION_KNEE });
      case 'extension': return sw({}, 'hipFlex', -1);
      case 'abduction': return sw({}, 'hipAbd', 1);
      case 'adduction': return sw({ hipFlex: HIP_ADDUCTION_FLEXION }, 'hipAbd', -1);
      case 'medial rotation': return sw({ knee: 90 }, 'hipRot', -1);
      case 'lateral rotation': return sw({ knee: 90 }, 'hipRot', 1);
      default: return null;
    }
  },
  shoulder: (mv) => {
    const r = mv.range;
    const sw = (base, key, sign) => ({ start: { ...base, [key]: sign * r.from }, end: { ...base, [key]: sign * r.to } });
    const side = { shFlex: 0, shAbd: 90, shHz: 0, shRot: 0 };
    switch (mv.movement) {
      case 'flexion': return sw({ shAbd: 0 }, 'shFlex', 1);
      case 'extension': return sw({ shAbd: 0 }, 'shFlex', -1);
      case 'abduction': return sw({ shFlex: 0 }, 'shAbd', 1);
      case 'adduction': return sw({ shFlex: SHOULDER_ADDUCTION_FLEXION }, 'shAbd', -1);
      case 'medial rotation': return sw({ ...side, elbow: 90, pron: 90 }, 'shRot', -1);
      case 'lateral rotation': return sw({ ...side, elbow: 90, pron: 90 }, 'shRot', 1);
      case 'horizontal adduction': return sw(side, 'shHz', 1);
      case 'horizontal abduction': return sw(side, 'shHz', -1);
      default: return null;
    }
  },
  shoulder_girdle: (mv, table, girdle) => {
    const r = mv.range, lim = girdle ? girdle.limits_cm : { protraction: Infinity, retraction: Infinity };
    switch (mv.movement) {
      case 'elevation': return { start: { elev: r.from }, end: { elev: r.to } };
      case 'depression': return { start: { elev: -r.from }, end: { elev: -r.to } };
      case 'protraction': return { start: { prot: r.from }, end: { prot: Math.min(r.to, lim.protraction) }, limited: r.to > lim.protraction };
      case 'retraction': return { start: { prot: -r.from }, end: { prot: -Math.min(r.to, lim.retraction) }, limited: r.to > lim.retraction };
      case 'upward rotation':
      case 'downward rotation': return { start: { urot: r.from }, end: { urot: r.to } };
      default: return null;
    }
  },
  elbow: (mv) => ({ start: { elbow: mv.range.from, pron: 0 }, end: { elbow: mv.range.to, pron: 0 } }),
  radio_ulnar: (mv, table) => {
    const sup = table.find((m) => m.joint === 'radio_ulnar' && m.movement === 'supination').range.to;
    const pro = table.find((m) => m.joint === 'radio_ulnar' && m.movement === 'pronation').range.to;
    // pron is counted from full supination: mid-way is `sup`, full pronation `sup + pro`
    return mv.movement === 'pronation'
      ? { start: { elbow: 90, pron: 0 }, end: { elbow: 90, pron: sup + pro } }
      : { start: { elbow: 90, pron: sup + pro }, end: { elbow: 90, pron: 0 } };
  },
  wrist: (mv) => {
    const k = {
      flexion: ['flex', 1], extension: ['flex', -1], 'radial deviation': ['dev', -1], 'ulnar deviation': ['dev', 1],
    }[mv.movement];
    if (!k) return null;
    const [key, sign] = k;
    return { start: { [key]: sign * mv.range.from }, end: { [key]: sign * mv.range.to } };
  },
  fingers: (mv) => {
    const J = mv.joints || { MCP: 90, PIP: 100, DIP: 90 };
    const top = Math.max(mv.range.from, mv.range.to);
    const at = (a) => {
      const pose = {};
      for (const f of FINGERS) for (const [j, deg] of Object.entries(J)) pose[`${j.toLowerCase()}${f}`] = (deg * a) / top;
      return pose;
    };
    return { start: at(mv.range.from), end: at(mv.range.to) };
  },
  thumb: (mv) => {
    const key = { flexion: 'ip1', extension: 'ip1', abduction: 'cmc1' }[mv.movement];
    if (!key) return null;
    return { start: { [key]: mv.range.from }, end: { [key]: mv.range.to } };
  },
  knee: (mv) => {
    if (mv.movement === 'flexion' || mv.movement === 'extension') {
      return { start: { knee: mv.range.from, krot: 0 }, end: { knee: mv.range.to, krot: 0 } };
    }
    const sign = { 'medial rotation (bent)': 1, 'lateral rotation (bent)': -1 }[mv.movement];
    if (!sign) return null;
    return { start: { knee: 90, krot: sign * mv.range.from }, end: { knee: 90, krot: sign * mv.range.to } };
  },
  ankle: (mv) => {
    const sign = { dorsiflexion: 1, plantarflexion: -1 }[mv.movement];
    if (!sign) return null;
    return { start: { ankle: sign * mv.range.from }, end: { ankle: sign * mv.range.to } };
  },
  subtalar: (mv) => {
    const sign = { inversion: 1, eversion: -1 }[mv.movement];
    if (!sign) return null;
    return { start: { sub: sign * mv.range.from }, end: { sub: sign * mv.range.to } };
  },
  toes: (mv) => {
    const sign = { flexion: 1, extension: -1 }[mv.movement];
    if (!sign) return null;
    const at = (a) => Object.fromEntries(TOES.map((t) => [`mtp${t}`, sign * a]));
    return { start: at(mv.range.from), end: at(mv.range.to) };
  },
};

// The fibres of a muscle that the table's note names for a movement, as its part (the muscle's
// own parts, as the deformer tells them apart: hip-rig.js, HIP_ATTACHMENTS).
const NOTE_PARTS = {
  'hip.abduction': { gluteus_maximus: 'upper' },   // "Only the upper fibres of gluteus maximus."
  'hip.adduction': { gluteus_maximus: 'lower' },   // "Only the lower fibres of gluteus maximus."
};

// Muscles that work over only part of a sweep, from the table's notes, as the share of the
// sweep they work over. Brachioradialis brings the forearm to mid-way from either side.
const WINDOWS = {
  'radio_ulnar.pronation': { brachioradialis: [0, 0.5] },  // "only from supination to mid-way"
  'radio_ulnar.supination': { brachioradialis: [0, 0.5] }, // "only from pronation to mid-way"
  // Adductor longus and brevis flex the hip only up to about 60 degrees (their line passes in front
  // of the joint until then, behind it beyond; HIP_FLEX_ARMS in hip-rig.js): the sweep runs from
  // 20 degrees of extension to 120 of flexion, so 60 degrees is 80/140 of the way.
  'hip.flexion': { adductor_longus: [0, 80 / 140], adductor_brevis: [0, 80 / 140] },
};

// The movement that undoes each one, at the same joint. A movement plays its joint's whole range:
// from the end of its opposite to its own end (full extension to full flexion, say). Lateral
// flexion and rotation of the spine, the neck and the head (SIDED) play from the other side to the
// chosen one. A movement with no opposite (abduction of the thumb) plays from its table range's start.
export const OPPOSITE = {
  flexion: 'extension', extension: 'flexion', abduction: 'adduction', adduction: 'abduction',
  'medial rotation': 'lateral rotation', 'lateral rotation': 'medial rotation',
  'medial rotation (bent)': 'lateral rotation (bent)', 'lateral rotation (bent)': 'medial rotation (bent)',
  elevation: 'depression', depression: 'elevation', protraction: 'retraction', retraction: 'protraction',
  'upward rotation': 'downward rotation', 'downward rotation': 'upward rotation',
  pronation: 'supination', supination: 'pronation', dorsiflexion: 'plantarflexion', plantarflexion: 'dorsiflexion',
  inversion: 'eversion', eversion: 'inversion', 'radial deviation': 'ulnar deviation', 'ulnar deviation': 'radial deviation',
  'horizontal abduction': 'horizontal adduction', 'horizontal adduction': 'horizontal abduction',
  'nodding flexion': 'nodding extension', 'nodding extension': 'nodding flexion',
};
export const SIDED = new Set(['lateral flexion', 'rotation']);

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const lerpPose = (a, b, t) => {
  const out = {};
  for (const k of Object.keys(a)) out[k] = a[k] + (b[k] - a[k]) * t;
  return out;
};

// The span the note under the controls gives a shoulder girdle movement.
function girdleSpan(mv, poses) {
  const r = mv.range, ap = r.approx ? ' (approximate)' : '';
  if (mv.movement === 'elevation' || mv.movement === 'depression') {
    return `${r.from} to ${r.to} cm${ap}, measured at the acromioclavicular joint (the tip of the shoulder), from the anatomical position; the clavicle turns at the sternoclavicular joint and the scapula glides on the chest wall, carrying the arm.`;
  }
  if (mv.movement === 'protraction' || mv.movement === 'retraction') {
    const played = Math.abs(poses.end.prot).toFixed(1);
    return `${r.from} to ${r.to} cm${ap} in the table, measured at the root of the scapula's spine round the chest wall; played to ${played} cm, where the ${mv.movement === 'protraction' ? 'sternoclavicular joint stops (30°)' : 'medial border comes within 3 cm of the spine'}. The arm goes with the scapula.`;
  }
  return `${r.from}° to ${r.to}°${ap} of the scapula's rotation about the axis at right angles to its blade (the glenoid turns ${mv.movement === 'upward rotation' ? 'up and the inferior angle out' : 'back down'}); the clavicle rises and draws back a little with it, and the arm goes with the scapula.`;
}

// The span the note under the controls gives a shoulder movement.
function shoulderSpan(mv) {
  const r = mv.range, ap = r.approx ? ' (approximate)' : '';
  const deg = `${r.from}° to ${r.to}°${ap}`;
  const rhythm = 'the scapula turns upward by a third of the rise (about 2° at the shoulder joint for each 1° of the scapula)';
  switch (mv.movement) {
    case 'flexion': return `${deg}, the arm raised forward from hanging straight down beside the trunk; ${rhythm}.`;
    case 'abduction': return `${deg}, the arm raised out to the side from hanging straight down beside the trunk; ${rhythm}.`;
    case 'extension': return `${deg}, the arm taken back from hanging straight down beside the trunk; the scapula stays as it is.`;
    case 'adduction': return `${deg}, the arm brought in across the front of the trunk, ${SHOULDER_ADDUCTION_FLEXION}° forward of it (the trunk is in the way at the side).`;
    case 'medial rotation':
    case 'lateral rotation': return `${deg} about the humerus' long axis, the arm out to the side at 90° and the elbow bent to 90°, so the forearm turns ${mv.movement === 'medial rotation' ? 'down' : 'up'} from pointing forward.`;
    default: return `${deg}, the arm out to the side at 90° swinging ${mv.movement === 'horizontal adduction' ? 'forward across the chest' : 'back'}.`;
  }
}

// The span the note under the controls gives a hip movement.
function hipSpan(mv) {
  const r = mv.range, ap = r.approx ? ' (approximate)' : '';
  const deg = `${r.from}° to ${r.to}°${ap}`;
  switch (mv.movement) {
    case 'flexion': return `${deg}, the thigh raised forward from the anatomical position; the knee bends to ${HIP_FLEXION_KNEE}° on the way, as hip flexion is measured with the knee bent.`;
    case 'extension': return `${deg}, the thigh taken back from the anatomical position, the knee straight.`;
    case 'abduction': return `${deg}, the thigh out to the side from the anatomical position.`;
    case 'adduction': return `${deg}, the thigh brought in across the front of the other one, ${HIP_ADDUCTION_FLEXION}° forward (the other leg is in the way).`;
    default: return `${deg} about the femur's long axis, the knee bent to 90° and the hip otherwise at rest, so the leg below the knee swings ${mv.movement === 'medial rotation' ? 'out' : 'in'}.`;
  }
}

// The span the note under the controls gives a movement of the spine.
function spineSpan(mv) {
  const r = mv.range, ap = r.approx ? ' (approximate)' : '';
  const deg = `${r.from}° to ${r.to}°${ap}`;
  const spread = 'spread over the joints from the sacrum to T1-T2 by their typical ranges; the pelvis stays still and the head, the neck and the arms go with the trunk';
  switch (mv.movement) {
    case 'flexion': return `${deg}, the trunk bending forward from the anatomical position, ${spread}. Both sides' muscles work.`;
    case 'extension': return `${deg}, the trunk bending back from the anatomical position, ${spread}. Both sides' muscles work.`;
    case 'lateral flexion': return `${deg}, the trunk bending to the side chosen under Fire (to the right for Both), ${spread}.`;
    default: return `${deg}, the trunk turning to the side chosen under Fire (to the right for Both), mostly in the thoracic spine, ${spread}.`;
  }
}

// The span the note under the controls gives a movement of the neck.
function neckSpan(mv) {
  const r = mv.range, ap = r.approx ? ' (approximate)' : '';
  const deg = `${r.from}° to ${r.to}°${ap}`;
  const spread = 'spread over the joints from C7-T1 to C2-C3 by their typical ranges (mostly C4-C5 and C5-C6); the head goes with the neck and the trunk stays still';
  switch (mv.movement) {
    case 'flexion': return `${deg}, the head and neck bending forward from the anatomical position, ${spread}. Both sides' muscles work.`;
    case 'extension': return `${deg}, the head and neck bending back from the anatomical position, ${spread}. Both sides' muscles work.`;
    case 'lateral flexion': return `${deg}, the head and neck bending to the side chosen under Fire (to the right for Both), ${spread}.`;
    default: return `${deg}, the face turning to the side chosen under Fire (to the right for Both): half of it at the atlanto-axial joint (C1-C2), the atlas turning about the dens, and the rest spread over the joints from C2-C3 to C7-T1; the head goes with the atlas and the trunk stays still.`;
  }
}

// The span the note under the controls gives a movement of the head.
function headSpan(mv) {
  const r = mv.range, ap = r.approx ? ' (approximate)' : '';
  const deg = `${r.from}° to ${r.to}°${ap}`;
  const still = 'the neck below the atlas and the trunk stay still';
  switch (mv.movement) {
    case 'nodding flexion': return `${deg}, the head nodding forward (chin down) at the atlanto-occipital joint, the skull rocking on the atlas; ${still}. Both sides' muscles work.`;
    case 'nodding extension': return `${deg}, the head nodding back (chin up) at the atlanto-occipital joint; ${still}. Both sides' muscles work.`;
    case 'lateral flexion': return `${deg}, the head tilting to the side chosen under Fire (to the right for Both) at the atlanto-occipital joint; ${still}. The muscles of that side work.`;
    default: return `${deg}, the face turning to the side chosen under Fire (to the right for Both) at the atlanto-axial joint (C1-C2), the atlas turning about the dens and the head with it; the neck below the axis and the trunk stay still. The muscles of that side work.`;
  }
}

// Which side's muscles work in a movement of the spine, for the side the trunk moves toward
// (lateral flexion and rotation; flexion and extension are done by both sides together). In
// rotation the external oblique works on the opposite side, with the internal oblique of the
// same side (the table's note), as do the multifidus and the levatores costarum (they turn the
// trunk away from their own side).
// In rotation of the neck, the sternocleidomastoid and the multifidus of the opposite side turn the
// face (the table's note), with the splenius and the obliquus capitis inferior of the same side.
const SPINE_OPPOSITE = {
  'spine.rotation': new Set(['external_oblique', 'multifidus', 'levatores_costarum']),
  'neck.rotation': new Set(['sternocleidomastoid', 'multifidus']),
};
export function spineSideWorks(mv, id, side, toward) {
  if (/^(nodding )?(flexion|extension)$/.test(mv.movement)) return true;
  const opp = SPINE_OPPOSITE[mv.id] && SPINE_OPPOSITE[mv.id].has(id.split('.')[0]);
  return opp ? side !== toward : side === toward;
}

export function movementsFrom(table, girdle = null) {
  const out = [];
  for (const mv of table.movements) {
    const pose = ANIMATED[mv.joint];
    if (!pose) continue;
    const id = `${mv.joint}.${mv.movement}`;
    const poses = pose(mv, table.movements, girdle);
    if (!poses) continue;
    const { start, end } = poses;
    const np = NOTE_PARTS[id] || {};
    const part = (list) => list.map((m) => (np[m] ? `${m}.${np[m]}` : m));
    out.push({
      id, joint: mv.joint, movement: mv.movement, range: mv.range, note: mv.note || '',
      label: `${JOINT_LABELS[mv.joint]} ${mv.movement}`,
      prime: part(mv.prime), assist: part(mv.assist),
      start, end,
      span: mv.joint === 'spine' ? spineSpan(mv) : mv.joint === 'neck' ? neckSpan(mv) : mv.joint === 'head' ? headSpan(mv) : mv.joint === 'shoulder_girdle' ? girdleSpan(mv, poses) : mv.joint === 'shoulder' ? shoulderSpan(mv) : mv.joint === 'hip' ? hipSpan(mv) : null,
      windows: WINDOWS[id] || {},
      ends: { to: endLabel(mv, end), from: null },
    });
  }
  // the whole range: start at the opposite movement's end
  const byId = new Map(out.map((m) => [m.id, m]));
  for (const m of out) {
    if (SIDED.has(m.movement)) {
      m.start = Object.fromEntries(Object.entries(m.end).map(([k, v]) => [k, -v]));
      m.ends.from = m.ends.to;   // the same angle, to the other side
      m.whole = true;
      continue;
    }
    const o = byId.get(`${m.joint}.${OPPOSITE[m.movement]}`);
    if (o) { m.start = { ...o.end }; m.ends.from = o.ends.to; m.whole = true; }
    else {
      const u = m.range.unit === 'deg' ? '°' : ` ${m.range.unit}`;
      m.ends.from = { value: m.range.from, unit: u, word: '' };
    }
  }
  return out;
}

// The end of a movement as played: its angle (or distance) and its name. Protraction and
// retraction stop at the joints' limits, short of the table's 15 cm.
function endLabel(mv, end) {
  const unit = mv.range.unit === 'deg' ? '°' : ` ${mv.range.unit}`;
  let value = mv.range.to;
  if (mv.joint === 'shoulder_girdle' && end.prot !== undefined) value = Math.round(10 * Math.abs(end.prot)) / 10;
  return { value, unit, word: value ? mv.movement.replace(' (bent)', '') : '' };
}

// The parts of a muscle the movement names (trapezius.upper), with their effort; 'whole' when it
// names the muscle itself. Null when it names no part.
function partsOf(mv, id) {
  const base = id.split('.')[0];
  let parts = null;
  for (const [list, a] of [[mv.prime, 1], [mv.assist, ASSIST]]) {
    for (const m of list) {
      const [b, part] = m.split('.');
      if (b !== base) continue;
      parts = parts || {};
      const k = part || 'whole';
      parts[k] = Math.max(parts[k] || 0, a);
    }
  }
  return parts && Object.keys(parts).some((k) => k !== 'whole') ? parts : null;
}

// muscle id (or id.part) -> how hard it works, at share p of the sweep
function effort(mv, id, p) {
  const base = id.split('.')[0];
  let a = 0;
  for (const m of mv.prime) if (m.split('.')[0] === base) a = Math.max(a, 1);
  for (const m of mv.assist) if (m.split('.')[0] === base) a = Math.max(a, ASSIST);
  const w = mv.windows[base];
  if (w && a) {
    // fade out over the last tenth of its window, so the light doesn't snap off
    const [lo, hi] = w;
    const fade = 0.1 * (hi - lo);
    if (p < lo || p > hi + fade) a = 0;
    else if (p > hi - fade) a *= 1 - (p - (hi - fade)) / (2 * fade);
  }
  return a;
}

export function roleOf(mv, muscleId) {
  if (mv.prime.some((m) => m.split('.')[0] === muscleId)) return 'prime mover';
  if (mv.assist.some((m) => m.split('.')[0] === muscleId)) return 'assisting';
  return null;
}

export function describePose(pose, rest = {}, joint = null) {
  if (joint === 'head') {
    const f = Math.round(pose.hdFlex || 0), l = Math.round(pose.hdLat || 0), r = Math.round(pose.hdRot || 0);
    const parts = [];
    if (f) parts.push(`${Math.abs(f)}° ${f > 0 ? 'flexed' : 'extended'}`);
    if (l) parts.push(`${Math.abs(l)}° lateral flexion to the ${l > 0 ? 'right' : 'left'}`);
    if (r) parts.push(`${Math.abs(r)}° rotated to the ${r > 0 ? 'right' : 'left'}`);
    return parts.length ? `Head ${parts.join(', ')}` : 'Head at rest';
  }
  if (joint === 'neck') {
    const f = Math.round(pose.nkFlex || 0), l = Math.round(pose.nkLat || 0), r = Math.round(pose.nkRot || 0);
    const parts = [];
    if (f) parts.push(`${Math.abs(f)}° ${f > 0 ? 'flexed' : 'extended'}`);
    if (l) parts.push(`${Math.abs(l)}° lateral flexion to the ${l > 0 ? 'right' : 'left'}`);
    if (r) parts.push(`${Math.abs(r)}° rotated to the ${r > 0 ? 'right' : 'left'}`);
    return parts.length ? `Neck ${parts.join(', ')}` : 'Neck at rest';
  }
  if (joint === 'spine') {
    const f = Math.round(pose.spFlex || 0), l = Math.round(pose.spLat || 0), r = Math.round(pose.spRot || 0);
    const parts = [];
    if (f) parts.push(`${Math.abs(f)}° ${f > 0 ? 'flexed' : 'extended'}`);
    if (l) parts.push(`${Math.abs(l)}° lateral flexion to the ${l > 0 ? 'right' : 'left'}`);
    if (r) parts.push(`${Math.abs(r)}° rotated to the ${r > 0 ? 'right' : 'left'}`);
    return parts.length ? `Trunk ${parts.join(', ')}` : 'Trunk at rest';
  }
  if (joint === 'shoulder') {
    const f = Math.round(pose.shFlex), a = Math.round(pose.shAbd), h = Math.round(pose.shHz), r = Math.round(pose.shRot);
    const parts = [];
    if (f) parts.push(`${Math.abs(f)}° ${f > 0 ? 'flexed' : 'extended'}`);
    if (a) parts.push(`${Math.abs(a)}° ${a > 0 ? 'abducted' : 'adducted'}`);
    if (h) parts.push(`${Math.abs(h)}° horizontal ${h > 0 ? 'adduction' : 'abduction'}`);
    if (r) parts.push(`${Math.abs(r)}° ${r > 0 ? 'laterally' : 'medially'} rotated`);
    const u = Math.round(pose.urotShare || 0);
    let out = parts.length ? `Shoulder ${parts.join(', ')}` : 'Arm straight down';
    if (u) out += ` · scapula rotated ${u}° upward`;
    return out;
  }
  if (joint === 'hip') {
    const f = Math.round(pose.hipFlex), a = Math.round(pose.hipAbd), r = Math.round(pose.hipRot);
    const parts = [];
    if (f) parts.push(`${Math.abs(f)}° ${f > 0 ? 'flexed' : 'extended'}`);
    if (a) parts.push(`${Math.abs(a)}° ${a > 0 ? 'abducted' : 'adducted'}`);
    if (r) parts.push(`${Math.abs(r)}° ${r > 0 ? 'laterally' : 'medially'} rotated`);
    let out = parts.length ? `Hip ${parts.join(', ')}` : 'Hip at rest';
    const k = Math.round(pose.knee);
    if (k > 0) out += ` · knee ${k}° flexed`;
    return out;
  }
  if (joint === 'shoulder_girdle') {
    const parts = [];
    const e = Math.round(10 * (pose.elev || 0)) / 10, pr = Math.round(10 * (pose.prot || 0)) / 10, u = Math.round(pose.urot || 0);
    if (e) parts.push(`Shoulder girdle ${Math.abs(e)} cm ${e > 0 ? 'elevated' : 'depressed'}`);
    if (pr) parts.push(`scapula ${Math.abs(pr)} cm ${pr > 0 ? 'protracted' : 'retracted'}`);
    if (u) parts.push(`scapula rotated ${u}° upward`);
    if (!parts.length) return 'Shoulder girdle at rest';
    const out = parts.join(' · ');
    return out[0].toUpperCase() + out.slice(1);
  }
  if (joint === 'ankle') {
    const a = Math.round(pose.ankle);
    return a === 0 ? 'Ankle neutral' : `Ankle ${Math.abs(a)}° ${a > 0 ? 'dorsiflexed' : 'plantarflexed'}`;
  }
  if (joint === 'subtalar') {
    const a = Math.round(pose.sub);
    return a === 0 ? 'Foot neutral' : `Foot ${Math.abs(a)}° ${a > 0 ? 'inverted' : 'everted'} at the subtalar joint`;
  }
  if (joint === 'toes') {
    const a = Math.round(pose.mtp1 || 0);
    return a === 0 ? 'Toes straight' : `Toes ${Math.abs(a)}° ${a > 0 ? 'flexed' : 'extended'} at the MTP joints`;
  }
  if (LEG_JOINTS.has(joint)) {
    const krot = Math.round(pose.krot || 0);
    const parts = [`Knee ${Math.round(pose.knee)}° flexed`];
    if (krot) parts.push(`leg ${Math.abs(krot)}° ${krot > 0 ? 'medially' : 'laterally'} rotated`);
    return parts.join(' · ');
  }
  const parts = [`Elbow ${Math.round(pose.elbow)}° flexed`];
  // pron is counted from full supination; mid-way is 90
  const fromMid = Math.round(pose.pron - 90);
  parts.push(fromMid === 0 ? 'forearm mid-way' : fromMid < 0 ? `forearm ${-fromMid}° supinated` : `forearm ${fromMid}° pronated`);
  const flex = Math.round(pose.flex || 0), dev = Math.round(pose.dev || 0);
  if (flex || dev) {
    const w = [];
    if (flex) w.push(flex > 0 ? `${flex}° flexed` : `${-flex}° extended`);
    if (dev) w.push(dev > 0 ? `${dev}° ulnar deviation` : `${-dev}° radial deviation`);
    parts.push(`wrist ${w.join(', ')}`);
  }
  // the fingers (the middle finger's angles) and the thumb, when they have moved from rest
  const moved = (k) => pose[k] !== undefined && Math.abs(pose[k] - (rest[k] ?? 0)) > 0.05;
  if (['mcp3', 'pip3', 'dip3'].some(moved)) {
    parts.push(`fingers flexed ${Math.round(pose.mcp3)}° at the knuckles (MCP), ${Math.round(pose.pip3)}° PIP, ${Math.round(pose.dip3)}° DIP`);
  }
  if (moved('ip1')) parts.push(`thumb IP joint ${Math.round(pose.ip1)}° flexed`);
  if (moved('cmc1')) parts.push(`thumb ${Math.round(pose.cmc1)}° abducted`);
  return parts.join(' · ');
}

// Plays one movement on one or both arms. Each frame, step(dt) sets the arms' poses and every
// muscle's effort; the deformers and painters then reshape and colour the muscles.
// The spine (spine-rig.js) is one rig for the whole trunk: the joints' own rigs and the muscles'
// shapers work with it at rest, and then it is put in its pose and the trunk's muscles are carried
// with it (TrunkSkin's skin()).
// the shoulder's, or the hip's, medial and lateral rotation
export const isRotation = (mv, joint = 'shoulder') => mv.joint === joint && (mv.movement === 'medial rotation' || mv.movement === 'lateral rotation');

export function createPlayer({ rigs, movements, onChange, spine = null, root = null }) {
  const SWEEP = 3.2;   // seconds for a whole sweep at normal speed (the whole range, once)
  const SETUP = 0.6;   // seconds to get into the start pose
  const muscles = new Map();   // muscle id -> { right, left } of deformers or painters
  const state = {
    movement: null, sides: ['right'], speed: 1,
    phase: 'idle',     // idle | setup | sweep | hold | home
    t: 0, p: 0,
    from: { right: { ...rigs.right.restPose }, left: { ...rigs.left.restPose }, spine: spine ? { ...spine.restPose } : {} },
  };
  const skins = [];
  // passes run after every muscle is shaped (the elbow's contact pass, elbow-contact.js)
  const posts = [];

  function register(id, side, shaper) {
    if (!muscles.has(id)) muscles.set(id, {});
    muscles.get(id)[side] = shaper;
    shaper.update(0);
    if (shaper.skin) { skins.push(shaper); shaper.skin(); }
  }

  const poseOf = (side) => ({ ...rigs[side].pose });
  // the trunk's pose but for the pelvis' tilt and the lumbar spine's bend that goes with it (both
  // follow the hips: apply)
  const ownSpinePose = () => ({ ...spine.pose, spFlex: spine.pose.spFlex - (spine.pose.pvTilt || 0), pvTilt: 0 });

  function play(movement, sides) {
    state.movement = movement;
    state.sides = sides;
    state.phase = 'setup';
    state.t = 0;
    state.p = 0;
    for (const s of ['right', 'left']) state.from[s] = poseOf(s);
    if (spine) state.from.spine = ownSpinePose();
  }

  // Jump to share p of the sweep (the Motion slider).
  function scrub(movement, sides, p) {
    state.movement = movement;
    state.sides = sides;
    state.phase = 'hold';
    state.p = p;
    apply();
  }

  function reset() {
    state.phase = 'home';
    state.t = 0;
    for (const s of ['right', 'left']) state.from[s] = poseOf(s);
    if (spine) state.from.spine = ownSpinePose();
  }

  // the side a movement of the spine goes toward (lateral flexion, rotation): the one chosen, or the
  // right for both
  const toward = () => (state.sides.length === 1 && state.sides[0] === 'left' ? 'left' : 'right');
  // (the neck and the head are part of the same rig)
  const isSpine = () => state.movement && ['spine', 'neck', 'head'].includes(state.movement.joint);
  function spinePose(pose) {
    const p = { ...spine.restPose, ...pose };
    if (toward() === 'left') { p.spLat = -p.spLat; p.spRot = -p.spRot; p.nkLat = -p.nkLat; p.nkRot = -p.nkRot; p.hdLat = -p.hdLat; p.hdRot = -p.hdRot; }
    return p;
  }
  function spineTarget(setupT) {
    const mv = state.movement;
    let pose = isSpine() ? spinePose(lerpPose(mv.start, mv.end, state.p)) : { ...spine.restPose };
    if (setupT !== null) {
      const to = state.phase !== 'home' && isSpine() ? spinePose(mv.start) : spine.restPose;
      pose = lerpPose({ ...spine.restPose, ...state.from.spine }, to, ease(setupT));
    }
    return pose;
  }

  // a movement's pose, with the joints it doesn't name at rest
  const full = (side, pose) => ({ ...rigs[side].restPose, ...pose });

  function target(side) {
    const mv = state.movement;
    if (!mv || !state.sides.includes(side)) return { ...rigs[side].restPose };
    return lerpPose(full(side, mv.start), full(side, mv.end), state.p);
  }

  function apply(setupT = null) {
    const poses = {};
    for (const s of ['right', 'left']) {
      let pose = target(s);
      const r = rigs[s].restPose.knee;
      if (setupT !== null) {
        const to = state.phase !== 'home' && state.movement && state.sides.includes(s) ? full(s, state.movement.start) : rigs[s].restPose;
        const from = state.from[s];
        pose = lerpPose(from, to, ease(setupT));
        // (going into the hip's flexion or extension, or home from it, the knee keeps to the way it
        // bends with the hip, but for what it is off that way at the start, which fades out on the
        // way: so from the rest pose it stays on it throughout)
        if (isHipFlexion(state.movement) && state.sides.includes(s) && pose.knee !== undefined) {
          const off0 = from.knee - companionKnee(from.hipFlex, r), off1 = to.knee - companionKnee(to.hipFlex, r);
          pose.knee = companionKnee(pose.hipFlex, r) + off0 + (off1 - off0) * ease(setupT);
        }
      } else if (isHipFlexion(state.movement) && state.sides.includes(s) && pose.knee !== undefined) {
        // (the knee bends with the hip: HIP_KNEE_BEND)
        pose.knee = companionKnee(pose.hipFlex, r);
      }
      poses[s] = pose;
    }
    // the pelvis' tilt (HIP_TILT_FLEX, HIP_TILT_EXT): by the thigh that asks for the most
    let tilt = 0;
    for (const s of ['right', 'left']) {
      const t = poses[s].hipFlex === undefined ? 0 : pelvicTilt(poses[s].hipFlex);
      if (Math.abs(t) > Math.abs(tilt)) tilt = t;
    }
    for (const s of ['right', 'left']) if (poses[s].hipTilt !== undefined) poses[s].hipTilt = tilt;
    // the trunk at rest while the joints' rigs and the muscles' shapers work
    let whole = spine && (spine.posed || !spine.isRest() || isSpine());
    if (spine) {
      const sp = spineTarget(setupT);
      // (the lumbar spine bends the other way as the pelvis tilts, so the trunk stays upright)
      if (tilt) { sp.pvTilt = tilt; sp.spFlex = (sp.spFlex || 0) + tilt; } else sp.pvTilt = 0;
      spine.setPose(sp);
      if (!spine.isRest()) whole = true;
      spine.toRest();
    }
    for (const s of ['right', 'left']) {
      rigs[s].setPose(poses[s]);
      if (!whole) rigs[s].updateMatrixWorld();
    }
    if (whole) root.updateMatrixWorld(true);
    const lit = state.phase === 'sweep' || (state.phase === 'hold' && state.p > 0);
    const sp = isSpine(), tw = toward();
    // In the ankle's, the wrist's and the forearm's movements the muscles keep no swell
    // of their own as they light up: their shape follows the joints' angles alone (they thicken
    // as they shorten), so nothing jumps as the sweep starts or as they go out on the way home.
    const mvj = state.movement;
    // (and while the forearm's are played, from the setup to the way home, the muscles that turn
    // it are shaped by their length alone on the sides that play it: ArmRig.pronByLength)
    for (const s of ['right', 'left']) {
      const arm = rigs[s].arm;
      if (!arm) continue;
      const t = !!mvj && mvj.joint === 'radio_ulnar' && state.sides.includes(s);
      if (arm.turning !== t) { arm.turning = t; arm.version++; }
    }
    // (and while the shoulder's medial or lateral rotation is played, the muscles that rotate the
    // arm: ShoulderRig.rotByLength)
    const rotating = !!mvj && isRotation(mvj);
    for (const s of ['right', 'left']) {
      const sh = rigs[s].shoulder;
      if (!sh) continue;
      const t = rotating && state.sides.includes(s);
      if (sh.turning !== t) { sh.turning = t; sh.version++; }
    }
    // (and the hip's, the muscles that rotate the thigh: HipRig.rotByLength)
    const hipRotating = !!mvj && isRotation(mvj, 'hip');
    for (const s of ['right', 'left']) {
      const hp = rigs[s].hip;
      if (!hp) continue;
      const t = hipRotating && state.sides.includes(s);
      if (hp.turning !== t) { hp.turning = t; hp.version++; }
      // (and in its flexion and extension, the muscles that cross the hip)
      const f = isHipFlexion(mvj) && state.sides.includes(s);
      if (hp.flexing !== f) { hp.flexing = f; hp.version++; }
    }
    // (and the knee's, for its contact pass: LegRig.turning)
    const kneeRotating = !!mvj && mvj.joint === 'knee' && mvj.movement.includes('rotation');
    for (const s of ['right', 'left']) {
      const lg = rigs[s].leg;
      if (lg) lg.turning = kneeRotating && state.sides.includes(s);
    }
    // (and in the hip's flexion and extension)
    const swell = mvj && (mvj.joint === 'ankle' || mvj.joint === 'wrist' || mvj.joint === 'radio_ulnar' || rotating || hipRotating || isHipFlexion(mvj)) ? 0 : 1;
    for (const [id, bySide] of muscles) {
      for (const [s, shaper] of Object.entries(bySide)) {
        const on = lit && (sp ? spineSideWorks(state.movement, id, s, tw) : state.sides.includes(s));
        const a = on ? effort(state.movement, id, state.p) : 0;
        shaper.update(a, on && a ? partsOf(state.movement, id) : null, swell);
      }
    }
    for (const fn of posts) fn();
    // then the trunk in its pose, and its muscles carried with it
    if (spine) {
      spine.toPose();
      if (!spine.isRest()) root.updateMatrixWorld(true);
      for (const sk of skins) sk.skin();
    }
    if (onChange) onChange(info());
  }

  function info() {
    const side = state.sides.includes('right') ? 'right' : 'left';
    const pose = rigs[side].pose;   // (keeps the scapula's share, a hidden key)
    if (spine) Object.assign(pose, spine.pose);
    return { movement: state.movement, phase: state.phase, p: state.p, pose, rest: spine ? { ...rigs[side].restPose, ...spine.restPose } : rigs[side].restPose, playing: state.phase === 'setup' || state.phase === 'sweep' || state.phase === 'home' };
  }

  function step(dt) {
    if (state.phase === 'setup' || state.phase === 'home') {
      state.t += dt / SETUP;
      if (state.t >= 1) {
        if (state.phase === 'home') {
          // exactly the rest pose, so the muscles are exactly their source shapes again
          state.phase = 'idle'; state.movement = null; state.p = 0; apply(); return;
        }
        state.phase = 'sweep'; state.t = 0; state.p = 0;
        apply();
        return;
      }
      apply(state.t);
    } else if (state.phase === 'sweep') {
      state.t += (dt * state.speed) / SWEEP;
      state.p = ease(Math.min(1, state.t));
      if (state.t >= 1) { state.p = 1; state.phase = 'hold'; }
      apply();
    }
  }

  return {
    register, play, scrub, reset, step, info,
    state: () => ({ movement: state.movement, phase: state.phase, sides: state.sides }),
    addPost: (fn) => { posts.push(fn); fn(); },
    runPosts: () => { for (const fn of posts) fn(); },
    setSpeed: (s) => { state.speed = s; },
    get busy() { return state.phase !== 'idle'; },
  };
}
