"""The ten pictures. python scenes.py <id> wide|tall [out.webp]      Z=.75 is the approved look, CLAY=1 Z=.4 shows the pose only."""
import os, sys, time
from rig import *; from ink import *
R = np.random.default_rng
def grid(W, H): return np.meshgrid(np.arange(W, dtype=np.float32), np.arange(H, dtype=np.float32))
def ramp(t, colours):
    """Colours along 0-1."""
    k = np.linspace(0, 1, len(colours)); return np.stack([np.interp(t, k, [c[i] for c in map(rgb, colours)]) for i in range(3)], -1).astype(np.float32)
def swirl(W, H, at, pull=.25, wild=.8, seed=1):
    """An angle field that turns around a point."""
    x, y = grid(W, H); return np.arctan2(y - at[1], x - at[0]) + np.pi / 2 - pull + (noise((H, W), 420 * Z, seed, 3) - .5) * wild
def gust(to, wave=.35, seed=0, flutter=5., hold=1.5):
    """Wind for cloth: throws the loose ends towards `to` (metres), with folds that run through them."""
    to = np.array(to, float); side = unit(np.cross(to, V(0, 1, .2)))
    def f(p, sway, own):
        s = np.clip(sway, 0, 1) ** hold; a = own @ V(3, 5, 4) * flutter / 5 + seed; return np.outer(s, to) + np.outer(s * np.sin(a), side) * wave * np.linalg.norm(to) + np.outer(s * np.sin(a * 1.7 + 1), V(0, 1, 0)) * wave * .5 * np.linalg.norm(to)
    return f
def writing(seed, w=96, h=128, paper=(1, .93, .78), ink=(.2, .12, .2), lines=9):
    """A page of the book: scribbled lines that nobody can read."""
    r = R(seed); s = np.ones((h * 2, w * 2, 3), np.float32) * np.array(paper, np.float32) * (.9 + .12 * noise((h * 2, w * 2), 60, seed)[..., None])
    for i in range(lines):
        y = h * 2 * (.12 + .78 * i / lines); x = w * .24; end = w * 2 * (.6 + .3 * r.random())
        while x < end: k = 5 + 16 * r.random(); q = np.stack([np.linspace(x, x + k, 8), y + r.normal(size=8) * 4], 1).astype(int); cv2.polylines(s, [q.reshape(-1, 1, 2)], False, tuple(map(float, ink)), 2, cv2.LINE_AA); x += k + 6
    s[:3] = s[-3:] = np.array(ink); s[:, :3] = s[:, -3:] = np.array(ink); return s
def leaves(places, seed=0, size=.3, bend=.5, sheets=4, **k):
    """Loose pages in the air: places n x 3, or n x 4 with a size each."""
    r = R(seed); places = np.asarray(places, float); ms = []; pos, tri, uv, sh = [], [], [], []; g = np.linspace(-.5, .5, 7); n = 0
    for i, p in enumerate(places):
        s = size * (p[3] if len(p) > 3 else 1) * (.8 + .5 * r.random()); Q = euler(*(r.random(3) * 6.28)); a, b = np.meshgrid(g, g); q = np.stack([a * .75, b, bend * (r.random() + .3) * np.sin(a * 3 + r.random() * 3) * .3 + bend * (r.normal()) * b * b * .8], -1).reshape(-1, 3) * s; q[r.integers(0, 49)] *= .85; pos.append((Q @ q.T).T + p[:3]); uv.append(np.stack([a + .5, b + .5], -1).reshape(-1, 2))
        f = [[y * 7 + x, y * 7 + x + 1, y * 7 + x + 7] for y in range(6) for x in range(6)] + [[y * 7 + x + 1, y * 7 + x + 8, y * 7 + x + 7] for y in range(6) for x in range(6)]; tri.append(np.array(f) + n); sh.append(np.full(49, r.integers(0, sheets))); n += 49
    m = shape(np.concatenate(pos), np.concatenate(tri), (1, 1, 1)); m.piece = np.repeat(np.arange(len(places)), 49); m.uv = np.concatenate(uv); m.tint = m.col; m.sheets = [writing(seed * 10 + i, **k) for i in range(sheets)]; m.sheet = np.concatenate(sh); return m
def block(size, at, turn=(0, 0, 0), chip=.06, seed=0, col=(.6, .6, .65), cuts=2):
    """A hewn stone with broken corners."""
    r = R(seed); n = cuts + 1; vs, ts = [], []; size = np.array(size, float); cache = {}
    def jit(p):
        key = tuple(np.round(p, 3)); 
        if key not in cache: edge = (np.abs(np.abs(p) - .5) < .01).sum(); cache[key] = p + r.normal(size=3) * chip * (.35 if edge < 2 else 1) * np.array([1, 1, 1]) * min(size) / size - (np.sign(p) * chip * r.random() * 1.6 * (edge == 3)) * min(size) / size
        return cache[key]
    for ax in range(3):
        for sg in (-.5, .5):
            for i in range(cuts):
                for j in range(cuts):
                    q = []
                    for a, b in ((0, 0), (1, 0), (1, 1), (0, 1)): p = np.zeros(3); p[ax] = sg; p[(ax + 1) % 3] = -.5 + (i + a) / cuts; p[(ax + 2) % 3] = -.5 + (j + b) / cuts; q.append(jit(p) * size)
                    k = len(vs); vs += q; ts += [[k, k + 1, k + 2], [k, k + 2, k + 3]]
    p = (euler(*turn) @ np.array(vs).T).T + np.array(at, float); return flat_shape(p, ts, col=col)
def pile(blocks):
    m = blocks[0]
    for b in blocks[1:]: m = m + b
    m.piece = m.who.copy(); m.who = np.zeros_like(m.who); return m
def only(m, keep):
    """The same mesh with some of its triangles. keep: true or false per point."""
    out = Mesh(**m.__dict__); out.tri = m.tri[keep[m.tri[:, 0]]]; return out
def wings(m):
    """The Last Page's nine leaves: the parts that lie wholly behind its back."""
    z = np.full(m.piece.max() + 1, -9.); np.maximum.at(z, m.piece, m.own[:, 2]); return (z[m.piece] < -.2) & (m.bone == CHEST) & (m.own[:, 1] > .7)
