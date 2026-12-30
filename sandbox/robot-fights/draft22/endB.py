import numpy as np,cv2,warp
c=np.load('/root/hd/B2o/0000.npy').astype(np.float32)
for f in range(1,27): cv2.imwrite(f'/root/hd/B2o/{f:04d}.png',warp.film(c,1.1,f,bloom=.06))
