import * as THREE from 'three';

// Joint rig of the arm, and how a muscle that crosses a moving joint changes shape.
//
// Coordinates are those of skeleton.glb: metres, +Y up, the body faces +Z, the person's left is +X.
//
// The rig
// -------
// Bones turn about their pivots, but the elbow and the forearm turn about fitted axes
// (models/joint_axes.json), so the rig adds two nodes per arm and hangs the bones on them:
//   Humerus ─ Elbow hinge (on the elbow axis) ─ Carrying angle (see setUpCarry) ─ Ulna
//                                                  └─ Forearm rotation (on the radial head to ulnar head axis) ─ Radius
//                                                 └─ Wrist flexion ─ Wrist deviation (both at the head of the capitate) ─ hand
// The bones keep their world position when they are hung there, so the rest pose is unchanged.
// The hand (the scaphoid and the lunate, and every bone hung below them) turns at the wrist as
// one piece, about the head of the capitate, where the wrist's axes of flexion and deviation
// cross. Its flexion axis runs across the hand, from the base of the index finger's metacarpal
// to the little finger's, at right angles to the forearm; its deviation axis runs from the
// palm to the back of the hand, at right angles to both.
//
// The pose of one arm, in degrees:
//   elbow   elbow flexion (0 = straight; the source skeleton stands with its elbows bent about
//           12 degrees, which is the rest pose, rig.restPose)
//   pron    forearm pronation counted from full supination (0 = the anatomical position, palm forward;
//           90 = mid-way, thumb forward; 180 = full pronation, palm back)
//   flex    wrist flexion (palm toward the forearm); negative is extension
//   dev     wrist ulnar deviation (little finger toward the forearm); negative is radial deviation
//
// How a muscle changes shape
// --------------------------
// Each muscle that pulls between two bones that can move apart has a line of action from its
// origin (the centre of the part that lies on the origin bone) to its insertion (the same on
// the insertion bone). At load every vertex is stored relative to that line: how far along it
// (u) and its offset across it. When the bones move:
//   * The line becomes a smooth curve from the moved origin to the moved insertion, that
//     leaves each end along that bone's own turn of the rest line, for as far as the muscle
//     lies on that side of the elbow. At rest the curve is the straight rest line. A muscle that
//     crosses the elbow has its curve found as if the elbow had not turned, then bent round the
//     elbow (bendAtElbow): wrapped taut over the back of the joint, bowstringing across the front.
//     The elbow's contact pass (elbow-contact.js) then keeps the muscles of the arm out of the bones
//     and each other.
//   * Tendons keep their length; the fleshy belly takes up all of the change in length.
//   * Each cross-section is carried along the curve with a frame that starts as the origin
//     bone's and is turned about the curve to end as the insertion bone's. Beyond its ends,
//     the muscle rides rigidly on the end's bone.
//   * A working muscle's belly thickens as it shortens (muscle keeps its volume) and a little
//     with the effort itself. The growth is about the deep side of each cross-section (the side
//     toward the bone), so the belly rises away from the bone instead of sinking into it.
//     A resting muscle that is shortened goes slack and keeps its thickness; one that is
//     stretched thins a little.
//   * A muscle that crosses the wrist bends round it with the hand: its curve is first found as if
//     the wrist were straight, and then the stretch of the curve within 2 cm of the wrist (the
//     length of the carpus that the tendons pass over) turns with the hand by degrees, about
//     the head of the capitate. So the tendons keep their distance from the wrist's centre and
//     wrap round it, as the retinacula hold them, instead of cutting across the bend; those on
//     the outside of the bend lengthen and those on the inside shorten, and the belly takes it.
//   * A muscle whose insertion turns with the radius (on the radius, or past the wrist on the
//     hand) is shaped as if the forearm were fully supinated, then wound round the forearm's
//     turning axis (setUpTwist): each vertex turns about the axis by its own share of the
//     radius' turn, so it keeps its distance from the axis and spirals round the ulna instead
//     of cutting across the forearm. The share is none at the origin and all at the insertion;
//     in between, what lies on the humerus or the ulna stays with them, and what lies clear of
//     them wrings evenly from the head of the radius to the wrist. The belly takes up its
//     moment arm for pronation times the angle (PRON_ARMS, pronExcursion), whatever the length
//     of its wound path, as at the wrist.
// With the bones at rest and the muscle at rest, the shape is exactly the source mesh (but for the
// carrying angle's turn at the elbow, which the rest pose has).

const DEG = Math.PI / 180;
const WRIST_ZONE = 0.02;      // half the length of the stretch of a tendon that bends round the wrist
const SHOULDER_ZONE = 0.05;   // how far down the humerus a muscle from the scapula bends round its head
const ROT_ORIGIN = 0.03;      // the stretch from the origin over which such a muscle comes to turn with the humerus as the arm rotates
const HEAD_CLEAR = 0.03;      // how far from the centre of the humeral head such a muscle's line keeps
const ELBOW_ZONE = 0.025;     // half the length of the stretch of a muscle that bends round the elbow
const ELBOW_INSIDE_ZONE = 0.045;   // the same, on the inside of the bend
const ORIGIN_ZONE = 0.015;    // the stretch over which a muscle from an epicondyle turns
const TWIST_TOUCH = 0.006;    // how quickly a bone's hold on the forearm's soft parts fades with distance (twist)
const TWIST_FREE = 0.012;     // the distance at which the forearm's even wring counts as much as a bone's hold
const TWIST_END = 0.02;       // the stretch at each end of a forearm muscle over which it comes to ride on its bone
const ELBOW_SIDE = 0.004;     // nearer the elbow's axis than this, a muscle turns round it on neither side
const CARRY = 12;             // the carrying angle with the elbow straight, degrees
const CARRY_FADE = 120;       // the elbow angle by which it has eased back to the source's
const CARRY_PIVOT = 0.015;    // how far medial to the hinge's centre the forearm turns for it
// The moment arm of each muscle that crosses the wrist for its flexion (m; negative for the
// extensors), near the neutral wrist, from published cadaver measurements (approximate: Horii et
// al. 1993, Gonzalez et al. 1997, Loren et al. 1996). Through the wrist's flexion and extension
// each belly shortens (or stretches) by its moment arm times the angle (wristExcursion), whatever
// the length of its path round the wrist; the tendons keep their length and slide.
export const WRIST_ARMS = {
  flexor_carpi_radialis: 0.015, flexor_carpi_ulnaris: 0.016, palmaris_longus: 0.016,
  flexor_digitorum_superficialis: 0.014, flexor_digitorum_profundus: 0.012, flexor_pollicis_longus: 0.01,
  abductor_pollicis_longus: 0.004, extensor_pollicis_brevis: 0.002,
  extensor_carpi_radialis_longus: -0.008, extensor_carpi_radialis_brevis: -0.013, extensor_carpi_ulnaris: -0.006,
  extensor_digitorum: -0.011, extensor_digiti_minimi: -0.009, extensor_indicis: -0.009, extensor_pollicis_longus: -0.008,
};
// The moment arm of each muscle that crosses the wrist for its radial deviation (m; negative for
// those that deviate it to the ulnar side), near the neutral wrist with the palm forward, from the
// same published cadaver measurements (approximate: Horii et al. 1993, Gonzalez et al. 1997, as in
// Holzbaur et al. 2005). Through radial and ulnar deviation each belly shortens (or stretches) by
// its moment arm times the angle, whatever the length of its path round the wrist.
export const WRIST_DEV_ARMS = {
  flexor_carpi_radialis: 0.009, flexor_carpi_ulnaris: -0.016, palmaris_longus: 0.001,
  flexor_digitorum_superficialis: -0.002, flexor_digitorum_profundus: -0.003, flexor_pollicis_longus: 0.006,
  abductor_pollicis_longus: 0.014, extensor_pollicis_brevis: 0.013,
  extensor_carpi_radialis_longus: 0.015, extensor_carpi_radialis_brevis: 0.01, extensor_carpi_ulnaris: -0.018,
  extensor_digitorum: -0.002, extensor_digiti_minimi: -0.008, extensor_indicis: -0.001, extensor_pollicis_longus: 0.006,
};
// the wrist's muscles are shaped by length alone from this many degrees of flexion, extension or
// deviation
const WRIST_BY_LENGTH = 4;
// The fingers' companion of the wrist's turn (tenodesis), degrees at each joint, at the end of the
// range: as the wrist extends the long flexors' tendons tighten and curl the relaxed fingers; as
// it flexes the long extensors' tighten and open them (no further than straight).
const TENODESIS_CURL = { mcp: 20, pip: 25, dip: 12 }, TENODESIS_CURL_AT = 70;
const TENODESIS_OPEN = { mcp: 10, pip: 12, dip: 6 }, TENODESIS_OPEN_AT = 80;

// The bones each muscle that crosses the elbow or the forearm joints pulls between. Only
// these change shape; every other muscle rides rigidly on its bone. 'wrap' marks the two
// muscles that only wind round the forearm's turning axis between the ulna and the radius.
// 'digits' marks the muscles whose tendons run on into the fingers or the thumb: their line of
// action ends at one bone of the hand, and their slips in the digits bend with the digits'
// joints (DigitSlips).
export const ATTACHMENTS = {
  biceps_brachii: ['Scapula', 'Radius'],
  brachialis: ['Humerus', 'Ulna'],
  triceps_brachii: ['Scapula', 'Ulna'],
  pronator_teres: ['Humerus', 'Radius'],
  flexor_carpi_radialis: ['Humerus', 'Second metacarpal bone'],
  palmaris_longus: ['Humerus', 'Third metacarpal bone'],
  flexor_digitorum_superficialis: ['Humerus', 'Third metacarpal bone', 'digits'],
  flexor_carpi_ulnaris: ['Humerus', 'Pisiform bone'],
  flexor_digitorum_profundus: ['Ulna', 'Third metacarpal bone', 'digits'],
  flexor_pollicis_longus: ['Radius', 'First metacarpal bone', 'digits'],
  pronator_quadratus: ['Ulna', 'Radius', 'wrap'],
  brachioradialis: ['Humerus', 'Radius'],
  extensor_carpi_radialis_longus: ['Humerus', 'Second metacarpal bone'],
  extensor_carpi_radialis_brevis: ['Humerus', 'Third metacarpal bone'],
  anconeus: ['Humerus', 'Ulna'],
  extensor_digitorum: ['Humerus', 'Third metacarpal bone', 'digits'],
  extensor_digiti_minimi: ['Humerus', 'Fifth metacarpal bone', 'digits'],
  extensor_carpi_ulnaris: ['Humerus', 'Fifth metacarpal bone'],
  supinator: ['Ulna', 'Radius', 'wrap'],
  abductor_pollicis_longus: ['Ulna', 'First metacarpal bone', 'digits'],
  extensor_pollicis_brevis: ['Radius', 'First metacarpal bone', 'digits'],
  extensor_pollicis_longus: ['Ulna', 'First metacarpal bone', 'digits'],
  extensor_indicis: ['Ulna', 'Second metacarpal bone', 'digits'],
};

// The moment arm of each muscle that crosses the forearm's joints for pronation (m; negative for
// those that supinate), at full supination, mid-way and full pronation (pron 0, 90, 180), linear
// in between: approximate published cadaver values (Haugstvedt et al. 2001, Gonzalez et al. 1996,
// as in Holzbaur et al. 2005). The biceps hardly supinates from full supination, where its tendon
// has unwound from the radius' tuberosity, and most from mid-way on; the brachioradialis pronates
// from supination and supinates from pronation, toward mid-way. Through pronation and supination
// each belly shortens (or stretches) by the integral of its moment arm over the angle, whatever
// the length of its wound path; a muscle not listed keeps its length.
export const PRON_ARMS = {
  pronator_teres: [0.008, 0.007, 0.005], pronator_quadratus: [0.005, 0.006, 0.005],
  supinator: [-0.006, -0.006, -0.005], biceps_brachii: [-0.002, -0.009, -0.010],
  brachioradialis: [0.004, 0, -0.004],
  flexor_carpi_radialis: [0.003, 0.003, 0.002], palmaris_longus: [0.001, 0.001, 0.001],
  extensor_carpi_radialis_longus: [0.002, 0, -0.002], extensor_carpi_radialis_brevis: [0.001, 0, -0.001],
  abductor_pollicis_longus: [-0.003, -0.003, -0.002], extensor_pollicis_longus: [-0.002, -0.002, -0.002],
};
// (the extensor pollicis brevis is left out: its belly in the source mesh is only about 2 mm long)
// The pronator quadratus and the supinator wrap round the radius, so the line between where they
// lie on their bones (2 to 2.5 cm) is much shorter than their fibres: their bellies take the
// excursion as a share of these fibre lengths, with the forearm fully supinated (m; approximate,
// Lieber et al. 1992, Holzbaur et al. 2005).
const PRON_FIBRE = { pronator_quadratus: 0.04, supinator: 0.045 };
// the muscles that do the turning: shaped by their length alone while it is played (pronByLength)
const PRON_MOVERS = new Set(['pronator_teres', 'pronator_quadratus', 'supinator', 'biceps_brachii', 'brachioradialis']);

// (the soft floor round the centre of the femoral head that a two-joint muscle's straight stretch
// keeps to, in the hip's flexion and extension: MuscleDeformer.bendAtShoulder)
const CLEAR_BAND = 0.008;
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export function rotAbout(point, axis, angle) {
  return new THREE.Matrix4().makeTranslation(point.x, point.y, point.z)
    .multiply(new THREE.Matrix4().makeRotationAxis(axis, angle))
    .multiply(new THREE.Matrix4().makeTranslation(-point.x, -point.y, -point.z));
}

