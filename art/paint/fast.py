"""The inner loops of rig.py and ink.py. In a file of their own, because they are compiled anew whenever their file changes."""
import numpy as np
from numba import njit, prange
@njit(cache=True)
def raster(xy, z, tri, W, H, near):
    depth = np.full((H, W), 1e9, np.float32); idx = np.full((H, W), -1, np.int32); ba = np.zeros((H, W, 2), np.float32)
    for t in range(len(tri)):
        a, b, c = tri[t]
        if z[a] < near or z[b] < near or z[c] < near: continue
        ax, ay, bx, by, cx, cy = xy[a, 0], xy[a, 1], xy[b, 0], xy[b, 1], xy[c, 0], xy[c, 1]; area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
        if abs(area) < 1e-9: continue
        x0, x1 = max(0, int(np.floor(min(ax, bx, cx)))), min(W - 1, int(np.ceil(max(ax, bx, cx)))); y0, y1 = max(0, int(np.floor(min(ay, by, cy)))), min(H - 1, int(np.ceil(max(ay, by, cy))))
        ia, ib, ic = 1 / z[a], 1 / z[b], 1 / z[c]
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                px, py = x + .5, y + .5; u = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / area; v = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / area; w = 1 - u - v
                if u < 0 or v < 0 or w < 0: continue
                q = u * ia + v * ib + w * ic; d = 1 / q
                if d < depth[y, x]: depth[y, x] = d; idx[y, x] = t; ba[y, x, 0] = u * ia * d; ba[y, x, 1] = v * ib * d
    return depth, idx, ba
@njit(cache=True, parallel=True)
def spread(idx, ba, tri, v, out):
    H, W = idx.shape
    for y in prange(H):
        for x in range(W):
            t = idx[y, x]
            if t < 0: continue
            a, b = ba[y, x, 0], ba[y, x, 1]; i, j, k = tri[t, 0], tri[t, 1], tri[t, 2]
            for c in range(v.shape[1]): out[y, x, c] = a * v[i, c] + b * v[j, c] + (1 - a - b) * v[k, c]
@njit(cache=True)
def shadow_map(xy, z, tri, S):
    d = np.full((S, S), 1e9, np.float32)
    for t in range(len(tri)):
        a, b, c = tri[t]; ax, ay, bx, by, cx, cy = xy[a, 0], xy[a, 1], xy[b, 0], xy[b, 1], xy[c, 0], xy[c, 1]; area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
        if abs(area) < 1e-9: continue
        for y in range(max(0, int(min(ay, by, cy))), min(S - 1, int(max(ay, by, cy)) + 1) + 1):
            for x in range(max(0, int(min(ax, bx, cx))), min(S - 1, int(max(ax, bx, cx)) + 1) + 1):
                px, py = x + .5, y + .5; u = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / area; v = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / area
                if u < 0 or v < 0 or u + v > 1: continue
                q = u * z[a] + v * z[b] + (1 - u - v) * z[c]
                if q < d[y, x]: d[y, x] = q
    return d
@njit(cache=True, parallel=True)
def lit_by(mask, P, N, ax, lo, k, d, s0, dm, bias, out, weigh):
    H, W = mask.shape; S = dm.shape[0]
    for y in prange(H):
        for x in range(W):
            if not mask[y, x]: continue
            p0, p1, p2 = P[y, x, 0] + N[y, x, 0] * .012, P[y, x, 1] + N[y, x, 1] * .012, P[y, x, 2] + N[y, x, 2] * .012
            i, j = int((p0 * ax[0, 0] + p1 * ax[0, 1] + p2 * ax[0, 2] - lo[0]) * k), int((p0 * ax[1, 0] + p1 * ax[1, 1] + p2 * ax[1, 2] - lo[1]) * k); z = -(p0 * d[0] + p1 * d[1] + p2 * d[2]) - s0 - bias; s = 0
            for a in range(-1, 2):
                for b in range(-1, 2): s += 1 if i + a < 0 or j + b < 0 or i + a >= S or j + b >= S or dm[j + b, i + a] > z else 0
            if weigh:
                w = max(0, N[y, x, 0] * d[0] + N[y, x, 1] * d[1] + N[y, x, 2] * d[2]); out[y, x, 0] += w * s / 9; out[y, x, 1] += w
            else: out[y, x, 0] = s / 9
@njit(cache=True, fastmath=True)
def _h(i, j, s):
    n = (i * 374761393 + j * 668265263 + s * 974634777) & 0x7fffffff; n = ((n ^ (n >> 13)) * 1274126177) & 0x7fffffff; return ((n ^ (n >> 16)) & 0xffff) / 65535.
@njit(cache=True, fastmath=True)
def _vn(x, y, s):
    i, j = int(np.floor(x)), int(np.floor(y)); u, v = x - i, y - j; u, v = u * u * (3 - 2 * u), v * v * (3 - 2 * v)
    return (_h(i, j, s) * (1 - u) + _h(i + 1, j, s) * u) * (1 - v) + (_h(i, j + 1, s) * (1 - u) + _h(i + 1, j + 1, s) * u) * v
