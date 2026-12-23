"""Makes every icon file from the two see-through pictures in art/: logo.png (tack and cards) and tack.png.
Run after changing either picture: py tools/icons.py"""
from pathlib import Path
from PIL import Image, ImageChops, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
TOP, BOTTOM = (217, 184, 255), (91, 18, 214)  # lilac to violet, the ground of every icon


def fit(im, box):
    """The picture without its empty margin, scaled to fit box x box."""
    im = im.crop(im.getchannel("A").point(lambda v: 255 if v > 8 else 0).getbbox())
    k = box / max(im.size)
    return im.resize((round(im.width * k), round(im.height * k)), Image.LANCZOS)


def centred(im, size, box, dy=0):
    out = Image.new("RGBA", (size, size))
    im = fit(im, box)
    out.alpha_composite(im, ((size - im.width) // 2, (size - im.height) // 2 + dy))
    return out


def ground(size):
    """Diagonal lilac to violet with a soft light behind the logo."""
    g = Image.new("L", (256, 256))
    g.putdata([round((x + y) / 510 * 255) for y in range(256) for x in range(256)])
    im = Image.composite(Image.new("RGB", (256, 256), BOTTOM), Image.new("RGB", (256, 256), TOP), g)
    glow = Image.new("L", (256, 256))
    ImageDraw.Draw(glow).ellipse((48, 40, 208, 200), fill=120)
    im.paste((236, 218, 255), mask=glow.filter(ImageFilter.GaussianBlur(34)))
    return im.resize((size, size), Image.BICUBIC).convert("RGBA")


def full(logo, size, box):
    big = 1024
    mark = centred(logo, big, round(big * box))
    shade = Image.new("RGBA", (big, big), (34, 4, 84, 0))
    shade.putalpha(ImageChops.offset(mark.getchannel("A"), 0, 26).filter(ImageFilter.GaussianBlur(26)).point(lambda v: v * 5 // 10))
    im = ground(big)
    im.alpha_composite(shade)
    im.alpha_composite(mark)
    return im.resize((size, size), Image.LANCZOS)


def rounded(im, radius):
    n = im.width
    m = Image.new("L", (n * 4, n * 4))
    ImageDraw.Draw(m).rounded_rectangle((0, 0, n * 4 - 1, n * 4 - 1), n * 4 * radius, fill=255)
    out = im.copy()
    out.putalpha(m.resize((n, n), Image.LANCZOS))
    return out


logo, tack = (Image.open(ROOT / "art" / n).convert("RGBA") for n in ("logo.png", "tack.png"))
android = ROOT / "android/app/src/main/res/drawable-nodpi"
# Launchers may cut an icon down to its middle 66 of 108 parts, so the logo stays inside a circle of that size.
centred(logo, 432, 236).save(android / "ic_fg.png", optimize=True)
ground(432).convert("RGB").save(android / "ic_ground.webp", quality=92)
full(logo, 512, .76).convert("RGB").save(ROOT / "art/play-icon-512.png", optimize=True)
rounded(full(logo, 512, .76), .225).save(ROOT / "art/icon-rounded.png", optimize=True)
fit(logo, 360).save(ROOT / "ui/public/art/logo.webp", quality=90)
fit(tack, 300).save(ROOT / "ui/public/art/tack.webp", quality=90)
pc = rounded(full(logo, 512, .88), .2)
pc.save(ROOT / "desktop/icons/icon.png", optimize=True)
pc.save(ROOT / "desktop/icons/icon.ico", sizes=[(n, n) for n in (16, 24, 32, 48, 64, 128, 256)])
print("icons made")
