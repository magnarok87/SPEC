"""Step 2 of the avatar export: today's GLB + the full source model -> a new GLB.

python build_glb.py --base Female-lossless.glb --source source.npz --work work.npz --textures DIR --out Female-realism.glb
                    [--keep Dress,Sneakers] [--edge 6] [--bulge 0.4]

Everything SPEC uses today is kept under the same names: morphs, bones, materials and clips.
Added: right-hand and corrective shapes (CC_*), jaw and head motion (FX_*), tear line, eye occlusion,
wrinkle maps and skin maps. Listed in README.md.
"""
import argparse
import glob
import io
import json
import os

import numpy as np
from PIL import Image
from scipy.spatial import cKDTree

from glb_io import Reader, Writer

ap = argparse.ArgumentParser()
for f in ("base", "source", "work", "textures", "out"):
    ap.add_argument("--" + f, required=True)
ap.add_argument("--keep", default="", help="garments to keep besides Tapes, Underwear and Stockings")
ap.add_argument("--edge", type=float, default=6, help="split curved head edges longer than this, in mm. 0 = off")
ap.add_argument("--bulge", type=float, default=0.4, help="split body edges the curve rises more than this above, in mm")
ap.add_argument("--phone", action="store_true", help="smaller pictures: 2048 px for the head, 1024 px for the rest")
opt = ap.parse_args()

G, SRC, WORK = Reader(opt.base), np.load(opt.source), np.load(opt.work)
J = G.json
WORN = ["Tapes", "Underwear", "Stockings"] + [k for k in opt.keep.split(",") if k]
OFFSET = np.median(WORK["Body|Basis"] - SRC["Body|Basis"], 0)

# Today's names are single shapes from the source rig (measured similarity 0.999 or better)
SAME_AS = {
    "MOUTH_DuckFace": "V_Affricate", "BROW_Raise_L": "Brow_Raise_Outer_L", "BROW_Raise_R": "Brow_Raise_Outer_R",
    "BROW_Drop": "Brow_Drop_L", "Brow_Drop_R": "Brow_Drop_R", "EYE_Blink_L": "Eye_Blink_L", "EYE_Blink_R": "Eye_Blink_R",
    "EYE_Squint": "Eye_Squint_L", "EYE_Wide": "Eye_Wide_L", "Eye_Wide_R": "Eye_Wide_R", "Eyelash_Upper_Up_L": "Eyelash_Upper_Up_L",
    "Eyelash_Upper_Up_R": "Eyelash_Upper_Up_R", "Nose_Sneer_L": "Nose_Sneer_L", "Cheek_Raise_L": "Cheek_Raise_L",
    "CHEEK_Puff_L": "Cheek_Puff_L", "CHEEK_Puff_R": "Cheek_Puff_R", "MOUTH_Smile": "Mouth_Smile_Sharp_L",
    "HEAD_Mouth_Smile_R": "Mouth_Smile_Sharp_R", "MOUTH_Bite": "Mouth_Roll_In_Lower_R", "MOUTH_Up": "Mouth_Up",
    "Mouth_Shrug_Upper": "Mouth_Shrug_Upper", "MOUTH_open": "Mouth_Drop_Lower",
}
sides = lambda *names: [f"{n}_{s}" for n in names for s in "LR"]
ADDED = (
    ["Eye_Squint_R", "Cheek_Raise_R", "Nose_Sneer_R", "Mouth_Roll_In_Lower_L", "Jaw_Forward", "Jaw_L", "Jaw_R", "Mouth_Shrug_Lower",
     "Mouth_L", "Mouth_R", "Mouth_Close", "Mouth_Chin_Up", "Neck_Swallow_Up"]
    + sides("Brow_Raise_Inner", "Brow_Compress", "Eye_L_Look", "Eye_R_Look", "Mouth_Smile", "Mouth_Frown", "Mouth_Dimple",
            "Mouth_Stretch", "Mouth_Press", "Mouth_Pucker_Up", "Mouth_Pucker_Down", "Mouth_Funnel_Up", "Mouth_Funnel_Down",
            "Mouth_Roll_In_Upper", "Mouth_Up_Upper", "Mouth_Down_Lower", "Neck_Tighten", "Nose_Nostril_Dilate")
    + ["Eye_L_Look_Up", "Eye_L_Look_Down", "Eye_R_Look_Up", "Eye_R_Look_Down"]
)
TICKS = [f"HEAD_Ticks_0{i}" for i in (1, 2, 3, 4)]
HEAD_TURN = {"FX_Head_Yaw": (0, 1, 0), "FX_Head_Pitch": (1, 0, 0), "FX_Head_Roll": (0, 0, 1)}  # weight 1 = 10 degrees
EYE_TURN = {"FX_Eye_X": (0, 1, 0), "FX_Eye_Y": (-1, 0, 0)}  # weight 1 = 10 degrees
TEN = np.radians(10)

yup = lambda a: np.stack([a[..., 0], a[..., 2], -a[..., 1]], -1).astype("f8")
unit = lambda a: a / np.maximum(np.linalg.norm(a, axis=-1, keepdims=True), 1e-12)
work = lambda k: yup(WORK[k])
src = lambda k: yup(SRC[k] + OFFSET)


def rotation(axis, angle):
    x, y, z = axis
    K = np.array([[0, -z, y], [z, 0, -x], [-y, x, 0]], float)
    return np.eye(3) + np.sin(angle) * K + (1 - np.cos(angle)) * K @ K


def smooth_normals(P, T):
    n = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])
    out = np.zeros_like(P)
    for c in range(3):
        np.add.at(out, T[:, c], n)
    return unit(out)


# ---------- the body in Blender's own vertex order ----------
BASE, TRIS, TMAT = work("Body|Basis"), WORK["Body#tris"], WORK["Body#mat"]
NORM = smooth_normals(BASE, TRIS)
HEADV = np.unique(TRIS[TMAT == 0])
groups = [str(g) for g in WORK["Body#groups"]]
NECK = {"DEF-spine.004": 0.25, "DEF-spine.005": 0.6}
TORSO = ("DEF-spine", "DEF-spine.001", "DEF-spine.002", "DEF-spine.003", "DEF-shoulder", "DEF-upper", "DEF-breast", "DEF-pelvis")
FACE = {groups.index(g) for g in groups if g.startswith("DEF-") and any(k in g for k in (
    "spine.006", "jaw", "chin", "lip", "cheek", "nose", "brow", "lid", "forehead", "temple", "ear", "eye", "tongue", "teeth"))}
