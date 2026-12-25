# 拼總表：python3 tools/sheet.py out.jpg a.jpg b.jpg ...
import sys, os
from PIL import Image
out, fs = sys.argv[1], sys.argv[2:]; cols = 6 if len(fs) > 12 else min(4, len(fs)); W, H = 480, 270; rows = -(-len(fs) // cols)
S = Image.new('RGB', (cols * W, rows * H), (20, 20, 20))
for i, f in enumerate(fs):
    im = Image.open(f); im.thumbnail((W - 4, H - 4)); S.paste(im, (i % cols * W + (W - im.width) // 2, i // cols * H + (H - im.height) // 2))
q = 86
while True:
    S.save(out, quality=q)
    if os.path.getsize(out) < 500_000 or q < 40: break
    q -= 6
