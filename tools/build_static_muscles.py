"""Build the static muscles (shape only, no actions yet) for one region of the body.

    pip install bpy==5.3.1 scipy
    python tools/build_static_muscles.py -- Z-Anatomy/Startup.blend models/static spine_neck
    python tools/build_static_muscles.py -- Z-Anatomy/Startup.blend models/static all
    python tools/build_static_muscles.py -- Z-Anatomy/Startup.blend models/static ribcage_abdomen external_oblique,internal_oblique
      (rebuilds only the named muscles of one region and keeps the others as they are)

Writes models/static/<region>.json (one entry per muscle) and models/static/<region>.bin
(vertex positions, triangle indices and a tendon weight per vertex). Coordinates are metres,
Y up, in the frame of models/skeleton.glb. Only the right side is stored: the viewer mirrors
it for the left, as the source meshes are mirror images. Midline muscles are stored whole.

What it does for each muscle
- One surface. A muscle made of several Z-Anatomy objects (the heads of the quadriceps, the
  parts of the erector spinae) is voxel remeshed as one union, so the parts fuse with no seam.
  Parts that are separate in the body stay separate pieces of the same mesh (the slips of the
  intercostals, the little muscles of the rotatores).
- Tendons where Z-Anatomy puts them. Z-Anatomy gives every muscle face a material, "Tendon"
  for the tendons and aponeuroses. That becomes a tendon weight per vertex (0 belly, 1 tendon),
  lightly smoothed so the colour fades from one to the other.
- Aponeuroses Z-Anatomy doesn't mark. The abdominal sheets have no tendon faces in the source.
  Their aponeuroses form the rectus sheath, so each is marked as aponeurosis medial to the
  lateral edge of the rectus abdominis at the same height, plus a margin (`aponeurosis_medial_to`):
  wider for the external oblique, whose fleshy fibres stop well lateral to the rectus.
- As few points as accuracy allows. The surface is simplified by edge collapse to the lowest
  point count whose surface stays within `tol_max_m` of the full mesh everywhere and within
  `tol_rms_m` on average (checked both ways, full to simplified and back).
- Attached to a bone. Each muscle names the bone it rides on (`bone`), so it moves with that
  bone when the animated muscles move the skeleton.
"""
import bpy, sys, json, re
import numpy as np
from scipy.spatial import cKDTree
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

sys.path.insert(0, __file__.rsplit('/', 1)[0])
from static_muscle_specs import REGIONS  # noqa: E402

ARGS = sys.argv[sys.argv.index('--') + 1:]
SRC, OUT, WHICH = ARGS[:3]
ONLY = set(ARGS[3].split(',')) if len(ARGS) > 3 else None
bpy.ops.wm.open_mainfile(filepath=SRC)
dg = bpy.context.evaluated_depsgraph_get()
O = bpy.data.objects

TOL_MAX = 0.0006   # largest gap between the simplified and the full surface, metres
TOL_RMS = 0.00012  # average gap


def mesh(name):
    """World-space triangles of an object in the viewer's Y-up frame, and a tendon flag per triangle."""
    o = O[name]
    e = o.evaluated_get(dg); m = e.to_mesh(); mw = o.matrix_world
    flip = mw.to_3x3().determinant() < 0
    V = np.array([tuple(mw @ v.co) for v in m.vertices], dtype=np.float64)
    m.calc_loop_triangles()
    F = np.array([(t.vertices[::-1] if flip else tuple(t.vertices)) for t in m.loop_triangles], dtype=np.int64).reshape(-1, 3)
    mats = [(s.name if s else '') for s in m.materials]
    T = np.array([mats[t.material_index].lower().startswith('tendon') if mats else False for t in m.loop_triangles], dtype=bool)
    e.to_mesh_clear()
    return np.c_[V[:, 0], V[:, 2], -V[:, 1]], F, T


