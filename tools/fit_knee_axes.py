"""Fit the axes the knee turns about and the patella's glide, and add them to models/joint_axes.json.

    pip install numpy scipy DracoPy pygltflib
    python tools/fit_knee_axes.py

Reads the right leg's bones from models/skeleton.glb (the viewer mirrors them for the left) and
writes the "leg" entry of models/joint_axes.json, leaving the arm's and the hand's axes (and the
ankle's, from tools/fit_ankle_axes.py) as they are.

  Flexion and extension (a hinge): the axis through the centres of spheres fitted to the
      articular surfaces of the medial and of the lateral femoral condyle, on their distal and
      posterior sides (where the tibia rolls and glides on them through flexion; the "geometric
      centre axis"). The bone mesh is coarse, so each fit sheds the points furthest from its
      sphere a few times over before the last fit.
  Medial and lateral rotation (with the knee bent): about the tibia's long axis, from the middle of
      its articular surface with the femur (the tibial plateau) to the middle of the two malleoli
      (the ankle's centre), placed through the point of the flexion axis nearest it.
  The patella: it glides on the femur, held to the tibial tuberosity by the patellar ligament. In
      the body it tilts through about 0.6 to 0.75 of the knee's flexion; here it tilts through 0.7
      of it (about the flexion axis's direction, at its own centre), and for every 5 degrees of
      flexion its shift is found that keeps the patellar ligament at its length and the patella's
      articular surface at its rest gap from the femur (the articular cartilage), never closer
      than 1.5 mm. The viewer interpolates the table.
"""
import json
import math
import os
import re

import DracoPy
import numpy as np
import pygltflib
from scipy.optimize import minimize
from scipy.spatial import cKDTree
from scipy.spatial.transform import Rotation

HERE = os.path.dirname(os.path.abspath(__file__))
GLB = os.path.join(HERE, '..', 'models', 'skeleton.glb')
OUT = os.path.join(HERE, '..', 'models', 'joint_axes.json')
PIVOTS = os.path.join(HERE, '..', 'models', 'joint_pivots.json')

PATELLA_RATIO = 0.7   # the patella's tilt, as a share of the knee's flexion
STEP = 5              # degrees between the patella's table entries
TOP = 140             # the table's last entry (the table gives 0 to 135 degrees of flexion)


def load_bones(path, names):
    """Bone id -> (vertices in world coordinates, faces). The skeleton's nodes carry translations only."""
    g = pygltflib.GLTF2().load(path)
    blob = g.binary_blob()
    parent = {c: i for i, n in enumerate(g.nodes) for c in (n.children or [])}

    def world(i):
        t = np.zeros(3)
        while i is not None:
            n = g.nodes[i]
            assert not n.rotation or all(abs(x) < 1e-9 for x in n.rotation[:3]), n.name
            if n.translation:
                t += n.translation
            i = parent.get(i)
        return t

    out = {}
    for i, n in enumerate(g.nodes):
        if n.mesh is None or n.name not in names:
            continue
        V, F, o = [], [], 0
        for p in g.meshes[n.mesh].primitives:
            bv = g.bufferViews[p.extensions['KHR_draco_mesh_compression']['bufferView']]
            dm = DracoPy.decode(blob[bv.byteOffset: bv.byteOffset + bv.byteLength])
            v = np.array(dm.points, dtype=np.float64).reshape(-1, 3)
            V.append(v)
            F.append(np.array(dm.faces).reshape(-1, 3) + o)
            o += len(v)
        out[n.name] = (np.vstack(V) + world(i), np.vstack(F))
    return out


def vertex_normals(V, F):
    N = np.zeros_like(V)
    fn = np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]])
    for k in range(3):
        np.add.at(N, F[:, k], fn)
    return N / np.maximum(1e-12, np.linalg.norm(N, axis=1))[:, None]


def surface_samples(V, F, count, rng):
    A, B, C = V[F[:, 0]], V[F[:, 1]], V[F[:, 2]]
    area = np.linalg.norm(np.cross(B - A, C - A), axis=1) / 2
    per = (area / area.sum() * count).astype(int) + 1
    out = []
    for k in range(len(F)):
        u = rng.random((per[k], 2))
        m = u.sum(1) > 1
        u[m] = 1 - u[m]
        out.append(A[k] + u[:, :1] * (B[k] - A[k]) + u[:, 1:] * (C[k] - A[k]))
    return np.vstack(out)