@njit(cache=True, fastmath=True)
def _paint(im, P, w, off, col, alpha, dry, var, rough, seed, clip, clipped):
    H, W = im.shape[:2]
    for k in range(len(off) - 1):
        a, b = off[k], off[k + 1]
        if b - a < 2: continue
        x0, x1, y0, y1 = 1e9, -1e9, 1e9, -1e9
        for i in range(a, b): x0 = min(x0, P[i, 0] - w[i]); x1 = max(x1, P[i, 0] + w[i]); y0 = min(y0, P[i, 1] - w[i]); y1 = max(y1, P[i, 1] + w[i])
        X0, X1, Y0, Y1 = max(0, int(x0) - 2), min(W, int(x1) + 3), max(0, int(y0) - 2), min(H, int(y1) + 3)
        if X1 <= X0 or Y1 <= Y0: continue
        C = np.full((Y1 - Y0, X1 - X0), -1e9, np.float32); S = np.zeros((Y1 - Y0, X1 - X0), np.float32); U = np.zeros((Y1 - Y0, X1 - X0), np.float32); run = 0.; wide = .5
        for i in range(a, b - 1):
            ax, ay, dx, dy = P[i, 0], P[i, 1], P[i + 1, 0] - P[i, 0], P[i + 1, 1] - P[i, 1]; l2 = dx * dx + dy * dy + 1e-9; l = np.sqrt(l2); m = max(w[i], w[i + 1]) + 2; wide = max(wide, w[i])
            for y in range(max(Y0, int(min(ay, ay + dy) - m)), min(Y1, int(max(ay, ay + dy) + m) + 2)):
                for x in range(max(X0, int(min(ax, ax + dx) - m)), min(X1, int(max(ax, ax + dx) + m) + 2)):
                    qx, qy = x + .5 - ax, y + .5 - ay; t = min(1., max(0., (qx * dx + qy * dy) / l2)); ex, ey = qx - t * dx, qy - t * dy; d = np.sqrt(ex * ex + ey * ey); ww = w[i] + (w[i + 1] - w[i]) * t; c = ww - d
                    if c > C[y - Y0, x - X0]: C[y - Y0, x - X0] = c; S[y - Y0, x - X0] = (d if qx * dy - qy * dx > 0 else -d) / max(ww, .6); U[y - Y0, x - X0] = run + t * l
            run += l
        nb = min(26., max(1.5, wide / 2.2)); sd = int(seed + k * 7919); D = dry[k]; R = rough[k]
        for y in range(Y0, Y1):
            for x in range(X0, X1):
                c = C[y - Y0, x - X0]
                if c < -1.5: continue
                s, u = S[y - Y0, x - X0], U[y - Y0, x - X0]
                if R > 0: c += (_vn(u * .22, (3. if s > 0 else 9.), sd) - .5) * 2 * R
                q = min(1., max(0., c + .5))
                if q <= 0: continue
                g = .5
                if wide > 2.5 and (D > 0 or var[k] > 0): g = .6 * _vn((s + 1) * nb, u / (wide * 5 + 12), sd) + .4 * _vn((s + 1) * nb * 2.3, u / (wide * 2 + 6), sd + 5)
                if D > 0:
                    e = D * (.35 + .65 * max(u / run, 1 - u / (.12 * run + 1))) + .18 * D * s * s; r = min(1., max(0., (g - e + .12) / .16)); q *= r * r * (3 - 2 * r)
                q *= alpha[k]
                if clipped: q *= clip[y, x]
                if q <= 0: continue
                v = 1 + (g - .5) * var[k]
                for ch in range(3): im[y, x, ch] += (col[k, ch] * v - im[y, x, ch]) * q
@njit(cache=True, parallel=True, fastmath=True)
def _lic(n, c, s, L):
    H, W = n.shape; out = np.zeros_like(n)
    for y in prange(H):
        for x in range(W):
            t, k = 0., 0.
            for sg in (-1., 1.):
                px, py = float(x), float(y); lx, ly = c[y, x] * sg, s[y, x] * sg
                for i in range(L):
                    ix, iy = int(px + .5), int(py + .5)
                    if ix < 0 or iy < 0 or ix >= W or iy >= H: break
                    t += n[iy, ix]; k += 1; vx, vy = c[iy, ix], s[iy, ix]
                    if vx * lx + vy * ly < 0: vx, vy = -vx, -vy
                    px += vx; py += vy; lx, ly = vx, vy
            out[y, x] = t / max(k, 1)
    return out
@njit(cache=True)
def _trace(sk):
    H, W = sk.shape; ys, xs = np.nonzero(sk); left = sk.copy(); pts = np.zeros((len(ys) * 2 + 10, 2), np.float32); off = [0]; n = 0; nb = np.zeros((H, W), np.uint8)
    for y, x in zip(ys, xs):
        for a in range(-1, 2):
            for b in range(-1, 2):
                if (a or b) and 0 <= y + a < H and 0 <= x + b < W and sk[y + a, x + b]: nb[y, x] += 1
    for turn in range(2):
        for y0, x0 in zip(ys, xs):
            if not left[y0, x0] or (turn == 0 and nb[y0, x0] != 1): continue
            y, x, vy, vx = y0, x0, 0., 0.; left[y, x] = False; pts[n, 0], pts[n, 1] = x, y; n += 1
            while True:
                best, by, bx = -9., -1, -1
                for a in range(-1, 2):
                    for b in range(-1, 2):
                        if (a or b) and 0 <= y + a < H and 0 <= x + b < W and left[y + a, x + b]:
                            q = (a * vy + b * vx) / np.sqrt(a * a + b * b + 0.)
                            if q > best: best, by, bx = q, y + a, x + b
                if by < 0: break
                vy, vx = vy * .75 + (by - y) * .25, vx * .75 + (bx - x) * .25; y, x = by, bx; left[y, x] = False; pts[n, 0], pts[n, 1] = x, y; n += 1
            off.append(n)
    return pts[:n], np.array(off)
