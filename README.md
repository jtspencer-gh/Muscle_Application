# 3D Human Skeleton Viewer

A desktop web app for viewing an anatomically accurate 3D human skeleton in the browser.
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

- **Pivots are geometric estimates.** They aren't measured joint centres or rotation axes. Simple hinge joints like the elbow and the fingers use the centre of the contact surface, not a fitted axis.
- **Ribs hang only from the vertebra with the same number.** In reality, the heads of ribs 2 to 9 also touch the vertebra above.
- **The manubrium is parented to T2 at its own centre.** The sternum has no joint with the spine, because it is held by the costal cartilages.
- **Fused bones are simplified.** The cranial bones are grouped under a `Cranium` node, each pivoting at its own centre. The ossicles are children of the temporal bones.
- **Some source-mesh artefacts remain,** such as small cracks along a few skull sutures and the humeral head.
- **Left and right bones are mirror images,** as they are in the source data.
- **Bones were simplified from about 678,000 to 391,000 triangles,** and fine surface detail on the small bones is reduced.
- **Only tested in Chrome.** I tested the app headlessly in Chrome and didn't check Firefox or Safari by hand.

## Data source and credit

The bone meshes in `models/` are adapted from:

- **[Z-Anatomy](https://github.com/Z-Anatomy/Models-of-human-anatomy)**, the libre 3D atlas of anatomy, by Gauthier Kervyn, Marcin Zielinski and others. Licensed **CC BY-SA 4.0**.
- **[BodyParts3D](https://dbarchive.biosciencedbc.jp/en/bodyparts3d/download.html)**, © The Database Center for Life Science, originally by Kousaku Okubo. Licensed **CC BY-SA 2.1 Japan**.

The licence was checked against the `License.txt` file in Z-Anatomy's *Models-of-human-anatomy* repository on 11 December 2026. That file says that "all the code and content shared by Z-Anatomy" is under CC BY-SA 4.0, and that derived work must name both of the sources above.

## Licences

| Path | Licence |
|---|---|
| `models/` (bone meshes, pivot data) | **CC BY-SA 4.0**, share-alike. See [`models/LICENSE.md`](models/LICENSE.md) for attribution and the list of changes. |
| `vendor/three/` | Three.js r187, MIT, © three.js authors |
| everything else (app code, build script) | MIT. See [`LICENSE`](LICENSE). |

Share-alike applies to the meshes. Anyone who redistributes them, or a modified version of them, must keep them under CC BY-SA. The MIT-licensed code that displays them isn't affected.

## Rebuilding the model

`tools/build_skeleton.py` turns the Z-Anatomy Blender file into `models/skeleton.glb`. It selects the bones, merges the teeth into the jaws, computes the pivots, builds the hierarchy, simplifies the meshes and exports a glTF file. Draco compression is a separate step.

```sh
pip install bpy==5.3.1                      # Blender as a Python module (Python 3.13)
# download Z-Anatomy.zip from github.com/Z-Anatomy/Models-of-human-anatomy and unzip it
python tools/build_skeleton.py -- Z-Anatomy/Startup.blend skeleton_raw.glb report.json
npx @gltf-transform/cli draco skeleton_raw.glb models/skeleton.glb --quantize-position 14 --quantize-normal 10
```

Use Draco rather than `gltf-transform meshopt` or `optimize`. Their quantisation step adds scale and offset to the nodes, which moves the joint pivots.
