"""The Last Page, awake: what was written there has put on the paper. A cowl with nobody in it, a crown of torn leaves, and wings made of
nine pages. Eight each carry a word that an apprentice spoke. The ninth is still blank."""
from figure import *

PAPER, INK = 0xFFF3D2, 0x1D1434
LOOK = {'coat': PAPER, 'trim': 0xE9D3A0, 'accent': INK, 'glow': 0xA6FF1A,
        'colours': {'paper': PAPER, 'worn': 0xE3C78F, 'edge': 0xFFFBEA, 'blot': INK, 'wet': 0x4B3A7E, 'text': 0x8D7170, 'cord': 0x8A5A3C, 'glove': 0x483A7A, 'jacket': INK}}
SHOW = {'scale': 1.17, 'idle': {
    'hips': [0, 0.985, 0], 'pelvis': [0, 0.05, 0], 'chest': [-0.06, 0.05, 0.02], 'head': [0.12, 0.05, 0.13], 'left': [0.46, 1.2, 0.26], 'palm': [-1.1, -0.3, -1.9],
    'grip': [-0.45, 1.03, 0.24], 'staff': [0, 0, 0.09], 'feet': [[0.075, 0.1, 0.03, 0, 0.12], [-0.075, 0.1, 0, 0, -0.16]]}}

SWATCHES += ['paper', 'worn', 'edge', 'blot', 'wet', 'cord']
REGIONS |= {'wing': (288, 16, 112, 176, 112, 176), 'shoulder': (400, 16, 112, 176, 112, 176), 'coat': (0, 192, 128, 192, 128, 192), 'crest': (128, 192, 64, 192, 64, 192),
            'plain': (192, 192, 192, 192, 192, 192), 'robe': (384, 192, 128, 192, 128, 192), 'cowl': (0, 384, 256, 72, 256, 72), 'bell': (0, 456, 256, 56, 256, 56)}

blot = at_swatch('blot')
nothing = lambda u, v: (u * 0, v * 0)
ROBE = np.array([[1.12, 0.11, 0.09], [1.0, 0.14, 0.118], [0.87, 0.158, 0.138], [0.7, 0.166, 0.15], [0.52, 0.176, 0.162], [0.35, 0.196, 0.184], [0.18, 0.24, 0.23], [0.06, 0.34, 0.33], [0.018, 0.47, 0.46]])


def follow(p, i):
    """What hangs from the shoulders down one leg."""
    y = p[:, 1]
    levels = [y > 1.0, y > 0.7]
    return np.select(levels, [HIPS, HIPS], THIGH + i), np.select(levels, [CHEST, THIGH + i], SHIN + i), np.select(levels, [smooth(1.03, 1.2, y), smooth(1.0, 0.84, y)], smooth(0.57, 0.43, y))


def legs(p):
    """Around both legs, slit behind: each side follows its own leg, only the front is shared."""
    x, y, z = p.T
    level = np.where(y > 0.95, HIPS, np.where(y > 0.46, THIGH, SHIN))
    return level, np.where(level == HIPS, HIPS, level + 1), np.where(z < 0, x < 0, smooth(0.09, -0.09, x))


def leaf(mesh, path, out, bind, region, seed, inner=None, shown=1.0, nu=5, nv=5, torn=0.2, fold=0.0, curl=0.0, thick=0.009, **more):
    """A torn page along rows of [x, y, z, half width], its painted side towards out. shown: how much of the painting.
    fold creases it down the middle, curl rolls its sides."""
    rng = np.random.default_rng(seed)
    dense = sample(path, np.linspace(0, 1, 40))
    centre, side, up = frames(dense[:, :3], out)
    bite = rng.random(nu + 1) * torn
    bite[seed % 2::2] *= 0.25
    nick = rng.random((2, nv + 1)) * 0.18

    def surface(u, v):
        x, k = u * 2 - 1, (v - np.interp(u, np.linspace(0, 1, nu + 1), bite) * v ** 5) * 39
        pick = lambda table: np.stack([np.interp(k, np.arange(40), table[:, c]) for c in range(table.shape[1])], -1)
        ragged = 1 - np.where(x < 0, *[np.interp(v, np.linspace(0, 1, nv + 1), n) for n in nick])
        w = pick(dense)[..., 3] * ragged
        return pick(centre) + pick(side) * (x * w)[..., None] + pick(up) * ((fold * abs(x) + curl * x * x) * w)[..., None]
    mesh.cloth(surface, nu, nv, on(region, fv=lambda u, v: v * shown), on(inner or region), bind, thick=thick, rim=at_swatch('edge'), **more)


