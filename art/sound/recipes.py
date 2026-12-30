"""Which recordings make up which sound. A name with .1, .2 is one of several versions, chosen by chance in the game.

Numbers are Freesound clips, paths are instruments of VSCO 2. A layer: recording, gain in dB, when it starts, and from where and
how long the recording is used, in seconds. mix.py explains the rest.
"""
from mix import SR, db, even, fade, layer, looped, loud, piece

PERC = 'VSCO 1 Percussion/'
GONG = PERC + 'varMetal/Gong/gong_'
BASS_DRUM = PERC + 'drums/bass/bdrum_'
WAR_DRUM = PERC + 'drums/other/ethnic/giant/mallet/EthnicLargeMallet_hit_ff_1.wav'
STICK_DRUM = PERC + 'drums/other/ethnic/giant/sticks/EthnicLargeSticks_hit_fff_1.wav'
WOOD = PERC + 'varWood/log_drum/slitdrum2_mp_'
HORN = 'Brass/F Horn/sus/MOHorn_sus_'
HARP = 'Strings/Harp/KSHarp_'
GLOCK = 'Percussion/Glock/glock_medium_'
NEPAL = 'Miscellania Raw/Misc 2/NepaleseBells/'
BELL_TREE = 'Percussion/BellTree_Stroke1_v1_Sum.wav'
CYMBAL_SWELL = PERC + 'varMetal/Cymbals/susp/susp_hit_softmall_roll2_cresc.wav'
BRAKE_DRUM = PERC + 'varMetal/various/brake_mf_1.wav'
CELLOS = 'Strings/Cello Section/trem/trem_G1_v2_1.wav'
BASSES = 'Strings/Solo Contrabass/Trem/BKCtbss_Trem_'
VIOLINS = 'Strings/Violin Section/Trem/VlnEns_Trem_'

MATCH, TORCH, TORCH_PASS, BLAZE, ROAR = 378633, 249809, 124372, 244926, 325179
CRACKLE, CRACKLE_2, CAMPFIRE = 422742, 422741, 265034
FLAMES, FLAMES_2, IGNITE = 182119, 182121, 386385
BLAST, BLAST_LONG, BLAST_SLOW, DEBRIS, CANNON, CANNON_SMALL = 165911, 165910, 165909, 367622, 186929, 186945
CRUMBLE, SLAB, SCRAPE, RUBBLE, GRAVEL = 321143, 406190, 390858, 132929, 419931
THUD, PUNCH, FALL, TRAP, WALL = 345440, 405705, 346694, 166605, 369075
GLASS, GLASS_LONG, GLASS_BIG, ICE, ICE_2, ICE_CUBES = 233606, 321139, 171996, 263905, 263931, 380273
SWORD, SWORD_2, SWORD_3, SWIPE, SWISH, SWISH_LONG = 395264, 395265, 395266, 380488, 395339, 60024
GUST, WIND, RUIN_WIND, STORM = 381853, 410369, 69509, 407014
THUNDER, THUNDER_2, STRIKE, RUMBLE = 394070, 348076, 195439, 234736
HISS, PAN, SIZZLE = 234782, 405753, 181485
SPLASH, SUBMERGE, BROOK, DRAIN, GURGLE, GLUG, BUBBLES = 404829, 322391, 215708, 102702, 167454, 190580, 423959
BOWL, BOWL_BRIGHT, BOWL_SOFT, BOWL_HELD, CHIMES, HUM = 271370, 389522, 417117, 352611, 361427, 34614
ANVIL, HAMMER, HAMMER_2, PENCIL, PAGE = 386129, 363833, 319529, 277312, 211246


def L(recording, gain=0, at=0, start=0, length=None, **more):
    return dict(number=recording, gain=gain, at=at, start=start, length=length, **more)


def music(name, start, end, level, before=0.02, after=0.5):
    """A stretch of a piece, played once."""
    x = piece(name)[int(start * SR):int(end * SR)]
    return fade(x * db(level - loud(x.mean(axis=1))), before, after)


def ring(name, begin, start, end, level):
    """A piece from begin on, that can jump from end back to start."""
    x = even(piece(name)[int(begin * SR):int((end + 0.6) * SR)])
    return looped(fade(x, 0.02, 0) * db(level - loud(x.mean(axis=1))), start - begin, end - begin, blend=0.09)