def moon(c, s, at, radius, colours, seed=1):
    """A disc of light with a brushed rim, colours from the rim to the middle."""
    if CLAY: cv2.circle(c, tuple(int(v) for v in at), int(radius * Z), tuple(map(float, rgb(colours[-1]))), -1); return
    X, Y = grid(s.W, s.H); a = np.arctan2(Y - at[1], X - at[0]); d = np.hypot(X - at[0], Y - at[1]) / (radius * Z) + (noise((s.H, s.W), 90 * Z, seed, 3) - .5) * .05; k = blur((d < 1).astype(np.float32), .8); pic = ramp(np.clip(1.05 - d, 0, 1), colours); c += (pic - c) * k[..., None]
    for z, n in ((34, 1.2), (16, .7)): brushwork(c, pic, a + np.pi / 2 + (noise((s.H, s.W), 200 * Z, seed + 1, 2) - .5), z, n, 6, .4, .25, .05, clip=k, seed=seed + z)
class Shot:
    def __init__(s, wide): s.wide = wide; s.w, s.h = (1920, 1080) if wide else (1080, 1920); s.W, s.H = int(s.w * Z), int(s.h * Z); s.t = time.time()
    def say(s, what): print(f'{time.time() - s.t:.0f}s {what}', flush=True)
    def to(s, x, y): return np.array([x * s.W, y * s.H])
    def see(s, cam, p): return cam.see(np.asarray(p, float), s.W, s.H)
FIRE = [rgb('#5a0f14'), rgb('#c22f16'), rgb('#ff7a1c'), rgb('#ffc24a'), rgb('#fff1c0')]

def ninth(s):
    W, H = s.W, s.H; r = R(9); X, Y = grid(W, H)
    cam = Camera((.5, .3, 3.7), (.12, 1.75, 0), 52, 5, (-.07, -.02)) if s.wide else Camera((.45, .3, 4.3), (.1, 2.3, 0), 60, 4, (-.03, -.13))
    hero = mage('player', dict(hips=[0, .93, 0], pelvis=[.02, .1, .04], chest=[-.14, .3, -.03], head=[-.2, .55, .04], left=[.5, 1.0, .15], palm=[.2, .4, -1.4], grip=[-.44, 1.62, .02], staff=[.05, 0, .2], feet=[[.2, .1, .2, 0, .35], [-.2, .1, -.2, .1, -.6]]), turn=180, wind=gust((.55, .22, .3), .35, 1))
    page = mage('page', dict(hips=[0, 1, 0], pelvis=[.12, .0, 0], chest=[.28, .1, .02], head=[.5, .1, .06], left=[.55, 1.3, .5], palm=[.5, .2, -.5], grip=[-.55, 1.15, .3], staff=[.05, 0, .16]), at=(-3.0, -3.2, -9) if s.wide else (-1.3, -2.6, -10.5), turn=20, scale=6.3)
    # behind: a sky torn open around the hood
    hood = s.see(cam, page.P[HEAD] + V(0, 1, 0))[:2]; d = np.hypot((X - hood[0]) / W, (Y - hood[1]) / W); n = noise((H, W), 520 * Z, 4, 5); v = np.clip(1 - d * 1.75 + (n - .5) * .55, 0, 1) * np.clip(1.15 - Y / H * .55, 0, 1); sky = ramp(v, ['#05070d', '#071219', '#0d2a31', '#1d5552', '#5c9a5e', '#c8dc84'])
    c = sky.copy(); ang = swirl(W, H, hood, .35, .7, 2)
    for z, k in ((90, 1.6), (42, 1.5), (20, .8)): brushwork(c, sky, ang, z, k, 8, .35, .3, .05, seed=z)
    s.say('sky')
    far = []
    for i in range(90): a, q = r.random() * 6.28, 3.5 + 9 * r.random() ** .7; far.append((2.3 + np.cos(a) * q * 1.3, 5 + np.sin(a) * q, -12 - 6 * r.random(), 2 + 1.5 * r.random()))
    L = snap(leaves(far, 3, .34), cam, W, H, ao=0); figure(c, L, [dict(dir=(-.3, .6, .6), c=(.42, .55, .45), cut=.35, tint=.5), dict(dir=(-.5, -.2, -.6), c=(.7, .85, .45), cut=.5, tint=.6)], ink=(.02, .06, .08), line=.6, comb=0, cross=0, veil=False)
    s.say('far pages')
    sun = (-.55, .35, .75); L = snap(page, cam, W, H, suns=[sun]); mist = 1 - .8 * step(.62, 1.02, Y / H + (n - .5) * .25)
    figure(c, L, [dict(dir=(.8, .5, -.35), c=(.42, .8, .62), cut=.22, tint=.45, gain=1.), dict(dir=sun, lit=0, c=(.95, .84, .62), cut=.4, gain=.95, tint=.15)], ink=(.018, .035, .055), shade=(.05, .1, .1), line=1.1, comb=1.2, glow=(.72, 1, .25), keep=mist)
    s.say('page')
    crystal = s.see(cam, hero.P[CRYSTAL])[:2]; light_up(c, crystal, (1, .5, .14), 330, .6)
    floor = pile([block((1.1 + r.random() * .8, .34, .9 + .5 * r.random()), (x * 1.15 + r.normal() * .1, -.17 - .16 * abs(z) * (z < -1) + r.normal() * .03, z * .95), (r.normal() * .04, r.normal() * .1, r.normal() * .05), seed=i, col=(.42, .45, .55)) for i, (x, z) in enumerate((x, z) for z in range(-4, 2) for x in range(-5, 6))])
    hot = hero.P[CRYSTAL]; L = snap(floor, cam, W, H, suns=[(.2, 1, .1)]); figure(c, L, [dict(dir=(.5, .5, -.6), c=(.3, .62, .55), cut=.3, tint=.6, gain=.8), dict(at=hot, reach=4.5, c=(1.2, .62, .25), cut=.3, tint=.6)], ink=INK, line=1.1, veil=False)
    s.say('floor')
    k = (W * .3) if s.wide else H * .22; path = crystal + np.array([(.02, .02), (.18, -.14), (.42, -.1), (.68, -.24), (.8, -.55), (.6, -.8)]) * k
    blaze(c, path, [26, 60, 80, 62, 34, 12], 60, FIRE, 3, 1.1, .34, rim=(.09, .02, .05)); splatter(c, crystal + (k * .4, -k * .1), FIRE[2], 90, k * .5, 4, 5); splatter(c, crystal + (k * .4, -k * .1), FIRE[4], 50, k * .45, 2.4, 6)
    L = snap(hero, cam, W, H, suns=[(.8, .9, .8)]); figure(c, L, [dict(dir=(-.8, .3, -.45), rim=.9, c=(.6, 1., .5), cut=.2, tint=.5, wash=.75), dict(dir=(.8, .9, .8), lit=0, c=(1.15, .72, .5), cut=.36, gain=1.1), dict(at=hot + V(.1, .0, .5), reach=2.6, fall=.5, c=(1.35, .9, .5), cut=.42, gain=1.3, wash=.12)], base=lambda k: k ** .72, ink=INK, line=1.25, glow=(1, .9, .6))
    blaze(c, crystal + np.array([(-.1, .16), (-.05, .02), (.03, -.1), (.16, -.24)]) * k, [14, 26, 20, 6], 16, FIRE[1:], 8, .9, .5, rim=None); light_up(c, crystal, (1, .62, .22), 150, .8)
    s.say('hero')
    return c[:, ::-1].copy()

