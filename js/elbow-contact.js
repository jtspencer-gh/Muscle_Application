import * as THREE from 'three';

// Contact at the elbow: keeps the muscles of the elbow and the forearm out of the bones and out of
// one another as the elbow moves.
//
// Each muscle is shaped on its own first (MuscleDeformer in joint-rig.js), so nothing there keeps
// it from passing into a bone or a neighbour. After every muscle of one arm is shaped, this pass
// moves their surfaces out of each other, starting each time from the shapes as their deformers
// left them, so the result depends only on the joints' angles (a pose plays back the same).
//
//   * Out of bone. Each of the humerus, the ulna and the radius has a distance field (a grid every
//     2 mm of the signed distance to its surface, built by tools/build_elbow_sdf.py), read in the
//     bone's own frame wherever it has moved to. A muscle's vertex is kept at least BONE_CLEAR from
//     each bone, or as close as the source model has it at rest (where a muscle arises from a
//     bone its surface lies on it, or a little inside the coarse bone), and is moved out along
//     the field's gradient, away from the bone.
//   * Out of each other. A vertex of one muscle that has gone into another is moved back to that
//     muscle's surface, along the surface's normal there (from the nearest vertex of the other
//     muscle, within NEAR). Where two muscles of the elbow meet, each gives way by half, so where
//     the forearm's muscles meet the biceps at the end of flexion both flatten. The deltoid and
//     the coracobrachialis, which the elbow doesn't move, give way not at all: the arm's muscles
//     slide under or beside them. Overlaps the source model already has at rest are left as they
//     are.
//   * Each move is spread over the neighbouring surface (SPREAD rings, falling off), so a muscle
//     is pressed in as a whole, without dents, and slides over the bone instead of creasing.
//     The pass runs ROUNDS times, since moving out of one muscle can move into another.
//   * With the elbow away from its rest angle (fully from 10 degrees either way), smooth surfaces
//     come before exact bulges: each round first smooths the folds the bend and the pushes have
//     made (smoothCreases), and once more after the last round, so no push is left standing as
//     a spike or a pit; and two muscles are kept GAP apart, not just touching, so their
//     coarse surfaces don't cut through each other between vertices.

const BONE_CLEAR = 0.0005;   // the least distance a muscle keeps from a bone
const NEAR = 0.012;          // how far the nearest vertex of another muscle may be, to judge inside
const SPREAD = 5;            // rings of neighbours a move is spread over
const FALLOFF = 0.8;         // the share of a move that reaches the next ring
const ROUNDS = 3;
const TURN_ROUNDS = 4;
const TWIST_PROBE = 10, TWIST_NEAR = 0.01, DEGREE = Math.PI / 180;   // (twist: the leg's probe turn, degrees; the least distance from the axis a share is taken against, m)
const TURN_EDGE = 0.01;      // ...fading out over this much toward the faces of a bone's field      // rounds out of the bones as the forearm turns (useTurned)
const GAP = 0.001;           // the gap kept between two muscles with the elbow bent
const CREASE_ITERS = 6;        // passes of the crease smoothing, each round
const FINAL_ITERS = 2;        // passes of it after the last round (a spike goes in one or two)
const CREASE_STEP = 0.5;      // how far a fold's vertex moves toward its neighbours' middle, a pass
const CREASE_SLACK = 1.15;     // a vertex may stand this many times as far out as at rest...
const CREASE_FREE = 0.0002;   // ...and this much more (m), before it counts as a fold
const CREASE_RAMP = 0.001;    // how much further it must stand to be smoothed in full
const BONES = ['Humerus', 'Ulna', 'Radius'];
const SOFT_DEPTH = [0.006, 0.012];
const ZONE_ITERS = 2, ZONE_LAMBDA = 0.5, ZONE_MU = -0.53;   // the knee's smoothing (smoothZone)   // the knee's: how deep in a bone a point is still pushed out (m)

// a bone's distance field, read at a point given in the right arm's rest frame
class Field {
  constructor(spec, bytes, step, unit) {
    this.o = spec.origin; this.n = spec.dims; this.step = step; this.unit = unit;
    this.d = new Int8Array(bytes, spec.offset, spec.dims[0] * spec.dims[1] * spec.dims[2]);
  }
  // how far (x, y, z) lies inside the grid, from its nearest face (metres; negative outside)
  inside(x, y, z) {
    const [nx, ny, nz] = this.n, s = this.step, o = this.o;
    return Math.min(x - o[0], y - o[1], z - o[2], o[0] + (nx - 1) * s - x, o[1] + (ny - 1) * s - y, o[2] + (nz - 1) * s - z);
  }

  // distance (metres) at (x, y, z), and its gradient into g; +Infinity outside the grid
  sample(x, y, z, g) {
    const [nx, ny, nz] = this.n, s = this.step;
    const fx = (x - this.o[0]) / s, fy = (y - this.o[1]) / s, fz = (z - this.o[2]) / s;
    if (fx < 0 || fy < 0 || fz < 0 || fx >= nx - 1 || fy >= ny - 1 || fz >= nz - 1) return Infinity;
    const i = Math.floor(fx), j = Math.floor(fy), k = Math.floor(fz);
    const u = fx - i, v = fy - j, w = fz - k;
    const d = this.d, sx = 1, sy = nx, sz = nx * ny;
    const b = i + j * sy + k * sz;
    const c000 = d[b], c100 = d[b + sx], c010 = d[b + sy], c110 = d[b + sx + sy];
    const c001 = d[b + sz], c101 = d[b + sx + sz], c011 = d[b + sy + sz], c111 = d[b + sx + sy + sz];
    const x00 = c000 + u * (c100 - c000), x10 = c010 + u * (c110 - c010);
    const x01 = c001 + u * (c101 - c001), x11 = c011 + u * (c111 - c011);
    const y0 = x00 + v * (x10 - x00), y1 = x01 + v * (x11 - x01);
    if (g) {
      const gx0 = (c100 - c000) + v * ((c110 - c010) - (c100 - c000));
      const gx1 = (c101 - c001) + v * ((c111 - c011) - (c101 - c001));
      const gy0 = (c010 - c000) + u * ((c110 - c100) - (c010 - c000));
      const gy1 = (c011 - c001) + u * ((c111 - c101) - (c011 - c001));
      g.set(gx0 + w * (gx1 - gx0), gy0 + w * (gy1 - gy0), y1 - y0);
      if (g.lengthSq() < 1e-12) g.set(0, 0, 0); else g.normalize();
    }
    return (y0 + w * (y1 - y0)) * this.unit;
  }
  // the same, with the gradient from central differences of the interpolated distance half a step
  // either way, so it turns smoothly from one cell to the next (the cell's own is a step function)
  sampleSmooth(x, y, z, g) {
    const d = this.sample(x, y, z, null);
    if (d === Infinity) return d;
    const h = this.step / 2;
    const gx = this.sample(x + h, y, z, null) - this.sample(x - h, y, z, null);
    const gy = this.sample(x, y + h, z, null) - this.sample(x, y - h, z, null);
    const gz = this.sample(x, y, z + h, null) - this.sample(x, y, z - h, null);
    if (!isFinite(gx + gy + gz)) return this.sample(x, y, z, g);
    g.set(gx, gy, gz);
    if (g.lengthSq() < 1e-16) g.set(0, 0, 0); else g.normalize();
    return d;
  }
}

// a muscle taking part: its mesh, the deformer that shapes it (or none, for one that only gets in
// the way), its neighbours on the surface, and what it looks like at rest
class Part {
  constructor(id, shaper, fixed) {
    this.id = id;
    this.shaper = shaper;
    this.mesh = shaper.mesh;
    this.fixed = fixed;
    const geo = this.mesh.geometry;
    this.pos = geo.attributes.position;
    this.n = this.pos.count;
    this.rest = shaper.rest;      // the source shape, in the rest frame (= world at rest)
    this.raw = new Float32Array(this.pos.array.length);
    this.stamp = -1;
    this.W = new Float32Array(3 * this.n);    // world positions now
    this.N = new Float32Array(3 * this.n);    // world normals now
    if (!fixed) {
      // neighbours on the surface, for spreading a move
      const sets = Array.from({ length: this.n }, () => new Set());
      const idx = geo.index.array;
      for (let t = 0; t < idx.length; t += 3) {
        const a = idx[t], b = idx[t + 1], c = idx[t + 2];
        sets[a].add(b); sets[a].add(c); sets[b].add(a); sets[b].add(c); sets[c].add(a); sets[c].add(b);
      }
      this.nbStart = new Int32Array(this.n + 1);
      for (let i = 0; i < this.n; i++) this.nbStart[i + 1] = this.nbStart[i] + sets[i].size;
      this.nb = new Int32Array(this.nbStart[this.n]);
      for (let i = 0; i < this.n; i++) this.nb.set([...sets[i]], this.nbStart[i]);
      this.move = new Float32Array(3 * this.n);
      this.tmp = new Float32Array(3 * this.n);
      this.give = new Float32Array(this.n);   // how far each vertex gives way to a fixed muscle
      // how far each vertex lies from the middle of its neighbours at rest (the mesh's own
      // creases and the unevenness of its triangles, which the smoothing leaves alone)
      this.restLap = lapLengths(this, this.rest, new Float32Array(this.n));
      this.crease = new Float32Array(this.n);
    }
  }
}