// ------------------------------------------------------------------ the rig of one arm
export class ArmRig {
  constructor(side, axes, bones, root, hand) {
    this.side = side;
    const mx = side === 'right' ? 1 : -1;   // the axes are stored for the right arm
    const v = (a) => new THREE.Vector3(a[0] * mx, a[1], a[2]);
    this.shoulder = v(axes.shoulder_centre);
    this.elbowPoint = v(axes.elbow_point);
    this.elbowAxis = v(axes.elbow_axis).normalize();
    // the axis the radius turns about, through the centres of the radial head and the ulnar head
    // (tools/fit_forearm_axis.py); the forearm's long line, for the wrist's axes (below), is the
    // first fit's
    this.forearmPoint = v(axes.pronation_point || axes.forearm_point);
    this.forearmAxis = v(axes.pronation_axis || axes.forearm_axis).normalize();
    const forearmLine = v(axes.forearm_axis).normalize();
    this.ulnarHead = v(axes.ulnar_head);
    const s = side === 'right' ? 'r' : 'l';
    this.humerus = bones.get(`Humerus.${s}`);
    const ulna = bones.get(`Ulna.${s}`);
    const radius = bones.get(`Radius.${s}`);
    root.updateMatrixWorld(true);
    const local = (obj, world) => obj.worldToLocal(world.clone());
    this.elbow = new THREE.Object3D();
    this.elbow.name = `Elbow hinge.${s}`;
    this.elbow.position.copy(local(this.humerus, this.elbowPoint));
    this.humerus.add(this.elbow);
    this.elbow.updateMatrixWorld(true);
    // The carrying angle (see carryTurn): a small sideways turn of the forearm, between the hinge
    // and the forearm's bones, about a line from the front of the elbow to the back through the
    // trochlea (CARRY_PIVOT medial to the hinge's centre), where the ulna's notch sits on it.
    this.lateral = new THREE.Vector3(side === 'right' ? -1 : 1, 0, 0);
    this.eLat = this.elbowAxis.clone().multiplyScalar(this.elbowAxis.dot(this.lateral) > 0 ? 1 : -1);
    this.carryPoint = this.elbowPoint.clone().addScaledVector(this.eLat, -CARRY_PIVOT);
    this.carry = new THREE.Object3D();
    this.carry.name = `Elbow carrying angle.${s}`;
    this.carry.position.copy(local(this.elbow, this.carryPoint));
    this.elbow.add(this.carry);
    this.elbow.updateMatrixWorld(true);
    this.forearm = new THREE.Object3D();
    this.forearm.name = `Forearm rotation.${s}`;
    this.forearm.position.copy(local(this.carry, this.forearmPoint));
    this.carry.add(this.forearm);
    this.elbow.updateMatrixWorld(true);
    this.carry.attach(ulna);       // attach() keeps the world position
    this.forearm.attach(radius);
    this.radius = radius;
    // The wrist: at the head of the capitate (its contact with the lunate), with the axes from
    // the hand's own bones (see above).
    const at = (id) => bones.get(`${id}.${s}`).getWorldPosition(new THREE.Vector3());
    this.wristPoint = at('Capitate bone');
    this.handTip = at('Proximal phalanx of third finger of hand');   // head of the third metacarpal
    const down = forearmLine.clone().multiplyScalar(forearmLine.y > 0 ? -1 : 1);   // toward the hand
    this.forearmDown = down;
    const across = at('Fifth metacarpal bone').sub(at('Second metacarpal bone'));
    this.flexAxis = across.addScaledVector(down, -across.dot(down)).normalize();
    this.devAxis = down.clone().cross(this.flexAxis).normalize();
    this.wristFlex = new THREE.Object3D();
    this.wristFlex.name = `Wrist flexion.${s}`;
    this.wristFlex.position.copy(local(this.forearm, this.wristPoint));
    this.forearm.add(this.wristFlex);
    this.wristDev = new THREE.Object3D();
    this.wristDev.name = `Wrist deviation.${s}`;
    this.wristFlex.add(this.wristDev);
    root.updateMatrixWorld(true);
    this.wristDev.attach(bones.get(`Scaphoid bone.${s}`));
    this.wristDev.attach(bones.get(`Lunate bone.${s}`));
    // Rotation signs from the anatomy rather than from the axes' directions: flexion brings
    // the forearm forward (+Z); pronation swings the lateral side of the forearm forward.
    const below = this.elbowPoint.clone().add(new THREE.Vector3(0, -0.1, 0)).applyMatrix4(rotAbout(this.elbowPoint, this.elbowAxis, 0.5));
    this.sgnE = below.z > this.elbowPoint.z ? 1 : -1;
    // the way the front of the forearm moves as the elbow bends, at right angles to the axis
    const b0 = this.elbowPoint.clone().add(new THREE.Vector3(0, -0.1, 0));
    this.flexDir = b0.clone().applyMatrix4(rotAbout(this.elbowPoint, this.elbowAxis, this.sgnE * 0.01)).sub(b0);
    this.flexDir.addScaledVector(this.elbowAxis, -this.flexDir.dot(this.elbowAxis)).normalize();
    this.humerusDown = this.elbowPoint.clone().sub(this.shoulder).normalize();
    const lateral = new THREE.Vector3(side === 'right' ? -1 : 1, 0, 0);
    const p0 = this.forearmPoint.clone().addScaledVector(this.forearmAxis, 0.18).addScaledVector(lateral, 0.02);
    const p1 = p0.clone().applyMatrix4(rotAbout(this.forearmPoint, this.forearmAxis, 0.3));
    this.sgnP = p1.z > p0.z ? 1 : -1;
    // Wrist flexion brings the fingers forward (the palm faces forward at rest); ulnar
    // deviation brings them toward the body's midline.
    const tip = this.wristPoint.clone().addScaledVector(down, 0.08);
    this.sgnF = tip.clone().applyMatrix4(rotAbout(this.wristPoint, this.flexAxis, 0.3)).z > tip.z ? 1 : -1;
    const medial = side === 'right' ? 1 : -1;
    this.sgnD = (tip.clone().applyMatrix4(rotAbout(this.wristPoint, this.devAxis, 0.3)).x - tip.x) * medial > 0 ? 1 : -1;
    // The source skeleton's elbow isn't quite straight: measure how far it is bent (the angle
    // between the humerus and the forearm, about the elbow axis), so the pose gives the true
    // angle and the movement can start from a straight elbow.
    const h = this.elbowPoint.clone().sub(this.shoulder), f = this.ulnarHead.clone().sub(this.elbowPoint);
    h.addScaledVector(this.elbowAxis, -h.dot(this.elbowAxis));
    f.addScaledVector(this.elbowAxis, -f.dot(this.elbowAxis));
    this.restElbow = Math.round(10 * this.sgnE * Math.atan2(h.clone().cross(f).dot(this.elbowAxis), h.dot(f)) / DEG) / 10;
    root.updateMatrixWorld(true);
    this.handRestInv = this.wristDev.matrixWorld.clone().invert();
    this.humerusRestInv = this.humerus.matrixWorld.clone().invert();
    this.carryRestInv = this.carry.matrixWorld.clone().invert();
    const rest = { elbow: this.restElbow, pron: 0, flex: 0, dev: 0 };
    this.setUpHand(hand, bones, root, v, s, rest);
    this.restPose = Object.freeze(rest);
    this.pose = { ...this.restPose };
    this.setUpCarry();
    root.updateMatrixWorld(true);
    this.version = 0;
    this.turning = false;   // (pronByLength)
  }

  // The carrying angle. With the elbow straight and the palm forward, the forearm angles outward
  // from the line of the humerus, by about 10 to 15 degrees in adults, and the angle fades as the
  // elbow bends, so the bent forearm lies over the front of the arm and the hand comes to the
  // shoulder. The source skeleton's forearm leans a few degrees inward instead (`carrySource`,
  // measured below), so the forearm is turned outward by the difference, a turn that depends
  // only on the elbow's angle. It is measured as the angle between the humerus' shaft and the
  // forearm's line (from the elbow's centre to the head of the capitate), in the arm's frontal
  // plane (the plane of the shaft and the line across the epicondyles), with the elbow straight.
  // The turn is about the line at right angles to the forearm's line and the elbow's axis,
  // through CARRY_PIVOT medial to the hinge's centre: there it rocks the trochlear notch on the
  // trochlea (within about 1.5 mm) instead of driving it into the humerus.
  setUpCarry() {
    const pts = (bone) => {
      const pos = bone.geometry.attributes.position, p = new THREE.Vector3(), out = [];
      for (let i = 0; i < pos.count; i++) out.push(p.fromBufferAttribute(pos, i).applyMatrix4(bone.matrixWorld).clone());
      return out;
    };
    const H = pts(this.humerus);
    const h = shaftAxis(H, 0.3, 0.8);
    // the epicondyles: the most medial and lateral points of the last 6 cm of the humerus
    const c = H.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(H.length);
    const tMax = Math.max(...H.map((p) => p.clone().sub(c).dot(h)));
    let lat = null, med = null;
    for (const p of H) {
      if (p.clone().sub(c).dot(h) < tMax - 0.06) continue;
      const x = p.dot(this.lateral);
      if (!lat || x > lat.dot(this.lateral)) lat = p;
      if (!med || x < med.dot(this.lateral)) med = p;
    }
    const epi = lat.clone().sub(med).normalize();
    const n = h.clone().cross(epi).normalize();
    // the forearm's line with the elbow straight
    const f = this.wristPoint.clone().sub(this.elbowPoint).normalize()
      .applyAxisAngle(this.elbowAxis, -this.sgnE * this.restElbow * DEG);
    const inPlane = (x) => x.clone().addScaledVector(n, -x.dot(n)).normalize();
    const hp = inPlane(h), fp = inPlane(f);
    const toLat = Math.sign(hp.clone().cross(epi).dot(n));
    this.carrySource = Math.round(10 * toLat * Math.atan2(hp.clone().cross(fp).dot(n), hp.dot(fp)) / DEG) / 10;
    // the turn's axis: rest frame, a turn by a positive angle takes the forearm outward
    const fr = this.wristPoint.clone().sub(this.elbowPoint).normalize();
    this.carryAxis = fr.clone().cross(this.eLat).normalize();
    this.carry.quaternion.setFromAxisAngle(this.carryAxis, this.carryTurn(this.restPose.elbow));
  }

  // The carrying angle for an elbow angle (degrees), and the turn that gives it (radians).
  // From CARRY with the elbow straight it eases back to the source skeleton's own angle by
  // CARRY_FADE (a few degrees inward, as measured in the body with the elbow bent), so with the
  // elbow fully bent the bones sit together exactly as the source has them, the coronoid process
  // in its fossa.
  carryingAngle(elbow) { return this.carrySource + (CARRY - this.carrySource) * (1 - smooth(0, CARRY_FADE, elbow)); }
  carryTurn(elbow) { return (this.carryingAngle(elbow) - this.carrySource) * DEG; }

  // How the forearm has turned at the elbow (the hinge and the carrying angle), as a world matrix:
  // the move of everything below the elbow less the humerus' own.
  elbowDelta() {
    const DC = this.carry.matrixWorld.clone().multiply(this.carryRestInv);
    return DC.multiply(this.humerus.matrixWorld.clone().multiply(this.humerusRestInv).invert());
  }

  // Whether a muscle from originBone to insertBone crosses the elbow.
  crossesElbow(originBone, insertBone) {
    return isAncestor(this.elbow, insertBone) && !isAncestor(this.elbow, originBone);
  }

  // The fingers and the thumb: a joint node on each fitted axis (models/joint_axes.json, "hand"),
  // between the bone nearer the wrist and the one beyond it, which hangs on the node. Each
  // finger turns at its MCP, PIP and DIP joints; the thumb at its CMC joint (abduction) and its
  // IP joint. A positive turn brings the farther bone the way the joint's `toward` points (the
  // palm for the fingers and for thumb abduction, the thumb's own palmar side at its IP joint).
  // Like the elbow, the source skeleton's fingers are a little bent: each joint's rest angle is
  // measured between the long axes of its two bones, so the pose gives true angles.
  setUpHand(hand, bones, root, v, s, rest) {
    this.handJoints = [];
    this.digits = [];
    if (!hand) return;
    const at = (bone) => bone.getWorldPosition(new THREE.Vector3());
    const farthest = (bone, from) => {
      const pos = bone.geometry.attributes.position, p = new THREE.Vector3(), best = new THREE.Vector3();
      let bd = -1;
      for (let i = 0; i < pos.count; i++) {
        p.fromBufferAttribute(pos, i).applyMatrix4(bone.matrixWorld);
        const d = p.distanceToSquared(from);
        if (d > bd) { bd = d; best.copy(p); }
      }
      return best;
    };
    const byKey = {};
    for (const [key, j] of Object.entries(hand.joints)) {
      const near = bones.get(`${j.near}.${s}`), far = bones.get(`${j.far}.${s}`);
      if (!near || !far) continue;
      root.updateMatrixWorld(true);
      const point = v(j.point), axis = v(j.axis).normalize(), toward = v(j.toward).normalize();
      const node = new THREE.Object3D();
      node.name = `${key} joint.${s}`;
      node.position.copy(near.worldToLocal(point.clone()));
      near.add(node);
      root.updateMatrixWorld(true);
      node.attach(far);
      const c = new THREE.Box3().setFromObject(far).getCenter(new THREE.Vector3());
      const moved = c.clone().applyMatrix4(rotAbout(point, axis, 0.3)).sub(c);
      const sgn = moved.dot(toward) > 0 ? 1 : -1;
      byKey[key] = { key: key.toLowerCase(), node, point, axis, toward, sgn, near, far };
      this.handJoints.push(byKey[key]);
    }
    root.updateMatrixWorld(true);
    // the digits, each a chain of joints along a line from the wrist to the fingertip; the line
    // also carries the tendons that bend round those joints (see DigitSlips)
    const chain = (id, keys, start) => {
      const joints = keys.map((k) => byKey[k]);
      if (joints.some((j) => !j)) return;
      const last = joints[joints.length - 1];
      const tip = farthest(last.far, last.point);
      this.digits.push({ id, joints, line: [start, ...joints.map((j) => j.point), tip] });
    };
    for (const f of [2, 3, 4, 5]) chain(`finger${f}`, [`MCP${f}`, `PIP${f}`, `DIP${f}`], at(byKey[`MCP${f}`].near));
    // the thumb's line starts 2.5 cm back from its CMC joint along the first metacarpal, over the
    // carpus where its tendons run
    if (byKey.CMC1 && byKey.IP1) {
      const cmc = byKey.CMC1, ip = byKey.IP1;
      const back = cmc.point.clone().sub(at(ip.near)).normalize();
      const start = cmc.point.clone().addScaledVector(back, 0.025);
      const joints = [cmc, ip];
      const tip = farthest(ip.far, ip.point);
      this.digits.push({ id: 'thumb', joints, line: [start, cmc.point, at(ip.near), ip.point, tip] });
    }
    // rest angles: between the long axes of the two bones, about the joint's axis; for thumb
    // abduction, the first metacarpal's angle out of the plane of the palm
    for (const d of this.digits) {
      const pts = d.line;
      d.joints.forEach((j) => {
        const i = pts.indexOf(j.point);
        const a = pts[i].clone().sub(pts[i - 1]), b = pts[i + 1].clone().sub(pts[i]);
        a.addScaledVector(j.axis, -a.dot(j.axis));
        b.addScaledVector(j.axis, -b.dot(j.axis));
        // thumb abduction: how far the first metacarpal stands out of the plane of the palm
        j.rest = j.key === 'cmc1'
          ? Math.round(10 * Math.asin(b.normalize().dot(j.toward)) / DEG) / 10
          : Math.round(10 * j.sgn * Math.atan2(a.clone().cross(b).dot(j.axis), a.dot(b)) / DEG) / 10;
        rest[j.key] = j.rest;
      });
    }
  }

  setPose(pose) {
    const p = { ...this.restPose, ...pose };
    let same = true;
    for (const k of Object.keys(p)) if (p[k] !== this.pose[k]) { same = false; break; }
    if (same) return false;
    this.pose = p;
    this.elbow.quaternion.setFromAxisAngle(this.elbowAxis, this.sgnE * (p.elbow - this.restElbow) * DEG);
    this.carry.quaternion.setFromAxisAngle(this.carryAxis, this.carryTurn(p.elbow));
    this.forearm.quaternion.setFromAxisAngle(this.forearmAxis, this.sgnP * p.pron * DEG);
    this.wristFlex.quaternion.setFromAxisAngle(this.flexAxis, this.sgnF * p.flex * DEG);
    this.wristDev.quaternion.setFromAxisAngle(this.devAxis, this.sgnD * p.dev * DEG);
    for (const j of this.handJoints) j.node.quaternion.setFromAxisAngle(j.axis, this.turn(j));
    this.version++;
    return true;
  }

  // the joint a muscle's path bends round (see MuscleDeformer); the leg's rig gives its knee
  get hingePoint() { return this.elbowPoint; }

  // a hand joint's turn from rest, in radians, about its axis
  turn(j) { return j.sgn * (this.pose[j.key] + this.tenodesis(j.key) - j.rest) * DEG; }

  // The fingers' companion of the wrist's flexion and extension (none with the wrist straight, so
  // every other movement is as it was): the joints of the four fingers curl as the wrist extends
  // (up to TENODESIS_CURL) and open as it flexes (up to TENODESIS_OPEN, but not past straight).
  tenodesis(key) {
    const f = this.pose.flex;
    if (!f || key.length !== 4 || key[0] === 'c' || key[3] === '1') return 0;
    const kind = key.slice(0, 3);
    if (f < 0) return TENODESIS_CURL[kind] * smooth(0, TENODESIS_CURL_AT, -f);
    return -Math.min(Math.max(0, this.pose[key]), TENODESIS_OPEN[kind] * smooth(0, TENODESIS_OPEN_AT, f));
  }

  // How much a muscle that crosses the wrist is shortened by the wrist's flexion and deviation from
  // straight (negative: stretched), m. (dev is positive to the ulnar side.)
  wristExcursion(key) { return ((WRIST_ARMS[key] || 0) * this.pose.flex - (WRIST_DEV_ARMS[key] || 0) * this.pose.dev) * DEG; }

  // From none with the wrist straight to all of it WRIST_BY_LENGTH degrees on: how far the muscles
  // that cross the wrist are shaped by their length alone (MuscleDeformer.update).
  wristByLength() { return smooth(0, WRIST_BY_LENGTH, Math.max(Math.abs(this.pose.flex), Math.abs(this.pose.dev))); }

  // How much a muscle is shortened by the forearm's pronation from full supination (negative:
  // stretched), m: the integral of its moment arm (PRON_ARMS) from 0 to pron.
  pronExcursion(key) {
    const a = PRON_ARMS[key];
    if (!a || !this.pose.pron) return 0;
    const x = this.pose.pron, seg = (lo, hi, a0, a1) => {
      const t = Math.min(hi, Math.max(lo, x)) - lo;
      return (a0 * t + ((a1 - a0) * t * t) / (2 * (hi - lo))) * DEG;
    };
    return seg(0, 90, a[0], a[1]) + seg(90, 180, a[1], a[2]);
  }

  // How far the muscles that turn the forearm are shaped by their length alone
  // (MuscleDeformer.update): all of it while pronation or supination is played on this side
  // (`turning`, set by the player, from the setup to the way home), so they thicken as they
  // shorten and nothing jumps as they light up or go out; none otherwise.
  pronByLength() { return this.turning ? 1 : 0; }

  // (never, while the carrying angle turns the forearm from where the source skeleton has it)
  isRest() {
    if (this.carryTurn(this.pose.elbow) !== 0) return false;
    for (const k of Object.keys(this.restPose)) if (this.pose[k] !== this.restPose[k]) return false;
    return true;
  }

  // How the hand (everything beyond the wrist) has moved from rest, as a world matrix.
  handDelta() { return this.wristDev.matrixWorld.clone().multiply(this.handRestInv); }

  // Whether a muscle from originBone to insertBone crosses the wrist.
  crossesWrist(originBone, insertBone) {
    return isAncestor(this.wristFlex, insertBone) && !isAncestor(this.wristFlex, originBone);
  }

