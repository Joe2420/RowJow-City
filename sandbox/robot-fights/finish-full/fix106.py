import cv2,numpy as np
from paste import B
L=lambda p:cv2.imread(p).astype(np.float32); O='/root/fn/out/'; from warp import local
fe=lambda m,s:cv2.GaussianBlur(m.astype(np.float32),(0,0),s)[...,None]
I=np.load('/root/fn/id/0106.npy'); A=L(O+'r2/106_tv5.png'); W=L(O+'r1/106_s5.png'); t=L('/root/fn/t0106.png'); X=np.mgrid[0:576,0:1024][1]
w=fe(X>640,18); W=local(W,A,(X>500)&(X<700)&(I==0),60)*.5+W*.5; C=A*(1-w)+W*w
q=np.zeros((576,1024),bool); q[308:380,378:505]=True; w=fe(q,5); C=C*(1-w)+W*w; A0=C.copy()
# keep the painted hole, take the wrong figure out, put the real rhino and its flying stones in
r=np.zeros((576,1024),bool); r[225:362,183:345]=True; xs=np.linspace(0,1,166)[:,None]; o=C.copy()
for yy in range(215,366):
    q0=max(yy,254)
    a=C[q0-3:q0+4,168:180].mean((0,1)); b=C[q0-3:q0+4,347:357].mean((0,1)); o[yy,181:347]=a*(1-xs)+b*xs
o+=np.random.default_rng(1).normal(0,2.5,(576,1024,1)); z=np.load('/root/fn/tex/0106.npz')['z']
Y,X=np.mgrid[0:576,0:1024]; s=((X>85)&(X<118)|(X>398)&(X<440))&(Y>150)&(Y<290); M=np.c_[X[s],Y[s],np.ones(s.sum())]; v=np.linalg.lstsq(M,1/z[s],rcond=None)[0]; zw=1/(v[0]*X+v[1]*Y+v[2]); print('wall fit',np.abs(zw[s]-z[s]).max(),zw[250,260],z[250,260])
rh=I==1; rub=(z<zw-1.2)&~rh; r&=~(rub&(Y>338)); w=fe(r,2); C=C*(1-w)+o*w
x,y,cw=B[106]; h=cw*9//16; P=C.copy(); P[y:y+h,x:x+cw]=cv2.resize(L(O+'r6/106c_i5.png'),(cw,h),interpolation=cv2.INTER_AREA); P=P*.9+np.array([92,70,48],np.float32)*.12
e=np.zeros((576,1024),bool); e[y+1:y+h-1,x+1:x+cw-1]=True; m=(rh|(rub&(Y<338)&(X<350)))&e; w=fe(m,.7); C=C*(1-w)+P*w; print(rh.sum(),(rh&~e).sum())
cv2.imwrite('/root/fn/key106.png',C.clip(0,255).astype(np.uint8)); cv2.imwrite('/root/fn/v.jpg',np.vstack([C,A0]).clip(0,255).astype(np.uint8))
