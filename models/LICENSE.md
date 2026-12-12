# Licence for the files in `models/`

`skeleton.glb`, `joint_pivots.json`, `muscles.json`, `muscles.bin` and the files in `static/` are licensed under the
**Creative Commons Attribution-ShareAlike 4.0 International licence (CC BY-SA 4.0)**:
https://creativecommons.org/licenses/by-sa/4.0/

## Attribution

These files are an adaptation of:

- **Z-Anatomy – The libre 3D atlas of anatomy** — CC BY-SA 4.0.
  Source: https://github.com/Z-Anatomy/Models-of-human-anatomy (file `Z-Anatomy.zip`, `Startup.blend`).
  Authors include Gauthier Kervyn (design, 3D, anatomy) and Marcin Zielinski.
- which is itself derived from **BodyParts3D — © The Database Center for Life Science (DBCLS)** — CC BY-SA 2.1 Japan.
  Original author: Kousaku Okubo. Source: https://dbarchive.biosciencedbc.jp/en/bodyparts3d/download.html

## Changes made

The meshes were modified for this viewer by `tools/build_skeleton.py`:

- Only the skeletal system was kept (plus costal cartilages). Paranasal sinus volumes and the nasal
  and laryngeal cartilages were dropped; teeth were merged into the maxillae and the mandible.
- Every bone was baked into world space, re-centred on an estimated joint pivot and placed in a
  parent/child hierarchy. Pivot locations are estimates computed from the geometry, not part of the source data.
- Meshes were simplified (decimated) to reduce download size, and compressed with Draco.
- Object names were turned into English display labels ("Humerus.r" → "Right humerus").

The muscle files were made by `tools/build_muscles.py`:

- The heads of the biceps brachii (long, short) and triceps brachii (long, lateral, medial) and
  their origin and insertion patches were
  baked into world space and smoothed with one level of subdivision. Each muscle's heads were
  also merged into one surface (voxel remesh, smoothing and decimation in Blender). The short head's origin
  patch exists only on the right side in the source, so it was mirrored for the left.
- The latissimus dorsi (three pieces) and the three parts of the trapezius were baked into world
  space and mirrored from the right side for the left. Each muscle's pieces were merged into one
  surface (voxel remesh, smoothing and decimation in Blender), and simplified further (edge
  collapse) once their fibre maps were computed. Their fibre maps, strands and tendon zones were
  computed from the geometry.
- The levator scapulae, rhomboid minor and rhomboid major were baked into world space, mirrored
  from the right side for the left, and simplified to half their points (edge collapse) once
  their fibre maps were computed.
- The deltoid (three parts, merged into one surface), supraspinatus, infraspinatus, teres minor,
  subscapularis and teres major were baked into world space, mirrored from the right side for the
  left, and simplified (edge collapse; the deltoid to about a third of its points, the others to
  half) once their fibre maps were computed.
- The pectoralis major (three parts, merged into one surface), pectoralis minor, subclavius and
  serratus anterior were baked into world space, mirrored from the right side for the left, and
  simplified (edge collapse; the pectoralis major to a quarter of its points, the serratus anterior
  to under a third, the others to half) once their fibre maps were computed. The serratus
  anterior's origin uses the left side's attachment patches, mirrored, because the right side's are
  incomplete in the source.
- Centrelines, tendon and belly zones, fibre maps, joint axes (elbow flexion, forearm rotation),
  and the contact shapes for the rib cage and scapula were computed from the geometry. They are
  estimates, not part of the source data.

The static muscle files in `static/` were made by `tools/build_static_muscles.py`:

- 102 muscles of the neck, trunk and limbs were baked into world space from the right side's
  objects (the left side is mirrored from them when shown). The objects that make up each muscle
  were merged into one surface (voxel remesh and light smoothing in Blender) and simplified (edge
  collapse) to within 0.6 mm of that surface.
- A tendon weight per vertex was computed from the source faces' "Tendon" material, and set to
  tendon throughout for the iliotibial tract, the calcaneal tendon, the digastric's intermediate
  tendon and the tendon of extensor digitorum longus.

## Share-alike

If you redistribute these files, or anything made from them, you must credit the sources above
and release your version under CC BY-SA 4.0 (or a compatible licence).