  // The joints between two bones (the origin bone is the nearer the body), each as the world
  // axis it turns about now and the signed angle it has turned through, for following the
  // wind of a muscle round the forearm past half a turn.
  // skipElbow: leave out the elbow (for a path found as if it had not turned; bendAtElbow).
  // skipForearm: leave out the forearm's turn (for a muscle wound round it after; MuscleDeformer.twist).
  jointsBetween(originBone, insertBone, skipElbow = false, skipForearm = false) {
    const out = [];
    for (const [node, axis, point, angle] of [
      ...(skipElbow ? [] : [[this.elbow, this.elbowAxis, this.elbowPoint, this.sgnE * (this.pose.elbow - this.restElbow) * DEG]]),
      ...(skipForearm ? [] : [[this.forearm, this.forearmAxis, this.forearmPoint, this.sgnP * this.pose.pron * DEG]]),
      [this.wristFlex, this.flexAxis, this.wristPoint, this.sgnF * this.pose.flex * DEG],
      [this.wristDev, this.devAxis, this.wristPoint, this.sgnD * this.pose.dev * DEG],
    ]) {
      if (!isAncestor(node, insertBone) || isAncestor(node, originBone)) continue;
      const w = axis.clone().transformDirection(node.parent.matrixWorld);
      out.push([w, angle, node.getWorldPosition(new THREE.Vector3())]);
    }
    return out;
  }

  // The forearm's turn now (pronation from full supination): the turning axis in the world, a point
  // on it, the angle (radians, about that axis), and U, the world turn that undoes it.
  forearmTurn() {
    const axis = this.forearmAxis.clone().transformDirection(this.forearm.parent.matrixWorld);
    const point = this.forearm.getWorldPosition(new THREE.Vector3());
    const angle = this.sgnP * this.pose.pron * DEG;
    return { axis, point, angle, U: rotAbout(point, axis, -angle) };
  }

  // The bones' long axes at rest, to tell which side of a muscle faces the bone.
  limbSegments() {
    return [[this.shoulder, this.elbowPoint], [this.elbowPoint, this.ulnarHead], [this.wristPoint, this.handTip]];
  }
}

// The long axis of a bone's shaft, pointing down: a line through the middles of slices across
// the bone between shares lo and hi of its length.
function shaftAxis(P, lo, hi) {
  const c = P.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(P.length);
  const principal = (Q, m) => {
    // power iteration on the covariance
    const C = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (const p of Q) {
      const x = p.x - m.x, y = p.y - m.y, z = p.z - m.z;
      C[0] += x * x; C[1] += x * y; C[2] += x * z; C[4] += y * y; C[5] += y * z; C[8] += z * z;
    }
    C[3] = C[1]; C[6] = C[2]; C[7] = C[5];
    const v = new THREE.Vector3(0, -1, 0);
    for (let k = 0; k < 60; k++) {
      v.set(C[0] * v.x + C[1] * v.y + C[2] * v.z, C[3] * v.x + C[4] * v.y + C[5] * v.z, C[6] * v.x + C[7] * v.y + C[8] * v.z).normalize();
    }
    return v.y > 0 ? v.negate() : v;
  };
  const a = principal(P, c);
  const t = P.map((p) => p.clone().sub(c).dot(a));
  const t0 = Math.min(...t), L = Math.max(...t) - t0;
  const mids = [];
  for (let k = 0; k < 9; k++) {
    const x0 = t0 + (lo + ((hi - lo) * k) / 9) * L, x1 = t0 + (lo + ((hi - lo) * (k + 1)) / 9) * L;
    const m = new THREE.Vector3();
    let w = 0;
    P.forEach((p, i) => { if (t[i] > x0 && t[i] < x1) { m.add(p); w++; } });
    if (w) mids.push(m.divideScalar(w));
  }
  return principal(mids, mids.reduce((s, p) => s.add(p), new THREE.Vector3()).divideScalar(mids.length));
}

export function isAncestor(node, obj) {
  for (let o = obj; o; o = o.parent) if (o === node) return true;
  return false;
}

// ------------------------------------------------------------------ tendons in the fingers
// A muscle whose tendons run on into the fingers or the thumb (the long flexors and extensors of
// the digits) has, beyond the wrist, one slip per digit it reaches. Each slip has a centreline
// (the middle of the tendon, every 2 mm along the digit's line from the wrist to its tip) and
// each of its vertices is stored as an arc length along that centreline and an offset across it.
// When the digit's joints turn:
//   * The centreline is carried with the bones. Where it runs on the outside of a bend (the
//     extensors over the knuckles as the fingers flex) it wraps round the joint, keeping its
//     distance from the joint's axis, over 5 mm each side of the joint or 0.8 times that
//     distance if more (as far as the next joint allows). Where it runs on the
//     inside (the flexors), it takes a smooth short cut across the bend instead of folding, over
//     up to 1.6 times its distance from the axis each side, as the pulleys of the tendon sheath
//     hold it.
//   * The tendon keeps its length and slides: its end stays on the bone it inserts on, and the
//     slip's length change, the tendon's excursion, is taken up proximally, mostly in the palm
//     (where the tendon is a plain cord) and by the belly in the forearm, which shortens (and,
//     working, thickens) for the flexors and is drawn out for the extensors (MuscleDeformer).
//   * Each cross-section turns with the bones it lies on.
// A vertex near more than one slip (where the slips of one muscle part in the palm) follows each
// in proportion to how near it is, so they part without a seam.
const BIN = 0.002;   // spacing of the centreline samples
const DZ = 0.005;    // half the stretch a tendon wraps over, on the outside of a bend (at least)
const NEAR = 0.025;  // vertices further than this from every digit's line are not in a slip
const TOE_SMOOTHING = 16;   // the toes' centrelines: about 6 mm either way

function lineProjector(line) {
  const A = [0];
  for (let k = 1; k < line.length; k++) A.push(A[k - 1] + line[k].distanceTo(line[k - 1]));
  const seg = new THREE.Vector3(), q = new THREE.Vector3();
  const project = (p) => {
    let bd = Infinity, bt = 0;
    for (let k = 0; k + 1 < line.length; k++) {
      seg.subVectors(line[k + 1], line[k]);
      const len = seg.length();
      let u = q.subVectors(p, line[k]).dot(seg) / (len * len);
      if (k > 0 || u > 0) u = Math.min(1, Math.max(0, u));   // before the start: negative
      const d = q.copy(line[k]).addScaledVector(seg, u).distanceTo(p);
      if (d < bd) { bd = d; bt = A[k] + u * len; }
    }
    return { t: bt, dist: bd };
  };
  return { A, project };
}

// index and fraction of t within ascending samples x (extrapolating past the ends)
function locate(x, t) {
  const n = x.length;
  if (t <= x[0]) return [0, (t - x[0]) / Math.max(1e-9, x[1] - x[0])];
  if (t >= x[n - 1]) return [n - 2, 1 + (t - x[n - 1]) / Math.max(1e-9, x[n - 1] - x[n - 2])];
  let lo = 0, hi = n - 2;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (x[mid] <= t) lo = mid; else hi = mid - 1; }
  return [lo, (t - x[lo]) / Math.max(1e-9, x[lo + 1] - x[lo])];
}

const lerp3 = (A, j, f, out) => out.set(
  A[3 * j] + f * (A[3 * j + 3] - A[3 * j]), A[3 * j + 1] + f * (A[3 * j + 4] - A[3 * j + 1]), A[3 * j + 2] + f * (A[3 * j + 5] - A[3 * j + 2]));

export class DigitSlips {
  // smoothing: how many times the centreline is smoothed. The toes' tendons have fewer vertices
  // to each 2 mm than the fingers', so their centrelines are smoothed more (TOE_SMOOTHING).
  // index: the mesh's triangles, to tell which digit each vertex's tendon goes to by following
  // the tendon along the surface (the toes': see below); without it, by the nearest digit's line.
  constructor(P, rig, smoothing = 2, index = null) {
    this.rig = rig;
    this.slips = [];
    const n = P.length / 3;
    const digits = rig.digits || [];
    if (!digits.length) return;
    const proj = digits.map((d) => lineProjector(d.line));
    const p = new THREE.Vector3();
    const T = digits.map(() => new Float32Array(n));
    const D = digits.map(() => new Float32Array(n));
    const best = new Int8Array(n).fill(-1);
    for (let i = 0; i < n; i++) {
      p.fromArray(P, 3 * i);
      let bd = NEAR;
      digits.forEach((d, c) => {
        const r = proj[c].project(p);
        T[c][i] = r.t; D[c][i] = r.dist;
        if (r.t > 0 && r.dist < bd) { bd = r.dist; best[i] = c; }
      });
    }
    // The toes' tendons fan out across the top and the sole of the foot from where they part, so
    // near their bases a tendon can lie nearer another toe's line than its own. With the mesh,
    // each vertex goes instead with the digit whose tendon it reaches first along the surface,
    // from the stretch of each slip over and beyond its first joint, where the tendons lie along
    // their own toes.
    if (index) {
      const adj = Array.from({ length: n }, () => []);
      for (let k = 0; k < index.length; k += 3) {
        for (const [a, b] of [[index[k], index[k + 1]], [index[k + 1], index[k + 2]], [index[k + 2], index[k]]]) {
          if (best[a] < 0 || best[b] < 0) continue;
          const w = Math.hypot(P[3 * a] - P[3 * b], P[3 * a + 1] - P[3 * b + 1], P[3 * a + 2] - P[3 * b + 2]);
          adj[a].push(b, w); adj[b].push(a, w);
        }
      }
      const dist = new Float64Array(n).fill(Infinity), lab = new Int8Array(n).fill(-1), done = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        const c = best[i];
        if (c < 0) continue;
        const d = digits[c], j0 = d.joints[0];
        const t0 = proj[c].A[d.line.indexOf(j0.point)];
        if (T[c][i] > t0 - 0.005) { dist[i] = 0; lab[i] = c; }
      }
      for (;;) {
        let a = -1, bd = Infinity;
        for (let i = 0; i < n; i++) if (!done[i] && dist[i] < bd) { bd = dist[i]; a = i; }
        if (a < 0) break;
        done[a] = 1;
        const nb = adj[a];
        for (let k = 0; k < nb.length; k += 2) {
          const b = nb[k], d = dist[a] + nb[k + 1];
          if (d < dist[b]) { dist[b] = d; lab[b] = lab[a]; }
        }
      }
      for (let i = 0; i < n; i++) if (lab[i] >= 0 && T[lab[i]][i] > 0) best[i] = lab[i];
    }
    digits.forEach((d, c) => {
      const own = [];
      let tEnd = 0;
      for (let i = 0; i < n; i++) if (best[i] === c) { own.push(i); tEnd = Math.max(tEnd, T[c][i]); }
      if (own.length < 8) return;
      const A = proj[c].A;
      // the joints it crosses (or reaches into, like the abductor pollicis longus at the base of
      // the thumb's metacarpal)
      const joints = d.joints.map((j) => ({ j, t: A[d.line.indexOf(j.point)] })).filter((x) => tEnd > x.t - 0.002);
      if (!joints.length) return;
      // centreline: the middle of each 2 mm of the slip
      const K = Math.max(2, Math.ceil(tEnd / BIN));
      const cen = Array.from({ length: K }, () => new THREE.Vector3());
      const cnt = new Float64Array(K);
      for (const i of own) {
        const k = Math.min(K - 1, Math.floor(T[c][i] / BIN));
        cen[k].x += P[3 * i]; cen[k].y += P[3 * i + 1]; cen[k].z += P[3 * i + 2]; cnt[k]++;
      }
      for (let k = 0; k < K; k++) if (cnt[k]) cen[k].divideScalar(cnt[k]);
      fillGaps(new Float64Array(K), cnt, cen);
      for (let r = 0; r < smoothing; r++) smoothVecs(cen);
      const tk = Float64Array.from({ length: K }, (_, k) => (k + 0.5) * BIN);
      const C = new Float64Array(3 * K), Tg = new Float64Array(3 * K), len = new Float64Array(K);
      cen.forEach((v, k) => v.toArray(C, 3 * k));
      for (let k = 1; k < K; k++) len[k] = len[k - 1] + cen[k].distanceTo(cen[k - 1]);
      const tg = new THREE.Vector3();
      for (let k = 0; k < K; k++) {
        tg.subVectors(cen[Math.min(K - 1, k + 1)], cen[Math.max(0, k - 1)]).normalize().toArray(Tg, 3 * k);
      }
      // frames carried along the rest centreline, starting square to the world
      const Q = [];
      let q = new THREE.Quaternion();
      const ta = new THREE.Vector3(), tb = new THREE.Vector3();
      for (let k = 0; k < K; k++) {
        if (k) q = new THREE.Quaternion().setFromUnitVectors(ta.fromArray(Tg, 3 * k - 3), tb.fromArray(Tg, 3 * k)).multiply(q);
        Q.push(q.clone());
      }
      const Qm = Q.map((x) => new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(x)).elements.slice());
      // each joint: which side of it the slip runs on, how far from its axis, and the stretch it bends over
      const at = (t, out) => { const [j, f] = locate(tk, t); return lerp3(C, j, f, out); };
      const js = joints.map(({ j, t }, m) => {
        const off = at(t, new THREE.Vector3()).sub(j.point);
        off.addScaledVector(j.axis, -off.dot(j.axis));
        const prev = m ? joints[m - 1].t : 0, next = m + 1 < joints.length ? joints[m + 1].t : Infinity;
        const room = 0.45 * Math.min(t - prev, next - t);
        const z = Math.min(Math.max(DZ, 0.8 * off.length()), room);
        return { joint: j, t, side: off.dot(j.toward) > 0 ? 1 : -1, z, W: Math.max(z, Math.min(1.6 * off.length(), room)) };
      });
      // where the slide is taken up: mostly before the first joint's stretch (the palm)
      const sB = js[0].t - js[0].W;
      const G = new Float64Array(K);
      for (let k = 1; k < K; k++) G[k] = G[k - 1] + (tk[k] < sB ? 1 : 0.1) * (len[k] - len[k - 1]);
      for (let k = 1; k < K; k++) G[k] /= G[K - 1];
      // the vertices near this slip
      const verts = [];
      const v = new THREE.Vector3();
      for (let i = 0; i < n; i++) {
        if (T[c][i] <= 0 || D[c][i] > NEAR) continue;
        const [j, f] = locate(tk, T[c][i]);
        const s0 = len[j] + f * (len[j + 1] - len[j]);
        lerp3(C, j, f, v);
        verts.push({ i, s0, d: v.distanceTo(p.fromArray(P, 3 * i)) });
      }
      this.slips.push({ digit: d.id, joints: js, K, tk, C, Tg, len, Qm, G, tEnd, own: own.length, verts });
    });
    if (!this.slips.length) return;
    // per vertex: the slips it follows, with weights, its arc length and its offset in the slip's frame
    const near = new Map();
    for (const [c, sl] of this.slips.entries()) for (const x of sl.verts) {
      if (!near.has(x.i)) near.set(x.i, []);
      near.get(x.i).push([c, x.s0, x.d]);
    }
    this.vi = []; this.vw = [];
    const off = new THREE.Vector3(), cen = new THREE.Vector3(), tg = new THREE.Vector3();
    for (const [i, list] of near) {
      const dmin = Math.min(...list.map((x) => x[2]));
      const fade = 1 - smooth(0.008, 0.02, dmin);
      if (fade <= 0) continue;
      const keep = list.filter((x) => x[2] < dmin + 0.004).map((x) => [...x, Math.exp(-(((x[2] - dmin) / 0.0015) ** 2))]);
      const tot = keep.reduce((a, x) => a + x[3], 0);
      const ws = [];
      for (const [c, s0, , w] of keep) {
        const sl = this.slips[c];
        const [j, f] = locate(sl.len, s0);
        const jj = Math.min(sl.K - 2, j), ff = Math.min(1, Math.max(0, f));
        lerp3(sl.C, jj, ff, cen);
        if (s0 < 0) cen.addScaledVector(tg.fromArray(sl.Tg, 0), s0);
        else if (s0 > sl.len[sl.K - 1]) cen.addScaledVector(tg.fromArray(sl.Tg, 3 * (sl.K - 1)), s0 - sl.len[sl.K - 1]);
        off.fromArray(P, 3 * i).sub(cen);
        // into the frame at s0 (transpose of the rest frame)
        const A = sl.Qm[jj], B = sl.Qm[jj + 1], m = 1 - ff;
        const R = A.map((a, e) => m * a + ff * B[e]);
        ws.push({ c, w: (fade * w) / tot, s0, ox: R[0] * off.x + R[1] * off.y + R[2] * off.z, oy: R[3] * off.x + R[4] * off.y + R[5] * off.z, oz: R[6] * off.x + R[7] * off.y + R[8] * off.z });
      }
      this.vi.push(i); this.vw.push(ws);
    }
    for (const sl of this.slips) delete sl.verts;
  }

  get active() { return this.slips.length > 0; }

  // Shape the slips for the hand's pose. Returns the mean change in the slips' length (the
  // tendon's excursion; negative when the fingers' joints have shortened it).
  pose() {
    const rig = this.rig;
    let sum = 0, wsum = 0;
    const m4 = new THREE.Matrix4(), M = new THREE.Matrix4(), v = new THREE.Vector3(), t3 = new THREE.Vector3();
    for (const sl of this.slips) {
      const th = sl.joints.map((x) => rig.turn(x.joint));
      sl.still = th.every((a) => Math.abs(a) < 1e-9);
      sl.delta = 0;
      if (sl.still) { wsum += sl.own; continue; }
      const { K, tk, C, Tg, Qm, joints, tEnd } = sl;
      // the inside of a bend: the side the far bone turns toward (flexion turns toward `toward`)
      const inside = joints.map((x, m) => x.side * Math.sign(th[m] * x.joint.sgn) > 0);
      const lohi = joints.map((x, m) => {
        const h = inside[m] ? x.W : x.z;
        const hi = Math.min(x.t + h, tEnd);
        return [hi - 2 * h, hi];
      });
      const Mt = (t, out) => {
        out.identity();
        joints.forEach((x, m) => {
          const w = smooth(lohi[m][0], lohi[m][1], t);
          if (w > 0) out.multiply(m4.copy(rotAbout(x.joint.point, x.joint.axis, th[m] * w)));
        });
        return out;
      };
      const Cd = new Float64Array(3 * K), Rd = [], Rk = [];
      const rot = new THREE.Matrix3();
      for (let k = 0; k < K; k++) {
        Mt(tk[k], M);
        v.fromArray(C, 3 * k).applyMatrix4(M).toArray(Cd, 3 * k);
        rot.setFromMatrix4(M);
        Rk.push(rot.clone());
      }
      // on the inside of a bend: a smooth short cut between the ends of the stretch
      joints.forEach((x, m) => {
        if (!inside[m] || lohi[m][1] >= tEnd - 1e-6) return;
        const [ta, tb] = lohi[m];
        const ends = [ta, tb].map((t) => {
          const [j, f] = locate(tk, t);
          const r = lerp3(C, j, f, new THREE.Vector3());
          const tr = lerp3(Tg, j, f, new THREE.Vector3()).normalize();
          const Mx = Mt(t, new THREE.Matrix4());
          return { r, tr, d: r.clone().applyMatrix4(Mx), td: tr.clone().transformDirection(Mx) };
        });
        const herm = (a, b, ta_, tb_, u, out) => {
          const mlen = a.distanceTo(b), u2 = u * u, u3 = u2 * u;
          return out.set(0, 0, 0).addScaledVector(a, 2 * u3 - 3 * u2 + 1).addScaledVector(ta_, (u3 - 2 * u2 + u) * mlen)
            .addScaledVector(b, -2 * u3 + 3 * u2).addScaledVector(tb_, (u3 - u2) * mlen);
        };
        const hr = new THREE.Vector3(), hd = new THREE.Vector3();
        for (let k = 0; k < K; k++) {
          if (tk[k] <= ta || tk[k] >= tb) continue;
          const u = (tk[k] - ta) / (tb - ta);
          herm(ends[0].r, ends[1].r, ends[0].tr, ends[1].tr, u, hr);
          herm(ends[0].d, ends[1].d, ends[0].td, ends[1].td, u, hd);
          v.fromArray(C, 3 * k).sub(hr).applyMatrix3(Rk[k]).add(hd).toArray(Cd, 3 * k);
        }
      });
      const lend = new Float64Array(K);
      for (let k = 1; k < K; k++) lend[k] = lend[k - 1] + Math.hypot(Cd[3 * k] - Cd[3 * k - 3], Cd[3 * k + 1] - Cd[3 * k - 2], Cd[3 * k + 2] - Cd[3 * k - 1]);
      for (let k = 0; k < K; k++) Rd.push(Rk[k].clone().multiply(new THREE.Matrix3().fromArray(Qm[k])).elements.slice());
      const Td = new Float64Array(3 * K);
      for (let k = 0; k < K; k++) {
        const a = Math.max(0, k - 1), b = Math.min(K - 1, k + 1);
        t3.set(Cd[3 * b] - Cd[3 * a], Cd[3 * b + 1] - Cd[3 * a + 1], Cd[3 * b + 2] - Cd[3 * a + 2]).normalize().toArray(Td, 3 * k);
      }
      sl.delta = lend[K - 1] - sl.len[K - 1];
      sl.def = { Cd, Rd, Td, lend };
      sum += sl.delta * sl.own; wsum += sl.own;
    }
    return wsum ? sum / wsum : 0;
  }

  // Each slip vertex's move, in the hand's rest frame, written into out[3i..] (added to what is there).
  displace(P, out) {
    const v = new THREE.Vector3(), cen = new THREE.Vector3(), tg = new THREE.Vector3();
    for (let n = 0; n < this.vi.length; n++) {
      const i = this.vi[n];
      let dx = 0, dy = 0, dz = 0;
      for (const x of this.vw[n]) {
        const sl = this.slips[x.c];
        if (sl.still) continue;
        const { Cd, Rd, Td, lend } = sl.def;
        const K = sl.K;
        // the slide: s0 moves by the slip's length change, taken up by G
        const [gj, gf] = locate(sl.len, x.s0);
        const g = x.s0 <= 0 ? 0 : x.s0 >= sl.len[K - 1] ? 1 : sl.G[gj] + gf * (sl.G[gj + 1] - sl.G[gj]);
        const s = x.s0 + sl.delta * g;
        const [j0, f0] = locate(lend, s);
        const j = Math.min(K - 2, j0), f = Math.min(1, Math.max(0, f0));
        lerp3(Cd, j, f, cen);
        if (s < 0) cen.addScaledVector(tg.fromArray(Td, 0), s);
        else if (s > lend[K - 1]) cen.addScaledVector(tg.fromArray(Td, 3 * (K - 1)), s - lend[K - 1]);
        const A = Rd[j], B = Rd[j + 1], m = 1 - f;
        v.set(
          m * (A[0] * x.ox + A[3] * x.oy + A[6] * x.oz) + f * (B[0] * x.ox + B[3] * x.oy + B[6] * x.oz),
          m * (A[1] * x.ox + A[4] * x.oy + A[7] * x.oz) + f * (B[1] * x.ox + B[4] * x.oy + B[7] * x.oz),
          m * (A[2] * x.ox + A[5] * x.oy + A[8] * x.oz) + f * (B[2] * x.ox + B[5] * x.oy + B[8] * x.oz)).add(cen);
        dx += x.w * (v.x - P[3 * i]); dy += x.w * (v.y - P[3 * i + 1]); dz += x.w * (v.z - P[3 * i + 2]);
      }
      out[3 * i] += dx; out[3 * i + 1] += dy; out[3 * i + 2] += dz;
    }
  }
}

