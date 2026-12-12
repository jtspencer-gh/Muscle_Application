# Licence for the files in `models/`

`skeleton.glb`, `joint_pivots.json` and the muscle files in `static/` are licensed under the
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

The static muscle files in `static/` were made by `tools/build_static_muscles.py`:

- 119 muscles of the neck, trunk and limbs were baked into world space from the right side's
  objects (the left side is mirrored from them when shown). The objects that make up each muscle
  were merged into one surface (voxel remesh and light smoothing in Blender) and simplified (edge
  collapse) to within 0.6 mm of that surface.
- A tendon weight per vertex was computed from the source faces' "Tendon" material, and set to
  tendon throughout for the iliotibial tract, the calcaneal tendon, the digastric's intermediate
  tendon and the tendon of extensor digitorum longus. The abdominal aponeuroses, which the source
  doesn't mark, were marked medial to the lateral edge of the rectus abdominis.
- The extensor digitorum longus' belly and its four tendons are open tubes in the source; their
  open ends were capped before the remesh so they merge into one closed surface.

## Share-alike

If you redistribute these files, or anything made from them, you must credit the sources above
and release your version under CC BY-SA 4.0 (or a compatible licence).
