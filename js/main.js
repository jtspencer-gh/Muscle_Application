import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
// Each import carries its file's version: bump a file's ?v= (and index.html's, for main.js) when
// that file changes. The model's files haven't changed since v29.
import { createUI } from './ui.js?v=40';
import { loadStaticRegion, staticMaterial } from './static-muscles.js?v=29';
import { ArmRig, MuscleDeformer, MusclePainter, ATTACHMENTS } from './joint-rig.js?v=39';
import { ElbowContact, loadElbowSdf } from './elbow-contact.js?v=17';
import { createPlayer, movementsFrom, companionKneeAtJoint, companionKnee } from './movements.js?v=41';
import { LegRig, SideRig, LEG_ATTACHMENTS } from './leg-rig.js?v=37';
import { GirdleRig, GirdleDeformer, GIRDLE_ATTACHMENTS } from './girdle-rig.js?v=39';
import { ShoulderRig, armHeads } from './shoulder-rig.js?v=37';
import { HipRig, HIP_ATTACHMENTS, thighHeads, HipBlend, HipLayers } from './hip-rig.js?v=38';
import { SpineRig, BoneGrid, TrunkField, TrunkSkin, trunkWeights, bodyOf, neckBodyOf } from './spine-rig.js?v=37';

// Coordinate system of the model (see README):
//   metres, +Y up, the body stands on Y = 0 and faces +Z (anatomical position).
//   The person's left side is +X, their right side is -X.

const container = document.getElementById('viewport');
const statusEl = document.getElementById('status');
const hoverEl = document.getElementById('hover-label');

// What the camera draws (and what can be picked): one layer each.
const LAYER = { bone: 0, muscle: 1, cartilage: 2, pivot: 3, action: 4 };
const viewSize = () => ({ w: Math.max(1, container.clientWidth), h: Math.max(1, container.clientHeight) });

// ---------- renderer, scene, camera ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(viewSize().w, viewSize().h);
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
// the background follows the theme (the --view colour in style.css)
const BACKGROUND = { dark: 0x202328, light: 0xe1e3e7 };
scene.background = new THREE.Color(BACKGROUND[document.documentElement.dataset.theme] || BACKGROUND.dark);

const camera = new THREE.PerspectiveCamera(35, viewSize().w / viewSize().h, 0.01, 50);
camera.layers.enableAll();

scene.add(new THREE.HemisphereLight(0xffffff, 0x3a3530, 1.6));
const key = new THREE.DirectionalLight(0xffffff, 2.0);
key.position.set(1.5, 3, 2.5);
scene.add(key);
const rim = new THREE.DirectionalLight(0xbfd4ff, 0.8);
rim.position.set(-2, 1.5, -2.5);
scene.add(rim);

const GRID = { dark: [0x3a4049, 0x2c3138], light: [0xb9bfc7, 0xcdd2d8] };
let grid = null;
function makeGrid(theme) {
  const visible = grid ? grid.visible : false;
  if (grid) { scene.remove(grid); grid.geometry.dispose(); grid.material.dispose(); }
  const [a, b] = GRID[theme] || GRID.dark;
  grid = new THREE.GridHelper(2, 20, a, b);
  grid.visible = visible;
  grid.raycast = () => {};
  scene.add(grid);
}
makeGrid(document.documentElement.dataset.theme);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.1;
controls.screenSpacePanning = true;
controls.minDistance = 0.15;
controls.maxDistance = 8;

// ---------- materials ----------
const materials = {
  bone: new THREE.MeshStandardMaterial({ color: 0xe9dfc8, roughness: 0.65, metalness: 0.0 }),
  cartilage: new THREE.MeshStandardMaterial({ color: 0x9fc3d6, roughness: 0.5, metalness: 0.0 }),
  hover: new THREE.MeshStandardMaterial({ color: 0xf3e6c4, emissive: 0x3a2a10, roughness: 0.6 }),
  selected: new THREE.MeshStandardMaterial({ color: 0xe0a458, emissive: 0x4a2a00, roughness: 0.5 }),
};
// see-through copies, for the bones that take no part in the action in focus
const faint = (m) => Object.assign(m.clone(), { transparent: true, opacity: 0.12, depthWrite: false });
materials.boneFaint = faint(materials.bone);
materials.cartilageFaint = faint(materials.cartilage);

// ---------- state ----------
const bones = new Map();        // id -> Object3D (every named node, meshes and groups)
const pickable = [];            // meshes that can be clicked
let skeletonRoot = null;
let selected = null;
let hovered = null;
let homeView = null;
const pivotMarkers = [];
let panel = null;
let restMatrices = null;         // every bone's world matrix in the rest pose

// ---------- load model ----------
const draco = new DRACOLoader().setDecoderPath('./vendor/three/draco/');
const loader = new GLTFLoader().setDRACOLoader(draco);

// The fitted joint axes and the master muscle action table, needed before the skeleton is set up.
let jointAxes = null;
let elbowSdf = null;
let elbowContacts = null;   // side -> ElbowContact
let kneeSdf = null;
let hipSdf = null;
let kneeContacts = null;    // side -> the knee's contact pass (an ElbowContact on the knee's bones)
let hipContacts = null;     // side -> the hip's (on the hip bone and the top of the femur)
let ankleSdf = null;
let ankleContacts = null;   // side -> the ankle's contact pass (an ElbowContact on the ankle's bones)
let wristSdf = null;
let wristContacts = null;   // side -> the wrist's contact pass (an ElbowContact on the wrist's bones)
let movements = [];
let actionTable = null;
let rigs = null;
let player = null;
let spine = null;
let boneGrid = null;
let trunkField = null;
let neckField = null;
const ready = Promise.all([
  fetch('./models/joint_axes.json', { cache: 'no-cache' }).then((r) => r.json()),
  fetch('./models/muscle_actions.json', { cache: 'no-cache' }).then((r) => r.json()),
  loadElbowSdf('./models/elbow_sdf'),
  loadElbowSdf('./models/knee_sdf'),
  loadElbowSdf('./models/ankle_sdf'),
  loadElbowSdf('./models/wrist_sdf'),
  loadElbowSdf('./models/hip_sdf'),
]).then(([axes, table, sdf, ksdf, asdf, wsdf, hsdf]) => { jointAxes = axes; actionTable = table; elbowSdf = sdf; kneeSdf = ksdf; ankleSdf = asdf; wristSdf = wsdf; hipSdf = hsdf; movements = movementsFrom(table, axes.girdle); });