// ------------------------------------------------------------------ one side of one muscle
const NB = 48;  // cross-sections along the line of action

function boneWorldPoints(bone, rest, box) {
  const out = [];
  if (!bone || !bone.geometry) return out;
  const pos = bone.geometry.attributes.position;
  const p = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i).applyMatrix4(rest);
    if (box.containsPoint(p)) out.push(p.x, p.y, p.z);
  }
  return out;
}

// Turn a muscle's path (its points, tangents and cross-sections' frames) by the world turn M, or
// by share(j) of it at sample j (slerped from none), about the point M leaves where it is.
function turnPath(path, M, share) {
  const { S, P, T, R, len } = path;
  const q = new THREE.Quaternion().setFromRotationMatrix(M), id = new THREE.Quaternion(), qj = new THREE.Quaternion();
  // the fixed point: t + Rc = c, so c = (I - R)^-1 t, found as a point on the axis
  const axis = new THREE.Vector3(q.x, q.y, q.z);
  if (axis.lengthSq() < 1e-16) return;
  const t = new THREE.Vector3().setFromMatrixPosition(M);
  const c = new THREE.Vector3();
  // any point p maps to Mp; the axis point nearest the origin solves (I - R) c = t on the plane
  // at right angles to the axis: c = t/2 + (a x t) / (2 tan(theta/2)), a the unit axis
  const s2 = axis.length(), theta = 2 * Math.atan2(s2, q.w);
  axis.divideScalar(s2);
  const tp = t.clone().addScaledVector(axis, -t.dot(axis));
  c.copy(tp).multiplyScalar(0.5).add(new THREE.Vector3().crossVectors(axis, tp).multiplyScalar(0.5 / Math.tan(theta / 2)));
  const v = new THREE.Vector3(), mq = new THREE.Matrix3(), mr = new THREE.Matrix3(), m4 = new THREE.Matrix4();
  for (let j = 0; j <= S; j++) {
    const f = share ? share(j) : 1;
    if (f <= 0) continue;
    qj.copy(id).slerp(q, f);
    const j3 = 3 * j;
    v.set(P[j3] - c.x, P[j3 + 1] - c.y, P[j3 + 2] - c.z).applyQuaternion(qj);
    P[j3] = c.x + v.x; P[j3 + 1] = c.y + v.y; P[j3 + 2] = c.z + v.z;
    v.fromArray(T, j3).applyQuaternion(qj).toArray(T, j3);
    mq.setFromMatrix4(m4.makeRotationFromQuaternion(qj));
    R[j] = mq.multiply(mr.fromArray(R[j])).elements.slice();
  }
  for (let j = 1; j <= S; j++) len[j] = len[j - 1] + Math.hypot(P[3 * j] - P[3 * j - 3], P[3 * j + 1] - P[3 * j - 2], P[3 * j + 2] - P[3 * j - 1]);
}

// The distance from each point of P to the nearest of the points Q (both flat x, y, z), found
// through a grid of 1 cm cells; capped at 10 cm.
function nearestDistances(P, Q, box) {
  const n = P.length / 3, out = new Float32Array(n).fill(0.1);
  if (!Q.length) return out;
  const C = 0.01, o = box.min;
  const nx = Math.ceil((box.max.x - o.x) / C) + 1, ny = Math.ceil((box.max.y - o.y) / C) + 1, nz = Math.ceil((box.max.z - o.z) / C) + 1;
  const cell = (x, y, z) => {
    const i = Math.min(nx - 1, Math.max(0, Math.floor((x - o.x) / C))), j = Math.min(ny - 1, Math.max(0, Math.floor((y - o.y) / C))), k = Math.min(nz - 1, Math.max(0, Math.floor((z - o.z) / C)));
    return [i, j, k];
  };
  const grid = new Map();
  for (let q = 0; q < Q.length; q += 3) {
    const [i, j, k] = cell(Q[q], Q[q + 1], Q[q + 2]);
    const key = i + nx * (j + ny * k);
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(q);
  }
  for (let v = 0; v < n; v++) {
    const x = P[3 * v], y = P[3 * v + 1], z = P[3 * v + 2];
    const [ci, cj, ck] = cell(x, y, z);
    let best = Infinity;
    for (let r = 0; r <= 10; r++) {
      if (best < ((r - 1) * C) ** 2) break;
      for (let k = ck - r; k <= ck + r; k++) for (let j = cj - r; j <= cj + r; j++) for (let i = ci - r; i <= ci + r; i++) {
        if (Math.max(Math.abs(i - ci), Math.abs(j - cj), Math.abs(k - ck)) !== r) continue;
        if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) continue;
        const list = grid.get(i + nx * (j + ny * k));
        if (!list) continue;
        for (const q of list) {
          const dx = x - Q[q], dy = y - Q[q + 1], dz = z - Q[q + 2];
          const d = dx * dx + dy * dy + dz * dz;
          if (d < best) best = d;
        }
      }
    }
    if (best < Infinity) out[v] = Math.min(0.1, Math.sqrt(best));
  }
  return out;
}

// Centre of the part of the muscle that lies on the bone: the vertices within 4 mm of the
// closest approach to the bone.
function contactCentre(P, bonePts) {
  const n = P.length / 3;
  const d = new Float32Array(n);
  let dmin = Infinity;
  for (let i = 0; i < n; i++) {
    const x = P[3 * i], y = P[3 * i + 1], z = P[3 * i + 2];
    let best = Infinity;
    for (let j = 0; j < bonePts.length; j += 3) {
      const dx = x - bonePts[j], dy = y - bonePts[j + 1], dz = z - bonePts[j + 2];
      const q = dx * dx + dy * dy + dz * dz;
      if (q < best) best = q;
    }
    d[i] = Math.sqrt(best);
    if (d[i] < dmin) dmin = d[i];
  }
  const c = new THREE.Vector3();
  let w = 0;
  for (let i = 0; i < n; i++) {
    if (d[i] > dmin + 0.004) continue;
    c.x += P[3 * i]; c.y += P[3 * i + 1]; c.z += P[3 * i + 2]; w++;
  }
  return { centre: c.divideScalar(w || 1), gap: dmin, d };
}

const EVERYWHERE = new THREE.Box3(new THREE.Vector3(-1e3, -1e3, -1e3), new THREE.Vector3(1e3, 1e3, 1e3));

// The point of the bone nearest the muscle, as contactCentre gives it.
function nearestOnBone(P, bonePts) {
  let best = Infinity, at = 0;
  for (let i = 0; i < P.length; i += 3) {
    for (let j = 0; j < bonePts.length; j += 3) {
      const dx = P[i] - bonePts[j], dy = P[i + 1] - bonePts[j + 1], dz = P[i + 2] - bonePts[j + 2];
      const q = dx * dx + dy * dy + dz * dz;
      if (q < best) { best = q; at = j; }
    }
  }
  return { centre: new THREE.Vector3(bonePts[at], bonePts[at + 1], bonePts[at + 2]), gap: Math.sqrt(best) };
}

function closestOnSegment(p, a, b) {
  const ab = b.clone().sub(a);
  const t = Math.min(1, Math.max(0, p.clone().sub(a).dot(ab) / ab.lengthSq()));
  return a.clone().addScaledVector(ab, t);
}

const COLORS = {
  belly: new THREE.Color(0xa3323a),
  bellyActive: new THREE.Color(0xf0524a),
  tendon: new THREE.Color(0xe4dccb),
  tendonActive: new THREE.Color(0xfff3dc),
};

export class MuscleDeformer {
  // mesh: the side's mesh (geometry in rest-pose world coordinates, hung on hangBone)
  constructor({ mesh, tendon, hangId, originId, insertId, bones, restWorld, rig, wrap = false, digits = false, beyondId = null, joins = false, shoulder = null, partW = null, hipBlend = null, key = null }) {
    this.mesh = mesh;
    this.key = key;   // the muscle's id
    this.rig = rig;
    // A muscle from the scapula (the biceps, the triceps' long head) crosses the shoulder joint
    // too: its path is found as if the shoulder were at rest (the origin carried with the
    // humerus), then bent round the head of the humerus (bendAtShoulder). One from the hip bone
    // to the leg (the hamstrings, sartorius, gracilis, tensor fasciae latae) crosses the hip the
    // same way: `shoulder` is then the hip's rig, and the femur is carried and bent round.
    this.shoulder = shoulder && shoulder.crossedBy(originId) ? shoulder : null;
    if (this.shoulder) {
      const hid = shoulder.limb.userData.id;
      this.humerus = bones.get(hid);
      this.humerusRestInv = restWorld.get(hid).clone().invert();
      this.zone = shoulder.zone ?? SHOULDER_ZONE;
      this.clear = shoulder.clear ?? HEAD_CLEAR;
    }
    // The rectus femoris, the one head of the quadriceps that crosses the hip (hip-rig.js, HipBlend)
    this.hipBlend = hipBlend;
    // the parts of a muscle whose heads do different jobs (the biceps' long and short heads, the
    // triceps' long head): part -> weight per vertex
    this.partW = partW;
    this.tendon = tendon;
    this.hang = bones.get(hangId);
    this.hangRestInv = restWorld.get(hangId).clone().invert();
    this.originBone = bones.get(originId);
    this.insertBone = bones.get(insertId);
    this.originRestInv = restWorld.get(originId).clone().invert();
    this.insertRestInv = restWorld.get(insertId).clone().invert();
    // A muscle that crosses the wrist: its curve is found first as if the wrist were straight
    // (the insertion carried with the radius), then bent round the wrist (see bendAtWrist).
    this.crossWrist = rig.crossesWrist(this.originBone, this.insertBone);
    if (this.crossWrist) this.radiusRestInv = restWorld.get(rig.radius.userData.id).clone().invert();
    // A muscle that crosses the elbow: its path is found as if the elbow were as the source
    // skeleton has it (the insertion carried with the humerus), then bent round the elbow
    // (bendAtElbow).
    this.crossElbow = rig.crossesElbow ? rig.crossesElbow(this.originBone, this.insertBone) : false;
    // A muscle that crosses the knee is bent round it the same way, by the leg's rig (LegRig.bendPath).
    this.kneeBend = rig.bendKind ? rig.bendKind(this.originBone, this.insertBone) : null;
    // And one that crosses the ankle, round the ankle (LegRig.bendAnkle), after the knee if it
    // crosses both.
    this.ankleBend = rig.crossesAnkle ? rig.crossesAnkle(this.originBone, this.insertBone) : false;
    const geo = mesh.geometry;
    this.pos = geo.attributes.position;
    this.rest = new Float32Array(this.pos.array);
    this.colors = geo.attributes.color;
    const P = this.rest, n = P.length / 3;

    // line of action
    const box = new THREE.Box3().setFromBufferAttribute(this.pos).expandByScalar(0.03);
    const oc = contactCentre(P, boneWorldPoints(this.originBone, restWorld.get(originId), box));
    // A muscle whose mesh stops short of its insertion, on a tendon it shares with another
    // ('joins': the soleus, on the calcaneal tendon): its line ends on the point of the insertion
    // bone nearest the muscle.
    const ic = joins ? nearestOnBone(P, boneWorldPoints(this.insertBone, restWorld.get(insertId), EVERYWHERE)) : contactCentre(P, boneWorldPoints(this.insertBone, restWorld.get(insertId), box));
    this.gaps = [oc.gap, ic.gap];
    // A muscle whose insertion turns with the radius (onto the radius, or past the wrist onto the
    // hand) is shaped as if the forearm were fully supinated, and then wound round the forearm's
    // turning axis (twist): each vertex turns about the axis by its own share of the radius' turn.
    this.twist = rig.forearm && isAncestor(rig.forearm, this.insertBone)
      ? this.setUpTwist(P, geo.index.array, rig, bones, restWorld, box, oc, ic, wrap) : null;
    this.O = oc.centre;
    this.I = ic.centre;
    this.L = this.O.distanceTo(this.I);
    this.d0 = this.I.clone().sub(this.O).normalize();
    const L = this.L, O = this.O, d0 = this.d0;
    // A muscle whose tendon runs on past the bone it pulls on to another (the quadriceps: its
    // patellar ligament runs from the patella to the tibia): beyond the insertion bone's far end
    // the tendon blends from riding on the insertion bone to riding on that bone, reaching it at
    // the centre of the part that lies on it.
    this.beyond = null;
    if (beyondId) {
      const bc = contactCentre(P, boneWorldPoints(bones.get(beyondId), restWorld.get(beyondId), box));
      const ib = boneWorldPoints(this.insertBone, restWorld.get(insertId), new THREE.Box3(new THREE.Vector3(-1e3, -1e3, -1e3), new THREE.Vector3(1e3, 1e3, 1e3)));
      let uA = -Infinity;
      for (let j = 0; j < ib.length; j += 3) uA = Math.max(uA, (ib[j] - O.x) * d0.x + (ib[j + 1] - O.y) * d0.y + (ib[j + 2] - O.z) * d0.z);
      const uT = bc.centre.clone().sub(O).dot(d0);
      if (uT > uA + 0.005) this.beyond = { bone: bones.get(beyondId), restInv: restWorld.get(beyondId).clone().invert(), uA, uT };
    }

    // per vertex: distance along the line, offset across it
    this.u = new Float32Array(n);
    this.perp = new Float32Array(3 * n);
    const p = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      p.fromArray(P, 3 * i).sub(O);
      const u = p.dot(d0);
      this.u[i] = u;
      p.addScaledVector(d0, -u);
      this.perp[3 * i] = p.x; this.perp[3 * i + 1] = p.y; this.perp[3 * i + 2] = p.z;
    }
    // A muscle that crosses the ankle: from where along its line it lies on its insertion bone
    // (within 12 mm of its closest approach: the calcaneal tendon over the back of the
    // calcaneus), as a share of the line, so that stretch turns wholly with the foot.
    this.onInsertion = 1;
    if (this.ankleBend && ic.d) {
      for (let i = 0; i < n; i++) {
        if (ic.d[i] < ic.gap + 0.012 && this.u[i] > 0.5 * L) this.onInsertion = Math.min(this.onInsertion, this.u[i] / L);
      }
    }

