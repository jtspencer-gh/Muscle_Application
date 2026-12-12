# 3D Human Muscle Viewer

A desktop web app for viewing an anatomically accurate 3D human skeleton and its muscles in the browser. Each muscle's concentric actions are to be added one at a time; for now every muscle is a static shape.
It is plain HTML and JavaScript built on [Three.js](https://threejs.org/), with no build step.

**Live app:** https://jtspencer-gh.github.io/Muscle_Application/

The earlier version, with 17 animated muscles, their actions, fibre guides and the joint rig, is commit `9797498` (the merge of pull request #14). It can be restored or read from there.

## Features

- The full skeleton, made from 230 real bone and cartilage meshes from the Z-Anatomy atlas, which is built on BodyParts3D.
- The shoulder girdle, spine, ribcage and upper limbs keep the most detail (up to 5,000 triangles per bone). The other bones are simplified more (up to 1,500 triangles).
- Each bone is its own named object with an English label, positioned in anatomical position.
- Each bone's origin is a joint pivot, and the bones form a parent and child hierarchy, so they can be animated. Joints don't move yet.
- 119 muscles of the neck, trunk and limbs, as static shapes (see below).
- Controls:
  - Drag with the left mouse button to rotate.
  - Use the mouse wheel to zoom.
  - Drag with the right mouse button to pan.
  - Buttons give Front, Back, Left, Right and Top views, and Reset view returns to the start.
  - Click a bone to show its name, region, parent bone and how its pivot was placed.
  - Click a muscle to choose it in the Muscles panel.
  - Hover over a bone or muscle to see a quick label.
- **Show joint pivots** puts a small marker at every pivot.
- **Show FPS** shows the frame rate in the bottom-right corner.

## Muscles

Every skeletal muscle of the neck, trunk and limbs in the project's PowerPoint is in as a **static shape**: its real form, tendons and position, with no actions yet. The muscles of the head, the hand and fingers, and the foot and toes are left out, as are muscles that males and females don't share. Muscles are named in modern English; hover over a name in the panel for the name the PowerPoint uses (from Gray's Anatomy, 1918) when it differs.

**Actions come next, one joint at a time, organised by movement.** The primary and secondary actions of every muscle, and the movements they drive, were confirmed with the project owner up front in the master muscle action table: `models/muscle_actions.json`, built from `tools/muscle_action_specs.py`. Each movement (for example elbow flexion, 0 to 150°) names its prime movers and assisting muscles, and all of them move together. Muscles whose parts do different jobs (the three parts of the deltoid, the four heads of the quadriceps) list each part, so the animation reshapes each part of the one surface separately. The 17 muscles that move no joint (the pelvic floor, the infrahyoids, most breathing muscles) are left still for now. Every muscle that is animated must meet the standard below.

| Region (data file) | Muscles |
|---|---|
| Spine and neck, deep (`spine_neck`) | Splenius capitis, splenius cervicis, erector spinae (sacrospinalis), semispinalis, multifidus, rotatores, interspinales, intertransversarii; the four suboccipital muscles; longus colli, longus capitis, rectus capitis anterior and lateralis; scalenus anterior, medius and posterior |
| Sternocleidomastoid and the front of the neck (`neck_front`) | Platysma, sternocleidomastoid, digastric, stylohyoid, mylohyoid, geniohyoid, sternohyoid, sternothyroid, thyrohyoid, omohyoid |
| Shoulder girdle (`shoulder_girdle`) | Trapezius, latissimus dorsi, levator scapulae, rhomboid minor and major, pectoralis major and minor, subclavius, serratus anterior |
| Ribcage and abdomen (`ribcage_abdomen`) | External and internal intercostals, transversus thoracis, levatores costarum, serratus posterior superior and inferior, diaphragm; external and internal oblique, transversus abdominis, rectus abdominis, pyramidalis; quadratus lumborum; levator ani, coccygeus, external anal sphincter |
| Shoulder and arm (`shoulder_arm`) | Deltoid, supraspinatus, infraspinatus, teres minor, subscapularis, teres major, coracobrachialis, biceps brachii, brachialis, triceps brachii |
| Forearm (`forearm`) | Pronator teres, flexor carpi radialis, palmaris longus, flexor digitorum superficialis, flexor carpi ulnaris; flexor digitorum profundus, flexor pollicis longus, pronator quadratus; brachioradialis, extensor carpi radialis longus and brevis, anconeus, extensor digitorum, extensor digiti minimi, extensor carpi ulnaris; supinator, abductor pollicis longus, extensor pollicis brevis and longus, extensor indicis |
| Hip (`hip`) | Psoas major, iliacus; gluteus maximus, medius and minimus, tensor fasciae latae (with the iliotibial tract); piriformis, obturator internus, gemellus superior and inferior, quadratus femoris, obturator externus; pectineus, adductor longus, brevis and magnus, gracilis |
| Knee (`knee`) | Sartorius, quadriceps femoris (rectus femoris and the three vasti as one muscle), biceps femoris, semitendinosus, semimembranosus, popliteus |
| Ankle (`ankle`) | Tibialis anterior, extensor hallucis longus, extensor digitorum longus, fibularis tertius; fibularis longus and brevis; gastrocnemius (with the calcaneal tendon), soleus, plantaris; flexor hallucis longus, flexor digitorum longus, tibialis posterior |

**Not included, because Z-Anatomy has no mesh for them:** psoas minor, articularis genu (only its attachment), semispinalis capitis, the intertransversarii of the neck and thorax, and the muscles of the urogenital region (superficial and deep transverse perineal, bulbospongiosus, ischiocavernosus, sphincter urethrae). **Left out by choice:** the internal anal sphincter and corrugator cutis ani, which are smooth muscle. Psoas major, piriformis and obturator internus appear twice in the PowerPoint (trunk and lower limb) and are included once.

How the muscles are made and shown:

- **One surface.** A muscle made of several Z-Anatomy objects (the three heads of the triceps, the four heads of the quadriceps, the nine parts of the erector spinae) is voxel remeshed as one union, so the parts fuse with no seam. Parts that are separate in the body stay separate pieces of the same muscle (the slips of the intercostals, the little interspinales).
- **Tendons where Z-Anatomy puts them.** Z-Anatomy marks each face of a muscle as muscle or tendon. That becomes a tendon weight per vertex, coloured cream and fading into the red belly over a millimetre or two. A few objects are tendon throughout (the iliotibial tract, the calcaneal tendon, the digastric's intermediate tendon). The abdominal aponeuroses aren't marked in the source, so they are marked medial to the edge of the rectus abdominis.
- **As few points as accuracy allows.** Each surface is simplified by edge collapse to the lowest point count whose surface stays within 0.6 mm of the full surface (99.9 % of points, checked both ways; tighter for muscles under 7.5 cm, down to 0.45 mm) and 0.12 mm on average. The counts and gaps are stored with each muscle (`stats` in the region's JSON).
- **Right side only in the data.** The viewer mirrors it for the left, as the source meshes are mirror images. The diaphragm is stored whole.
- **Each rides on one bone,** so it will move with that bone once joints move.
- **Loaded in the background,** one region file after another once the skeleton is up, so the page is usable straight away.
- **The Muscles panel** lists muscles by region, and within a region under the joint or joints they cross (*Shoulder*, *Hip and knee*, *Vertebral column and ribs*, and so on; muscles that cross no joint, like the infrahyoids and the pelvic floor, are listed as such). Each muscle has its own checkbox and a *shape* tag while it has no actions, and every region heading and every joint heading within it has a checkbox that shows or hides all of its muscles (it shows a dash when only some of them are shown). Click a name, or click the muscle in the 3D view, to choose it.
- **The controls below the list** (Fire, Action, Activate, Focus, Reset pose, Motion, Speed) are all on show. Until muscles have actions, only Focus works, which flies the camera to the chosen muscle; the rest are greyed out.

### The standard every muscle meets

1. **One muscle, not pieces.** Its heads or parts are merged into one seamless surface at build time (the voxel remesh in `tools/build_static_muscles.py`). Heads that are separate in the body, like the biceps' two tendons of origin, stay apart, and where they meet they blend with no seam.
2. **Tendons and aponeuroses where the anatomy puts them,** continuous where they are continuous in the body, like the trapezius' tendinous strip along the spine of the scapula. They keep their length, and the fleshy part takes the change.
3. **Only working fibres shorten, thicken and light up.** Each action says how hard each head or fibre group works. The highlight fades smoothly from working to resting fibres.
4. **Resting fibres are carried along passively.** They stretch or go slack evenly along their length. A slack resting fibre keeps its thickness and a stretched one thins a little. Neither bunches, kinks or tears.
5. **Never through bone,** and never a shape a real muscle couldn't take. The rest pose reproduces the source mesh exactly.
6. **Every action is checked on both sides** at its start and its end, close up, for seams, kinks, folds and bone showing through.
7. **As few points as accuracy allows.** Each muscle's surface is simplified at build time to the lowest point count at which it still looks and moves like the full mesh: tendons, surface relief and fibre striations kept, no kinks or facets. Its fields (head weights, fibre coordinates, tendon colouring) are worked out on, or are robust to, the fine surface, so simplifying doesn't change how it moves. Each new muscle is simplified the same way, and its count is checked against before/after screenshots of every action.

## Running locally

Any static file server works. Opening `index.html` straight from disk doesn't, because ES modules need HTTP.

```sh
python3 -m http.server 8000
# then open http://localhost:8000/
```

## Model conventions

| | |
|---|---|
| Units | metres (the skeleton is about 1.70 m tall) |
| Axes | +Y is up. The body faces +Z. The person's **left is +X** and their right is −X. |
| Origin | On the floor below the body's midline. The feet stand on Y = 0. |
| Pose | Anatomical position, as Z-Anatomy and BodyParts3D supply it |

The **Left** and **Right** buttons show the person's own left and right sides.

## Bone hierarchy and pivots

Each bone node sits at its joint pivot. Its local transform is only a translation relative to its parent's pivot, with no rotation and a scale of 1. That means setting `rotation` on any bone turns it about its joint, and everything further down the chain follows.

```
Skeleton
└─ Sacrum (root, pivot at the L5/S1 disc)
   ├─ Coccyx
   ├─ Hip bone (L/R) ─ Femur ─ Tibia ─ Talus ─ … foot
   │                        └─ Patella        └─ Fibula
   └─ L5 ─ L4 … T12 … T1 ─ C7 … C3 ─ Axis (C2) ─ Atlas (C1) ─ Cranium (group)
                     │                                          ├─ cranial bones, Mandible, Hyoid
                     ├─ Ribs 1–12 (L/R) on their own vertebra ─ Costal cartilage
                     └─ (T2) Manubrium ─ Body of sternum ─ Xiphoid
                                  └─ Clavicle (L/R) ─ Scapula ─ Humerus ─ Ulna
                                                                       └─ Radius ─ carpals ─ metacarpals ─ phalanges
```

How the pivots were placed. The full list is in `models/joint_pivots.json`, and each bone also carries it in its glTF `extras`:

- **Vertebrae:** the centre of the intervertebral disc below the bone, using Z-Anatomy's disc meshes.
- **Atlas and cranium:** the contact surfaces of the atlanto-axial and atlanto-occipital joints.
- **Clavicle:** the centre of the sternoclavicular joint disc.
- **Scapula:** the centre of the acromioclavicular joint capsule.
- **Humerus and femur:** a least-squares sphere fit to the humeral or femoral head.
- **Mandible:** the midpoint of the two temporomandibular joint discs.
- **Everything else:** the centre of the closest-facing surfaces between the bone and its parent.

To animate from the browser console or your own script:

```js
const humerus = skeleton.bones.get('Humerus.r');   // ids are the Z-Anatomy object names
humerus.rotation.z = -0.6;                         // abducts the right arm about the glenohumeral joint
```

## Known limitations

Muscles:

- **No muscle moves yet.** Actions are added one muscle at a time.
- **Muscles don't touch one another or the bones;** each is its rest-pose shape from the source.
- **A few source-mesh quirks remain:** the erector spinae and the rotatores have almost no tendon marked in Z-Anatomy, so they show as all belly; the external anal sphincter is two mirrored halves; the platysma's lower edge and the pectoralis minor's slips look slightly ragged.
- **The Origin and Insertion legend in the panel has no markers to point to yet;** the attachment markers were removed and are to be added for every muscle later.
- **Tested in headless Chrome only.**

Skeleton:

- **Pivots are geometric estimates.** They aren't measured joint centres or rotation axes. Simple hinge joints like the elbow and the fingers use the centre of the contact surface, not a fitted axis.
- **Ribs hang only from the vertebra with the same number.** In reality, the heads of ribs 2 to 9 also touch the vertebra above.
- **The manubrium is parented to T2 at its own centre.** The sternum has no joint with the spine, because it is held by the costal cartilages.
- **Fused bones are simplified.** The cranial bones are grouped under a `Cranium` node, each pivoting at its own centre. The ossicles are children of the temporal bones.
- **Some source-mesh artefacts remain,** such as small cracks along a few skull sutures and the humeral head.
- **Left and right bones are mirror images,** as they are in the source data.
- **Bones were simplified from about 678,000 to 391,000 triangles,** and fine surface detail on the small bones is reduced.
- **Only tested in Chrome.** I tested the app headlessly in Chrome and didn't check Firefox or Safari by hand.

## Data source and credit

The bone and muscle meshes in `models/` are adapted from:

- **[Z-Anatomy](https://github.com/Z-Anatomy/Models-of-human-anatomy)**, the libre 3D atlas of anatomy, by Gauthier Kervyn, Marcin Zielinski and others. Licensed **CC BY-SA 4.0**.
- **[BodyParts3D](https://dbarchive.biosciencedbc.jp/en/bodyparts3d/download.html)**, © The Database Center for Life Science, originally by Kousaku Okubo. Licensed **CC BY-SA 2.1 Japan**.

The licence was checked against the `License.txt` file in Z-Anatomy's *Models-of-human-anatomy* repository on 11 December 2026. That file says that "all the code and content shared by Z-Anatomy" is under CC BY-SA 4.0, and that derived work must name both of the sources above.

## Licences

| Path | Licence |
|---|---|
| `models/` (bone and muscle meshes, pivot data) | **CC BY-SA 4.0**, share-alike. See [`models/LICENSE.md`](models/LICENSE.md) for attribution and the list of changes. |
| `vendor/three/` | Three.js r187, MIT, © three.js authors |
| everything else (app code, build script) | MIT. See [`LICENSE`](LICENSE). |

Share-alike applies to the meshes. Anyone who redistributes them, or a modified version of them, must keep them under CC BY-SA. The MIT-licensed code that displays them isn't affected.

## Rebuilding the model

### Static muscles

```sh
pip install bpy==5.3.1 scipy
python tools/build_static_muscles.py -- Z-Anatomy/Startup.blend models/static all          # or e.g. hip,knee
```

The muscles of each region, the Z-Anatomy objects they are made from and the bone each rides on are listed in `tools/static_muscle_specs.py`. Each region writes `models/static/<region>.json` and `.bin`; `models/static/regions.json` lists the regions the viewer loads, in order. A region takes a few minutes; separate regions can be built in parallel.

### Muscle actions

```sh
python tools/build_muscle_actions.py
```

Checks the action table in `tools/muscle_action_specs.py` against the viewer's muscles (every muscle listed once, every movement naming real muscles and parts, every joint-moving muscle used by a movement) and writes `models/muscle_actions.json`. Ranges are the AAOS values where one exists; others are marked `approx`.

### Skeleton

`tools/build_skeleton.py` turns the Z-Anatomy Blender file into `models/skeleton.glb`. It selects the bones, merges the teeth into the jaws, computes the pivots, builds the hierarchy, simplifies the meshes and exports a glTF file. Draco compression is a separate step.

```sh
pip install bpy==5.3.1                      # Blender as a Python module (Python 3.13)
# download Z-Anatomy.zip from github.com/Z-Anatomy/Models-of-human-anatomy and unzip it
python tools/build_skeleton.py -- Z-Anatomy/Startup.blend skeleton_raw.glb report.json
npx @gltf-transform/cli draco skeleton_raw.glb models/skeleton.glb --quantize-position 14 --quantize-normal 10
```

Use Draco rather than `gltf-transform meshopt` or `optimize`. Their quantisation step adds scale and offset to the nodes, which moves the joint pivots.