gi, gw = WORK["Body#gi"], WORK["Body#gw"]
share = np.where(np.isin(gi, list(FACE)), 1.0, 0.0)
for g, f in NECK.items():
    share[gi == groups.index(g)] = f
HEAD_SHARE = (share * gw).sum(1) / np.maximum(gw.sum(1), 1e-6)  # how much each vertex follows the head
SKULL = HEADV[(BASE[HEADV, 1] > 1.625) | ((BASE[HEADV, 2] < -0.02) & (BASE[HEADV, 1] > 1.55))]
head_tree = cKDTree(BASE[HEADV])
PIVOT = np.array([BASE[SKULL, 0].mean(), 1.50, 0.02])


def follow_skin(P, field, reach=0.004, k=24):
    """Moves points of another mesh the way the skin under them moves"""
    d, i = head_tree.query(P, k)
    w = np.exp(-(d**2 - d[:, :1] ** 2) / (2 * reach**2))
    w /= w.sum(1, keepdims=True)
    return (field[HEADV][i] * w[..., None]).sum(1)


class Tick:
    """A HEAD_Ticks shape split into the turn of the head and what the face does on top.

    The shape alone moves every point in a straight line, so the head shrinks on the way. Knowing the
    turn, a second shape can be made that puts the half-way pose where a turning head would be."""

    def __init__(self, key):
        target = work("Body|" + key)
        a, b = BASE[SKULL], target[SKULL]
        U, _, Vt = np.linalg.svd((a - a.mean(0)).T @ (b - b.mean(0)))
        R = Vt.T @ np.diag([1, 1, np.sign(np.linalg.det(Vt.T @ U.T))]) @ U.T
        self.angle = np.arccos(np.clip((np.trace(R) - 1) / 2, -1, 1))
        self.axis = unit(np.array([R[2, 1] - R[1, 2], R[0, 2] - R[2, 0], R[1, 0] - R[0, 1]]))
        t = b.mean(0) - R @ a.mean(0)
        self.slide = self.axis * (t @ self.axis)
        self.centre = np.linalg.lstsq(np.eye(3) - R, t - self.slide, rcond=None)[0]
        # how much of the turn each body vertex takes: 1 on the skull, falling to 0 down the neck
        steps = np.linspace(0, 1, 41)
        err = np.stack([np.linalg.norm(self.turn(BASE, s) - target, axis=1) for s in steps])
        self.share = steps[err.argmin(0)]
        self.share[SKULL] = 1
        self.target = target
        self.face = self.untwist(target, self.share) - BASE

    def turn(self, P, s):
        s = np.broadcast_to(np.asarray(s, float), P.shape[:1])[:, None]
        v, k = P - self.centre, self.axis
        c, n = np.cos(s * self.angle), np.sin(s * self.angle)
        return v * c + np.cross(np.broadcast_to(k, v.shape), v) * n + k * (v @ k)[:, None] * (1 - c) + self.centre + s * self.slide

    def untwist(self, P, s):
        s = np.broadcast_to(np.asarray(s, float), P.shape[:1])[:, None]
        v, k = P - s * self.slide - self.centre, self.axis
        c, n = np.cos(s * self.angle), -np.sin(s * self.angle)
        return v * c + np.cross(np.broadcast_to(k, v.shape), v) * n + k * (v @ k)[:, None] * (1 - c) + self.centre

    def shapes(self, P, share, face):
        full = self.turn(P + face, share) - P
        half = self.turn(P + 0.5 * face, 0.5 * np.asarray(share)) - P
        return full, half - 0.5 * full


ticks = {k: Tick(k) for k in TICKS}
for k, t in ticks.items():
    print(f"{k}: head turns {np.degrees(t.angle):.0f} degrees; without the half-way shape the head shrinks {100 * (1 - np.cos(t.angle / 2)):.0f} % on the way")


def turn_field(P, share, axis, centre):
    return np.cross(np.asarray(axis, float), P - centre) * TEN * np.asarray(share).reshape(-1, 1)


# ---------- body shapes in Blender order: name -> displacement ----------
body_new = {"CC_" + n: src("Body|" + n) - src("Body|Basis") for n in ADDED}
jaw0, jaw1, jaw5 = (src("Body@jaw_" + s) for s in ("0", "full", "half"))
keep_head = np.zeros(len(BASE), bool)
keep_head[np.unique(TRIS[(TMAT == 0) | (TMAT == 5)])] = True
body_new["FX_Jaw_Open"] = np.where(keep_head[:, None], jaw1 - jaw0, 0)
body_new["FX_Jaw_Mid"] = np.where(keep_head[:, None], (jaw5 - jaw0) - 0.5 * (jaw1 - jaw0), 0)
for k, t in ticks.items():
    body_new["FX_" + k + "_Mid"] = t.shapes(BASE, t.share, t.face)[1]
for k, axis in HEAD_TURN.items():
    body_new[k] = turn_field(BASE, HEAD_SHARE, axis, PIVOT)


def loops_of(name):
    """Every (vertex, uv) pair of a Blender mesh"""
    v, l = WORK[name + "#tris"].ravel(), WORK[name + "#loops"].ravel()
    return v, WORK[name + "#uv"][l]


def blender_index(P, UV, name="Body"):
    v, uv = loops_of(name)
    pos = work(name + "|Basis")
    tree = cKDTree(np.c_[pos[v] * 100, uv[:, 0], 1 - uv[:, 1]])
    d, i = tree.query(np.c_[P.astype("f8") * 100, UV])
    assert d.max() < 2e-3, f"{name}: vertex without a match ({d.max()})"
    return v[i]


