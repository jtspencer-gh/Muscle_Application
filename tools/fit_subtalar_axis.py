"""Fit the axis the subtalar joint turns about, and add it to models/joint_axes.json.

    pip install numpy scipy DracoPy pygltflib
    python tools/fit_subtalar_axis.py

Reads the right foot's bones from models/skeleton.glb (the viewer mirrors them for the left) and
writes the "subtalar" entry of the "leg" entry of models/joint_axes.json, leaving everything else
as it is.

  Inversion and eversion (the subtalar joint, with the talonavicular joint: the foot below the
      talus turns on the talus as one piece). A joint that turns about a fixed axis keeps its
      surfaces in contact only where they are surfaces of revolution about that axis: there,
      every point of the surface moves along the surface, at right angles to its normal. So the
      axis is the one about which the articular surfaces the talus sits on, those of the
      calcaneus (its posterior and middle facets) and of the navicular (the socket for the head
      of the talus), are most nearly surfaces of revolution: the fit makes the turning motion of
      each point of them as near to tangent to the surface as it can (the residual is the angle
      between the motion and the surface). The surfaces are taken as the parts of the calcaneus
      and the navicular within 2 mm of the talus, sampled evenly (the bone mesh is coarse), and
      the fit sheds the points furthest off a few times over before the last fit. It starts
      from the textbook mean axis (42 degrees up from the sole, 23 degrees medial of the foot's
      long axis; Inman, 1976) and is checked against it.
  The rest pose is taken as neutral (0): the skeleton stands with the sole flat on the ground.
"""
import json
import math
import os
import re

import numpy as np
from scipy.optimize import least_squares
from scipy.spatial import cKDTree

from fit_ankle_axes import even_samples
from fit_knee_axes import load_bones, unit

HERE = os.path.dirname(os.path.abspath(__file__))
GLB = os.path.join(HERE, '..', 'models', 'skeleton.glb')
OUT = os.path.join(HERE, '..', 'models', 'joint_axes.json')

NEAR = 0.002   # the articular surfaces: calcaneus and navicular within this of the talus


def axis_of(x):
    return np.array([math.cos(x[0]) * math.cos(x[1]), math.sin(x[1]), math.sin(x[0]) * math.cos(x[1])])


def residuals(x, P, N):
    """The sine of the angle between each point's motion about the axis and its surface."""
    a, c = axis_of(x), x[2:5]
    v = np.cross(a, P - c)
    return (N * v).sum(1) / np.maximum(1e-6, np.linalg.norm(v, axis=1))


def trimmed_fit(P, N, a0, c0, rounds=5):
    x = np.array([math.atan2(a0[2], a0[0]), math.asin(a0[1]), *c0])
    Q, M = P, N
    for _ in range(rounds):
        x = least_squares(residuals, x, args=(Q, M)).x
        rms = math.sqrt(np.mean(residuals(x, Q, M) ** 2))
        keep = np.abs(residuals(x, P, N)) < 2.5 * rms
        Q, M = P[keep], N[keep]
    x = least_squares(residuals, x, args=(Q, M)).x
    rms = math.degrees(math.asin(math.sqrt(np.mean(residuals(x, Q, M) ** 2))))
    return axis_of(x), x[2:5], rms, len(Q)


def sphere_fit(P):
    f = lambda x: np.linalg.norm(P - x[:3], axis=1) - x[3]
    x = least_squares(f, np.r_[P.mean(0), 0.015]).x
    return x[:3], x[3], math.sqrt(np.mean(f(x) ** 2))


def main():
    B = load_bones(GLB, {'Talus.r', 'Calcaneus.r', 'Navicular bone.r', 'Second metatarsal bone.r'})
    talus, calc, nav = B['Talus.r'][0], B['Calcaneus.r'], B['Navicular bone.r']
    data = json.load(open(OUT))
    leg = data['leg']
    medial = np.array([1.0, 0, 0])   # the right foot's medial side is +X
    rng = np.random.default_rng(0)
    tree = cKDTree(talus)
    P, N, counts = [], [], {}
    for name, (V, F) in (('calcaneus', calc), ('navicular', nav)):
        S, Ns = even_samples(V, F, 2e-7, rng)
        near = tree.query(S)[0] < NEAR
        P.append(S[near]); N.append(Ns[near]); counts[name] = int(near.sum())
    P, N = np.vstack(P), np.vstack(N)

    # the foot's long axis, in the horizontal plane: from the lowest point of the heel to the
    # head of the second metatarsal
    heel = calc[0][np.argmin(calc[0][:, 1])]
    m2 = B['Second metatarsal bone.r'][0]
    toe = m2[np.argmax(m2[:, 2])]
    foot = unit((toe - heel) * [1, 0, 1])
    up = np.array([0, 1.0, 0])
    side = np.cross(up, foot)
    if side @ medial < 0:
        side = -side
    # start from the textbook mean axis, through the middle of the surfaces
    t0, d0 = math.radians(42), math.radians(23)
    a0 = math.cos(t0) * (math.cos(d0) * foot + math.sin(d0) * side) + math.sin(t0) * up
    axis, c, rms, n = trimmed_fit(P, N, a0, P.mean(0))
    if axis[1] < 0:
        axis = -axis   # pointing up, forward and medially
    mid = P.mean(0)
    point = c + ((mid - c) @ axis) * axis
    incl = math.degrees(math.asin(axis[1]))
    h = unit(axis * [1, 0, 1])
    dev = math.degrees(math.atan2(h @ side, h @ foot))
    # how near the axis passes to the centre of the head of the talus (a sphere fitted to the
    # talus where it meets the navicular)
    St, _ = even_samples(*B['Talus.r'], 2e-7, rng)
    head = St[cKDTree(nav[0]).query(St)[0] < NEAR]
    hc, hr, hrms = sphere_fit(head)
    miss = float(np.linalg.norm(np.cross(axis, hc - point)))

    rnd = lambda x: [round(float(t), 6) for t in x]
    leg['subtalar'] = {
        'source': 'Fitted to the articular surfaces of the calcaneus and the navicular in models/skeleton.glb by tools/fit_subtalar_axis.py (see its notes).',
        'fit': {
            'surfaces': dict(rms_deg=round(rms, 1), points=n, calcaneus_points=counts['calcaneus'], navicular_points=counts['navicular']),
            'inclination_deg': round(incl, 1),
            'medial_deviation_deg': round(dev, 1),
            'talar_head': dict(radius_mm=round(hr * 1000, 1), rms_mm=round(hrms * 1000, 2), axis_miss_mm=round(miss * 1000, 1)),
        },
        'point': rnd(point),
        'axis': rnd(axis),
    }
    text = json.dumps(data, indent=2)
    text = re.sub(r'\[\s+([-\d.e,\s]+?)\s+\]', lambda m: '[' + ', '.join(m.group(1).split()).replace(',,', ',') + ']', text)
    text = re.sub(r'\{\s+((?:"\w+": [-\d.e]+,?\s*)+?)\s*\}', lambda m: '{ ' + ' '.join(m.group(1).split()) + ' }', text)
    with open(OUT, 'w') as f:
        f.write(text + '\n')
    print(json.dumps(leg['subtalar'], indent=1))


if __name__ == '__main__':
    main()