def word(mesh, at_, n, seed, bone, high=0.012, thick=0.006, tone=0.6, **more):
    """A word in joined-up light, some letters tall. at_(t) with t 0 to 1 gives the points of its line and the way up."""
    rng = np.random.default_rng(seed)
    t = np.linspace(0, 1, n + 1)
    rise = np.where(np.arange(n + 1) % 2, 0.35 + 1.3 * rng.random(n + 1) ** 3, -0.4 - 0.7 * rng.random(n + 1) ** 4) * high
    centre, up = at_(t)
    mesh.grid(np.stack([centre + up * (rise + k * thick)[:, None] for k in (-1, 1)]), nothing, bone, wrap=False, flip=False, shade=tone, **more)


def dress(f):
    body(f); robe(f); coat(f); sleeves(f); mantle(f); f.hands()
    cowl(f); wings(f); pen(f)


# ---- the ink ----
def body(f):
    f.torso()
    chest = sample([list(r) + [0] * (5 - len(r)) for r in TORSO], np.linspace(0, 1, 60))
    # Torn open from the throat down, and light behind it
    y = np.linspace(1.4, 1.13, 10)
    w = 0.032 * np.sin(PI * np.linspace(0.06, 0.97, 10)) ** 0.7 * np.where(np.arange(10) % 2, 0.6, 1.1)
    z = np.interp(y, chest[:, 0], chest[:, 4] + chest[:, 2]) + 0.012
    spine = lambda p: (np.where(p[:, 1] < 1.2, HIPS, CHEST), CHEST, np.where(p[:, 1] < 1.2, smooth(1.0, 1.2, p[:, 1]), 0))
    row = lambda side: np.stack([0.006 * np.sin(y * 60) + side * w, y, z - 0.012 * abs(side)], 1)
    f.light.grid(np.stack([row(-1), row(0), row(1)], 1)[::-1], nothing, spine, wrap=False, flip=False, shade=np.tile([0.3, 0.75, 0.3], 10))
    for y, r in ((1.062, 0.172), (1.082, 0.168)):
        f.body.loft([[y - 0.009, r - 0.008, r * 0.8 - 0.008], [y, r + 0.005, r * 0.8 + 0.005], [y + 0.009, r - 0.008, r * 0.8 - 0.008]], 16, 2, at_swatch('cord'), HIPS, cap=False)


def robe(f):
    """A column of ink that runs out over the floor. The sentence is written down its front, and the ninth line stops in the middle."""
    run = np.random.default_rng(5).random((15, 1))
    run[-1] = run[0]

    def skirt(u, v):
        a, k = lerp(0.03 - PI, PI - 0.03, u), sample(ROBE, v)
        pool = 1 + 0.6 * smooth(0.8, 1, v) * (sample(run, u)[..., 0] - 0.35)
        fold = 1 + 0.1 * v * np.cos(a * 8 + PI) * smooth(0.35, 0.8, abs(a))
        return np.stack([np.sin(a) * k[..., 1] * fold * pool, k[..., 0], np.cos(a) * k[..., 2] * fold * pool], -1)
    f.body.cloth(skirt, 41, 9, on('robe', lambda u, v: abs(u * 2 - 1)), blot, legs, rim=blot)
    for k in range(9):
        y = 0.96 - k * 0.075
        rx, rz = [np.interp(-y, -ROBE[:, 0], ROBE[:, c]) for c in (1, 2)]
        for j, (a, b) in enumerate(((-1, -0.35), (-0.15, 0.3), (0.48, 1)) if k % 2 else ((-1, -0.1), (0.1, 1))):
            if k == 8 and j == 1:
                break
            def line(t, a=a, b=b, y=y, rx=rx, rz=rz):
                x = lerp(a, b, t) * 0.072
                return np.stack([x, 0 * x + y, rz * np.sqrt(1 - (x / rx) ** 2) + 0.014], 1), np.array([0, 1, 0])
            word(f.light, line, 7 if k % 2 else 10, k * 5 + j, legs, 0.013, 0.0055, 0.55)