# ---------- primitives ----------
class Prim:
    def __init__(self, material, index, pos, nor, uv, joints=None, weights=None, tangent=None):
        self.material, self.index = material, index.reshape(-1, 3).astype("u4")
        self.pos, self.nor, self.uv = pos.astype("f8"), unit(nor.astype("f8")), uv
        self.joints, self.weights, self.tangent = joints, weights, tangent
        self.shapes = {}  # name -> (position, normal)

    @staticmethod
    def read(p, names):
        a = p["attributes"]
        get = lambda k: G.accessor(a[k]) if k in a else None
        q = Prim(J["materials"][p["material"]]["name"], G.accessor(p["indices"]), get("POSITION"), get("NORMAL"), get("TEXCOORD_0"), get("JOINTS_0"), get("WEIGHTS_0"), get("TANGENT"))
        for n, t in zip(names, p.get("targets", [])):
            q.shapes[n] = (G.accessor(t["POSITION"]).astype("f8"), G.accessor(t["NORMAL"]).astype("f8"))
        return q

    def set(self, name, dp, tris=None, at=None):
        """Adds a shape from displacements in Blender order; normals follow from the moved surface"""
        base, tri, at = (self.pos, self.index, np.arange(len(self.pos))) if tris is None else (*tris, at)
        n0, n1 = smooth_normals(base, tri), smooth_normals(base + dp, tri)
        d = dp[at]
        d = np.where(np.linalg.norm(d, axis=1, keepdims=True) > 2e-6, d, 0)
        dn = (n1 - n0)[at]
        self.shapes[name] = (d, np.where(np.abs(dn).max(1, keepdims=True) > 2e-3, dn, 0))


SLIDERS = ("Chest", "Butt", "Fitness", "Fat")


def split_long_edges(p, limit, rounds=3, min_angle=np.radians(4), bulge=None):
    """Rounds off visible corners: splits long edges on curved skin and puts the new point on the curve.
    Existing points stay where they are, and open borders are left alone, so everything still fits.

    `limit` is for triangles tagged as head. Elsewhere an edge is split when the curve rises more than `bulge`
    above it, at rest or with a body slider at full. p.tag follows the triangles; p.wire the edges there were before."""
    if not hasattr(p, "tag"):
        p.tag = np.zeros(len(p.index), int)
    p.wire = np.unique(np.sort(np.concatenate([p.index[:, [0, 1]], p.index[:, [1, 2]], p.index[:, [2, 0]]]), 1), axis=0)
    names = list(p.shapes)
    for _ in range(rounds):
        _, weld = np.unique(np.round(p.pos * 1e6).astype("i8"), axis=0, return_inverse=True)
        weld = weld.ravel()
        m = weld.max() + 1
        first = np.zeros(m, "i8")
        first[weld] = np.arange(len(weld))
        def welded(a):
            s = np.zeros((m, 3)); np.add.at(s, weld, a); return s
        wn = unit(welded(p.nor))
        wp = p.pos[first]
        E = np.concatenate([p.index[:, [0, 1]], p.index[:, [1, 2]], p.index[:, [2, 0]]])
        WE = np.sort(weld[E], 1)
        ue, inv, cnt = np.unique(WE, axis=0, return_inverse=True, return_counts=True)
        inv = inv.ravel()
        a, b = ue[:, 0], ue[:, 1]
        length = np.linalg.norm(wp[a] - wp[b], axis=1)
        bend = np.arccos(np.clip((wn[a] * wn[b]).sum(1), -1, 1))
        curved = (cnt > 1) & (bend < np.radians(75))
        split = curved & (length > limit) & (bend > min_angle)
        if bulge:
            is_head = np.zeros(len(ue), bool)
            is_head[inv[np.tile(p.tag == 0, 3)]] = True
            high = length * bend / 8
            cn = np.maximum(np.bincount(weld, minlength=m), 1)[:, None]
            for n in SLIDERS:
                if n in p.shapes:
                    q, r = wp + p.shapes[n][0][first], unit(wn + welded(p.shapes[n][1]) / cn)
                    high = np.maximum(high, np.linalg.norm(q[a] - q[b], axis=1) * np.arccos(np.clip((r[a] * r[b]).sum(1), -1, 1)) / 8)
            split = np.where(is_head, split, curved & (length > 0.007) & (high > bulge))
        if not split.any():
            break
        def curve(P, N):
            mid = (P[a] + P[b]) / 2
            f = lambda q, n: -((mid - q) * n).sum(1, keepdims=True) * n
            return mid + 0.25 * (f(P[a], N[a]) + f(P[b], N[b]))
        mid0 = curve(wp, wn)
        midS = {}
        for n in names:
            dp, dn = p.shapes[n]
            cn = np.maximum(np.bincount(weld, minlength=m), 1)[:, None]
            N1 = unit(wn + welded(dn) / cn)
            midS[n] = curve(wp + dp[first], N1) - mid0
        # one new vertex per edge and per side of a texture seam
        nt = len(p.index)
        flags = split[inv].reshape(3, nt).T
        eid = inv.reshape(3, nt).T
        pairs = np.sort(E, 1)[flags.T.ravel()]
        pe = eid.T.ravel()[flags.T.ravel()]
        up, first_pair = np.unique(pairs, axis=0, return_index=True)
        pe = pe[first_pair]
        A, B, n0 = up[:, 0], up[:, 1], len(p.pos)
        lookup = {(x, y): n0 + i for i, (x, y) in enumerate(map(tuple, up.tolist()))}
        for n in names:
            dp, dn = p.shapes[n]
            p.shapes[n] = (np.r_[dp, midS[n][pe]], np.r_[dn, (dn[A] + dn[B]) / 2])
        p.pos = np.r_[p.pos, mid0[pe]]
        p.nor = np.r_[p.nor, unit(p.nor[A] + p.nor[B])]
        p.uv = np.r_[p.uv, (p.uv[A] + p.uv[B]) / 2]
        if p.tangent is not None:
            t = (p.tangent[A] + p.tangent[B]) / 2
            t[:, :3] = unit(t[:, :3]); t[:, 3] = p.tangent[A, 3]
            p.tangent = np.r_[p.tangent, t].astype("f4")
        jn, wt = [], []
        for x, y in zip(A, B):
            acc = {}
            for v in (x, y):
                for jj, ww in zip(p.joints[v], p.weights[v]):
                    acc[int(jj)] = acc.get(int(jj), 0) + float(ww)
            top = sorted(acc.items(), key=lambda q: -q[1])[:4] + [(0, 0.0)] * 4
            s = sum(q[1] for q in top[:4])
            jn.append([q[0] for q in top[:4]]); wt.append([q[1] / s for q in top[:4]])
        p.joints = np.r_[p.joints, np.array(jn, p.joints.dtype)]
        p.weights = np.r_[p.weights, np.array(wt, "f4")]
        w = [lookup.get(e) for e in map(tuple, p.wire.tolist())]
        p.wire = np.array([q for e, c in zip(p.wire.tolist(), w) for q in ([e] if c is None else [(e[0], c), (c, e[1])])])
        out, tag = [], []
        for t in range(nt):
            tag += [p.tag[max(t - 1, 0)]] * (len(out) - len(tag))  # what the triangle before became
            i0, i1, i2 = p.index[t].tolist()
            f0, f1, f2 = flags[t].tolist()  # plain booleans: numpy adds True + True to True
            key = lambda x, y: lookup[(x, y) if x < y else (y, x)]
            c = f0 + f1 + f2
            if c == 0:
                out.append((i0, i1, i2)); continue
            if c == 3:
                m0, m1, m2 = key(i0, i1), key(i1, i2), key(i2, i0)
                out += [(i0, m0, m2), (m0, i1, m1), (m2, m1, i2), (m0, m1, m2)]; continue
            while not (f0 and (c == 1 or f1)):  # turn the triangle so the split edges come first
                i0, i1, i2, f0, f1, f2 = i1, i2, i0, f1, f2, f0
            m0 = key(i0, i1)
            if c == 1:
                out += [(i0, m0, i2), (m0, i1, i2)]
            else:
                m1 = key(i1, i2)
                out += [(m0, i1, m1), (i0, m0, m1), (i0, m1, i2)]
        tag += [p.tag[nt - 1]] * (len(out) - len(tag))
        p.index, p.tag = np.array(out, "u4"), np.array(tag)
    return p


