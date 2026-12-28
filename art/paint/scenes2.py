"""Four more pictures: marrow, quill, pip, bramm. CLAY=1 Z=.4 python mine.py marrow wide"""
from scenes import *
def dark(c, s, m, cam, lights, suns=(), ao=16, hood=False, **k):
    """draw(), with the whole face lost in the shade of the hat or hood, not only its upper half."""
    L = snap(m, cam, s.W, s.H, suns=suns, ao=ao); o = snap(Mesh(**{**m.__dict__, 'pos': m.pos, 'col': (m.own + 1) / 3, 'tint': np.maximum((m.own + 1) / 3, 0) ** 2.2, 'uv': np.full((len(m.pos), 2), -1.)}), cam, s.W, s.H, ao=0)['col'] * 3 - 1
    L['veil'] = (L['bone'] == HEAD) & (o[..., 2] > .0) & ((np.abs(o[..., 0]) < .115 * np.sqrt(np.clip((.4 - o[..., 1]) / .3, 0, 1))) if hood else (np.abs(o[..., 0]) < .15) & (o[..., 1] < .28)); figure(c, L, lights, **k); s.say('drawn')
def dusk(c, s, colour, top=.62, strength=.85, seed=3, left=0.):
    """Like scenes.dusk, but its border is dry brush and not airbrush."""
    X, Y = grid(s.W, s.H); n = (noise((s.H, s.W), 300 * Z, seed, 4) - .5) * .3; k = np.maximum(step(top - .08, 1.1, Y / s.H + n), step(left + .05, left - .4, X / s.W + n) if left else 0)
    hair = streaks(np.full((s.H, s.W), -.22, np.float32) + (noise((s.H, s.W), 400 * Z, seed + 1, 2) - .5) * .9, int(70 * Z), seed, 3 * Z); k = np.clip(step(.33, .45, k + (hair - .5) * .8), 0, 1) * (.35 + .65 * step(0, .5, k)) * strength; c += (np.asarray(colour, np.float32) - c) * k[..., None]
def plain(m):
    """Without the shining gems on hat, cloak and belt, and their settings: a bright dot in the black looks like an eye."""
    ids = np.unique(m.piece); mid = {p: m.own[m.piece == p].mean(0) for p in ids}; big = {p: np.ptp(m.own[m.piece == p], axis=0).max() for p in ids}; shine = [p for p in ids if m.glow[m.piece == p].max() > .5 and not np.isin(m.bone[m.piece == p], (STAFF, CRYSTAL)).any()]
    return only(m, ~np.isin(m.piece, shine + [p for p in ids if big[p] < .13 and any(np.linalg.norm(mid[p] - mid[q]) < .05 for q in shine)]))
def bone(a, b, r, col=(.86, .82, .7)):
    a, b = V(*a), V(*b); d = b - a; side = unit(np.cross(d, V(.3, .7, 1))) * r * .35
    return tube([a, a + d * .1, a + d * .3 + side, a + d * .68 + side, a + d * .9, b], [r * .35, r * 1.5, r * .8, r * .68, r * .8, r * 1.35, r * .3], col, 9)
def claw(a, b, r, up):
    d = b - a; return tube([a, a + d * .12, a + d * .4, a + d * .75 + up * r * .3, b + up * r * .2, b + d * .05], [r * .3, r * 1.45, r * .85, r * .75, r * .35, r * .01], (.86, .82, .7), 9)
