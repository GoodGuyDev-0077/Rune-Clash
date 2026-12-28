"""The underdrawing: the game's own mages, posed like src/scene/mage.ts poses them, drawn into plain layers (depth, normal, colour, piece ...) that ink.py draws over.

  mage(id, pose=stance or name, at, turn, ...) -> Mesh      Mesh + Mesh joins      snap(mesh, camera, W, H) -> layers
Stance keys are those of mage.ts: hips pelvis chest head left palm grip staff feet float; anything left out comes from the mage's own idle."""
import io, json, os, struct, functools
import numpy as np, cv2
from fast import raster, spread, shadow_map, lit_by
MODELS = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../public/models/')
HIPS, CHEST, HEAD, ARM, FOREARM, THIGH, SHIN, FOOT, HAND, STAFF, CRYSTAL, EYES = 0, 1, 2, 3, 5, 7, 9, 11, 13, 14, 15, 16
UA, LA, TL, SL, HIPS_Y, CHEST_Y, HEAD_Y = .26, .25, .43, .4, .98, 1.14, 1.52
V = lambda *a: np.array(a, float)
unit = lambda v: v / (np.linalg.norm(v, axis=-1, keepdims=True) + 1e-12)
def euler(x=0, y=0, z=0):
    cx, sx, cy, sy, cz, sz = np.cos(x), np.sin(x), np.cos(y), np.sin(y), np.cos(z), np.sin(z)
    return np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]]) @ np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]]) @ np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]])
def aim(along, bend):
    y = -unit(along); z = unit(bend - y * bend.dot(y)); return np.stack([np.cross(y, z), y, z], 1)
SHOULDER = [V(s * .165, 1.405 - CHEST_Y, 0) for s in (1, -1)]; HIP = [V(s * .08, .93 - HIPS_Y, 0) for s in (1, -1)]
def rest():
    R, P = np.tile(np.eye(3), (17, 1, 1)), np.zeros((17, 3)); P[HIPS], P[CHEST] = V(0, HIPS_Y, 0), V(0, CHEST_Y, 0)
    for i, s in enumerate((1, -1)):
        q = aim(V(s * .64, -.77, 0), V(0, 0, -1)); R[ARM + i] = R[FOREARM + i] = q; P[ARM + i] = V(0, CHEST_Y, 0) + SHOULDER[i]; P[FOREARM + i] = P[ARM + i] + q @ V(0, -UA, 0)
        P[THIGH + i] = V(s * .08, .93, 0); P[SHIN + i] = V(s * .08, .93 - TL, 0)
    return R, P
REST = dict(hips=[0, .955, 0], pelvis=[0, -.3, .05], chest=[.02, -.2, -.04], head=[.02, 0, 0], left=[.33, .93, .12], palm=[2.6, .9, 0], grip=[-.34, .94, .2], staff=[.06, 0, .08], feet=[[.12, .1, .14, 0, .15], [-.13, .1, -.13, 0, -.6]], float=0)
POSES = dict(idle={}, cast=dict(hips=[0, 1, -.04], pelvis=[-.08, -.4, 0], chest=[-.12, -.45, 0], head=[.04, 0, .03], left=[.34, 1.3, .4], palm=[-.1, 0, -.08], grip=[-.42, 1.2, .02], staff=[-.22, 0, .32], feet=[[.08, .13, .04, .5, .1], [-.08, .24, -.2, .95, -.2]], float=.2),
  strike=dict(hips=[0, .74, .27], pelvis=[.3, -.75, 0], chest=[.36, -1, 0], head=[.05, 0, .04], left=[.05, 1.31, .93], palm=[-.05, 0, 0], grip=[-.4, 1.02, -.2], staff=[-.95, 0, .25], feet=[[.07, .1, .62, 0, 0], [-.12, .17, -.34, .75, -.4]]))
