# Reference for the design beside it, not used by the game: how the drawn concrete of the trial was made
# (the patch reads it as drawn.jpg). In the game it is drawn in JS, in client/render/tiles.js.
from PIL import Image
import numpy as np
r = np.random.default_rng(7); S = 512
def noise(fx, fy):  # value noise that tiles, fx by fy cells, -0.5 to 0.5
    g = r.random((fy, fx)); x = np.arange(S) / S * fx; y = np.arange(S) / S * fy
    i = x.astype(int); j = y.astype(int); u = x - i; v = (y - j)[:, None]
    u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v)
    A = g[j][:, i]; B = g[j][:, (i + 1) % fx]; C = g[(j + 1) % fy][:, i]; D = g[(j + 1) % fy][:, (i + 1) % fx]
    return (A * (1 - u) + B * u) * (1 - v) + (C * (1 - u) + D * u) * v - .5
h = noise(4, 4) * 16 + noise(9, 11) * 14 + noise(24, 20) * 12 + noise(60, 60) * 10 + noise(128, 128) * 10 + noise(256, 256) * 12 + noise(10, 90) * 9
p = noise(7, 6) + .5 * noise(31, 37)  # lighter patches with a ragged edge
h += np.where(p > .12, 9, 0) * np.clip((p - .12) * 12, 0, 1)
yy, xx = np.mgrid[:S, :S]
for _ in range(150):  # air holes
    x, y, q = r.random() * S, r.random() * S, .7 + r.random() ** 3 * 3.2
    d = np.hypot((xx - x + 256) % S - 256, (yy - y + 256) % S - 256)
    h -= np.clip(q + .5 - d, 0, 1) * (28 + 20 * r.random())
Image.fromarray((h[..., None] + np.array([131, 132, 129])).clip(0, 255).astype('uint8')).save('drawn.jpg', quality=92)
