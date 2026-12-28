import cv2, sys, numpy as np, os
d, out, a, b, st, n = sys.argv[1], sys.argv[2], *map(int, sys.argv[3:7]); ims = []
for f in range(a, b, st):
    p = f'{d}/{f:04d}.jpg'
    if not os.path.exists(p): continue
    i = cv2.resize(cv2.imread(p), (384,216)); cv2.putText(i, str(f), (5,16), 0, .5, (0,255,255), 1); ims.append(i)
ims += [ims[0]*0]*(-len(ims) % n); cv2.imwrite(out, np.vstack([np.hstack(ims[i:i+n]) for i in range(0,len(ims),n)]))
