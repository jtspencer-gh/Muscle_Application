# 3D Human Muscle Viewer

A desktop web app for viewing an anatomically accurate 3D human skeleton and its muscles in the browser, and for playing each muscle's concentric action.
It is plain HTML and JavaScript built on [Three.js](https://threejs.org/), with no build step.

**Live app:** https://jtspencer-gh.github.io/Muscle_Application/

## Features

- The full skeleton, made from 230 real bone and cartilage meshes from the Z-Anatomy atlas, which is built on BodyParts3D.
- The shoulder girdle, spine, ribcage and upper limbs keep the most detail (up to 5,000 triangles per bone). The other bones are simplified more (up to 1,500 triangles).
- Each bone is its own named object with an English label, positioned in anatomical position.
- Each bone's origin is a joint pivot, and the bones form a parent and child hierarchy, so they can be animated later. Joints don't move yet.
- Controls:
  - Drag with the left mouse button to rotate.
  - Use the mouse wheel to zoom.
  - Drag with the right mouse button to pan.
  - Buttons give Front, Back, Left, Right and Top views, and Reset view returns to the start.
  - Click a bone to show its name, region, parent bone and how its pivot was placed.
  - Hover over a bone to see a quick label.
- **Show joint pivots** puts a small marker at every pivot.

## Muscles

Two muscles so far, both on both arms:

- **Biceps brachii**, with its long and short heads.
- **Triceps brachii**, with its long, lateral and medial heads.

A new muscle is mostly data: an entry in `tools/build_muscles.py` and its actions in `js/muscles.js`.

- The **Muscles** panel lists muscles by region. Each has a checkbox to show or hide it. Click a name, or click the muscle in the 3D view, to choose it.
- **Fire** picks the side: Both, Left or Right.
- **Action** picks one of the muscle's concentric actions. For the biceps:
  - *Elbow flexion*: 0° to 130°, forearm supinated.
  - *Forearm supination*: from 130° of pronation back to full supination, with the elbow held at 90°.
  - *Shoulder flexion*: 0° to 60° at the glenohumeral joint, elbow straight.

  For the triceps:
  - *Elbow extension*: from 130° of flexion to straight. All three heads act.
  - *Shoulder extension*: from 60° of flexion to 40° of extension. Only the long head crosses the shoulder.
  - *Shoulder adduction*: from 60° of abduction back to the side. This is the long head again.
- **Activate** plays the action: the muscle shortens and brightens, holds, then relaxes back. **Motion** scrubs through it by hand, and **Speed** slows it down or speeds it up.
- **Focus** moves the camera to the arm that's firing. **Reset pose** returns both arms to anatomical position.
- Origins are marked in red and insertions in blue (Z-Anatomy's attachment footprints). The readout shows the joint angles and the belly's length as a percentage of its rest length.
- Muscles that aren't firing still respond to the joints. When the biceps flexes the elbow, the triceps lengthens, as an antagonist does.

### How the muscle deforms

The bar was that the muscle should never take a shape a real one couldn't. So the mesh isn't skinned to the bones like a sleeve. Instead it's driven by its line of action:

1. Each head has a centreline, computed from the mesh at build time and smoothed. Every vertex is stored as a position along that line plus an offset in the line's local frame.
2. When the joints move, the line becomes a **path**, and the muscle's material slides along it:
   - The upper part of the path stays on the bones. A tendon from the scapula turns about the shoulder centre, while a head that arises from the humerus moves wholly with it.
   - The lower part is a smooth curve to the insertion. Its rest bowing is stored and put back, so at rest the shape is exactly the source mesh.
   - The biceps leaves the bone at the start of its belly and bowstrings in front of the elbow.
   - The triceps stays on the humerus until about 13 cm above the elbow. When the elbow bends, its path wraps over the end of the humerus and the olecranon, along the taut route round a cylinder on the elbow axis.
3. **Tendons keep their length.** The belly takes the shortening. A little of it is taken up as the belly slides along its distal aponeurosis, so less of the distal tendon shows.
4. **The belly keeps its volume.** Each cross-section's area grows as its length shrinks. The extra width goes mostly outward, away from the bone: forward for the biceps, which lies on brachialis, and backward for the triceps, which lies on the humerus. This gives a peaked contraction rather than a balloon. A stretched belly thins in depth only, so its edges stay on the bone they arise from.
5. All heads share one deformation over the belly, so they swell together and never cut into each other. The deep surface they rest on stays put.
6. The muscle never passes through bone. The biceps flattens softly against the forearm bones at deep flexion, and the triceps' deep fibres rest on the end of the humerus as they wrap it.
7. In pronation the distal tendon winds around the radius, and it unwinds as the forearm supinates.
8. Timing eases in and out. The contraction takes 1.5 s, the hold 0.6 s and the relaxation 1.3 s at normal speed.

### Joint axes

The biceps needs real hinge axes rather than contact-point pivots, so `tools/build_muscles.py` fits them to the bone surfaces:

- **Elbow flexion axis:** the line that makes the humeral trochlea and capitulum closest to a surface of revolution. The fit error is 0.7 mm RMS. The ulna and radius turn about it together.
- **Forearm rotation axis:** from the centre of the radial head to the centre of the ulnar head. The radius and the hand turn about it, and the ulna stays put.
- **Shoulder:** the glenohumeral centre, which is the humerus pivot already in the skeleton.

At runtime the viewer inserts two nodes on these axes, `Elbow hinge.r/l` and `Forearm rotation.r/l`, and reparents the ulna and radius under them without moving anything. From the console:

```js
skeleton.muscles.rigs.right.apply({ shoulder: 0, elbow: 90, pron: 45 });  // degrees
```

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

- **Shoulder movements use only the glenohumeral joint.** The scapula and clavicle don't rotate yet, so there's no scapulohumeral rhythm. That's why flexion and abduction stop at 60°.
- **Only bones are present for contact.** Without brachialis or the forearm muscles, the biceps flattens against the forearm bones, not against soft tissue. Elbow flexion stops at 130°, because beyond that a real arm is limited by soft tissue that isn't modelled. Different muscles don't collide with each other yet.
- **The triceps' tendon lengths are set by hand.** The triceps is flat, so its tendons can't be found from the cross-section radius the way the biceps' are. Its tendon lengths in `tools/build_muscles.py` come from anatomy, not from the mesh. The broad aponeurosis on the back of the triceps is coloured as muscle, apart from its last few centimetres.
- **The triceps wrap cylinder (2 cm) is an estimate.** It is sized to the olecranon, not fitted to the bone.
- **The aponeurosis share is a visual setting.** The 28 % of shortening taken up along the distal aponeurosis (`APONEUROSIS_SHARE` in `js/muscles.js`) was tuned by eye, not measured.
- **Fitted axes are geometric.** They come from this mesh's articular surfaces, not from motion-capture data. The right side is fitted and mirrored to the left.
- **Tested in headless Chrome only,** from screenshots of each action at several points in the motion.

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
| `models/` (bone and muscle meshes, pivot and axis data) | **CC BY-SA 4.0**, share-alike. See [`models/LICENSE.md`](models/LICENSE.md) for attribution and the list of changes. |
| `vendor/three/` | Three.js r187, MIT, © three.js authors |
| everything else (app code, build script) | MIT. See [`LICENSE`](LICENSE). |

Share-alike applies to the meshes. Anyone who redistributes them, or a modified version of them, must keep them under CC BY-SA. The MIT-licensed code that displays them isn't affected.

## Rebuilding the model

### Muscles

```sh
pip install bpy==5.3.1 scipy
python tools/build_muscles.py -- Z-Anatomy/Startup.blend models/muscles
```

This writes `models/muscles.json` (centrelines, tendon and belly zones, fitted joint axes, attachment footprints) and `models/muscles.bin` (vertex positions and triangles, about 2.5 MB). Muscles are listed in `MUSCLES` at the top of the muscle section of the script. It reads `models/joint_pivots.json` for the shoulder centre.

### Skeleton

`tools/build_skeleton.py` turns the Z-Anatomy Blender file into `models/skeleton.glb`. It selects the bones, merges the teeth into the jaws, computes the pivots, builds the hierarchy, simplifies the meshes and exports a glTF file. Draco compression is a separate step.

```sh
pip install bpy==5.3.1                      # Blender as a Python module (Python 3.13)
# download Z-Anatomy.zip from github.com/Z-Anatomy/Models-of-human-anatomy and unzip it
python tools/build_skeleton.py -- Z-Anatomy/Startup.blend skeleton_raw.glb report.json
npx @gltf-transform/cli draco skeleton_raw.glb models/skeleton.glb --quantize-position 14 --quantize-normal 10
```

Use Draco rather than `gltf-transform meshopt` or `optimize`. Their quantisation step adds scale and offset to the nodes, which moves the joint pivots.