ready.then(() => loader.load(
  './models/skeleton.glb',
  (gltf) => {
    skeletonRoot = gltf.scene.getObjectByName('Skeleton') || gltf.scene;
    scene.add(gltf.scene);

    gltf.scene.traverse((obj) => {
      const data = obj.userData || {};
      if (!data.id) return;
      bones.set(data.id, obj);
      if (obj.isMesh) {
        obj.material = data.kind === 'cartilage' ? materials.cartilage : materials.bone;
        obj.userData.baseMaterial = obj.material;
        obj.layers.set(data.kind === 'cartilage' ? LAYER.cartilage : LAYER.bone);
        pickable.push(obj);
      }
      // A small marker at each node's origin = the joint pivot used for future animation.
      const marker = new THREE.Mesh(pivotGeometry, pivotMaterial);
      marker.visible = false;
      marker.renderOrder = 10;
      marker.raycast = () => {};
      marker.layers.set(LAYER.pivot);
      obj.add(marker);
      pivotMarkers.push(marker);
    });

    frameHome();
    setView('front', false);
    statusEl.hidden = true;

    // every bone's world matrix in the rest pose, for hanging the static muscles on their bones
    skeletonRoot.updateMatrixWorld(true);
    const restWorld = new Map();
    for (const [id, obj] of bones) restWorld.set(id, obj.matrixWorld.clone());
    restMatrices = restWorld;
    const bodyCentre = new THREE.Box3().setFromObject(skeletonRoot).getCenter(new THREE.Vector3());

    // The joints that move so far, and the movements they play (from the master action table).
    const arms = { right: new ArmRig('right', jointAxes.arm, bones, skeletonRoot, jointAxes.hand), left: new ArmRig('left', jointAxes.arm, bones, skeletonRoot, jointAxes.hand) };
    const legs = { right: new LegRig('right', jointAxes.leg, bones, skeletonRoot), left: new LegRig('left', jointAxes.leg, bones, skeletonRoot) };
    const girdles = { right: new GirdleRig('right', jointAxes.girdle, bones), left: new GirdleRig('left', jointAxes.girdle, bones) };
    const shoulders = { right: new ShoulderRig('right', jointAxes.arm, bones, girdles.right), left: new ShoulderRig('left', jointAxes.arm, bones, girdles.left) };
    const hips = { right: new HipRig('right', jointAxes.leg, bones), left: new HipRig('left', jointAxes.leg, bones) };
    rigs = { right: new SideRig([girdles.right, shoulders.right, arms.right, hips.right, legs.right]), left: new SideRig([girdles.left, shoulders.left, arms.left, hips.left, legs.left]) };
    rigs.right.girdle = girdles.right; rigs.left.girdle = girdles.left;
    rigs.right.shoulder = shoulders.right; rigs.left.shoulder = shoulders.left;
    rigs.right.arm = arms.right; rigs.right.leg = legs.right;
    rigs.right.hip = hips.right; rigs.left.hip = hips.left;
    // (how far the knee is off the way it bends with the hip in the hip's flexion and extension:
    // HipRig.sagittal)
    for (const side of ['right', 'left']) hips[side].kneeOff = (f) => legs[side].pose.knee - companionKnee(f, legs[side].restPose.knee);
    rigs.left.arm = arms.left; rigs.left.leg = legs.left;
    spine = new SpineRig(bones, restWorld);
    rigs.spine = spine;
    player = createPlayer({ rigs, movements, spine, root: skeletonRoot, onChange: (info) => panel && panel.showProgress(info) });
    // the elbow's contact pass: keeps the muscles of the elbow and the forearm out of the bones
    // and each other (elbow-contact.js)
    elbowContacts = {};
    for (const side of ['right', 'left']) {
      // (as the wrist alone flexes, extends or deviates, the muscles keep the pushes it gave them with the
      // side at rest instead of running it, so the forearm's sliding bellies aren't pushed to and
      // fro; the wrist's pass works there; see stillBut)
      const arm = arms[side], wp = arm.wristPoint, down = arm.forearmDown;
      elbowContacts[side] = new ElbowContact({
        sdf: elbowSdf, rig: arm, bones, restWorld, side,
        hold: {
          still: () => stillBut(side, []), on: () => stillBut(side, ['flex', 'dev']),
          ease: () => smoothstep(0, WRIST_HOLD_EASE, wristAngle(arm)),
          // (kept whole from WRIST_HOLD[1] up the forearm from the wrist, none below WRIST_HOLD[0])
          keep: (x, y, z) => smoothstep(WRIST_HOLD[0], WRIST_HOLD[1], -((x - wp.x) * down.x + (y - wp.y) * down.y + (z - wp.z) * down.z)),
        },
        // (as the forearm alone turns, with the elbow bent or not, the pushes found with it fully
        // supinated are turned with it instead; also with it fully supinated while pronation or
        // supination is played, so the sweep's two ends match it)
        turn: { on: () => stillBut(side, ['elbow', 'pron']) && (arm.pose.pron !== 0 || turning(side)) },
        // (as the arm rotates at the shoulder, the pushes found with it unrotated are turned with
        // the humerus instead; also with it unrotated while medial or lateral rotation is played,
        // so the sweep matches its setup and its way home)
        spin: { shoulder: shoulders[side], bone: shoulders[side].humerus, key: 'shRot', more: () => girdles[side].pose, on: () => shoulders[side].pose.shRot !== 0 || shoulders[side].turning },
      });
      player.addPost(() => elbowContacts[side].resolve());
    }
    // the knee's: keeps the muscles of the knee out of its bones and each other as it bends
    kneeContacts = {};
    // (degrees between the knee angles the pushes are found at as the thigh flexes or extends)
    const KNEE_SPIN_GRID = 5;
    for (const side of ['right', 'left']) {
      const leg = legs[side];
      kneeContacts[side] = new ElbowContact({
        sdf: kneeSdf, rig: leg, bones, restWorld, side, boneNames: KNEE_BONES,
        angle: () => Math.max(0, leg.pose.knee - leg.restPose.knee), fade: KNEE_CONTACT_FADE, near: 0.012, gap: 0, tolerance: 0.0015, soft: true,
        zone: (x, y, z) => 1 - smoothstep(0.08, 0.14, Math.hypot(x - leg.kneePoint.x, y - leg.kneePoint.y, z - leg.kneePoint.z)),
        squeeze: { weights: (rest) => leg.squeezeWeights(rest), frame: () => leg.squeezeFrame(), apply: (W, w, f) => leg.squeezeApply(W, w, f) },
        // (as the leg rotates at the hip, the femur, the knee and the leg below turn together: the
        // pushes found with the hip unrotated are turned with the femur instead of the pass being
        // run again, which pushed the sartorius, the quadriceps, the hamstrings and gracilis to and
        // fro by 5 to 20 mm from one degree to the next; also with it unrotated while the hip's
        // medial or lateral rotation is played, so the sweep matches its setup and its way home)
        // (and as the thigh flexes or extends with the knee bent (hip flexion, which bends the knee
        // on the way), the same: the pushes found with the hip unflexed and the knee as posed are
        // carried with the femur, so the pass runs as in knee flexion instead of pushing the
        // thigh's two-joint muscles to and fro by 3 to 11 mm from one degree to the next; with
        // the knee straight the pass does nothing either way)
        spin: {
          shoulder: hips[side], bone: hips[side].femur, key: ['hipRot', 'hipFlex', 'hipTilt'],
          on: () => hips[side].pose.hipRot !== 0 || hips[side].turning || (hips[side].jointFlex() !== 0 && leg.pose.knee !== leg.restPose.knee),
          // (in flexion and extension, the pushes found every few degrees of the knee and blended)
          grid: () => (hips[side].pose.hipRot === 0 && !hips[side].turning ? KNEE_SPIN_GRID : 0),
        },
        // (as the leg below the knee turns about the tibia's long axis, the pushes found with it
        // unrotated are turned with it, each point by its share of the turn, instead of the pass
        // being run again; also with it unrotated while the knee's medial or lateral rotation is
        // played, so the sweep matches its setup and its way home)
        twist: { leg, more: () => hips[side].pose, on: () => leg.pose.krot !== 0 || leg.turning },
      });
      player.addPost(() => kneeContacts[side].resolve());
    }
    // the hip's: keeps the muscles that cross the hip out of the hip bone, the top of the femur
    // and each other as the thigh flexes past HIP_CONTACT_FROM degrees or extends, fading in over
    // HIP_CONTACT_FADE degrees (in extension, two thirds of that), so with the hip flexed no more
    // than that (abduction, the rotations, adduction at 25 degrees) it does nothing at all
    hipContacts = {};
    for (const side of ['right', 'left']) {
      const hip = hips[side];
      hipContacts[side] = new ElbowContact({
        sdf: hipSdf, rig: hip, bones, restWorld, side, boneNames: HIP_BONES,
        angle: () => { const f = hip.jointFlex(); return f > HIP_CONTACT_FROM ? f - HIP_CONTACT_FROM : f < 0 ? -1.5 * f : 0; },
        fade: HIP_CONTACT_FADE, near: 0.012, gap: 0, tolerance: 0.0015, soft: true, idleAtRest: true, depth: [0.014, 0.032],
        zone: (x, y, z) => 1 - smoothstep(0.12, 0.2, Math.hypot(x - hip.C.x * (side === 'right' ? 1 : -1), y - hip.C.y, z - hip.C.z)),
        // (it reaches deeper into bone than the knee's, depth, as the top of the femur is thick)
        // (found every HIP_CONTACT_GRID degrees of the hip's own flexion, each node filtered over
        // half a step either way, and blended, while the
        // pose keeps to the path of the hip's flexion and extension: the hip neither abducted nor
        // rotated, and the knee as those movements bend it; see ElbowContact's grid)
        grid: {
          step: HIP_CONTACT_GRID,
          filter: true,
          on: () => {
            const p = hip.pose, lg = legs[side];
            return p.hipAbd === 0 && p.hipRot === 0 && !hip.turning && Math.abs(lg.pose.knee - companionKneeAtJoint(hip.jointFlex(), lg.restPose.knee)) < 1e-6;
          },
          value: () => hip.jointFlex(),
          at: (v) => {
            const lg = legs[side], saved = { hip: { ...hip.pose }, leg: { ...lg.pose } };
            hip.setPose({ ...hip.pose, hipFlex: v, hipTilt: 0 });
            lg.setPose({ ...lg.pose, knee: companionKneeAtJoint(v, lg.restPose.knee) });
            hip.femur.updateMatrixWorld(true);
            return saved;
          },
          back: (saved) => { hip.setPose(saved.hip); legs[side].setPose(saved.leg); hip.femur.updateMatrixWorld(true); },
          key: () => JSON.stringify([{ ...legs[side].pose, knee: 0 }]),
        },
      });
      // (and the thin sheets kept over the muscles under them: HipLayers)
      const layers = new HipLayers(hip, hipContacts[side], bones, restWorld);
      hipContacts[side].layers = layers;
      player.addPost(() => { hipContacts[side].resolve(); layers.run(); });
    }
    // the ankle's: keeps the muscles that cross the ankle out of its bones and each other as it
    // turns (the calf's bellies too, which press on each other as they shorten), fading in over
    // the first ANKLE_CONTACT_FADE degrees from rest, so in every other movement it does nothing
    ankleContacts = {};
    for (const side of ['right', 'left']) {
      const leg = legs[side];
      ankleContacts[side] = new ElbowContact({
        sdf: ankleSdf, rig: leg, bones, restWorld, side, boneNames: ANKLE_BONES,
        angle: () => Math.abs(leg.pose.ankle - leg.restPose.ankle), fade: ANKLE_CONTACT_FADE, near: 0.02, gap: 0, tolerance: 0.002, soft: true,
        yields: (a, b) => (ANKLE_YIELDS[a] && ANKLE_YIELDS[a][b]) || 0, smoothing: false, idleAtRest: true,
      });
      player.addPost(() => ankleContacts[side].resolve());
    }
    // whether pronation or supination is being played on the side (or held at its end)
    function turning(side) {
      const i = player.state();
      return !!i.movement && i.movement.joint === 'radio_ulnar' && i.sides.includes(side) && (i.phase === 'sweep' || i.phase === 'hold');
    }
    // Whether every joint of the side (and the trunk) is at rest, but for those in `but` (pose keys).
    function stillBut(side, but) {
      if (spine && !spine.isRest()) return false;
      const rig = rigs[side], p = rig.pose, r = rig.restPose;
      for (const k of Object.keys(r)) if (!but.includes(k) && p[k] !== r[k]) return false;
      return true;
    }
    // the wrist's: keeps the tendons that cross the wrist out of its bones (the lower radius and
    // ulna, the carpals and the metacarpals' bases) as it flexes and extends, fading in over the
    // first WRIST_CONTACT_FADE degrees; the tendons don't push on each other (the carpal tunnel and
    // the retinacula keep them in their own lanes), so nothing jumps from one degree to the next
    wristContacts = {};
    for (const side of ['right', 'left']) {
      const arm = arms[side];
      wristContacts[side] = new ElbowContact({
        sdf: wristSdf, rig: arm, bones, restWorld, side, boneNames: WRIST_BONES,
        angle: () => wristAngle(arm), fade: WRIST_CONTACT_FADE, near: 0.01, gap: 0, tolerance: 0.001, soft: true,
        apart: false, strict: new Set(WRIST_BONES.slice(2)), edge: 0.01, smoothing: false, idleAtRest: true,
      });
      player.addPost(() => wristContacts[side].resolve());
    }

    // The muscles, one data file per region, loaded one after another.
    panel = createUI({ player, movements, table: actionTable, flyTo, bodyCentre, view: viewApi });
    loadStaticMuscles(restWorld);

    // Handy for animating later from the console or another script:
    //   skeleton.bones.get('Humerus.r').rotation.x = -0.5
    window.skeleton = { root: skeletonRoot, bones, setView, camera, controls, select: (id) => select(bones.get(id) || null), rigs, player, movements, renderer, scene, elbowContacts, kneeContacts, hipContacts, ankleContacts, wristContacts };
  },
  (event) => {
    if (event.total) statusEl.textContent = `Loading skeleton… ${Math.round((event.loaded / event.total) * 100)}%`;
  },
  (error) => {
    console.error(error);
    statusEl.textContent = 'Could not load the skeleton model. See the browser console for details.';
  }
)).catch((error) => {
  console.error(error);
  statusEl.textContent = 'Could not load the joint or action data. See the browser console for details.';
});