export class ElbowContact {
  // sdf: { header, bytes } from models/elbow_sdf.*; rig: the side's ArmRig. The same pass works
  // at the knee (main.js): there boneNames are the knee's, angle() is the knee's flexion from rest,
  // and the whole pass fades in over the first `fade` degrees, so with the knee straight every
  // muscle keeps the shape its deformer gives it; near is how far it looks for another muscle.
  constructor({ sdf, rig, bones, restWorld, side, boneNames = BONES, angle = null, fade = 0, near = NEAR, gap = GAP, tolerance = 0, soft = false, squeeze = null, zone = null, yields = null, smoothing = true, idleAtRest = false, hold = null, turn = null, spin = null, twist = null, grid = null, apart = true, strict = null, edge = 0, depth = SOFT_DEPTH }) {
    // (the wrist's: pushes fade out over this much (m) toward the faces of a bone's field, so a point
    // crossing the cut end of the radius' or the ulna's field isn't pushed out all at once)
    this.edge = edge;
    // (the wrist's: the bones, by name, a point that lies outside their field at rest is still kept
    // out of if it comes near, as the tendons slide by up to two centimetres over the carpus; the
    // radius and the ulna, whose fields end part way up the forearm, aren't among them, so a
    // point coming into one of those across its cut end isn't pushed out all at once)
    this.strict = strict;
    // (the wrist's: false, the muscles only kept out of the bones, never pushed off each other)
    this.apart = apart;
    this.soft = soft;
    // (the elbow's: during the wrist's flexion and extension, with every other joint at rest, the
    // pass isn't run, as there it would push the forearm's sliding bellies to and fro from one
    // degree to the next; instead each muscle keeps the pushes the pass gave it with the whole
    // side at rest, carried with it (hold.still(): the side at rest, when the pushes are kept,
    // once all the muscles are in; hold.on(): nothing but the wrist moved, when they are used,
    // with the wrist straight too, so the shapes there are always the same; hold.ease(): 0 to 1, how far those
    // near the wrist have faded, where the tendons bend with the hand: they keep keep(x, y, z) of
    // their push, by where they lie at rest); the wrist's own pass keeps them out of its bones)
    this.hold = hold;
    this.held = null;
    // (the elbow's: as the forearm turns, with only the elbow bent and nothing else of the side
    // moved, the pass isn't run either, as it would push the forearm's muscles to and fro from
    // one degree to the next as they wind round the ulna. Instead each muscle keeps the pushes the
    // pass gives it with the forearm fully supinated, at the same elbow angle and with every
    // muscle at rest (so they depend on the elbow's angle alone), turned with it as it winds: each
    // point's push turns about the forearm's axis by that point's share of the radius' turn
    // (MuscleDeformer.twist). turn.on(): when to; the pushes are found again whenever the elbow's
    // angle changes)
    this.turn = turn;
    this.turned = null;
    // (the elbow's: as the arm turns about the humerus' long axis at the shoulder (medial and
    // lateral rotation), the humerus, the forearm and the hand turn together and the muscles of
    // the elbow ride on them, but the pass, run again, would push them to and fro by 5 to 25 mm
    // from one degree to the next. Instead each muscle keeps the pushes the pass gives it with the
    // shoulder unrotated (shRot 0) and every other joint as posed, with every muscle at rest (so
    // they depend on the joints' angles alone), carried in the humerus' frame, so they turn with
    // the arm; then it is pushed out of the bones along the way it lay from each of them then
    // (outAlong), for the stretch of the biceps' and the triceps' long heads by their origins,
    // which stays with the scapula (MuscleDeformer.update). spin.on(): when to; spin.shoulder: the
    // rig of the joint that rotates (the side's ShoulderRig, or for the knee's pass its HipRig: the
    // femur, the knee and the leg below turn together as the hip rotates about the femur's long
    // axis); spin.bone: the bone it turns (the humerus, the femur); spin.key: its pose's rotation
    // (shRot, hipRot); spin.more(): anything else the pushes depend on. The pushes are found again
    // whenever any joint of the side but the rotation changes)
    this.spin = spin;
    // (soft: how deep in a bone a point may lie and still be pushed out, fading out between the two;
    // the hip's reaches deeper, as the top of the femur is thick)
    this.depth = depth;
    this.spun = null;
    // (the knee's: as the leg below the knee turns about the tibia's long axis (the knee's medial and
    // lateral rotation, with the knee bent), the pass, run again, would push the muscles of the knee
    // to and fro a little from one degree to the next, at about 70 ms a frame. Instead each muscle
    // keeps the pushes the pass gives it with the leg unrotated (krot 0) and every other joint as
    // posed, with every muscle at rest, and each point's push turns about the tibia's axis by that
    // point's share of the tibia's turn: how far its deformer turns it with the leg, found once for
    // each pose by turning the leg a little (none on the thigh, all of it on the leg); then it is
    // pushed out of the bones along the way it lay from each of them then (outAlong).
    // twist.on(): when to; twist.leg: the side's LegRig; twist.more(): anything else the pushes
    // depend on. The pushes are found again whenever any joint of the side but the rotation changes)
    this.twist = twist;
    this.twisted = null;
    // (the hip's: run at each degree as the thigh flexes or extends, the pass pushes the muscles
    // round the hip to and fro by 3 to 9 mm from one degree to the next. So while the pose lies on
    // the movement's path (grid.on(): nothing but the hip's flexion, with the knee as that
    // movement bends it), the pushes are found at the hip's angles on a grid grid.step degrees
    // apart, with every muscle at rest, kept, and blended between those about the angle now
    // (a Catmull-Rom spline through the four nearest), each muscle's in its own frame, so they
    // change evenly; grid.value(): the angle now; grid.at(v): put the joints at angle v (and
    // return what to put back, for grid.back(saved)); grid.key(): anything else they depend on.
    // Off the path (going into a movement or home from another) the pass runs as usual.)
    this.grid = grid;
    this.gridNodes = null;
    this.idleAtRest = idleAtRest;
    // (the ankle's: no smoothing pass, which there would make folds jump from one angle to the
    // next; its shapes are smooth as the deformers leave them, and the pushes are small)
    this.smoothing = smoothing;
    // (the ankle's: the share of the way out of muscle b that muscle a gives, by their ids; 0 for
    // none, so only the pairs it names press on each other)
    this.yields = yields;
    this.zone = zone;
    this.squeeze = squeeze;
    this.gapMax = gap;
    this.tol = tolerance;
    this.rig = rig;
    this.side = side;
    this.angle = angle || (() => Math.abs(rig.pose.elbow - rig.restPose.elbow));
    this.fade = fade;
    this.near = near;
    this.mx = side === 'right' ? 1 : -1;   // the fields are the right arm's
    const s = side === 'right' ? 'r' : 'l';
    this.bones = boneNames.filter((b) => sdf.header.bones[b]).map((b) => ({
      name: b,
      field: new Field(sdf.header.bones[b], sdf.bytes, sdf.header.step, sdf.header.unit),
      bone: bones.get(`${b}.${s}`),
      restWorld: restWorld.get(`${b}.${s}`),
    }));
    for (const b of this.bones) b.restWorldInv = b.restWorld.clone().invert();
    this.parts = [];
    this.ready = false;
    this.key = '';
  }

  // A muscle of the elbow or the forearm (moved by the contact), or one that only gets in the way
  // (fixed).
  add(id, shaper, fixed = false) {
    if (!shaper || !shaper.mesh || !shaper.rest) return;
    const part = new Part(id, shaper, fixed);
    if (!fixed && this.squeeze) part.squeezeW = this.squeeze.weights(part.rest);
    // (the knee's: how much each point is smoothed, from how near the knee it lies at rest)
    if (!fixed && this.soft && this.zone) {
      part.zone = new Float32Array(part.n);
      for (let i = 0; i < part.n; i++) part.zone[i] = this.zone(part.rest[3 * i], part.rest[3 * i + 1], part.rest[3 * i + 2]);
    }
    if (!fixed) {
      // the least distance from each bone: BONE_CLEAR, or the source's own at rest if less
      part.clear = this.bones.map((b) => {
        const c = new Float32Array(part.n);
        for (let i = 0; i < part.n; i++) {
          const d = b.field.sample(this.mx * part.rest[3 * i], part.rest[3 * i + 1], part.rest[3 * i + 2], null);
          // (the knee's fields cover only the bones near the knee: a point outside one at rest is
          // left free of that bone, so one sliding into the field isn't pushed out at once)
          c[i] = this.soft && d === Infinity ? (this.strict && this.strict.has(b.name) ? BONE_CLEAR : -Infinity) : Math.min(BONE_CLEAR, d);
        }
        return c;
      });
    }
    this.parts.push(part);
    this.ready = false;
    this.key = '';
  }

