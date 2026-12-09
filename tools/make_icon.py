"""Draws TNet MyNetWorth's app icon: ALO's head with a gold dollar coin.

Writes app/build/icon.png (512 px), app/build/icon.ico (16-256 px) and app/web/assets/icon.png (256 px).
Run:  python tools/make_icon.py
"""
import os
from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
APP = os.path.join(HERE, '..', 'app')
BUILD = os.path.join(APP, 'build')
ASSETS = os.path.join(APP, 'web', 'assets')
os.makedirs(BUILD, exist_ok=True)

S = 1024
alo = Image.open(os.path.join(ASSETS, 'alo-full.png')).convert('RGBA')
# ALO's head and waving hand, like the other TNet icons
head = alo.crop((14, 22, 484, 492)).resize((S, S), Image.LANCZOS)
img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
img.alpha_composite(head)

# gold coin, bottom right
cx, cy, r = 760, 770, 230
shadow = Image.new('RGBA', (S, S), (0, 0, 0, 0))
ImageDraw.Draw(shadow).ellipse((cx - r + 10, cy - r + 26, cx + r + 10, cy + r + 26), fill=(0, 0, 0, 150))
img.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(18)))
coin = Image.new('RGBA', (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(coin)
d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=(201, 128, 18, 255))           # rim shadow
d.ellipse((cx - r + 6, cy - r, cx + r - 6, cy + r - 14), fill=(255, 205, 80, 255))  # face
d.ellipse((cx - r + 34, cy - r + 28, cx + r - 34, cy + r - 42), outline=(214, 140, 20, 255), width=14)
# shine
d.chord((cx - r + 40, cy - r + 30, cx + r - 40, cy + r - 60), 200, 290, fill=(255, 236, 160, 255))
img.alpha_composite(coin)

# the dollar sign
font = None
for name in ('seguibl.ttf', 'arialbd.ttf', 'DejaVuSans-Bold.ttf'):
    try:
        font = ImageFont.truetype(name, 300)
        break
    except OSError:
        pass
d = ImageDraw.Draw(img)
if font:
    d.text((cx + 6, cy - 2), '$', font=font, fill=(150, 88, 6, 255), anchor='mm')
    d.text((cx, cy - 8), '$', font=font, fill=(255, 250, 225, 255), anchor='mm', stroke_width=10, stroke_fill=(176, 104, 8, 255))

big = img.resize((512, 512), Image.LANCZOS)
big.save(os.path.join(BUILD, 'icon.png'))
img.resize((256, 256), Image.LANCZOS).save(os.path.join(BUILD, 'icon.ico'), sizes=[(16, 16), (20, 20), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
img.resize((256, 256), Image.LANCZOS).save(os.path.join(ASSETS, 'icon.png'))
print('wrote', os.path.abspath(BUILD), 'and', os.path.abspath(ASSETS))