const pivotGeometry = new THREE.SphereGeometry(0.004, 12, 8);
const pivotMaterial = new THREE.MeshBasicMaterial({ color: 0xff4d6d, depthTest: false, transparent: true, opacity: 0.9 });

// ---------- static muscles ----------
// Shape-only muscles, one data file per region, loaded one after another in the background.
const staticRegions = [];
async function loadStaticMuscles(restWorld) {
  let ids = [];
  try {
    ids = (await fetch('./models/static/regions.json', { cache: 'no-cache' }).then((r) => r.json())).regions;
  } catch (error) {
    console.error(error);
  }
  const material = staticMaterial();
  for (const id of ids) {
    panel.setLoading(`Loading muscles… (${staticRegions.length + 1} of ${ids.length})`);
    try {
      const region = await loadStaticRegion({ url: `./models/static/${id}`, bones, restWorld, fallback: skeletonRoot, material });
      staticRegions.push(region);
      for (const m of region.muscles) for (const side of Object.values(m.sides)) side.meshes.forEach((mesh) => { mesh.layers.set(LAYER.muscle); pickable.push(mesh); });
      shapeMuscles(region.muscles, restWorld);
      player.runPosts();
      panel.addMuscles(region.muscles);
    } catch (error) {
      console.error(`Could not load the ${id} muscles`, error);
    }
  }
  panel.setLoading(null);
  window.skeleton.staticRegions = staticRegions;
  window.skeleton.trunkField = trunkField;
  window.skeleton.boneGrid = boneGrid;
  window.skeleton.neckField = neckField;
}