def heaven(c, s, at, colours, seed=1, spin=.35, reach=1.75, wild=.55, sizes=((90, 1.6), (42, 1.5), (20, .8)), down=.55, angle=None):
    """A painted storm around a point: colours from the far dark to the light behind the head."""
    X, Y = grid(s.W, s.H); m = max(s.W, s.H); d = np.hypot(X - at[0], Y - at[1]) / m; n = noise((s.H, s.W), 520 * Z, seed + 4, 5); pic = ramp(np.clip(1 - d * reach + (n - .5) * wild, 0, 1) * np.clip(1.15 - Y / s.H * down, 0, 1), colours); c[:] = pic; ang = swirl(s.W, s.H, at, spin, .7, seed + 2) if angle is None else angle
    for z, k in sizes: brushwork(c, pic, ang, z, k, 8, .35, .3, .05, seed=seed + z)
    s.say('background'); return n
def draw(c, s, m, cam, lights, suns=(), ao=16, **k): L = snap(m, cam, s.W, s.H, suns=suns, ao=ao); t = figure(c, L, lights, **k); s.say('drawn'); return L, t
def dusk(c, s, colour, top=.62, strength=.85, seed=3, left=0.):
    """Darkness that rises from the ground (and from the left), with a brushed border: the quiet place for words."""
    X, Y = grid(s.W, s.H); n = (noise((s.H, s.W), 300 * Z, seed, 4) - .5) * .3; k = np.maximum(step(top, 1.05, Y / s.H + n), step(left, left - .45, X / s.W + n) if left else 0) * strength; c += (np.asarray(colour, np.float32) - c) * k[..., None]
def tube(path, radius, col, sides=8, piece=0):
    """A bone, a branch, a cable: round a path, thinner at its ends when radius is a list."""
    p = curve(path, 30); n = len(p); w = np.interp(np.linspace(0, 1, n), np.linspace(0, 1, np.size(radius)), np.ravel(radius)); t = unit(np.gradient(p, axis=0)); a = unit(np.cross(t, V(.3, .2, 1))); b = np.cross(t, a); g = np.linspace(0, 2 * np.pi, sides, endpoint=False); pos = (p[:, None] + (a[:, None] * np.cos(g)[None, :, None] + b[:, None] * np.sin(g)[None, :, None]) * w[:, None, None]).reshape(-1, 3)
    return shape(pos, [[i * sides + j, i * sides + (j + 1) % sides, (i + 1) * sides + j] for i in range(n - 1) for j in range(sides)] + [[i * sides + (j + 1) % sides, (i + 1) * sides + (j + 1) % sides, (i + 1) * sides + j] for i in range(n - 1) for j in range(sides)], col)
def bits(s, c, at, reach, n, colours, size=5, seed=1, front=False):
    """Sparks, drops or flakes in the air, small ones mostly."""
    r = R(seed); it = []
    for _ in range(n): a, d = r.random() * 6.28, reach * Z * r.random() ** .6; p = np.array(at) + np.array([np.cos(a), np.sin(a)]) * d; z = size * Z * r.random() ** 4 + .7; v = np.array([np.cos(a + 1.4), np.sin(a + 1.4)]) * z * (1.2 + 2 * r.random()); it.append(dict(p=np.stack([p - v, p, p + v]), w=np.array([.2, z * .6, .2]), c=colours[r.integers(len(colours))]))
    strokes(c, it, seed=seed)

def isaura(s):
    W, H = s.W, s.H; r = R(3); wide = s.wide
    cam = Camera((.35, .75, 2.15), (.05, 1.35, 0), 58, 6, (.1, .03)) if wide else Camera((.3, .7, 2.75), (.05, 1.4, 0), 60, 5, (.0, -.06))
    pose = dict(hips=[0, .92, .1], pelvis=[.12, .35, .05], chest=[.22, .5, .06], head=[.42, .18, -.12], left=[.3, 1.42, .66], palm=[-.25, .1, .25], grip=[-.5, 1.3, -.1], staff=[-.5, 0, .45], feet=[[.16, .1, .4, 0, .1], [-.16, .16, -.35, .7, -.4]], float=.12)
    m = mage('isaura', pose, turn=6, wind=gust((-.35, .45, -.35), .5, 2)); head = s.see(cam, m.P[HEAD] + V(0, .15, 0))[:2]; palm = s.see(cam, m.P[HAND] + V(0, .1, .05))[:2]; k = H * .5 if wide else W * .55
    heaven(c := np.zeros((H, W, 3), np.float32), s, head, ['#0b0508', '#1c080d', '#4d0f16', '#a32618', '#e8671f', '#ffc65a'], 3, .5, 1.9 if wide else 1.6)
    # eight who went before her stand in the smoke
    ghosts = [mage(('player', 'friend', 'pip', 'quill')[i % 4], dict(chest=[.12, 0, 0], head=[.35, 0, .1 * (-1) ** i], left=[.25, .85, .1], grip=[-.2, .85, .1]), at=(x, .05 + .1 * (i % 3), -2.6 - .5 * (i % 2)), turn=r.normal() * 25, hide=(STAFF, CRYSTAL)) for i, x in enumerate(np.linspace(-3.9, 2.9, 8) if wide else np.linspace(-1.9, 2.1, 8))]
    L = snap(join(*ghosts), cam, W, H, ao=0); fade = np.clip(noise((H, W), 60 * Z, 8, 4, .6) * 2.2 - .2, 0, 1) * (1 - .8 * step(.55, .95, grid(W, H)[1] / H)); figure(c, L, [dict(dir=(.5, .2, -.6), rim=.9, c=(1, .45, .15), cut=.3, wash=.9)], ink=(.05, .012, .022), line=.6, comb=0, cross=0, keep=fade, glow=(.5, .15, .05)); s.say('ghosts')
    back = s.see(cam, m.P[CHEST])[:2]
    for sg, sd in ((1, 1), (-1, 2)):
        p = back + np.array([(0, .15), (.35 * sg, -.1), (.75 * sg, -.42), (.95 * sg, -.95), (.7 * sg, -1.45)]) * k; blaze(c, p, [40, 85, 95, 55, 16], 60, FIRE, sd, 1.2, .38, rim=(.08, .01, .03))
        p = back + np.array([(0, .3), (.45 * sg, .2), (1. * sg, -.05), (1.45 * sg, -.45)]) * k; blaze(c, p, [30, 58, 50, 12], 34, FIRE, sd + 4, 1.2, .38, rim=(.08, .01, .03))
    if wide: dusk(c, s, (.045, .015, .025), .72, .9, 4, .3)
    else: dusk(c, s, (.045, .015, .025), .74, .9, 4)
    draw(c, s, m, cam, [dict(dir=(-.8, .35, -.5), rim=.8, c=(1, .55, .2), cut=.2), dict(dir=(.8, .3, -.5), rim=.7, c=(1, .8, .4), cut=.25), dict(dir=(.55, .25, .7), lit=0, c=(1.15, .86, .72), cut=.42, gain=1.05)], [(.55, .25, .7)], ink=(.04, .012, .03), line=1.35, comb=1.2, glow=(1, .93, .66))
    for i in range(3): a = i * 2.1 + .4; q = np.array([(np.cos(a + t) * (.12 + .11 * t), np.sin(a + t) * (.07 + .07 * t) - .03 * t) for t in np.linspace(0, 3.3, 7)]) * k * 1.1 + palm; blaze(c, q, [8, 26, 22, 5], 12, FIRE[1:], 20 + i, .7, .5, rim=(.12, .02, .03))
    light_up(c, palm, (1, .6, .25), 170, .55); bits(s, c, head, 900, 260, FIRE[2:], 9, 4); return c