def bones(p):
    R, P = np.tile(np.eye(3), (17, 1, 1)), np.zeros((17, 3)); g = {k: np.array(v, float) if k != 'feet' else v for k, v in p.items()}
    P[HIPS] = g['hips']; R[HIPS], R[CHEST], R[HEAD] = euler(*g['pelvis']), euler(*g['chest']), euler(*g['head'])
    P[CHEST] = P[HIPS] + R[HIPS] @ V(0, CHEST_Y - HIPS_Y, 0); P[HEAD] = P[CHEST] + R[CHEST] @ V(0, HEAD_Y - CHEST_Y, 0); P[EYES], R[EYES] = P[HEAD] + R[HEAD] @ V(0, .158, 0), R[HEAD]
    R[HAND], R[STAFF], P[STAFF] = euler(*g['palm']), euler(*g['staff']), g['grip']
    def reach(a, b, la, lb, frm, to, bend):
        d = to - frm; span = min(max(np.linalg.norm(d), abs(la - lb) + .02), la + lb - .002); d = unit(d); to = frm + d * span; bend = unit(bend - d * bend.dot(d))
        lean = (la * la + span * span - lb * lb) / (2 * la * span); j = frm + d * la * lean + bend * la * np.sqrt(max(0, 1 - lean * lean))
        R[a], R[b], P[a], P[b] = aim(j - frm, bend), aim(to - j, bend), frm, j; return to
    for i, s in enumerate((1, -1)):
        frm = P[CHEST] + R[CHEST] @ SHOULDER[i]; hold = R[STAFF] @ V(-.035, 0, -.055); want = g['left'] if i == 0 else P[STAFF] + hold
        to = reach(ARM + i, FOREARM + i, UA, LA, frm, want, np.array(g.get('elbow%d' % i, [s * .55, -.65, -.6]), float))
        if i == 0: P[HAND] = to
        else: P[STAFF] = to - hold
        f = g['feet'][i]; to = reach(THIGH + i, SHIN + i, TL, SL, P[HIPS] + R[HIPS] @ HIP[i], V(*f[:3]), V(np.sin(f[4]) * .6, 0, 1)); P[FOOT + i], R[FOOT + i] = to, euler(f[3], f[4], 0)
    P[CRYSTAL], R[CRYSTAL] = P[STAFF] + R[STAFF] @ V(0, 1, 0), R[STAFF]
    return R, P

class Mesh:
    """pos, nrm, tri; col (0-1, as on the screen); glow 0/1; piece: which part it is drawn as; own: the place on the resting figure; bone; who: which object."""
    def __init__(s, **k): s.__dict__.update(k)
    def __add__(a, b):
        out = {k: np.concatenate([getattr(a, k), getattr(b, k)]) for k in ('pos', 'nrm', 'col', 'glow', 'own', 'bone')}
        out['piece'] = np.concatenate([a.piece, b.piece + a.piece.max() + 1]); out['who'] = np.concatenate([a.who, b.who + a.who.max() + 1]); out['tri'] = np.concatenate([a.tri, b.tri + len(a.pos)]); return Mesh(**out)
def shape(pos, tri, col=(.8, .8, .8), glow=0, nrm=None):
    """Any other mesh: pages, stones, steps."""
    pos = np.asarray(pos, float); tri = np.asarray(tri, int); n = len(pos)
    if nrm is None:
        f = np.cross(pos[tri[:, 1]] - pos[tri[:, 0]], pos[tri[:, 2]] - pos[tri[:, 0]]); nrm = np.zeros_like(pos)
        for k in range(3): np.add.at(nrm, tri[:, k], f)
        nrm = unit(nrm)
    z = np.zeros(n, int); return Mesh(pos=pos, nrm=nrm, tri=tri, col=np.broadcast_to(np.asarray(col, float), (n, 3)).copy(), glow=np.full(n, glow, float), piece=z, own=pos.copy(), bone=z - 1, who=z.copy())
def flat_shape(pos, tri, **k): tri = np.asarray(tri); return shape(np.asarray(pos)[tri].reshape(-1, 3), np.arange(tri.size).reshape(-1, 3), **k)