// the heights of the tips of the spinous processes of C7 and of T3 and T4 (where the trapezius'
// upper fibres end and its lower ones begin)
let spinous = null;
function spinousHeights() {
  if (spinous) return spinous;
  const tip = (id) => {
    const bone = bones.get(id), pa = bone.geometry.attributes.position, p = new THREE.Vector3();
    let best = null;
    for (let i = 0; i < pa.count; i++) {
      p.fromBufferAttribute(pa, i).applyMatrix4(bone.matrixWorld);
      if (!best || p.z < best.z) best = p.clone();
    }
    return best.y;
  };
  spinous = { c7: tip('Vertebra C7'), t3: (tip('Vertebra T3') + tip('Vertebra T4')) / 2 };
  return spinous;
}

// every bone's points at rest, for finding which of the trunk's bodies a muscle lies on
function boneGridFor(restWorld) {
  if (!boneGrid) {
    boneGrid = new BoneGrid(skeletonRoot, restWorld, spine);
    trunkField = new TrunkField(boneGrid);
    // the neck's own bodies (T1, its vertebrae and the head), for sharing out what goes with T1
    const grid = new BoneGrid(skeletonRoot, restWorld, spine, true);
    neckField = { grid, field: new TrunkField(grid, { neck: true }) };
  }
  return boneGrid;
}

const ELBOW_NEIGHBOURS = new Set(['deltoid', 'coracobrachialis']);
// The knee's contact pass: its bones; the muscles it moves (those that cross the knee, and the
// soleus, which the calf presses on the thigh with); the neighbours that only get in their way;
// and the knee's flexion over which it fades in (degrees).
const KNEE_BONES = ['Femur', 'Tibia', 'Fibula', 'Patella'];
// the hip's contact pass (main: hipContacts): its bones, the muscles it moves (those that cross the
// hip) and those that only get in their way (the belly wall and the pelvic floor)
const HIP_BONES = ['Hip bone', 'Femur'];
const HIP_MOVED = new Set(['psoas_major', 'iliacus', 'gluteus_maximus', 'gluteus_medius', 'gluteus_minimus', 'piriformis', 'obturator_internus', 'gemellus_superior', 'gemellus_inferior', 'quadratus_femoris', 'obturator_externus', 'pectineus', 'adductor_longus', 'adductor_brevis', 'adductor_magnus', 'gracilis', 'sartorius', 'tensor_fasciae_latae', 'quadriceps_femoris', 'biceps_femoris', 'semitendinosus', 'semimembranosus']);
const HIP_NEIGHBOURS = new Set(['external_oblique', 'internal_oblique', 'transversus_abdominis', 'rectus_abdominis', 'pyramidalis', 'levator_ani', 'coccygeus', 'external_anal_sphincter']);
const HIP_CONTACT_FROM = 25;
const HIP_CONTACT_FADE = 15;
const HIP_CONTACT_GRID = 5;
const KNEE_MOVED = new Set(['soleus']);
const KNEE_NEIGHBOURS = new Set(['adductor_magnus', 'adductor_longus', 'fibularis_longus', 'tibialis_anterior', 'extensor_digitorum_longus', 'tibialis_posterior', 'flexor_digitorum_longus', 'flexor_hallucis_longus']);
const KNEE_CONTACT_FADE = 5;
// The ankle's contact pass: its bones, and the degrees from rest over which it fades in.
const ANKLE_BONES = ['Tibia', 'Fibula', 'Talus', 'Calcaneus', 'Navicular bone', 'Cuboid bone', 'Medial cuneiform bone', 'Intermediate cuneiform bone', 'Lateral cuneiform bone'];
const ANKLE_CONTACT_FADE = 5;
// The wrist's contact pass: its bones, and the degrees of flexion, extension or deviation over which it fades
// in (and the elbow's fades out).
const WRIST_BONES = ['Radius', 'Ulna', 'Scaphoid bone', 'Lunate bone', 'Triquetrum bone', 'Pisiform bone', 'Trapezium bone', 'Trapezoid bone', 'Capitate bone', 'Hamate bone',
  'First metacarpal bone', 'Second metacarpal bone', 'Third metacarpal bone', 'Fourth metacarpal bone', 'Fifth metacarpal bone'];
