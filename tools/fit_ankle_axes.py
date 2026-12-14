"""Fit the axis the ankle turns about, and add it to models/joint_axes.json.

    pip install numpy scipy DracoPy pygltflib
    python tools/fit_ankle_axes.py

Reads the right leg's bones from models/skeleton.glb (the viewer mirrors them for the left) and
writes the "ankle" entry of the "leg" entry of models/joint_axes.json, leaving everything else as
it is.

  Dorsiflexion and plantarflexion (the talocrural joint, a hinge): the axis of a cylinder fitted
      to the trochlea of the talus, the upper articular surface the tibia rolls on (the talar
      dome). The surface is taken as the part of the talus within 6 mm of the tibia that faces
      upward, sampled evenly (the bone mesh is coarse), and the fit sheds the points furthest
      from the cylinder a few times over before the last fit. The joint's point is the point of
      the axis nearest the middle of the two malleoli.
  The rest pose: the angle between the tibia's long axis and the sole (from the lowest point of
      the calcaneus to the lowest points of the first and fifth metatarsal heads), seen along
      the axis; 90 degrees is neutral (0), less is dorsiflexion.
"""
import json
import math
import os
import re

import numpy as np
from scipy.optimize import least_squares
from scipy.spatial import cKDTree

from fit_knee_axes import load_bones, unit

HERE = os.path.dirname(os.path.abspath(__file__))
GLB = os.path.join(HERE, '..', 'models', 'skeleton.glb')
OUT = os.path.join(HERE, '..', 'models', 'joint_axes.json')

NEAR = 0.006     # the talar dome: talus within this of the tibia...
FACING = 0.4     # ...whose surface faces up at least this much (normal's Y)


def even_samples(V, F, spacing_m2, rng):
    """Points spread evenly over the surface, with their faces' normals."""
    A, B, C = V[F[:, 0]], V[F[:, 1]], V[F[:, 2]]
    cr = np.cross(B - A, C - A)
    area = np.linalg.norm(cr, axis=1) / 2
    fn = cr / np.maximum(1e-12, 2 * area)[:, None]
    per = (area / spacing_m2).astype(int) + 1
    P, N = [], []
    for k in range(len(F)):
        u = rng.random((per[k], 2))
        m = u.sum(1) > 1
        u[m] = 1 - u[m]
        P.append(A[k] + u[:, :1] * (B[k] - A[k]) + u[:, 1:] * (C[k] - A[k]))
        N.append(np.repeat(fn[k][None], per[k], 0))
    return np.vstack(P), np.vstack(N)


def axis_of(x):
    return np.array([math.cos(x[0]) * math.cos(x[1]), math.sin(x[1]), math.sin(x[0]) * math.cos(x[1])])


def cylinder_residuals(x, P):
    a = axis_of(x)
    d = P - x[2:5]
    d = d - np.outer(d @ a, a)
    return np.linalg.norm(d, axis=1) - x[5]


def trimmed_cylinder_fit(P, a0, r0, rounds=5):
    x = np.array([math.atan2(a0[2], a0[0]), math.asin(a0[1]), *(P.mean(0) - [0, r0, 0]), r0])
    Q = P
    for _ in range(rounds):
        x = least_squares(cylinder_residuals, x, args=(Q,)).x
        rms = math.sqrt(np.mean(cylinder_residuals(x, Q) ** 2))
        Q = P[np.abs(cylinder_residuals(x, P)) < 2.5 * max(rms, 4e-4)]
    x = least_squares(cylinder_residuals, x, args=(Q,)).x
    rms = math.sqrt(np.mean(cylinder_residuals(x, Q) ** 2))
    return axis_of(x), x[2:5], x[5], rms, len(Q)


def main():
    B = load_bones(GLB, {'Tibia.r', 'Fibula.r', 'Talus.r', 'Calcaneus.r', 'First metatarsal bone.r', 'Fifth metatarsal bone.r'})
    tibia = B['Tibia.r'][0]
    fibula = B['Fibula.r'][0]
    talus, TF = B['Talus.r']
    data = json.load(open(OUT))
    leg = data['leg']
    medial = np.array([1.0, 0, 0])   # the right leg's medial side is +X

    # ---- the talar dome, and the cylinder fitted to it
    rng = np.random.default_rng(0)
    S, N = even_samples(talus, TF, 2e-7, rng)
    dome = S[(cKDTree(tibia).query(S)[0] < NEAR) & (N[:, 1] > FACING)]
    # start from the line through the tips of the malleoli
    med_tip = tibia[np.argmin(np.where(tibia[:, 0] > leg['ankle_centre'][0], tibia[:, 1], np.inf))]
    lat_tip = fibula[np.argmin(fibula[:, 1])]
    malleolar = unit(med_tip - lat_tip)
    axis, c, r, rms, n = trimmed_cylinder_fit(dome, malleolar, 0.018)
    if axis @ medial < 0:
        axis = -axis
    mid = np.array(leg['ankle_centre'])
    point = c + ((mid - c) @ axis) * axis
    tib_axis = unit(np.array(leg['tibial_axis']))

    # ---- the rest angle: tibia against the sole, seen along the axis
    calc = B['Calcaneus.r'][0]
    heel = calc[np.argmin(calc[:, 1])]
    fore = np.mean([B[k][0][np.argmin(B[k][0][:, 1])] for k in ('First metatarsal bone.r', 'Fifth metatarsal bone.r')], axis=0)
    flat = lambda v: unit(v - axis * (v @ axis))
    up, sole = flat(tib_axis), flat(fore - heel)
    rest = 90 - math.degrees(math.acos(np.clip(up @ sole, -1, 1)))

    rnd = lambda x: [round(float(t), 6) for t in x]
    deg = lambda u, v: round(math.degrees(math.acos(min(1.0, abs(float(u @ v))))), 1)
    leg['ankle'] = {
        'source': 'Fitted to the talar dome in models/skeleton.glb by tools/fit_ankle_axes.py (see its notes).',
        'fit': {
            'talar_dome': dict(rms_mm=round(rms * 1000, 2), points=n, radius_mm=round(r * 1000, 1)),
            'to_malleolar_line_deg': deg(axis, malleolar),
            'to_tibial_axis_deg': deg(axis, tib_axis),
            'axis_from_malleoli_middle_mm': round(float(np.linalg.norm(point - mid)) * 1000, 1),
        },
        'point': rnd(point),
        'axis': rnd(axis),
        'rest_dorsiflexion': round(rest, 1),
    }
    text = json.dumps(data, indent=2)
    text = re.sub(r'\[\s+([-\d.e,\s]+?)\s+\]', lambda m: '[' + ', '.join(m.group(1).split()).replace(',,', ',') + ']', text)
    text = re.sub(r'\{\s+((?:"\w+": [-\d.e]+,?\s*)+?)\s*\}', lambda m: '{ ' + ' '.join(m.group(1).split()) + ' }', text)
    with open(OUT, 'w') as f:
        f.write(text + '\n')
    print(json.dumps(leg['ankle'], indent=1))


if __name__ == '__main__':
    main()