    // cross-sections: how much of each is tendon, where its centre is, and its deep side
    const bin = (u) => Math.min(NB - 1, Math.max(0, Math.floor((u / L) * NB)));
    const tf = new Float64Array(NB), cnt = new Float64Array(NB);
    const cen = Array.from({ length: NB }, () => new THREE.Vector3());
    for (let i = 0; i < n; i++) {
      if (this.u[i] < 0 || this.u[i] > L) continue;
      const b = bin(this.u[i]);
      tf[b] += tendon[i] / 255; cnt[b]++;
      cen[b].x += this.perp[3 * i]; cen[b].y += this.perp[3 * i + 1]; cen[b].z += this.perp[3 * i + 2];
    }
    for (let b = 0; b < NB; b++) {
      if (cnt[b]) { tf[b] /= cnt[b]; cen[b].divideScalar(cnt[b]); } else tf[b] = -1;
    }
    fillGaps(tf, cnt, cen);
    if (joins) {
      // beyond the end of the mesh, the shared tendon
      let last = NB - 1;
      while (last > 0 && !cnt[last]) last--;
      for (let b = last + 1; b < NB; b++) tf[b] = 1;
    }
    const deep = cen.map((c, b) => {
      const at = O.clone().addScaledVector(d0, ((b + 0.5) / NB) * L).add(c);
      let best = null, bd = Infinity;
      for (const [a, e] of rig.limbSegments()) {
        const q = closestOnSegment(at, a, e);
        const dd = q.distanceTo(at);
        if (dd < bd) { bd = dd; best = q; }
      }
      const dir = best.sub(at);
      dir.addScaledVector(d0, -dir.dot(d0));
      return dir.lengthSq() > 1e-10 ? dir.normalize() : new THREE.Vector3();
    });
    const rDeep = new Float64Array(NB);
    for (let i = 0; i < n; i++) {
      if (this.u[i] < 0 || this.u[i] > L) continue;
      const b = bin(this.u[i]);
      p.fromArray(this.perp, 3 * i).sub(cen[b]);
      rDeep[b] = Math.max(rDeep[b], p.dot(deep[b]));
    }
    const anchor = cen.map((c, b) => c.clone().addScaledVector(deep[b], rDeep[b]));
    for (let k = 0; k < 3; k++) smoothVecs(anchor);
    // A muscle that lies under another's thin tendon (the soleus, under the gastrocnemius' broad
    // aponeurosis): as the ankle turns it thickens from its outer side inward, toward the bones
    // and the deep muscles, so its bulge doesn't come out through the tendon over it.
    let inward = null;
    if (rig.growsInward && rig.growsInward(key)) {
      const rOut = new Float64Array(NB);
      for (let i = 0; i < n; i++) {
        if (this.u[i] < 0 || this.u[i] > L) continue;
        const b = bin(this.u[i]);
        p.fromArray(this.perp, 3 * i).sub(cen[b]);
        rOut[b] = Math.max(rOut[b], -p.dot(deep[b]));
      }
      inward = cen.map((c, b) => c.clone().addScaledVector(deep[b], -rOut[b]));
      for (let k = 0; k < 3; k++) smoothVecs(inward);
    }
    // belly share of each cross-section, eased so the thickening has no steps
    const belly = Array.from(tf, (t) => 1 - t);
    for (let k = 0; k < 3; k++) smoothNums(belly);