@functools.lru_cache(None)
def load(id):
    from scipy.sparse import coo_matrix; from scipy.sparse.csgraph import connected_components
    b = open(MODELS + id + '.glb', 'rb').read(); n = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + n]); base = 28 + n
    def acc(i):
        a = j['accessors'][i]; v = j['bufferViews'][a['bufferView']]; t = {5126: '<f4', 5121: 'u1', 5123: '<u2', 5125: '<u4'}[a['componentType']]; c = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[a['type']]
        o = base + v.get('byteOffset', 0) + a.get('byteOffset', 0); w = np.dtype(t).itemsize * c; st = v.get('byteStride', w)
        d = np.lib.stride_tricks.as_strided(np.frombuffer(b, 'u1', st * (a['count'] - 1) + w, o), (a['count'], w), (st, 1)).copy().view(t).reshape(a['count'], c)
        return d.astype(float) / np.iinfo(t).max if a.get('normalized') else d
    im = j['bufferViews'][j['images'][0]['bufferView']]; o = base + im.get('byteOffset', 0); tex = cv2.imdecode(np.frombuffer(b, 'u1', im['byteLength'], o), 1)[..., ::-1].astype(np.float32) / 255
    out = dict(extra=j['scenes'][0].get('extras', {}), tex=tex); parts = []; at = 0
    for m in j['meshes']:
        p = m['primitives'][0]; A = p['attributes']; pos = acc(A['POSITION']).astype(float); nv = len(pos); col = acc(A['COLOR_0']).astype(float); col = col / 255 if col.max() > 1.01 else col
        w = acc(A['WEIGHTS_0']).astype(float); parts.append(dict(pos=pos, nrm=acc(A['NORMAL']).astype(float), col=col[:, :3], uv=acc(A['TEXCOORD_0']).astype(float) if 'TEXCOORD_0' in A else np.full((nv, 2), -1.), joints=acc(A['JOINTS_0']).astype(int), w=w / w.sum(1, keepdims=True),
            sway=acc(A['_SWAY'])[:, 0].astype(float) if '_SWAY' in A else np.zeros(nv), glow=np.full(nv, float(m['name'] == 'light')), tri=acc(p['indices']).astype(int).reshape(-1, 3) + at)); at += nv
    d = {k: np.concatenate([p[k] for p in parts]) for k in parts[0]}
    if d['uv'].max() > 2: d['uv'] = np.where(d['uv'] < 0, -1, d['uv'] / 65535)
    _, same = np.unique(np.round(d['pos'], 4), axis=0, return_inverse=True); same = same.ravel(); t = d['tri']; e = np.concatenate([t[:, :2], t[:, 1:]])
    d['piece'] = connected_components(coo_matrix((np.ones(len(e)), (same[e[:, 0]], same[e[:, 1]]))), directed=False)[1][same] if len(e) else same
    return out | d