def joined(prims):
    """Several materials as one surface. Tag = which one each triangle came from."""
    n = np.cumsum([0] + [len(p.pos) for p in prims])
    cat = lambda f: np.concatenate([f(p) for p in prims])
    q = Prim("", np.concatenate([p.index + n[i] for i, p in enumerate(prims)]), cat(lambda p: p.pos), cat(lambda p: p.nor), cat(lambda p: p.uv),
             cat(lambda p: p.joints), cat(lambda p: p.weights), cat(lambda p: p.tangent) if all(p.tangent is not None for p in prims) else None)
    nothing = lambda p: (np.zeros_like(p.pos), np.zeros_like(p.pos))
    for k in dict.fromkeys(k for p in prims for k in p.shapes):
        parts = [p.shapes.get(k) or nothing(p) for p in prims]
        q.shapes[k] = tuple(np.concatenate([x[c] for x in parts]) for c in (0, 1))
    q.tag = np.concatenate([np.full(len(p.index), i) for i, p in enumerate(prims)])
    return q


def separated(q, prims):
    """The surface back to its materials, each with the shapes it had"""
    for i, p in enumerate(prims):
        t = q.index[q.tag == i]
        use, index = np.unique(t, return_inverse=True)
        new = np.full(len(q.pos), -1)
        new[use] = np.arange(len(use))
        p.index = index.reshape(-1, 3).astype("u4")
        w = new[q.wire]
        p.wire = w[(w >= 0).all(1)]
        p.pos, p.nor, p.uv, p.joints, p.weights = q.pos[use], q.nor[use], q.uv[use], q.joints[use], q.weights[use]
        p.tangent = None if q.tangent is None else q.tangent[use]
        p.shapes = {k: tuple(x[use] for x in q.shapes[k]) for k in p.shapes}


def interpolate(q, tri, bary, a):
    return (a[q.index[tri]] * bary[..., None]).sum(1)


class Skin:
    """The surface of the body, to find the nearest point on"""

    def __init__(self, q, P, samples=500000):
        self.q, self.P = q, P
        A, B, C = (P[q.index[:, k]] for k in range(3))
        self.N = unit(np.cross(B - A, C - A))
        area = np.linalg.norm(np.cross(B - A, C - A), axis=1)
        rng = np.random.default_rng(1)
        self.tri = rng.choice(len(area), samples, p=area / area.sum())
        u = rng.random((samples, 2))
        u[u.sum(1) > 1] = 1 - u[u.sum(1) > 1]
        self.X = A[self.tri] + u[:, :1] * (B - A)[self.tri] + u[:, 1:] * (C - A)[self.tri]
        self.tree = cKDTree(self.X)

    def nearest(self, G, N):
        """Triangle and place in it, on the side of the skin that faces the same way as the cloth"""
        d, i = self.tree.query(G, 48)
        d = d + 0.05 * ((self.N[self.tri[i]] * N[:, None]).sum(-1) < 0.2)
        t = self.tri[i[np.arange(len(G)), d.argmin(1)]]
        A, B, C = (self.P[self.q.index[t, k]] for k in range(3))
        e, f, g = B - A, C - A, G - A
        ee, ef, ff, ge, gf = (e * e).sum(1), (e * f).sum(1), (f * f).sum(1), (g * e).sum(1), (g * f).sum(1)
        den = np.maximum(ee * ff - ef * ef, 1e-18)
        v, w = (ff * ge - ef * gf) / den, (ee * gf - ef * ge) / den
        b = np.clip(np.stack([1 - v - w, v, w], 1), 0, 1)
        return t, b / b.sum(1, keepdims=True)


def smooth_skin(q, P):
    """Normals across material borders too"""
    _, w = np.unique(np.round(q.pos * 1e6).astype("i8"), axis=0, return_inverse=True)
    w = w.ravel()
    n = np.zeros((w.max() + 1, 3))
    t = q.index
    f = np.cross(P[t[:, 1]] - P[t[:, 0]], P[t[:, 2]] - P[t[:, 0]])
    for c in range(3):
        np.add.at(n, w[t[:, c]], f)
    return unit(n)[w]