const WRIST_CONTACT_FADE = 4;
// the stretch up the forearm from the wrist over which the elbow's pass' pushes, kept at rest, fade
// out as the wrist turns (m): the tendons there bend with the hand
const WRIST_HOLD = [0.02, 0.05];
const WRIST_HOLD_EASE = 12;   // ...over this many degrees
// how far the wrist is from straight, degrees: the larger of its flexion (or extension) and its
// deviation
const wristAngle = (arm) => Math.max(Math.abs(arm.pose.flex), Math.abs(arm.pose.dev));
// Which of the ankle's muscles give way to which, and by how much of the way: the calf's layers,
// the superficial over the deep (the gastrocnemius over the plantaris and the soleus, the
// plantaris over the soleus), as their bellies thicken; the rest only keep out of the bones.
const ANKLE_YIELDS = {
  gastrocnemius: { soleus: 1 },
  soleus: { fibularis_longus: 0.5, flexor_hallucis_longus: 0.5, flexor_digitorum_longus: 0.5 },
  fibularis_longus: { soleus: 0.5 },
  flexor_hallucis_longus: { soleus: 0.5 },
  flexor_digitorum_longus: { soleus: 0.5 },
};
const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// Muscles that cross a joint that moves are reshaped as it moves; every muscle that takes part
// in a movement lights up when it works.
const inMovement = (id) => movements.some((mv) => [...mv.prime, ...mv.assist].some((m) => m.split('.')[0] === id));
function shapeMuscles(list, restWorld) {
  for (const m of list) {
    const leg = !ATTACHMENTS[m.id] && LEG_ATTACHMENTS[m.id];
    const ends = ATTACHMENTS[m.id] || LEG_ATTACHMENTS[m.id];
    for (const [side, ms] of Object.entries(m.sides)) {
      const s = side === 'right' ? 'r' : 'l';
      const mesh = ms.meshes[0];
      let shaper = null;
      if (GIRDLE_ATTACHMENTS[m.id]) {
        shaper = new GirdleDeformer({
          mesh, tendon: mesh.userData.tendon, hangId: mesh.parent.parent.userData.id, spec: { ...GIRDLE_ATTACHMENTS[m.id], key: m.id }, side,
          bones, restWorld, rig: rigs[side].girdle, shoulder: rigs[side].shoulder, spinousHeights: spinousHeights(),
        });
      } else if (HIP_ATTACHMENTS[m.id]) {
        // the muscles that cross only the hip, shaped like those of the shoulder girdle
        shaper = new GirdleDeformer({
          mesh, tendon: mesh.userData.tendon, hangId: mesh.parent.parent.userData.id, spec: { ...HIP_ATTACHMENTS[m.id], key: m.id }, side,
          bones, restWorld, rig: rigs[side].hip, shoulder: rigs[side].hip,
        });
      } else if (ends) {
        // the thigh's muscles whose heads work apart at the hip (the rectus femoris of the
        // quadriceps, the long head of the biceps femoris)
        const heads = leg && (m.id === 'quadriceps_femoris' || m.id === 'biceps_femoris')
          ? thighHeads(m.id, mesh, mesh.userData.tendon, bones, restWorld, side) : null;
        shaper = new MuscleDeformer({
          mesh, tendon: mesh.userData.tendon, rig: leg ? rigs[side].leg : rigs[side].arm, bones, restWorld,
          key: m.id, hangId: mesh.parent.parent.userData.id, originId: `${ends[0]}.${s}`, insertId: `${ends[1]}.${s}`, wrap: ends[2] === 'wrap', digits: ends[2] === 'digits',
          beyondId: ends[3] ? `${ends[3]}.${s}` : null, joins: ends[2] === 'joins',
          shoulder: leg ? rigs[side].hip : rigs[side].shoulder,
          partW: ends[0] === 'Scapula' ? armHeads(m.id, mesh, mesh.userData.tendon, bones, restWorld, side) : heads ? heads.partW : null,
          hipBlend: heads && heads.origin ? new HipBlend(rigs[side].hip, heads, mesh.geometry.attributes.position.array, bones, restWorld) : null,
        });
      } else if (inMovement(m.id)) {
        shaper = new MusclePainter({ mesh, tendon: mesh.userData.tendon });
      }
      // a muscle of the trunk also goes with the vertebrae, the ribs and the sternum as the spine moves
      const hang = mesh.parent.parent, hangId = hang.userData.id;
      const hangBody = bodyOf(hang);
      // (and those of the neck with its vertebrae and the head as the neck moves)
      const weights = trunkWeights(mesh.geometry.attributes.position.array, mesh.geometry.index.array, boneGridFor(restWorld), trunkField, spine, hangBody, neckField);
      if (weights) {
        shaper = new TrunkSkin({ mesh, inner: shaper, weights, spine, hang, hangRestInv: restWorld.get(hangId).clone().invert(), hangBody, hangNeckBody: neckBodyOf(hang) });
      }
      if (shaper) {
        mesh.userData.shaper = shaper;   // for looking into from the console
        player.register(m.id, side, shaper);
        // the muscles of the elbow and the forearm take part in the elbow's contact pass; the
        // deltoid and the coracobrachialis only get in their way
        if (ATTACHMENTS[m.id] && shaper instanceof MuscleDeformer) elbowContacts[side].add(m.id, shaper);
        else if (ELBOW_NEIGHBOURS.has(m.id) && shaper.rest && shaper.mesh) elbowContacts[side].add(m.id, shaper, true);
        // and those of the knee in the knee's
        if (LEG_ATTACHMENTS[m.id] && shaper instanceof MuscleDeformer && (shaper.kneeBend || KNEE_MOVED.has(m.id))) kneeContacts[side].add(m.id, shaper);
        else if (KNEE_NEIGHBOURS.has(m.id) && shaper.rest && shaper.mesh) kneeContacts[side].add(m.id, shaper, true);
        // and those that cross the hip in the hip's (the psoas, carried with the trunk, by its own
        // deformer's shape)
        const own = shaper.inner || shaper;
        if (HIP_MOVED.has(m.id) && own.rest && own.mesh) hipContacts[side].add(m.id, own);
        else if (HIP_NEIGHBOURS.has(m.id) && own.rest && own.mesh) hipContacts[side].add(m.id, own, true);
        // and those that cross the ankle in the ankle's
        if (LEG_ATTACHMENTS[m.id] && shaper instanceof MuscleDeformer && shaper.ankleBend) ankleContacts[side].add(m.id, shaper);
        // and those that cross the wrist in the wrist's
        if (ATTACHMENTS[m.id] && shaper instanceof MuscleDeformer && shaper.crossWrist) wristContacts[side].add(m.id, shaper);
      }
    }
    m.movements = movements.filter((mv) => [...mv.prime, ...mv.assist].some((x) => x.split('.')[0] === m.id));
    if (m.movements.length) m.kind = 'animated';
  }
}

// ---------- camera views ----------
function frameHome() {
  const box = new THREE.Box3().setFromObject(skeletonRoot);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const fov = THREE.MathUtils.degToRad(camera.fov);
  const fitHeight = (size.y / 2) / Math.tan(fov / 2);
  const fitWidth = (Math.max(size.x, size.z) / 2) / Math.tan(fov / 2) / camera.aspect;
  homeView = { center, distance: Math.max(fitHeight, fitWidth) * 1.12 };
}

const VIEW_DIRS = {
  front: new THREE.Vector3(0, 0, 1),   // looking at the face
  back: new THREE.Vector3(0, 0, -1),
  left: new THREE.Vector3(1, 0, 0),    // the person's left side
  right: new THREE.Vector3(-1, 0, 0),  // the person's right side
  top: new THREE.Vector3(0, 1, 0.0001).normalize(),
  reset: new THREE.Vector3(0.55, 0.12, 1).normalize(),
};