def page(s):
    W, H = s.W, s.H; r = R(5); wide = s.wide; X, Y = grid(W, H)
    cam = Camera((.4, .55, 5.6), (.2, 3.3, -4), 54, -4, (.1, .0)) if wide else Camera((.3, .55, 6.2), (.1, 3.5, -4), 62, -3, (0, -.04))
    m = mage('page', dict(hips=[0, 1, .05], pelvis=[.2, .05, 0], chest=[.46, .1, .02], head=[.72, .05, .1], left=[.56, 1.12, .62], palm=[1.1, .1, -.3], grip=[-.6, 1.25, .25], staff=[-.05, 0, .3]), at=(.2, -2.6, -4), turn=2, scale=4.4, wind=gust((.3, .2, -.4), .5, 4)); head = s.see(cam, m.P[HEAD] + (m.head @ V(0, .8, 0)))[:2]
    c = np.zeros((H, W, 3), np.float32); heaven(c, s, head, ['#030507', '#061110', '#0c2821', '#1b5236', '#5f9a3a', '#dcec92'], 5, .3, 2.1 if wide else 1.75, .5)
    def storm(n, near, far, z, size, seed):
        out = []; q0 = R(seed)
        for _ in range(n): a, q = q0.random() * 6.28, near + (far - near) * q0.random(); out.append((.2 + np.cos(a) * q * 1.4, 4.6 + np.sin(a) * q, z + 1.5 * q0.random(), size * (.35 + 1.3 * q0.random() ** 2)))
        return leaves(out, seed, .5)
    draw(c, s, storm(110, 4.2, 10, -9, 2.4, 6), cam, [dict(dir=(.5, .3, .6), c=(.3, .46, .34), cut=.4, tint=.6), dict(dir=(-.2, -.5, .5), c=(.62, .85, .36), cut=.55, tint=.6)], ao=0, ink=(.015, .05, .04), line=.6, comb=0, cross=0, veil=False)
    w = wings(m); draw(c, s, only(m, w), cam, [dict(dir=(.4, .6, .5), c=(.36, .5, .36), cut=.36, tint=.5), dict(dir=(-.5, -.1, .4), c=(.55, .72, .4), cut=.5, tint=.45)], ao=8, ink=(.014, .045, .04), line=1., comb=.7, cross=.3, glow=(.55, .85, .2)); moon(c, s, head, 215, ['#6fae3c', '#b9dc62', '#edf5ae', '#fdfde0'], 5); light_up(c, head, (.55, .8, .25), 520, .6)
    if wide: dusk(c, s, (.01, .022, .024), .78, .85, 4, .3)
    sun = (-.6, .4, .65); L, t = draw(c, s, only(m, ~w), cam, [dict(dir=(.85, .1, -.3), rim=.85, c=(.55, .95, .3), cut=.22), dict(dir=(-.8, .3, -.4), rim=.7, c=(.9, 1, .6), cut=.25), dict(dir=sun, lit=0, c=(1.08, .98, .76), cut=.42, tint=.05)], [sun], ink=(.01, .018, .028), line=1.25, comb=1., cross=.6, glow=(.72, 1, .2), keep=1 - .9 * step(.72, 1.0, Y / H + (noise((H, W), 260 * Z, 3, 3) - .5) * .25))
    # ink runs out of the empty hood
    chin = s.see(cam, m.P[HEAD] + (m.head @ V(0, .3, .8)))[:2]; u = (H if wide else W) * .1; it = []
    for x, y, ln, wd in ((-.42, -.1, 1.5, 3.4), (.1, .1, 3.9, 6.5), (.24, -.35, 2.1, 2.6), (.55, .0, 1.1, 3.)):
        p = curve([(chin[0] + x * u, chin[1] + y * u), (chin[0] + x * u * 1.15, chin[1] + ln * .4 * u), (chin[0] + (x * 1.0 + .06) * u, chin[1] + ln * u)], 26); q = wd * Z * (.45 + .55 * np.abs(np.sin(np.linspace(.4, 2.9, len(p)) * (1 + ln)))) * np.linspace(1, .6, len(p)); q[-4:] = wd * Z * np.array([.8, 1.15, 1.2, .7]); it += [dict(p=p, w=q + 1.8 * Z, c=(.01, .03, .02), rough=1), dict(p=p, w=q, c=(.6, .95, .16), var=.4, rough=.8), dict(p=p[2:-6] - (.35 * wd * Z, 0), w=q[2:-6] * .22, c=(.93, 1, .6))]
    strokes(c, it); splatter(c, chin + (0, u * 2.5), (.6, .95, .16), 46, u * 1.3, 6, 3)
    # one small apprentice, and his light
    floor = pile([block((1.3 + r.random(), .4, 1.2 + .6 * r.random()), (x * 1.4 + r.normal() * .1, -.2 + r.normal() * .05 - .02 * abs(x) ** 2, z * 1.15 - 1), (r.normal() * .05, r.normal() * .15, r.normal() * .06), seed=i, col=(.42, .47, .5)) for i, (x, z) in enumerate((x, z) for z in range(-1, 5) for x in range(-5, 6))])
    at = V(-.35, .02, -.6) if wide else V(-.2, .02, .3); hero = mage('player', dict(hips=[0, .9, 0], pelvis=[-.05, .1, 0], chest=[-.2, .2, 0], head=[-.45, 0, 0], left=[.45, 1.05, .1], palm=[.2, 0, -1.2], grip=[-.42, 1.35, .3], staff=[.2, 0, .3], feet=[[.2, .1, .2, 0, .3], [-.2, .1, -.25, .1, -.5]]), at=at, turn=175, wind=gust((-.5, .25, .4), .4, 1)); fire = s.see(cam, hero.P[CRYSTAL])[:2]
    draw(c, s, floor, cam, [dict(dir=(.2, .6, -.7), c=(.2, .4, .2), cut=.55, tint=.6), dict(at=hero.P[CRYSTAL], reach=3.2, c=(1.2, .6, .25), cut=.3, tint=.6)], ao=8, line=1., veil=False); dusk(c, s, (.01, .018, .022), .86, .8, 8); light_up(c, fire, (1, .55, .18), 170, .8)
    draw(c, s, hero, cam, [dict(dir=(.5, .6, -.6), rim=.9, c=(.75, 1, .4), cut=.2, wash=.8), dict(dir=(-.6, .7, .3), c=(1.2, .7, .45), cut=.55)], ao=8, line=.8, comb=.5, glow=(1, .9, .6)); k = H * .1 if wide else W * .15
    blaze(c, fire + np.array([(0, .1), (-.1, -.35), (-.55, -.5), (-.95, -1.1), (-.7, -1.75)]) * k, [7, 15, 17, 11, 3], 26, FIRE, 3, 1., .4, rim=(.09, .02, .03))
    near = [(2.35, 2.2, 2.6, 1.1), (1.9, .5, 3.4, .8)] if wide else [(-.95, .5, 4, .7), (1.35, 3.3, 3., .8), (-1.4, 3.6, 3., .8)]
    draw(c, s, leaves(near, 12, .5), cam, [dict(dir=(.3, -.3, -.9), c=(.45, .75, .25), cut=.5, wash=.5, tint=.5), dict(dir=(-.4, .5, .7), c=(.86, .82, .62), cut=.55)], ao=0, line=1.4, comb=.8, cross=.3, veil=False); bits(s, c, head, 900, 110, [rgb('#a8e63c'), rgb('#e6f29a')], 7, 4); return c

