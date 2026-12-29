"""tint.py : frames 190-196 take the slow colour (not the brightness) of the wall in 197, so the wall does not change colour when it breaks"""
import cv2,numpy as np
b=lambda a:cv2.GaussianBlur(a,(0,0),14)
r=cv2.imread('/root/fn/o2/0197.png').astype(np.float32)+4; R=b(r); R/=R.mean(2,keepdims=True)
for f in range(190,197):
    o=cv2.imread(f'/root/fn/o/{f:04d}.png').astype(np.float32); O=b(o+4); O/=O.mean(2,keepdims=True); q=(o+4)*np.clip(R/O,.6,1.6)-4; q*=o.mean(2,keepdims=True).clip(1)/q.mean(2,keepdims=True).clip(1); cv2.imwrite(f'/root/fn/o2/{f:04d}.png',q.clip(0,255).astype(np.uint8))