let tween = null;
// Fly the camera to look at `target` from `position`.
function flyTo(target, position) {
  tween = {
    t0: performance.now(),
    duration: 750,
    fromPos: camera.position.clone(),
    fromTarget: controls.target.clone(),
    toPos: position.clone(),
    toTarget: target.clone(),
  };
}

function setView(name, animate = true) {
  if (!homeView) return;
  const dir = VIEW_DIRS[name];
  if (!dir) return;
  const target = homeView.center.clone();
  let distance = homeView.distance;
  if (name === 'top') distance *= 0.55; // top view only needs to fit the shoulders
  const position = target.clone().addScaledVector(dir, distance);
  if (!animate) {
    camera.position.copy(position);
    controls.target.copy(target);
    controls.update();
    return;
  }
  tween = {
    t0: performance.now(),
    duration: 650,
    fromPos: camera.position.clone(),
    fromTarget: controls.target.clone(),
    toPos: position,
    toTarget: target,
  };
}

function stepTween(now) {
  if (!tween) return;
  const k = Math.min(1, (now - tween.t0) / tween.duration);
  const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
  // Interpolate around the target so the camera orbits instead of cutting through the body.
  const target = tween.fromTarget.clone().lerp(tween.toTarget, e);
  const fromOff = tween.fromPos.clone().sub(tween.fromTarget);
  const toOff = tween.toPos.clone().sub(tween.toTarget);
  const r = THREE.MathUtils.lerp(fromOff.length(), toOff.length(), e);
  const fromDir = fromOff.normalize();
  const toDir = toOff.normalize();
  let dir;
  if (fromDir.dot(toDir) < -0.999) {
    // Opposite directions: swing round through the side.
    const side = new THREE.Vector3(0, 1, 0).cross(fromDir).normalize();
    if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3().crossVectors(fromDir, side).normalize(), Math.PI * e);
    dir = fromDir.clone().applyQuaternion(q);
  } else {
    const q = new THREE.Quaternion().setFromUnitVectors(fromDir, toDir);
    dir = fromDir.clone().applyQuaternion(new THREE.Quaternion().slerp(q, e));
  }
  camera.position.copy(target).addScaledVector(dir, r);
  controls.target.copy(target);
  if (k >= 1) tween = null;
}

controls.addEventListener('start', () => { tween = null; });

// frame rate, averaged over half a second
const fpsEl = document.getElementById('fps');
const fps = { frames: 0, since: performance.now() };
function stepFps(now) {
  if (fpsEl.hidden) return;
  fps.frames++;
  if (now - fps.since >= 500) {
    fpsEl.textContent = `${Math.round((fps.frames * 1000) / (now - fps.since))} FPS`;
    fps.frames = 0; fps.since = now;
  }
}

// ---------- picking ----------
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();

function pick(clientX, clientY) {
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  raycaster.layers.mask = camera.layers.mask & ~(1 << LAYER.pivot);
  const hit = raycaster.intersectObjects(pickable, false).find((h) => isShown(h.object));
  return hit ? hit.object : null;
}

function isShown(obj) {
  for (let o = obj; o; o = o.parent) if (!o.visible) return false;
  return true;
}

function applyMaterial(obj) {
  if (!obj || obj.userData.kind === 'muscle') return;
  const base = obj.userData.faint ? (obj.userData.kind === 'cartilage' ? materials.cartilageFaint : materials.boneFaint) : obj.userData.baseMaterial;
  obj.material = obj === selected ? materials.selected : obj === hovered ? materials.hover : base;
}

function select(obj) {
  if (obj && obj.userData.kind === 'muscle') {
    // Muscles have no info card: clicking one picks it in the muscle panel.
    if (panel) panel.selectByMesh(obj);
    obj = null;
  }
  const prev = selected;
  selected = obj;
  applyMaterial(prev);
  applyMaterial(obj);
  if (!panel) return;
  if (!obj) { panel.showBone(null); return; }
  const d = obj.userData;
  const parentObj = d.parent_id ? bones.get(d.parent_id) : null;
  panel.showBone({ label: d.label, region: d.region, kind: d.kind, parent: parentObj ? parentObj.userData.label : '' });
}

let down = null;
renderer.domElement.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, button: e.button }; });
renderer.domElement.addEventListener('pointerup', (e) => {
  if (!down || down.button !== 0) return;
  const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
  down = null;
  if (moved > 4) return; // that was a rotate, not a click
  select(pick(e.clientX, e.clientY));
});

let hoverQueued = null;
renderer.domElement.addEventListener('pointermove', (e) => {
  // hover labels are for a mouse; a finger has no hover
  if (e.pointerType !== 'mouse') return;
  hoverQueued = { x: e.clientX, y: e.clientY, dragging: e.buttons !== 0 };
});
renderer.domElement.addEventListener('pointerleave', () => { hoverQueued = { leave: true }; });

function updateHover() {
  if (!hoverQueued) return;
  const q = hoverQueued;
  hoverQueued = null;
  const obj = q.leave || q.dragging ? null : pick(q.x, q.y);
  if (obj !== hovered) {
    const prev = hovered;
    hovered = obj;
    applyMaterial(prev);
    applyMaterial(obj);
  }
  if (obj) {
    hoverEl.textContent = obj.userData.label;
    hoverEl.style.left = `${q.x}px`;
    hoverEl.style.top = `${q.y}px`;
    hoverEl.hidden = false;
    renderer.domElement.style.cursor = 'pointer';
  } else {
    hoverEl.hidden = true;
    renderer.domElement.style.cursor = '';
  }
}