def half_book(side, seed, w=2.1, h=3., leaves_=7):
    """One half of a giant book, torn along its back. side: -1 left, 1 right. The leaves lift one after the other."""
    r = R(seed); ms = []; U, V_ = 14, 14; u, v = np.meshgrid(np.linspace(0, 1, U), np.linspace(-.5, .5, V_)); f = [[y * U + x, y * U + x + 1, y * U + x + U] for y in range(V_ - 1) for x in range(U - 1)] + [[y * U + x + 1, y * U + x + U + 1, y * U + x + U] for y in range(V_ - 1) for x in range(U - 1)]
    for i in range(leaves_ + 1):
        cover = i == 0; t = i / leaves_; lift = 0 if cover else .15 + 1.15 * t ** 2.2; torn = np.interp(v[:, 0], np.linspace(-.5, .5, 12), r.random(12) * (.02 if cover else .16))[:, None] * (1 - u) ** 3; x = (u + torn) * (1.08 if cover else 1 - .03 * i); bend = lift * (1 - .35 * u) + (0 if cover else .22 * np.sin(u * 3 + i) * t)
        px, pz = x * w * np.cos(bend), x * w * np.sin(bend) + (0 if cover else .05 + .05 * i + .16 * np.sin(np.pi * np.clip(u * 1.1, 0, 1)) * (1 - t)); py = v * h * (1.07 if cover else 1) + (0 if cover else r.normal() * .02 + .18 * t * u * np.sin(v * 5 + i)); p = np.stack([side * px, py, pz], -1).reshape(-1, 3); m = shape(p, f, (.075, .05, .2) if cover else (1, 1, 1)); m.uv = np.full((len(p), 2), -1.) if cover else np.stack([u if side > 0 else 1 - u, v + .5], -1).reshape(-1, 2); m.tint = m.col; m.tex = writing(seed * 7 + i, 150, 210, lines=16); ms.append(m)
    out = join(*ms); out.who = np.zeros_like(out.who); return out