def dress(p, before, after, gap=0.0009, evener=3, stiff=False, edge=0.005, bulge=None):
    """Fastens cloth to the skin: every point keeps its height above the same spot, whatever the body does.
    `before` is the skin the cloth was made for, `after` the rounded one. Shapes and bone weights come from the skin.
    `stiff` is for tape: each piece moves as a whole and keeps its outline."""
    if not stiff:
        split_long_edges(p, edge, min_angle=np.radians(2), bulge=bulge)
    _, w = np.unique(np.round(p.pos * 1e6).astype("i8"), axis=0, return_inverse=True)
    w = w.ravel()
    m = w.max() + 1
    first = np.zeros(m, "i8")
    first[w] = np.arange(len(w))
    G = p.pos[first]
    N = np.zeros((m, 3))
    np.add.at(N, w, p.nor)
    N = unit(N)
    e = np.unique(np.sort(np.concatenate([w[p.index[:, [0, 1]]], w[p.index[:, [1, 2]]], w[p.index[:, [2, 0]]]]), 1), axis=0)
    e = e[e[:, 0] != e[:, 1]]
    degree = np.maximum(np.bincount(e.ravel(), minlength=m), 1)[:, None]

    side = G[:, 0] > G[:, 0].mean()

    def even(a):
        if stiff:  # the nearest movement that neither bends nor stretches the piece
            a = a.copy()
            for s in (side, ~side):
                c, d = G[s] - G[s].mean(0), G[s] + a[s]
                U, _, Vt = np.linalg.svd(c.T @ (d - d.mean(0)))
                R = Vt.T @ np.diag([1, 1, np.sign(np.linalg.det(Vt.T @ U.T))]) @ U.T
                a[s] = c @ R.T + d.mean(0) - G[s]
            return a
        for _ in range(evener):
            s = np.zeros_like(a)
            np.add.at(s, e[:, 0], a[e[:, 1]])
            np.add.at(s, e[:, 1], a[e[:, 0]])
            a = 0.5 * a + 0.5 * s / degree
        return a

    def clear(P, skin, normals, height, times=6):
        """Out of the skin wherever the cloth, or the middle of one of its triangles, is too close"""
        T = w[p.index]
        for _ in range(times):
            push = np.zeros(m)
            cn = smooth_normals(P, T)
            for pts, nn, back in [(P, cn, None), (P[T].mean(1), unit(cn[T].sum(1)), T)]:
                t, b = skin.nearest(pts, nn)
                X, n = interpolate(skin.q, t, b, skin.P), unit(interpolate(skin.q, t, b, normals))
                miss = np.maximum(0, height - ((pts - X) * n).sum(1))
                if back is None:
                    push = np.maximum(push, miss)
                else:
                    for c in range(3):
                        np.maximum.at(push, back[:, c], miss)
            if push.max() < 1e-5:
                break
            t, b = skin.nearest(P, cn)
            out = unit(interpolate(skin.q, t, b, normals))
            if stiff:
                for s in (side, ~side):
                    out[s], push[s] = unit(out[s].mean(0)), push[s].max()
            P = P + out * push[:, None]
        return P

    t, b = before.nearest(G, N)
    high = np.maximum(((G - interpolate(before.q, t, b, before.P)) * unit(interpolate(before.q, t, b, smooth_skin(before.q, before.P)))).sum(1), gap)
    n0 = smooth_skin(after.q, after.P)
    t, b = after.nearest(G, N)
    X = interpolate(after.q, t, b, after.P)
    rest = G if stiff else X + unit(interpolate(after.q, t, b, n0)) * high[:, None]
    rest = clear(G + even(rest - G), after, n0, gap)  # the cloth moves evenly, or its folds would be lost
    t, b = after.nearest(rest, N)
    X, n = interpolate(after.q, t, b, after.P), unit(interpolate(after.q, t, b, n0))
    lift = ((rest - X) * n).sum(1)
    p.pos = rest[w]
    made = p.shapes  # what the garment already had
    p.shapes = {}

    def sunk(P, skin, normals):
        T = w[p.index]
        pts = P[T].mean(1)
        t, b = skin.nearest(pts, unit(smooth_normals(P, T)[T].sum(1)))
        return (((pts - interpolate(skin.q, t, b, skin.P)) * unit(interpolate(skin.q, t, b, normals))).sum(1) < 0).mean()

    for k, (d, _) in after.q.shapes.items():
        if k.startswith(("FX_", "CC_", "HEAD_", "MOUTH", "BROW", "Brow", "CHEEK")) or np.linalg.norm(interpolate(after.q, t, b, d), axis=1).max() < 1e-4:
            continue
        Q = after.P + d
        nq = smooth_skin(after.q, Q)
        goal = interpolate(after.q, t, b, Q) + unit(interpolate(after.q, t, b, nq)) * lift[:, None]
        ways, below = [rest + even(goal - rest)], Skin(after.q, Q)
        if stiff and k in made and np.abs(made[k][0]).max() > 1e-4:
            ways.append(rest + made[k][0][first])
        ways = [clear(x, below, nq, (1.5 if stiff else 1) * gap, 15) for x in ways]
        # tape keeps the shape made by hand unless it sinks into the skin. Soft cloth must follow the skin exactly,
        # or it goes wrong when two sliders are used together
        goal = ways[-1] if len(ways) == 1 or sunk(ways[-1], below, nq) <= sunk(ways[0], below, nq) + 0.002 else ways[0]
        p.set(k, goal - rest, (rest, w[p.index]), w)
    # the same bones as the skin below, the four strongest
    J4, W4 = after.q.joints[after.q.index[t]].reshape(m, -1), (after.q.weights[after.q.index[t]] * b[..., None]).reshape(m, -1)
    full = np.zeros((m, int(J4.max()) + 1))
    np.add.at(full, (np.arange(m)[:, None], J4), W4)
    top = np.argsort(-full, 1)[:, :4]
    tw = np.take_along_axis(full, top, 1)
    p.joints, p.weights = top[w].astype(p.joints.dtype), (tw / tw.sum(1, keepdims=True))[w].astype("f4")


meshes = {}  # node name -> list of Prim
names_of = lambda m: m.get("extras", {}).get("targetNames", [])
for node in J["nodes"]:
    if "mesh" not in node:
        continue
    n = node["name"]
    if n.startswith("OUTFIT-") and n[7:] not in WORN:
        continue
    m = J["meshes"][node["mesh"]]
    meshes[n] = [Prim.read(p, names_of(m)) for p in m["primitives"]]

# --- skin. The head gets its own mesh, so the body does not carry a hundred face shapes
head = [p for p in meshes["Body"] if p.material in ("HEAD", "EYELASH")]
rest = [p for p in meshes["Body"] if p not in head]
for p in head + rest:
    at = blender_index(p.pos, p.uv)
    for n, d in body_new.items():
        if p in head or np.linalg.norm(d[at], axis=1).max() > 1e-5:
            p.set(n, d, (BASE, TRIS), at)
used = {n for p in rest for n, (d, _) in p.shapes.items() if np.abs(d).max() > 1e-5}
order = [n for n in names_of(J["meshes"][0]) + list(body_new) if n in used]
zero = lambda p: (np.zeros_like(p.pos), np.zeros_like(p.pos))
for p in rest:
    p.shapes = {n: p.shapes.get(n) or zero(p) for n in order}