    // per vertex: the share of tendon and belly from the origin to here (they add up to u),
    // how much it thickens and the vector it thickens along
    const ct = new Float64Array(NB + 1), cb = new Float64Array(NB + 1);
    for (let b = 0; b < NB; b++) {
      ct[b + 1] = ct[b] + (tf[b]) * (L / NB);
      cb[b + 1] = cb[b] + (1 - tf[b]) * (L / NB);
    }
    this.LT = ct[NB]; this.LB = cb[NB];
    this.ct = new Float32Array(n);
    this.cb = new Float32Array(n);
    this.grow = new Float32Array(n);
    this.g = new Float32Array(3 * n);
    this.gIn = inward ? new Float32Array(3 * n) : null;
    const fade = Math.min(0.02, 0.15 * L);   // no thickening right at the attachments
    for (let i = 0; i < n; i++) {
      const u = this.u[i];
      const x = Math.min(NB, Math.max(0, (u / L) * NB));
      const b = Math.min(NB - 1, Math.floor(x)), f = x - b;
      if (u <= 0) { this.ct[i] = 0; this.cb[i] = 0; } else if (u >= L) { this.ct[i] = ct[NB]; this.cb[i] = cb[NB]; } else {
        this.ct[i] = ct[b] + f * (ct[b + 1] - ct[b]);
        this.cb[i] = cb[b] + f * (cb[b + 1] - cb[b]);
      }
      // anchor and belly share, interpolated between cross-section centres
      const xc = Math.min(NB - 1, Math.max(0, x - 0.5));
      const b0 = Math.min(NB - 2, Math.floor(xc)), fc = xc - b0;
      const a = anchor[b0].clone().lerp(anchor[b0 + 1], fc);
      const bel = belly[b0] + fc * (belly[b0 + 1] - belly[b0]);
      this.grow[i] = Math.max(0, bel) * smooth(0, fade, u) * smooth(0, fade, L - u);
      this.g[3 * i] = this.perp[3 * i] - a.x;
      this.g[3 * i + 1] = this.perp[3 * i + 1] - a.y;
      this.g[3 * i + 2] = this.perp[3 * i + 2] - a.z;
      if (inward) {
        const ai = inward[b0].clone().lerp(inward[b0 + 1], fc);
        this.gIn[3 * i] = this.perp[3 * i] - ai.x;
        this.gIn[3 * i + 1] = this.perp[3 * i + 1] - ai.y;
        this.gIn[3 * i + 2] = this.perp[3 * i + 2] - ai.z;
      }
    }
    // How far the path leaves each end along its bone before it turns toward the other: the
    // share of the muscle on that side of the elbow (most of the brachioradialis lies along the
    // radius, so it curls round the front of the bent elbow; the biceps leaves the radius at
    // once, so it bowstrings).
    const ue = rig.hingePoint.clone().sub(O).dot(d0);
    let h0 = Math.min(0.6 * L, Math.max(0.05 * L, ue));
    let h1 = Math.min(0.6 * L, Math.max(0.05 * L, L - ue));
    if (h0 + h1 > 0.9 * L) { const k = (0.9 * L) / (h0 + h1); h0 *= k; h1 *= k; }
    this.h0 = h0; this.h1 = h1;
    // Which side of the elbow's axis the muscle crosses on: where its line passes the elbow, the
    // middle of the muscle's cross-section there, from the axis, along the way the forearm moves
    // as the elbow bends (+1 in front, the inside of flexion; -1 behind; 0 on the axis).
    this.elbowSide = 0;
    if (this.crossElbow) {
      const C = rig.elbowPoint, ax = rig.elbowAxis;
      const ue = Math.min(L, Math.max(0, C.clone().sub(O).dot(d0)));
      const m = new THREE.Vector3();
      let w = 0;
      for (let i = 0; i < n; i++) if (Math.abs(this.u[i] - ue) < 0.01) { m.x += P[3 * i]; m.y += P[3 * i + 1]; m.z += P[3 * i + 2]; w++; }
      if (w) {
        m.divideScalar(w).sub(C);
        m.addScaledVector(ax, -m.dot(ax));
        const side = m.dot(rig.flexDir);
        // the line's closest approach to the axis, the radius it is pulled taut round
        let clear = Infinity;
        for (let k = 0; k <= 100; k++) {
          const q = O.clone().addScaledVector(d0, (k / 100) * L).sub(C);
          q.addScaledVector(ax, -q.dot(ax));
          clear = Math.min(clear, q.length());
        }
        this.elbowClear = clear;
        this.elbowSide = side > ELBOW_SIDE ? 1 : side < -ELBOW_SIDE ? -1 : 0;
      }
    }
    // tendons that run on into the fingers or the thumb
    this.slips = null;
    this.dt = null;
    if (this.crossWrist && digits) {
      const slips = new DigitSlips(P, rig);
      if (slips.active) {
        this.slips = slips;
        // where the tendon slides: from the end of the belly to the wrist, by the share of that
        // stretch of tendon passed
        let bB = 0;
        while (bB < NB && cb[bB] < 0.98 * cb[NB]) bB++;
        const ctB = ct[bB];
        const uW = Math.min(L, Math.max(0, rig.wristPoint.clone().sub(O).dot(d0) - WRIST_ZONE));
        const xw = (uW / L) * NB, bw = Math.min(NB - 1, Math.floor(xw));
        let ctW = ct[bw] + (xw - bw) * (ct[bw + 1] - ct[bw]);
        if (ctW - ctB < 0.01) ctW = ct[NB];
        this.dt = new Float32Array(n);
        for (let i = 0; i < n; i++) this.dt[i] = this.u[i] >= L ? 1 : Math.min(1, Math.max(0, (this.ct[i] - ctB) / Math.max(1e-3, ctW - ctB)));
      }
    }
    // A muscle that crosses the ankle crosses the subtalar joint too: each part of it turns with
    // the foot below the talus by a share from which bones it lies nearer at rest (the leg's
    // and the talus, or those below the joint; LegRig.subtalarShare). Along its line the share
    // is a share of each cross-section, so the cross-sections turn whole; it only grows toward
    // the insertion, and it reaches all of it at an insertion below the joint (the calcaneus,
    // the cuneiforms, the fifth metatarsal). The tendon beyond the line's end, in the foot,
    // turns by its own share, eased over the surface.
    this.st = null;
    if (this.ankleBend && rig.subtalarShare) {
      const raw = rig.subtalarShare(P, box);
      const sb = new Float64Array(NB), sc = new Float64Array(NB);
      for (let i = 0; i < n; i++) {
        if (this.u[i] < 0 || this.u[i] > L) continue;
        const b = bin(this.u[i]);
        sb[b] += raw[i]; sc[b]++;
      }
      let last = 0;
      for (let b = 0; b < NB; b++) { last = Math.max(last, sc[b] ? sb[b] / sc[b] : last); sb[b] = last; }
      for (let k = 0; k < 3; k++) smoothNums(sb);
      const below = rig.belowSubtalar(this.insertBone);
      const S = 48;   // the path's samples (path())
      const share = new Float64Array(S + 1);
      for (let j = 0; j <= S; j++) {
        const x = Math.min(NB - 1, Math.max(0, (j / S) * NB - 0.5));
        const b0 = Math.min(NB - 2, Math.floor(x));
        share[j] = sb[b0] + (x - b0) * (sb[b0 + 1] - sb[b0]);
        if (below) share[j] = Math.max(share[j], smooth(L - 0.02, L, (j / S) * L));
      }
      share[0] = Math.min(share[0], 0);
      const end = share[S];
      // the tendon beyond the line's end
      const tail = relax(raw, geo.index.array, 10);
      let anyTail = false;
      for (let i = 0; i < n; i++) {
        if (this.u[i] > L) { tail[i] = Math.max(0, tail[i] - end); if (tail[i] > 0.01) anyTail = true; } else tail[i] = 0;
      }
      this.st = { share, tail: anyTail ? tail : null };
      // The subtalar joint's turn changes the length of the tendon's own course, the line through
      // the middles of its cross-sections every 5 mm along the muscle, each part turning by its
      // share: the path, a straight line at rest, would give the moment arm of the line from
      // the origin to the insertion instead, though the tendons in front of the ankle turn down
      // the leg and then along the top of the foot, and those behind the malleoli turn round
      // them. The tendon keeps its length, so the belly takes up the change and the tendon
      // between the belly and the insertion slides by it, as the fingers' tendons do (also for
      // a line that ends on the talus, the tibialis posterior's and the long flexors' of the
      // toes, whose tendons run on into the foot below the joint).
      const pts = [], sh = [];
      let uMin = Infinity, uMax = -Infinity;
      for (let i = 0; i < n; i++) { uMin = Math.min(uMin, this.u[i]); uMax = Math.max(uMax, this.u[i]); }
      for (let a = uMin; a < uMax; a += 0.005) {
        let x = 0, y = 0, z = 0, s = 0, w = 0;
        for (let i = 0; i < n; i++) {
          const ui = this.u[i];
          if (ui < a || ui >= a + 0.005) continue;
          x += P[3 * i]; y += P[3 * i + 1]; z += P[3 * i + 2];
          const xj = (Math.min(L, Math.max(0, ui)) / L) * S, j = Math.min(S - 1, Math.floor(xj));
          s += share[j] + (xj - j) * (share[j + 1] - share[j]) + tail[i];
          w++;
        }
        if (w < 3) continue;
        pts.push(x / w, y / w, z / w); sh.push(s / w);
      }
      // the soleus's course runs on, past its mesh, down the calcaneal tendon to its insertion
      if (joins) { pts.push(this.I.x, this.I.y, this.I.z); sh.push(end); }
      // the shares along the course only grow toward the insertion
      for (let k = 1; k < sh.length; k++) sh[k] = Math.max(sh[k], sh[k - 1]);
      this.st.course = { pts: new Float32Array(pts), share: sh };
      if (!this.dt) {
        let bB = 0;
        while (bB < NB && cb[bB] < 0.98 * cb[NB]) bB++;
        const ctB = ct[bB], ctW = ct[NB];
        this.dt = new Float32Array(n);
        for (let i = 0; i < n; i++) this.dt[i] = this.u[i] >= L ? 1 : Math.min(1, Math.max(0, (this.ct[i] - ctB) / Math.max(1e-3, ctW - ctB)));
      }
    }
    // Tendons that run on into the toes (the long extensors and flexors of the toes): one slip per
    // toe, which bends with the toe's MTP joint, as in the fingers. The tendon slides by the
    // change in the slips' length, and the belly takes it up, as at the subtalar joint (dt).
    if (this.ankleBend && digits && rig.digits && this.dt) {
      const slips = new DigitSlips(P, rig, TOE_SMOOTHING, geo.index.array);
      if (slips.active) this.slips = slips;
    }
    // A muscle that crosses the knee to the leg: the tendon between the belly and the insertion
    // slides by the knee's excursion, as at the subtalar joint (dt).
    if (this.kneeBend === 'tibia' && !this.dt) {
      let bB = 0;
      while (bB < NB && cb[bB] < 0.98 * cb[NB]) bB++;
      const ctB = ct[bB], ctW = ct[NB];
      this.dt = new Float32Array(n);
      for (let i = 0; i < n; i++) this.dt[i] = this.u[i] >= L ? 1 : Math.min(1, Math.max(0, (this.ct[i] - ctB) / Math.max(1e-3, ctW - ctB)));
    }
    // the shoulder joint's bend: the stretch of the path from the origin to ZONE further down the
    // humerus' long axis turns back with the scapula by degrees (see bendAtShoulder)
    if (this.shoulder) {
      const C = this.shoulder.C.clone(), a = this.shoulder.shaft.clone();
      if (this.rig.side === 'left') { C.x = -C.x; a.x = -a.x; }
      this.shC = C; this.shA = a;
      this.shT0 = O.clone().sub(C).dot(a) + 0.005;
    }
    this.activity = 0;
    this.seen = { version: -1, key: '' };
    this.lengthRatio = 1;
  }

  // Each vertex's share of the forearm's turn (0: stays with the humerus and the ulna; 1: goes
  // round with the radius and the hand). The pronator quadratus and the supinator, which lie
  // between the ulna and the radius ('wrap'), go by how much nearer each vertex lies to the radius
  // than to the ulna, eased over the surface. A muscle from the radius (flexor pollicis longus,
  // extensor pollicis brevis) turns with it whole. Every other muscle:
  //   * what lies on the humerus, the ulna or the scapula stays with them (the flexor carpi
  //     ulnaris, the extensor carpi ulnaris and the flexor digitorum profundus along the ulna);
  //   * what lies clear of them (the bellies of the flexors and extensors, held in the forearm's
  //     fascia, and those that only slide over the radius, as the brachioradialis does) takes a
  //     share that grows evenly from none at the head of the radius to all at the wrist, as the
  //     forearm's soft parts wring; the two blend by the distance from those bones (TWIST_TOUCH,
  //     TWIST_FREE). It is one smooth field, so neighbours that touch turn alike and don't part;
  //   * nothing above the head of the radius turns (the biceps' belly stays put while its tendon
  //     winds round the radius' neck), and everything past the wrist turns with the hand;
  //   * the attachments ride on their bones: none of the turn over the first TWIST_END of the
  //     muscle's line, all of it over the last.
  setUpTwist(P, index, rig, bones, restWorld, box, oc, ic, wrap) {
    const n = P.length / 3;
    let share = new Float32Array(n);
    if (isAncestor(rig.forearm, this.originBone)) return { share: share.fill(1) };
    if (wrap) {
      for (let i = 0; i < n; i++) share[i] = oc.d[i] / Math.max(1e-6, oc.d[i] + ic.d[i]);
      return { share: relax(share, index, 20) };
    }
    const s = rig.side === 'right' ? 'r' : 'l';
    const pts = (list) => {
      const out = [];
      for (const b of list) if (b && b.userData.id && restWorld.get(b.userData.id)) out.push(...boneWorldPoints(b, restWorld.get(b.userData.id), box));
      return out;
    };
    const big = box.clone().expandByScalar(0.03);
    const dA = nearestDistances(P, pts(['Humerus', 'Ulna', 'Scapula'].map((id) => bones.get(`${id}.${s}`))), big);
    // t: how far down the forearm, from the centre of the radial head
    const tW = rig.wristPoint.clone().sub(rig.forearmPoint).dot(rig.forearmDown);
    const p = new THREE.Vector3(), w0 = Math.exp(-TWIST_FREE / TWIST_TOUCH);
    for (let i = 0; i < n; i++) {
      const t = p.fromArray(P, 3 * i).sub(rig.forearmPoint).dot(rig.forearmDown);
      const ramp = Math.min(1, Math.max(0, t / Math.max(0.05, tW - 0.02)));
      const wA = Math.exp(-dA[i] / TWIST_TOUCH);
      share[i] = Math.max(((w0 * ramp) / (wA + w0)) * smooth(-0.02, 0, t), smooth(tW - 0.01, tW + 0.01, t));
    }
    // the attachments ride on their bones: none of the turn at the origin, all of it at the insertion
    const O = oc.centre, d0 = ic.centre.clone().sub(O), L = d0.length();
    d0.normalize();
    const end = Math.min(TWIST_END, 0.25 * L);
    for (let i = 0; i < n; i++) {
      const u = p.fromArray(P, 3 * i).sub(O).dot(d0);
      share[i] = Math.max(share[i] * smooth(0, end, u), smooth(L - end, L, u));
    }
    share = relax(share, index, 10);
    return { share };
  }

  // per-vertex effort: the parts named in the movement at their effort, the rest at the whole's
  vertexActivity(i, a, parts) {
    if (!this.partW || !parts) return a;
    let v = parts.whole || 0;
    for (const [k, w] of Object.entries(this.partW)) if (parts[k]) v = Math.max(v, w[i] * parts[k]);
    return v;
  }

  // Bend the path round the head of the humerus. It was found with the origin carried with the
  // humerus (DH); the scapula has turned from there by DO * DH^-1, a turn about the centre of
  // the humeral head. Each sample of the path turns back with the scapula by a share that falls
  // from all of it at the origin to none SHOULDER_ZONE further down the humerus' long axis (its
  // frame turns so, too), and the stretch then takes the straight line from the origin (below);
  // the belly takes the change in length.
  bendAtShoulder(path, DO, DH) {
    const G = DO.clone().multiply(DH.clone().invert());
    const qG = new THREE.Quaternion().setFromRotationMatrix(G);
    if (Math.abs(qG.w) > 1 - 1e-12) return;
    const C = this.shC.clone().applyMatrix4(DH);
    const a = this.shA.clone().applyQuaternion(new THREE.Quaternion().setFromRotationMatrix(DH));
    const lo = this.shT0, hi = lo + this.zone;
    const { S, P, T, R, len } = path;
    let jE = 0;
    const q = new THREE.Quaternion(), id = new THREE.Quaternion(), v = new THREE.Vector3();
    const mq = new THREE.Matrix3(), mr = new THREE.Matrix3(), m4 = new THREE.Matrix4();
    // (the hip's, in its flexion and extension: how far the straight stretch below is found the
    // smooth way, 0 to 1, by the pose: smoothBend)
    const sw = this.shoulder.smoothBend ? this.shoulder.smoothBend() : 0;
    let jX = -1, fX = 0;
    for (let j = 0; j <= S; j++) {
      const j3 = 3 * j;
      v.set(P[j3] - C.x, P[j3 + 1] - C.y, P[j3 + 2] - C.z);
      const along = v.dot(a);
      // (where the path first leaves the stretch that bends, between samples)
      if (sw > 0 && jX < 0 && j > 0 && along >= hi) {
        const pv = (P[j3 - 3] - C.x) * a.x + (P[j3 - 2] - C.y) * a.y + (P[j3 - 1] - C.z) * a.z;
        jX = j; fX = along > pv ? Math.min(1, Math.max(0, (hi - pv) / (along - pv))) : 1;
      }
      const w = 1 - smooth(lo, hi, along);
      if (w === 0) continue;
      q.copy(id).slerp(qG, w);
      v.applyQuaternion(q);
      P[j3] = C.x + v.x; P[j3 + 1] = C.y + v.y; P[j3 + 2] = C.z + v.z;
      v.fromArray(T, j3).applyQuaternion(q).toArray(T, j3);
      mq.setFromMatrix4(m4.makeRotationFromQuaternion(q));
      mr.fromArray(R[j]);
      R[j] = mq.multiply(mr).elements.slice();
      if (w > 0) jE = j + 1;
    }
    // Turned by degrees, the stretch sweeps round the joint at its own distance from the centre,
    // which on the inside of a large turn (the triceps' long head with the arm overhead) carries
    // it far off the bone. So it takes the straight line from the origin to the end of the
    // stretch instead, as a tendon pulled taut does, kept outside the head of the humerus (at
    // HEAD_CLEAR from its centre, or its own distance at rest if that is less).
    if (jE > 1 && jE < S) {
      const O = new THREE.Vector3(P[0], P[1], P[2]), E = new THREE.Vector3(P[3 * jE], P[3 * jE + 1], P[3 * jE + 2]);
      // The smooth way (sw, the hip's flexion and extension): the samples that end the stretch
      // jump from one along the path to the next as the thigh turns, and so did the line's far end
      // and its points. Instead the line ends where the path leaves the stretch, between samples,
      // each point lies on it by its share of the path's length to there, the line eases back into
      // the path over its last part, and the clearance round the centre of the head is a soft
      // floor (CLEAR_BAND wide) rather than a sharp one, so nothing jumps as the thigh moves.
      let Es = null, Ls = 0;
      const cum = sw > 0 ? new Float64Array(S + 1) : null;
      if (sw > 0 && jX > 0) {
        for (let j = 1; j <= S; j++) cum[j] = cum[j - 1] + Math.hypot(P[3 * j] - P[3 * j - 3], P[3 * j + 1] - P[3 * j - 2], P[3 * j + 2] - P[3 * j - 1]);
        const j3 = 3 * jX;
        Es = new THREE.Vector3(P[j3 - 3], P[j3 - 2], P[j3 - 1]).lerp(new THREE.Vector3(P[j3], P[j3 + 1], P[j3 + 2]), fX);
        Ls = cum[jX - 1] + fX * (cum[jX] - cum[jX - 1]);
      }
      const band = Es ? sw * CLEAR_BAND : 0, u = new THREE.Vector3();
      for (let j = 1; j < jE; j++) {
        const j3 = 3 * j;
        const r = Math.hypot(P[j3] - C.x, P[j3 + 1] - C.y, P[j3 + 2] - C.z);
        v.copy(O).lerp(E, j / jE);
        let back = 0;
        if (Es) {
          const t = Math.min(1, cum[j] / Math.max(1e-9, Ls));
          u.copy(O).lerp(Es, t);
          v.lerp(u, sw);
          back = sw * smooth(0.6, 1, t);
        }
        const d = v.distanceTo(C), rmin = Math.min(r, this.clear);
        if (band > 0) {
          // (a soft floor: the distance d becomes rmin + band g((d - rmin) / band), where g is
          // the smooth step from 0 to the identity over -1 to 1)
          const x = (d - rmin) / band;
          if (x < 1) {
            const g = x <= -1 ? 0 : ((1 + x) * (1 + x)) / 4;
            v.sub(C).multiplyScalar((rmin + band * g) / Math.max(1e-6, d)).add(C);
          }
        } else if (d < rmin) v.sub(C).multiplyScalar(rmin / Math.max(1e-6, d)).add(C);
        if (back > 0) { v.x += back * (P[j3] - v.x); v.y += back * (P[j3 + 1] - v.y); v.z += back * (P[j3 + 2] - v.z); }
        P[j3] = v.x; P[j3 + 1] = v.y; P[j3 + 2] = v.z;
      }
      const t0 = new THREE.Vector3(), rq = new THREE.Quaternion(), q1 = new THREE.Quaternion();
      // how far the cross-sections turn with the line: all the way, but the tensor fasciae latae
      // keeps its own as the hip bends past 25 degrees (HipRig.flatSheet), or its broad sheet over
      // the greater trochanter rolls into a fat curl at deep flexion
      const flat = this.shoulder.flatSheet && this.shoulder.flatSheet[this.key] ? sw : 0;
      const rw = this.shoulder.realign ? 1 - flat : 0;
      for (let j = 0; j < jE; j++) {
        const a = Math.max(0, j - 1), b = j + 1;
        t0.fromArray(T, 3 * j);
        v.set(P[3 * b] - P[3 * a], P[3 * b + 1] - P[3 * a + 1], P[3 * b + 2] - P[3 * a + 2]).normalize().toArray(T, 3 * j);
        // the hip's (realign): the cross-sections turn with the straight line too, so a broad
        // tendon of origin (the hamstrings' on the ischial tuberosity) isn't sheared into blades
        if (rw > 0) {
          rq.setFromUnitVectors(t0, v);
          if (rw < 1) rq.slerp(q1, 1 - rw);
          mq.setFromMatrix4(m4.makeRotationFromQuaternion(rq));
          R[j] = mq.multiply(mr.fromArray(R[j])).elements.slice();
        }
      }
    }
    for (let j = 1; j <= S; j++) len[j] = len[j - 1] + Math.hypot(P[3 * j] - P[3 * j - 3], P[3 * j + 1] - P[3 * j - 2], P[3 * j + 2] - P[3 * j - 1]);
  }

  // Reshape for the current pose of the bones and how hard the muscle works (0 to 1).
  // swell: the share of the 5 % a working muscle swells by (the ankle's movements pass 0: there
  // the muscles that cross the ankle are shaped by their length alone, so nothing jumps as they
  // light up or go out; see the player in movements.js)
  update(activity, parts = null, swell = 1) {
    this.lastArgs = [activity, parts, swell];   // (for the elbow's contact pass: ElbowContact.findTurned)
    if (!this.partW) parts = null;
    // every head named, at the same effort (the knee's flexion names both heads of the biceps
    // femoris): the whole muscle works
    if (parts) {
      const ks = Object.keys(this.partW);
      if (ks.length > 1 && ks.every((k) => parts[k] === parts[ks[0]])) parts = null;
    }
    const key = `${activity}|${swell}|${parts ? JSON.stringify(parts) : ''}`;
    const prox = this.shoulder || (this.hipBlend && this.hipBlend.rig);
    const version = this.rig.version + (prox ? 1e6 * prox.version : 0);
    if (this.seen.version === version && this.seen.key === key) return;
    const recolor = this.seen.key !== key;
    this.seen.version = version;
    this.seen.key = key;
    if (recolor) this.paint(activity, parts);
    const arr = this.pos.array;
    const shoulderMoved = this.shoulder && !this.shoulder.isRest();
    const hipMoved = this.hipBlend && !this.hipBlend.rig.isRest();
    if (this.rig.isRest() && !shoulderMoved && !hipMoved && activity === 0) {
      arr.set(this.rest);
      this.lengthRatio = 1;
      this.finish();
      return;
    }
    let DO = this.originBone.matrixWorld.clone().multiply(this.originRestInv);
    // a muscle that crosses the shoulder: its path as if the shoulder were at rest, bent after
    const DOs = DO;
    const DH = shoulderMoved ? this.humerus.matrixWorld.clone().multiply(this.humerusRestInv) : null;
    if (DH) DO = DH;
    // a muscle that crosses the wrist is carried to the hand; its slips in the digits are shaped after
    let DI = this.crossWrist ? this.rig.handDelta() : this.insertBone.matrixWorld.clone().multiply(this.insertRestInv);
    // the insertion as if the wrist were straight
    // (or the knee straight, or the ankle at rest)
    let DS = this.crossWrist ? this.rig.radius.matrixWorld.clone().multiply(this.radiusRestInv)
      : this.kneeBend ? this.rig.femurDelta() : this.ankleBend ? this.rig.tibiaDelta() : DI;
    // a muscle wound round the forearm's axis: shaped as if the forearm were fully supinated (U undoes
    // the radius' turn), and wound after (TW)
    let TW = this.twist ? this.rig.forearmTurn() : null;
    if (TW && Math.abs(TW.angle) < 1e-9) TW = null;
    if (TW) {
      DI = TW.U.clone().multiply(DI);
      DS = this.crossWrist ? TW.U.clone().multiply(DS) : DI;
      if (isAncestor(this.rig.forearm, this.originBone)) DO = TW.U.clone().multiply(DO);
    }
    const toLocal = this.hang.matrixWorld.clone().multiply(this.hangRestInv).invert();
    // a muscle that crosses the elbow: the path as if the elbow had not turned, bent round it after
    const EL = this.crossElbow ? this.rig.elbowDelta() : null;
    const ELi = EL ? EL.clone().invert() : null;
    const DSp = EL ? ELi.clone().multiply(DS) : DS, DIp = EL ? ELi.clone().multiply(DI) : DI;
    const qO = new THREE.Quaternion().setFromRotationMatrix(DO);
    const qI = new THREE.Quaternion().setFromRotationMatrix(DSp);
    const path = this.path(DO, DSp, qO, qI);
    const DB = this.beyond ? this.beyond.bone.matrixWorld.clone().multiply(this.beyond.restInv) : null;
    // the wrist's flexion and deviation shorten (or stretch) a muscle that crosses it by its moment
    // arms times the angles (wristExcursion), whatever the length of its path round the wrist
    let Ew = 0;
    if (this.crossWrist) {
      const before = path.len[path.S];
      this.bendAtWrist(path, DSp, DIp);
      if (this.rig.pose.flex || this.rig.pose.dev) Ew = -this.rig.wristExcursion(this.key) - (path.len[path.S] - before);
    }
    if (EL) this.bendAtElbow(path, EL);
    let Er = 0;
    if (DH) {
      // With the arm rotated about the humerus' long axis, the path is bent round the head as if
      // it weren't (U), then turned back with the humerus about that axis, none of the way at the
      // origin and all of it from ROT_ORIGIN along the path on: the long heads' tendons lie over
      // the head of the humerus (the biceps' in its groove) and go round with it, instead of the
      // head turning under them, while the origins stay on the scapula.
      // (The same at the hip, with the thigh rotated about the femur's long axis: the hamstrings,
      // sartorius, gracilis and tensor fasciae latae come to turn with the femur over rotZone.)
      const U = this.shoulder.rotUndo ? this.shoulder.rotUndo() : null;
      if (U) {
        turnPath(path, U, null);
        this.bendAtShoulder(path, DOs, U.clone().multiply(DH));
        const lenU = Float64Array.from(path.len), zone = this.shoulder.rotZone || ROT_ORIGIN;
        turnPath(path, U.clone().invert(), (j) => smooth(0, zone, lenU[j]));
        // (and the belly keeps the length it has with the arm unrotated: the long heads' moment
        // arms for rotation are only a few millimetres, where the twist by the origin would
        // lengthen them by 3 cm either way; at the hip, where the thigh's two-joint muscles come
        // to turn with the femur over rotZone (15 cm) from the origin, they take up their moment
        // arms times the angle on top: HIP_ROT_ARMS in hip-rig.js)
        const arms = this.shoulder.rotArms, arm = arms && typeof arms[this.key] === 'number' ? arms[this.key] : 0;
        Er = lenU[path.S] - path.len[path.S] - arm * this.shoulder.medialRot();
      } else this.bendAtShoulder(path, DOs, DH);
    }
    // the knee's flexion shortens a muscle that crosses it by its moment arm times the angle
    // (kneeExcursion), whatever the length of the bowstring across the back of the knee
    // (the path's length as the hip has bent it, before the knee bends it: for flexArms below)
    const lenHip = path.len[path.S];
    let Ek = 0;
    if (this.kneeBend === 'tibia') {
      const before = path.len[path.S];
      this.rig.bendKnee(path, DS, this.kneeInfo || (this.kneeInfo = this.rig.kneeSetup(this)));
      // (and its rotation about the tibia's long axis by its moment arm for rotation times the angle)
      Ek = -this.rig.kneeExcursion(this.kneeInfo) - this.rig.kneeRotExcursion(this.key) - (path.len[path.S] - before);
    }
    else if (this.kneeBend) this.rig.bendPath(path, DS, this.kneeBend);
    // the ankle's turn shortens (or stretches) a muscle that crosses it by its moment arm times
    // the angle, whatever the length of its path round the ankle
    let Ea = 0;
    if (this.ankleBend) {
      const before = path.len[path.S];
      this.rig.bendAnkle(path, this.rig.tibiaDelta(), this.onInsertion, this.key);
      if (this.rig.ankleExcursion) Ea = -this.rig.ankleExcursion(this.key) - (path.len[path.S] - before);
    }
    // the subtalar joint's turn: the path follows it, and the belly takes up the change in the
    // length of the tendon's own course (less the path's, which the path's length counts)
    let Est = 0;
    if (this.st) {
      const before = path.len[path.S];
      this.rig.bendSubtalar(path, this.st.share);
      Est = this.rig.subtalarStretch(this.st.course.pts, this.st.course.share) - (path.len[path.S] - before);
    }
    // the forearm's turn shortens (or stretches) the belly by the moment arm over the angle
    // (pronExcursion); the path is found as if the forearm were fully supinated, so its own
    // length doesn't change with the turn
    const Ep = TW ? -this.rig.pronExcursion(this.key) * (PRON_FIBRE[this.key] ? this.LB / PRON_FIBRE[this.key] : 1) : 0;
    const S = path.S, Lc = path.len[S];
    // the tendons' excursion in the digits (negative when the joints there shorten their path),
    // or at the subtalar joint
    // a muscle that crosses the hip, flexed past 25 degrees or extended, takes its change in length
    // there from its moment arms for flexion (HIP_FLEX_ARMS in hip-rig.js) rather than from its
    // path round the front of the hip, which cuts the corner (by flexBlend)
    let Ef = 0;
    const fk = DH && this.shoulder.flexArms && this.key in this.shoulder.flexArms ? this.shoulder.flexBlend() : 0;
    if (fk > 0) {
      // (tensor fasciae latae's belly in the model is the 5 cm by its origin, the rest being the
      // iliotibial tract, so its excursion is taken as a share of its fibres' length:
      // HipRig.flexFibre)
      const fib = this.shoulder.flexFibre && this.shoulder.flexFibre[this.key];
      const fe = this.shoulder.flexExcursion(this.key) * (fib ? this.LB / fib : 1);
      this.hipPart = lenHip - this.LT - this.LB;
      Ef = fk * (fe - this.hipPart);
    }
    const E = (this.slips ? this.slips.pose() : 0) + Est + Ek + Ea + Ew + Ep + Er + Ef;

    // belly length and thickening: the tendons keep their length, so the belly spans the path,
    // less the tendons, plus the excursion; the tendon between the belly and the wrist slides
    // by the excursion (dt)
    const k = Math.max(0.3, (Lc + E - this.LT) / Math.max(1e-6, this.LB));
    const kScale = this.LT + k * this.LB - E > 1e-6 ? Lc / (this.LT + k * this.LB - E) : 1;
    const dt = this.dt;
    this.lengthRatio = k;
    const passive = k < 1 ? 1 : Math.pow(k, -0.25);
    // a muscle belly can't keep all of its volume in its cross-section when it is very short
    // (it spreads along the bone too), so the thickening is capped at a third
    // A muscle that crosses the knee is shaped, as the knee flexes, by its length alone, as a
    // working muscle, whether it is lit or not (bl, from none with the knee straight to all of it a
    // few degrees on: kneeByLength), so through the knee's movements its shape follows the joints'
    // angles: it thickens as it shortens and thins a little as it is stretched.
    const bl = Math.max(this.kneeBend ? this.rig.kneeByLength() : 0, this.ankleBend && this.rig.ankleByLength ? this.rig.ankleByLength() : 0,
      this.crossWrist ? this.rig.wristByLength() : 0, PRON_MOVERS.has(this.key) ? this.rig.pronByLength() : 0,
      // (and one that crosses the hip, while the hip's flexion or extension is played: HipRig.flexing)
      prox && prox.flexing ? 1 : 0);
    const working = (k < 1 ? Math.min(1.3, 1 / Math.sqrt(k)) : passive) * (1 + 0.05 * swell * activity);
    const byLength = k < 1 ? Math.min(1.3, 1 / Math.sqrt(k)) : passive;
    const thickOf = (a) => bl * byLength + (1 - bl) * (passive + (working - passive) * a);
    const thick0 = thickOf(activity);
    // the rectus femoris' belly also takes up its change in length at the hip (HipBlend)
    const dRF = hipMoved ? this.hipBlend.stretch(this.LB) : 0;
    const thickAt = (kk, a) => {
      kk = Math.max(0.3, kk);
      const pa = kk < 1 ? 1 : Math.pow(kk, -0.25), wk = kk < 1 ? Math.min(1.3, 1 / Math.sqrt(kk)) : pa;
      return bl * wk + (1 - bl) * (pa + (wk * (1 + 0.05 * swell * a) - pa) * a);
    };
    if (this.hipBlend) this.partRatio = { rectus_femoris: k + dRF };

    const L = this.L, u = this.u, perp = this.perp, g = this.g, grow = this.grow;
    const blIn = this.gIn && this.rig.ankleByLength ? this.rig.ankleByLength() : 0;
    const P = path.P, T = path.T, R = path.R, len = path.len;
    for (let i = 0, n = u.length; i < n; i++) {
      const i3 = 3 * i;
      const ui = u[i];
      // arc length along the new path, and the sample it falls in
      let s, j, f, ext = 0;
      if (ui <= 0) { j = 0; f = 0; ext = ui; } else if (ui >= L) { j = S - 1; f = 1; ext = ui - L; } else {
        s = (this.ct[i] + k * this.cb[i] - (dt ? E * dt[i] : 0)) * kScale;
        j = path.find(s);
        f = (s - len[j]) / Math.max(1e-9, len[j + 1] - len[j]);
      }
      const ai = this.partW && parts ? this.vertexActivity(i, activity, parts) : activity;
      const gr = ((dRF ? thickAt(k + dRF * this.hipBlend.w[i], ai) : this.partW && parts ? thickOf(ai) : thick0) - 1) * grow[i];
      let x = perp[i3] + gr * g[i3], y = perp[i3 + 1] + gr * g[i3 + 1], z = perp[i3 + 2] + gr * g[i3 + 2];
      if (blIn) {
        // (the soleus: thickening inward as the ankle turns)
        const gi = this.gIn;
        x += blIn * gr * (gi[i3] - g[i3]); y += blIn * gr * (gi[i3 + 1] - g[i3 + 1]); z += blIn * gr * (gi[i3 + 2] - g[i3 + 2]);
      }
      const A = R[j], B = R[j + 1], m = 1 - f;
      const j3 = 3 * j, k3 = 3 * (j + 1);
      // offset turned by the frames at both ends of the sample, blended
      const wx = m * (A[0] * x + A[3] * y + A[6] * z) + f * (B[0] * x + B[3] * y + B[6] * z);
      const wy = m * (A[1] * x + A[4] * y + A[7] * z) + f * (B[1] * x + B[4] * y + B[7] * z);
      const wz = m * (A[2] * x + A[5] * y + A[8] * z) + f * (B[2] * x + B[5] * y + B[8] * z);
      let px = m * P[j3] + f * P[k3] + wx, py = m * P[j3 + 1] + f * P[k3 + 1] + wy, pz = m * P[j3 + 2] + f * P[k3 + 2] + wz;
      if (ext) {
        // beyond an end: carried rigidly with that end's bone (path tangent and frame match it)
        const t3 = ext < 0 ? 0 : 3 * S;
        px += T[t3] * ext; py += T[t3 + 1] * ext; pz += T[t3 + 2] * ext;
        if (DB && ui > this.beyond.uA) {
          // and on past it, blending onto the next bone
          const b = smooth(this.beyond.uA, this.beyond.uT, ui), e = DB.elements;
          const rx = this.rest[i3], ry = this.rest[i3 + 1], rz = this.rest[i3 + 2];
          px += b * (e[0] * rx + e[4] * ry + e[8] * rz + e[12] - px);
          py += b * (e[1] * rx + e[5] * ry + e[9] * rz + e[13] - py);
          pz += b * (e[2] * rx + e[6] * ry + e[10] * rz + e[14] - pz);
        }
      }
      arr[i3] = px; arr[i3 + 1] = py; arr[i3 + 2] = pz;
    }
    if (this.st && this.st.tail) {
      // the tendon beyond the line's end in the foot turns on with the foot below the talus by
      // its own share
      const { q, C, still } = this.rig.subtalarTurn();
      if (!still) {
        const tail = this.st.tail, id = new THREE.Quaternion(), qq = new THREE.Quaternion(), v = new THREE.Vector3();
        for (let i = 0, n = u.length; i < n; i++) {
          if (tail[i] === 0) continue;
          qq.copy(id).slerp(q, tail[i]);
          v.set(arr[3 * i] - C.x, arr[3 * i + 1] - C.y, arr[3 * i + 2] - C.z).applyQuaternion(qq);
          arr[3 * i] = C.x + v.x; arr[3 * i + 1] = C.y + v.y; arr[3 * i + 2] = C.z + v.z;
        }
      }
    }
    if (this.slips && this.slips.slips.some((sl) => !sl.still)) {
      // the slips' moves, made in the hand's rest frame, turned with the hand (or in the foot's,
      // turned with the foot below the talus, for the toes)
      const d = this.slipMove || (this.slipMove = new Float32Array(arr.length));
      d.fill(0);
      this.slips.displace(this.rest, d);
      const e = (this.crossWrist ? DI : this.rig.footDelta()).elements;
      for (let i = 0; i < arr.length; i += 3) {
        const x = d[i], y = d[i + 1], z = d[i + 2];
        if (x === 0 && y === 0 && z === 0) continue;
        arr[i] += e[0] * x + e[4] * y + e[8] * z;
        arr[i + 1] += e[1] * x + e[5] * y + e[9] * z;
        arr[i + 2] += e[2] * x + e[6] * y + e[10] * z;
      }
    }
    // the rectus femoris bends round the hip
    if (hipMoved) this.hipBlend.apply(arr);
    // wound round the forearm's axis, each vertex by its share of the radius' turn
    if (TW) {
      const sh = this.twist.share, q = new THREE.Quaternion(), v = new THREE.Vector3(), C = TW.point;
      for (let i = 0, n = sh.length; i < n; i++) {
        if (sh[i] === 0) continue;
        q.setFromAxisAngle(TW.axis, TW.angle * sh[i]);
        v.set(arr[3 * i] - C.x, arr[3 * i + 1] - C.y, arr[3 * i + 2] - C.z).applyQuaternion(q);
        arr[3 * i] = C.x + v.x; arr[3 * i + 1] = C.y + v.y; arr[3 * i + 2] = C.z + v.z;
      }
    }
    // into the mesh's own frame (it hangs on its bone)
    const l = toLocal.elements;
    for (let i = 0; i < arr.length; i += 3) {
      const x = arr[i], y = arr[i + 1], z = arr[i + 2];
      arr[i] = l[0] * x + l[4] * y + l[8] * z + l[12];
      arr[i + 1] = l[1] * x + l[5] * y + l[9] * z + l[13];
      arr[i + 2] = l[2] * x + l[6] * y + l[10] * z + l[14];
    }
    this.finish();
  }

  // The path from the moved origin to the moved insertion: a cubic curve that leaves the origin
  // along the origin bone's turn of the rest line, and arrives along the insertion bone's turn
  // of it. At rest it is the straight rest line. Sampled with, at each sample, the frame that
  // carries a cross-section there: transported along the curve from the origin bone's frame,
  // and turned about the curve to meet the insertion bone's frame at the far end.
  path(DO, DI, qO, qI) {
    const S = 48;
    const O1 = this.O.clone().applyMatrix4(DO), I1 = this.I.clone().applyMatrix4(DI);
    const tO = this.d0.clone().applyQuaternion(qO), tI = this.d0.clone().applyQuaternion(qI);
    const c1 = O1.clone().addScaledVector(tO, this.h0), c2 = I1.clone().addScaledVector(tI, -this.h1);
    const P = new Float64Array(3 * (S + 1)), T = new Float64Array(3 * (S + 1)), len = new Float64Array(S + 1);
    const q = new THREE.Vector3(), d = new THREE.Vector3();
    for (let j = 0; j <= S; j++) {
      const s = j / S, r = 1 - s;
      q.set(0, 0, 0).addScaledVector(O1, r * r * r).addScaledVector(c1, 3 * r * r * s).addScaledVector(c2, 3 * r * s * s).addScaledVector(I1, s * s * s);
      d.set(0, 0, 0).addScaledVector(c1.clone().sub(O1), 3 * r * r).addScaledVector(c2.clone().sub(c1), 6 * r * s).addScaledVector(I1.clone().sub(c2), 3 * s * s);
      if (d.lengthSq() < 1e-14) d.copy(j === 0 ? tO : tI);
      d.normalize();
      q.toArray(P, 3 * j); d.toArray(T, 3 * j);
      if (j) len[j] = len[j - 1] + Math.hypot(P[3 * j] - P[3 * j - 3], P[3 * j + 1] - P[3 * j - 2], P[3 * j + 2] - P[3 * j - 1]);
    }
    // frames, transported along the curve
    const frames = [];
    const ta = new THREE.Vector3(), tb = new THREE.Vector3();
    let F = new THREE.Quaternion().setFromUnitVectors(tO, ta.fromArray(T, 0)).multiply(qO);
    frames.push(F.clone());
    for (let j = 1; j <= S; j++) {
      ta.fromArray(T, 3 * j - 3); tb.fromArray(T, 3 * j);
      F = new THREE.Quaternion().setFromUnitVectors(ta, tb).multiply(F);
      frames.push(F.clone());
    }
    // the twist left over at the insertion. Past half a turn the quaternion can't tell which
    // way it went, so follow the joints that turned.
    const tEnd = tb.fromArray(T, 3 * S).clone();
    const FI = new THREE.Quaternion().setFromUnitVectors(tI, tEnd).multiply(qI);
    const rel = FI.multiply(frames[S].clone().invert());
    let psi = 2 * Math.atan2(rel.x * tEnd.x + rel.y * tEnd.y + rel.z * tEnd.z, rel.w);
    let est = 0;
    const chord = I1.clone().sub(O1).normalize();
    // the wrist's, the knee's and the ankle's own turns come after (bendAtWrist, LegRig.bendPath,
    // LegRig.bendAnkle)
    const twistTo = this.crossWrist ? this.rig.radius : this.kneeBend ? this.rig.femur : this.ankleBend ? this.rig.tibia : this.insertBone;
    for (const [axis, angle] of this.rig.jointsBetween(this.originBone, twistTo, this.crossElbow, !!this.twist)) est += angle * axis.dot(chord);
    psi += 2 * Math.PI * Math.round((est - psi) / (2 * Math.PI));
    const R = [];
    const m = new THREE.Matrix3(), tw = new THREE.Quaternion();
    for (let j = 0; j <= S; j++) {
      tw.setFromAxisAngle(ta.fromArray(T, 3 * j), psi * (len[j] / Math.max(1e-9, len[S])));
      m.setFromMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(tw.multiply(frames[j])));
      R.push(m.elements.slice());
    }
    const find = (s) => {
      let lo = 0, hi = S - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (len[mid] <= s) lo = mid; else hi = mid - 1; }
      return lo;
    };
    return { S, P, T, R, len, find };
  }

  // Bend the path of a muscle that crosses the elbow round the elbow. The path was found as if the
  // elbow had not turned (the insertion carried with the humerus); the forearm has turned from
  // there by E, the hinge's turn about its axis and the carrying angle's small turn. The stretch
  // of the path within ELBOW_ZONE of the elbow, measured down the humerus, turns with the forearm
  // by degrees (none above it, all of it below), points and cross-sections alike, about the
  // hinge's centre. The stretch ends at the insertion at the latest, so one that inserts at the
  // elbow (the triceps, on the olecranon) ends exactly on its bone. A muscle from an epicondyle
  // (the common flexor and extensor origins, the anconeus) lies wholly on the forearm's side of
  // the joint, so it turns over only the first ORIGIN_ZONE from its origin, where it leaves the
  // bone, and goes with the forearm beyond.
  //   * Behind the hinge in flexion (the triceps, the anconeus), each point keeps its distance from
  //     the axis, so the tendon wraps over the back of the trochlea and the olecranon as over a
  //     pulley, and lengthens.
  //   * In front of it (the brachialis, the biceps, the brachioradialis, the flexors and the long
  //     radial extensor from above the elbow), turned by degrees the stretch would fold back on
  //     itself, so it takes a smooth short cut across the crease instead, bowstringing as the
  //     muscles do in front of a bent elbow (the bones and the other muscles then hold it off;
  //     see ElbowContact). In extension past the source's pose the sides swap.
  bendAtElbow(path, E) {
    const qE = new THREE.Quaternion().setFromRotationMatrix(E);
    const rig = this.rig;
    const DH = rig.humerus.matrixWorld.clone().multiply(rig.humerusRestInv);
    const C = rig.elbowPoint.clone().applyMatrix4(DH);
    const shift = C.clone().applyMatrix4(E).sub(C);
    if (Math.abs(qE.w) > 1 - 1e-12 && shift.lengthSq() < 1e-14) return;
    const a = rig.humerusDown.clone().transformDirection(DH);
    const { S, P, T, R, len } = path;
    const tOf = (j) => (P[3 * j] - C.x) * a.x + (P[3 * j + 1] - C.y) * a.y + (P[3 * j + 2] - C.z) * a.z;
    const t0 = tOf(0), tEnd = tOf(S);
    // on the inside of the bend (below) the stretch is longer, so the short cut bends no more
    // sharply than a thick belly can follow without folding into itself
    const turn = rig.pose.elbow - rig.restElbow;
    const inside = this.elbowSide * turn > 0 && Math.abs(turn) > 0.5;
    const Z = inside ? ELBOW_INSIDE_ZONE : ELBOW_ZONE;
    let hi = Math.min(Z, tEnd), lo = hi - 2 * Z;
    // a muscle that arises at the elbow (from an epicondyle) lies wholly on the forearm's side of
    // the joint: it turns with the forearm but for its first ORIGIN_ZONE, where it leaves the bone
    if (lo < t0) { lo = t0; hi = Math.min(tEnd, t0 + ORIGIN_ZONE); }
    const q = new THREE.Quaternion(), id = new THREE.Quaternion(), v = new THREE.Vector3();
    const mq = new THREE.Matrix3(), mr = new THREE.Matrix3(), m4 = new THREE.Matrix4();
    const W = new Float64Array(S + 1);
    for (let j = 0; j <= S; j++) {
      const j3 = 3 * j;
      const w = j === 0 ? 0 : j === S ? 1 : smooth(lo, hi, tOf(j));
      W[j] = w;
      if (w === 0) continue;
      q.copy(id).slerp(qE, w);
      v.set(P[j3] - C.x, P[j3 + 1] - C.y, P[j3 + 2] - C.z).applyQuaternion(q);
      P[j3] = C.x + w * shift.x + v.x; P[j3 + 1] = C.y + w * shift.y + v.y; P[j3 + 2] = C.z + w * shift.z + v.z;
      v.fromArray(T, j3).applyQuaternion(q).toArray(T, j3);
      mq.setFromMatrix4(m4.makeRotationFromQuaternion(q));
      mr.fromArray(R[j]);
      R[j] = mq.multiply(mr).elements.slice();
    }
    // on the outside of the bend: pulled taut round the joint (below)
    if (this.elbowSide * turn < 0 && Math.abs(turn) > 0.5) this.tautRound(path, W, C, qE);
    // on the inside of the bend: the short cut
    if (inside) {
      let ja = 0;
      while (ja < S && W[ja + 1] === 0) ja++;
      let jb = ja + 1;
      while (jb < S && W[jb] < 1) jb++;
      if (jb - ja > 1) {
        const A = new THREE.Vector3().fromArray(P, 3 * ja), B = new THREE.Vector3().fromArray(P, 3 * jb);
        const tA = new THREE.Vector3().fromArray(T, 3 * ja), tB = new THREE.Vector3().fromArray(T, 3 * jb);
        const mlen = A.distanceTo(B), l0 = len[ja], l1 = len[jb];
        for (let j = ja + 1; j < jb; j++) {
          const u = (len[j] - l0) / Math.max(1e-9, l1 - l0), u2 = u * u, u3 = u2 * u;
          v.set(0, 0, 0).addScaledVector(A, 2 * u3 - 3 * u2 + 1).addScaledVector(tA, (u3 - 2 * u2 + u) * mlen)
            .addScaledVector(B, -2 * u3 + 3 * u2).addScaledVector(tB, (u3 - u2) * mlen).toArray(P, 3 * j);
        }
        for (let j = ja + 1; j < jb; j++) {
          v.set(P[3 * j + 3] - P[3 * j - 3], P[3 * j + 4] - P[3 * j - 2], P[3 * j + 5] - P[3 * j - 1]).normalize().toArray(T, 3 * j);
        }
      }
    }
    for (let j = 1; j <= S; j++) len[j] = len[j - 1] + Math.hypot(P[3 * j] - P[3 * j - 3], P[3 * j + 1] - P[3 * j - 2], P[3 * j + 2] - P[3 * j - 1]);
  }

  // A tendon on the outside of the bend (the triceps' over the back of the elbow in flexion) is
  // pulled taut round the joint: turned by degrees, each point of the stretch would sweep round the
  // axis at its own distance, those above the joint further out than the tendon lies, so the
  // stretch would run long. Instead, seen along the axis, it takes the shortest way from the start
  // of the stretch to its end that keeps outside a circle about the axis as wide as the muscle's
  // own closest approach to it at rest (the pulley the trochlea and the olecranon make): straight
  // on to the circle, round it, and straight off it. Along the axis it moves evenly from one end to
  // the other. The points keep their order and share of the stretch.
  tautRound(path, W, C, qE) {
    const { S, P } = path;
    const ax = this.rig.elbowAxis.clone().applyQuaternion(new THREE.Quaternion().setFromRotationMatrix(this.rig.humerus.matrixWorld.clone().multiply(this.rig.humerusRestInv)));
    let ja = 0;
    while (ja < S && W[ja + 1] === 0) ja++;
    let jb = ja + 1;
    while (jb < S && W[jb] < 1) jb++;
    if (jb - ja < 2) return;
    // a frame across the axis
    const e1 = new THREE.Vector3().fromArray(P, 3 * ja).sub(C);
    e1.addScaledVector(ax, -e1.dot(ax));
    if (e1.lengthSq() < 1e-10) return;
    e1.normalize();
    const e2 = ax.clone().cross(e1);
    const v = new THREE.Vector3();
    const polar = (j) => {
      v.fromArray(P, 3 * j).sub(C);
      const h = v.dot(ax), x = v.dot(e1), y = v.dot(e2);
      return { h, r: Math.hypot(x, y), a: Math.atan2(y, x) };
    };
    const A = polar(ja), B = polar(jb);
    // the turn from the start to the end, the way the points went (unwrapped)
    let da = 0, prev = A.a;
    for (let j = ja + 1; j <= jb; j++) {
      const a = polar(j).a;
      let d = a - prev;
      d -= 2 * Math.PI * Math.round(d / (2 * Math.PI));
      da += d; prev = a;
    }
    const r0 = Math.min(this.elbowClear ?? Infinity, A.r, B.r);
    // the shortest way round a circle of radius r0 from (A.r, 0) to (B.r, da)
    const tA = Math.acos(Math.min(1, r0 / A.r)), tB = Math.acos(Math.min(1, r0 / B.r));
    const sg = Math.sign(da) || 1, span = Math.abs(da);
    const pts2 = [];
    if (span <= tA + tB) {
      // the straight line clears the circle
      const ax0 = A.r, ay0 = 0, bx = B.r * Math.cos(span), by = B.r * Math.sin(span);
      pts2.push([ax0, ay0], [bx, by]);
    } else {
      const arc = span - tA - tB, n = Math.max(2, Math.ceil(arc / 0.1));
      pts2.push([A.r, 0]);
      for (let k = 0; k <= n; k++) { const t = tA + (arc * k) / n; pts2.push([r0 * Math.cos(t), r0 * Math.sin(t)]); }
      pts2.push([B.r * Math.cos(span), B.r * Math.sin(span)]);
    }
    const cum = [0];
    for (let k = 1; k < pts2.length; k++) cum.push(cum[k - 1] + Math.hypot(pts2[k][0] - pts2[k - 1][0], pts2[k][1] - pts2[k - 1][1]));
    const total = cum[cum.length - 1];
    // each point's share of the stretch, by its arc length at rest
    const l0 = path.len[ja], l1 = path.len[jb];
    let k = 0;
    for (let j = ja + 1; j < jb; j++) {
      const f = (path.len[j] - l0) / Math.max(1e-9, l1 - l0), d = f * total;
      while (k < cum.length - 2 && cum[k + 1] < d) k++;
      const g = (d - cum[k]) / Math.max(1e-12, cum[k + 1] - cum[k]);
      const x = pts2[k][0] + g * (pts2[k + 1][0] - pts2[k][0]), y = sg * (pts2[k][1] + g * (pts2[k + 1][1] - pts2[k][1]));
      const h = A.h + f * (B.h - A.h);
      v.copy(C).addScaledVector(e1, x).addScaledVector(e2, y).addScaledVector(ax, h).toArray(P, 3 * j);
    }
    const T = path.T;
    for (let j = ja + 1; j < jb; j++) {
      v.set(P[3 * j + 3] - P[3 * j - 3], P[3 * j + 4] - P[3 * j - 2], P[3 * j + 5] - P[3 * j - 1]).normalize().toArray(T, 3 * j);
    }
  }

  // Bend the curve of a muscle that crosses the wrist round the wrist. The curve was found as if
  // the wrist were straight (DS carries the insertion with the radius); the hand has turned from
  // there by DI * DS^-1, a turn about the head of the capitate. The stretch of the curve within
  // WRIST_ZONE of the wrist, measured along the forearm, turns with the hand by degrees (none on
  // the forearm side, all of it from the end of the stretch on), points and frames alike, so the
  // tendons keep their distance from the wrist's centre and wrap round it. The stretch ends at
  // the insertion at the latest, so a muscle that inserts at the wrist (the flexor carpi
  // ulnaris, on the pisiform) ends exactly on its bone.
  bendAtWrist(path, DS, DI) {
    const W = DI.clone().multiply(DS.clone().invert());
    const qW = new THREE.Quaternion().setFromRotationMatrix(W);
    if (Math.abs(qW.w) > 1 - 1e-12) return;
    const qS = new THREE.Quaternion().setFromRotationMatrix(DS);
    const C = this.rig.wristPoint.clone().applyMatrix4(DS);
    const a = this.rig.forearmDown.clone().applyQuaternion(qS);
    const { S, P, T, R, len } = path;
    const tEnd = (P[3 * S] - C.x) * a.x + (P[3 * S + 1] - C.y) * a.y + (P[3 * S + 2] - C.z) * a.z;
    const hi = Math.min(WRIST_ZONE, tEnd), lo = hi - 2 * WRIST_ZONE;
    const q = new THREE.Quaternion(), id = new THREE.Quaternion(), v = new THREE.Vector3();
    const mq = new THREE.Matrix3(), mr = new THREE.Matrix3(), m4 = new THREE.Matrix4();
    for (let j = 0; j <= S; j++) {
      const j3 = 3 * j;
      v.set(P[j3] - C.x, P[j3 + 1] - C.y, P[j3 + 2] - C.z);
      const w = smooth(lo, hi, v.dot(a));
      if (w === 0) continue;
      q.copy(id).slerp(qW, w);
      v.applyQuaternion(q);
      P[j3] = C.x + v.x; P[j3 + 1] = C.y + v.y; P[j3 + 2] = C.z + v.z;
      v.fromArray(T, j3).applyQuaternion(q).toArray(T, j3);
      mq.setFromMatrix4(m4.makeRotationFromQuaternion(q));
      mr.fromArray(R[j]);
      R[j] = mq.multiply(mr).elements.slice();
    }
    for (let j = 1; j <= S; j++) len[j] = len[j - 1] + Math.hypot(P[3 * j] - P[3 * j - 3], P[3 * j + 1] - P[3 * j - 2], P[3 * j + 2] - P[3 * j - 1]);
  }

  // (stamp counts the reshapes, so the elbow's contact pass can tell a fresh shape; elbow-contact.js)
  finish() {
    const geo = this.mesh.geometry;
    this.stamp = (this.stamp || 0) + 1;
    this.pos.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
  }

  paint(a, parts = null) {
    const col = this.colors.array, td = this.tendon;
    const b = COLORS.belly.clone().lerp(COLORS.bellyActive, a);
    const t = COLORS.tendon.clone().lerp(COLORS.tendonActive, a);
    for (let i = 0; i < td.length; i++) {
      if (parts) {
        const ai = this.vertexActivity(i, a, parts);
        b.copy(COLORS.belly).lerp(COLORS.bellyActive, ai);
        t.copy(COLORS.tendon).lerp(COLORS.tendonActive, ai);
      }
      const k = td[i] / 255;
      col[3 * i] = b.r + (t.r - b.r) * k;
      col[3 * i + 1] = b.g + (t.g - b.g) * k;
      col[3 * i + 2] = b.b + (t.b - b.b) * k;
    }
    this.colors.needsUpdate = true;
  }
}