def sphere_fit(P):
    A = np.c_[2 * P, np.ones(len(P))]
    b = (P ** 2).sum(1)
    x = np.linalg.lstsq(A, b, rcond=None)[0]
    c = x[:3]
    r = math.sqrt(x[3] + c @ c)
    return c, r, math.sqrt(np.mean((np.linalg.norm(P - c, axis=1) - r) ** 2))


def trimmed_sphere_fit(P, rounds=4):
    for _ in range(rounds):
        c, r, rms = sphere_fit(P)
        e = np.abs(np.linalg.norm(P - c, axis=1) - r)
        P = P[e < 2.5 * max(rms, 5e-4)]
    c, r, rms = sphere_fit(P)
    return c, r, rms, len(P)


def unit(v):
    return v / np.linalg.norm(v)


def main():
    B = load_bones(GLB, {'Femur.r', 'Tibia.r', 'Fibula.r', 'Patella.r'})
    femur, FF = B['Femur.r']
    tibia = B['Tibia.r'][0]
    fibula = B['Fibula.r'][0]
    patella = B['Patella.r'][0]
    pivots = json.load(open(PIVOTS))
    hip = np.array(pivots['Femur.r']['pivot_yup_m'])

    # ---- flexion axis: spheres fitted to the condyles' distal and posterior articular surfaces
    plateau = tibia[cKDTree(femur).query(tibia)[0] < 0.006]
    N = vertex_normals(femur, FF)
    distal = femur[:, 1] < plateau[:, 1].max() + 0.045
    # facing back or down, not the condyles' sides, and behind the front of the shaft
    art = distal & (np.abs(N[:, 0]) < 0.5) & ((N[:, 2] < -0.3) | (N[:, 1] < -0.6)) & (femur[:, 2] < femur[distal, 2].max() - 0.0036)
    P = femur[art]
    notch = plateau.mean(0)[0]
    medial_side = 1.0   # the right leg's medial side is +X
    lat = P[(P[:, 0] - notch) * medial_side < -0.024]
    med = P[(P[:, 0] - notch) * medial_side > -0.008]
    c_lat, r_lat, rms_lat, n_lat = trimmed_sphere_fit(lat)
    c_med, r_med, rms_med, n_med = trimmed_sphere_fit(med)
    knee_axis = unit(c_med - c_lat)     # points medially
    knee_point = (c_med + c_lat) / 2

    # ---- the tibia's long axis, for rotation
    plateau_c = plateau.mean(0)
    med_mall = tibia[tibia[:, 0] > notch - 0.005]
    med_mall = med_mall[np.argmin(med_mall[:, 1])]
    lat_mall = fibula[np.argmin(fibula[:, 1])]
    ankle = (med_mall + lat_mall) / 2
    tib_axis = unit(plateau_c - ankle)  # points up
    w0 = knee_point - plateau_c
    a, b, c = knee_axis @ knee_axis, knee_axis @ tib_axis, tib_axis @ tib_axis
    d, e = knee_axis @ w0, tib_axis @ w0
    s = (b * e - c * d) / (a * c - b * b)
    rot_point = knee_point + s * knee_axis
    miss = float(np.linalg.norm(np.cross(rot_point - plateau_c, tib_axis)))

    # ---- the patella's glide
    rng = np.random.default_rng(0)
    S = surface_samples(femur, FF, 60000, rng)
    S = S[S[:, 1] < plateau[:, 1].max() + 0.12]
    tree = cKDTree(S)
    gap0 = tree.query(patella)[0]
    facet = patella[gap0 < 0.008]                 # the patella's articular surface
    g0 = np.sort(gap0)[:10].mean()
    apex = patella[np.argmin(patella[:, 1])]
    band = tibia[(tibia[:, 1] > apex[1] - 0.06) & (tibia[:, 1] < apex[1] - 0.015)]
    tuberosity = band[np.argmax(band[:, 2])]
    L0 = np.linalg.norm(tuberosity - apex)
    centre = patella.mean(0)
    # flexion turns the tibia so that the ankle moves back
    sgn = 1 if Rotation.from_rotvec(knee_axis * 0.3).apply(ankle - knee_point)[2] < (ankle - knee_point)[2] else -1
    rot = lambda p, ang, at: Rotation.from_rotvec(knee_axis * sgn * ang).apply(p - at) + at
    e1 = unit(np.cross(knee_axis, [0, 1, 0]))
    e2 = np.cross(knee_axis, e1)
    table, worst = [], dict(ligament=0.0, gap_mm=1e9)
    y = np.zeros(2)
    for deg in range(0, TOP + 1, STEP):
        th = math.radians(deg)
        tub = rot(tuberosity, th, knee_point)
        tilt = PATELLA_RATIO * th
        place = lambda y, p: rot(p, tilt, centre) + y[0] * e1 + y[1] * e2

        def cost(y):
            d = tree.query(place(y, facet))[0]
            L = np.linalg.norm(place(y, apex[None])[0] - tub)
            return 50 * (L / L0 - 1) ** 2 + 0.5 * ((np.sort(d)[:10].mean() - g0) / 0.001) ** 2 \
                + np.sum(np.maximum(0, 0.0015 - d) ** 2) / 1e-6 + 0.02 * (np.std(d) / 0.001) ** 2

        y = minimize(cost, y, method='Nelder-Mead', options=dict(xatol=1e-7, fatol=1e-12, maxiter=4000)).x
        shift = y[0] * e1 + y[1] * e2
        d = tree.query(place(y, facet))[0]
        L = np.linalg.norm(place(y, apex[None])[0] - tub)
        worst['ligament'] = max(worst['ligament'], abs(L / L0 - 1))
        worst['gap_mm'] = min(worst['gap_mm'], d.min() * 1000)
        table.append([deg, *shift])

    rnd = lambda x: [round(float(t), 6) for t in x]
    data = json.load(open(OUT))
    ankle = data.get('leg', {}).get('ankle')   # tools/fit_ankle_axes.py's, kept
    data['leg'] = {
        'source': 'Fitted to the bones in models/skeleton.glb by tools/fit_knee_axes.py (see its notes).',
        'fit': {
            'medial_condyle': dict(rms_mm=round(rms_med * 1000, 2), points=n_med, radius_mm=round(r_med * 1000, 1)),
            'lateral_condyle': dict(rms_mm=round(rms_lat * 1000, 2), points=n_lat, radius_mm=round(r_lat * 1000, 1)),
            'rotation_axis_miss_mm': round(miss * 1000, 1),
            'patellar_ligament_mm': round(L0 * 1000, 1),
            'patellar_ligament_worst_change': round(worst['ligament'], 3),
            'patella_closest_mm': round(worst['gap_mm'], 1),
        },
        'hip_centre': rnd(hip),
        'knee_point': rnd(knee_point),
        'knee_axis': rnd(knee_axis),
        'rotation_point': rnd(rot_point),
        'tibial_axis': rnd(tib_axis),
        'ankle_centre': rnd(ankle),
        'patella': {
            'centre': rnd(centre),
            'tilt': PATELLA_RATIO,
            'shift': [[d, *rnd(s)] for d, *s in table],
        },
    }
    if ankle:
        data['leg']['ankle'] = ankle
    text = json.dumps(data, indent=2)
    text = re.sub(r'\[\s+([-\d.e,\s]+?)\s+\]', lambda m: '[' + ', '.join(m.group(1).split()).replace(',,', ',') + ']', text)
    text = re.sub(r'\{\s+((?:"\w+": [-\d.e]+,?\s*)+?)\s*\}', lambda m: '{ ' + ' '.join(m.group(1).split()) + ' }', text)
    with open(OUT, 'w') as f:
        f.write(text + '\n')
    print(json.dumps(data['leg']['fit'], indent=1))
    print('knee', rnd(knee_point), rnd(knee_axis), 'rotation', rnd(rot_point), rnd(tib_axis))


if __name__ == '__main__':
    main()