def open_edges(p):
    """Edges with one triangle only. Splitting must not add any: each would be a crack in the skin."""
    _, w = np.unique(np.round(p.pos * 1e6).astype("i8"), axis=0, return_inverse=True)
    t = w.ravel()[p.index]
    e = np.sort(np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]]), 1)
    return int((np.unique(e, axis=0, return_counts=True)[1] == 1).sum())


skin_parts = [head[0]] + rest  # one surface, so the borders between them are rounded alike
whole = joined(skin_parts)
old_skin, holes = Skin(whole, whole.pos.copy()), open_edges(whole)
before = [len(p.index) for p in skin_parts]
if opt.edge:
    whole = joined(skin_parts)
    split_long_edges(whole, opt.edge / 1000, bulge=opt.bulge / 1000)
    assert open_edges(whole) == holes, "splitting left cracks in the skin"
    separated(whole, skin_parts)
new_skin = Skin(whole, whole.pos)
# stockings are large and lie on smooth legs, so they need fewer points than the underwear
FIT = {"OUTFIT-Tapes": {"stiff": True}, "OUTFIT-Stockings": {"edge": 0.012, "bulge": 0.0003}}
for g in ("OUTFIT-Underwear", "OUTFIT-Stockings", "OUTFIT-Tapes"):
    for p in meshes[g]:
        k, c = len(p.index), open_edges(p)
        dress(p, old_skin, new_skin, **FIT.get(g, {}))
        assert open_edges(p) == c, "splitting left cracks in " + g
        print(g, "triangles", k, "->", len(p.index), "shapes", list(p.shapes))
    every = list(dict.fromkeys(n for p in meshes[g] for n in p.shapes))
    for p in meshes[g]:
        p.shapes = {n: p.shapes.get(n) or zero(p) for n in every}
print("triangles", {p.material: (b, len(p.index)) for b, p in zip(before, skin_parts)}, "| body keeps", len(order), "of", len(names_of(J["meshes"][0])), "shapes; head has", len(head[0].shapes))
meshes["Body"], meshes["Head"] = rest, head


# --- parts that sit on or in the head
def attach(prims, name, rigid_eyes=False):
    """Gives a part every shape that moves the skin around it"""
    source_basis = f"{name}|Basis" if f"{name}|Basis" in SRC.files else None
    for p in prims:
        at = p.at
        P = p.pos
        for shipped, cc in list(SAME_AS.items()) + [("CC_" + n, n) for n in ADDED]:
            k = f"{name}|{cc}"
            if source_basis and k in SRC.files and name in ("Eyebrows", "TearLine", "EyeOcclusion"):
                d = (src(k) - src(source_basis))[at]
                if np.linalg.norm(d, axis=1).max() > 5e-5:
                    p.set(shipped, d)
                else:
                    p.shapes.pop(shipped, None)
        if name in ("Eyebrows", "TearLine", "EyeOcclusion"):
            for k in ("Devil", "Alien", "Fat", "Male", "HEAD_Ahego"):
                p.set(k, follow_skin(P, work("Body|" + k) - BASE))
        for k, t in ticks.items():
            if name in ("Eyebrows", "TearLine", "EyeOcclusion"):
                face = follow_skin(P, t.face)
            elif k in p.shapes:
                face = t.untwist(P + p.shapes[k][0], 1) - P  # what the part did besides turning
                if rigid_eyes:  # each eyeball: keep its gaze, drop its drift out of the socket
                    for left in (P[:, 0] > PIVOT[0], P[:, 0] <= PIVOT[0]):
                        if not left.any():
                            continue
                        a, b = P[left], (P + face)[left]
                        drift = (b.min(0) + b.max(0) - a.min(0) - a.max(0)) / 2
                        face[left] -= drift
            else:
                face = 0 * P
            full, mid = t.shapes(P, np.ones(len(P)), face)
            p.set(k, full)
            p.set("FX_" + k + "_Mid", mid)
        for k, axis in HEAD_TURN.items():
            p.set(k, turn_field(P, np.ones(len(P)), axis, PIVOT))
    every = list(dict.fromkeys(n for p in prims for n in p.shapes))
    for p in prims:
        p.shapes = {n: p.shapes.get(n) or zero(p) for n in every}
    return prims


for node, name in (("Eyebrows", "Eyebrows"), ("Eye", "Eye"), ("Teeth", "Teeth"), ("Tongue", "Tongue")):
    for p in meshes[node]:
        p.at = blender_index(p.pos, p.uv, name)
    attach(meshes[node], name, rigid_eyes=name == "Eye")
for p in meshes["Eye"]:
    left = (p.pos[:, 0] > PIVOT[0])[:, None]
    allp = np.concatenate([q.pos for q in meshes["Eye"]])
    mid = lambda s: (allp[s].min(0) + allp[s].max(0)) / 2
    centre = np.where(left, mid(allp[:, 0] > PIVOT[0]), mid(allp[:, 0] <= PIVOT[0]))
    for k, axis in EYE_TURN.items():
        p.set(k, np.cross(np.asarray(axis, float), p.pos - centre) * TEN)
chin = HEADV[(np.abs(BASE[HEADV, 0] - PIVOT[0]) < 0.012) & (BASE[HEADV, 1] < 1.483) & (BASE[HEADV, 1] > 1.463) & (BASE[HEADV, 2] > 0.05)]
for name in ("Teeth", "Tongue"):
    a, b, h = (src(f"{name}@jaw_{s}") for s in ("0", "full", "half"))
    for p in meshes[name]:
        p.set("FX_Jaw_Open", (b - a)[p.at])
        p.set("FX_Jaw_Mid", (h - a - 0.5 * (b - a))[p.at])
        lower = name == "Tongue" or p.material == "Std_Lower_Teeth"
        for k in ("Jaw_Forward", "Jaw_L", "Jaw_R"):
            p.set("CC_" + k, np.ones((len(p.pos), 1)) * body_new["CC_" + k][chin].mean(0) * lower)
for p in meshes["Tongue"]:
    p.set("CC_Tongue_Out", (src("Tongue|Tongue_Out") - src("Tongue|Basis"))[p.at])

