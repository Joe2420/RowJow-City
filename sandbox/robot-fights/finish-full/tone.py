import numpy as np, cv2, sys
def tone(c, ex=1.0):
    x = np.maximum(c.astype(np.float32)*ex, 0); y = x*(2.51*x+.03)/(x*(2.43*x+.59)+.14); return np.clip(y, 0, 1)**(1/2.2)
if __name__ == '__main__':
    ims = []
    for f in sys.argv[3:]: i = (tone(np.load(f'{sys.argv[1]}/{int(f):04d}.npz')['c'])*255).astype(np.uint8)[...,::-1].copy(); cv2.putText(i, f, (8,22), 0, .6, (0,255,255), 1); ims.append(i)
    n = 3; ims += [ims[0]*0]*(-len(ims) % n); cv2.imwrite(sys.argv[2], np.vstack([np.hstack(ims[i:i+n]) for i in range(0,len(ims),n)]))
