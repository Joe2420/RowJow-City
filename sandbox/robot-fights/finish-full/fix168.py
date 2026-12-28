import cv2,numpy as np
from warp import *
k=cv2.imread('/root/fn/key168.png').astype(np.float32); t=cv2.imread('/root/fn/t0168.png').astype(np.float32); I=np.load('/root/fn/id/0168.npy')
r=np.zeros((576,1024),bool); r[205:395,222:335]=True; r&=(I==0)
near=np.zeros_like(r); near[190:410,120:215]=True; near[190:410,345:400]=False
def st(a,m): return a[m].mean(0),a[m].std(0)
# match the plain wall render to the painted wall row by row
g=t.mean(2,keepdims=True).repeat(3,2)
o=k.copy(); 
for y in range(200,400):
    y0,y1=max(0,y-6),y+7; a=k[y0:y1,130:215].reshape(-1,3); b=g[y0:y1,130:215].reshape(-1,3)
    o[y]=(g[y]-b.mean(0))*(a.std(0)/np.maximum(b.std(0),3)).clip(.3,1.2)+a.mean(0)
n=np.random.default_rng(1).normal(0,3,(576,1024,1)); w=cv2.GaussianBlur(r.astype(np.float32),(0,0),6)[...,None]*(1-cv2.GaussianBlur((I>0).astype(np.float32),(0,0),.8)[...,None])
cv2.imwrite('/root/fn/key168.png',(k*(1-w)+(o+n)*w).clip(0,255).astype(np.uint8))
