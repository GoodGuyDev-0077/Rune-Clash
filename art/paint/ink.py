"""Pen, brush and gouache over the layers of rig.py. Nothing here is a filter on a render: every mark is a stroke with its own width, wobble and dry ends.

  strokes(canvas, list of Stroke-dicts)    the one brush: swelling width, bristles, dry ends. Everything below is made of it.
  contours(L)      ink lines from the edges, as long strokes that overshoot at corners
  feather(L, tone) comb-like strokes from the black into the light        hatch(...) parallel strokes that follow the form
  figure(canvas, L, lights, ...)  the whole drawing of what is in L: black first, then a coat of colour for every light, then the ink
  brushwork(canvas, picture, angle, size)  paints any picture of colours with real strokes          tongue(...)  one lick of fire, water or smoke
Colours are 0-1 RGB; sizes in pixels of the working canvas (Z times the finished one)."""
import os
import numpy as np, cv2
from fast import _paint, _lic, _trace
from skimage.morphology import skeletonize
Z = float(os.environ.get('Z', .75))      # .75 gives the approved look: marks are broad for the size of the picture
CLAY = bool(os.environ.get('CLAY'))      # only the underdrawing, to find the pose and the camera
INK = (.035, .028, .06)
rgb = lambda h: np.array([int(h[i:i + 2], 16) for i in (1, 3, 5)], np.float32) / 255
step = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))
blur = lambda a, s: cv2.GaussianBlur(a, (0, 0), s)
def small_blur(a, s):
    """A wide blur, made small so that it is quick."""
    k = max(1, int(s / 6)); h, w = a.shape[:2]; return cv2.resize(blur(cv2.resize(a, (max(2, w // k), max(2, h // k)), interpolation=cv2.INTER_AREA), s / k), (w, h)) if k > 1 else blur(a, s)
def noise(shape, size, seed=0, octaves=4, stretch=1.):
    """Clouds, 0-1. size: of the largest puff, in pixels."""
    r, out, amp, tot = np.random.default_rng(seed), 0, 1., 0
    for _ in range(octaves):
        g = r.random((max(2, int(shape[0] / size * stretch)) + 3, max(2, int(shape[1] / size)) + 3)).astype(np.float32); out = out + amp * cv2.resize(g, (shape[1], shape[0]), interpolation=cv2.INTER_CUBIC); tot += amp; amp *= .5; size = max(2, size / 2)
    return np.clip(out / tot * 1.6 - .3, 0, 1)

def strokes(canvas, items, clip=None, seed=1):
    """items: dicts p (n x 2), w (n or a number, half width), c, and optional a (opacity), dry 0-1, var (streaks), rough (pixels)."""
    items = [i for i in items if len(i['p']) > 1]
    if CLAY or not items: return canvas
    P = np.concatenate([i['p'] for i in items]).astype(np.float32); w = np.concatenate([np.broadcast_to(np.asarray(i['w'], np.float32), (len(i['p']),)) for i in items]).astype(np.float32); off = np.cumsum([0] + [len(i['p']) for i in items])
    g = lambda k, d: np.array([i.get(k, d) for i in items], np.float32)
    _paint(canvas, P, np.ascontiguousarray(w), off, np.array([i['c'] for i in items], np.float32), g('a', 1), g('dry', 0), g('var', 0), g('rough', 0), seed, np.ascontiguousarray(clip, np.float32) if clip is not None else np.zeros((1, 1), np.float32), clip is not None); return canvas
def taper(n, head=.15, tail=.5, power=.8):
    """A width that swells and thins: 0-1 along n points."""
    u = np.linspace(0, 1, n); return np.clip(np.minimum(u / max(head, 1e-3), (1 - u) / max(tail, 1e-3)), 0, 1) ** power
def curve(points, n=40):
    """A smooth line through points."""
    p = np.asarray(points, float); q = np.vstack([2 * p[0] - p[1], p, 2 * p[-1] - p[-2]]); out = []; k = max(2, n // (len(p) - 1))
    for i in range(1, len(q) - 2):
        t = np.linspace(0, 1, k, endpoint=i == len(q) - 3)[:, None]; a, b, c, d = q[i - 1:i + 3]; out.append(.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t ** 2 + (3 * b - a - 3 * c + d) * t ** 3))
    return np.vstack(out)

def streaks(angle, length=22, seed=0, grain=1.6):
    """Bristle marks along an angle field, 0-1."""
    n = blur(np.random.default_rng(seed).random(angle.shape).astype(np.float32), grain); o = _lic(n, np.cos(angle).astype(np.float32), np.sin(angle).astype(np.float32), length); return np.clip((o - o.mean()) / (o.std() * 5) + .5, 0, 1)

def form(L, size=4.7 * Z):
    """The angle along folds, locks of hair and limbs (across is 90 degrees more)."""
    N = L['N'] @ L['cam'].R.T.astype(np.float32); m = L['mask']; same = np.ones(m.shape, bool); p = L['piece']; same[:, 1:-1] &= p[:, 2:] == p[:, :-2]; same[1:-1] &= p[2:] == p[:-2]; k = (same & m).astype(np.float32); E = F = G = 0
    for i in range(3): a, b = cv2.Scharr(N[..., i], -1, 1, 0) * k, cv2.Scharr(N[..., i], -1, 0, 1) * k; E, F, G = E + a * a, F + a * b, G + b * b
    E, F, G = blur(E, size) + small_blur(E, size * 5) * .05, blur(F, size) + small_blur(F, size * 5) * .05, blur(G, size) + small_blur(G, size * 5) * .05; return .5 * np.arctan2(2 * F, E - G) + np.pi / 2

def edges(L, crease=.62):
    """Where a pen would draw, and how strongly: 3 outline, 2 one part before another, 1 fold."""
    p, w, d, N, H, W = L['piece'], L['who'], L['depth'], L['N'], *L['mask'].shape; out = np.zeros((H, W), np.uint8)
    for ax in (0, 1):
        A = (slice(None, -1), slice(None)) if ax == 0 else (slice(None), slice(None, -1)); B = (slice(1, None), slice(None)) if ax == 0 else (slice(None), slice(1, None)); da, db = d[A], d[B]; jump = np.abs(da - db) / np.minimum(da, db); e = np.zeros(da.shape, np.uint8); both = L['mask'][A] & L['mask'][B]
        e[both & ((N[A] * N[B]).sum(2) < crease)] = 1; e[both & (p[A] != p[B]) & (jump > .0015)] = 2; e[both & (p[A] == p[B]) & (jump > .02)] = 2; e[(w[A] != w[B]) | (both & (jump > .12))] = 3; nearer = da <= db; np.maximum(out[A], np.where(nearer, e, 0), out=out[A]); np.maximum(out[B], np.where(~nearer, e, 0), out=out[B])
    hide = cv2.erode(L['veil'].astype(np.uint8), np.ones((5, 5))); out[(hide > 0) & (out < 3)] = 0; return out
def contours(L, tone, weight=1., colour=INK, seed=2, shortest=9, overshoot=11, wobble=1.1, only=None):
    """The ink drawing, as strokes. tone (0 dark to 1 light) makes lines heavier in the shade."""
    r = np.random.default_rng(seed); e = edges(L); e = e if only is None else np.where(only, e, 0).astype(np.uint8); H, W = e.shape; thick = cv2.dilate(e, np.ones((3, 3), np.uint8)); P, off = _trace(skeletonize(thick > 0)); out = []; soft = blur(tone.astype(np.float32), 5)
    for a, b in zip(off[:-1], off[1:]):
        if b - a < shortest: continue
        q = P[a:b]; k = np.exp(-np.linspace(-2, 2, 13) ** 2); k /= k.sum(); pad = np.pad(q, ((6, 6), (0, 0)), mode='edge'); q = np.stack([np.convolve(pad[:, i], k, 'valid') for i in (0, 1)], 1)[::3] if len(q) > 12 else q[::2]
        if len(q) < 3: continue
        t = np.diff(q, axis=0); ang = np.unwrap(np.arctan2(t[:, 1], t[:, 0])); cuts = [0]
        for i in range(4, len(ang) - 4):
            if abs(ang[min(i + 3, len(ang) - 1)] - ang[i - 3]) > .95 and i - cuts[-1] > 6: cuts.append(i)
            elif i - cuts[-1] > 60 and r.random() < .03: cuts.append(i)
        for i, j in zip(cuts, cuts[1:] + [len(q) - 1]):
            s = q[i:j + 1]
            if len(s) < 3: continue
            ln = len(s) * 3; o = min(overshoot, ln * .22) * r.random(2); s = np.vstack([s[0] - (s[1] - s[0]) / (np.linalg.norm(s[1] - s[0]) + 1e-6) * o[0], s, s[-1] + (s[-1] - s[-2]) / (np.linalg.norm(s[-1] - s[-2]) + 1e-6) * o[1]])
            n = len(s); wob = np.convolve(r.normal(size=(n + 12)), np.hanning(13) / 6.5, 'valid')[:n] * wobble; tt = np.gradient(s, axis=0); tt /= np.linalg.norm(tt, axis=1, keepdims=True) + 1e-6; s = s + np.stack([-tt[:, 1], tt[:, 0]], 1) * wob[:, None]
            x, y = np.clip(s[:, 0].astype(int), 0, W - 1), np.clip(s[:, 1].astype(int), 0, H - 1); kind = np.median(thick[y, x]); w = {0: .7, 1: .75, 2: 1.15, 3: 1.75}[int(kind)] * weight * Z * (1.45 - soft[y, x]) * (.3 + .7 * taper(n, .25, .4)) * (.85 + .4 * r.random()); out.append(dict(p=s, w=np.minimum(w, .5 + ln * .06), c=colour, rough=.35, a=.95))
    return out

def feather(tone, level, mask, gap=6, length=26, weight=1., colour=INK, seed=5):
    """Combed strokes from the edge of the black into the light, the way comic inkers turn a form."""
    r = np.random.default_rng(seed); t = blur(tone.astype(np.float32), 3); here = noise(t.shape, 90 * Z, seed, 2); wide = blur(tone.astype(np.float32), 7); gx, gy = cv2.Sobel(wide, -1, 1, 0), cv2.Sobel(wide, -1, 0, 1); H, W = t.shape; out = []
    for c in cv2.findContours(((t < level) & mask).astype(np.uint8), cv2.RETR_LIST, cv2.CHAIN_APPROX_NONE)[0]:
        if len(c) < 30 * Z: continue
        for x, y in c[r.integers(0, gap)::gap, 0]:
            x, y = x + r.integers(-1, 2), y + r.integers(-1, 2)
            if not (2 < x < W - 3 and 2 < y < H - 3) or not mask[y, x] or r.random() > here[y, x] * 1.7 - .25: continue
            g = np.array([gx[y, x], gy[y, x]]); m = np.hypot(*g)
            if m < 1e-4 or m > .11 / Z * 1.5: continue
            ln = np.clip(.04 / Z / m, .25, 1) * length * Z * (.25 + 1.1 * r.random()) * (.5 + here[y, x]); g /= m; n = 7; bend = np.array([-g[1], g[0]]) * r.normal() * .12 * ln; u = np.linspace(-.25, 1, n)[:, None]; p = np.array([x, y]) + g * ln * u + bend * u ** 2; ix, iy = np.clip(p[:, 0].astype(int), 0, W - 1), np.clip(p[:, 1].astype(int), 0, H - 1); ok = mask[iy, ix]
            if not ok.all(): p = p[:np.argmin(ok)]
            if len(p) > 2: out.append(dict(p=p, w=np.linspace(1.5, .25, len(p)) * weight * Z * (.7 + .5 * r.random()), c=colour, a=.95))
    return out

def hatch(angle, amount, gap=9, length=60, weight=.7, colour=INK, seed=7, wander=.05):
    """Parallel pen strokes along an angle field, denser where amount (0-1) is high."""
    r = np.random.default_rng(seed); H, W = amount.shape; near = np.zeros((H // 2 + 2, W // 2 + 2), np.uint8); out = []; ys, xs = np.nonzero(amount[::4, ::4] > .04)
    for i in r.permutation(len(ys)):
        y, x = ys[i] * 4, xs[i] * 4
        if r.random() > amount[y, x] or near[y // 2, x // 2]: continue
        ln = length * Z * (.4 + .8 * r.random()) * (.5 + .5 * amount[y, x]); parts = []
        for sg in (1, -1):
            px, py = float(x), float(y); a = angle[y, x] + r.normal() * wander; dx, dy = np.cos(a) * sg, np.sin(a) * sg; q = []
            for _ in range(int(ln / 2 / 5)):
                px += dx * 5; py += dy * 5; ix, iy = int(px), int(py)
                if not (0 <= ix < W and 0 <= iy < H) or amount[iy, ix] < .03: break
                q.append((px, py)); b = angle[iy, ix]; vx, vy = np.cos(b), np.sin(b); vx, vy = (-vx, -vy) if vx * dx + vy * dy < 0 else (vx, vy); dx, dy = dx * .7 + vx * .3, dy * .7 + vy * .3; k = np.hypot(dx, dy) + 1e-6; dx, dy = dx / k, dy / k
            parts.append(q)
        p = np.array(parts[1][::-1] + [(x, y)] + parts[0])
        if len(p) < 4: continue
        for a, b in p[::1].astype(int): cv2.circle(near, (int(a) // 2, int(b) // 2), max(1, int(gap * Z / 4)), 1, -1)
        out.append(dict(p=p, w=(.25 + .9 * taper(len(p), .3, .5)) * weight * Z * (.7 + .5 * r.random()), c=colour, a=.9))
    return out

def rough_edge(mask, amount=3., seed=0):
    """A soft mask with a brushed border."""
    n = noise(mask.shape, 26, seed, 4) - .5; d = cv2.distanceTransform((mask > 0).astype(np.uint8), cv2.DIST_L2, 3) - cv2.distanceTransform((mask <= 0).astype(np.uint8), cv2.DIST_L2, 3); return np.clip(d + n * amount * 2 + .5, 0, 1)

def figure(canvas, L, lights, ink=INK, line=1., gap=1.1, comb=1., cross=.6, base=None, shade=None, dark=.0, seed=1, veil=True, outline=True, keep=None, glow=None, streak=.26):
    """Draw what is in L over the canvas.
    lights, painted one over the other on solid black: dict(dir or at, c colour, cut threshold, soft, tint 0-1 how far the thing takes the light's colour, gain, rim 0/1, lit index into L['lit'], reach metres).
    base: grade for the colours of the things (function). shade: colour of the black's thin glaze. keep: soft mask of where to draw at all (lets it dissolve). glow: colour of what shines."""
    if CLAY:
        k = L['mask'] if keep is None else L['mask'] & (keep > .5); d = np.array([.5, .7, .5], np.float32) if 'dir' not in lights[0] else np.asarray(lights[0]['dir'], np.float32); v = np.clip(L['N'] @ (d / np.linalg.norm(d)), 0, 1) * (L['lit'][0] if L['lit'] else 1); c = L['col'] * (.3 + .7 * v[..., None]) * (.4 + .6 * L['ao'][..., None]); c[L['veil']] *= .2; c[L['glow'] > .5] = 1; canvas[k] = c[k]; return v
    H, W = L['mask'].shape; m = L['mask'].copy(); keep = np.ones((H, W), np.float32) if keep is None else keep.astype(np.float32); al = blur(m.astype(np.float32), .7) * keep; N = L['N']; col = L['col'] if base is None else base(L['col']); ang = form(L); st = streaks(ang, int(18 * Z), seed, Z); st2 = streaks(ang, int(40 * Z), seed + 1, 2 * Z); e = edges(L); dist = cv2.distanceTransform((e == 0).astype(np.uint8), cv2.DIST_L2, 3)
    veil_ = (L['veil'] if veil else np.zeros_like(m)); body = np.asarray(ink, np.float32) * np.ones((H, W, 3), np.float32)
    if shade is not None: body = body + col * np.asarray(shade, np.float32) * (.35 + .65 * st2[..., None]) * L['ao'][..., None] ** 1.5
    full = np.zeros((H, W), np.float32); lay = body
    for li in lights:
        if 'at' in li: v = np.asarray(li['at'], np.float32) - L['P']; far = np.linalg.norm(v, axis=2) + 1e-6; v /= far[..., None]; fall = np.clip(1 - far / li.get('reach', 3.), 0, 1) ** li.get('fall', .8); lam = (N * v).sum(2) * fall
        else: d = np.asarray(li['dir'], np.float32); lam = N @ (d / np.linalg.norm(d))
        if li.get('rim'): lam = lam * step(1 - li['rim'], 1 - li['rim'] * .45, 1 - L['face'])
        elif 'lit' in li: lam = lam * L['lit'][li['lit']]
        t = cv2.medianBlur((np.clip(lam, 0, 1) * 255).astype(np.uint8), 2 * int(3 * Z) + 1).astype(np.float32) / 255 * (.45 + .55 * L['ao']); f = t + (st - .5) * streak + (st2 - .5) * streak * .6; cut, soft = li.get('cut', .35), li.get('soft', .05); a = step(cut - soft, cut + soft, f)
        if veil: a = np.where(veil_, a * li.get('veil', 0), a)
        g = gap * Z * (1.35 - t * .9) * (.6 + .8 * st2); a = a * step(g, g + 1.6, dist); k = li.get('tint', .3); c = np.asarray(li['c'], np.float32); hi = step(cut + .28, cut + .42, f)[..., None]; coat = (col * (1 - k) + k * col.mean(2, keepdims=True) * 1.2) * c * li.get('gain', 1.) * (.8 + .3 * hi) * (.84 + .32 * st[..., None]) ; coat = coat + (c * (.55 + .3 * st[..., None]) - coat) * li.get('wash', .6 if li.get('rim') else 0.) + c * hi * li.get('shine', .12)
        lay = lay + (np.clip(coat, 0, 1.15) - lay) * (a * li.get('a', 1.))[..., None]; full = np.maximum(full, t * step(cut - .2, cut + .1, t))
    if glow is not None: lay = np.where((L['glow'] > .5)[..., None], np.asarray(glow, np.float32) * (.86 + .28 * st[..., None]), lay)
    canvas += (lay.astype(np.float32) - canvas) * al[..., None]; tone = np.where(L['glow'] > .5, 1, full).astype(np.float32); inside = m & (L['glow'] < .5) & ~veil_; items = []
    if cross: items += hatch(ang + np.pi / 2 + .35, (np.clip(1 - np.abs(blur(tone, 4) - .28) / .2, 0, 1) * cross * inside), 7, 34, .55 * line, ink, seed + 3)
    if comb: items += feather(tone, .3, inside & (dist > 3.5 * Z), max(3, int(5.5 * Z)), 24 * comb, line * .85, ink, seed + 4)
    strokes(canvas, items, keep * m, seed)
    if outline: strokes(canvas, contours(L, tone, line, ink, seed + 5), keep, seed + 9)
    return tone

def brushwork(canvas, picture, angle, size=40, cover=1.6, length=7, dry=.35, var=.35, jitter=.05, clip=None, seed=1, a=.95, wander=.15):
    """Paint a picture of colours with strokes along an angle field. Big sizes first, small ones over them."""
    if CLAY: canvas[:] = picture if clip is None else canvas; return canvas
    r = np.random.default_rng(seed); H, W = canvas.shape[:2]; size *= Z; n = int(W * H / (size * size * 2 * length) * cover * 2); items = []; soft = small_blur(picture, size * .5)
    for _ in range(n):
        x, y = r.random() * W, r.random() * H; s = size * (.6 + .7 * r.random()); ln = s * length * (.6 + .8 * r.random()); c = soft[int(y), int(x)]; c = c * (1 + r.normal() * jitter * 2) + r.normal(size=3) * jitter * .35
        if clip is not None and clip[int(y), int(x)] < .02: continue
        p, an = [], None; k = max(5, int(ln / max(6, s * .5))); st = ln / k; px, py = x, y; off = r.normal() * wander
        for _ in range(k):
            b = angle[int(np.clip(py, 0, H - 1)), int(np.clip(px, 0, W - 1))] + off; dx, dy = np.cos(b), np.sin(b)
            if an is not None and dx * an[0] + dy * an[1] < 0: dx, dy = -dx, -dy
            an = (dx, dy); p.append((px, py)); px += dx * st; py += dy * st
        items.append(dict(p=np.array(p), w=s * .5 * (.55 + .45 * taper(k, .12, .2)), c=np.clip(c, 0, 1.2), a=a, dry=dry * (.5 + r.random()), var=var, rough=s * .03))
    return strokes(canvas, items, clip, seed)

def tongue(points, width, colours, r, head=.12, tail=.75, rim=None, n=46, thin=.72):
    """One lick of flame, wave or smoke, as strokes one inside the other from colours[0] outside to the last. rim: ink colour around it."""
    p = curve(points, n); w = width * taper(len(p), head, tail, .75); out = []
    if rim is not None: out.append(dict(p=p, w=w + 1.6 * Z * (.4 + taper(len(p), .2, .5)), c=rim, rough=1.2, a=.95))
    for i, c in enumerate(colours):
        k = thin ** i; sh = np.gradient(p, axis=0); sh /= np.linalg.norm(sh, axis=1, keepdims=True) + 1e-6; q = p + np.stack([-sh[:, 1], sh[:, 0]], 1) * (width * (1 - k) * .35 * r.normal()); m = max(4, int(len(q) * (1 - .12 * i))); out.append(dict(p=q[:m], w=(w * k)[:m] * (1 if i == 0 else taper(m, .1, .5)), c=c, var=.25, dry=.12 if i else 0, rough=1.))
    return out
def blaze(canvas, path, width, n, colours, seed=1, lick=1., length=.4, rim=INK, spread=1., clip=None, curl=.6, var=.25):
    """A body of fire, water or smoke along a path (n x 2): many tongues that ride it and peel off. colours: outside to inside. width in pixels, or one per point of the path."""
    r = np.random.default_rng(seed); path = curve(path, 140); m = len(path); t = np.gradient(path, axis=0); t /= np.linalg.norm(t, axis=1, keepdims=True) + 1e-6; nn = np.stack([-t[:, 1], t[:, 0]], 1); wd = np.interp(np.linspace(0, 1, m), np.linspace(0, 1, np.size(width)), np.ravel(width)) * Z; sets = []
    for _ in range(n):
        a = int(r.random() ** .9 * m * (1 - length * .5)); k = max(8, int(m * length * (.4 + .9 * r.random()))); i = np.minimum(np.arange(a, a + k), m - 1); u = np.linspace(0, 1, k); side = r.normal() * .5; over = np.maximum(np.arange(a, a + k) - (m - 1), 0)[:, None]
        off = wd[i] * (side * spread + np.sign(side + r.normal() * .3) * lick * u ** 2.2 * (.4 + r.random()) + curl * .35 * np.sin(u * 5 + r.random() * 6) * u); p = path[i] + nn[i] * off[:, None] + t[-1] * over * np.linalg.norm(path[-1] - path[-2]); p[:, :] += r.normal(size=2) * wd[a] * .1
        sets.append(tongue(p[::max(1, k // 9)], wd[a] * (.18 + .42 * r.random()), colours, r, .22, .7, rim))
    for j in range(len(sets[0])): strokes(canvas, [dict(q[j], var=var) for q in sets], clip, seed + j)
    return canvas
def splatter(canvas, at, colour, n=60, spread=200, size=5, seed=1, along=None, clip=None):
    """Drops thrown from a loaded brush. along: the direction they fly in."""
    r = np.random.default_rng(seed); items = []
    for _ in range(n):
        a = r.random() * 6.283 if along is None else along + r.normal() * .35; d = abs(r.normal()) * spread; q = np.array(at) + np.array([np.cos(a), np.sin(a)]) * d; s = size * Z * r.random() ** 3.5 + .5; ln = s * (1 + 2.2 * r.random() * (d / spread)); v = np.array([np.cos(a), np.sin(a)]) * ln; items.append(dict(p=np.stack([q - v, q, q + v]), w=np.array([s * .4, s, s * .55]), c=colour, rough=s * .12))
    return strokes(canvas, items, clip, seed)
def light_up(canvas, at, colour, radius, power=1.):
    """Soft airbrushed light, screen."""
    radius *= Z
    H, W = canvas.shape[:2]; y, x = np.ogrid[0:H, 0:W]; d = ((x - at[0]) ** 2 + (y - at[1]) ** 2) / radius ** 2; g = (np.exp(-d * 1.2) * .5 + np.exp(-d * 9) * .5).astype(np.float32)[..., None] * power; canvas[:] = 1 - (1 - np.minimum(canvas, 1)) * (1 - np.clip(g * np.asarray(colour, np.float32), 0, 1)); return canvas
def finish(canvas, path, W, H, seed=1, grain=.035, quality=80, limit=250, bloom=.35, gamma=1.):
    """Pigment and tooth of the paper, a breath of light around what shines, then the file, at most limit KB."""
    import io; from PIL import Image
    im = np.clip(canvas, 0, 1); hot = np.clip(im - .72, 0, 1) * 1.6; im = 1 - (1 - im) * (1 - np.clip(small_blur(hot, 22 * Z) + small_blur(hot, 70 * Z) * .8, 0, 1) * bloom); im = cv2.resize(im, (W, H), interpolation=cv2.INTER_AREA); r = np.random.default_rng(seed)
    t = blur(r.normal(size=(H, W)).astype(np.float32), .9); t = t / t.std() + noise((H, W), 9, seed, 3) * 2 - 1; l = im.mean(2, keepdims=True); im = im * (1 + t[..., None] * grain * (.5 + 1.2 * l * (1 - l) * 2)); im = np.clip(im, 0, 1) ** gamma; im = im + (im - blur(im, 1.1)) * .35
    u = Image.fromarray((np.clip(im, 0, 1) * 255 + r.random(im.shape) * .99).clip(0, 255).astype(np.uint8)); u.save(path.rsplit('.', 1)[0] + '.png') if path.endswith('.webp') else None
    for q in range(quality, 40, -4):
        b = io.BytesIO(); u.save(b, 'webp', quality=q, method=5)
        if b.tell() < limit * 1024: break
    open(path, 'wb').write(b.getvalue()); print(path.replace('\\', '/').split('/')[-1], q, b.tell() // 1024, 'KB', flush=True)