// ---------- focus on the joint of an action ----------
// For each joint: the bones that frame it (the middle of their origins, which are the joints'
// pivots), how far round it to show (metres: the reach of the part that moves), and the bones that
// take part (each `from` bone and every bone that hangs on it, short of the `stop` bones). '{s}'
// is the side, r or l. The trunk's joints are on the midline.
const JOINT_FOCUS = {
  shoulder_girdle: { at: ['Clavicle.{s}', 'Scapula.{s}', 'Humerus.{s}'], reach: 0.3, from: ['Clavicle.{s}', 'Manubrium of sternum'], stop: ['Ulna.{s}', 'Radius.{s}', 'Clavicle.{o}', 'Body of sternum', 'Costal cartilage of first rib.{s}', 'Costal cartilage of first rib.{o}'] },
  shoulder: { at: ['Humerus.{s}'], reach: 0.62, from: ['Scapula.{s}', 'Clavicle.{s}'], stop: [] },
  elbow: { at: ['Ulna.{s}'], reach: 0.4, from: ['Humerus.{s}'], stop: [] },
  radio_ulnar: { at: ['Ulna.{s}'], reach: 0.32, from: ['Humerus.{s}'], stop: [] },
  wrist: { at: ['Lunate bone.{s}'], reach: 0.2, from: ['Radius.{s}', 'Ulna.{s}'], stop: [] },
  fingers: { at: ['Proximal phalanx of third finger of hand.{s}'], reach: 0.14, from: ['Lunate bone.{s}', 'Scaphoid bone.{s}'], stop: [] },
  thumb: { at: ['First metacarpal bone.{s}', 'Distal phalanx of first finger of hand.{s}'], reach: 0.12, from: ['Trapezium bone.{s}'], stop: [] },
  hip: { at: ['Femur.{s}', 'Tibia.{s}'], reach: 0.62, from: ['Hip bone.{s}', 'Sacrum'], stop: ['Hip bone.{o}', 'Vertebra L5', 'Coccyx'] },
  knee: { at: ['Tibia.{s}'], reach: 0.52, from: ['Femur.{s}'], stop: [] },
  ankle: { at: ['Talus.{s}', 'First metatarsal bone.{s}'], reach: 0.22, from: ['Tibia.{s}'], stop: [] },
  subtalar: { at: ['Calcaneus.{s}', 'Navicular bone.{s}'], reach: 0.18, from: ['Talus.{s}'], stop: [] },
  toes: { at: ['Proximal phalanx of first finger of foot.{s}', 'Proximal phalanx of fifth finger of foot.{s}'], reach: 0.13, from: ['Medial cuneiform bone.{s}', 'Intermediate cuneiform bone.{s}', 'Lateral cuneiform bone.{s}', 'Cuboid bone.{s}'], stop: [] },
  spine: { at: ['Vertebra L3', 'Vertebra T3'], reach: 0.62, from: ['Sacrum'], stop: ['Hip bone.r', 'Hip bone.l', 'Coccyx', 'Vertebra C7', 'Clavicle.r', 'Clavicle.l'] },
  neck: { at: ['Vertebra C7', 'Atlas (C1)'], reach: 0.3, from: ['Vertebra C7', 'Vertebra T1'], stop: ['First rib.r', 'First rib.l'] },
  head: { at: ['Cranium', 'Atlas (C1)'], reach: 0.22, from: ['Axis (C2)'], stop: [] },
};
const MIDLINE = new Set(['spine', 'neck', 'head']);
// the way each movement is best seen: [toward the limb's own side, up, forward]
function viewFor(mv) {
  const m = mv.movement, j = mv.joint;
  if (j === 'shoulder_girdle') return m === 'elevation' || m === 'depression' ? [0.35, 0.15, 1] : m === 'protraction' || m === 'retraction' ? [0.3, 1.2, -0.5] : [0.25, 0.2, -1];
  if (j === 'subtalar') return [0.2, 0.15, -1];
  if (j === 'radio_ulnar') return [0.5, 0.35, 1];
  if (m === 'horizontal adduction' || m === 'horizontal abduction') return [0.3, 1.4, 0.4];
  if (j === 'shoulder' && m.includes('rotation')) return [1, 0.2, 0.15];
  if (j === 'hip' && m.includes('rotation')) return [0.3, 0.1, -1];
  if (j === 'knee' && m.includes('rotation')) return [0.4, 0.2, -1];
  if (m === 'rotation') return [0, 0.9, 1];
  if (m === 'lateral flexion' || m === 'abduction' || m === 'adduction' || m.includes('deviation')) return [0, 0.15, 1];
  if (j === 'thumb' && m === 'abduction') return [1, 0.2, 0.4];
  return [1, 0.15, 0.3];   // flexion and extension: from the side
}

// every bone's id -> its parent's, for finding the bones that hang on a bone
const boneTree = () => {
  const kids = new Map();
  for (const [id, obj] of bones) {
    const p = obj.userData.parent_id;
    if (!p) continue;
    if (!kids.has(p)) kids.set(p, []);
    kids.get(p).push(id);
  }
  return kids;
};
let kidsOf = null;
function bonesOfJoint(joint, sides) {
  const f = JOINT_FOCUS[joint];
  const out = new Set();
  if (!f) return out;
  kidsOf = kidsOf || boneTree();
  for (const side of MIDLINE.has(joint) ? ['right'] : sides) {
    const s = side === 'right' ? 'r' : 'l', o = s === 'r' ? 'l' : 'r';
    const sub = (id) => id.replace(/\{s\}/g, s).replace(/\{o\}/g, o);
    const stop = new Set(f.stop.map(sub));
    const walk = (id) => {
      if (stop.has(id) || out.has(id) || !bones.has(id)) return;
      out.add(id);
      for (const k of kidsOf.get(id) || []) walk(k);
    };
    f.from.map(sub).forEach(walk);
  }
  return out;
}

// Fly to the joint of a movement, on the sides that fire (both, framed together). The joint is
// found where it is in the rest pose, so the frame is the same whatever pose the body is in: a
// movement plays from the rest pose for every joint but its own (and those it bends to be measured).
function frameJoint(mv, sides) {
  const f = JOINT_FOCUS[mv.joint];
  if (!f || !restMatrices) return;
  const list = MIDLINE.has(mv.joint) ? ['right'] : sides;
  const points = [];
  for (const side of list) {
    const s = side === 'right' ? 'r' : 'l';
    const ps = f.at.map((id) => restMatrices.get(id.replace('{s}', s))).filter(Boolean).map((m) => new THREE.Vector3().setFromMatrixPosition(m));
    if (ps.length) points.push(ps.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(ps.length));
  }
  if (!points.length) return;
  const target = points.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(points.length);
  const reach = f.reach + (points.length > 1 ? points[0].distanceTo(points[1]) / 2 : 0);
  const [lat, up] = viewFor(mv);
  let fwd = viewFor(mv)[2];
  // the person's right is -X; with both sides (or the midline) seen from in front, a little to the right
  let x;
  if (MIDLINE.has(mv.joint)) x = -lat;                    // the trunk: from its right side, or square on
  else if (list.length > 1) {
    // both sides: square on from in front or behind; a side view becomes three-quarters from in front
    if (Math.abs(lat) > Math.abs(fwd)) { x = -0.65; fwd = 0.8; } else x = 0;
  } else x = list[0] === 'right' ? -lat : lat;
  const dir = new THREE.Vector3(x, up, fwd).normalize();
  // the playback bar covers the bottom of the view: frame the joint in the part above it
  const stack = document.querySelector('.bottom-stack');
  const cover = stack ? Math.min(0.5, (stack.getBoundingClientRect().height + 10) / Math.max(1, container.clientHeight)) : 0;
  const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
  const vfov = Math.atan(tanV * (1 - cover));
  const hfov = Math.atan(tanV * camera.aspect);
  const distance = Math.max(controls.minDistance, (reach / Math.sin(Math.min(vfov, hfov))) * 1.05);
  // look a little below the joint, so it sits in the middle of the part of the view left open
  const camUp = new THREE.Vector3(0, 1, 0).projectOnPlane(dir);
  if (camUp.lengthSq() < 1e-6) camUp.set(0, 0, -1);
  camUp.normalize();
  const look = target.clone().addScaledVector(camUp, -cover * tanV * distance);
  flyTo(look, look.clone().addScaledVector(dir, distance));
}

