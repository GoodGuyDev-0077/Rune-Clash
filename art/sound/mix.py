"""Mixes the game's sounds from real recordings: python art/sound/mix.py [name ...]. Needs numpy, scipy and ffmpeg.

recipes.py says which recording goes where. The recordings are fetched once, into art/sound/raw (not in git): CC0 clips of
FSD50K (people's field recordings from Freesound), the drums, gongs, horns and harp of the CC0 library VSCO 2, and Musopen's
quartet and orchestra. SOURCES.md lists every one with its author.
"""
import os, subprocess, sys, urllib.error, urllib.parse, urllib.request
import numpy as np
from scipy.signal import butter, fftconvolve, resample_poly, sosfiltfilt

HERE = os.path.dirname(os.path.abspath(__file__))
RAW = os.path.join(HERE, 'raw')
OUT = os.path.join(HERE, '..', '..', 'src', 'sounds')
SR = 44100
CLIPS = 'https://huggingface.co/datasets/Fhrozen/FSD50k/resolve/main/clips/{}/{}.wav'
VSCO = 'https://raw.githubusercontent.com/sgossner/VSCO-2-CE/HEAD/'
MUSOPEN = 'https://archive.org/download/MusopenKickstarterRecordings/Musopen%20DVD.zip/Musopen%20DVD%2F'


def fetch(url, path):
    if not os.path.exists(path):
        os.makedirs(RAW, exist_ok=True)
        with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'sound-mixer'}), timeout=300) as r, open(path + '.part', 'wb') as f:
            while part := r.read(1 << 20):
                f.write(part)
        os.replace(path + '.part', path)
    return path


def decode(path, channels=1):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-ac', str(channels), '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).reshape(-1, channels).astype(np.float64)


def clip(number):
    """A recording from FSD50K by its number on Freesound, or an instrument by its path in VSCO 2."""
    if isinstance(number, str):
        return decode(fetch(VSCO + urllib.parse.quote(number), os.path.join(RAW, number.split('/')[-1])))[:, 0]
    for part in ('dev', 'eval'):
        path = os.path.join(RAW, f'{number}.wav')
        try:
            return decode(fetch(CLIPS.format(part, number), path))[:, 0]
        except urllib.error.HTTPError:
            continue
    raise FileNotFoundError(number)


def piece(name, channels=2):
    return decode(fetch(MUSOPEN + urllib.parse.quote(name, safe=''), os.path.join(RAW, name.split('/')[-1])), channels)


def db(x):
    return 10 ** (x / 20)


def band(x, low=None, high=None):
    if low: x = sosfiltfilt(butter(2, low, 'highpass', fs=SR, output='sos'), x, axis=0)
    if high: x = sosfiltfilt(butter(2, high, 'lowpass', fs=SR, output='sos'), x, axis=0)
    return x


def fade(x, a, r):
    """Fades in over a seconds and out over r, both smooth."""
    x = x.copy()
    for n, side in ((int(a * SR), 1), (int(r * SR), -1)):
        n = min(n, len(x))
        if n > 1:
            ramp = (0.5 - 0.5 * np.cos(np.linspace(0, np.pi, n))).reshape((-1,) + (1,) * (x.ndim - 1))
            x[::side][:n] *= ramp
    return x


def pitched(x, rate):
    """Faster and higher, or slower and lower, like a tape."""
    if rate == 1: return x
    up, down = 100, round(100 * rate)
    return resample_poly(x, up, down, axis=0)


def loud(x):
    """How loud the loudest 0.2 s are, weighted roughly like an ear. Bass counts 9 dB less: small speakers hardly play it, but it
    still takes room in the mix."""
    w = int(0.2 * SR)
    power = lambda y: 10 * np.log10(fftconvolve(np.pad(y ** 2, (0, w)), np.ones(w) / w, 'valid').max() + 1e-12)
    return max(power(band(x, 150, 9000)), power(x) - 9)