  // The overlaps the source model already has at rest: for each muscle, by the vertex and the
  // muscle it lies inside, how far inside (kept as allowed).
  setUpRest() {
    for (const P of this.parts) { P.W.set(P.rest); computeNormals(P); }
    this.parts.forEach((P) => { P.allow = new Map(); });
    if (this.soft && !this.apart) { /* no muscle-muscle pushes, so no overlaps to keep */ }
    else if (this.soft) this.softScan((a, i, b, s) => { if (s < -BONE_CLEAR) this.parts[a].allow.set(b * 65536 + i, s); });
    else this.scan((a, i, b, s) => { if (s < -BONE_CLEAR) this.parts[a].allow.set(b * 65536 + i, s); });
    this.ready = true;
  }

  // For each vertex i of each muscle a that the contact moves, and each other muscle b with a
  // vertex within NEAR of it, the signed distance s from b's surface (negative inside, along the
  // normal at b's nearest vertex q): fn(a, i, b, s, q), for s < 0 only.
  scan(fn) {
    const parts = this.parts, np = parts.length, NEAR = this.near;
    // every vertex of every muscle in one grid of cells NEAR across (a counting sort by cell)
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity, total = 0;
    for (const P of parts) {
      const W = P.W;
      for (let i = 0; i < W.length; i += 3) {
        const x = W[i], y = W[i + 1], z = W[i + 2];
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
      }
      total += P.n;
    }
    const nx = Math.floor((x1 - x0) / NEAR) + 1, ny = Math.floor((y1 - y0) / NEAR) + 1, nz = Math.floor((z1 - z0) / NEAR) + 1;
    const cellOf = (x, y, z) => Math.floor((x - x0) / NEAR) + nx * (Math.floor((y - y0) / NEAR) + ny * Math.floor((z - z0) / NEAR));
    const start = new Int32Array(nx * ny * nz + 1), codes = new Int32Array(total), cells = new Int32Array(total);
    let m = 0;
    for (let a = 0; a < np; a++) {
      const W = parts[a].W;
      for (let i = 0; i < parts[a].n; i++, m++) { cells[m] = cellOf(W[3 * i], W[3 * i + 1], W[3 * i + 2]); start[cells[m] + 1]++; }
    }
    for (let c = 0; c < nx * ny * nz; c++) start[c + 1] += start[c];
    const fill = start.slice(0, nx * ny * nz);
    m = 0;
    for (let a = 0; a < np; a++) for (let i = 0; i < parts[a].n; i++, m++) codes[fill[cells[m]]++] = a * 65536 + i;
    const best = new Float64Array(np), at = new Int32Array(np);
    const touched = [];
    for (let a = 0; a < np; a++) {
      const A = parts[a];
      const W = A.W;
      for (let i = 0; i < A.n; i++) {
        const x = W[3 * i], y = W[3 * i + 1], z = W[3 * i + 2];
        const ci = Math.floor((x - x0) / NEAR), cj = Math.floor((y - y0) / NEAR), ck = Math.floor((z - z0) / NEAR);
        touched.length = 0;
        for (let w = Math.max(0, ck - 1); w <= Math.min(nz - 1, ck + 1); w++) {
          for (let v = Math.max(0, cj - 1); v <= Math.min(ny - 1, cj + 1); v++) {
            const row = nx * (v + ny * w);
            const c0 = row + Math.max(0, ci - 1), c1 = row + Math.min(nx - 1, ci + 1);
            for (let k = start[c0]; k < start[c1 + 1]; k++) {
              const code = codes[k], b = code >>> 16;
              if (b === a) continue;
              const q = code & 65535, WB = parts[b].W;
              const dx = x - WB[3 * q], dy = y - WB[3 * q + 1], dz = z - WB[3 * q + 2];
              const d = dx * dx + dy * dy + dz * dz;
              if (d > NEAR * NEAR) continue;
              if (at[b] === 0) { touched.push(b); best[b] = d; at[b] = q + 1; } else if (d < best[b]) { best[b] = d; at[b] = q + 1; }
            }
          }
        }
        for (const b of touched) {
          const q = at[b] - 1;
          at[b] = 0;
          if (A.fixed && parts[b].fixed) continue;
          const WB = parts[b].W, NB = parts[b].N;
          const s = (x - WB[3 * q]) * NB[3 * q] + (y - WB[3 * q + 1]) * NB[3 * q + 1] + (z - WB[3 * q + 2]) * NB[3 * q + 2];
          if (s < 0) fn(a, i, b, s, q);
        }
      }
    }
  }

  // Like scan, for each vertex i of each muscle a that the contact moves (not the fixed ones) and
  // each other muscle b with vertices within NEAR of it: the signed distance s from b's surface,
  // and the way out of it (nx, ny, nz), each the mean of those its vertices within NEAR give,
  // weighted by how near they are (falling smoothly to none at NEAR). So s and the way out change
  // smoothly as the muscles move, where the nearest vertex alone would jump from one to the next.
  softScan(fn) {
    const parts = this.parts, np = parts.length, NEAR = this.near;
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity, total = 0;
    for (const P of parts) {
      const W = P.W;
      for (let i = 0; i < W.length; i += 3) {
        const x = W[i], y = W[i + 1], z = W[i + 2];
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
      }
      total += P.n;
    }
    const nx = Math.floor((x1 - x0) / NEAR) + 1, ny = Math.floor((y1 - y0) / NEAR) + 1, nz = Math.floor((z1 - z0) / NEAR) + 1;
    const cellOf = (x, y, z) => Math.floor((x - x0) / NEAR) + nx * (Math.floor((y - y0) / NEAR) + ny * Math.floor((z - z0) / NEAR));
    const start = new Int32Array(nx * ny * nz + 1), codes = new Int32Array(total), cells = new Int32Array(total);
    let m = 0;
    for (let a = 0; a < np; a++) {
      const W = parts[a].W;
      for (let i = 0; i < parts[a].n; i++, m++) { cells[m] = cellOf(W[3 * i], W[3 * i + 1], W[3 * i + 2]); start[cells[m] + 1]++; }
    }
    for (let c = 0; c < nx * ny * nz; c++) start[c + 1] += start[c];
    const fill = start.slice(0, nx * ny * nz);
    m = 0;
    for (let a = 0; a < np; a++) for (let i = 0; i < parts[a].n; i++, m++) codes[fill[cells[m]]++] = a * 65536 + i;
    const sw = new Float64Array(np), ss = new Float64Array(np), sn = new Float64Array(3 * np), mark = new Uint8Array(np);
    const touched = [], N2 = NEAR * NEAR;
    for (let a = 0; a < np; a++) {
      const A = parts[a];
      if (A.fixed) continue;
      const W = A.W;
      for (let i = 0; i < A.n; i++) {
        const x = W[3 * i], y = W[3 * i + 1], z = W[3 * i + 2];
        const ci = Math.floor((x - x0) / NEAR), cj = Math.floor((y - y0) / NEAR), ck = Math.floor((z - z0) / NEAR);
        touched.length = 0;
        for (let w = Math.max(0, ck - 1); w <= Math.min(nz - 1, ck + 1); w++) {
          for (let v = Math.max(0, cj - 1); v <= Math.min(ny - 1, cj + 1); v++) {
            const row = nx * (v + ny * w);
            const c0 = row + Math.max(0, ci - 1), c1 = row + Math.min(nx - 1, ci + 1);
            for (let k = start[c0]; k < start[c1 + 1]; k++) {
              const code = codes[k], b = code >>> 16;
              if (b === a) continue;
              const q = code & 65535, WB = parts[b].W, NB = parts[b].N;
              const dx = x - WB[3 * q], dy = y - WB[3 * q + 1], dz = z - WB[3 * q + 2];
              const d = dx * dx + dy * dy + dz * dz;
              if (d >= N2) continue;
              const f = 1 - d / N2, g = f * f;
              if (!mark[b]) { mark[b] = 1; touched.push(b); sw[b] = 0; ss[b] = 0; sn[3 * b] = 0; sn[3 * b + 1] = 0; sn[3 * b + 2] = 0; }
              const nqx = NB[3 * q], nqy = NB[3 * q + 1], nqz = NB[3 * q + 2];
              sw[b] += g; ss[b] += g * (dx * nqx + dy * nqy + dz * nqz);
              sn[3 * b] += g * nqx; sn[3 * b + 1] += g * nqy; sn[3 * b + 2] += g * nqz;
            }
          }
        }
        for (const b of touched) {
          mark[b] = 0;
          if (sw[b] < 1e-9) continue;
          const s = ss[b] / sw[b];
          if (s >= 0) continue;
          // the way out: between the other's surface's outward normal and back into this muscle
          // (its own inward normal), steadier than either where a surface is crumpled
          const lb = Math.hypot(sn[3 * b], sn[3 * b + 1], sn[3 * b + 2]);
          if (lb < 1e-9) continue;
          const NA = A.N;
          sn[3 * b] = sn[3 * b] / lb - NA[3 * i]; sn[3 * b + 1] = sn[3 * b + 1] / lb - NA[3 * i + 1]; sn[3 * b + 2] = sn[3 * b + 2] / lb - NA[3 * i + 2];
          const l = Math.hypot(sn[3 * b], sn[3 * b + 1], sn[3 * b + 2]);
          if (l < 1e-6) continue;
          // (fades in as the first vertex of b comes within NEAR, so a push doesn't start at once)
          const k = Math.min(1, sw[b]);
          fn(a, i, b, s * k, sn[3 * b] / l, sn[3 * b + 1] / l, sn[3 * b + 2] / l);
        }
      }
    }
  }