# ---- the paper ----
def coat(f):
    """Long pages from the shoulders to the floor, open in front, soaked at the ends."""
    fall = np.array([[1.45, 0.12, 0.09], [1.36, 0.165, 0.122], [1.25, 0.16, 0.13], [1.1, 0.142, 0.122], [1.03, 0.16, 0.14], [0.9, 0.205, 0.185], [0.72, 0.245, 0.225], [0.52, 0.285, 0.265], [0.34, 0.33, 0.31], [0.13, 0.4, 0.38]])
    for row, (angles, top, low, lift, n) in enumerate(((np.linspace(0.62, 2 * PI - 0.62, 8), 0.98, 0.15, 0.0, 5), (np.linspace(0.52, 2 * PI - 0.52, 8), 1.44, 0.56, 0.02, 7))):
        for k, a in enumerate(angles):
            rows, side = [], abs(math.sin(a)) > 0.75
            start, end = (1.3 if row and side else top), low + (0.13, 0, 0.17, 0.04, 0, 0.12, 0.05, 0.02)[k] * (1.4 if row else 1)
            for y in np.linspace(start, end, 7):
                rx, rz = [np.interp(-y, -fall[:, 0], fall[:, c]) + lift + 0.007 * (k % 2) for c in (1, 2)]
                rows.append([math.sin(a) * rx, y, math.cos(a) * rz, (rx + rz) * 0.255])
            i, back = 0 if math.sin(a) >= 0 else 1, math.cos(a) < -0.2
            hold = lambda p, i=i, back=back: follow(p, i) if not back else (HIPS, np.where(p[:, 1] > 1.0, CHEST, THIGH + i), np.where(p[:, 1] > 1.0, smooth(1.03, 1.2, p[:, 1]), smooth(1.0, 0.5, p[:, 1]) * 0.4))
            leaf(f.body, rows, (math.sin(a), 0.1, math.cos(a)), hold, 'coat', 10 * row + k, 'plain', 0.75 if row else 1, 5, n, 0.2, curl=-0.2, sway=lambda p, a=a: smooth(0.95, 0.2, p[:, 1]) * 0.22 * smooth(0.2, 1.2, min(a, 2 * PI - a)))


def sleeves(f):
    for i, s in enumerate((1, -1)):
        arm = arm_space(s)
        reach = lambda p, i=i: (np.where(p[:, 1] > -0.14, CHEST, ARM + i), np.where(p[:, 1] > -0.14, ARM + i, FOREARM + i), np.where(p[:, 1] > -0.14, smooth(0.06, -0.03, p[:, 1]), smooth(-0.2, -0.32, p[:, 1])))
        f.body.tube([[0, 0.05, 0, 0.034], [0, 0.01, 0, 0.06], [0, -0.08, 0, 0.056], [0, -0.18, 0, 0.05], [0, -0.265, 0, 0.05], [0, -0.38, 0, 0.042], [0, -0.54, 0, 0.028]], front, 9, 11, blot, reach, at=arm, cap=False)
        bell = [[-0.17, 0.056, 0.058], [-0.27, 0.064, 0.068, 0, 0.004], [-0.37, 0.084, 0.096, 0, 0.018], [-0.47, 0.112, 0.128, 0, 0.026], [-0.46, 0.1, 0.116, 0, 0.026], [-0.36, 0.05, 0.055]]

        def hang(p, a, v):
            jag = np.where(np.round(a / (2 * PI) * 18) % 2 == 0, 0.03, -0.02) * np.where(np.round(a / (2 * PI) * 18) % 3 == 0, 1.6, 1)
            return p + np.stack([0 * p[..., 0], -smooth(0.35, 0.62, v) * (0.13 * (0.5 + 0.5 * np.cos(a)) ** 2 + jag) * (v < 0.95), 0 * p[..., 0]], 2)
        half = lambda p, i=i: (ARM + i, FOREARM + i, smooth(-0.2, -0.32, p[:, 1]))
        f.body.loft(bell, 18, 8, on('bell', lambda u, v: u, lambda u, v: v * 1.35), half, at=arm, cap=False, shape=hang, sway=lambda p: smooth(-0.42, -0.65, p[:, 1]) * 0.12)