def bony_hand(at, scale, turn=(0, 0, 0), curl=(70, 28, 28), r=.085, seed=1, side=1, lean=.2):
    """A skeleton's hand: along +y, closing towards +z, thumb at -x (side=-1: at +x)."""
    q = R(seed); out = []; Q = euler(*turn); put = lambda p: (Q @ (np.array(p, float) * (side, 1, 1))) * scale + V(*at)
    for x, a, ln, lift in ((-.40, -.34, 1., 0), (-.14, -.10, 1.1, .05), (.14, .12, 1.05, .04), (.40, .38, .86, -.03)):
        p = V(x * .75, 0, lift); t = 0
        for j, l in enumerate((.95, .78, .56, .5)):
            d = V(np.sin(a), np.cos(a), 0); a -= lean * np.sign(x) * (.6 if abs(x) < .2 else 1)
            if j: t += np.radians(curl[j - 1] + q.normal() * 6)
            e = p + V(d[0], d[1] * np.cos(t), np.sin(t)) * l * ln; out.append(bone(put(p), put(e), r * scale * (1.15, 1, .82)[j]) if j < 3 else claw(put(p), put(e), r * scale * .72, (Q @ V(0, 0, 1)))); p = e
    p = V(-.34, .1, .02)
    for d, l, k in (((-.75, .5, .25), .62, 1.1), ((-.35, .55, .75), .55, .95), ((.15, .3, .9), .42, .75)): e = p + unit(V(*d)) * l; out.append(bone(put(p), put(e), r * scale * k) if k > .8 else claw(put(p), put(e), r * scale * k, V(0, 1, 0))); p = e
    for i in range(7): out.append(block((.26 * scale,) * 3, put((-.32 + .21 * (i % 4), -.12 - .2 * (i // 4), q.normal() * .03)), q.random(3) * 3, .2, i, (.8, .76, .64)))
    out += [bone(put((-.14, -.45, 0)), put((-.2, -2.6, -.2)), r * scale * 1.5), bone(put((.16, -.45, 0)), put((.2, -2.6, -.2)), r * scale * 1.3)]; return pile(out)
def moths(places, seed=1, size=.12, col=(.8, .8, .78)):
    """Four crooked wings and a body each."""
    r = R(seed); out = []
    for p in places:
        z = size * (p[3] if len(p) > 3 else 1) * (.6 + .8 * r.random()); Q = euler(*(r.normal(size=3) * (.7, 1.2, .8))); up = .3 + .8 * r.random(); v = [(0, .25, 0), (0, -.3, 0)]
        for sg in (1, -1): v += [(sg * .55, .75, up * .6), (sg * 1.05, .62, up), (sg * .9, .1, up * .9), (sg * .45, -.05, up * .4), (sg * .75, -.35, up * .7), (sg * .4, -.75, up * .35)]
        t = []
        for o in (2, 8): t += [(0, o, o + 1), (0, o + 1, o + 2), (0, o + 2, o + 3), (0, o + 3, 1), (1, o + 3, o + 4), (1, o + 4, o + 5)]
        out.append(flat_shape((Q @ (np.array(v) * z).T).T + np.array(p[:3]), t, col=np.array(col) * (.7 + .4 * r.random()))); out.append(tube([(Q @ V(0, y, .03) * z) + np.array(p[:3]) for y in (.42, 0, -.45)], [z * .02, z * .1, z * .02], (.3, .28, .3), 5))
    return pile(out)

GHOST = [rgb('#122a6e'), rgb('#2f6fd0'), rgb('#7cc4f4'), rgb('#cdeeff'), rgb('#fbffff')]
def marrow(s):
    W, H = s.W, s.H; r = R(4); wide = s.wide
    cam = Camera((.5, .55, 4.9), (.1, 1.9, 0), 54, 4, (.1, .0)) if wide else Camera((.45, .5, 6.0), (.05, 1.9, 0), 62, 3, (.0, -.1))
    m = mage('marrow', dict(pelvis=[.02, -.1, 0], chest=[.02, -.25, 0], head=[.22, -.35, .1], left=[.44, 1.42, .4], palm=[-.3, .2, -.5], grip=[-.52, 1.22, .3], staff=[.12, 0, .3]), turn=14, wind=gust((.5, .25, -.2), .4, 2)); m = plain(m)
    hand = bony_hand((.36, -.32, 1.9) if wide else (.05, -.26, 1.5), 2.5 if wide else 2., (-np.pi / 2, .0, 0), (74, 24, 26) if wide else (76, 20, 18), side=-1, lean=.18 if wide else .15)
    light = m.P[CRYSTAL]; top = s.see(cam, V(.3, 3.3, -2))[:2]; lamp = s.see(cam, light)[:2]; k = H if wide else W * 1.25
    c = np.zeros((H, W, 3), np.float32); heaven(c, s, top, ['#04050f', '#070b1f', '#101a44', '#1f3472', '#3f63a2', '#86a8cc'], 4, .3, 1.95 if wide else 1.65)
    moon(c, s, top, 290 if wide else 360, ['#6f8fc0', '#b9c4cf', '#ece5c4', '#fffbe6'], 5); X, Y = grid(W, H); q = (np.hypot(X - top[0], Y - top[1]) < (272 if wide else 340) * Z).astype(np.float32); slant = np.full((H, W), -.5, np.float32) + (noise((H, W), 500 * Z, 8, 2) - .5) * .8; face = ramp(np.clip(.62 - ((X - top[0]) * .5 + (Y - top[1])) / (720 * Z) + (noise((H, W), 190 * Z, 9, 3) - .5) * .8, 0, 1), ['#a9b8c8', '#d9d8c6', '#f3ecca', '#fffbe6']); [brushwork(c, face, slant, z, 1.5, 7, .4, .25, .04, clip=q, seed=z) for z in (40, 22)]; light_up(c, top, (.5, .6, .9), 620, .28)
    far = [(np.cos(a) * q * 1.4 + .3, 3 + np.sin(a) * q, -4 + r.random(), .8 + 1.4 * r.random() ** 2) for a, q in ((r.random() * 6.28, 1.2 + 4.2 * r.random()) for _ in range(46))]
    draw(c, s, moths(far, 3, .12), cam, [dict(dir=(-.4, .5, .7), c=(.45, .55, .85), cut=.4, tint=.6)], ao=0, ink=(.015, .02, .06), line=.7, comb=0, cross=0, veil=False)
    sun = (-.55, .45, .6); draw(c, s, hand, cam, [dict(dir=(.3, .6, -.7), rim=.8, c=(.75, .85, 1), cut=.2), dict(dir=(.8, .2, -.2), c=(.25, .38, .75), cut=.3, tint=.6), dict(dir=sun, lit=0, c=(1.05, .98, .8), cut=.5)], [sun], ink=(.015, .02, .055), line=1.25, comb=1.6, cross=1.2, veil=False)
    if wide: dusk(c, s, (.012, .016, .05), .84, .9, 4, .3)
    else: dusk(c, s, (.012, .016, .05), .6, .94, 4)
    path = lamp + np.array([(.0, .02), (-.1, -.1), (-.24, -.06), (-.4, -.16), (-.46, -.36), (-.3, -.5), (-.08, -.52)]) * k * .95 if wide else lamp + np.array([(.0, .02), (-.1, -.06), (-.19, -.22), (-.08, -.42), (.18, -.5), (.44, -.42), (.58, -.2)]) * W
    blaze(c, path, [18, 46, 70, 74, 54, 32, 8], 60, GHOST, 3, 1.1, .34, rim=(.01, .015, .07)); splatter(c, path[2], GHOST[3], 70, k * .16, 4, 5)
    dark(c, s, m, cam, [dict(dir=(.7, .4, -.5), rim=.85, c=(.6, .78, 1), cut=.2), dict(dir=(.45, .5, .7), lit=0, c=(.95, .93, 1.05), cut=.52), dict(at=light + V(-.1, 0, .4), reach=2.4, fall=.5, c=(1.3, 1.08, .7), cut=.36, gain=1.2)], [(.45, .5, .7)], hood=True, ink=(.02, .015, .05), base=lambda q: q ** .8, line=1.25, glow=(1, .95, .7))
    light_up(c, lamp, (1, .82, .5), 190, .75)
    near = [(-1.5, 2.6, .8, 1.4), (-1.0, .75, 1.6, 1.3), (1.35, 1.3, 1.4, 1.7), (1.0, 2.9, .9, 1.)]
    draw(c, s, moths(near if wide else [(p[0] * .75, *p[1:]) for p in near], 8, .13, (.95, .9, .8)), cam, [dict(dir=(-.3, .3, .8), c=(1, .95, .85), cut=.42)], ao=0, ink=(.02, .015, .05), line=1.3, comb=.6, cross=.2, veil=False); bits(s, c, lamp, 700, 150, GHOST[2:], 6, 4); return c

WIND = [rgb('#06343f'), rgb('#0f7f86'), rgb('#3fcdbb'), rgb('#b4f4d8'), rgb('#fbfff0')]
def scroll(path, across, width, seed=1, n=150, lines=120):
    """A long strip of manuscript through the air. across: which way its width lies, one per point of the path."""
    p = curve(path, n); n = len(p); u = np.linspace(0, 1, n); a = np.stack([np.interp(u, np.linspace(0, 1, len(across)), np.array(across, float)[:, i]) for i in range(3)], 1); t = unit(np.gradient(p, axis=0)); a = unit(a - t * (a * t).sum(1, keepdims=True)); up = np.cross(t, a); g = np.linspace(-.5, .5, 9); w = np.interp(u, np.linspace(0, 1, np.size(width)), np.ravel(width))
    pos = (p[:, None] + a[:, None] * (g[None] * w[:, None])[..., None] + up[:, None] * (g[None] ** 2 * w[:, None] * .5)[..., None]).reshape(-1, 3); tri = [q for i in range(n - 1) for j in range(8) for q in ((i * 9 + j, i * 9 + j + 1, i * 9 + j + 9), (i * 9 + j + 1, i * 9 + j + 10, i * 9 + j + 9))]
    m = shape(pos, tri, (1, 1, 1)); m.uv = np.stack([np.tile(g + .5, n), np.repeat(u, 9)], 1); m.tint = m.col; m.sheets = [writing(seed, 120, 1500, (1, .92, .74), (.17, .09, .06), lines)]; m.sheet = np.zeros(len(pos), int); return m
def plume(c, spine, width, light, dark, seed=1, ink=(.05, .025, .02), n=95, clip=None):
    """A great feather, barb by barb. spine: from the tip of the feather to its bare end, in pixels. width: half width along it."""
    r = R(seed); p = curve(spine, 200); m = len(p); t = np.gradient(p, axis=0); t /= np.linalg.norm(t, axis=1, keepdims=True); nn = np.stack([-t[:, 1], t[:, 0]], 1); w = np.interp(np.linspace(0, 1, m), np.linspace(0, 1, len(width)), width) * Z; tot = np.linalg.norm(np.diff(p, axis=0), axis=1).sum(); gap = tot / n
    for sg, li in ((1, light), (-1, dark)):
        it = []; tear = 0
        for i in np.linspace(m * .92, 2, n).astype(int):
            if r.random() < .09: tear = r.integers(1, 4)
            l = w[i] * (1.0 + .12 * r.normal()) * (.6 if tear else 1); tear = max(0, tear - 1); b = -t[i]; q = curve([p[i], p[i] + nn[i] * sg * l * .4 + b * l * .28, p[i] + nn[i] * sg * l * .8 + b * l * .75, p[i] + nn[i] * sg * l + b * l * 1.25], 18); wd = gap * 1.25 * np.interp(np.linspace(0, 1, len(q)), [0, .2, .8, 1], [.5, 1, .8, .12]); col = np.asarray(li[r.integers(len(li))]) * (.85 + .3 * r.random())
            it += [dict(p=q, w=wd + 1.7 * Z, c=ink, rough=1.2), dict(p=q, w=wd, c=col, var=.5, dry=.12, rough=1.)]
            if r.random() < .5: it.append(dict(p=q[2:12], w=np.linspace(1.4, .4, 10) * Z, c=ink, dry=.3))
        strokes(c, it, clip, seed)
    k = np.linspace(.25, 1, m); strokes(c, [dict(p=p, w=k * 11 * Z, c=ink, rough=1.), dict(p=p, w=k * 7 * Z, c=light[0], var=.3), dict(p=p + nn * (k * 2.5 * Z)[:, None], w=k * 2 * Z, c=ink, dry=.3)], clip, seed)
    if CLAY: cv2.polylines(c, [p.astype(np.int32)], False, (1, 1, 1), int(30 * Z)); cv2.polylines(c, [(p + nn * w[:, None]).astype(np.int32)], False, (1, .6, 1), 3); cv2.polylines(c, [(p - nn * w[:, None]).astype(np.int32)], False, (1, .6, 1), 3)
def nib(c, tip, back, width, ink, seed=1):
    """The metal point of a pen, tip first."""
    tip, back = np.array(tip, float), np.array(back, float); d = back - tip; ln = np.hypot(*d); d /= ln; n = np.array([-d[1], d[0]]); out = np.array([tip + d * ln * a + n * width * b for a, b in ((0, 0), (.25, .3), (.5, .85), (.72, 1), (1, .5), (1, -.5), (.72, -1), (.5, -.85), (.25, -.3))]); k = np.zeros(c.shape[:2], np.uint8); cv2.fillPoly(k, [curve(np.vstack([out, out[:1]]), 60).astype(np.int32)], 1); soft = blur(k.astype(np.float32), .8)
    c += (np.array(ink, np.float32) - c) * soft[..., None]; inner = cv2.erode(k, np.ones((3, 3), np.uint8), iterations=max(1, int(3 * Z))).astype(np.float32); r = R(seed); it = []
    for i in range(16): b = .1 + .8 * i / 16; a = r.random() * .15; q = np.array([tip + d * ln * (.18 + a) + n * width * b * .2, tip + d * ln * .6 + n * width * b * .8, tip + d * ln * .98 + n * width * b * .45]); it.append(dict(p=curve(q, 14), w=width * .05, c=rgb('#e2a23c') * (.6 + .6 * b), var=.5, dry=.25))
    if CLAY: c[k > 0] = (.9, .7, .3); return
    strokes(c, it, inner, seed); strokes(c, [dict(p=np.array([tip + d * ln * a for a in np.linspace(.02, .62, 8)]), w=1.8 * Z, c=ink), dict(p=np.array([tip + d * ln * .62 + np.array([np.cos(a), np.sin(a)]) * width * .1 for a in np.linspace(0, 6.3, 12)]), w=width * .09, c=ink), dict(p=np.array([tip + d * ln * a - n * width * .55 * min(1, a * 1.6) for a in np.linspace(.2, .9, 8)]), w=1.4 * Z, c=(1, .93, .7), dry=.4)])
def quill(s):
    W, H = s.W, s.H; r = R(6); wide = s.wide
    cam = Camera((-.5, .7, 5.2), (.1, 1.8, 0), 56, -5, (.07, .03)) if wide else Camera((-.6, .8, 6.0), (.15, 1.8, 0), 64, -4, (.05, -.09))
    m = mage('quill', dict(hips=[0, .84, .1], pelvis=[.25, -.1, .05], chest=[.32, .5, .0], head=[.05, .2, -.1], left=[.52, 1.12, -.35], palm=[.9, .4, -.6], grip=[-.3, 1.2, .5], staff=[1.05, .25, .2], feet=[[.1, .32, -.62, 1.1, .1], [-.09, .16, .58, -.25, .0]], float=.0), turn=-66, wind=gust((.75, .35, -.1), .35, 2)); m = plain(m)
    road = scroll([(-3.3, .75, .3), (-2.3, .1, .3), (-1., -.02, 0), (.4, .0, -.1), (1.7, -.15, -.2), (3.2, .35, -1.2), (3.7, 2.2, -2.6), (2., 4.3, -3.8), (-.8, 4.2, -4.4), (-1.9, 2.6, -4.6), (-1.5, 1.5, -5.4), (-.2, 1.2, -6.4)], [(0, -.45, 1)] * 5 + [(-.3, .5, 1), (-.6, .2, 1), (-.2, -.2, 1), (.5, .3, 1), (.5, .3, 1), (.5, .5, 1), (.3, .8, 1)], [.5, .95, 1.1, 1.1, 1.1, 1.2, 1.3, 1.3, 1.2, 1., .7, .1], 3) if wide else scroll([(-4.2, .9, .3), (-2.6, .1, .3), (-1., -.02, 0), (.4, .0, -.1), (1.7, -.15, -.2), (3.2, .35, -1.2), (3.7, 2.2, -2.6)], [(0, -.45, 1)] * 5 + [(-.3, .5, 1), (-.6, .2, 1)], [.5, .95, 1.1, 1.1, 1.1, 1.2, 1.3], 3, 90, 70)
    head = s.see(cam, m.P[HEAD])[:2]; mid = s.see(cam, V(1.3, 2.7, -3))[:2]; k = H if wide else W
    c = np.zeros((H, W, 3), np.float32); heaven(c, s, head + (W * .01, H * .015), ['#0b0705', '#1c100a', '#4a2712', '#97591f', '#dfa03f', '#fff0b0'], 6, .3, 1.9 if wide else 1.6)
    far = [(np.cos(a) * q * 1.4, 2.3 + np.sin(a) * q, -5 + r.random(), .8 + 1.5 * r.random()) for a, q in ((r.random() * 6.28, 1.8 + 4.5 * r.random()) for _ in range(70))]
    draw(c, s, leaves(far, 6, .3), cam, [dict(dir=(-.3, .5, .7), c=(.72, .55, .35), cut=.42, tint=.5)], ao=0, ink=(.07, .035, .015), line=.7, comb=0, cross=0, veil=False)
    sun = (-.4, .75, .5); lights = [dict(dir=(.6, -.4, .5), c=(.5, .27, .12), cut=.3, tint=.5), dict(dir=sun, lit=0, c=(1.05, .95, .74), cut=.34)]
    draw(c, s, road, cam, lights, [sun], ink=(.045, .022, .015), line=1.3, comb=1, cross=.4, veil=False)
    tip = s.see(cam, V(1.45 if wide else 1.05, .0, .2))[:2]
    sp = tip + np.array([(-.8, -.66), (-.52, -.78), (-.14, -.8), (.2, -.66), (.3, -.38), (.15, -.14)] if wide else [(-.72, -1.1), (-.5, -1.2), (-.12, -1.18), (.14, -.88), (.19, -.5), (.1, -.17)]) * k; plume(c, sp, np.array([20, 120, 190, 200, 120, 14]) * (1.1 if wide else 1.3), [rgb('#f6e3b4'), rgb('#e9c884'), rgb('#fff3cf')], [rgb('#7a4a22'), rgb('#5a3018'), rgb('#94602b')], 2)
    nib(c, tip, sp[-1] + (sp[-1] - tip) * .1, k * .035, (.045, .022, .015)); splatter(c, tip, (.045, .022, .015), 60, k * .07, 6, 3)
    if wide: dusk(c, s, (.035, .018, .012), .84, .9, 4, .3)
    else: dusk(c, s, (.035, .018, .012), .6, .94, 4)
    hot = s.see(cam, m.P[CRYSTAL])[:2];
    path = hot + np.array([(0, .01), (-.12, -.07), (-.26, -.02), (-.4, -.13), (-.38, -.32), (-.2, -.4), (-.02, -.33)]) * k * .9 if wide else hot + np.array([(0, .01), (-.09, -.07), (-.14, -.22), (-.03, -.38), (.2, -.44), (.42, -.34), (.5, -.16)]) * W
    blaze(c, path, [14, 40, 60, 66, 52, 30, 8], 58, WIND, 3, 1.1, .34, rim=(.01, .05, .06)); splatter(c, path[2], WIND[3], 60, k * .16, 4, 5)
    dark(c, s, m, cam, [dict(dir=(.7, .5, -.5), rim=.85, c=(1, .82, .4), cut=.2), dict(dir=(-.5, .4, .7), lit=0, c=(1.05, 1.02, .85), cut=.38, gain=1.1)], [(-.5, .4, .7)], ink=(.03, .02, .025), base=lambda q: q ** .8, line=1.25, glow=(.85, 1, .85)); light_up(c, hot, (.5, 1, .85), 150, .6)
    # barbs on the feather of his hat: plain white it looks like a snake's head
    L = snap(m, cam, W, H, ao=0); tall = np.zeros(m.piece.max() + 1); np.maximum.at(tall, m.piece, m.own[:, 1] * (m.bone == HEAD)); hat = tall[m.piece] > .9; clip = (np.isin(L['piece'], np.unique(m.piece[hat]))).astype(np.float32); px = s.see(cam, m.pos[hat])[:, :2]; way = np.hypot(m.own[hat, 0], (m.own[hat, 1] - .35) * 1.2) ; cuts = np.linspace(way.min(), way.max() + 1e-6, 12); mids = curve([px[(way >= a) & (way < b)].mean(0) for a, b in zip(cuts, cuts[1:]) if ((way >= a) & (way < b)).any()], 60); t = np.gradient(mids, axis=0); t /= np.linalg.norm(t, axis=1, keepdims=True); nn = np.stack([-t[:, 1], t[:, 0]], 1); z = H * .03 if wide else W * .05; it = []
    for i in range(6, len(mids), 1):
        for sg in (1, -1): o = z * (.75 + .5 * r.random()); it.append(dict(p=curve([mids[i] + nn[i] * sg * z * .05 * r.random(), mids[i] + nn[i] * sg * o * .5 + t[i] * o * .45, mids[i] + nn[i] * sg * o + t[i] * o * 1.2], 10), w=np.linspace(.5, 1.5, 10)[:10] * Z * (.5 + .8 * r.random()), c=(.03, .02, .025) if r.random() < .7 else rgb('#8a7350'), a=.9, dry=.2))
    if not CLAY: it += [dict(p=mids, w=np.linspace(1.6, .6, len(mids)) * Z, c=(.03, .02, .025))]; [i.update(w=np.resize(i['w'], len(i['p']))) for i in it]; strokes(c, it, clip)
    near = [(-1.7, 2.7, .9, 1.), (-1.3, .5, 1.5, .9), (.7, 3.3, .8, .8)]
    draw(c, s, leaves(near if wide else [(p[0] * .7, *p[1:]) for p in near], 8, .4), cam, [dict(dir=(-.4, .5, .7), c=(1, .92, .72), cut=.42)], ao=0, ink=(.045, .022, .015), line=1.4, comb=.8, cross=.3, veil=False); bits(s, c, head, 800, 130, [rgb('#ffd98a'), rgb('#b4f4d8'), rgb('#f3a63c')], 6, 4); return c

SPARK = [rgb('#7a1040'), rgb('#e8344f'), rgb('#ff9a2e'), rgb('#ffe25a'), rgb('#fffbd8')]
LIME = [rgb('#23501a'), rgb('#59a82a'), rgb('#b4e63e'), rgb('#f0ff9a'), rgb('#ffffe8')]
def books(places, seed=1):
    """Great books, each a cover, a block of pages and a back: (x, y, z), size, turn."""
    r = R(seed); out = []; cols = [(.62, .2, .3), (.2, .42, .5), (.75, .5, .16), (.34, .22, .5), (.3, .46, .24)]
    for i, (at, z, turn) in enumerate(places):
        Q = euler(*turn); col = cols[i % 5]; w, h, d = z * V(1, .24, .75); put = lambda p: V(*at) + Q @ V(*p)
        out += [block((w * .99, h * .76, d * .99), put((w * .02, 0, d * .015)), turn, .03, i, (.95, .87, .7), 3), block((w * 1.04, h * .13, d * 1.04), put((0, h * .43, 0)), turn, .07, i + 9, col), block((w * 1.04, h * .13, d * 1.04), put((0, -h * .43, 0)), turn, .07, i + 19, col), block((h * .16, h * .98, d * 1.04), put((-w * .52, 0, 0)), turn, .05, i + 29, col)]
    return pile(out)
def pip(s):
    W, H = s.W, s.H; r = R(8); wide = s.wide
    cam = Camera((.3, .2, 4.6), (.0, 1.75, 0), 58, -7, (.09, .0)) if wide else Camera((.25, .2, 5.2), (.0, 1.75, 0), 66, -5, (.0, -.09))
    m = mage('pip', dict(hips=[0, 1.0, 0], pelvis=[-.12, .2, .12], chest=[-.2, .15, .1], head=[-.05, .1, .16], left=[.56, 1.62, .18], palm=[-.4, .1, -.8], grip=[-.52, 1.55, .12], staff=[-.05, 0, .45], feet=[[.34, .42, -.05, .5, .5], [-.3, .28, -.28, 1., -.5]], float=.75), turn=12, wind=gust((-.35, -.35, -.3), .5, 3)); m = plain(m)
    tower = books([((.15, -.12, -.1), 2.1, (.05, .2, -.06)), ((.0, -.66, -.1), 2.4, (0, -.25, .04)), ((.2, -1.25, -.2), 2.5, (0, .15, -.04)), ((2.1, .75, -1.4), 1.5, (.5, .4, -.5)), ((3.5, 2.5, -2.4), 1.7, (.5, -.5, .7)), ((-1.7, .1, -1.0), 1.4, (.3, .6, .6)), ((-2.5, 3.4, -3), 1.2, (.9, .3, -.4)), ((1.5, 4.3, -3), 1.5, (1., .4, .4))], 2)
    head = s.see(cam, m.P[HEAD])[:2]; hot = s.see(cam, m.P[HAND] + V(0, .15, 0))[:2]; star = s.see(cam, m.P[CRYSTAL])[:2]; k = H if wide else W * 1.15; mid = head + (.02 * k, -.02 * k)
    c = np.zeros((H, W, 3), np.float32); heaven(c, s, mid, ['#0d0412', '#230a2a', '#5c1450', '#c02a63', '#ff7d5a', '#ffe98a'], 8, 1.1, 1.9 if wide else 1.6)
    for i in range(9): # the bang
        a = i * .698 + .2 + r.normal() * .1; d = np.array([np.cos(a), np.sin(a)]); n = np.array([-d[1], d[0]]); z = k * (.62 + .3 * r.random()) * (1 if d[1] < .5 else .6) * (.72 if d[0] < -.3 else 1); blaze(c, mid + np.array([d * .1, d * .45 + n * .06, d * .8 + n * .22, d * .95 + n * .5]) * z, [16, 50, 42, 6], 20, SPARK if i % 3 else LIME, 30 + i, 1., .5, rim=(.09, .015, .07))
    light_up(c, mid, (1, .8, .4), 380, .8); s.say('bang')
    far = [(np.cos(a) * q * 1.4, 2.2 + np.sin(a) * q, -3.5 + r.random(), .7 + 1.6 * r.random() ** 2) for a, q in ((r.random() * 6.28, 1.3 + 4 * r.random()) for _ in range(80))]
    draw(c, s, leaves(far, 6, .3), cam, [dict(dir=(-.3, .4, .7), c=(1, .78, .66), cut=.42, tint=.4), dict(dir=(0, -.6, .3), c=(1, .5, .35), cut=.45, tint=.6)], ao=0, ink=(.09, .02, .08), line=.75, comb=0, cross=0, veil=False)
    sun = (-.3, .45, .85); heat = m.P[HEAD] + V(0, .3, -.3)
    draw(c, s, tower, cam, [dict(dir=(.3, .8, -.5), c=(1, .5, .4), cut=.3, tint=.5), dict(dir=sun, lit=0, c=(1.05, .84, .78), cut=.4, gain=1.05), dict(at=heat, reach=5, c=(1.3, .85, .4), cut=.36, tint=.3)], [sun], ink=(.05, .015, .06), line=1.3, veil=False)
    if wide: dusk(c, s, (.04, .012, .05), .86, .9, 4, .28)
    else: dusk(c, s, (.04, .012, .05), .6, .94, 4)
    dark(c, s, m, cam, [dict(dir=(.8, .3, -.5), rim=.8, c=(1, .85, .35), cut=.2), dict(dir=(-.8, .2, -.5), rim=.8, c=(1, .45, .5), cut=.2), dict(dir=(-.45, .6, .7), lit=0, c=(1.15, .92, .72), cut=.42, tint=.0, shine=.05)], [(-.45, .6, .7)], ink=(.045, .015, .055), base=lambda q: q ** .92, line=1.3, glow=(1, .97, .6))
    for p, z, col in ((hot, 1, LIME), (star, 2, SPARK)): blaze(c, p + np.array([(0, .03), (.04, -.04), (-.02, -.11), (.05, -.2)]) * k, [8, 26, 20, 3], 14, col[1:], z, 1.2, .5, rim=(.09, .015, .07)); light_up(c, p, (1, .85, .4), 80, .5)
    near = [(-1.5, 2.9, .8, 1.1), (-1.25, 1.0, 1.5, .9), (1.5, 1.6, 1.3, 1.1), (1.0, 3.2, .8, .9), (.55, .9, 1.6, .6)]
    draw(c, s, leaves(near if wide else [(p[0] * .7, *p[1:]) for p in near], 18, .4), cam, [dict(dir=(.3, .2, -.9), c=(1, .6, .3), cut=.4, wash=.5), dict(dir=(-.4, .5, .7), c=(1.05, .95, .82), cut=.42)], ao=0, ink=(.045, .015, .055), line=1.4, comb=.8, cross=.3, veil=False); bits(s, c, mid, 900, 300, SPARK[2:] + LIME[2:4], 9, 4); return c

GOLD = [rgb('#4a2405'), rgb('#b06a0c'), rgb('#f5b41e'), rgb('#ffe680'), rgb('#fffde0')]
def arch(at, inner, thick, deep, a0, a1, n, seed, col=(.62, .64, .66)):
    """Wedge stones round half a circle, from angle a0 to a1."""
    r = R(seed); out = []
    for i in range(n):
        a = np.radians(a0 + (a1 - a0) * (i + .5) / n); q = inner + thick / 2; out.append(block((thick * (1 + .1 * r.normal()), q * np.radians(abs(a1 - a0)) / n * .97, deep * (1 + .08 * r.normal())), V(*at) + V(np.cos(a) * q, np.sin(a) * q, r.normal() * .04), (0, 0, a), .1, seed + i, np.array(col) * (.85 + .3 * r.random())))
    return out
def bramm(s):
    W, H = s.W, s.H; r = R(12); wide = s.wide
    cam = Camera((-.5, .25, 6.4), (-.1, 2.6, 0), 60, 6, (.09, .0)) if wide else Camera((-.4, .3, 6.6), (.0, 2.2, 0), 68, 4, (.0, -.09))
    m = mage('bramm', dict(hips=[0, .9, 0], pelvis=[.05, .2, 0], chest=[-.1, .3, 0], head=[-.15, .1, 0], left=[.62, 1.75, .15], palm=[-.4, 0, -1.], grip=[-.55, 1.6, .1], staff=[-.1, 0, .15]), turn=168, wind=gust((.4, .15, .2), .3, 2))
    # the runes on his wrists and the two rings on his cap would look like eyes
    m = plain(m); cap = (m.bone == HEAD) & (np.abs(m.own[:, 0]) < .2) & (m.own[:, 1] > .2) & (m.own[:, 1] < .42); m.uv, m.tint = m.uv.copy(), m.tint.copy(); m.uv[cap] = -1; m.tint[cap] = (.09, .045, .025)
    mid = s.see(cam, V(.2, 3.6, -4))[:2]; k = H if wide else W * 1.2; hot = s.see(cam, m.P[CRYSTAL])[:2]
    c = np.zeros((H, W, 3), np.float32); heaven(c, s, mid, ['#07090c', '#11171d', '#28343d', '#53656c', '#a7b3a8', '#f6f1d6'], 12, .5, 2. if wide else 1.65)
    c += (c.mean(2, keepdims=True) * np.array([.9, 1.02, 1.06], np.float32) - c) * .45
    walls = arch((.1, 2., -5), 4.6, 1.5, 1.6, -5, 64, 8, 3) + arch((.1, 2., -5), 4.6, 1.5, 1.6, 122, 185, 7, 23)
    for sx in (-5.2, 5.4): walls += [block((1.7, .95, 1.7), (sx + r.normal() * .05, 1.4 - .97 * i, -5), (0, r.normal() * .05, 0), .1, i + 40, (.6, .62, .64)) for i in range(5)]
    fall = [((.3, 6.0, -4.6), 1.3), ((1.5, 5.0, -4.), 1.), ((-.9, 4.8, -4.), .8), ((2.2, 3.4, -2.6), .9), ((-2.0, 3.3, -2.6), .7), ((1.0, 4.4, -2.5), .6), ((-2.9, 4.6, -3.2), .5), ((-1.1, 6.3, -4.5), .7), ((3.0, 2.0, -1.8), .45), ((-2.5, 1.7, -1.8), .45)]
    stones = [block((z * 1.2, z * .8, z), p, r.random(3) * 6 + (i == 3), .12, i + 170, (.6, .6, .6)) for i, (p, z) in enumerate(fall)] + [block((z, z * .7, z), ((r.random() - .5) * 7, 1 + 5 * r.random(), -4 + 2 * r.random()), r.random(3) * 6, .2, i + 90, (.55, .55, .55)) for i, z in enumerate(.08 + .2 * r.random(40) ** 2)]
    lights = [dict(dir=(-.6, .35, .7), c=(.36, .46, .54), cut=.42, tint=.6), dict(dir=(-.3, .8, .3), c=(.95, 1.02, .95), cut=.55, tint=.5)]
    draw(c, s, pile(walls), cam, lights, ink=(.03, .04, .055), line=1.1, comb=.9, cross=.5, veil=False); s.say('arch')
    draw(c, s, pile(stones), cam, lights + [dict(at=m.P[CRYSTAL], reach=5, c=(1.2, .85, .3), cut=.34, tint=.6)], ink=(.02, .026, .036), line=1.25, comb=1, cross=.5, veil=False)
    ground = [block((z * 1.4, z * .7, z), (x, -.2 - .12 * abs(x) * (.4 + .4 * r.random()), q), (r.normal() * .2, r.random() * 3, r.normal() * .2), .12, i + 200, (.55, .55, .56)) for i, (x, q, z) in enumerate([(0, .0, 1.5), (-1.1, .2, 1.1), (1.2, .1, 1.2), (-2.1, -.3, 1.4), (2.2, -.4, 1.5), (-3.2, -.7, 1.6), (3.4, -.6, 1.7), (-.6, .9, .7), (.7, 1., .8), (1.9, .8, .7), (-1.9, .9, .6), (0, -1.2, 1.6), (4.6, -1, 1.8), (-4.5, -1.4, 1.8)])]
    draw(c, s, pile(ground), cam, lights + [dict(at=m.P[CRYSTAL], reach=4.5, c=(1.2, .8, .28), cut=.3, tint=.6)], ink=(.02, .024, .034), line=1.25, veil=False)
    if wide: dusk(c, s, (.02, .026, .036), .86, .9, 4, .28)
    else: dusk(c, s, (.02, .026, .036), .6, .94, 4)
    base = s.see(cam, m.P[HIPS])[:2]; z = k * (.36 if wide else .34); a = np.linspace(.5, 5.3, 8); path = np.array([(np.cos(t) * (.95 - .05 * i), np.sin(t) * .34 - .13 * i + .45) for i, t in enumerate(a)]) * z + base
    blaze(c, path[3:], [30, 52, 54, 34, 8], 34, GOLD, 5, .9, .4, rim=(.05, .025, .01))
    bits(s, c, base, 900, 200, GOLD[2:] + [rgb('#a7b3a8')], 8, 4)
    draw(c, s, m, cam, [dict(dir=(.6, .6, -.5), rim=.85, c=(.9, .97, .9), cut=.2), dict(dir=(-.8, .5, -.2), rim=.7, c=(1, .8, .35), cut=.3), dict(dir=(-.45, .4, .8), c=(.8, .82, .82), cut=.62, tint=.1), dict(at=m.P[CRYSTAL] + V(0, .3, 1.), reach=4., fall=.4, c=(1.25, .95, .55), cut=.6, gain=1.1)], ink=(.02, .02, .03), gap=.6, comb=.4, cross=.2, line=.95, glow=(1, .92, .45))
    blaze(c, path[:5], [6, 34, 56, 58, 40], 34, GOLD, 6, .9, .45, rim=(.05, .025, .01)); splatter(c, path[2], GOLD[3], 60, k * .14, 4, 5); blaze(c, hot + np.array([(.01, .07), (-.01, .0), (.015, -.07), (-.02, -.17)]) * k, [14, 34, 24, 4], 18, GOLD[1:], 9, 1.1, .5, rim=(.05, .025, .01)); light_up(c, hot, (1, .75, .25), 190, .5)
    near = [block((q * 1.2, q * .8, q), p, r.random(3) * 6, .12, i + 300, (.5, .5, .52)) for i, (p, q) in enumerate([((-1.7, 3.1, 1.2), .42), ((1.75, 2.6, 1.4), .5), ((1.3, .75, 2.2), .3), ((-1.35, 1.3, 1.9), .22)])]
    draw(c, s, pile(near), cam, [dict(dir=(.3, .7, -.4), rim=.9, c=(.8, .9, .88), cut=.25), dict(at=m.P[CRYSTAL], reach=4, c=(1.2, .8, .28), cut=.34, tint=.6)], ink=(.014, .018, .026), line=1.4, veil=False); return c
if __name__ == '__main__': main(globals())