def charge():
    """A bowl kept singing by the hand on its rim, and a small fire: they swell with the rune."""
    x = 0
    for part in (L(BOWL_HELD, 0, 0, 2.5, 5.2, rate=0.5, low=90, a=0, r=0), L(BOWL_HELD, -7, 0, 3, 5.2, a=0, r=0),
                 L(CRACKLE, -5, 0, 0.05, 2.4, rate=0.45, low=700, a=0, r=0), L(WIND, -9, 0, 0.4, 2.6, rate=0.5, low=120, a=0, r=0)):
        at, y = layer(**part)
        y = y[:int(5.2 * SR)]
        x = x + y
    return looped(x * db(-21 - loud(x)), 1, 5)


QUARTET = 'String Quartets/Mendelssohn Quartet in F Minor Op 80/String Quartet No. 6 in F minor, Op. 80 - '

SOUNDS = {
    # A spell leaves the hand, or a ward goes up.
    'launch-ember': dict(level=-22, layers=[L(MATCH, -1, 0, 0.35, 0.55, rate=1.1), L(FLAMES, 1, 0, 0, 0.7, a=0.02, r=0.35, rate=1.15), L(IGNITE, 0, 0)]),
    'launch-frost-shard': dict(level=-23, layers=[L(SWORD, 0), L(ICE_CUBES, 0, 0, 0.24, 0.3, rate=1.25), L(ICE, -4, 0.02, 0.74, 0.2, rate=1.3)]),
    'launch-stone-shot': dict(level=-21, layers=[L(SWISH, 0, rate=0.7), L(SCRAPE, 0, 0, 1.25, 0.35, low=500, rate=0.8), L(CANNON_SMALL, -1, 0.04, 0, 0.5, rate=1.2)]),
    'launch-gust-blade': dict(level=-22, layers=[L(SWIPE, 0, 0, 1.02, 0.5), L(SWORD_2, 0, 0.03), L(GUST, -5, 0, 0.5, 0.6, rate=1.2)]),
    'launch-fireball': dict(level=-20, layers=[L(TORCH, 0, 0, 1.75, 0.8, rate=0.85), L(FLAMES, 2, 0.05, 1.95, 1.2, a=0.05, r=0.6, rate=0.9), L(IGNITE, 1, 0, rate=0.85), L(CAMPFIRE, -8, 0.2, 0.65, 1, low=900, a=0.1, r=0.5)]),
    'launch-ice-lance': dict(level=-20, layers=[L(ICE_2, 1, 0, 0.98, 0.65), L(GLASS, -6, 0, 0.18, 0.4, rate=1.3), L(SWISH_LONG, -1, 0.14), L(CHIMES, -8, 0.1, 0.5, 1.1, r=0.6)]),
    'launch-sandblast': dict(level=-21, layers=[L(GRAVEL, 0, 0, 3.3, 1.3, rate=1.15, low=300, a=0.02, r=0.6), L(HISS, -3, 0, 0.05, None, rate=0.75, low=1500), L(GUST, -2, 0, 0.45, 1.1)]),
    'launch-ember-volley': dict(level=-22, layers=[L(FLAMES, 1, 0, 1.95, 0.8, a=0.01, r=0.4, rate=1.3), L(IGNITE, 0, 0, rate=1.2), L(MATCH, -4, 0, 0.35, 0.4, rate=1.25)]),
    'launch-wisp': dict(level=-23, wet=0.35, tail=1.4, layers=[L(HUM, 0, 0, 0.3, 2.2, low=180, a=0.35, r=0.9), L(BOWL_SOFT, -3, 0, 0, 2.2, a=0.02, r=1), L(NEPAL + 'fx_long_1_main.wav', -11, 0.15, 3, 1.8, a=0.3, r=0.9)]),
    'launch-firestorm': dict(level=-18, layers=[L(FLAMES_2, 2, 0, 2.6, 1.8, rate=0.8, a=0.02, r=0.9), L(FLAMES, 1, 0.1, 0, 1.6, rate=0.75, a=0.1, r=0.8), L(BLAST_SLOW, -2, 0.05, 1.25, 1.9, r=0.8), L(STORM, -5, 0, 1.3, 1.9, a=0.3, r=0.6)]),
    'launch-stone-wall': dict(level=-20, layers=[L(RUBBLE, 0, 0, 4.5, 1.3, rate=0.8, r=0.6), L(TRAP, 1, 0.3, 0.17, 0.8, rate=0.75, r=0.4), L(WALL, 1, 0.32, 0, 0.9, rate=0.7, r=0.5), L(CRUMBLE, -3, 0.32, 0, 0.9, high=2600, rate=0.8), L(SLAB, -5, 0, 0.45, 0.6, rate=0.7, high=5000)]),
    'launch-healing-tide': dict(level=-22, wet=0.3, tail=1.4, layers=[L(BROOK, 0, 0, 4.4, 2, a=0.25, r=1), L(HARP + 'F4_mf.wav', 2, 0.05, 0, 1.8, r=1), L(HARP + 'C5_mf.wav', 2, 0.2, 0, 1.8, r=1), L(HARP + 'F6_mf.wav', 0, 0.35, 0, 1.4, r=0.9), L(BELL_TREE, -8, 0.3, 0.3, 1.5, r=0.6)]),
    'launch-magma-shell': dict(level=-20, layers=[L(BUBBLES, 1, 0, 0.6, 1.2, rate=0.55, r=0.6), L(FLAMES, 0, 0, 1.95, 1.3, rate=0.7, a=0.05, r=0.7), L(RUBBLE, 0, 0.1, 4.5, 1, rate=0.75, r=0.5), L(CAMPFIRE, -6, 0.2, 5.8, 1.6, a=0.2, r=0.7)]),
    'launch-obsidian-aegis': dict(level=-17, wet=0.25, tail=1.6, layers=[L(GONG + 'hit_ff.wav', 5, 0.1, 0, 3, r=1.8), L(BASS_DRUM + 'fff_1.wav', 1, 0.1, 0.05, 1.4, r=1), L(RUBBLE, -4, 0, 4.5, 1, rate=0.7, r=0.5), L(TRAP, -3, 0.08, 0.17, 0.6, rate=0.7, r=0.4)]),
    'launch-whirlwind': dict(level=-21, wet=0.05, layers=[L(RUIN_WIND, 1, 0, 3.1, 2.1, a=0.35, r=0.9, low=120), L(STORM, 0, 0, 1.3, 2, a=0.2, r=0.9), L(GUST, -3, 0, 0.4, 1.4, rate=0.85)]),
    'launch-steam-veil': dict(level=-22, layers=[L(PAN, 0, 0, 0.84, 1.7, r=1), L(HISS, -3, 0.05, 0.1, None)]),
    'launch-quagmire': dict(level=-20, layers=[L(GURGLE, 0, 0, 1.6, 0.9, rate=0.6, r=0.4), L(BUBBLES, -2, 0.1, 2, 0.8, rate=0.5, r=0.5), L(SPLASH, -4, 0, 0, 0.6, rate=0.6)]),
    'launch-meteor': dict(level=-17, layers=[L(TORCH_PASS, 1, 0, 0.45, 1.15, rate=0.8), L(BLAZE, 0, 0, 0.3, 1.5, a=0.2, r=0.6, bend=(1.4, 0.8)), L(RUMBLE, 1, 0, 1.6, 1.8, a=0.2, r=0.7), L(ROAR, -5, 0.1, 2, 1.4, a=0.4, r=0.6)]),
    'launch-thunderhead': dict(level=-18, layers=[L(THUNDER_2, 0, 0, 0.1, 2.4, r=1.4, a=0.05), L(WIND, -9, 0, 0.5, 1.8, a=0.4, r=0.8)]),
    'launch-maelstrom': dict(level=-18, layers=[L(DRAIN, 0, 0, 0.2, 2, rate=0.75, a=0.3, r=0.9), L(BROOK, 1, 0, 0.3, 2.4, rate=0.65, a=0.4, r=1), L(RUIN_WIND, -5, 0, 3.1, 2.4, a=0.5, r=1), L(RUMBLE, -3, 0, 3.5, 2.4, a=0.3, r=1)]),

    # A strike lands, or a hex takes hold.
    'impact-ember': dict(level=-20, layers=[L(BLAST, 0, 0, 0.62, 0.5, rate=1.35, r=0.3), L(THUD, -1, 0, 0.01), L(FLAMES, 0, 0.02, 0.1, 0.6, rate=1.2, r=0.4), L(CAMPFIRE, -7, 0.05, 0.65, 0.6, low=900, r=0.3)]),
    'impact-frost-shard': dict(level=-20, layers=[L(GLASS, 0, 0, 0.18, 0.5, rate=1.1), L(THUD, 0, 0, 0.01, 0.25), L(ICE_2, -3, 0.02, 0.3, 0.25)]),
    'impact-stone-shot': dict(level=-18, layers=[L(TRAP, 0, 0, 0.17, 0.6, r=0.4), L(WALL, 1, 0, 0, 0.6, rate=0.9, r=0.4), L(CRUMBLE, -2, 0, 0, 0.7, high=3000), L(RUBBLE, -2, 0.05, 4.5, 0.8, r=0.5)]),
    'impact-gust-blade': dict(level=-20, layers=[L(SWORD_3, 0, 0, rate=0.9), L(TRAP, 0, 0.04, 0.17, 0.4, r=0.25), L(GUST, -7, 0, 0.7, 0.6, r=0.4)]),
    'impact-fireball': dict(level=-17, layers=[L(BLAST, 0, 0, 0.61, 1.9, rate=0.95, r=1.2), L(CANNON_SMALL, 2, 0, 0, 0.7), L(CRACKLE, -11, 0.25, 0.1, 1.5, low=1500, a=0.2, r=0.6)]),
    'impact-ice-lance': dict(level=-17, layers=[L(GLASS_LONG, 0, 0, 0.11, 1.3, r=0.7), L(GLASS_BIG, -2, 0.02, 0.85, 0.9, r=0.4), L(ICE, -1, 0, 0.75, 0.3), L(THUD, 1, 0, 0.01, rate=0.85)]),
    'impact-sandblast': dict(level=-19, layers=[L(GRAVEL, 1, 0, 4.55, 1, rate=1.1, low=200, r=0.6), L(RUBBLE, 1, 0, 4.5, 0.9, rate=1.2, r=0.5), L(HISS, -6, 0, 0.3, 0.8, rate=0.85, r=0.5), L(THUD, -2, 0, 0.01)]),
    'impact-ember-volley': dict(level=-20, layers=[L(BLAST, 0, 0, 0.62, 0.42, rate=1.55, r=0.28), L(THUD, -2, 0, 0.01, rate=1.1), L(FLAMES, 0, 0.02, 2.45, 0.5, rate=1.3, r=0.35)]),
    'impact-wisp': dict(level=-18, wet=0.25, tail=1.2, layers=[L(BOWL, 0, 0, 0.02, 1.5, rate=1.15, r=1), L(HISS, -3, 0, 0.2, 0.9, r=0.6), L(THUD, 1, 0, 0.01), L(HUM, -5, 0, 0.5, 1, low=180, r=0.7)]),
    'impact-firestorm': dict(level=-15, layers=[L(BLAST_LONG, 0, 0, 0.83, 2.6, r=1.6), L(CANNON, 1, 0, 0, 1.3, r=0.8), L(TORCH, -2, 0.2, 3.4, 0.9, rate=0.7), L(CRACKLE, -11, 0.4, 0.1, 2, low=1400, a=0.3, r=0.9)]),
    'impact-whirlwind': dict(level=-18, wet=0.05, layers=[L(RUIN_WIND, 1, 0, 3.1, 2.2, rate=1.2, a=0.03, r=1, low=120), L(STORM, 0, 0, 1.3, 2, rate=1.2, a=0.03, r=1), L(GUST, 0, 0, 0.55, 1.3, rate=1.15)]),
    'impact-steam-veil': dict(level=-18, layers=[L(SIZZLE, 0, 0, 0.88, 1.8, r=1.2), L(HISS, 0, 0, 0.12, None, rate=0.8), L(THUD, -2, 0, 0.01)]),
    'impact-quagmire': dict(level=-18, layers=[L(GLUG, 0, 0, 0.02, 0.8, rate=0.6, r=0.4), L(DRAIN, -2, 0.1, 2.6, 1.1, rate=0.75, r=0.5), L(FALL, 0, 0, 0.48, 0.5), L(SPLASH, -2, 0, 0, 0.6, rate=0.7)]),
    'impact-meteor': dict(level=-13, tail=1.2, layers=[L(DEBRIS, 1, 0, 0, 4.9, r=1.2), L(CANNON, 2, 0, 0, 1.8, rate=0.8, r=1), L(BASS_DRUM + 'fff_1.wav', 1, 0, 0.05, 2, r=1.4), L(BLAST_LONG, -2, 0.05, 0.83, 2.8, rate=0.85, r=1.6)]),
    'impact-thunderhead': dict(level=-13, tail=1.2, layers=[L(THUNDER, 1, 0, 1.01, 3.2, r=2), L(STRIKE, 1, 0, 0.55, 2.8, r=1.6), L(CANNON, -1, 0, 0, 1.2, r=0.7)]),
    'impact-maelstrom': dict(level=-14, tail=1.2, layers=[L(SPLASH, 1, 0, 0, 0.84, rate=0.55, r=0.6), L(SUBMERGE, 1, 0, 0.27, 1.8, rate=0.75, r=1), L(BROOK, 0, 0.05, 2.6, 2.4, rate=0.6, r=1.6), L(DRAIN, -1, 0.2, 0.4, 2, rate=0.7, a=0.2, r=1.2), L(CANNON_SMALL, -1, 0)]),

    # The rival's rune is finished. Steel for a strike, a bowl for a ward, low strings for a hex; the grand ones add horns.
    'warn-strike-false': dict(level=-19, layers=[L(GONG + 'scrape_1.wav', 2, 0, 0.05, 0.6, low=1200, r=0.4), L(BRAKE_DRUM, -5, 0, 0, 0.4, rate=1.5, r=0.3)]),
    'warn-ward-false': dict(level=-20, layers=[L(BOWL_BRIGHT, 0, 0, 0, 0.75, r=0.5), L(GLOCK + 'G5.wav', -6, 0, 0, 0.6, r=0.4)]),
    'warn-hex-false': dict(level=-19, wet=0.2, layers=[L(CELLOS, 0, 0, 0.05, 0.85, r=0.4, bend=(1.06, 0.98)), L(VIOLINS + 'G2_v2.wav', -4, 0, 0.05, 0.85, r=0.4, bend=(1.12, 1.04))]),
    'warn-strike-true': dict(level=-16, layers=[L(HORN + 'F2_v3_1.wav', 4, 0, 0.05, 1.2, a=0.03, r=0.4), L(HORN + 'C3_v3_1.wav', 3, 0, 0.05, 1.2, a=0.03, r=0.4), L(WAR_DRUM, 0, 0), L(WAR_DRUM, -1, 0.24)]),
    'warn-ward-true': dict(level=-17, layers=[L(BOWL_BRIGHT, 0, 0, 0, 1.2, r=0.7), L(GONG + 'hit_mf.wav', -1, 0, 0, 1.4, r=0.8), L(HORN + 'F2_v2_1.wav', -5, 0.05, 0.05, 1, a=0.08, r=0.5)]),
    'warn-hex-true': dict(level=-16, layers=[L(CELLOS, 0, 0, 0.05, 1.2, r=0.5, bend=(1.12, 0.9)), L(BASSES + 'C1_v2_rr1.wav', -1, 0, 0.05, 1.2, r=0.5), L(HORN + 'D2_v3_1.wav', -5, 0.05, 0.05, 1, a=0.1, r=0.5), L(WAR_DRUM, 1, 0)]),

    # The rune you drew: heard about once a second, so short and soft.
    'verdict-perfect': dict(level=-26, wet=0.2, tail=0.7, layers=[L(HARP + 'C5_mf.wav', 0, 0, 0, 0.6, r=0.45), L(HARP + 'F6_mf.wav', 0, 0.05, 0, 0.6, r=0.45), L(GLOCK + 'C6.wav', -5, 0.1, 0, 0.5, r=0.4)]),
    'verdict-steady': dict(level=-27, wet=0.15, layers=[L(HARP + 'F4_mf.wav', 0, 0, 0, 0.5, r=0.35), L(HARP + 'C5_mf.wav', -2, 0, 0, 0.5, r=0.35)]),
    'verdict-fizzle': dict(level=-24, layers=[L(PAN, 0, 0, 0.85, 0.55, r=0.4), L(TORCH, -4, 0, 0.35, 0.35, rate=1.2, high=2500)]),
    'slip': dict(level=-28, wet=0, layers=[L(PENCIL, 0, 0, 0.52, 0.2, low=300, r=0.08)]),

    # Defence and damage.
    'clash.1': dict(level=-17, layers=[L(ANVIL, 0, 0, 0, 0.6, r=0.4), L(BLAST, 1, 0, 0.61, 0.8, rate=1.15, r=0.5), L(HAMMER, -1, 0)]),
    'clash.2': dict(level=-17, layers=[L(HAMMER_2, 0, 0, 0.01, 0.6, r=0.4), L(BLAST_LONG, 1, 0, 0.83, 0.8, rate=1.3, r=0.5), L(GLASS, -4, 0, 0.18, 0.4)]),
    'guard-up': dict(level=-25, layers=[L(SWORD_3, 0, 0, rate=0.8), L(BOWL_BRIGHT, -5, 0.02, 0, 0.5, a=0.03, r=0.4)]),
    'guard-down': dict(level=-28, layers=[L(SWORD_2, 0, 0, rate=0.65)]),
    'blocked-false.1': dict(level=-18, layers=[L(HAMMER_2, -1, 0, 0.01, 0.5, rate=0.7, r=0.35), L(THUD, 2, 0, 0.01), L(TRAP, -3, 0, 0.17, 0.3, r=0.2)]),
    'blocked-false.2': dict(level=-18, layers=[L(HAMMER, -1, 0, 0, 0.45, rate=0.75, r=0.3), L(THUD, 2, 0, 0.01, rate=0.9), L(CANNON_SMALL, -1, 0, 0, 0.4, r=0.2)]),
    'blocked-true.1': dict(level=-16, layers=[L(GLASS_BIG, 0, 0, 0.02, 1.5, rate=0.85, r=0.6), L(CRUMBLE, 0, 0, 0, 0.9), L(CANNON_SMALL, 2, 0, 0, 0.7)]),
    'blocked-true.2': dict(level=-16, layers=[L(GLASS_LONG, 0, 0, 0.11, 1, rate=0.8, r=0.6), L(CRUMBLE, 1, 0, 0, 0.9, rate=0.9), L(BASS_DRUM + 'muted_ff_1.wav', 1, 0, 0.08, 0.6)]),
    'parry': dict(level=-15, wet=0.25, tail=1, layers=[L(BRAKE_DRUM, 0, 0, 0, 0.9, r=0.5), L(ANVIL, 0, 0, 0, 1, rate=0.75, r=0.6), L(THUD, 0, 0, 0.01, 0.25)]),
    'hurt.1': dict(level=-19, layers=[L(THUD, 0, 0, 0.01), L(PUNCH, 1, 0)]),
    'hurt.2': dict(level=-19, layers=[L(THUD, 0, 0, 0.01, rate=0.85), L(PUNCH, 1, 0, rate=1.15)]),
    'hurt-heavy.1': dict(level=-16, layers=[L(FALL, 0, 0, 0.48, 0.5), L(PUNCH, 2, 0, rate=0.85), L(CANNON_SMALL, 0, 0, 0, 0.6, rate=0.9)]),
    'hurt-heavy.2': dict(level=-16, layers=[L(THUD, 0, 0, 0.01, rate=0.75), L(PUNCH, 2, 0, rate=0.8), L(TRAP, -2, 0, 0.17, 0.5, rate=0.85, r=0.3)]),
    'hurt-last': dict(level=-14, wet=0.25, tail=1.8, layers=[L(BASS_DRUM + 'fff_1.wav', 2, 0, 0.05, 2, r=1.4), L(FALL, 0, 0, 0.48, 0.5, rate=0.8), L(CANNON, 0, 0, 0, 1.5, rate=0.8, r=1), L(GONG + 'hit_ff.wav', -6, 0.02, 0, 2, rate=0.8, r=1.5)]),

    # What a spell leaves behind.
    'cue-focus': dict(level=-23, wet=0.25, layers=[L(CYMBAL_SWELL, -4, 0, 2.4, 1.5, rate=1.7, a=0.4, r=0.3), L(HARP + 'C5_mf.wav', 0, 0.45, 0, 0.9, r=0.6), L(HARP + 'F6_mf.wav', 0, 0.52, 0, 0.9, r=0.6)]),
    'cue-heal': dict(level=-23, wet=0.35, tail=1.4, layers=[L(HARP + 'F4_mf.wav', 0, 0, 0, 1.4, r=0.9), L(HARP + 'C5_mf.wav', 0, 0.1, 0, 1.4, r=0.9), L(HARP + 'G5_mf.wav', 0, 0.2, 0, 1.4, r=0.9), L(GLOCK + 'C6.wav', -5, 0.3, 0, 1.2, r=0.9), L(SPLASH, -9, 0, 0.1, 0.6)]),
    'cue-burn': dict(level=-23, layers=[L(CAMPFIRE, 1, 0, 0.65, 1.3, low=150, r=0.6), L(FLAMES, -3, 0, 0, 0.7, r=0.4), L(CRACKLE_2, -4, 0, 0.55, 1.1, low=900, r=0.5)]),
    'cue-jinx': dict(level=-23, wet=0.25, layers=[L(VIOLINS + 'G2_v2.wav', 0, 0, 0.05, 1, a=0.05, r=0.6, bend=(1, 0.86)), L(VIOLINS + 'D3_v2.wav', -2, 0, 0.05, 1, a=0.05, r=0.6, bend=(0.94, 0.89))]),
    'cue-drain': dict(level=-23, layers=[L(DRAIN, 0, 0, 2.9, 0.9, a=0.1, r=0.3), L(GUST, -3, 0, 0.5, 1, back=True, a=0.2, r=0.15)]),
    'cue-crumble': dict(level=-21, layers=[L(RUBBLE, 1, 0, 4.4, 1.6, r=0.8), L(DEBRIS, -3, 0.1, 3.56, 1.2, r=0.7), L(TRAP, -3, 0, 0.17, 0.5, rate=0.8, r=0.3)]),

    # Around the duel.
    'press.1': dict(level=-30, wet=0, layers=[L(WOOD + '1.wav', 0, 0, 0.02, 0.14, rate=1.15, r=0.1)]),
    'press.2': dict(level=-30, wet=0, layers=[L(WOOD + '2.wav', 0, 0, 0.02, 0.14, rate=1.1, r=0.1)]),
    'count-3': dict(level=-18, wet=0.25, tail=1, layers=[L(WAR_DRUM, 0, 0), L(BASS_DRUM + 'f_1.wav', 0, 0, 0, 1, r=0.7)]),
    'count-0': dict(level=-14, wet=0.25, tail=1.4, layers=[L(BASS_DRUM + 'fff_1.wav', 0, 0, 0.05, 2, r=1.4), L(STICK_DRUM, 0, 0), L(GONG + 'hit_ff.wav', 0, 0, 0, 2.4, r=1.8), L(HORN + 'F2_v3_1.wav', -1, 0, 0.05, 1.1, a=0.02, r=0.5), L(HORN + 'C3_v3_1.wav', -2, 0, 0.05, 1.1, a=0.02, r=0.5)]),
    'learned': dict(level=-21, wet=0.25, tail=1.3, layers=[L(PAGE, 0, 0, 0.3, 0.75), L(BOWL_SOFT, 0, 0.5, 0, 2, r=1.4), L(HARP + 'F4_mf.wav', 0, 0.55, 0, 1.5, r=1), L(HARP + 'C5_mf.wav', 0, 0.68, 0, 1.5, r=1), L(HARP + 'F6_mf.wav', -1, 0.81, 0, 1.2, r=0.9)]),
    'charge': charge,

    'outcome-win': lambda: music('Beethoven - Egmont Overture Op. 84/Egmont Overture Op. 84.mp3', 535.36, 540.6, -17),
    'outcome-lose': lambda: music('Beethoven - Coriolan Overture/Coriolan Overture.mp3', 441.6, 447.6, -17, after=1),
    'outcome-draw': lambda: music("Grieg - Peer Gynt/Peer Gynt Suite No. 1, Op. 46 - II. Aase's Death.mp3", 261.6, 269.4, -21, 0.3, 1.5),

    # src/audio.ts knows where these jump, and charge.
    'music-title': lambda: ring('String Quartets/Suk -Meditation/Meditation.mp3', 0, 7.80, 81.57, -21),
    'music-duel': lambda: ring(QUARTET + 'II. Allegro assai.mp3', 0, 30.44, 84.29, -21),
    'music-tense': lambda: ring(QUARTET + 'IV. Fuga.mp3', 306.6, 308.41, 351.62, -19),
}
