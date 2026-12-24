"""Draws the small pictures the 3D props wear (a phone feed, slot symbols, a charging screen). Run with any Python that has Pillow."""
import os, sys
from PIL import Image, ImageDraw, ImageFilter

OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)
CARDS = [((255, 77, 141), (255, 160, 90)), ((92, 92, 255), (60, 220, 255)), ((20, 200, 150), (180, 255, 120)), ((170, 70, 255), (255, 90, 200)), ((255, 170, 40), (255, 90, 80)), ((30, 140, 255), (150, 90, 255))]


def grad(w, h, a, b):
    m = Image.linear_gradient("L").resize((w, h))
    return Image.composite(Image.new("RGB", (w, h), b), Image.new("RGB", (w, h), a), m)


def rounded(size, r):
    m = Image.new("L", (size[0] * 2, size[1] * 2), 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, size[0] * 2 - 1, size[1] * 2 - 1), r * 2, fill=255)
    return m.resize(size, Image.LANCZOS)


def play(d, x, y, s, fill=(255, 255, 255)):
    d.polygon([(x - s * 0.5, y - s * 0.62), (x - s * 0.5, y + s * 0.62), (x + s * 0.62, y)], fill=fill)


def heart(d, x, y, s, fill):
    import math
    d.polygon([(x + s * 16 * math.sin(t / 30) ** 3 / 17, y - s * (13 * math.cos(t / 30) - 5 * math.cos(t / 15) - 2 * math.cos(t / 10) - math.cos(t * 2 / 15)) / 17) for t in range(189)], fill=fill)


# The feed: six full-screen videos in a strip that repeats.
W, H = 512, 1024
feed = Image.new("RGB", (W, H * 6))
for i, (a, b) in enumerate(CARDS):
    c = grad(W, H, a, b)
    d = ImageDraw.Draw(c, "RGBA")
    d.ellipse((-120, 520, 380, 1120), fill=(255, 255, 255, 36)); d.ellipse((230, 80, 640, 470), fill=(0, 0, 0, 34))
    d.ellipse((W / 2 - 92, H / 2 - 92, W / 2 + 92, H / 2 + 92), fill=(0, 0, 0, 90)); play(d, W / 2 + 6, H / 2, 74)
    for k, y in enumerate((560, 670, 780)):
        d.ellipse((424, y - 34, 492, y + 34), fill=(0, 0, 0, 70))
        heart(d, 458, y, 22, (255, 255, 255)) if k == 0 else d.rounded_rectangle((440, y - 13, 476, y + 13), 10, fill=(255, 255, 255))
    d.ellipse((28, 858, 92, 922), fill=(255, 255, 255)); d.rounded_rectangle((108, 872, 300, 890), 9, fill=(255, 255, 255, 235)); d.rounded_rectangle((108, 902, 240, 916), 7, fill=(255, 255, 255, 150))
    feed.paste(c, (0, H * i))
feed.save(os.path.join(OUT, "feed.png"))
for i, (a, b) in enumerate(CARDS):
    feed.crop((0, H * i + 150, W, H * i + 150 + 724)).save(os.path.join(OUT, f"card{i}.png"))

# Slot symbols round a reel: 8 cells; cell 0 is the boring grey video.
S = 384
strip = Image.new("RGB", (S, S * 8))
for i in range(8):
    grey = i % 2 == 0
    c = Image.new("RGB", (S, S), (246, 240, 250))
    t = Image.new("RGB", (300, 300), (158, 160, 172)) if grey else grad(300, 300, *CARDS[i % 6])
    d = ImageDraw.Draw(t, "RGBA")
    if grey:
        for x in (105, 195): d.ellipse((x - 17, 100, x + 17, 134), fill=(80, 82, 94))
        d.rounded_rectangle((88, 192, 212, 212), 10, fill=(80, 82, 94))
    elif i % 4 == 1: heart(d, 150, 155, 84, (255, 255, 255))
    else: play(d, 160, 150, 92)
    c.paste(t, (42, 42), rounded((300, 300), 60))
    strip.paste(c, (0, S * i))
strip.save(os.path.join(OUT, "reel.png"))

# The charging screen, empty and full.
for n, full in (("charge0", 0.16), ("charge1", 1.0)):
    c = grad(W, H, (12, 26, 40), (6, 12, 24)); glow = Image.new("RGB", (W, H)); g = ImageDraw.Draw(glow)
    col = (60, 255, 150) if full == 1 else (255, 92, 92)
    top = 700 - int(330 * full)
    g.rounded_rectangle((176, top, 336, 700), 22, fill=col)
    c = Image.blend(c, glow.filter(ImageFilter.GaussianBlur(50)), 0.45)
    d = ImageDraw.Draw(c); d.rounded_rectangle((156, 350, 356, 720), 40, outline=(235, 245, 255), width=12); d.rounded_rectangle((216, 318, 296, 350), 12, fill=(235, 245, 255)); d.rounded_rectangle((176, top, 336, 700), 22, fill=col)
    d.polygon([(268, 420), (206, 548), (250, 548), (236, 652), (306, 512), (260, 512)], fill=(255, 255, 255))
    c.save(os.path.join(OUT, f"{n}.png"))