def vesper(s):
    W, H = s.W, s.H; r = R(7); wide = s.wide
    cam = Camera((-.35, .4, 3.5), (-.05, 1.85, 0), 56, -4, (.1, .01)) if wide else Camera((-.3, .4, 3.9), (0, 1.9, 0), 60, -4, (.03, -.04))
    m = mage('vesper', dict(hips=[0, 1, 0], pelvis=[-.05, -.15, 0], chest=[-.12, -.2, 0], head=[.3, -.12, .05], left=[.56, 1.62, .22], palm=[-.2, .1, -.75], grip=[-.58, 1.42, .1], staff=[.0, 0, .5], feet=[[.08, .13, .08, .6, .1], [-.08, .2, -.15, .9, -.2]], float=.28), turn=-6, wind=gust((.3, .35, -.35), .5, 2)); head = s.see(cam, m.P[HEAD] + V(0, .2, 0))[:2]
    m = only(m, ~((m.glow > .5) & (m.bone == HEAD)))
    c = np.zeros((H, W, 3), np.float32); heaven(c, s, head, ['#06050f', '#0f0d26', '#252058', '#5a3fa8', '#b48ae8', '#fbeeff'], 7, .3, 2. if wide else 1.7)
    # the great book, torn in two behind her, and what slept in it getting out
    k = H * .5 if wide else W * .6; mid = s.see(cam, (0, 2.1, -3))[:2]; VIO = [rgb('#2b1366'), rgb('#6a35cf'), rgb('#b27bff'), rgb('#ead2ff'), rgb('#fffaf0')]
    blaze(c, mid + np.array([(.05, 1. if wide else .55), (-.05, .3), (.12, -.4), (-.25, -.95), (-.8, -1.12), (-1.12, -.85)]) * k, [40, 100, 110, 84, 46, 10], 76, VIO, 3, 1.5, .36, rim=(.05, .02, .12)); s.say('light')
    B = 1.08 if wide else .8; halves = [half_book(sg, sd) for sg, sd in ((-1, 3), (1, 8))]
    for h, (x, y, tz, ty) in zip(halves, ((-.3, 2.25, .3, .55), (.3, 2.45, -.36, -.55))): Q = euler(-.1, ty, tz); h.pos = (Q @ (h.pos * B).T).T + V(x * B * 1.3, y, -2.5); h.nrm = (Q @ h.nrm.T).T
    sun = (.1, .3, .9); draw(c, s, join(*halves), cam, [dict(at=(0, 1.8, -2.9), reach=3.4, fall=.6, c=(.72, .5, 1.1), cut=.16, tint=.4), dict(dir=(-.75, .3, .55), c=(.62, .5, .92), cut=.55, tint=.3), dict(dir=(.35, .4, .85), lit=0, c=(.86, .78, .98), cut=.5, tint=.2)], [(.35, .4, .85)], ink=(.035, .022, .09), line=1.05, comb=1.1, cross=.4, veil=False); light_up(c, mid, (.75, .5, 1), 330, .55); far = []
    for i in range(70): a, q = r.random() * 6.28, 1.7 + 3.2 * r.random(); far.append((np.cos(a) * q * 1.4, 1.7 + np.sin(a) * q, -1.6 + .8 * r.random(), .3 + 1. * r.random() ** 2))
    draw(c, s, leaves(far, 9, .3), cam, [dict(dir=(0, 0, 1), c=(.3, .24, .5), cut=.2, tint=.4), dict(dir=(.3, .4, .8), c=(.8, .74, .95), cut=.4, tint=.4), dict(dir=(0, -.6, .3), c=(.6, .42, 1), cut=.4, tint=.6)], ao=0, ink=(.05, .035, .12), line=.75, comb=0, cross=0); dusk(c, s, (.025, .02, .06), .72, .9, 4, .3 if wide else 0)
    sun = (.5, .55, .7); draw(c, s, m, cam, [dict(dir=(.8, .4, -.5), rim=.8, c=(.92, .8, 1), cut=.2), dict(dir=(-.8, .4, -.5), rim=.8, c=(.75, .55, 1), cut=.2), dict(dir=sun, lit=0, c=(1.05, 1, 1.02), cut=.45)], [sun], ink=(.03, .02, .075), line=1.25, glow=(1, .93, 1))
    hand = s.see(cam, m.P[HAND] + V(0, .08, 0))[:2]
    for p, z in ((hand, 1), (s.see(cam, m.P[CRYSTAL])[:2], 2)): blaze(c, p + np.array([(-.02, .1), (.05, -.02), (-.03, -.14), (.05, -.3)]) * k, [8, 22, 16, 3], 14, VIO, z, 1, .5, rim=(.05, .02, .12)); light_up(c, p, (.8, .6, 1), 170, .6)
    draw(c, s, leaves([(-1.25, .6, .9, .6), (1.3, .55, .8, .6), (1.35, 2.2, .3, .5)] if wide else [(-.8, .4, .9, .5), (.8, .45, .9, .5)], 21, .5), cam, [dict(dir=(0, 0, 1), c=(.34, .27, .55), cut=.15, tint=.4), dict(dir=(.2, .3, -.9), c=(.75, .55, 1), cut=.35, wash=.4, tint=.5), dict(dir=(.4, .5, .7), c=(.95, .9, 1), cut=.45)], ao=0, ink=(.03, .02, .075), line=1.5, comb=.8, cross=.3); bits(s, c, head, 900, 200, VIO[2:], 7, 4); return c