  // Move the muscles out of the bones and each other. Runs after their deformers.
  resolve() {
    if (!this.parts.length) return;
    let key = '';
    for (const P of this.parts) key += `${P.shaper.stamp || 0},`;
    if (key === this.key) return;
    this.key = key;
    // (the ankle's: with the joint at rest nothing at all, not even the trip through world space,
    // so the muscles are exactly as their deformers, or the knee's pass, left them; the shapes
    // are new whenever the angle changes, as the deformers run again)
    if (this.idleAtRest && this.fade && this.angle() === 0) { for (const P of this.parts) P.stamp = -1; return; }
    if (this.grid && this.grid.on()) { this.useGrid(); return; }
    if (this.spin && this.spin.on()) { this.useSpun(); return; }
    if (this.twist && this.twist.on()) { this.useTwisted(); return; }
    if (this.turn && this.turn.on()) { this.useTurned(); return; }
    if (this.hold && this.held && this.heldFor === this.parts.length && this.hold.on()) { this.useHeld(); return; }
    this.pass();
  }

  // the pass itself (resolve), from the shapes as the deformers left them
  pass() {
    if (!this.ready) this.setUpRest();
    // the bones' matrices first: updating one updates the muscles hung on it, so a muscle read
    // before (as on loading, before anything is drawn) would be put back where it was not
    const bm = this.bones.map((b) => {
      b.bone.updateMatrixWorld();
      const D = b.bone.matrixWorld.clone().multiply(b.restWorldInv);
      return { D, Di: D.clone().invert(), R: new THREE.Matrix3().setFromMatrix4(D) };
    });
    // start from the shapes as the deformers left them
    for (const P of this.parts) {
      const arr = P.pos.array;
      if (P.stamp !== P.shaper.stamp) { P.raw.set(arr); P.stamp = P.shaper.stamp; } else arr.set(P.raw);
      toWorld(P);
    }
    const angle = this.angle();
    // (at the knee: none of it with the joint straight, all of it from `fade` degrees)
    const fade = this.fade ? smooth(0, this.fade, angle) : 1;
    if (fade === 0) {
      for (const P of this.parts) if (!P.fixed) toLocal(P);
      return;
    }
    if (fade < 1) for (const P of this.parts) if (!P.fixed) (P.W0 || (P.W0 = new Float32Array(P.W.length))).set(P.W);
    if (this.soft) this.reachOf(bm);
    // the creases the bend and the pushes make, smoothed away as the elbow moves, each round
    // before the pushes (so the smoothing doesn't carry a muscle back into another)
    const gate = smooth(2, 10, angle);
    const gap = this.gapMax * gate;
    for (let round = 0; round < ROUNDS; round++) {
      if (gate > 0 && this.smoothing) for (const P of this.parts) if (!P.fixed) { if (this.soft) smoothZone(P, gate); else smoothCreases(P, gate); }
      for (const P of this.parts) if (!P.fixed) { P.move.fill(0); P.give.fill(0); }
      // out of each other: where two muscles of the elbow meet each gives way by half; a fixed
      // one not at all
      for (const P of this.parts) computeNormals(P);
      // (the knee's: the calf and the back of the thigh pressed flat against each other)
      if (this.squeeze) {
        const frame = this.squeeze.frame();
        if (frame) for (const P of this.parts) if (!P.fixed && P.squeezeW) this.squeeze.apply(P.W, P.squeezeW, frame);
      }
      if (this.soft && !this.apart) { /* (the wrist's: out of the bones only) */ }
      else if (this.soft) this.softScan((a, i, b, s, nx, ny, nz) => {
        // (the knee's: out of the other muscle's surface as its nearby vertices give it, so the
        // push changes smoothly as the muscles move; each gives way by half, a fixed one not at all)
        const A = this.parts[a], B = this.parts[b];
        const k = b * 65536 + i;
        const need = (A.allow.has(k) ? A.allow.get(k) : gap) - this.tol;
        if (s >= need) return;
        // (the ankle's: how much of the way each gives, by the pair, yields(); none for a pair
        // that is left alone)
        const share = this.yields ? this.yields(A.id, B.id) : B.fixed ? 1 : 0.5;
        if (!share) return;
        const amount = (need - s) * share, M = A.move;
        M[3 * i] += amount * nx; M[3 * i + 1] += amount * ny; M[3 * i + 2] += amount * nz;
      });
      else this.scan((a, i, b, s, q) => {
        const A = this.parts[a], B = this.parts[b];
        const k = b * 65536 + i;
        // (with the elbow bent, kept a little apart, so the coarse surfaces don't cut through
        // each other between their vertices)
        // (at the knee, an overlap within the tolerance is left, hidden, so small ones along the
        // thigh as its muscles change length aren't pushed into bumps)
        const need = (A.allow.has(k) ? A.allow.get(k) : gap) - this.tol;
        if (s >= need) return;
        const NB = B.N;
        if (A.fixed) {
          // a vertex of a fixed muscle inside one that moves: the other's nearest vertex gives way,
          // by the deepest of the fixed vertices nearest it (not their sum, which would pull it
          // out to a spike where many of them crowd onto one vertex)
          if (need - s > B.give[q]) B.give[q] = need - s;
          return;
        }
        const amount = (need - s) * (B.fixed ? 1 : 0.5), M = A.move;
        M[3 * i] += amount * NB[3 * q]; M[3 * i + 1] += amount * NB[3 * q + 1]; M[3 * i + 2] += amount * NB[3 * q + 2];
      });
      for (const P of this.parts) {
        if (P.fixed) continue;
        const M = P.move, N = P.N, G = P.give;
        for (let q = 0; q < P.n; q++) {
          if (!G[q]) continue;
          M[3 * q] -= G[q] * N[3 * q]; M[3 * q + 1] -= G[q] * N[3 * q + 1]; M[3 * q + 2] -= G[q] * N[3 * q + 2];
        }
      }
      this.apply();
      // then out of bone, last, so the bones (which don't give) win
      this.outOfBone(bm);
    }
    // and once more after the last pushes, so none of them is left standing as a spike or a pit
    if (gate > 0 && this.smoothing) {
      for (const P of this.parts) if (!P.fixed) { if (this.soft) smoothZone(P, gate); else smoothCreases(P, gate, FINAL_ITERS); }
      this.outOfBone(bm);
    }
    if (fade < 1) {
      for (const P of this.parts) {
        if (P.fixed) continue;
        const W = P.W, W0 = P.W0;
        for (let i = 0; i < W.length; i++) W[i] = W0[i] + fade * (W[i] - W0[i]);
      }
    }
    for (const P of this.parts) if (!P.fixed) toLocal(P);
    if (this.hold && this.heldFor !== this.parts.length && this.hold.still()) this.keepHeld();
  }

  // (the elbow's: the pushes for the forearm turned (see turn): found with the forearm fully
  // supinated and every muscle at rest, in the world (where, but for the radius, nothing moves as
  // it turns), for the elbow's angle now)
  findTurned() {
    const rig = this.rig, pose = { ...rig.pose };
    const moving = this.parts.filter((P) => !P.fixed);
    const args = new Map(moving.map((P) => [P, P.shaper.lastArgs || [0, null, 1]]));
    const reshape = (rest) => {
      rig.humerus.updateMatrixWorld(true);
      for (const P of moving) {
        const a = args.get(P);
        if (rest) P.shaper.update(0, null, a[2]); else P.shaper.update(...a);
      }
    };
    rig.setPose({ ...pose, pron: 0 });
    reshape(true);
    this.pass();
    const turned = new Map();
    // (and where each point lay then, in each bone's rest frame: the way out of a bone it has been
    // carried into is the way it lay from that bone then, so it can't flip as the point passes
    // the middle of a thin bone; see outAlong)
    this.turnedWay = this.waysNow(moving);
    for (const P of moving) {
      const arr = P.pos.array, e = P.mesh.matrixWorld.elements, d = new Float32Array(arr.length);
      for (let i = 0; i < arr.length; i += 3) {
        const x = arr[i] - P.raw[i], y = arr[i + 1] - P.raw[i + 1], z = arr[i + 2] - P.raw[i + 2];
        d[i] = e[0] * x + e[4] * y + e[8] * z;
        d[i + 1] = e[1] * x + e[5] * y + e[9] * z;
        d[i + 2] = e[2] * x + e[6] * y + e[10] * z;
      }
      turned.set(P, d);
    }
    rig.setPose(pose);
    reshape(false);
    this.turned = turned;
    this.turnedFor = `${pose.elbow}|${this.parts.length}`;
  }