def mantle(f):
    """Pages laid over the shoulders like feathers, the lowest row stiff and wide."""
    drape = lambda p: (CHEST, np.where(p[:, 0] > 0, ARM, ARM + 1), smooth(0.11, 0.3, abs(p[:, 0])) * 0.7)
    for row, (angles, start, reach_, wide) in enumerate(((np.linspace(0.75, 2 * PI - 0.75, 8), 0.1, 1.05, 0.14), (np.linspace(0.5, 2 * PI - 0.5, 7), 0.0, 0.7, 0.125))):
        for k, a in enumerate(angles):
            x, z = math.sin(a), math.cos(a)
            rows, far = [], reach_ * (1 + 0.16 * abs(x) ** 3 - 0.1 * (k % 2))
            for q in np.linspace(start, far, 5):
                rx, y, rz = sample([[0.066, 1.51, 0.066], [0.14, 1.495, 0.105], [0.22, 1.462, 0.14], [0.3, 1.41, 0.17], [0.375, 1.335, 0.195], [0.43, 1.25, 0.215]], min(q / 1.16, 1))
                rows.append([x * rx, y + 0.022 * row + 0.005 * (k % 2), z * rz, wide * lerp(0.42, 1.1, q / far)])
            leaf(f.body, rows, (x, 1.4, z), drape, 'shoulder', 40 + 10 * row + k, 'plain', nu=5, nv=3, torn=0.2, curl=-0.2, thick=0.012, sway=lambda p: smooth(1.35, 1.2, p[:, 1]) * 0.08)


def cowl(f):
    """Folded, not sewn: a sharp ridge over the brow, and the dark inside."""
    worn = {'rest': head_rest}
    f.body.loft([[-0.03, 0.05, 0.05], [0.03, 0.085, 0.085], [0.14, 0.118, 0.12], [0.25, 0.115, 0.12], [0.34, 0.05, 0.05]], 12, 7, at_swatch('ink'), HEAD, at=place(0, 0, -0.012), **worn)
    shape = np.array([[0.185, 0.128, 0.2, 0.15], [0.13, 0.152, 0.225, 0.148], [0.03, 0.17, 0.235, 0.14], [-0.08, 0.155, 0.215, 0.125], [-0.155, 0.1, 0.17, 0.09], [-0.195, 0.001, 0.12, 0.05]])

    def hood(u, v):
        a = lerp(-2.35, 2.35, u)
        z, rx, ry, cy = np.moveaxis(sample(shape, v), -1, 0)
        ridge, low = np.exp(-(a / 0.3) ** 2), smooth(1.5, 2.35, abs(a))
        return np.stack([np.sin(a) * rx * (1 + 0.25 * low * (1 - v)), cy + np.cos(a) * ry + 0.055 * ridge * (1 - v), z + (0.05 * ridge - 0.07 * low) * (1 - v) ** 2], -1)
    f.body.cloth(hood, 22, 7, on('cowl'), at_swatch('ink'), HEAD, thick=0.016, facing=-1, rim=at_swatch('edge'), **worn)
    # The crown: pages folded lengthwise and stood on end, some sharp, some torn off. The tallest has a bent corner
    for k, (x, tall, wide, tip, bend) in enumerate(((0, 0.7, 0.095, 0.02, 0.1), (0.075, 0.44, 0.08, 0.5, 0.03), (-0.075, 0.54, 0.08, 0.02, -0.05), (0.135, 0.33, 0.065, 0.02, 0.07), (-0.135, 0.29, 0.065, 0.5, -0.04))):
        low, z = 0.36 - 7 * x * x, 0.05 - 0.45 * abs(x)
        rows = [[x * (1 + 0.55 * q) + bend * q ** 5, low - 0.05 + tall * q, z - 0.05 * q - 0.13 * q * q, wide * lerp(w, w * tip * 2, q ** 4)] for q, w in ((0, 0.85), (0.2, 1), (0.4, 0.93), (0.6, 0.78), (0.8, 0.6), (1, 0.5))]
        leaf(f.body, rows, (x * 3, 0, 1), HEAD, 'crest', 72 + k, nu=4 if tip > 0.1 else 2, nv=7, torn=0.22 if tip > 0.1 else 0, fold=-0.5, thick=0.014, sway=lambda p: smooth(0.6, 1, p[:, 1]) * 0.05, **worn)
    # Two eyes. One of them has run
    for s in (1, -1):
        u, v = np.meshgrid(np.linspace(0, 1, 7), np.linspace(-1, 1, 3))
        x = 0.018 + 0.074 * u
        y = 0.004 + 0.02 * u ** 1.3 + v * 0.013 * np.sin(PI * np.clip(u, 0.02, 0.98)) ** 0.7
        f.light.grid(np.stack([s * x, y, 0.135 - 4 * x * x], 2)[:, ::s], nothing, EYES, wrap=False, flip=False, rest=place(0, HEAD_Y + EYE_Y, 0), shade=np.repeat([0.5, 1, 0.5], 7))
    run = np.array([[0.151, 0.006], [0.12, 0.004], [0.075, 0.0032], [0.045, 0.0065], [0.034, 0.001]])[::-1]
    f.light.grid(np.stack([np.stack([-0.05 + k * run[:, 1], run[:, 0], 0 * run[:, 0] + 0.127], 1) for k in (-1, 1)], 1), nothing, HEAD, wrap=False, flip=False, rest=head_rest, shade=0.45)