def corvane(s):
    W, H = s.W, s.H; r = R(11); wide = s.wide
    cam = Camera((.3, .4, 3.3), (.05, 1.6, 0), 56, 5, (.1, .02)) if wide else Camera((.25, .4, 3.8), (0, 1.7, 0), 60, 4, (0, -.05))
    m = mage('corvane', dict(hips=[0, .955, .02], pelvis=[-.05, .3, .04], chest=[-.1, .42, .02], head=[.24, .12, -.1], left=[.55, 1.2, .3], palm=[-1.15, -.43, -1.96], grip=[-.52, 1.12, .12], staff=[.02, 0, .24], feet=[[.17, .1, .2, 0, .4], [-.18, .1, -.16, 0, -.6]]), turn=-4, wind=gust((-.45, .3, -.4), .5, 3)); head = s.see(cam, m.P[HEAD] + V(0, .2, 0))[:2]; back = s.see(cam, m.P[CHEST])[:2]; palm = s.see(cam, m.P[HAND] + V(0, .06, .02))[:2]
    m = only(m, m.glow < .5) # the stone at his throat and the light in his glass look like eyes from afar
    c = np.zeros((H, W, 3), np.float32); heaven(c, s, head, ['#07040d', '#130a22', '#321548', '#7c2a5c', '#dc6a44', '#ffd27a'], 11, .4, 2.0 if wide else 1.7); k = H * .5 if wide else W * .55
    # his looking glass, as large as a rose window: it keeps what others gave away
    moon(c, s, head + (0, k * .1), (420 if wide else 430), ['#6a2a34', '#b8622e', '#e9a743', '#ffe6a0'], 6)
    X, Y = grid(W, H); d = np.hypot(X - head[0], Y - head[1] - k * .1) / Z; ring = 400 if wide else 410
    if not CLAY:
        for q, w in ((ring, 13), (ring - 34, 4)): a = np.linspace(0, 6.4, 90); strokes(c, [dict(p=np.stack([head[0] + np.cos(a) * q * Z, head[1] + k * .1 + np.sin(a) * q * Z], 1), w=(w + 3) * Z, c=(.05, .02, .05), rough=1.4), dict(p=np.stack([head[0] + np.cos(a) * q * Z, head[1] + k * .1 + np.sin(a) * q * Z], 1), w=w * Z * (.6 + .4 * np.sin(a * 2 + 1)), c=(.96, .74, .34), var=.5, dry=.25)])
        for a in r.random(7) * 6.28: # cracks
            p = [head + (0, k * .1)]; q = a
            for _ in range(7): q += r.normal() * .35; p.append(p[-1] + np.array([np.cos(q), np.sin(q)]) * ring * Z / 6.6)
            strokes(c, [dict(p=np.array(p), w=np.linspace(2.6, .8, 8) * Z, c=(.16, .05, .06))])
    # raven's wings, feather over feather
    it = []; r2 = R(4)
    for row, (n, ln, wd) in enumerate(((16, 1.7, 62), (15, 1.18, 52), (13, .74, 40))):
        for sg in (1, -1):
            for i in range(n):
                t = i / (n - 1); a = np.radians(-57 + 84 * t ** .9 + r2.normal() * 1.6); L_ = ln * k * (1 - .5 * t) * (.86 + .24 * r2.random()); o = back + np.array([sg * k * (.1 + .12 * t), k * (-.12 + .3 * t)]); dr = np.array([np.cos(a) * sg, np.sin(a)]); nn = np.array([-dr[1], dr[0]]) * sg; p = curve([o, o + dr * L_ * .45 - nn * L_ * .11, o + dr * L_ + nn * L_ * .2], 26); w_ = wd * Z * np.interp(np.linspace(0, 1, len(p)), [0, .2, .55, .8, 1], [.35, .8, 1, .7, .0]); warm = np.clip(1 - t * 1.1, 0, 1)
                it += [dict(p=p, w=w_ + 2.2 * Z, c=(.022, .012, .04), rough=1.4), dict(p=p[1:-1], w=w_[1:-1] * .86, c=np.array((.062, .036, .125)) * (1 + row * .3) * (.75 + .5 * r2.random()), var=1.1, dry=.25), dict(p=p[3:-2] - nn * w_[3:-2, None] * .7, w=w_[3:-2] * .1 * (1 + r2.random()), a=.9 if r2.random() < .25 + .5 * warm else 0, c=np.array((.98, .52, .3)) * (.35 + .65 * warm) + np.array((.0, .0, .16)) * (1 - warm), dry=.4, var=.4), dict(p=p[1:-2], w=1.3 * Z, c=(.36, .24, .55), dry=.3)] + [dict(p=np.stack([p[j] + nn * w_[j] * sd * 1.15, p[j - 3] + nn * w_[j] * sd * .25]), w=np.array([2.6, .4]) * Z, c=(.012, .008, .025)) for j in r2.integers(9, 23, 3) for sd in (-1, 1)]
    strokes(c, it); s.say('wings')
    if wide: dusk(c, s, (.025, .014, .04), .76, .88, 4, .3)
    else: dusk(c, s, (.025, .014, .04), .74, .9, 4)
    GOLD = [rgb('#4a1420'), rgb('#b5482a'), rgb('#f39a35'), rgb('#ffd673'), rgb('#fff6cf')]; path = palm + np.array([(.0, .04), (.16, -.12), (.62, .02), (1.02, -.3), (.95, -.95), (.35, -1.42)] if wide else [(.0, .04), (.14, -.12), (.4, -.12), (.56, -.45), (.38, -1.02), (-.3, -1.42)]) * k
    blaze(c, path, [14, 40, 66, 60, 36, 10], 60, GOLD, 5, 1.1, .36, rim=(.07, .02, .05)); splatter(c, path[2], GOLD[3], 60, k * .45, 4, 3)
    sun = (.6, .35, .7); draw(c, s, m, cam, [dict(dir=(-.85, .3, -.4), rim=.85, c=(1, .6, .32), cut=.22), dict(dir=(.85, .3, -.4), rim=.8, c=(1, .82, .45), cut=.22), dict(dir=sun, lit=0, c=(1.15, .95, .88), cut=.36)], [sun], ink=(.03, .015, .045), line=1.3, glow=(1, .86, .5))
    coins(c, s, cam, [(np.array(m.P[HAND]) + V(.0, .12, .05) + V(.12 + abs(np.cos(a)) * q, .02 + .7 * q + .5 * q * r.random(), np.sin(a) * q * .5), .03 + .026 * r.random()) for a, q in zip(r.random(34) * 6.28, r.random(34) ** 1.2 * .95)] + [(V(r.normal() * 1.5 + .3, .2 + 2.6 * r.random(), .5 + r.random()), .022 + .032 * r.random() ** 2) for _ in range(40 if wide else 28)], 7)
    light_up(c, palm - (0, k * .06), (1, .68, .28), 120, .35); bits(s, c, head, 900, 170, GOLD[2:], 7, 4); return c
def coins(c, s, cam, places, seed=1):
    """Gold in the air: places are (place, radius)."""
    r = R(seed); ms = []; a = np.linspace(0, 2 * np.pi, 18, endpoint=False)
    for p, q in places:
        rim = np.stack([np.cos(a), np.sin(a), a * 0], 1); v = np.concatenate([rim * (1, 1, 0) + (0, 0, .1), rim + (0, 0, -.1), rim * (.68, .68, 1) + (0, 0, .1), rim * (.62, .62, 1) + (0, 0, .02), rim * (.68, .68, 1) + (0, 0, -.1), rim * (.62, .62, 1) + (0, 0, -.02), [(0, 0, .02)], [(0, 0, -.02)]]) * q; n = 18; t = [q_ for i in range(n) for j in [(i + 1) % n] for q_ in ([0 + i, j, 36 + i], [j, 36 + j, 36 + i], [36 + i, 36 + j, 54 + i], [36 + j, 54 + j, 54 + i], [108, 54 + i, 54 + j], [n + i, 72 + i, n + j], [n + j, 72 + i, 72 + j], [72 + i, 90 + i, 72 + j], [72 + j, 90 + i, 90 + j], [109, 90 + j, 90 + i])] + [[i, n + i, (i + 1) % n] for i in range(n)] + [[(i + 1) % n, n + i, n + (i + 1) % n] for i in range(n)]; ms.append(flat_shape((euler(*(r.random(3) * 6.28)) @ v.T).T + p, t, col=(.9, .62, .16)))
    draw(c, s, pile(ms), cam, [dict(dir=(.5, .4, .7), c=(1.1, .98, .8), cut=.34, shine=.12), dict(dir=(-.6, -.2, .5), c=(1, .5, .25), cut=.4)], ao=0, ink=(.09, .03, .04), line=.9, comb=0, cross=0, veil=False)