# ---------- skeleton: only what moves something ----------
skin = J["skins"][0]
jname = [J["nodes"][i]["name"] for i in skin["joints"]]
inverse = G.accessor(skin["inverseBindMatrices"])
used = {int(x) for ps in meshes.values() for p in ps for x in np.unique(p.joints[p.weights > 0])}
parent = {c: i for i, n in enumerate(J["nodes"]) for c in n.get("children", [])}
WIGGLE = ("breastL", "breastR", "ORG-spine.003", "but_left", "but_right", "torso")
used |= {jname.index(n) for n in jname if n in WIGGLE}
joints = sorted(used)
remap = np.zeros(len(jname), "i4")
remap[joints] = np.arange(len(joints))
keep_nodes = set()
for k in joints:
    i = skin["joints"][k]
    while i is not None and i not in keep_nodes:
        keep_nodes.add(i)
        i = parent.get(i)


def source_part(name, bone="DEF-spine.006", smooth=True, basis=None):
    """A mesh that today's GLB does not have, from the source model"""
    v, l = SRC[name + "#tris"], SRC[name + "#loops"]
    pos = src(basis or (name + "|Basis" if name + "|Basis" in SRC.files else name + "#verts"))
    out = []
    for m in np.unique(SRC[name + "#mat"]):
        sel = SRC[name + "#mat"] == m
        uv = SRC[name + "#uv"][l[sel].ravel()]
        key = np.c_[v[sel].ravel(), np.round(uv * 1e5)].astype("i8")
        u, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
        at = u[:, 0]
        nor = smooth_normals(pos, v)[at]
        uvs = uv[first].copy(); uvs[:, 1] = 1 - uvs[:, 1]
        p = Prim(str(SRC[name + "#materials"][m]), inv.ravel(), pos[at], nor, uvs.astype("f4"))
        p.at = at
        if bone:
            p.joints = np.zeros((len(at), 4), "i4"); p.joints[:, 0] = jname.index(bone)
            p.weights = np.zeros((len(at), 4), "f4"); p.weights[:, 0] = 1
        out.append(p)
    return out


for part in ("EyeOcclusion", "TearLine"):
    ps = attach(source_part(part), part)
    # both eyes in one draw call
    a, b = ps
    n = len(a.pos)
    a.index = np.r_[a.index, b.index + n]
    a.pos, a.nor, a.uv = np.r_[a.pos, b.pos], np.r_[a.nor, b.nor], np.r_[a.uv, b.uv]
    a.joints, a.weights = np.r_[a.joints, b.joints], np.r_[a.weights, b.weights]
    a.shapes = {k: tuple(np.r_[x, y] for x, y in zip(a.shapes[k], b.shapes[k])) for k in a.shapes}
    a.material = part
    meshes[part] = [a]

# ---------- write ----------
W = Writer()
O = W.json
O["extensionsUsed"] = [e for e in J.get("extensionsUsed", [])]
materials, textures, images, samplers = [], {}, {}, []
O["samplers"] = J.get("samplers", [{}])


def fit(im, name):
    """The size a phone screen can show"""
    limit = 2048 if "Head" in name else 1024
    scale = limit / max(im.size)
    return im.resize([round(x * scale) for x in im.size], Image.LANCZOS) if opt.phone and scale < 1 else im


def add_texture(i):
    if i not in textures:
        t = json.loads(json.dumps(J["textures"][i]))
        def img(k):
            if k not in images:
                im = J["images"][k]
                data, kind, name = G.view(im["bufferView"]), im["mimeType"], im.get("name", "")
                if opt.phone:
                    whole = Image.open(io.BytesIO(data))
                    small = fit(whole, name)
                    f = io.BytesIO()
                    small.save(f, "WEBP", quality=95, method=6, exact=True)
                    data, kind = f.getvalue(), "image/webp"
                images[k] = W.image(data, kind, name)
            return images[k]
        if "source" in t and opt.phone:
            t.setdefault("extensions", {}).setdefault("EXT_texture_webp", {"source": t.pop("source")})
            t.pop("source", None)
        if "source" in t:
            t["source"] = img(t["source"])
        for e in t.get("extensions", {}).values():
            e["source"] = img(e["source"])
        O.setdefault("textures", []).append(t)
        textures[i] = len(O["textures"]) - 1
    return textures[i]


def add_material(name):
    if name not in materials:
        m = next((x for x in J["materials"] if x["name"] == name), None)
        m = json.loads(json.dumps(m)) if m else {"name": name, "alphaMode": "BLEND", "pbrMetallicRoughness": {"baseColorFactor": [0, 0, 0, 0], "metallicFactor": 0, "roughnessFactor": 0.1}}
        def walk(o):
            for k, v in o.items():
                if isinstance(v, dict):
                    if k.endswith("Texture"):
                        v["index"] = add_texture(v["index"])
                    walk(v)
        walk(m)
        materials.append(name)
        O.setdefault("materials", []).append(m)
    return materials.index(name)


def new_texture(im, name, lossless=True, quality=95):
    f = io.BytesIO()
    if opt.phone:
        im, lossless = fit(im, "Head" if name == "Skin_Wrinkles" else name), False
    im.save(f, "WEBP", lossless=lossless, quality=100 if lossless else quality, method=6, exact=True)
    k = W.image(f.getvalue(), "image/webp", name)
    O.setdefault("textures", []).append({"sampler": 0, "extensions": {"EXT_texture_webp": {"source": k}}})
    print(f"  {name}: {im.size[0]} px, {len(f.getvalue()) / 1e6:.2f} MB")
    return len(O["textures"]) - 1


def write_mesh(W, name, prims):
    out = {"name": name, "primitives": []}
    shapes = list(prims[0].shapes)
    for p in prims:
        a = {"POSITION": W.accessor(p.pos.astype("f4"), "VEC3", True, target=34962), "NORMAL": W.accessor(p.nor.astype("f4"), "VEC3", target=34962),
             "TEXCOORD_0": W.accessor(p.uv.astype("f4"), "VEC2", target=34962)}
        if p.tangent is not None:
            a["TANGENT"] = W.accessor(p.tangent.astype("f4"), "VEC4", target=34962)
        if p.joints is not None:
            a["JOINTS_0"] = W.accessor(np.where(p.weights > 0, remap[p.joints], 0).astype("u1" if len(joints) < 256 else "u2"), "VEC4", target=34962)
            a["WEIGHTS_0"] = W.accessor(p.weights.astype("f4"), "VEC4", target=34962)
        it = "u2" if len(p.pos) < 65535 else "u4"
        index, extra = p.index, {}
        if hasattr(p, "wire") and len(p.wire):
            # The wireframe shows the edges there were before splitting. They lie last, as triangles without area:
            # invisible on the skin, lines in the wireframe.
            extra = {"extras": {"wireStart": int(index.size)}}
            index = np.r_[index, p.wire[:, [0, 1, 1]].astype("u4")]
        q = {"attributes": a, "indices": W.accessor(index.ravel().astype(it), "SCALAR", target=34963), "material": add_material(p.material), **extra}
        if shapes:
            q["targets"] = [{"POSITION": W.delta(p.shapes[s][0], 16), "NORMAL": W.delta(p.shapes[s][1], 8)} for s in shapes]
        out["primitives"].append(q)
    if shapes:
        out["extras"] = {"targetNames": shapes}
    return out