def wings(f):
    """Nine pages behind the shoulders, like a book thrown open, black where they are bound. The right side is torn."""
    # degrees from straight up, length, how torn
    pages = ((38, 0.8, 0.12), (60, 0.96, 0.14), (82, 1.04, 0.1), (104, 0.95, 0.16), (127, 0.78, 0.12), (-42, 0.74, 0.12), (-65, 0.88, 0.1), (-90, 0.55, 0.45), (-120, 0.74, 0.14))
    for k, (turn, far, torn) in enumerate(pages):
        x, y = math.sin(math.radians(turn)), math.cos(math.radians(turn))
        at = lambda r, k=k: np.array([x * r, 1.4 + y * r - 0.05 * r * r, -0.23 - 0.022 * (k % 2) - 0.16 * r * r])
        rows = [[*at(far * q), 0.16 * w] for q, w in ((0.08, 0.2), (0.3, 0.6), (0.55, 0.98), (0.8, 1.04), (1, 1.08))]
        leaf(f.body, rows, (0, 0.1, 1), CHEST, 'wing', 90 + k, nu=6, nv=6, torn=torn, curl=0.12, thick=0.012, sway=lambda p, far=far: smooth(0.6 * far, far, np.hypot(p[:, 0], p[:, 1] - 1.4)) * 0.12)
        if k != 7:
            up = np.array([x, y, 0]) * (1 if y > -0.1 else -1)
            across = np.array([up[1], -up[0], 0])
            for d, wide in ((0.4, 0.18), (0.47, 0.1)):
                word(f.light, lambda t: (at(far * d) + [0, 0, 0.02] + across * ((t - 0.5) * wide)[:, None], up), 17, k, CHEST, 0.011, 0.0055, 0.55)
    for k, (x, y, z, turn, wide) in enumerate(((0.62, 2.14, -0.4, 0.5, 0.07), (1.02, 1.98, -0.42, 1.0, 0.055), (-0.76, 1.95, -0.45, -0.9, 0.06))):  # torn off
        d, c = np.array([math.sin(turn), math.cos(turn), 0.25]) * wide * 1.3, np.array([x, y, z])
        leaf(f.body, [[*(c - d), wide], [*c - [0, 0, 0.03], wide], [*(c + d), wide]], (0.3, 0.2, 1), CHEST, 'shoulder', 110 + k, nu=3, nv=3, torn=0.3, curl=0.3, thick=0.012, sway=0.3)
    back = [[0, 1.5, -0.13, 0.08], [0, 1.44, -0.25, 0.13], [0, 1.25, -0.3, 0.15], [0, 0.95, -0.31, 0.17], [0, 0.66, -0.37, 0.18]]
    leaf(f.body, back, (0, 0.1, -1), lambda p: (CHEST, HIPS, smooth(1.35, 0.95, p[:, 1])), 'coat', 100, 'plain', 0.8, 6, 7, 0.16, curl=-0.2, thick=0.012, sway=lambda p: smooth(1.1, 0.6, p[:, 1]) * 0.12)