def ondine(s):
    W, H = s.W, s.H; r = R(13); wide = s.wide; X, Y = grid(W, H)
    cam = Camera((-.35, .45, 3.5), (0, 1.55, 0), 54, 4, (.08, .03)) if wide else Camera((-.3, .45, 3.9), (0, 1.65, 0), 60, 3, (.02, -.03))
    m = mage('ondine', dict(hips=[-.03, .96, 0], pelvis=[-.05, -.4, -.1], chest=[-.18, -.25, .08], head=[-.2, .35, .12], left=[.52, 1.5, .2], palm=[-.5, .2, -.7], grip=[-.46, 1.2, .16], staff=[.02, 0, .22], feet=[[.1, .13, .15, .4, .3], [-.08, .16, -.12, .6, -.3]], float=.12), turn=188, wind=gust((.75, .3, .2), .5, 2)); head = s.see(cam, m.P[HEAD] + V(0, .15, 0))[:2]
    m = only(m, ~((m.glow > .5) & (((m.bone == HEAD) & (m.own[:, 1] < .15)) | (m.bone == CHEST) | np.isin(m.piece, [p for p in np.unique(m.piece[m.bone == CRYSTAL]) if np.ptp(m.own[m.piece == p, 0]) > .15])))) # her seals, and the ring around the drop, look like eyes from afar
    c = np.zeros((H, W, 3), np.float32); heaven(c, s, head + ((-.1 * W), (-.12 * H)), ['#03070f', '#06152a', '#0d3150', '#1c6484', '#69b2ba', '#f0f5dc'], 13, .3, 1.9 if wide else 1.6); k = H * .5 if wide else W * .56
    moon(c, s, head + np.array([-.16, -.24]) * k, 200 if wide else 220, ['#8fc4c4', '#d5e6cf', '#fbf8e0'], 6)
    # the wave that has her voice: a wall of water that curls over her, claws of foam at its edge
    SEA = [rgb('#04122a'), rgb('#0c3a68'), rgb('#1f7da6'), rgb('#7fd0d8'), rgb('#f4fbf0')]; o = head + np.array([.05, .1]) * k; it = []
    zx, zy = (1., 1.) if wide else (.6, 1.32); ridge = [curve(o + np.array(q) * k * (zx, zy), 140) for q in ([(-1.7, 1.12), (-.3, 1.02), (.62, .8), (1., .3), (.93, -.25), (.5, -.56), (-.02, -.58), (-.4, -.36)], [(-1.2, 1.5), (.7, 1.45), (1.7, 1.0), (1.95, .1), (1.6, -.62), (.85, -.98), (.05, -.92), (-.46, -.5)])]; n = min(map(len, ridge)); lines = 40
    body = np.concatenate([ridge[0][:n], ridge[1][:n][::-1]]).astype(np.int32)
    if not CLAY: cv2.fillPoly(c, [body.reshape(-1, 1, 2)], tuple(map(float, SEA[0])), cv2.LINE_AA)
    for i in range(lines):
        t = (i + .3 * r.random()) / lines; a_, b_ = int(n * .5 * r.random()), int(n * (.72 + .28 * r.random())); p = (ridge[0][:n] * (1 - t) + ridge[1][:n] * t)[a_:b_:4]; p = p + np.stack([np.convolve(r.normal(size=len(p) + 8), np.ones(9) / 9, 'valid') for _ in (0, 1)], 1) * 9 * Z
        for j in range(2): cc = SEA[1 + (i * 7 + j * 3) % 3] if j == 0 else SEA[3 + (i % 3 == 0)]; it.append(dict(p=p + j * 5 * Z, w=(15 if j == 0 else 3.6) * Z * (.4 + .8 * r.random()) * taper(len(p), .3, .3), c=cc * (.75 + .35 * r.random()), dry=.3, var=.5, rough=1.2))
    strokes(c, it); it = []; claws = []
    for e, (rd, sg) in enumerate(((ridge[0][:n], 1), (ridge[1][:n], -1))):
        for i in sorted(r.integers(int(n * (.62 if e == 0 else .55)), n - 2, 30 if e == 0 else 26)):
            t = unit(rd[i + 1] - rd[i]); nn = np.array([t[1], -t[0]]) * (-sg); ln = k * (.05 + .2 * r.random() ** 2) * (.6 + 1. * (i / n) ** 3); h = .5 + r.random(); p = curve([rd[i] - nn * ln * .3, rd[i] + nn * ln * .35 + t * ln * .3, rd[i] + nn * ln * .6 + t * ln * 1. * h, rd[i] + nn * ln * .25 + t * ln * 1.45 * h], 16); claws.append(tongue(p[::2], ln * .17, [SEA[2], SEA[3], SEA[4]], r, .2, .7, (.02, .06, .13), 20, .7))
    for j in range(4): strokes(c, [q[j] for q in claws])
    s.say('wave'); splatter(c, ridge[0][n - 1], SEA[4], 150, k * .4, 7, 4); splatter(c, ridge[0][int(n * .7)], SEA[4], 110, k * .5, 5, 5)
    if wide: dusk(c, s, (.01, .025, .055), .78, .85, 4, .27)
    else: dusk(c, s, (.01, .025, .055), .78, .85, 4)
    sun = (-.75, .6, .3); draw(c, s, m, cam, [dict(dir=(-.85, .4, -.4), rim=.85, c=(.95, 1, .9), cut=.22), dict(dir=(.85, .2, -.4), rim=.8, c=(.35, .85, .95), cut=.22), dict(dir=(.6, .1, .75), c=(.3, .56, .82), cut=.5, tint=.5), dict(dir=sun, lit=0, c=(.86, 1.02, 1.04), cut=.52, tint=.15)], [sun], ink=(.012, .025, .07), line=1.25, glow=(.92, 1, .98))
    # the swirl that rises from her hand, and the sea at her feet
    hand = s.see(cam, m.P[HAND] + V(0, .05, 0))[:2]; feet = s.see(cam, (0, .1, 0))[:2]; blaze(c, hand + np.array([(.0, .06), (-.16, -.1), (-.42, -.42), (-.3, -.86), (.12, -1.02), (.5, -.86)]) * k, [8, 30, 46, 50, 36, 8], 54, SEA[1:], 5, 1.1, .4, rim=(.02, .05, .12))
    for i in range(9): x = (r.random() - .5) * 2.6; y = r.random() * .3 - .02; blaze(c, feet + np.array([(x - .5, y + .06), (x - .2, y - .03), (x + .1, y + .04), (x + .5, y + .01)]) * k, [5, 20, 16, 3], 9, SEA[:4] if y > .15 else SEA[1:], 30 + i, .5, .5, rim=(.015, .04, .1))
    splatter(c, feet, SEA[4], 70, k * .5, 5, 9); light_up(c, hand, (.6, .95, 1), 150, .5); bits(s, c, head, 900, 150, [SEA[3], SEA[4]], 7, 4); return c

def main(scope):
    """python <file> <id> wide|tall [out.webp]"""
    id, kind = sys.argv[1], sys.argv[2]; s = Shot(kind == 'wide'); c = scope[id](s); out = sys.argv[3] if len(sys.argv) > 3 else os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'out', id + ('' if s.wide else '-tall') + '.webp')
    if CLAY: cv2.imwrite(out.replace('.webp', '-clay.png'), (np.clip(c, 0, 1)[..., ::-1] * 255).astype(np.uint8))
    else: finish(c, out, s.w, s.h, limit=185 if id == 'ninth' else 225)
    s.say('done'); os._exit(0)
if __name__ == '__main__': main(globals())
