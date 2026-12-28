# Reference for the design beside it, not used by the game: how the drawn rock of the trial was made, picture and height
# (the patch reads them as rock.png and rock-h.png). In the game it is drawn in JS, in client/render/tiles.js.
from PIL import Image
import numpy as np
S = 512; yy, xx = np.mgrid[:S, :S].astype(float)
def make(name, seed, octs, warp, stretch, cracks):
    r = np.random.default_rng(seed)
    def noise(fx, fy):
        g = r.random((fy, fx)); x = np.arange(S)/S*fx; y = np.arange(S)/S*fy
        i = x.astype(int); j = y.astype(int); u = x-i; v = (y-j)[:, None]; u = u*u*(3-2*u); v = v*v*(3-2*v)
        A = g[j][:, i]; B = g[j][:, (i+1) % fx]; C = g[(j+1) % fy][:, i]; D = g[(j+1) % fy][:, (i+1) % fx]
        return (A*(1-u)+B*u)*(1-v)+(C*(1-u)+D*u)*v-.5
    X = xx+warp*(noise(7, 7)+.4*noise(31, 31)); Y = yy+warp*(noise(7, 7)+.4*noise(31, 31))
    def folded(nx, ny):  # corners at random heights, flat triangles between them: hard edges, no steps, tiles
        o = np.zeros((S, S)); J = r.random((ny, nx, 2))*.75; Z = r.random((ny, nx))-.5; flip = r.random((ny, nx)) > .5
        def corner(i, j): a = J[j % ny, i % nx]; return ((i+a[0])*S/nx, (j+a[1])*S/ny, Z[j % ny, i % nx])
        for j in range(ny):
            for i in range(nx):
                a, b, c, d = corner(i, j), corner(i+1, j), corner(i+1, j+1), corner(i, j+1)
                for t in (((a, b, c), (a, c, d)) if flip[j, i] else ((a, b, d), (b, c, d))):
                    (x0, y0, z0), (x1, y1, z1), (x2, y2, z2) = t; den = (y1-y2)*(x0-x2)+(x2-x1)*(y0-y2)
                    if abs(den) < 1e-6: continue
                    px, py = np.meshgrid(np.arange(int(min(x0, x1, x2)), int(max(x0, x1, x2))+2), np.arange(int(min(y0, y1, y2)), int(max(y0, y1, y2))+2))
                    u = ((y1-y2)*(px-x2)+(x2-x1)*(py-y2))/den; v = ((y2-y0)*(px-x2)+(x0-x2)*(py-y2))/den; w = 1-u-v
                    m = (u >= -1e-6) & (v >= -1e-6) & (w >= -1e-6); o[py[m] % S, px[m] % S] = (u*z0+v*z1+w*z2)[m]
        i = np.floor(X).astype(int); j = np.floor(Y).astype(int); u = X-i; v = Y-j; q = lambda a, b: o[(j+b) % S, (i+a) % S]
        return (q(0, 0)*(1-u)+q(1, 0)*u)*(1-v)+(q(0, 1)*(1-u)+q(1, 1)*u)*v
    h = 0
    for n, a in octs: h = h+folded(max(2, round(n/stretch)), round(n*stretch))*a
    fine = noise(64, 64)*1.4+noise(128, 128)*1.3+noise(256, 256)*1.1
    ridge = np.abs(noise(4, 5)+.45*noise(11, 12)+.2*noise(29, 29)); c = np.clip(1-ridge/.012, 0, 1)*np.clip(noise(3, 3)*8-.6, 0, 1)*cracks
    H = h+fine-c*5
    gy_, gx_ = (np.roll(h, -1, 0)-np.roll(h, 1, 0))/2, (np.roll(h, -1, 1)-np.roll(h, 1, 1))/2
    v = 104*(1+.20*np.clip(-gy_*.5+gx_*.25, -.8, .8)+.14*(noise(4, 3)+.6*noise(9, 8)))+(h/h.std())*4+fine*4-c*40
    Image.fromarray(np.stack([v*1.05, v, v*.93], -1).clip(0, 255).astype('uint8')).save(f'client/public/textures/{name}.png')
    print(name, 'height px', np.ptp(H).round(), 'mean', v.mean().round())
    Image.fromarray(np.clip(H/34*255+128, 0, 255).astype('uint8')).save(f'client/public/textures/{name}-h.png')
make('rock', 5, [(6, 34), (15, 13), (36, 5)], 9, 1, 0)  # the last 0: no cracks