# ---- the staff: a pen as long as a spear, its shaft a rolled page ----
def pen(f):
    body, light = f.body, f.light
    body.tube([[0, -0.98, 0, 0.012], [0, -0.7, 0, 0.0175], [0, 0, 0, 0.019], [0, 0.5, 0, 0.021], [0, 0.66, 0, 0.026]], front, 8, 10, on('shaft', fv=lambda u, v: (v * 2) % 1.0001), STAFF, cap=False)
    body.loft([[-1.08, 0.001, 0.001], [-1.0, 0.014, 0.014], [-0.93, 0.026, 0.026], [-0.9, 0.014, 0.014]], 7, 4, blot, STAFF, cap=False)
    for y, r in ((0.1, 0.027), (0.125, 0.027), (0.56, 0.03), (0.585, 0.03)):
        body.loft([[y - 0.012, 0.016, 0.016], [y, r, r], [y + 0.012, 0.016, 0.016]], 8, 2, at_swatch('cord'), STAFF, cap=False)
    body.loft([[0.63, 0.02, 0.02], [0.645, 0.042, 0.042], [0.7, 0.046, 0.046], [0.74, 0.03, 0.03]], 9, 3, blot, STAFF, cap=False)
    nib = np.array([[0.69, 0.034, 0], [0.75, 0.066, 0], [0.8, 0.118, 0.002], [0.85, 0.136, 0.004], [0.9, 0.124, 0.02], [0.955, 0.106, 0.042], [1.01, 0.09, 0.042], [1.065, 0.074, 0.02], [1.12, 0.06, 0.005], [1.18, 0.044, 0.004], [1.25, 0.027, 0.003], [1.35, 0.005, 0.001]])
    for s in (1, -1):
        def half(u, v, s=s):
            y, far, near = np.moveaxis(sample(nib, v), -1, 0)
            x = lerp(near, far, u)
            return np.stack([s * x, y, 0.02 - 2 * x * x], -1)
        body.cloth(half, 3, 12, on('metal', fv=lambda u, v: 1 - v), on('metal', fv=lambda u, v: 1 - v), STAFF, thick=0.014, facing=-s, rim=at_swatch('trimdark'), at=place(0, 0, 0, 0, 0.35))
    f.gem(place(0, 0, 0), 0.034, 0.062, CRYSTAL)
    flame = lambda path, tone: light.tube(path, front, 5, 6, nothing, STAFF, shade=np.repeat(np.linspace(tone, tone * 0.5, 7), 5), cap=False)
    flame([[0, 1.2, 0.02, 0.001], [0, 1.27, 0.02, 0.022], [0.008, 1.35, 0.02, 0.03], [-0.012, 1.43, 0.015, 0.018], [0.014, 1.53, 0.01, 0.001]], 1)
    flame([[0.02, 1.27, 0.02, 0.001], [0.036, 1.33, 0.02, 0.013], [0.03, 1.39, 0.02, 0.009], [0.046, 1.45, 0.02, 0.001]], 0.5)
    leaf(body, [[0.02, 0.6, 0.02, 0.05], [0.07, 0.56, 0.05, 0.062], [0.1, 0.45, 0.03, 0.07], [0.085, 0.33, 0.0, 0.07], [0.12, 0.22, -0.03, 0.06]], (0.5, 0.2, 1), STAFF, 'shoulder', 121, nu=4, nv=6, torn=0.25, curl=0.2, sway=lambda p: smooth(0.55, 0.2, p[:, 1]) * 0.3)