def hall(x, wet, seconds):
    """The ruin around the duel: a short tail that gets darker, off stone."""
    if not wet: return x
    rng = np.random.default_rng(7)
    n = int(seconds * SR)
    t = np.arange(n) / SR
    noise = rng.standard_normal(n)
    tail = band(noise, 200, 6500) * np.exp(-6.9 * t / seconds) * 0.6 + band(noise, 200, 1800) * np.exp(-4.5 * t / seconds) * 0.6
    tail[:int(0.012 * SR)] = 0
    tail = fade(tail, 0, seconds * 0.3)
    tail /= np.sqrt((tail ** 2).sum())
    y = fftconvolve(np.pad(x, (0, n)), tail)[:len(x) + n]
    return np.pad(x, (0, n)) + y * wet


def layer(number, gain=0, at=0, start=0, length=None, rate=1, low=None, high=None, a=0.003, r=0.08, back=False, bend=None):
    """One recording in a mix. gain in dB, over the loudness all are first brought to; at: when it starts; start and length: which
    part of the recording, in seconds; rate: pitch and speed; low, high: cut below and above; a, r: fades; back: backwards."""
    x = clip(number)[int(start * SR):]
    if length: x = x[:int(length * SR)]
    if back: x = x[::-1]
    x = pitched(x, rate)
    if bend:  # the pitch slides, from the first rate to the second
        pace = np.linspace(*bend, len(x))
        pos = np.cumsum(pace)
        pos = pos[pos < len(x) - 1]
        x = np.interp(pos, np.arange(len(x)), x)
    x = fade(band(x, low or 45, high), a, r)  # nothing in a game plays what is below 45 Hz
    return int(at * SR), x * db(gain - 20 - loud(x))


def mixed(layers, level=-20, wet=0.12, tail=0.7, length=None, end=None):
    parts = [layer(*p) if isinstance(p, tuple) else layer(**p) for p in layers]
    x = np.zeros(max(at + len(y) for at, y in parts))
    for at, y in parts: x[at:at + len(y)] += y
    x = hall(x, wet, tail)
    if length: x = x[:int(length * SR)]
    x *= db(level - loud(x))
    # Peaks bend instead of being cut off.
    knee = 0.6
    m = np.abs(x)
    if m.max() > 1.8: print('  bent hard:', round(m.max(), 1), 'over 1 for', round((m > 1).sum() / SR * 1000), 'ms')
    x = np.where(m > knee, np.sign(x) * (knee + (0.95 - knee) * np.tanh((m - knee) / (0.95 - knee))), x)
    heard = np.where(np.abs(x) > 0.0015)[0]
    x = x[max(0, heard[0] - 30):heard[-1] + 1]
    return fade(x, 0.001, end if end is not None else min(0.25, len(x) / SR * 0.3))


def looped(x, start, end, blend=1.0, spare=0.5):
    """x up to end, where it fades into what comes before start: a player can jump from end back to start without a seam. A spare
    half second follows, so a decoder that shifts an MP3 a little can't open a gap at the jump."""
    s, e, b, n = (int(v * SR) for v in (start, end, blend, spare))
    ramp = np.linspace(0, np.pi / 2, b).reshape((-1,) + (1,) * (x.ndim - 1))
    seam = x[e - b:e] * np.cos(ramp) + x[s - b:s] * np.sin(ramp)
    return np.concatenate([x[:e - b], seam, x[s:s + n]])


def even(x, share=0.5):
    """Brings quiet and loud passages closer together, slowly: a concert hall allows more of a difference than a phone."""
    power = np.convolve((x ** 2).mean(axis=1)[::441], np.hanning(500) / np.hanning(500).sum(), 'same')
    level = np.interp(np.arange(len(x)), np.arange(len(power)) * 441, 10 * np.log10(power + 1e-9))
    return x * db(share * np.clip(np.median(level) - level, -12, 12))[:, None]


def save(name, x, quality='5'):
    os.makedirs(OUT, exist_ok=True)
    channels = 1 if x.ndim == 1 else x.shape[1]
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', str(channels), '-i', '-', '-map_metadata', '-1',
                    '-c:a', 'libmp3lame', '-q:a', quality, os.path.join(OUT, name + '.mp3')], input=x.astype(np.float32).tobytes(), check=True)


if __name__ == '__main__':
    sys.path.insert(0, HERE)
    from recipes import SOUNDS
    wanted = sys.argv[1:] or list(SOUNDS)
    for name in wanted:
        make = SOUNDS[name]
        print(name)
        save(name, make() if callable(make) else mixed(**make))
    print(len(wanted), 'sounds')