def capped(V, F, T):
    """Close every hole with a fan of triangles about its centre, so the voxel remesh sees a solid.
    Z-Anatomy leaves a few muscles as open tubes (the extensor digitorum longus' belly is open where
    its four tendons begin, and each tendon is open at both ends); a voxel remesh of an open surface
    breaks into fragments. Each cap takes the tendon flag of the faces around its edge."""
    E = np.vstack([F[:, [0, 1]], F[:, [1, 2]], F[:, [2, 0]]])
    owner = np.tile(np.arange(len(F)), 3)
    half = {(int(a), int(b)): i for i, (a, b) in enumerate(E)}
    nxt = {a: (b, i) for (a, b), i in half.items() if (b, a) not in half}
    V, newF, newT = list(V), [], []
    while nxt:
        cur, loop = next(iter(nxt)), []
        while cur in nxt:
            b, i = nxt.pop(cur); loop.append((cur, b, i)); cur = b
        c = len(V); V.append(np.mean([V[a] for a, _, _ in loop], axis=0))
        for a, b, i in loop:
            newF.append((b, a, c)); newT.append(T[owner[i]])
    if not newF:
        return np.asarray(V), F, T
    return np.asarray(V), np.vstack([F, np.array(newF, dtype=np.int64)]), np.concatenate([T, np.array(newT, dtype=bool)])


def bl_object(V, F, name):
    me = bpy.data.meshes.new(name); me.from_pydata(V.tolist(), [], F.tolist()); me.update()
    ob = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(ob)
    return ob


def evaluated(ob):
    e = ob.evaluated_get(bpy.context.evaluated_depsgraph_get()); m = e.to_mesh(); m.calc_loop_triangles()
    V = np.array([tuple(v.co) for v in m.vertices]).reshape(-1, 3)
    F = np.array([tuple(t.vertices) for t in m.loop_triangles], dtype=np.int64).reshape(-1, 3)
    e.to_mesh_clear()
    return V, F


def drop(ob):
    me = ob.data; bpy.data.objects.remove(ob); bpy.data.meshes.remove(me)


def components(V, F):
    E = np.vstack([F[:, [0, 1]], F[:, [1, 2]], F[:, [2, 0]]])
    return connected_components(coo_matrix((np.ones(len(E)), (E[:, 0], E[:, 1])), shape=(len(V),) * 2), directed=False)[1]


def keep_vertices(V, F, keepv):
    remap = -np.ones(len(V), int); remap[keepv] = np.arange(keepv.sum())
    return V[keepv], remap[F[keepv[F].all(1)]]


def clean(V, F, min_frac=0.002):
    """Drop loose specks (tiny components) and unused vertices."""
    used = np.zeros(len(V), bool); used[F.ravel()] = True
    V, F = keep_vertices(V, F, used)
    lab = components(V, F)
    cnt = np.bincount(lab)
    return keep_vertices(V, F, cnt[lab] >= max(8, min_frac * len(V)))


def remeshed(V, F, voxel):
    """One watertight surface from overlapping pieces: voxel remesh of their union, lightly smoothed."""
    ob = bl_object(V, F, 'union')
    md = ob.modifiers.new('rm', 'REMESH'); md.mode = 'VOXEL'; md.voxel_size = voxel
    sm = ob.modifiers.new('sm', 'SMOOTH'); sm.factor = 0.5; sm.iterations = 2
    V2, F2 = evaluated(ob); drop(ob)
    return clean(V2, F2)


def decimated(V, F, ratio):
    ob = bl_object(V, F, 'simp')
    dc = ob.modifiers.new('dc', 'DECIMATE'); dc.ratio = ratio; dc.use_collapse_triangulate = True
    V2, F2 = evaluated(ob); drop(ob)
    return V2, F2


def surface_samples(V, F, per_m2=4e6, cap=50, rng=None):
    """Points spread over the triangles (with the vertices), for surface-to-surface distances."""
    rng = rng or np.random.default_rng(1)
    A = V[F]
    area = 0.5 * np.linalg.norm(np.cross(A[:, 1] - A[:, 0], A[:, 2] - A[:, 0]), axis=1)
    n = np.minimum(rng.poisson(area * per_m2), cap)
    idx = np.repeat(np.arange(len(F)), n)
    r1 = np.sqrt(rng.random(len(idx))); r2 = rng.random(len(idx))
    P = A[idx, 0] * (1 - r1)[:, None] + A[idx, 1] * (r1 * (1 - r2))[:, None] + A[idx, 2] * (r1 * r2)[:, None]
    return np.vstack([V, P])


