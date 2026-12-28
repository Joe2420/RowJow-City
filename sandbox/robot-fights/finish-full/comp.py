import cv2,numpy as np
from warp import *
L=lambda p:cv2.imread(p).astype(np.float32); O='/root/fn/out/'
fe=lambda m,s=2:cv2.GaussianBlur(m.astype(np.float32),(0,0),s)[...,None]
# --- 168: rhino paint from the charge, hall and wolf from the painted picture
I=np.load('/root/fn/id/0168.npy'); s5=L(O+'r1/168_s5.png'); g=L('/root/fn/i168.png'); a,m=warp(134,168,L('/root/fn/key134.png')); rh=I==1
I0=np.load('/root/fn/rob/0134.npy').astype(np.float32); kr=warp(134,168,I0[...,None].repeat(3,2))[0][...,:1]; m=m*rh[...,None]*(kr>.98)
gr=local(g,a,(m[...,0]>.9),25) if m.sum()>500 else g; R=a*m+gr*(1-m)
bad=np.zeros((576,1024),bool); bad[185:500,215:680]=True; bad&=(I==0); z=np.load('/root/fn/tex/0168.npz')['z']; old=np.zeros_like(bad); 
dk=(s5.mean(2)<48)|((s5[...,2]>1.25*s5[...,0]+12)); dk=cv2.morphologyEx(dk.astype(np.uint8),cv2.MORPH_OPEN,np.ones((5,5)))>0; bad&=cv2.dilate(dk.astype(np.uint8),np.ones((13,13)))>0; bad[430:]=False
good=~bad&(I==0); bg=local(g,s5,good,25); w=fe(bad,3); C=s5*(1-w)+bg*w; w=fe(rh,.8); C=C*(1-w)+R*w; cv2.imwrite('/root/fn/i168.png',C.clip(0,255).astype(np.uint8)); print('rhino carried',m.sum()/rh.sum())
# --- 106: hall from one, wolf side and truck from another, far rhino from the render
I=np.load('/root/fn/id/0106.npy'); A=L(O+'r2/106_tv5.png'); B=L(O+'r1/106_s5.png'); g=L('/root/fn/i106.png'); x=np.mgrid[0:576,0:1024][1]
w=cv2.GaussianBlur((x>640).astype(np.float32),(0,0),18)[...,None]; B=local(B,A,(x>500)&(x<700)&(I==0),60)*.5+B*.5; C=A*(1-w)+B*w
t=np.zeros((576,1024),bool); t[308:380,378:505]=True; w=fe(t,5); C=C*(1-w)+B*w
rh=I==1; r=np.zeros_like(t); r[165:350,120:395]=True; q=np.zeros_like(r); q[120:345,60:470]=True; q&=~r; zz=np.load('/root/fn/tex/0106.npz')['z']; gl=local(g,C,q&(zz<400),45); gl[zz>400]=(70,48,30); bgw=fe(r,9); C=C*(1-bgw)+gl*bgw; w=fe(rh,.8); haze=np.array([92,70,48],np.float32); C=C*(1-w)+(g*.72+haze*.28)*w; cv2.imwrite('/root/fn/c106.png',C.clip(0,255).astype(np.uint8))
cv2.imwrite('/root/fn/v.jpg',np.vstack([C,L('/root/fn/i168.png')]).clip(0,255).astype(np.uint8))