def mage(id, pose='idle', at=(0, 0, 0), turn=0, scale=1, tilt=(0, 0, 0), wind=None, eyes=False, hide=()):
    """wind: function(places, sway, along) -> shift for the loose cloth, or a vector. tilt: leans the whole figure about its hips. hide: bones to leave out."""
    m = load(id); stance = REST | m['extra'].get('idle', {}) | (POSES[pose] if isinstance(pose, str) else pose); R, P = bones(stance); R0, P0 = rest()
    M = np.einsum('bij,bkj->bik', R, R0); T = P - np.einsum('bij,bj->bi', M, P0); J, W = m['joints'], m['w']
    pos = np.einsum('vb,vbi->vi', W, np.einsum('vbij,vj->vbi', M[J], m['pos']) + T[J]); nrm = unit(np.einsum('vb,vbi->vi', W, np.einsum('vbij,vj->vbi', M[J], m['nrm'])))
    k = scale * m['extra'].get('scale', 1); Q = euler(0, np.radians(turn)) @ euler(*tilt); c = V(0, 1, 0); base = pos.copy()
    pos = (Q @ ((pos + V(0, stance.get('float', 0), 0)) - c).T).T + c; pos = pos * k; nrm = (Q @ nrm.T).T; pos += V(*at); tri = m['tri']
    if wind is not None: # the cloth bends, so its normals have to be found again
        pos = pos + (wind(pos, m['sway'], base) if callable(wind) else np.outer(m['sway'], np.array(wind, float)))
        f = np.cross(pos[tri[:, 1]] - pos[tri[:, 0]], pos[tri[:, 2]] - pos[tri[:, 0]]); _, s = np.unique(np.round(m['pos'], 4), axis=0, return_inverse=True); s = s.ravel(); a = np.zeros((s.max() + 1, 3)); side = np.sign((f * nrm[tri[:, 0]]).sum(1, keepdims=True)); side[side == 0] = 1
        for i in range(3): np.add.at(a, s[tri[:, i]], f)
        n2 = unit(a[s]); flip = np.sign((n2 * nrm).sum(1, keepdims=True)); flip[flip == 0] = 1; mix = np.clip(m['sway'] * 4, 0, 1)[:, None]; nrm = unit(nrm * (1 - mix) + n2 * flip * mix)
    main = J[np.arange(len(J)), W.argmax(1)]; keep = np.ones(len(tri), bool); tb = main[tri[:, 0]]
    if not eyes: keep &= tb != EYES
    for h in hide: keep &= tb != h
    out = Mesh(pos=pos, nrm=nrm, tri=tri[keep], col=m['col'], glow=m['glow'], piece=m['piece'], own=m['pos'], bone=main, who=np.zeros(len(pos), int)); out.tint, out.uv, out.tex = m['col'], m['uv'], m['tex']
    out.P = (Q @ ((P + V(0, stance.get('float', 0), 0)) - c).T).T * k + c * k + V(*at); out.head = (Q @ R[HEAD]); return out

class Camera:
    def __init__(s, eye, at, fov, roll=0, shift=(0, 0)):
        s.eye = V(*eye); f = unit(V(*at) - s.eye); r = unit(np.cross(f, V(0, 1, 0))); u = np.cross(r, f); a = np.radians(roll); s.R = np.stack([r * np.cos(a) + u * np.sin(a), u * np.cos(a) - r * np.sin(a), -f]); s.k = 1 / np.tan(np.radians(fov) / 2); s.shift = shift
    def see(s, p, W, H):
        """fov is the upright angle. Returns x, y in pixels and the distance."""
        q = (np.asarray(p, float) - s.eye) @ s.R.T; z = -q[..., 2]; zz = np.maximum(z, .02); return np.stack([W * (.5 + s.shift[0]) + q[..., 0] / zz * s.k * H / 2, H * (.5 + s.shift[1]) - q[..., 1] / zz * s.k * H / 2, z], -1)

def bilinear(tex, p):
    h, w = tex.shape[:2]; x, y = np.clip(p[:, 0], 0, w - 1.001), np.clip(p[:, 1], 0, h - 1.001); i, j = x.astype(int), y.astype(int); fx, fy = (x - i)[:, None], (y - j)[:, None]
    return tex[j, i] * (1 - fx) * (1 - fy) + tex[j, i + 1] * fx * (1 - fy) + tex[j + 1, i] * (1 - fx) * fy + tex[j + 1, i + 1] * fx * fy