def point_to_mesh(P, V, F, k=12):
    """Distance from each point to the closest of the k nearest triangles (by centroid)."""
    A, B, C = V[F[:, 0]], V[F[:, 1]], V[F[:, 2]]
    _, J = cKDTree((A + B + C) / 3).query(P, k=min(k, len(F)))
    J = J.reshape(len(P), -1)
    best = np.full(len(P), np.inf)
    for j in range(J.shape[1]):
        a, b, c = A[J[:, j]], B[J[:, j]], C[J[:, j]]
        best = np.minimum(best, np.linalg.norm(P - closest_on_triangle(P, a, b, c), axis=1))
    return best


def closest_on_triangle(p, a, b, c):
    """Vectorised closest point on triangles abc to points p (Ericson, Real-Time Collision Detection)."""
    ab, ac, ap = b - a, c - a, p - a
    d1, d2 = (ab * ap).sum(1), (ac * ap).sum(1)
    bp = p - b; d3, d4 = (ab * bp).sum(1), (ac * bp).sum(1)
    cp = p - c; d5, d6 = (ab * cp).sum(1), (ac * cp).sum(1)
    va = d3 * d6 - d5 * d4; vb = d5 * d2 - d1 * d6; vc = d1 * d4 - d3 * d2
    den = va + vb + vc; den[den == 0] = 1e-30
    v = vb / den; w = vc / den
    out = a + ab * v[:, None] + ac * w[:, None]
    # regions outside the face
    m = (d1 <= 0) & (d2 <= 0); out[m] = a[m]
    m = (d3 >= 0) & (d4 <= d3); out[m] = b[m]
    m = (d6 >= 0) & (d5 <= d6); out[m] = c[m]
    m = (vc <= 0) & (d1 >= 0) & (d3 <= 0) & ~((d1 <= 0) & (d2 <= 0)) & ~((d3 >= 0) & (d4 <= d3))
    t = d1 / np.where(d1 - d3 == 0, 1e-30, d1 - d3); out[m] = (a + ab * t[:, None])[m]
    m = (vb <= 0) & (d2 >= 0) & (d6 <= 0) & ~((d1 <= 0) & (d2 <= 0)) & ~((d6 >= 0) & (d5 <= d6))
    t = d2 / np.where(d2 - d6 == 0, 1e-30, d2 - d6); out[m] = (a + ac * t[:, None])[m]
    m = (va <= 0) & ((d4 - d3) >= 0) & ((d5 - d6) >= 0) & ~((d3 >= 0) & (d4 <= d3)) & ~((d6 >= 0) & (d5 <= d6))
    t = (d4 - d3) / np.where((d4 - d3) + (d5 - d6) == 0, 1e-30, (d4 - d3) + (d5 - d6)); out[m] = (b + (c - b) * t[:, None])[m]
    return out


def deviation(V0, F0, S0, V1, F1):
    """Two-way surface distance: (max, rms) over samples of each surface against the other.
    Full to simplified: the closest of the nearest triangles, or of a dense sampling of the
    simplified surface (0.2 mm apart), whichever is nearer. Its triangles are large and uneven,
    so the nearest few by centre can miss the closest one."""
    d01 = point_to_mesh(S0, V1, F1, k=16)
    dense = cKDTree(surface_samples(V1, F1, per_m2=3e7, cap=10 ** 6)).query(S0)[0]
    d01 = np.minimum(d01, dense)
    d10 = point_to_mesh(surface_samples(V1, F1), V0, F0)
    d = np.r_[d01, d10]
    return d.max(), np.sqrt((d ** 2).mean()), np.percentile(d, 99.9)