  // the deformers' shapes, with the pushes found for the forearm fully supinated, turned with it
  useTurned() {
    if (!this.turned || this.turnedFor !== `${this.rig.pose.elbow}|${this.parts.length}`) this.findTurned();
    const { axis, angle } = this.rig.forearmTurn();
    const q = new THREE.Quaternion(), v = new THREE.Vector3(), inv = new THREE.Matrix4();
    for (const P of this.parts) {
      if (P.fixed) continue;
      const arr = P.pos.array, d = this.turned.get(P);
      if (P.stamp !== P.shaper.stamp) { P.raw.set(arr); P.stamp = P.shaper.stamp; }
      if (!d) { arr.set(P.raw); continue; }
      P.mesh.updateWorldMatrix(true, false);
      const e = inv.copy(P.mesh.matrixWorld).invert().elements;
      const share = P.shaper.twist ? P.shaper.twist.share : null;
      for (let i = 0; i < P.n; i++) {
        v.set(d[3 * i], d[3 * i + 1], d[3 * i + 2]);
        const s = share ? share[i] : 0;
        if (s) v.applyQuaternion(q.setFromAxisAngle(axis, angle * s));
        arr[3 * i] = P.raw[3 * i] + e[0] * v.x + e[4] * v.y + e[8] * v.z;
        arr[3 * i + 1] = P.raw[3 * i + 1] + e[1] * v.x + e[5] * v.y + e[9] * v.z;
        arr[3 * i + 2] = P.raw[3 * i + 2] + e[2] * v.x + e[6] * v.y + e[10] * v.z;
      }
    }
    // then out of the bones: as the radius crosses over the ulna the muscles that wind with it are
    // carried into them here and there, so they are pushed out along each bone's field, by its
    // smooth gradient, the pushes spread over the surface as at the knee, so they change smoothly
    // from one degree to the next (no pushes off other muscles, which jump)
    this.outAlong(this.parts.filter((P) => !P.fixed && this.turned.get(P)), this.turnedWay);
  }

  // the muscles `moving` (their shapes in their meshes), out of the bones: each point that has
  // gone into a bone is pushed out along the way it lay from that bone when the pushes were
  // found (ways: by muscle, per bone, in the bone's rest frame), so it can't flip as it passes
  // the middle of a thin bone; spread over the surface, fading out toward the faces of the field
  outAlong(moving, ways) {
    const bm = this.bones.map((b) => {
      b.bone.updateMatrixWorld();
      const D = b.bone.matrixWorld.clone().multiply(b.restWorldInv);
      return { D, Di: D.clone().invert(), R: new THREE.Matrix3().setFromMatrix4(D) };
    });
    for (const P of moving) toWorld(P);
    const p = new THREE.Vector3(), g = new THREE.Vector3();
    for (let round = 0; round < TURN_ROUNDS; round++) {
      for (const P of moving) {
        const W = P.W, M = P.move;
        M.fill(0);
        const way = ways.get(P);
        this.bones.forEach((b, k) => {
          const { Di, R } = bm[k], clear = P.clear[k], wk = way[k];
          for (let i = 0; i < P.n; i++) {
            p.set(W[3 * i], W[3 * i + 1], W[3 * i + 2]).applyMatrix4(Di);
            const d = b.field.sample(this.mx * p.x, p.y, p.z, null);
            if (!(d < clear[i])) continue;
            g.set(wk[3 * i], wk[3 * i + 1], wk[3 * i + 2]);
            if (g.lengthSq() < 1e-12) continue;
            g.applyMatrix3(R);
            // (fading out toward the faces of the bone's field)
            const a = (clear[i] - d) * smooth(0, TURN_EDGE, b.field.inside(this.mx * p.x, p.y, p.z));
            if (a <= 0) continue;
            M[3 * i] += a * g.x; M[3 * i + 1] += a * g.y; M[3 * i + 2] += a * g.z;
          }
        });
        spread(P, true);
        for (let i = 0; i < 3 * P.n; i++) W[i] += M[i];
      }
    }
    for (const P of this.parts) if (!P.fixed) { if (moving.includes(P)) toLocal(P); else { P.pos.needsUpdate = true; P.mesh.geometry.computeVertexNormals(); } }
  }

  // each muscle's points, in each bone's rest frame: the way out of that bone (its field's smooth
  // gradient) where they lie now (for outAlong)
  waysNow(moving) {
    const bmBase = this.bones.map((b) => { b.bone.updateMatrixWorld(); return b.bone.matrixWorld.clone().multiply(b.restWorldInv).invert(); });
    const ways = new Map();
    for (const P of moving) {
      toWorld(P);
      const g = new THREE.Vector3(), q = new THREE.Vector3();
      ways.set(P, this.bones.map((b, k) => {
        const o = new Float32Array(3 * P.n);
        for (let i = 0; i < P.n; i++) {
          q.set(P.W[3 * i], P.W[3 * i + 1], P.W[3 * i + 2]).applyMatrix4(bmBase[k]);
          if (b.field.sampleSmooth(this.mx * q.x, q.y, q.z, g) === Infinity) continue;
          o[3 * i] = this.mx * g.x; o[3 * i + 1] = g.y; o[3 * i + 2] = g.z;
        }
        return o;
      }));
    }
    return ways;
  }

  // (the elbow's, and the knee's: the pushes for the arm rotated at the shoulder, or the leg at the
  // hip (see spin): found with it unrotated, every other joint as posed and every muscle at rest, in
  // the frame of the bone that turns)
  spinKey() {
    const sh = this.spin.shoulder;
    return JSON.stringify([this.unspun(sh.pose), this.rig.pose, this.spin.more ? this.spin.more() : null, this.parts.length]);
  }

  // the pose with the turns the pushes are carried through taken out (spin.key: one pose key, or
  // several)
  unspun(pose) {
    const out = { ...pose };
    for (const k of [].concat(this.spin.key)) out[k] = 0;
    return out;
  }

  // (at: the knee's angle to find them at instead of its own, for spin.grid; then they are only
  // returned, as { spun, way })
  findSpun(at = null) {
    const sh = this.spin.shoulder, bone = this.spin.bone, pose = { ...sh.pose };
    const own = at === null ? null : { ...this.rig.pose };
    const args = new Map(this.parts.map((P) => [P, P.shaper.lastArgs || [0, null, 1]]));
    const reshape = (rest) => {
      bone.updateMatrixWorld(true);
      for (const P of this.parts) {
        const a = args.get(P);
        if (rest) P.shaper.update(0, null, a[2]); else P.shaper.update(...a);
      }
    };
    sh.setPose(this.unspun(pose));
    if (own) { this.rig.setPose({ ...own, knee: at }); }
    reshape(true);
    this.pass();
    const moving = this.parts.filter((P) => !P.fixed);
    const way = this.waysNow(moving);
    bone.updateMatrixWorld();
    const Hi = new THREE.Matrix4().extractRotation(bone.matrixWorld).invert().elements;
    const spun = new Map();
    for (const P of moving) {
      const arr = P.pos.array, e = P.mesh.matrixWorld.elements, d = new Float32Array(arr.length);
      for (let i = 0; i < arr.length; i += 3) {
        const x = arr[i] - P.raw[i], y = arr[i + 1] - P.raw[i + 1], z = arr[i + 2] - P.raw[i + 2];
        const wx = e[0] * x + e[4] * y + e[8] * z, wy = e[1] * x + e[5] * y + e[9] * z, wz = e[2] * x + e[6] * y + e[10] * z;
        d[i] = Hi[0] * wx + Hi[4] * wy + Hi[8] * wz;
        d[i + 1] = Hi[1] * wx + Hi[5] * wy + Hi[9] * wz;
        d[i + 2] = Hi[2] * wx + Hi[6] * wy + Hi[10] * wz;
      }
      spun.set(P, d);
    }
    sh.setPose(pose);
    if (own) this.rig.setPose(own);
    reshape(false);
    if (own) return { spun, way };
    this.spunWay = way;
    this.spun = spun;
    this.spunFor = this.spinKey();
  }