// A muscle that moves no joint here can still be lit when it works (none yet, but the
// player treats every muscle the same way).
export class MusclePainter {
  constructor({ mesh, tendon }) {
    this.colors = mesh.geometry.attributes.color;
    this.tendon = tendon;
    this.last = 0;
  }
  update(activity) {
    if (activity === this.last) return;
    this.last = activity;
    MuscleDeformer.prototype.paint.call(this, activity);
  }
}

// Average each value with its neighbours on the mesh, a few times over.
export function relax(w, index, times) {
  const n = w.length;
  const sum = new Float32Array(n), cnt = new Float32Array(n);
  let a = w;
  for (let t = 0; t < times; t++) {
    sum.fill(0); cnt.fill(0);
    for (let i = 0; i < index.length; i += 3) {
      const x = index[i], y = index[i + 1], z = index[i + 2];
      sum[x] += a[y] + a[z]; sum[y] += a[x] + a[z]; sum[z] += a[x] + a[y];
      cnt[x] += 2; cnt[y] += 2; cnt[z] += 2;
    }
    const b = new Float32Array(n);
    for (let i = 0; i < n; i++) b[i] = cnt[i] ? 0.5 * a[i] + 0.5 * (sum[i] / cnt[i]) : a[i];
    a = b;
  }
  return a;
}

function fillGaps(tf, cnt, cen) {
  const n = tf.length;
  for (let b = 0; b < n; b++) {
    if (cnt[b]) continue;
    let lo = b - 1; while (lo >= 0 && !cnt[lo]) lo--;
    let hi = b + 1; while (hi < n && !cnt[hi]) hi++;
    const from = lo >= 0 ? lo : hi, to = hi < n ? hi : lo;
    if (from < 0 || to >= n || from === undefined) { tf[b] = 1; continue; }
    const f = to === from ? 0 : (b - from) / (to - from);
    tf[b] = tf[from] + f * (tf[to] - tf[from]);
    cen[b].copy(cen[from]).lerp(cen[to], f);
  }
}

function smoothNums(a) {
  const c = a.slice();
  for (let i = 0; i < a.length; i++) a[i] = (c[Math.max(0, i - 1)] + 2 * c[i] + c[Math.min(a.length - 1, i + 1)]) / 4;
}

function smoothVecs(a) {
  const c = a.map((v) => v.clone());
  for (let i = 0; i < a.length; i++) {
    a[i].copy(c[Math.max(0, i - 1)]).add(c[i].clone().multiplyScalar(2)).add(c[Math.min(a.length - 1, i + 1)]).divideScalar(4);
  }
}