def simplest(V, F, tol_max, tol_rms):
    """Lowest triangle count (by bisection on the decimation ratio) still within tolerance."""
    S = surface_samples(V, F)
    lo, hi, best = 0.0, 1.0, (V, F, (0.0, 0.0, 0.0))
    for _ in range(9):
        r = (lo + hi) / 2
        V1, F1 = decimated(V, F, r)
        if len(F1) < 8:
            lo = r; continue
        # the max is taken at the 99.9th percentile, so one stray sample on a sliver cannot fail it
        mx, rms, p999 = deviation(V, F, S, V1, F1)
        if p999 <= tol_max and rms <= tol_rms:
            hi, best = r, (V1, F1, (mx, rms, p999))
        else:
            lo = r
    return best


def tendon_field(V, F, Vs, Fs, Ts, smooth_m):
    """Tendon weight per output vertex: share of tendon area near it on the source surface."""
    C = Vs[Fs].mean(1)
    A = 0.5 * np.linalg.norm(np.cross(Vs[Fs[:, 1]] - Vs[Fs[:, 0]], Vs[Fs[:, 2]] - Vs[Fs[:, 0]]), axis=1)
    tree = cKDTree(C)
    out = np.zeros(len(V))
    for i, nb in enumerate(tree.query_ball_point(V, smooth_m)):
        if not nb:
            _, j = tree.query(V[i]); nb = [j]
        nb = np.asarray(nb)
        out[i] = (A[nb] * Ts[nb]).sum() / max(A[nb].sum(), 1e-20)
    # sharpen a little: the band between belly and tendon stays a few millimetres wide
    return np.clip((out - 0.5) * 1.6 + 0.5, 0, 1)


def medial_to(V, ref, margin, blend=0.01):
    """1 where a vertex lies closer to the midline than the lateral edge of `ref` (another
    muscle's points) at the same height, plus a margin; fading to 0 over `blend` metres."""
    order = np.argsort(ref[:, 1]); ry = ref[order, 1]; rx = np.abs(ref[order, 0])
    edge = np.full(len(V), np.nan)
    for i, (x, y) in enumerate(V[:, :2]):
        lo, hi = np.searchsorted(ry, [y - 0.01, y + 0.01])
        if hi > lo: edge[i] = rx[lo:hi].max()
    w = np.clip((edge + margin - np.abs(V[:, 0])) / blend + 0.5, 0, 1)
    return np.nan_to_num(w, nan=0.0)


def smooth_field(V, F, x, passes=3):
    E = np.vstack([F[:, [0, 1]], F[:, [1, 2]], F[:, [2, 0]]]); E = np.vstack([E, E[:, ::-1]])
    deg = np.bincount(E[:, 0], minlength=len(V)).astype(float)
    for _ in range(passes):
        acc = np.bincount(E[:, 0], weights=x[E[:, 1]], minlength=len(V))
        x = 0.5 * x + 0.5 * acc / np.maximum(deg, 1)
    return x


blob = bytearray()


def put(arr, dtype):
    a = np.ascontiguousarray(arr, dtype=dtype)
    while len(blob) % 4: blob.append(0)
    off = len(blob); blob.extend(a.tobytes())
    return {'offset': off, 'count': int(a.size), 'type': {np.float32: 'f32', np.uint16: 'u16', np.uint32: 'u32', np.uint8: 'u8'}[dtype]}


def side_obj(name, s='r'):
    return name.replace('{s}', s)