  // (the knee's, as the thigh flexes or extends with the knee bending too (spin.grid() degrees, 0
  // for none): the pass, run at each angle of the knee, wobbles by a millimetre or two from one
  // degree to the next, as in knee flexion; so the pushes are found at the knee angles on a grid
  // that many degrees apart, kept, and blended between those about the knee's angle now, so they
  // change evenly as it bends. They still depend on the joints' angles alone.)
  gridSpun(g) {
    const k = this.rig.pose.knee, k0 = Math.floor(k / g) * g, u = (k - k0) / g;
    const base = JSON.stringify([this.unspun(this.spin.shoulder.pose), { ...this.rig.pose, knee: 0 }, this.spin.more ? this.spin.more() : null, this.parts.length]);
    if (!this.gridCache || this.gridCache.base !== base) this.gridCache = { base, nodes: new Map() };
    const node = (a) => {
      const key = a.toFixed(6);
      if (!this.gridCache.nodes.has(key)) this.gridCache.nodes.set(key, this.findSpun(a));
      return this.gridCache.nodes.get(key);
    };
    // (a Catmull-Rom spline through the four nearest, so the pushes change smoothly through each
    // grid angle as well as between them)
    const N = [node(k0 - g), node(k0), node(k0 + g), node(k0 + 2 * g)];
    const u2 = u * u, u3 = u2 * u;
    const c = [(-u3 + 2 * u2 - u) / 2, (3 * u3 - 5 * u2 + 2) / 2, (-3 * u3 + 4 * u2 + u) / 2, (u3 - u2) / 2];
    const spun = new Map(), way = new Map();
    for (const P of N[1].spun.keys()) {
      const a = N.map((n) => n.spun.get(P)), d = new Float32Array(a[1].length);
      for (let i = 0; i < d.length; i++) d[i] = c[0] * a[0][i] + c[1] * a[1][i] + c[2] * a[2][i] + c[3] * a[3][i];
      spun.set(P, d);
    }
    for (const P of N[1].way.keys()) {
      const a = N.map((n) => n.way.get(P));
      way.set(P, a[1].map((x, j) => {
        const o = new Float32Array(x.length);
        for (let i = 0; i < o.length; i++) o[i] = c[0] * a[0][j][i] + c[1] * x[i] + c[2] * a[2][j][i] + c[3] * a[3][j][i];
        return o;
      }));
    }
    this.spun = spun; this.spunWay = way;
    this.spunFor = null;
  }

  // the deformers' shapes, with the pushes found unrotated, turned with the humerus (or the femur)
  useSpun() {
    const g = this.spin.grid ? this.spin.grid() : 0;
    if (g) this.gridSpun(g);
    else if (!this.spun || this.spunFor !== this.spinKey()) this.findSpun();
    const H = this.spin.bone;
    H.updateMatrixWorld();
    const He = new THREE.Matrix4().extractRotation(H.matrixWorld).elements;
    const inv = new THREE.Matrix4();
    for (const P of this.parts) {
      if (P.fixed) continue;
      const arr = P.pos.array, d = this.spun.get(P);
      if (P.stamp !== P.shaper.stamp) { P.raw.set(arr); P.stamp = P.shaper.stamp; }
      if (!d) { arr.set(P.raw); continue; }
      P.mesh.updateWorldMatrix(true, false);
      const e = inv.copy(P.mesh.matrixWorld).invert().elements;
      for (let i = 0; i < arr.length; i += 3) {
        const x = d[i], y = d[i + 1], z = d[i + 2];
        const wx = He[0] * x + He[4] * y + He[8] * z, wy = He[1] * x + He[5] * y + He[9] * z, wz = He[2] * x + He[6] * y + He[10] * z;
        arr[i] = P.raw[i] + e[0] * wx + e[4] * wy + e[8] * wz;
        arr[i + 1] = P.raw[i + 1] + e[1] * wx + e[5] * wy + e[9] * wz;
        arr[i + 2] = P.raw[i + 2] + e[2] * wx + e[6] * wy + e[10] * wz;
      }
    }
    const moving = this.parts.filter((P) => !P.fixed && this.spun.get(P));
    // (on the grid the pushes found at the grid's angles keep the muscles out of the bones already,
    // as the shapes between change smoothly, so they aren't pushed out again: that push, run at
    // each angle, wobbled by a millimetre or two from one degree to the next)
    if (g) { for (const P of moving) { const geo = P.mesh.geometry; P.pos.needsUpdate = true; geo.computeVertexNormals(); geo.computeBoundingBox(); geo.computeBoundingSphere(); } return; }
    this.outAlong(moving, this.spunWay);
  }

  // (the hip's: the pushes at angle v of the grid (see grid), each muscle's in its own mesh's
  // frame, found with every muscle at rest; the muscles' shapes are put back as they were)
  findGrid(v) {
    const parts = this.parts.filter((P) => !P.fixed);
    const kept = this.parts.map((P) => Float32Array.from(P.pos.array));
    const saved = this.grid.at(v);
    for (const P of this.parts) {
      const a = P.shaper.lastArgs || [0, null, 1];
      P.shaper.update(0, null, a[2]);
    }
    this.pass();
    const d = new Map();
    for (const P of parts) {
      const arr = P.pos.array, o = new Float32Array(arr.length);
      for (let i = 0; i < arr.length; i++) o[i] = arr[i] - P.raw[i];
      d.set(P, o);
    }
    this.grid.back(saved);
    // (the shapes as they were, and the pass's own copy of them stale, so it takes them afresh)
    this.parts.forEach((P, k) => { P.pos.array.set(kept[k]); P.stamp = -1; });
    return d;
  }

  useGrid() {
    const g = this.grid.step, v = this.grid.value(), v0 = Math.floor(v / g) * g, u = (v - v0) / g;
    const key = JSON.stringify([this.grid.key(), this.parts.length]);
    if (!this.gridNodes || this.gridNodes.key !== key) this.gridNodes = { key, nodes: new Map() };
    const raw = (a) => {
      const k = a.toFixed(6);
      if (!this.gridNodes.nodes.has(k)) this.gridNodes.nodes.set(k, this.findGrid(a));
      return this.gridNodes.nodes.get(k);
    };
    // (grid.filter: each node is the pushes at it and half a step either way, weighted 1:2:1, as
    // the pass varies by a millimetre or two from one degree to the next where it pushes deep)
    const node = !this.grid.filter ? raw : (a) => {
      const k = `f${a.toFixed(6)}`;
      if (!this.gridNodes.nodes.has(k)) {
        const l = raw(a - g / 2), m = raw(a), r = raw(a + g / 2), out = new Map();
        for (const [P, o] of m) {
          const lo = l.get(P), ro = r.get(P), f = new Float32Array(o.length);
          for (let i = 0; i < o.length; i++) f[i] = 0.25 * lo[i] + 0.5 * o[i] + 0.25 * ro[i];
          out.set(P, f);
        }
        this.gridNodes.nodes.set(k, out);
      }
      return this.gridNodes.nodes.get(k);
    };
    const N = [node(v0 - g), node(v0), node(v0 + g), node(v0 + 2 * g)];
    const u2 = u * u, u3 = u2 * u;
    const c = [(-u3 + 2 * u2 - u) / 2, (3 * u3 - 5 * u2 + 2) / 2, (-3 * u3 + 4 * u2 + u) / 2, (u3 - u2) / 2];
    for (const P of this.parts) {
      if (P.fixed) continue;
      const arr = P.pos.array;
      if (P.stamp !== P.shaper.stamp) { P.raw.set(arr); P.stamp = P.shaper.stamp; }
      const a = N.map((n) => n.get(P));
      for (let i = 0; i < arr.length; i++) arr[i] = P.raw[i] + c[0] * a[0][i] + c[1] * a[1][i] + c[2] * a[2][i] + c[3] * a[3][i];
      const geo = P.mesh.geometry;
      P.pos.needsUpdate = true;
      geo.computeVertexNormals(); geo.computeBoundingBox(); geo.computeBoundingSphere();
    }
  }

  // (the knee's: the pushes for the leg turned about the tibia's long axis (see twist): found with
  // it unrotated, every other joint as posed and every muscle at rest, in the world (where, but for
  // the leg below the knee, nothing moves as it turns), with each point's share of the turn)
  twistKey() {
    return JSON.stringify([{ ...this.rig.pose, krot: 0 }, this.twist.more ? this.twist.more() : null, this.parts.length]);
  }