order = sorted(keep_nodes)
new_id = {o: i for i, o in enumerate(order)}
O["nodes"] = []
for o in order:
    n = {k: v for k, v in J["nodes"][o].items() if k not in ("children", "mesh", "skin")}
    c = [new_id[x] for x in J["nodes"][o].get("children", []) if x in new_id]
    if c:
        n["children"] = c
    O["nodes"].append(n)
O["skins"] = [{"joints": [new_id[skin["joints"][k]] for k in joints], "inverseBindMatrices": W.accessor(inverse[joints], "MAT4")}]
if "skeleton" in skin and skin["skeleton"] in new_id:
    O["skins"][0]["skeleton"] = new_id[skin["skeleton"]]
O["meshes"] = []
holder = new_id[next(i for i, n in enumerate(J["nodes"]) if n.get("name") == "TTC_1_Character")]
for name, prims in meshes.items():
    O["meshes"].append(write_mesh(W, name, prims))
    O["nodes"].append({"name": name, "mesh": len(O["meshes"]) - 1, "skin": 0})
    O["nodes"][holder].setdefault("children", []).append(len(O["nodes"]) - 1)

O["animations"] = []
for a in J["animations"]:
    s, c = [], []
    for ch in a["channels"]:
        if ch["target"]["node"] not in new_id:
            continue
        q = a["samplers"][ch["sampler"]]
        s.append({"input": W.accessor(G.accessor(q["input"]), "SCALAR", True), "output": W.accessor(G.accessor(q["output"]), J["accessors"][q["output"]]["type"]), "interpolation": q.get("interpolation", "LINEAR")})
        c.append({"sampler": len(s) - 1, "target": {"node": new_id[ch["target"]["node"]], "path": ch["target"]["path"]}})
    O["animations"].append({"name": a["name"], "samplers": s, "channels": c})

# ---------- skin maps from the source ----------
find = lambda n: glob.glob(os.path.join(glob.escape(opt.textures), "**", n), recursive=True)[0]
arr = lambda n, mode="RGB", size=2048: np.asarray(Image.open(find(n)).convert(mode).resize((size, size), Image.LANCZOS) if Image.open(find(n)).size[0] != size else Image.open(find(n)).convert(mode)).astype("f4")
pic = lambda a: Image.fromarray(np.clip(np.round(a), 0, 255).astype("u1"))
print("skin maps")
n0, d0 = arr("Std_Skin_Head_Normal.png"), arr("Std_Skin_Head_Diffuse.jpg")
# strength of light in the folds, compared at a coarser scale so that JPEG noise does not get in
soft = lambda a: np.asarray(Image.fromarray(a).resize((1024, 1024), Image.BOX).resize((2048, 2048), Image.BICUBIC))
lum = lambda a: soft(a @ np.array([0.3, 0.6, 0.1], "f4"))
extra = {}
# The folds only touch the middle of the texture, so the three sets fit side by side in one image
X0, X1, Y0, Y1 = 448, 1600, 344, 1880
ramp = lambda n: np.clip(np.minimum(np.arange(n), np.arange(n)[::-1]) / 24, 0, 1)
fade = (ramp(Y1 - Y0)[:, None] * ramp(X1 - X0)[None])[..., None]
tiles = []
for i in (1, 2, 3):
    n, d = arr(f"Std_Skin_Head_Wrinkle_Normal{i}.png"), arr(f"Std_Skin_Head_Wrinkle_Diffuse{i}.png")
    dn = n[..., :2] - n0[..., :2]
    dn[np.abs(dn) <= 2] = 0
    ratio = lum(d) / np.maximum(lum(d0), 8)
    ratio[np.abs(ratio - 1) < 0.03] = 1
    flat = np.array([128, 128, 204], "f4")
    tile = np.dstack([128 + dn / 2, 255 * np.clip(ratio / 1.25, 0, 1)])[Y0:Y1, X0:X1]
    tiles.append(flat + (tile - flat) * fade)
extra["wrinkle"] = new_texture(pic(np.hstack(tiles)), "Skin_Wrinkles")
extra["wrinkleArea"] = [v / 2048 for v in (X0, Y0, X1, Y1)]
thin, ao, spec = arr("Std_Skin_Head_TransMap.png", "L"), arr("Std_Skin_Head_ao.jpg", "L"), arr("Std_Skin_Head_SpecMask.jpg", "L")
extra["skin"] = new_texture(pic(np.dstack([thin, ao, spec])), "Skin_Thin_AO_Spec", False)
m = np.asarray(Image.open(find("Std_Nails_MicroN.png")))
extra["micro"] = new_texture(Image.fromarray(m[..., :3].astype("u1")).resize((1024, 1024), Image.LANCZOS), "Skin_Micro_Normal", False)
extra["sclera"] = new_texture(Image.open(find("Std_Cornea_L_Sclera.jpg")).convert("RGB"), "Eye_Sclera", False, 97)

O["scenes"] = [{"name": "Scene", "nodes": [holder], "extras": {"specTextures": extra}}]
O["scene"] = 0
used_ext = json.dumps(O)
O["extensionsUsed"] = sorted({e for e in ("KHR_materials_specular", "EXT_texture_webp") if e in used_ext} | {"KHR_mesh_quantization"})
O["extensionsRequired"] = ["KHR_mesh_quantization"]
size = W.save(opt.out)
print(f"{opt.out}: {size / 1e6:.1f} MB (today {os.path.getsize(opt.base) / 1e6:.1f} MB), nodes {len(O['nodes'])} (was {len(J['nodes'])}), joints {len(joints)} (was {len(jname)})")