// fade the bones that take no part in the movement (null: none faded; 'all': every bone, for a
// muscle in focus)
function fadeBones(mv, sides) {
  const keep = mv === 'all' ? new Set() : mv ? bonesOfJoint(mv.joint, sides) : null;
  for (const obj of pickable) {
    if (obj.userData.kind === 'muscle') continue;
    const faint = !!(keep && !keep.has(obj.userData.id));
    if (obj.userData.faint === faint) continue;
    obj.userData.faint = faint;
    applyMaterial(obj);
  }
}

// ---------- the camera sliders ----------
// Up and down (vertical) and left and right (horizontal): each moves the camera and the point it
// looks at together, so the view keeps its direction. Up and down runs from looking at the feet to
// looking at the head; left and right runs across the body, square to the way the camera looks.
// Both follow the camera when it moves any other way (an orbit turns the left-right axis with it).
function cameraSlider(el, { vertical, read, write, text }) {
  const track = el.querySelector('.track');
  let shown = null;
  function sync() {
    const v = read();
    if (v === null || (shown !== null && Math.abs(v - shown) < 0.002)) return;
    shown = v;
    track.style.setProperty('--h', `${(v * 100).toFixed(1)}%`);
    el.setAttribute('aria-valuenow', String(Math.round(v * 100)));
    el.setAttribute('aria-valuetext', text(v));
  }
  const set = (v) => write(Math.min(1, Math.max(0, v)));
  el.addEventListener('pointerdown', (e) => {
    el.setPointerCapture(e.pointerId);
    el.classList.add('drag');
    const at = (ev) => {
      const r = track.getBoundingClientRect();
      set(vertical ? (r.bottom - ev.clientY) / r.height : (ev.clientX - r.left) / r.width);
    };
    at(e);
    const up = () => {
      el.classList.remove('drag');
      el.removeEventListener('pointermove', at);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
    };
    el.addEventListener('pointermove', at);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    e.preventDefault();
  });
  el.addEventListener('keydown', (e) => {
    const step = { ArrowUp: 0.05, ArrowRight: 0.05, ArrowDown: -0.05, ArrowLeft: -0.05, PageUp: 0.2, PageDown: -0.2 }[e.key];
    if (e.key === 'Home') set(0);
    else if (e.key === 'End') set(1);
    else if (step) set((shown ?? 0.5) + step);
    else return;
    e.preventDefault();
  });
  el.addEventListener('wheel', (e) => {
    const d = vertical ? -e.deltaY : (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : -e.deltaY);
    set((shown ?? 0.5) + Math.sign(d) * 0.04);
    e.preventDefault();
  }, { passive: false });
  return { sync };
}

// the body's extent: its height, and its centre and half-width across
let bodySpan = null;
function bodyExtent() {
  if (!bodySpan && skeletonRoot) {
    const box = new THREE.Box3().setFromObject(skeletonRoot);
    const size = box.getSize(new THREE.Vector3());
    bodySpan = { lo: box.min.y + 0.05, hi: box.max.y - 0.08, centre: box.getCenter(new THREE.Vector3()), half: Math.max(size.x, size.z) / 2 + 0.1 };
  }
  return bodySpan;
}
// shift the camera and its target together
function shiftCamera(d) {
  tween = null;
  controls.target.add(d);
  camera.position.add(d);
  controls.update();
}
// the camera's left-to-right direction, level with the floor
const across = new THREE.Vector3();
function acrossAxis() {
  camera.updateMatrixWorld();
  const e = camera.matrixWorld.elements;
  across.set(e[0], 0, e[2]);
  if (across.lengthSq() < 1e-8) across.set(1, 0, 0);
  return across.normalize();
}

const heightSlider = cameraSlider(document.getElementById('height'), {
  vertical: true,
  read: () => {
    const b = bodyExtent();
    return b ? Math.min(1, Math.max(0, (controls.target.y - b.lo) / (b.hi - b.lo))) : null;
  },
  write: (v) => {
    const b = bodyExtent();
    if (b) shiftCamera(new THREE.Vector3(0, b.lo + v * (b.hi - b.lo) - controls.target.y, 0));
  },
  text: (v) => (v < 0.2 ? 'Down, at the feet' : v > 0.85 ? 'Up, at the head' : `${Math.round(v * 100)}%`),
});
const panSlider = cameraSlider(document.getElementById('pan'), {
  vertical: false,
  read: () => {
    const b = bodyExtent();
    if (!b) return null;
    const x = new THREE.Vector3().subVectors(controls.target, b.centre).dot(acrossAxis());
    return Math.min(1, Math.max(0, (x / b.half + 1) / 2));
  },
  write: (v) => {
    const b = bodyExtent();
    if (!b) return;
    const axis = acrossAxis();
    const x = new THREE.Vector3().subVectors(controls.target, b.centre).dot(axis);
    shiftCamera(axis.clone().multiplyScalar((v * 2 - 1) * b.half - x));
  },
  text: (v) => (Math.abs(v - 0.5) < 0.03 ? 'Centre' : v < 0.5 ? `${Math.round((0.5 - v) * 200)}% left` : `${Math.round((v - 0.5) * 200)}% right`),
});

// ---------- loop ----------
function resize() {
  const { w, h } = viewSize();
  const size = renderer.getSize(new THREE.Vector2());
  if (size.x === w && size.y === h) return;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  if (skeletonRoot) frameHome();
}
new ResizeObserver(resize).observe(container);
window.addEventListener('resize', resize);

// What the shell (ui.js) may do to the view.
const viewApi = {
  // the bones and cartilage always, and every muscle (layer 1) or the action's (layer 4)
  setLayers({ only }) {
    camera.layers.mask = (1 << LAYER.pivot) | (1 << LAYER.bone) | (1 << LAYER.cartilage) | (1 << only);
  },
  frameJoint: (mv, sides) => frameJoint(mv, sides),
  fadeBones: (mv, sides) => fadeBones(mv, sides),
  setGrid: (on) => { grid.visible = on; },
  setPivots: (on) => { pivotMarkers.forEach((m) => { m.visible = on; }); },
  setFps: (on) => {
    fpsEl.hidden = !on;
    fps.frames = 0; fps.since = performance.now();
    fpsEl.textContent = '… FPS';
  },
  setTheme: (theme) => {
    scene.background.setHex(BACKGROUND[theme] || BACKGROUND.dark);
    makeGrid(theme);
  },
  clearBone: () => select(null),
  resize,
};

let lastNow = null;
renderer.setAnimationLoop((now) => {
  const dt = lastNow === null ? 0 : Math.min(0.1, (now - lastNow) / 1000);
  lastNow = now;
  if (player) player.step(dt);
  if (panel) panel.tick(now);
  stepTween(now);
  controls.update();
  updateHover();
  heightSlider.sync();
  panSlider.sync();
  renderer.render(scene, camera);
  stepFps(now);
});