# ---- painting ----
def paint(atlas, c):
    paper, worn, ink, wet, text = c['paper'], c['worn'], c['blot'], c['wet'], c['text']

    def writing(s, x0, x1, y0, y1, step=13.0, size=2.6):
        """Rows of joined-up letters, with gaps between the words."""
        row = np.floor((s.Y - y0) / step)
        mid = y0 + (row + 0.5) * step
        wave = np.sin(s.X * 1.15 + row * 2.1) * (0.6 + 0.4 * np.sin(s.X * 0.31 + row * 4))
        gap = np.sin(s.X * 0.21 + row * 1.9) > 0.86
        end = x1 - 14 * (np.sin(row * 5.3) * 0.5 + 0.5)
        s.fill((abs(s.Y - mid - wave * size) < 1.25) & ~gap & (s.X > x0) & (s.X < end) & (s.Y > y0) & (s.Y < y1), text)

    def soak(s, level, depth, seed, below=True):
        """Ink creeping in from one end: fingers, then drops ahead of them."""
        rng = np.random.default_rng(seed)
        reach = sample(rng.random((15, 1)) ** 1.6, s.X[0] / s.w)[:, 0] * depth
        y = s.Y if below else s.h - s.Y
        s.fill(y > level - reach - 3.5, wet)
        s.fill(y > level - reach, ink)
        for ex, ey in rng.random((14, 2)):
            s.fill(np.hypot(s.X - ex * s.w, y - level + depth * (0.5 + ey * 0.9)) < 1.2 + 2.2 * (1 - ey), ink)

    def sheet(name, base=paper):
        s = Sheet(atlas, name, base)
        edge = np.minimum(np.minimum(s.X, s.w - s.X), np.minimum(s.Y, s.h - s.Y))
        s.fill(edge < 5 + 2.5 * np.sin(s.X * 0.4) * np.sin(s.Y * 0.33), worn)
        return s

    s = sheet('wing')
    writing(s, 14, 100, 8, 168, 15, 3)
    soak(s, 118, 46, 1, False)
    s.done()
    s = sheet('shoulder')
    s.fill(s.Y < 40, worn, 0.6)
    writing(s, 14, 100, 40, 164, 17, 3.4)
    s.done()
    s = sheet('coat')
    writing(s, 14, 116, 12, 120, 15, 3)
    soak(s, 172, 52, 4)
    s.done()
    s = sheet('crest')
    s.fill(s.X > 32, worn, 0.5)  # the far side of the fold
    writing(s, 5, 66, 50, 190, 15, 3)
    soak(s, 158, 40, 6, False)
    s.done()
    s = sheet('plain', lerp(worn, wet, 0.3))
    s.fill(s.Y > 120, ink, 0.55)
    s.done()

    s = Sheet(atlas, 'robe', ink)
    for k in range(7):
        x = 12 + k * 18
        s.fill(s.line([(x, 20 + 9 * (k % 3)), (x + 5, 90), (x - 2, 188)], (3.2, 0.6)), wet)
    s.done()

    s = Sheet(atlas, 'cowl', paper)
    mid = abs(s.X - s.w / 2)
    s.fill(mid < 2.2, worn)
    for k in range(4):
        s.fill((abs(s.Y - 20 - k * 13 - 2.4 * np.sin(s.X * 1.1 + k)) < 1.2) & (mid > 24) & (mid < 104) & (np.sin(s.X * 0.17 + k * 2) < 0.8), text)
    s.fill(s.Y < 6, worn)
    s.fill(mid > 112 - 5 * np.sin(s.Y * 0.5), ink)
    s.done()
    s = Sheet(atlas, 'bell', paper)
    writing(s, 0, 270, 2, 26, 12, 2.6)
    soak(s, 40, 18, 9)
    s.done()
    s = Sheet(atlas, 'torso', ink)
    for d in (-1, 1):
        for k in range(4):
            s.fill(s.line([(96 + d * 14, 34 + k * 20), (96 + d * 40, 26 + k * 20), (96 + d * 70, 34 + k * 20)], (2.4, 0.6)), wet)
    s.done()

    s = Sheet(atlas, 'shaft', paper)
    s.fill(((s.X / s.w + s.Y / 20) % 1) < 0.22, text)
    s.fill(((s.X / s.w + s.Y / 20) % 1) > 0.86, worn)
    s.done()
    # The nib: v runs down from the point, which has been dipped
    s = Sheet(atlas, 'metal', c['edge'])
    s.fill(s.X > 26, worn)
    s.fill(abs(s.X - 21) < 1.2, text)
    s.fill(s.Y < 24 + 5 * np.sin(s.X * 0.5), ink)
    s.done()
