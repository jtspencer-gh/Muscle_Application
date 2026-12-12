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
- **Show fibre guides** draws the lines that steer each muscle's deformation, in yellow and on top of everything so they show through the muscle: one line of action per head for the biceps and triceps, and every fibre strand of the latissimus dorsi, trapezius, levator scapulae, rhomboids, deltoid, rotator cuff, teres major and the chest muscles. They move with the muscle. Hide a muscle to hide its guides.
- **Show FPS** shows the frame rate in the bottom-right corner.

## Muscles

Seventeen muscles so far, each on both sides:

- **Biceps brachii**, one muscle with its long and short heads.
- **Triceps brachii**, one muscle with its long, lateral and medial heads.
- **Latissimus dorsi**.
- **Trapezius**, with its upper, middle and lower fibres.
- **Levator scapulae**, **rhomboid minor** and **rhomboid major**, the deep muscles that hang the scapula from the spine.
- **Deltoid**, one muscle with its front (clavicular), middle (acromial) and back (spinal) fibres.
- The rotator cuff: **supraspinatus**, **infraspinatus**, **teres minor** and **subscapularis**.
- **Teres major**.
- **Pectoralis major**, one muscle with its clavicular, sternocostal and abdominal parts.
- **Pectoralis minor**, **subclavius** and **serratus anterior**.

Each is drawn as one seamless muscle, and the parts that do an action light up separately (see the standard below).

### Static muscles (shape only)

Every other skeletal muscle of the neck, trunk and limbs is in as a **static shape**: its real form, tendons and position, with no actions yet. Actions are added one muscle at a time, after the project owner confirms each muscle's primary actions. The muscles of the head, the hand and fingers, and the foot and toes are left out, as are muscles that males and females don't share. Muscles are named in modern English; hover over a name in the panel for the name the project's PowerPoint uses (from Gray's Anatomy, 1918) when it differs.

| Region (data file) | Muscles |
|---|---|
| Spine and neck, deep (`spine_neck`) | Splenius capitis, splenius cervicis, erector spinae (sacrospinalis), semispinalis, multifidus, rotatores, interspinales, intertransversarii; the four suboccipital muscles; longus colli, longus capitis, rectus capitis anterior and lateralis; scalenus anterior, medius and posterior |
| Ribcage and abdomen (`ribcage_abdomen`) | External and internal intercostals, transversus thoracis, levatores costarum, serratus posterior superior and inferior, diaphragm; external and internal oblique, transversus abdominis, rectus abdominis, pyramidalis; quadratus lumborum; levator ani, coccygeus, external anal sphincter |
| Sternocleidomastoid and the front of the neck (`neck_front`) | Platysma, sternocleidomastoid, digastric, stylohyoid, mylohyoid, geniohyoid, sternohyoid, sternothyroid, thyrohyoid, omohyoid |
| Hip (`hip`) | Psoas major, iliacus; gluteus maximus, medius and minimus, tensor fasciae latae (with the iliotibial tract); piriformis, obturator internus, gemellus superior and inferior, quadratus femoris, obturator externus; pectineus, adductor longus, brevis and magnus, gracilis |
| Knee (`knee`) | Sartorius, quadriceps femoris (rectus femoris and the three vasti as one muscle), biceps femoris, semitendinosus, semimembranosus, popliteus |
| Ankle (`ankle`) | Tibialis anterior, extensor hallucis longus, extensor digitorum longus, fibularis tertius; fibularis longus and brevis; gastrocnemius (with the calcaneal tendon), soleus, plantaris; flexor hallucis longus, flexor digitorum longus, tibialis posterior |
| Shoulder and arm (`arm`) | Coracobrachialis, brachialis |
| Forearm (`forearm`) | Pronator teres, flexor carpi radialis, palmaris longus, flexor digitorum superficialis, flexor carpi ulnaris; flexor digitorum profundus, flexor pollicis longus, pronator quadratus; brachioradialis, extensor carpi radialis longus and brevis, anconeus, extensor digitorum, extensor digiti minimi, extensor carpi ulnaris; supinator, abductor pollicis longus, extensor pollicis brevis and longus, extensor indicis |

