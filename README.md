# 3D Human Muscle Viewer

A desktop web app for viewing an anatomically accurate 3D human skeleton and its muscles in the browser. Muscles' actions are added one joint at a time. The shoulder girdle, elbow, forearm, wrist, fingers, thumb, knee, ankle, subtalar joint and toes move now: elevation, depression, protraction, retraction, upward and downward rotation of the shoulder girdle, elbow flexion and extension, forearm pronation and supination, wrist flexion, extension, radial and ulnar deviation, finger flexion and extension, thumb flexion, extension and abduction, knee flexion, extension, and medial and lateral rotation with the knee bent, ankle dorsiflexion and plantarflexion, inversion and eversion of the foot, and toe flexion and extension, played from the master muscle action table. Every other muscle is a static shape for now.
It is plain HTML and JavaScript built on [Three.js](https://threejs.org/), with no build step.

**Live app:** https://jtspencer-gh.github.io/Muscle_Application/

The earlier version, with 17 animated muscles, their actions, fibre guides and the joint rig, is commit `9797498` (the merge of pull request #14). It can be restored or read from there.

## Features

- The full skeleton, made from 230 real bone and cartilage meshes from the Z-Anatomy atlas, which is built on BodyParts3D.
- The shoulder girdle, spine, ribcage and upper limbs keep the most detail (up to 5,000 triangles per bone). The other bones are simplified more (up to 1,500 triangles).
- Each bone is its own named object with an English label, positioned in anatomical position.
- Each bone's origin is a joint pivot, and the bones form a parent and child hierarchy, so they can be animated. The shoulder girdle (the clavicle and the scapula), the elbow, the forearm, the wrist, the fingers, the thumb, the knee, the ankle, the subtalar joint and the toes move (see *Movements* below); the other joints don't move yet.
- 119 muscles of the neck, trunk and limbs (see below). The 23 that cross the elbow, the forearm joints or the wrist change shape as those joints move (and the 9 among them whose tendons reach the fingers and thumb, as those move), as do the 10 that cross the knee and the 12 that cross the ankle and the subtalar joint (the gastrocnemius and the plantaris cross both the knee and the ankle; the 4 among them whose tendons reach the toes change shape as the toes move too), and the muscles of each movement light up as they work.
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

**Actions are added one joint at a time, organised by movement.** The primary and secondary actions of every muscle, and the movements they drive, were confirmed with the project owner up front in the master muscle action table: `models/muscle_actions.json`, built from `tools/muscle_action_specs.py`. Each movement (for example elbow flexion, 0 to 150°) names its prime movers and assisting muscles, and all of them move together. Muscles whose parts do different jobs (the three parts of the deltoid, the four heads of the quadriceps) list each part, so the animation reshapes each part of the one surface separately. The 17 muscles that move no joint (the pelvic floor, the infrahyoids, most breathing muscles) are left still for now. Every muscle that is animated must meet the standard below.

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
- **Each rides on one bone,** so it moves with that bone. A muscle that crosses a joint that moves is also reshaped (see *Movements*).
- **Loaded in the background,** one region file after another once the skeleton is up, so the page is usable straight away.
- **The Muscles panel** lists muscles by region, and within a region under the joint or joints they cross (*Shoulder*, *Hip and knee*, *Vertebral column and ribs*, and so on; muscles that cross no joint, like the infrahyoids and the pelvic floor, are listed as such). The list scrolls on its own, so the controls below it stay in view. Each muscle has its own checkbox and a *shape* tag while it takes part in no movement yet, and every region heading and every joint heading within it has a checkbox that shows or hides all of its muscles (it shows a dash when only some of them are shown). Click a name, or click the muscle in the 3D view, to choose it.
- **The controls below the list.** *Action* lists the movements that work so far: all of them until a muscle is chosen, then the ones that muscle takes part in, with its role (prime mover or assisting). The note under the controls gives the range and every muscle that does the movement. *Activate* plays it on the side or sides chosen under *Fire*; *Motion* scrubs through it; *Speed* sets the pace; *Reset pose* returns both sides to the anatomical position. *Focus* flies the camera to the chosen muscle.

## Movements

The shoulder girdle, the elbow, the forearm, the wrist, the fingers, the thumb, the knee, the ankle, the subtalar joint and the toes move, playing the 29 movements the master muscle action table gives them. The animation reads `models/muscle_actions.json`: each movement's range, its prime movers and its assisting muscles.

| Movement | Range played | Working |
|---|---|---|
| Shoulder girdle elevation | 0 to 10 cm (approximate), measured at the acromioclavicular joint (the tip of the shoulder) | Upper trapezius, levator scapulae; assisted by rhomboid major and minor |
| Shoulder girdle depression | 0 to 3 cm (approximate) | Lower trapezius, pectoralis minor; assisted by latissimus dorsi, subclavius |
| Shoulder girdle protraction | The table gives 0 to 15 cm (approximate); played to 6.9 cm, measured at the root of the scapula's spine, where the sternoclavicular joint stops (30°) | Serratus anterior; assisted by pectoralis minor |
| Shoulder girdle retraction | The table gives 0 to 15 cm (approximate); played to 3.7 cm, where the root of the spine comes within 3 cm of the midline | Middle trapezius, rhomboid major and minor; assisted by lower trapezius |
| Shoulder girdle upward rotation | 0° to 60° (approximate) of the scapula's turn in its own plane | Serratus anterior, upper and lower trapezius |
| Shoulder girdle downward rotation | 60° back to 0° | Rhomboid major and minor, levator scapulae; assisted by pectoralis minor |
| Elbow flexion | 0° to 150°, forearm supinated | Brachialis, biceps brachii, brachioradialis; assisted by pronator teres, flexor carpi radialis, flexor carpi ulnaris, extensor carpi radialis longus |
| Elbow extension | 150° to 0° | Triceps brachii; assisted by anconeus |
| Forearm pronation | Elbow at 90°; full supination (the anatomical position) through mid-way to full pronation, 90° each side of mid-way | Pronator quadratus, pronator teres; brachioradialis assists from supination to mid-way only |
| Forearm supination | Elbow at 90°; full pronation back to full supination | Supinator, biceps brachii; brachioradialis assists from pronation to mid-way only |
| Wrist flexion | 0° to 80°, forearm in the anatomical position | Flexor carpi radialis, flexor carpi ulnaris; assisted by palmaris longus, flexor digitorum superficialis, flexor digitorum profundus, flexor pollicis longus |
| Wrist extension | 0° to 70° | Extensor carpi radialis longus and brevis, extensor carpi ulnaris; assisted by extensor digitorum, extensor digiti minimi, extensor indicis, extensor pollicis longus |
| Wrist radial deviation | 0° to 20° | Flexor carpi radialis, extensor carpi radialis longus and brevis; assisted by abductor pollicis longus, extensor pollicis brevis |
| Wrist ulnar deviation | 0° to 30° | Flexor carpi ulnaris, extensor carpi ulnaris |
| Finger flexion | 0° to 90° at the knuckles (MCP), with the PIP joints through 100° and the DIP joints through 90° (approximate), all four fingers together, from straight fingers | Flexor digitorum profundus, flexor digitorum superficialis |
| Finger extension | The same, back to straight fingers | Extensor digitorum, extensor indicis, extensor digiti minimi |
| Thumb flexion | 0° to 80° at the IP joint (approximate), from a straight thumb | Flexor pollicis longus |
| Thumb extension | 80° to 0° at the IP joint | Extensor pollicis longus and brevis; assisted by abductor pollicis longus |
| Thumb abduction | 0° to 70° at the carpometacarpal joint (approximate): palmar abduction, the thumb moving forward out of the plane of the palm | Abductor pollicis longus |
| Knee flexion | 0° to 135°, from a straight knee, the hip at rest (the leg hangs, so the foot swings back and up) | Biceps femoris (long and short heads), semitendinosus, semimembranosus; assisted by gastrocnemius, gracilis, sartorius, popliteus, plantaris |
| Knee extension | 135° to 0° | Quadriceps femoris; assisted by tensor fasciae latae and gluteus maximus (via the iliotibial tract) |
| Knee medial rotation (bent) | Knee bent to 90°; the leg below it turns 0° to 10° (approximate) about the tibia's long axis, the toes turning in | Popliteus, semitendinosus, semimembranosus; assisted by gracilis, sartorius |
| Knee lateral rotation (bent) | Knee bent to 90°; 0° to 40° (approximate), the toes turning out | Biceps femoris |
| Ankle dorsiflexion | 0° to 20° from neutral (the sole at right angles to the leg), the knee as the skeleton stands | Tibialis anterior; assisted by extensor digitorum longus, extensor hallucis longus, fibularis tertius |
| Ankle plantarflexion | 0° to 50° from neutral | Soleus, gastrocnemius; assisted by tibialis posterior, flexor hallucis longus, flexor digitorum longus, fibularis longus and brevis, plantaris |
| Foot inversion | 0° to 35° (approximate) about the subtalar joint's axis, from the rest pose (the sole flat), the ankle as the skeleton stands | Tibialis posterior, tibialis anterior; assisted by flexor hallucis longus, flexor digitorum longus, extensor hallucis longus |
| Foot eversion | 0° to 15° (approximate) | Fibularis longus and brevis; assisted by fibularis tertius, extensor digitorum longus |
| Toe flexion | 0° to 45° (approximate) at the MTP joints, all five toes together, from the rest pose (the toes flat), the foot otherwise at rest | Flexor hallucis longus, flexor digitorum longus |
| Toe extension | 0° to 70° (approximate) at the MTP joints | Extensor hallucis longus, extensor digitorum longus |

- **The shoulder girdle glides on the chest wall** (`tools/fit_girdle.py`, `js/girdle-rig.js`, the `girdle` entry of `models/joint_axes.json`). The clavicle turns at the sternoclavicular joint, about the centre of its disc: elevation about the anteroposterior axis, protraction about the vertical. The scapula turns at the acromioclavicular joint, about the centre of its capsule, and the arm hangs on it and goes with it (the shoulder joint itself doesn't move yet). The chest wall is an ellipsoid fitted to the outer surface of ribs 2 to 9 of both sides (within 8 mm on average), taken as upright above the root of the scapula's spine, where the ellipsoid closes over the top of the ribcage. Each frame the scapula's turn is solved so that the root of its spine and its inferior angle keep their rest distance from the chest wall, its upward rotation is the one played (the ISB's: the turn about the axis at right angles to the blade, relative to the thorax; Wu and others, 2005) and its tilt is as asked (0.4° backward for each degree of upward rotation, none otherwise). The clavicle takes a fitted share of upward rotation: at 60° it has risen 16° and drawn back 28° (Ludewig and others, 2009, give 10 to 15° and 15 to 20° with the arm overhead), so the root of the spine stays nearly still (it moves 4 cm) and the inferior angle swings out round the chest wall. The distances in the table are measured at the acromioclavicular joint for elevation and depression (10 cm takes 55° at the sternoclavicular joint, depression 3 cm takes 13°), and at the root of the spine for protraction and retraction. As the clavicle rises its lateral end comes in (its length is fixed), which would swing the scapula onto the spine, so elevation brings the clavicle forward too, by as much as halves that (13° at 10 cm). The table's 15 cm of protraction and of retraction is more than the bones allow (the textbooks' 15 cm is the whole excursion), so they stop at the joints' limits, chosen with the project owner: protraction where the sternoclavicular joint stops, at 30° (6.9 cm), retraction where the root of the spine comes within 3 cm of the midline (3.7 cm).
- **How the muscles that cross the shoulder girdle change shape** (`GirdleDeformer` in `js/girdle-rig.js`). The 9 muscles of the shoulder girdle in the table (trapezius, levator scapulae, the rhomboids, serratus anterior, pectoralis minor, subclavius, pectoralis major, latissimus dorsi) and 5 more that reach the clavicle or the scapula (the deltoid across the acromioclavicular joint, sternocleidomastoid, omohyoid, sternohyoid and platysma) pull from the trunk, the neck or the head onto the clavicle, the scapula or the humerus. Each is fixed where it lies on its bones (`GIRDLE_ATTACHMENTS`): on the bones it arises from, and on the midline for the muscles that arise from the ligaments between the spinous processes; for those that lie along their bones (the serratus anterior on the ribs, the pectoralis minor, the subclavius under the clavicle), only on the far ends of that contact. Between its attachments a muscle moves by a harmonic field over its surface, 15 times stiffer along tendon and aponeurosis, so straight fibres stay straight, tendons keep their length and the fleshy part takes up the stretch (the field is solved once at load; each frame only blends the bones' moves). A working belly that shortens thickens to keep its volume (capped at a third), outward from the chest wall; a resting one goes slack at its own thickness, or thins a little when stretched. Muscle lying on the chest wall keeps at least its rest distance from it, so it slides over the ribs. The trapezius's three parts are told apart by where along the spine their fibres arise (upper above the spine of C7, lower below T3 and T4), so in elevation only the upper fibres light up, in depression the lower, in retraction the middle fully and the lower at half. At the end of each movement (the mean change in the belly's length): the levator scapulae shortens by 28 % in elevation, the pectoralis minor by 16 % in depression, the serratus anterior by 31 % in protraction, the rhomboids by 20 % in retraction.
- **Joint axes are fitted, not guessed.** The elbow turns about an axis fitted to the humerus' articular surface (the capitulum and trochlea), and the forearm about the line from the centre of the radial head to the centre of the ulnar head, fitted to those surfaces (`models/joint_axes.json`; the fits are within 0.2 to 0.8 mm). The rig hangs the ulna on an elbow hinge and the radius, with the hand, on a forearm rotation node, so the hand follows the radius. The hand (the scaphoid and the lunate, and every bone below them) turns at the wrist as one piece about the head of the capitate, where the wrist's axes cross: flexion about the line across the bases of the second and fifth metacarpals, deviation about the line from the palm to the back of the hand, both at right angles to the forearm.
- **The fingers and the thumb turn about fitted axes too** (`tools/fit_hand_axes.py`, the `hand` entry of `models/joint_axes.json`). Each finger's PIP and DIP joints and the thumb's IP joint are hinges about an axis fitted to the head of the nearer bone (a surface of revolution, within 0.2 to 0.3 mm). Each finger's MCP joint turns about the centre of a sphere fitted to the metacarpal's head (within 0.4 to 0.5 mm), parallel to the same finger's PIP axis, as the heads are too round to say which way the axis runs. The thumb's carpometacarpal joint is a saddle the coarse bone mesh can't resolve, so abduction turns it in the plane at right angles to the palm that holds the first metacarpal, about an axis across the base of that bone at the centre of curvature of its joint surface in that plane. A node on each axis carries the bones beyond it. Only the movements in the table are played: the MCP joints don't spread the fingers, and the thumb's MCP joint stays still.
- **The angles are true angles.** The source skeleton's elbows are bent about 12°. That is the rest pose; flexion starts from a straight elbow (0°), so it begins by straightening the arm the last 12°. Likewise the source skeleton's fingers are a little bent (4° to 24° at each joint) and its thumb stands about 19° out of the plane of the palm: each joint's rest angle is measured between the long axes of its bones, and finger flexion, thumb flexion and thumb abduction start from 0°. The readout under the controls shows the elbow's flexion, how far the forearm is turned from mid-way, the wrist's flexion or deviation when it isn't straight, and the fingers' and thumb's angles when they have moved.
- **Prime movers work at full effort and assisting muscles at about half.** Working muscles turn a brighter red, and their tendons a brighter cream. They stay lit at the end of the movement until *Reset pose*.
- **How a muscle changes shape** (`js/joint-rig.js`). Each of the 23 muscles that cross the elbow, the forearm joints or the wrist has a line of action from its origin to its insertion, found from where it lies on those bones (for example, the biceps from the scapula to the radius, the flexors from the medial epicondyle to the hand). As the bones move, the line becomes a smooth curve that leaves each bone along that bone's own direction, so the brachioradialis curls round the front of the bent elbow while the biceps bowstrings across it. Each cross-section is carried along the curve and turned with the bones, so muscles wind round the forearm as it turns. A muscle that crosses the wrist bends round it with the hand: the 4 cm of its curve centred on the wrist turn with the hand by degrees about the head of the capitate, so the tendons keep their distance from the wrist and wrap round it (as the retinacula hold them) instead of cutting across the bend. Those on the outside of the bend lengthen and those on the inside shorten, and the belly takes up the change, so the flexor bellies shorten and thicken as the wrist flexes. Tendons keep their length and the fleshy belly takes up all the change. A working belly that shortens thickens to keep its volume (capped at a third), rising away from the bone rather than into it; a resting one goes slack at its own thickness, or thins a little when stretched. The pronator quadratus and the supinator, which only wind round the forearm's turning axis, turn about that axis by how close each part is to the radius. At rest every muscle is exactly its source shape again.
- **Tendons in the fingers and the thumb** (`DigitSlips` in `js/joint-rig.js`). The 9 muscles whose tendons reach the digits (the long flexors and extensors of the fingers and thumb, and the abductor pollicis longus) have one slip per digit: a centreline down the middle of the tendon, sampled every 2 mm along the digit, with each vertex stored as a distance along it and an offset across it. As the joints turn, the centreline is carried with the bones. On the outside of a bend (the extensors over the knuckles) it wraps round the joint at its own distance from the axis; on the inside (the flexors) it takes a smooth short cut across the bend, as the pulleys of the tendon sheath hold it, instead of folding. The tendon keeps its length and slides: its end stays on the bone it inserts on, and the change in its path, the tendon's excursion (about 2.5 cm for the finger flexors in a full fist, 2 cm for the extensor digitorum), is taken up in the palm and, beyond the wrist, by the belly, so the finger flexor bellies shorten by about a sixth and thicken as the fist closes, and the extensors are drawn out. A vertex near two slips, where a muscle's slips part in the palm, follows each in proportion to how near it is, so they part with no seam.

- **The knee turns about fitted axes too** (`tools/fit_knee_axes.py`, the `leg` entry of `models/joint_axes.json`). Flexion is about the line through the centres of spheres fitted to the distal and posterior articular surfaces of the medial and the lateral femoral condyle (radii 25 and 26 mm, within 2 to 2.5 mm on the coarse bone mesh). Rotation is about the tibia's long axis, from the middle of the tibial plateau to the middle of the two malleoli, through the point of the flexion axis nearest it (6 mm away). The rig hangs the tibia (with the fibula and the foot) on a knee hinge and a rotation node. The source skeleton's knee is 2° past straight; that is the rest pose, and flexion starts from 0° (straight).
- **The ankle turns about a fitted axis too** (`tools/fit_ankle_axes.py`, the `ankle` entry in the `leg` entry of `models/joint_axes.json`): the axis of a cylinder fitted to the talar dome, the upper articular surface of the talus (radius 17.5 mm, within 0.5 mm), through the point of it nearest the middle of the two malleoli (2 mm away). It runs from front and medial to back and lateral, 18° off straight across in the horizontal plane and level in the frontal plane (87° to the tibia's long axis), 21° off the line through the tips of the malleoli. The rig hangs the talus, and with it the rest of the foot, on an ankle node on the tibia, so the foot turns as one piece at the ankle (it turns at the subtalar joint too, below, and the toes at their MTP joints). The source skeleton stands 2° dorsiflexed (the sole against the tibia, seen along the axis); that is the rest pose, and the movements start from neutral (0°).
- **The subtalar joint turns about a fitted axis too** (`tools/fit_subtalar_axis.py`, the `subtalar` entry in the `leg` entry of `models/joint_axes.json`). A joint that turns about a fixed axis keeps its surfaces in contact only where they are surfaces of revolution about it, so the axis is the one about which the surfaces the talus sits on (the posterior and middle facets of the calcaneus, and the navicular's socket for the head of the talus) are most nearly surfaces of revolution: the turning motion of each point of them is as near to tangent to the surface as it can be (within 8.7° on average, on the coarse bone mesh). It rises 45.5° from the sole and runs 27° medial of the foot's long axis (the textbook mean is 42° and 23°, Inman 1976), and passes 4 mm from the centre of the head of the talus. The rig hangs the calcaneus and the navicular, and with them the rest of the foot, on a subtalar node on the talus, so the foot below the talus turns as one piece (in the body the transverse tarsal joint shares the movement). The angle played is the turn about that axis; as the axis is oblique, inversion also turns the toes in and down (supination) and eversion the reverse, and 35° of inversion tilts the heel 21° in the frontal plane and turns the forefoot in by 26°. The rest pose, the sole flat on the ground, is neutral (0°).
- **The toes turn at their MTP joints** (`tools/fit_toe_axes.py`, the `toes` entry in the `leg` entry of `models/joint_axes.json`). Each MTP joint turns about the centre of a sphere fitted to the head of its metatarsal (radius 12.5 mm for the big toe, 6 to 7 mm for the others, within 0.3 to 0.6 mm). As with the fingers' MCP joints, the heads are too round on the coarse bone mesh to say which way the axis runs (a surface of revolution fits about as well whichever way the axis runs, and its best direction jumps as more or less of the head is taken), so each axis runs through the fitted centre at right angles to the metatarsal and level with the ground, and the toe flexes and extends in the upright plane of its metatarsal. A node on each axis carries the toe's phalanges. The table gives one range, the big toe's ("Big toe MTP joint"); all five toes go through it together, and their IP joints stay still. The rest pose, the toes flat on the ground, is 0° (the proximal phalanges stand between 5° flexed and 17° extended from the line of their metatarsals there).
- **Tendons in the toes** (`DigitSlips` in `js/joint-rig.js`, as in the fingers). The long extensors and flexors of the toes (extensor hallucis longus, extensor digitorum longus, flexor hallucis longus, flexor digitorum longus) have one slip per toe they reach, along a line from the base of the metatarsal through the MTP joint to the tip: it wraps round the joint on the outside of the bend and takes a short cut on the inside, keeps its length and slides, and the belly takes up the excursion. As the toes' tendons fan out across the top and the sole of the foot, each vertex goes with the toe whose tendon it reaches first along the muscle's surface (from the stretch over the joint, where each tendon lies along its own toe), not with the nearest toe's line, and the toes' centrelines are smoothed more than the fingers' (about 6 mm either way; their tendons have few vertices to each 2 mm). The excursions at the end of each movement: in flexion the flexor hallucis longus 12 mm and the flexor digitorum longus 7 mm, in extension the extensor hallucis longus 18 mm and the extensor digitorum longus 11 to 14 mm. So at full flexion the flexor hallucis longus's belly shortens by 9 % and the flexor digitorum longus's by 6 %; at full extension the extensor hallucis longus's shortens by a quarter (it has a small belly) and the extensor digitorum longus's by 8 %, while the opposite muscles are drawn out.
- **The patella glides with the knee.** It tilts through 0.7 of the knee's flexion (in the body, about 0.6 to 0.75), and for every 5° of flexion its shift was fitted so that the patellar ligament keeps its length (within 1.4 %) and its articular surface keeps its rest gap from the femur (never closer than 1.5 mm). The viewer interpolates that table.
- **How the muscles bend round the knee** (`LegRig.bendPath` in `js/leg-rig.js`). The 10 muscles that cross the knee (the quadriceps, the hamstrings, sartorius, gracilis, tensor fasciae latae with its iliotibial tract, popliteus, gastrocnemius and plantaris) are reshaped like those that cross the wrist: each one's path is found as if the knee were straight, and then the stretch of it from 6 cm above the knee's axis to 10 cm below turns with the leg below the knee by degrees, so a muscle on the outside of the bend keeps its distance from the joint and wraps round it. On the inside of a deep bend (the hamstrings' tendons and the calf muscles behind the knee), where turning by degrees would fold the path back on itself, the path takes a smooth short cut across the bend instead, as a tendon bowstrings. The quadriceps pulls on the patella: its tendon turns with the patella about the centre of the patella's move, which lies in the end of the femur, so the tendon wraps round the end of the femur, and its patellar ligament and retinacula blend from the patella onto the tibia. Tendons keep their length and the belly takes the change, as at the elbow and wrist: the hamstrings shorten and thicken as the knee flexes, and the quadriceps does as it extends. Gluteus maximus doesn't cross the knee in the app (its fibres reach the iliotibial tract, which is modelled with tensor fasciae latae), so it only lights up for knee extension.
- **How the muscles bend round the ankle** (`LegRig.bendAnkle` in `js/leg-rig.js`). Each of the 12 muscles that cross the ankle has its path found as if the ankle were at rest, and then each part of the path turns with the foot about the ankle's axis by a share that depends on where it lies round the axis: none on the leg, all of it on the foot. In front, the extensors' tendons go over onto the foot between 45° and 100° from straight up the leg (seen along the axis), as the extensor retinaculum holds them; behind, between 60° and 110°, once the tendons have rounded the malleoli. So the tendons keep their distance from the axis and wrap round the ankle, and the calcaneal tendon takes a short cut across the inside of the bend as the heel rises. As the foot turns as one piece, a tendon that runs on into the foot pulls on the bone where it goes over onto the foot, and the rest of it rides with the foot: the long flexors on the talus, the fibularis longus and brevis on the calcaneus, the long extensors of the toes on the cuneiforms (the tibialis anterior, the fibularis tertius and the tibialis posterior pull on their own insertions, though the tibialis posterior's on the talus, as its tendon passes close behind the axis). The soleus's mesh stops above the calcaneal tendon it shares with the gastrocnemius (the tendon is part of the gastrocnemius in Z-Anatomy), so its line runs on to the calcaneus and the stretch beyond its mesh counts as tendon: its belly shortens as the heel rises. At full plantarflexion the gastrocnemius's belly shortens by about a fifth and the soleus's by a tenth; at full dorsiflexion the tibialis anterior's by an eighth.
- **How the muscles bend round the subtalar joint** (`LegRig.bendSubtalar` in `js/leg-rig.js`, the `st` fields of `MuscleDeformer`). The same 12 muscles cross it. Once its path is bent round the ankle, each part of a muscle turns with the foot below the talus by a share from which bones it lies nearer at rest: none nearer the tibia, the fibula or the talus, all of it nearer the calcaneus, the navicular or the bones beyond them (eased over 3 mm either way, and only growing toward the insertion). Along the line of action the share is a share of each cross-section, so the cross-sections turn whole; the tendon beyond the line's end (the tibialis posterior's to the navicular, the long flexors' along the sole) turns by its own share, eased over the surface. A line that ends below the joint reaches all of it at its insertion. The belly takes up the change in the length of the tendon's own course, the line through the middles of its cross-sections every 5 mm (not the length of the straight line of action, which would give the moment arm of the line from origin to insertion, though the tendons turn down the front of the ankle and along the top of the foot, or round the malleoli), and the tendon between the belly and the insertion slides by it, as in the fingers. The moment arms this gives (mm per radian, + inverts): tibialis posterior +19, flexor digitorum longus +19, flexor hallucis longus +15, plantaris +16, gastrocnemius +8, soleus −1, tibialis anterior −4, extensor hallucis longus −13, fibularis longus and brevis −17, extensor digitorum longus and fibularis tertius −22 to −23. Relative to the tibialis posterior, the muscles behind the ankle match a cadaver study (Hintermann and others, 1994: flexor digitorum longus 0.75, flexor hallucis longus 0.62, fibularis longus and brevis −0.82 and −0.85); the ones in front of it don't (see *Known limitations*). At full inversion the tibialis posterior's belly shortens by 8 % and the long flexors' by 6 and 9 %; at full eversion the fibularis longus's by 4 % and the brevis's by 8 %.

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

## Deploying

The site is served by GitHub Pages from `main`: every merge starts the *pages build and deployment* workflow, which publishes the repository as it is. There is no build step. When `js/` or `style.css` changes, bump the `?v=` version in `index.html` and the imports, so browsers fetch the new files. If a deployment hangs (stuck in *syncing files* or queued without a runner), it is GitHub's side. Re-running a stuck run may not help; the next merge to `main` starts a fresh deployment of the latest version.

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

- **Only the shoulder girdle, the elbow, the forearm, the wrist, the fingers, the thumb, the knee, the ankle, the subtalar joint and the toes move so far.** The other joints come next, in the table's build order (the shoulder joint is next).
- **The shoulder girdle stops short of the table's protraction and retraction.** See *Movements*: 6.9 cm and 3.7 cm, not 15 cm.
- **The arm goes with the scapula.** The shoulder joint doesn't move yet, so in upward rotation the arm rises with the scapula (about 50° out and forward at 60°), and the muscles from the scapula to the arm (the deltoid's back and middle parts, the rotator cuff, teres major) ride on it unchanged.
- **Full elevation is crowded.** 10 cm brings the tips of the shoulders up beside the neck: the levator scapulae and the upper trapezius bunch, the trapezius crumples a little over the acromion, and the top of the serratus anterior, drawn up with the superior angle, can stand out above it. Retraction and protraction squeeze the rhomboids and the serratus anterior between the scapula and the ribs, as muscles don't touch one another here. The chest wall is an ellipsoid, not the ribs themselves, so at 60° of upward rotation the scapula's coracoid comes in close over the first ribs. I checked the end of each girdle movement on screenshots of both sides from the back and the front, the right side close up from the back and the side, and each muscle alone at full elevation, not every pose up close.
- **The foot turns at the ankle as one piece, and below the talus as one piece,** and the tendons in the foot ride on it; only the toes' MTP joints move within it.
- **The toes move only at their MTP joints, and all through the big toe's range.** The table gives the big toe's MTP joint, so the toes' IP joints stay straight (the long flexors curl them in the body), and the other toes go through the same angle (their own MTP joints extend less, about 40°). The skeleton stands on the ground, so flexed toes pass below it. The toes' own muscles in the foot aren't in the app, as with the hand's.
- **The toes' tendons are stretched and squeezed between the metatarsal bases and the joints.** As in the palm, the slide shows as a change in the length of the tendon on top of or under the metatarsals; the extensors' tendons are squeezed by about a quarter at full extension, and the coarse tendon mesh can bunch a little there. I checked the end of each toe movement on screenshots of both feet from the front, and the right foot from above, the side and below, not every pose up close.
- **The muscles in front of the ankle lean toward eversion.** Their tendons' courses give the tibialis anterior a small eversion moment arm (−4 mm) and the extensor hallucis longus a clear one (−13 mm), where in the body both invert a little (the tibialis anterior about +6 mm in vivo; Lee and Piazza, 2008); the extensor digitorum longus and the fibularis tertius evert about three times as strongly as in a cadaver study. So in inversion the tibialis anterior (a prime mover) lights up while its belly lengthens by 3 %, and the extensor hallucis longus's small belly is drawn out by about an eighth. The axis is fitted to the bones, and the moment arms come from where the tendons lie in Z-Anatomy, so I left them as they come out rather than tune them.
- **Inversion turns the toes in a long way.** 35° about the oblique axis also turns the forefoot in by 26°, so when both feet invert, their toes meet in front. I checked the end of each subtalar movement on screenshots of both feet from several sides, and the right foot close up from the medial, lateral and back, not every pose up close.
- **The long extensors are stretched more than in the body in plantarflexion.** Their lines of action run from the leg to the cuneiforms, a little in front of their tendons, so their bellies lengthen by a third (the extensor digitorum longus) to twice over (the fibularis tertius, which has a small belly) and thin a little. The fibularis longus and brevis and the tibialis posterior pass close behind the axis, so they barely change length. I checked the end of each ankle movement on screenshots of both legs from four sides, not every pose up close.
- **Deep knee flexion squeezes the back of the knee.** Near 135° the calf meets the back of the thigh, and as muscles don't touch one another here, the calf muscles and the hamstrings pass into each other, and the broad tendons behind the knee (the semimembranosus, the heads of the gastrocnemius) crumple a little where they turn. Gracilis and sartorius swing a little low round the back of the medial condyle at full flexion, and at 40° of lateral rotation the muscles on the inside of the knee bunch toward the other leg. I checked the start, middle and end of each knee movement on screenshots of both legs, not every pose up close.
- **The knee turns about one fixed axis.** In the body its axis moves as the femur rolls and glides on the tibia; here the tibia turns about the fitted axis, and the patella follows a fitted table.
- **Muscles don't touch one another.** Near full elbow flexion the forearm muscles pass into the biceps and the brachialis, where in a real arm they press against each other (that pressure is what stops flexion at about 150°).
- **Nothing checks for bone in the way.** The deep side of a thickening belly is held in place, so it rises away from the bone, but a muscle isn't stopped from meeting bone. I checked the start, middle and end of each movement on screenshots, not every pose up close.
- **The deformation is per muscle, not per head.** The table gives the heads of the biceps and the triceps the same elbow and forearm actions, so each muscle is reshaped as one; per-head work comes with the shoulder.
- **The hand's own muscles aren't in the app** (the lumbricals, the interossei, the thenar and hypothenar muscles), so the fingers' and thumb's movements show only the forearm muscles the table names. The palmar aponeurosis (with the palmaris longus) rides on the hand as one piece and doesn't follow the fingers, so the flexed fingers pass through its distal edge.
- **A tendon's slide shows as a change in its length between the belly and the fingers.** The tendon in the forearm stretches and the one in the palm shortens by the excursion, instead of the same tendon moving along; as a tendon is a plain cord there, it looks the same. A tendon on the inside of a finger bend takes a short cut across it; I checked the fist and the thumb's movements on screenshots from several sides, but nothing stops a tendon meeting bone.
- **The extensor pollicis brevis has almost no belly between its origin and its insertion,** so its small part there is stretched hard when the thumb abducts (its belly beyond the origin stays as it is).
- **The hand turns at the wrist as one piece.** In the body the movement is shared between the radiocarpal and the midcarpal joints, and the carpal bones glide on one another; here the carpus turns as a block about the head of the capitate.
- **A few source-mesh quirks remain:** the erector spinae and the rotatores have almost no tendon marked in Z-Anatomy, so they show as all belly; the external anal sphincter is two mirrored halves; the platysma's lower edge and the pectoralis minor's slips look slightly ragged.
- **The Origin and Insertion legend in the panel has no markers to point to yet;** the attachment markers were removed and are to be added for every muscle later.
- **Tested in headless Chrome only.**

Skeleton:

- **Pivots are geometric estimates.** They aren't measured joint centres or rotation axes. The other joints use the centre of the contact surface, not a fitted axis. The elbow, the forearm, the fingers, the thumb, the knee, the ankle and the subtalar joint turn about fitted axes instead, the scapula glides on a fitted chest wall, the toes about fitted centres, and the wrist about axes taken from the hand's bones (see *Movements*).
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

### Joint axes of the knee and the ankle

```sh
pip install numpy scipy DracoPy pygltflib
python tools/fit_knee_axes.py
python tools/fit_ankle_axes.py
```

Each writes its part of the `leg` entry of `models/joint_axes.json` and leaves the rest as it is.

### Joint axes of the fingers and thumb

```sh
pip install numpy scipy DracoPy pygltflib
python tools/fit_hand_axes.py
```

Fits the axes from the bones in `models/skeleton.glb` (and the thumb's palmar side from its tendons in `models/static/forearm`) and writes the `hand` entry of `models/joint_axes.json`, leaving the arm's entry as it is. The elbow and forearm axes were fitted to the full-resolution Z-Anatomy meshes by an earlier tool (commit `9797498`).

### Skeleton

`tools/build_skeleton.py` turns the Z-Anatomy Blender file into `models/skeleton.glb`. It selects the bones, merges the teeth into the jaws, computes the pivots, builds the hierarchy, simplifies the meshes and exports a glTF file. Draco compression is a separate step.

```sh
pip install bpy==5.3.1                      # Blender as a Python module (Python 3.13)
# download Z-Anatomy.zip from github.com/Z-Anatomy/Models-of-human-anatomy and unzip it
python tools/build_skeleton.py -- Z-Anatomy/Startup.blend skeleton_raw.glb report.json
npx @gltf-transform/cli draco skeleton_raw.glb models/skeleton.glb --quantize-position 14 --quantize-normal 10
```

Use Draco rather than `gltf-transform meshopt` or `optimize`. Their quantisation step adds scale and offset to the nodes, which moves the joint pivots.