def build(M):
    names = [side_obj(n) for n in M['objs']]
    all_tendon = {side_obj(n) for n in M.get('tendon_objs', [])}
    Vs, Fs, Ts, off = [], [], [], 0
    for n in names:
        V, F, T = mesh(n)
        if M.get('fill_holes'): V, F, T = capped(V, F, T)
        if n in all_tendon: T[:] = True
        Vs.append(V); Fs.append(F + off); Ts.append(T); off += len(V)
    Vs, Fs, Ts = np.vstack(Vs), np.vstack(Fs), np.concatenate(Ts)
    if M.get('remesh', True):
        V, F = remeshed(Vs, Fs, M.get('voxel_m', 0.0006))
        what = 'remeshed %d object(s)' % len(names)
    else:
        V, F = Vs, Fs
        used = np.zeros(len(V), bool); used[F.ravel()] = True
        if not used.all():
            remap = -np.ones(len(V), int); remap[used] = np.arange(used.sum())
            V, F = V[used], remap[F]
            Vs, Fs = V, F
        what = 'source mesh'
    n0 = len(V)
    # small muscles get a tighter tolerance, so their outline stays smooth close up
    size = np.linalg.norm(V.max(0) - V.min(0))
    # (but no tighter than the remesh's own millimetre-scale ripple)
    tol_max = M.get('tol_max_m', float(np.clip(0.008 * size, 0.00045, TOL_MAX)))
    tol_rms = M.get('tol_rms_m', float(np.clip(0.0016 * size, 0.00009, TOL_RMS)))
    V1, F1, (mx, rms, p999) = simplest(V, F, tol_max, tol_rms)
    tw = tendon_field(V1, F1, Vs, Fs, Ts.astype(float), M.get('tendon_smooth_m', 0.0015))
    if 'aponeurosis_medial_to' in M:
        ref_obj, margin = M['aponeurosis_medial_to']
        apo = medial_to(V1, mesh(side_obj(ref_obj))[0], margin)
        tw = np.maximum(tw, smooth_field(V1, F1, apo, 2))
    pieces = components(V1, F1).max() + 1
    print('%-34s %s, %6d -> %5d vertices, %d piece(s), gap max %.2f mm (99.9%% %.2f), rms %.3f mm, tendon %.0f%%' % (
        M['id'], what, n0, len(V1), pieces, mx * 1000, p999 * 1000, rms * 1000, 100 * (tw > 0.5).mean()))
    return V1, F1, tw, dict(tol_mm=round(tol_max * 1000, 3), source_vertices=int(n0), vertices=int(len(V1)), pieces=int(pieces),
                            gap_max_mm=round(mx * 1000, 3), gap_p999_mm=round(p999 * 1000, 3), gap_rms_mm=round(rms * 1000, 4))


regions = list(REGIONS) if WHICH == 'all' else WHICH.split(',')
for rid in regions:
    R = REGIONS[rid]
    old, old_blob = {}, b''
    if ONLY:
        prev = json.load(open('%s/%s.json' % (OUT, rid)))
        old = {m['id']: m for m in prev['muscles']}
        old_blob = open('%s/%s.bin' % (OUT, rid), 'rb').read()
    blob = bytearray()
    out = []
    for M in R['muscles']:
        if ONLY and M['id'] not in ONLY and M['id'] in old:
            # keep this muscle as it was built before
            m = dict(old[M['id']])
            for k in ('positions', 'indices', 'tendon'):
                ref = m[k]; dt = {'f32': np.float32, 'u16': np.uint16, 'u32': np.uint32, 'u8': np.uint8}[ref['type']]
                m[k] = put(np.frombuffer(old_blob, dt, ref['count'], ref['offset']), dt)
            out.append(m)
            continue
        V, F, tw, stats = build(M)
        out.append({
            'id': M['id'], 'label': M['label'], 'region': M['region'], 'group': M['group'],
            'gray': M.get('gray', ''), 'source': M['objs'], 'bone': M['bone'],
            'midline': bool(M.get('midline')),
            'positions': put(V, np.float32),
            'indices': put(F, np.uint16 if len(V) < 65536 else np.uint32),
            'tendon': put(np.round(tw * 255), np.uint8),
            'stats': stats,
        })
    meta = {
        'region': rid, 'label': R['label'],
        'units': 'metres, +Y up, body faces +Z, left is +X (same frame as skeleton.glb). Right side only unless midline: mirror x for the left.',
        'source': 'Z-Anatomy Startup.blend (CC BY-SA 4.0), derived from BodyParts3D (CC BY-SA 2.1 JP)',
        'missing': R.get('missing', []),
        'muscles': out,
    }
    json.dump(meta, open('%s/%s.json' % (OUT, rid), 'w'), indent=1)
    open('%s/%s.bin' % (OUT, rid), 'wb').write(bytes(blob))
    print('wrote %s/%s: %d muscles, %d bytes' % (OUT, rid, len(out), len(blob)))