  findTwisted() {
    const leg = this.twist.leg, pose = { ...leg.pose };
    const moving = this.parts.filter((P) => !P.fixed);
    const args = new Map(moving.map((P) => [P, P.shaper.lastArgs || [0, null, 1]]));
    const reshape = (rest) => {
      leg.femur.updateMatrixWorld(true);
      for (const P of moving) {
        const a = args.get(P);
        if (rest) P.shaper.update(0, null, a[2]); else P.shaper.update(...a);
      }
    };
    // each point's share of the tibia's turn: how far its deformer turns it about the tibia's axis
    // as the leg turns medially by TWIST_PROBE from unrotated, over that angle (0 to 1)
    const worldOf = (P) => {
      P.mesh.updateWorldMatrix(true, false);
      const e = P.mesh.matrixWorld.elements, a = P.pos.array, o = new Float64Array(a.length);
      for (let i = 0; i < a.length; i += 3) {
        const x = a[i], y = a[i + 1], z = a[i + 2];
        o[i] = e[0] * x + e[4] * y + e[8] * z + e[12];
        o[i + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
        o[i + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
      }
      return o;
    };
    leg.setPose({ ...pose, krot: TWIST_PROBE });
    reshape(true);
    const probed = new Map(moving.map((P) => [P, worldOf(P)]));
    leg.setPose({ ...pose, krot: 0 });
    reshape(true);
    leg.tibia.updateMatrixWorld();
    this.twistTibia = leg.tibia.matrixWorld.clone();
    const { axis, C } = this.tibiaAxis(leg);
    const share = new Map(), r = new THREE.Vector3(), t = new THREE.Vector3(), dv = new THREE.Vector3();
    for (const P of moving) {
      const A = worldOf(P), B = probed.get(P), sh = new Float32Array(P.n);
      for (let i = 0; i < P.n; i++) {
        r.set(A[3 * i] - C.x, A[3 * i + 1] - C.y, A[3 * i + 2] - C.z);
        r.addScaledVector(axis, -r.dot(axis));
        t.crossVectors(axis, r);
        dv.set(B[3 * i] - A[3 * i], B[3 * i + 1] - A[3 * i + 1], B[3 * i + 2] - A[3 * i + 2]);
        // (the tangent's length is the distance from the axis: points on the axis hardly turn, so
        // the share there is taken against at least TWIST_NEAR)
        sh[i] = Math.min(1, Math.max(0, dv.dot(t) / (leg.sgnR * TWIST_PROBE * DEGREE * Math.max(r.lengthSq(), TWIST_NEAR * TWIST_NEAR))));
      }
      share.set(P, sh);
    }
    this.pass();
    this.twistWay = this.waysNow(moving);
    const twisted = new Map();
    for (const P of moving) {
      const arr = P.pos.array, e = P.mesh.matrixWorld.elements, d = new Float32Array(arr.length);
      for (let i = 0; i < arr.length; i += 3) {
        const x = arr[i] - P.raw[i], y = arr[i + 1] - P.raw[i + 1], z = arr[i + 2] - P.raw[i + 2];
        d[i] = e[0] * x + e[4] * y + e[8] * z;
        d[i + 1] = e[1] * x + e[5] * y + e[9] * z;
        d[i + 2] = e[2] * x + e[6] * y + e[10] * z;
      }
      twisted.set(P, d);
    }
    leg.setPose(pose);
    reshape(false);
    this.twisted = twisted;
    this.twistShare = share;
    this.twistedFor = this.twistKey();
  }

  // the tibia's long axis in the world now (unit) and a point on it
  tibiaAxis(leg) {
    leg.hinge.updateMatrixWorld();
    const axis = leg.tibAxis.clone().transformDirection(leg.hinge.matrixWorld);
    const C = new THREE.Vector3().setFromMatrixPosition(leg.rot.matrixWorld);
    return { axis, C };
  }

  // the deformers' shapes, with the pushes found with the leg unrotated, turned with it
  useTwisted() {
    if (!this.twisted || this.twistedFor !== this.twistKey()) this.findTwisted();
    const leg = this.twist.leg;
    leg.tibia.updateMatrixWorld();
    // the tibia's turn since the pushes were found (about its long axis)
    const q = new THREE.Quaternion().setFromRotationMatrix(leg.tibia.matrixWorld.clone().multiply(this.twistTibia.clone().invert()));
    if (q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w);
    const angle = 2 * Math.acos(Math.min(1, q.w));
    const axis = angle > 1e-9 ? new THREE.Vector3(q.x, q.y, q.z).normalize() : null;
    const qi = new THREE.Quaternion(), v = new THREE.Vector3(), inv = new THREE.Matrix4();
    for (const P of this.parts) {
      if (P.fixed) continue;
      const arr = P.pos.array, d = this.twisted.get(P), share = this.twistShare.get(P);
      if (P.stamp !== P.shaper.stamp) { P.raw.set(arr); P.stamp = P.shaper.stamp; }
      if (!d) { arr.set(P.raw); continue; }
      P.mesh.updateWorldMatrix(true, false);
      const e = inv.copy(P.mesh.matrixWorld).invert().elements;
      for (let i = 0; i < P.n; i++) {
        v.set(d[3 * i], d[3 * i + 1], d[3 * i + 2]);
        if (axis && share[i]) v.applyQuaternion(qi.setFromAxisAngle(axis, angle * share[i]));
        arr[3 * i] = P.raw[3 * i] + e[0] * v.x + e[4] * v.y + e[8] * v.z;
        arr[3 * i + 1] = P.raw[3 * i + 1] + e[1] * v.x + e[5] * v.y + e[9] * v.z;
        arr[3 * i + 2] = P.raw[3 * i + 2] + e[2] * v.x + e[6] * v.y + e[10] * v.z;
      }
    }
    this.outAlong(this.parts.filter((P) => !P.fixed && this.twisted.get(P)), this.twistWay);
  }

  // (the elbow's: the pushes the pass gave each muscle with the whole side at rest, in the
  // muscle's own frame, and how much of each is kept near the wrist)
  keepHeld() {
    this.held = new Map();
    this.heldFor = this.parts.length;
    for (const P of this.parts) {
      if (P.fixed) continue;
      const arr = P.pos.array, d = new Float32Array(arr.length);
      for (let i = 0; i < arr.length; i++) d[i] = arr[i] - P.raw[i];
      if (!P.keep) {
        P.keep = new Float32Array(P.n);
        for (let i = 0; i < P.n; i++) P.keep[i] = this.hold.keep(P.rest[3 * i], P.rest[3 * i + 1], P.rest[3 * i + 2]);
      }
      this.held.set(P, d);
    }
  }

  // the deformers' shapes, with the pushes kept at rest added
  useHeld() {
    const e = this.hold.ease();
    for (const P of this.parts) {
      if (P.fixed) continue;
      const arr = P.pos.array, d = this.held.get(P);
      if (P.stamp !== P.shaper.stamp) { P.raw.set(arr); P.stamp = P.shaper.stamp; }
      if (!d) { arr.set(P.raw); continue; }
      const K = P.keep;
      for (let i = 0; i < P.n; i++) {
        const w = 1 - e * (1 - K[i]);
        arr[3 * i] = P.raw[3 * i] + w * d[3 * i];
        arr[3 * i + 1] = P.raw[3 * i + 1] + w * d[3 * i + 1];
        arr[3 * i + 2] = P.raw[3 * i + 2] + w * d[3 * i + 2];
      }
      P.pos.needsUpdate = true;
      P.mesh.geometry.computeVertexNormals();
    }
  }

  // The knee's: for each muscle and bone, how much of the way out of the bone each point is pushed,
  // from how deep in it the point lies as its deformer left it (none deeper than SOFT_DEPTH[1]),
  // and the way out from there; both fixed for the whole pass, so a point can't flip between
  // staying in and coming out, or between two ways out (between two bones, or over a ridge).
  reachOf(bm) {
    const p = new THREE.Vector3();
    for (const P of this.parts) {
      if (P.fixed) continue;
      if (!P.reach) { P.reach = this.bones.map(() => new Float32Array(P.n)); P.way = this.bones.map(() => new Float32Array(3 * P.n)); }
      const g = new THREE.Vector3();
      this.bones.forEach((b, k) => {
        const { Di, R } = bm[k], r = P.reach[k], o = P.way[k], W = P.W;
        for (let i = 0; i < P.n; i++) {
          p.set(W[3 * i], W[3 * i + 1], W[3 * i + 2]).applyMatrix4(Di);
          const d = b.field.sampleSmooth(this.mx * p.x, p.y, p.z, g);
          r[i] = d === Infinity ? 0 : 1 - smooth(this.depth[0], this.depth[1], -d);
          g.x *= this.mx;
          g.applyMatrix3(R);
          o[3 * i] = g.x; o[3 * i + 1] = g.y; o[3 * i + 2] = g.z;
        }
      });
    }
  }

  // every muscle that moves, out of the bones (bm: each bone's move from rest)
  outOfBone(bm) {
    const p = new THREE.Vector3(), g = new THREE.Vector3();
    for (const P of this.parts) if (!P.fixed) P.move.fill(0);
    for (const P of this.parts) {
      if (P.fixed) continue;
      const W = P.W, M = P.move;
      this.bones.forEach((b, k) => {
        const { Di, R } = bm[k], clear = P.clear[k];
        // (the knee's: the way out is fixed for the pass (reachOf), so only the distance is read,
        // and not at all for a point left free of this bone, or one too deep in it to be pushed)
        const reach = this.soft ? P.reach[k] : null;
        for (let i = 0; i < P.n; i++) {
          if (reach && (reach[i] === 0 || clear[i] === -Infinity)) continue;
          p.set(W[3 * i], W[3 * i + 1], W[3 * i + 2]).applyMatrix4(Di);
          const d = b.field.sample(this.mx * p.x, p.y, p.z, this.soft ? null : g);
          if (!(d < clear[i])) continue;
          if (this.soft) { const o = P.way[k]; g.set(o[3 * i], o[3 * i + 1], o[3 * i + 2]); } else {
            g.x *= this.mx;
            g.applyMatrix3(R);
          }
          // (the knee's: a point far inside a bone isn't pushed, as past the middle of a thin part
          // the way out turns round; reach, from how deep it lay as its deformer left it)
          let a = (clear[i] - d) * (reach ? reach[i] : 1);
          if (this.edge) a *= smooth(0, this.edge, b.field.inside(this.mx * p.x, p.y, p.z));
          if (a === 0) continue;
          M[3 * i] += a * g.x; M[3 * i + 1] += a * g.y; M[3 * i + 2] += a * g.z;
        }
      });
    }
    this.apply();
  }
}

// (each muscle's moves, spread over its surface, applied)
ElbowContact.prototype.apply = function apply() {
  for (const P of this.parts) {
    if (P.fixed) continue;
    const W = P.W, M = P.move;
    // (nothing to spread or add where nothing moved)
    let any = false;
    for (let i = 0; i < M.length; i++) if (M[i] !== 0) { any = true; break; }
    if (!any) continue;
    spread(P, this.soft);
    for (let i = 0; i < 3 * P.n; i++) W[i] += M[i];
  }
};

// the mesh's positions into world coordinates, and back
function toWorld(P) {
  P.mesh.updateWorldMatrix(true, false);   // with its parents: a muscle just hung on its bone has none yet
  const e = P.mesh.matrixWorld.elements, a = P.pos.array, W = P.W;
  for (let i = 0; i < a.length; i += 3) {
    const x = a[i], y = a[i + 1], z = a[i + 2];
    W[i] = e[0] * x + e[4] * y + e[8] * z + e[12];
    W[i + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
    W[i + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
  }
}
function toLocal(P) {
  const e = P.mesh.matrixWorld.clone().invert().elements, a = P.pos.array, W = P.W;
  for (let i = 0; i < a.length; i += 3) {
    const x = W[i], y = W[i + 1], z = W[i + 2];
    a[i] = e[0] * x + e[4] * y + e[8] * z + e[12];
    a[i + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
    a[i + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
  }
  const geo = P.mesh.geometry;
  P.pos.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
}

// area-weighted vertex normals of the world positions
function computeNormals(P) {
  const W = P.W, N = P.N, idx = P.mesh.geometry.index.array;
  N.fill(0);
  for (let t = 0; t < idx.length; t += 3) {
    const a = 3 * idx[t], b = 3 * idx[t + 1], c = 3 * idx[t + 2];
    const ux = W[b] - W[a], uy = W[b + 1] - W[a + 1], uz = W[b + 2] - W[a + 2];
    const vx = W[c] - W[a], vy = W[c + 1] - W[a + 1], vz = W[c + 2] - W[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const k of [a, b, c]) { N[k] += nx; N[k + 1] += ny; N[k + 2] += nz; }
  }
  for (let i = 0; i < N.length; i += 3) {
    const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1;
    N[i] /= l; N[i + 1] /= l; N[i + 2] /= l;
  }
}

// each vertex's offset from the middle of its neighbours (into L, if given), and its length
function lapLengths(P, X, len, L = null) {
  const st = P.nbStart, nb = P.nb;
  for (let i = 0; i < P.n; i++) {
    const a = st[i], b = st[i + 1];
    let x = 0, y = 0, z = 0;
    for (let k = a; k < b; k++) { const j = 3 * nb[k]; x += X[j]; y += X[j + 1]; z += X[j + 2]; }
    const f = b > a ? 1 / (b - a) : 0;
    x = b > a ? x * f - X[3 * i] : 0; y = b > a ? y * f - X[3 * i + 1] : 0; z = b > a ? z * f - X[3 * i + 2] : 0;
    len[i] = Math.hypot(x, y, z);
    if (L) { L[3 * i] = x; L[3 * i + 1] = y; L[3 * i + 2] = z; }
  }
  return len;
}

// The knee's smoothing: a few passes of Taubin smoothing (a step toward the middle of the
// neighbours, then a slightly larger one away, so the surface loses its folds but not its
// volume), by how near the knee each point lies (zone) and how far the knee has bent (gate). Its
// weights don't depend on the shape, so it changes smoothly as the knee moves.
function smoothZone(P, gate) {
  const W = P.W, L = P.tmp, z = P.zone, st = P.nbStart, nb = P.nb;
  if (!z) return;
  const len = P.crease;
  for (let it = 0; it < ZONE_ITERS; it++) {
    for (const k of [ZONE_LAMBDA, ZONE_MU]) {
      lapLengths(P, W, len, L);
      for (let i = 0; i < P.n; i++) {
        const w = k * gate * z[i];
        if (!w || st[i] === st[i + 1]) continue;
        W[3 * i] += w * L[3 * i]; W[3 * i + 1] += w * L[3 * i + 1]; W[3 * i + 2] += w * L[3 * i + 2];
      }
    }
  }
}

// Smooth a muscle's new creases: where a vertex stands further from the middle of its neighbours
// than at rest (a fold the bend or a push has made), it is drawn toward that middle, by more the
// sharper the fold, and its neighbours with it. Where the surface is as smooth as at rest nothing
// moves, so the muscle keeps its shape and its bulge. gate: 0 to 1, how far it applies.
function smoothCreases(P, gate, iters = CREASE_ITERS) {
  const W = P.W, L = P.tmp, len = P.crease, w = new Float32Array(P.n), st = P.nbStart, nb = P.nb;
  for (let it = 0; it < iters; it++) {
    lapLengths(P, W, len, L);
    for (let i = 0; i < P.n; i++) {
      const excess = len[i] - CREASE_SLACK * P.restLap[i] - CREASE_FREE;
      w[i] = excess > 0 ? Math.min(1, excess / CREASE_RAMP) : 0;
    }
    // the fold's own ring of neighbours too, so it is smoothed across rather than at one vertex
    for (let i = 0; i < P.n; i++) {
      let m = w[i];
      for (let k = st[i]; k < st[i + 1]; k++) m = Math.max(m, 0.7 * w[nb[k]]);
      len[i] = m;
    }
    for (let i = 0; i < P.n; i++) {
      const k = CREASE_STEP * gate * len[i];
      if (!k) continue;
      W[3 * i] += k * L[3 * i]; W[3 * i + 1] += k * L[3 * i + 1]; W[3 * i + 2] += k * L[3 * i + 2];
    }
  }
}

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// Spread each vertex's move over its neighbours: a vertex takes the larger of its own move and
// FALLOFF of its neighbours' mean, SPREAD times.
function spread(P, soft = false) {
  const M = P.move, T = P.tmp, st = P.nbStart, nb = P.nb;
  for (let r = 0; r < SPREAD; r++) {
    T.set(M);
    for (let i = 0; i < P.n; i++) {
      const a = st[i], b = st[i + 1];
      if (a === b) continue;
      let x = 0, y = 0, z = 0;
      for (let k = a; k < b; k++) { const j = 3 * nb[k]; x += T[j]; y += T[j + 1]; z += T[j + 2]; }
      const f = FALLOFF / (b - a);
      x *= f; y *= f; z *= f;
      const own = T[3 * i] ** 2 + T[3 * i + 1] ** 2 + T[3 * i + 2] ** 2;
      if (soft) {
        // (the knee's: blended in by how much larger the neighbours' move is, so the move
        // doesn't jump from one direction to another as the two pass each other)
        const a = Math.sqrt(own), b = Math.sqrt(x * x + y * y + z * z);
        const w = b > a ? Math.min(1, (4 * (b - a)) / (b + 1e-9)) : 0;
        if (w > 0) { M[3 * i] += w * (x - T[3 * i]); M[3 * i + 1] += w * (y - T[3 * i + 1]); M[3 * i + 2] += w * (z - T[3 * i + 2]); }
      } else if (x * x + y * y + z * z > own) { M[3 * i] = x; M[3 * i + 1] = y; M[3 * i + 2] = z; }
    }
  }
}

export async function loadElbowSdf(base) {
  const [header, bytes] = await Promise.all([
    fetch(`${base}.json`).then((r) => r.json()),
    fetch(`${base}.bin`).then((r) => r.arrayBuffer()),
  ]);
  return { header, bytes };
}