**Not included, because Z-Anatomy has no mesh for them:** psoas minor, articularis genu (only its attachment), semispinalis capitis, the intertransversarii of the neck and thorax, and the muscles of the urogenital region (superficial and deep transverse perineal, bulbospongiosus, ischiocavernosus, sphincter urethrae). **Left out by choice:** the internal anal sphincter and corrugator cutis ani, which are smooth muscle. Psoas major, piriformis and obturator internus appear twice in the PowerPoint (trunk and lower limb) and are included once.

How the static muscles are made and shown:

- **One surface.** A muscle made of several Z-Anatomy objects (the four heads of the quadriceps, the nine parts of the erector spinae) is voxel remeshed as one union, so the parts fuse with no seam. Parts that are separate in the body stay separate pieces of the same muscle (the slips of the intercostals, the little interspinales).
- **Tendons where Z-Anatomy puts them.** Z-Anatomy marks each face of a muscle as muscle or tendon. That becomes a tendon weight per vertex, coloured cream and fading into the red belly over a millimetre or two. A few objects are tendon throughout (the iliotibial tract, the calcaneal tendon, the digastric's intermediate tendon).
- **As few points as accuracy allows.** Each surface is simplified by edge collapse to the lowest point count whose surface stays within 0.6 mm of the full surface (99.9 % of points, checked both ways; tighter for muscles under 7.5 cm, down to 0.45 mm) and 0.12 mm on average. The counts and gaps are stored with each muscle (`stats` in the region's JSON).
- **Right side only in the data.** The viewer mirrors it for the left, as the source meshes are mirror images. The diaphragm is stored whole.
- **Each rides on one bone,** so it moves with that bone when the animated muscles move the skeleton (the brachialis and the forearm muscles follow the arm during a biceps action). Where a muscle crosses a moving joint it looks stiff until it has its own animation.
- **Loaded in the background,** one region file after another once the animated muscles are up, so the page is usable straight away. The eight region files add about 2 MB in all (151,000 points for both sides of all 102 muscles).
- In the **Muscles** panel each static muscle has its own checkbox and a *shape* tag, and every region heading has a checkbox that shows or hides the whole region (it shows a dash when only some of its muscles are shown). Choosing a static muscle shows its name and the Focus button.

Each muscle has only its primary actions, and **the primary actions of each new muscle are confirmed with the project owner before work on it begins.** A new muscle is mostly data: an entry in `tools/build_muscles.py` and its actions in `js/muscles.js`. Every muscle, including any added later, must meet the standard below.

### The standard every muscle meets

1. **One muscle, not pieces.** Its heads or parts are merged into one seamless surface at build time (`merged_mesh` in `tools/build_muscles.py`). Heads that are separate in the body, like the biceps' two tendons of origin, stay apart, and where they meet they blend with no seam.
2. **Tendons and aponeuroses where the anatomy puts them,** continuous where they are continuous in the body, like the trapezius' tendinous strip along the spine of the scapula. They keep their length, and the fleshy part takes the change.
3. **Only working fibres shorten, thicken and light up.** Each action says how hard each head or fibre group works (`work` in `MUSCLE_ACTIONS`). The highlight fades smoothly from working to resting fibres.
4. **Resting fibres are carried along passively.** They stretch or go slack evenly along their length. A slack resting fibre keeps its thickness and a stretched one thins a little. Neither bunches, kinks or tears.
5. **Never through bone,** and never a shape a real muscle couldn't take. The rest pose reproduces the source mesh exactly.
6. **Every action is checked on both sides** at its start and its end, close up, for seams, kinks, folds and bone showing through.
7. **As few points as accuracy allows.** Each muscle's surface is simplified at build time to the lowest point count at which it still looks and moves like the full mesh: tendons, surface relief and fibre striations kept, no kinks or facets. Its fields (head weights, fibre coordinates, tendon colouring) are worked out on, or are robust to, the fine surface, so simplifying doesn't change how it moves. Each new muscle is simplified the same way, and its count is checked against before/after screenshots of every action.

- The **Muscles** panel lists muscles by region. Each has a checkbox to show or hide it. Click a name, or click the muscle in the 3D view, to choose it.
- **Fire** picks the side: Both, Left or Right.
- **Action** picks one of the muscle's concentric actions. For the biceps:
  - *Elbow flexion*: 0° to 130°, forearm supinated. Both heads.
  - *Forearm supination*: from 130° of pronation back to full supination, with the elbow held at 90°. Both heads.
  - *Shoulder flexion*: 0° to 60° at the glenohumeral joint, elbow straight. Mainly the long head.

  For the triceps:
  - *Elbow extension*: from 130° of flexion to straight. All three heads act.
  - *Shoulder extension*: from 60° of flexion to 40° of extension. Only the long head crosses the shoulder, so only it lights up and thickens; the lateral and medial heads are carried along.
  - *Shoulder adduction*: from 60° of abduction back to the side. This is the long head again.

  For the latissimus dorsi:
  - *Shoulder extension*: from 100° of flexion down to the side. The scapula turns back down with the arm.
  - *Shoulder adduction*: from 90° of abduction down to the side, again with the scapula.
  - *Shoulder internal rotation*: from 40° of external rotation to 60° of internal rotation, elbow at 90°.
  - *Shoulder girdle depression*: from 14° of elevation to 6° of depression.

  For the trapezius (the fibres that do each action brighten and thicken as they shorten, and the highlight fades smoothly into the fibres that don't; those are carried along passively, slackening or stretching without thickening):
  - *Elevation (shrug)*: 22° of elevation at the sternoclavicular joint. Upper fibres.
  - *Retraction*: from 12° of protraction to 12° of retraction. Mainly the middle fibres, helped by the upper and lower.
  - *Depression*: from 14° of elevation to 6° of depression. Lower fibres.
  - *Upward rotation*: 32° of upward rotation of the scapula, with the arm held at 60° of abduction. Upper and lower fibres, a little of the middle.

  For the levator scapulae:
  - *Scapular elevation*: 22° of elevation at the sternoclavicular joint.

  For the rhomboid minor and the rhomboid major:
  - *Scapular retraction*: from 12° of protraction to 12° of retraction.

  For the deltoid (the fibres that do each action brighten and thicken; the rest are carried along passively):
  - *Shoulder flexion*: 0° to 90°, the scapula turning 15° upward. Front fibres.
  - *Shoulder abduction*: 0° to 90°, the scapula turning 25° upward and rising 6°. Middle fibres.
  - *Shoulder extension*: from 60° of flexion to 40° of extension. Back fibres.
  - *Shoulder horizontal abduction*: with the arm at 90° of abduction, from 30° of horizontal adduction (forward) to 30° of horizontal abduction (back). Back fibres.

  For the rotator cuff:
  - Supraspinatus, *Shoulder abduction*: 0° to 90°, like the deltoid's. Its main role is starting abduction; the whole range is shown.
  - Infraspinatus and teres minor, *Shoulder external rotation*: from 60° of internal rotation to 45° of external rotation, elbow at 90°.
  - Subscapularis, *Shoulder internal rotation*: from 45° of external rotation to 60° of internal rotation, elbow at 90°.

  For the teres major:
  - *Shoulder internal rotation*: from 45° of external rotation to 60° of internal rotation, elbow at 90°.
  - *Shoulder extension*: from 100° of flexion (scapula turned 22° upward) down to the side.
  - *Shoulder adduction*: from 90° of abduction (scapula turned 25° upward) down to the side.

  For the pectoralis major (the fibres that do each action brighten and thicken; the rest are carried along passively):
  - *Shoulder flexion*: 0° to 90°, the scapula turning 15° upward. Clavicular fibres.
  - *Shoulder extension*: from 100° of flexion (scapula turned 22° upward, girdle raised 6°) down to the side. Sternocostal and abdominal fibres.
  - *Shoulder horizontal adduction*: with the arm at 90° of abduction, from 20° of horizontal abduction (back) to 40° of horizontal adduction (forward). The whole muscle.
  - *Shoulder internal rotation*: from 45° of external rotation to 60° of internal rotation, elbow at 90°. The whole muscle.
  - *Shoulder adduction*: from 90° of abduction (scapula turned 25° upward) down to the side. The whole muscle.

  For the pectoralis minor:
  - *Scapular protraction*: from 12° of retraction to 12° of protraction.
  - *Scapular depression*: from 14° of elevation to 6° of depression.

  For the subclavius:
  - *Clavicle depression*: from 14° of elevation to 6° of depression at the sternoclavicular joint.

  For the serratus anterior:
  - *Scapular protraction*: from 12° of retraction to 12° of protraction.
  - *Upward rotation*: 32° of upward rotation of the scapula (girdle raised 8°), with the arm held at 60° of abduction.
- **Activate** plays the action: the muscle shortens and brightens, holds, then relaxes back. **Motion** scrubs through it by hand, and **Speed** slows it down or speeds it up.
- **Focus** moves the camera to the arm that's firing, or to the back for a trunk muscle. **Reset pose** returns both arms and shoulder girdles to anatomical position.
- Origins are marked in red and insertions in blue (Z-Anatomy's attachment footprints) on the arm muscles. The readout shows the joint angles and the belly's length (for a flat muscle, its fleshy fibres' length) as a percentage of rest.
- Muscles that aren't firing still respond to the joints. When the biceps flexes the elbow, the triceps lengthens, as an antagonist does.

### How the muscle deforms

The bar was that the muscle should never take a shape a real one couldn't. So the mesh isn't skinned to the bones like a sleeve. Instead it's driven by its line of action:

1. Each head has a centreline, computed from the mesh at build time and smoothed. The heads' meshes are merged into one surface for the whole muscle and simplified to the points the viewer moves (biceps 7,141 per side, triceps 9,958). Every vertex of it is stored as a position along the centreline of each head it lies on, plus an offset in that line's local frame, with a weight for how close it is to that head. Where heads meet, the weights blend, so the muscle has no seam.
2. When the joints move, the line becomes a **path**, and the muscle's material slides along it:
   - The upper part of the path stays on the bones. A tendon from the scapula turns about the shoulder centre, while a head that arises from the humerus moves wholly with it.
   - The lower part is a smooth curve to the insertion. Its rest bowing is stored and put back, so at rest the shape is exactly the source mesh.
   - The biceps leaves the bone at the start of its belly and bowstrings in front of the elbow.
   - The triceps stays on the humerus until about 13 cm above the elbow. When the elbow bends, its path wraps over the end of the humerus and the olecranon, along the taut route round a cylinder on the elbow axis.
3. **Tendons keep their length.** The belly takes the shortening. A little of it is taken up as the belly slides along its distal aponeurosis, so less of the distal tendon shows.
4. **The belly keeps its volume.** Each cross-section's area grows as its length shrinks. The extra width goes mostly outward, away from the bone: forward for the biceps, which lies on brachialis, and backward for the triceps, which lies on the humerus. This gives a peaked contraction rather than a balloon. A stretched belly thins in depth only, so its edges stay on the bone they arise from.
5. All heads share one deformation over the belly, so they swell together and never cut into each other. The deep surface they rest on stays put. Only the heads that work in an action thicken as they shorten; a resting head that goes slack keeps its thickness.
6. The muscle never passes through bone. The biceps flattens softly against the forearm bones at deep flexion, and the triceps' deep fibres rest on the end of the humerus as they wrap it.
7. In pronation the distal tendon winds around the radius, and it unwinds as the forearm supinates.
8. Timing eases in and out. The contraction takes 1.5 s, the hold 0.6 s and the relaxation 1.3 s at normal speed.

### How the flat muscles deform

The latissimus dorsi and the trapezius are broad sheets whose fibres fan out from a long origin on the trunk to a short insertion on a bone that moves. One centreline can't describe them, so they're driven by many fibre lines instead. The levator scapulae and the rhomboids, which run from the spine to the medial border of the scapula, and the pectoralis minor, subclavius and serratus anterior, which run from the ribs to the scapula or clavicle, are driven the same way, and like the trapezius they move only with the shoulder girdle (the subclavius' fibres follow the clavicle). The serratus anterior lies under the scapula near its medial border, so it is also kept on its own side of the scapula, the way the shoulder muscles are (below). Points per side: pectoralis minor 1,031, subclavius 198, serratus anterior 3,784:

1. At build time, each sheet gets a fibre map. Each is one seamless surface: Z-Anatomy's three latissimus pieces and three trapezius parts are merged. The map is worked out on a fine version of the surface, which is then simplified to the points the viewer moves (latissimus 5,239 per side, trapezius 14,929, levator scapulae 772, rhomboid minor 373, rhomboid major 1,202), each taking its fibre coordinates and tendon from where it lies on the fine surface. A harmonic field over the mesh gives every vertex its place from origin (0) to insertion (1). Then 6 to 24 **strands**, fibres evenly spaced along the origin and the insertion, are traced as shortest paths over the surface and moved to the sheet's mid-surface. Each vertex is stored between its two nearest strands, as an offset in their local frame.
2. When the bones move, each strand is rebuilt:
   - The latissimus stays on the chest wall until its last 13 cm, the posterior axillary fold. From there it runs as a smooth curve to the humerus, with its rest bowing put back. A strand pulled taut straightens.
   - The trapezius' insertions move a few centimetres with the girdle. Each strand takes a growing share of its insertion's displacement toward the end, so it stretches or slackens evenly and neighbouring fibres move together. Fibres on the clavicle follow the clavicle, those on the acromion and spine follow the scapula, and the ones between blend the two. The scapula slides under the lower fibres rather than dragging them. Each vertex keeps its rest offset from the fibre grid and follows the grid's displacement, which stays smooth where the lower fibres converge on the root of the spine.
3. **The sheet slides over bone, never through it.** Strands are kept outside the rib cage, which is a convex hull of the ribs and spine. The scapula glides under the latissimus: the back of the scapula is a height field over its own plane, draped smoothly past its edges, and the sheet keeps the clearance it had from it at rest. The lift is worked out on the fibre grid's deep surface and spread over the grid, so the whole thickness of the sheet lifts together. A strand pulled taut as the arm rises lifts off the chest wall further back toward its origin, so it doesn't bend sharply where it leaves the trunk.
   Where the nearest strands jump from one vertex to the next (where the sheet folds over its edge, or two parts of the fan lie close together), the fibre coordinates are filled in smoothly from the vertices around, so the sheet can't tear.
   **The latissimus' fibres stay smooth as the arm moves.** Its fibre coordinates are smoothed over the surface, so neighbouring points are held by neighbouring fibres and stretch together instead of splitting into shards along them (its tendon colouring is worked out before smoothing, so the aponeurosis keeps its shape). Each strand is built on its own, so their movement is evened out across and along the sheet, the sheet's facing direction is averaged over the nearby fibres, and the grid is laid back on a rounded rib cage: no fibre sinks into it, and the part that lay on the chest wall at rest stays on it. Over the scapula the whole thickness of the sheet lifts as one smooth swell.
4. **Tendons and aponeuroses keep their length,** and the fleshy fibres take the change. The trapezius is mostly fleshy. It has a thin tendinous edge along the occiput and the spinous processes that widens into the diamond-shaped aponeurosis around C7 to T3, an unbroken tendinous strip along the clavicle, acromion and spine of the scapula (measured over the muscle's surface from where it meets the bone), and a small triangular aponeurosis where the lower fibres converge on the root of the spine.
5. **The sheet keeps its volume.** Where the fibres shorten and crowd together, a patch of the sheet thickens. It thickens outward only, because its deep surface lies on the ribs and the muscles under it. In the trapezius only the working fibres thicken. Resting fibres that go slack keep their thickness, and stretched ones thin a little.

### Joint axes

The biceps needs real hinge axes rather than contact-point pivots, so `tools/build_muscles.py` fits them to the bone surfaces:

- **Elbow flexion axis:** the line that makes the humeral trochlea and capitulum closest to a surface of revolution. The fit error is 0.7 mm RMS. The ulna and radius turn about it together.
- **Forearm rotation axis:** from the centre of the radial head to the centre of the ulnar head. The radius and the hand turn about it, and the ulna stays put.
- **Shoulder:** the glenohumeral centre, which is the humerus pivot already in the skeleton. Internal and external rotation turn the humerus about the line from that centre to the elbow.
- **Shoulder girdle:** the clavicle turns at the sternoclavicular joint (elevation and depression about the front-to-back axis, retraction and protraction about the vertical axis) and carries the scapula and the arm. The scapula turns back by most of the clavicle's elevation, so in a shrug it mostly rises. Upward rotation turns the scapula about the normal of its own plane, through the acromioclavicular joint.

At runtime the viewer inserts two nodes on these axes, `Elbow hinge.r/l` and `Forearm rotation.r/l`, and reparents the ulna and radius under them without moving anything. From the console:

```js
skeleton.muscles.rigs.right.apply({ shoulder: 0, elbow: 90, pron: 45 });  // degrees
// all keys: shoulder, abd, rot, elbow, pron, elev, retr, upRot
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

### How the shoulder muscles deform

The deltoid, the rotator cuff and the teres major run from the shoulder girdle to the humerus. They're built like the flat muscles (a fibre map, strands, each vertex stored between its two nearest strands; deltoid 7,061 points per side, supraspinatus 359, infraspinatus 793, teres minor 382, subscapularis 732, teres major 288) and ride on the scapula, so only the shoulder joint's turn deforms them:

1. **Each fibre turns about the centre of the humeral head.** Along a strand, each point turns by a growing share of the humerus' rotation, from none where the fibre leaves the bone at its origin to all of it at the insertion, so a point never comes closer to the head's centre than it was. Each fibre takes the shorter of two ways round: turned with the arm, or swung like a door on its hinge about the line from the head's centre to its origin. Neighbouring fibres blend their choices. Along the distal tendon the fibre turns wholly with the humerus.
2. **The teres major runs taut.** It's long and far from the joint, so instead of turning about the head its line is the straight blend between its origin and where its insertion is now, and its cross-section turns with the arm.
3. **Never through bone.** Every point keeps the clearance it had at rest from the scapula, the end of the clavicle and the humerus (up to 1.5 mm), checked against the side of the bone it lay on at rest, so a muscle over a thin plate of bone (the subscapularis on the body of the scapula) can't be pushed out the other side. The push is spread over the points around, so the muscle eases over a bone in one smooth swell.
4. Tendons keep their length and the fleshy fibres take the change. Working fibres thicken outward, away from the bone.
5. **The pectoralis major runs taut from the trunk.** It's built the same way (6,783 points per side) but worked out in the body's frame, not the scapula's. Each fibre stays on the chest wall until its last 10 cm; from there its line is the straight blend between where it leaves the chest and where its insertion is now, and its cross-section turns with the arm. Its clavicular fibres are carried with the clavicle, and it slides over the rib cage, never through it.

## Known limitations

Muscles:

- **There's no automatic scapulohumeral rhythm.** The scapula and clavicle move only when an action says so. The biceps and triceps actions use the glenohumeral joint alone, so they stop at 60°. The latissimus actions start from a raised arm with the scapula turned upward by hand.
- **The shoulder girdle motion is simplified.** It uses rotations about fixed axes at the sternoclavicular and acromioclavicular joints. A real scapula glides over the rib cage along a path that this doesn't follow exactly.
- **The neck doesn't move.** The trapezius' actions on the head and neck (extension, side bending, turning the head) aren't shown.
- **The trapezius' fibre groups are set by where the fibres arise.** Upper fibres arise above C7, middle fibres from C7 to T3 and lower fibres below T3, blended over a few millimetres. Z-Anatomy's three part meshes are merged into one surface and not used for this.
- **The trapezius can wrinkle slightly near the acromion at the end of a shrug.** The upper fibres shorten most there. The scapula is not a contact shape for the trapezius, so in an extreme pose the sheet doesn't wrap over the scapula's edges exactly.
- **The biceps shows a groove between its heads along most of its length.** That is the source mesh's shape: the heads fuse into one surface only where the meshes touch. The distal tendon is shared.
- **The latissimus can show tiny specks of the bone behind it along its upper edge near the armpit,** in a few poses with the arm raised or turned in, where the sheet is thinnest.
- **The latissimus' contact with the rib cage is checked against a convex hull of the ribs, not the ribs themselves.** With the arm raised high or the girdle elevated, parts of the sheet's deep face come up to 8 mm inside that hull (as they did before the fibres were smoothed); the hull is wider than the ribs between them, so it doesn't show. With the arm out to the side, the upper fibres near the armpit leave the chest wall to form the posterior axillary fold.
- **Only bones are present for contact.** Without brachialis or the forearm muscles, the biceps flattens against the forearm bones, not against soft tissue. Elbow flexion stops at 130°, because beyond that a real arm is limited by soft tissue that isn't modelled. Different muscles don't collide with each other yet.
- **The triceps' tendon lengths are set by hand.** The triceps is flat, so its tendons can't be found from the cross-section radius the way the biceps' are. Its tendon lengths in `tools/build_muscles.py` come from anatomy, not from the mesh. The broad aponeurosis on the back of the triceps is coloured as muscle, apart from its last few centimetres.
- **The triceps wrap cylinder (2 cm) is an estimate.** It is sized to the olecranon, not fitted to the bone.
- **The aponeurosis share is a visual setting.** The 28 % of shortening taken up along the distal aponeurosis (`APONEUROSIS_SHARE` in `js/muscles.js`) was tuned by eye, not measured.
- **Fitted axes are geometric.** They come from this mesh's articular surfaces, not from motion-capture data. The right side is fitted and mirrored to the left.
- **The deltoid's flexion and horizontal abduction still show shapes a real deltoid couldn't take.** In flexion the back fibres sag into a bulge below the raised arm instead of running taut over the head; at the end of horizontal abduction the front fibres fold into a flap near the acromion. In abduction a little of the bone near the acromion shows through the bunched middle fibres, and extension leaves shallow creases. These are known and to be fixed.
- **The shoulder muscles' contact uses only bones,** sampled as points with their normals. The clavicle is treated as fixed to the scapula for this. The supraspinatus' tendon shows a small flap under the acromion at the end of abduction, the subscapularis a small edge near the glenoid at the end of internal rotation, and the teres major a shallow crease near its tendon at the end of internal rotation.
- **The pectoralis major's tendon looks ragged near the humerus with the arm raised** (90–100° of flexion), where its three layers twist into the insertion.
- **The serratus anterior's lowest slips bunch up at the end of upward rotation,** where the inferior angle of the scapula swings far forward, and a few small specks of it can show through the scapula during protraction.
- **The pectoralis minor's slips on the ribs look frayed.** That is the source mesh's shape.
- **The deltoid is the slowest muscle to update,** about 15–20 ms per pose change in headless Chrome, mostly its bone contact. The pectoralis major takes about 13 ms and the serratus anterior about 8 ms.
- **Static muscles don't deform.** Each rides rigidly on one bone, so one that crosses a joint that moves (the brachialis and forearm muscles during the biceps' elbow flexion) keeps its rest shape and can cut through bone or another muscle until it is animated. Static muscles don't touch or push on the animated ones either.
- **Static muscles keep a few Z-Anatomy quirks:** the erector spinae and the rotatores have almost no tendon marked in the source, so they show as all belly, and the external anal sphincter is two mirrored halves.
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

This writes `models/muscles.json` (centrelines, tendon and belly zones, fibre strands, fitted joint axes, shoulder girdle joints, contact shapes, attachment footprints) and `models/muscles.bin` (vertex positions, triangles and fibre maps, about 6 MB). Arm muscles are listed in `MUSCLES` and flat trunk muscles in `SHEETS`. It reads `models/joint_pivots.json` for the shoulder centre and the girdle joints.

### Static muscles

```sh
pip install bpy==5.3.1 scipy
python tools/build_static_muscles.py -- Z-Anatomy/Startup.blend models/static all          # or e.g. hip,knee
```

The muscles of each region, the Z-Anatomy objects they are made from and the bone each rides on are listed in `tools/static_muscle_specs.py`. Each region writes `models/static/<region>.json` and `.bin`; `models/static/regions.json` lists the regions the viewer loads, in order. A region takes a few minutes; separate regions can be built in parallel.

### Skeleton

`tools/build_skeleton.py` turns the Z-Anatomy Blender file into `models/skeleton.glb`. It selects the bones, merges the teeth into the jaws, computes the pivots, builds the hierarchy, simplifies the meshes and exports a glTF file. Draco compression is a separate step.

```sh
pip install bpy==5.3.1                      # Blender as a Python module (Python 3.13)
# download Z-Anatomy.zip from github.com/Z-Anatomy/Models-of-human-anatomy and unzip it
python tools/build_skeleton.py -- Z-Anatomy/Startup.blend skeleton_raw.glb report.json
npx @gltf-transform/cli draco skeleton_raw.glb models/skeleton.glb --quantize-position 14 --quantize-normal 10
```

Use Draco rather than `gltf-transform meshopt` or `optimize`. Their quantisation step adds scale and offset to the nodes, which moves the joint pivots.