def snap(m, cam, W, H, suns=(), ao=20):
    """What the camera sees, in layers. suns: directions towards lights; lit[i] is 0 where something stands in that light. veil: the upper face, always in shadow, as in the game."""
    f32 = lambda a: np.ascontiguousarray(a, np.float32); q = cam.see(m.pos, W, H); depth, idx, ba = raster(q[:, :2], q[:, 2], m.tri, W, H, .05); mask = idx >= 0
    def lay(v): out = np.zeros((H, W, v.shape[1]), np.float32); spread(idx, ba, m.tri, f32(v), out); return out
    tint, uv = getattr(m, 'tint', m.col), getattr(m, 'uv', np.full((len(m.pos), 2), -1.)); sheets, sheet = (m.sheets, m.sheet) if hasattr(m, 'sheets') else ([getattr(m, 'tex', None)], np.zeros(len(m.pos), int))
    L = dict(mask=mask, depth=depth, P=lay(m.pos), glow=lay(m.glow[:, None])[..., 0], cam=cam); first = np.where(mask, m.tri[idx, 0], 0)
    for k in ('piece', 'bone', 'who'): L[k] = np.where(mask, getattr(m, k)[first], -9).astype(np.int32)
    o = lay(m.own); L['veil'] = (L['bone'] == HEAD) & (o[..., 2] > .03) & (np.abs(o[..., 0]) < .15) & (o[..., 1] < .28) & (o[..., 1] > np.abs(o[..., 0]) * .18 + .122); del o
    n = lay(m.nrm); n /= np.linalg.norm(n, axis=2, keepdims=True) + 1e-9; e = f32(cam.eye) - L['P']; e /= np.linalg.norm(e, axis=2, keepdims=True) + 1e-9; f = (n * e).sum(2); n[f < 0] *= -1; L['N'], L['face'] = n, np.abs(f); del e, f
    c = np.clip(lay(tint), 0, 1) ** (1 / 2.2); u = lay(uv)
    for i, tex in enumerate(sheets):
        k = mask & (sheet[first] == i) & (u[..., 0] >= 0)
        if tex is not None and k.any(): c[k] *= bilinear(tex, u[k] * (tex.shape[1], tex.shape[0]) - .5)
    L['col'] = c.astype(np.float32); del u, first, ba, idx
    def shade(d, S, mk, P, N, out, weigh):
        d = unit(V(*d)); r = unit(np.cross(d, V(.1, 1, .13))); R = np.stack([r, np.cross(d, r)]); p = m.pos @ R.T; lo, hi = np.percentile(p, .2, 0), np.percentile(p, 99.8, 0); k = S / max(hi - lo); z = -(m.pos @ d); s0 = z.min()
        lit_by(mk, P, N, f32(R), f32(lo), float(k), f32(d), float(s0), shadow_map((p - lo) * k, z - s0, m.tri, S), .012 if S > 800 else .03, out, weigh)
    L['lit'] = []
    for d in suns: out = np.zeros((H, W, 1), np.float32); shade(d, 1600, mask, L['P'], L['N'], out, False); L['lit'].append(out[..., 0])
    rng = np.random.default_rng(3); half = np.zeros(mask[::3, ::3].shape + (2,), np.float32); a = [np.ascontiguousarray(k[::3, ::3]) for k in (mask, L['P'], L['N'])]
    for _ in range(ao): shade(unit(rng.normal(size=3) + V(0, .5, 0)), 360, *a, half, True)
    L['ao'] = cv2.resize((half[..., 0] + .5) / (half[..., 1] + .5), (W, H)); return L

def join(*ms):
    """Join, keeping each one's painted sheet."""
    out = ms[0]; tint, uv, sheets, sheet = [], [], [], []
    for i, m in enumerate(ms):
        if i: out = out + m
        n = len(m.pos)
        if hasattr(m, 'sheets'): tint.append(m.tint); uv.append(m.uv); sheet.append(m.sheet + len(sheets)); sheets += m.sheets
        else: tint.append(getattr(m, 'tint', m.col)); uv.append(getattr(m, 'uv', np.full((n, 2), -1.))); sheet.append(np.full(n, len(sheets))); sheets.append(getattr(m, 'tex', None))
    out = Mesh(**{k: getattr(out, k) for k in ('pos', 'nrm', 'tri', 'col', 'glow', 'piece', 'own', 'bone', 'who')}); out.tint, out.uv, out.sheets, out.sheet = np.concatenate(tint), np.concatenate(uv), sheets, np.concatenate(sheet); return out
