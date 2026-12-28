"""pud.py : opening shot, frames 0-43, from one painted key; the painted water trembles with every step outside"""
import sys; sys.argv=['x','a','b','0']
import cv2,numpy as np,dust,warp
from chore import *
from tone import tone
warp.F='/root/pud/pos/'; key=cv2.imread('/root/pud/n22.png').astype(np.float32); h,w=576,1024
ms=np.zeros((h,w),np.float32); cv2.fillPoly(ms,[np.array([(205,400),(345,374),(440,370),(560,385),(690,392),(655,430),(640,455),(712,506),(560,522),(400,545),(190,540),(195,480),(250,430)])],1.); ms=cv2.GaussianBlur(ms,(0,0),7)
TR=[(s[0],min(1.,(12/abs(s[2][0]+12)))**.8) for s in STEPS if s[0]<44]; SRC=np.array([(-13.6,-.9),(-11.4,.2),(-12.4,-1.4)])
c=cam(22); M=warp.look(c); F=c['lens']/36*w; x,y=np.meshgrid(np.arange(w)+.5-w/2,h/2-np.arange(h)-.5); D=np.stack([x/F,y/F,-np.ones_like(x)],-1)@M[:3,:3].T; t=np.where(D[...,2]<-1e-4,-c['pos'][2]/np.minimum(D[...,2],-1e-4),0); WX_=np.clip(c['pos'][0]+D[...,0]*t,-60,60); WY_=np.clip(c['pos'][1]+D[...,1]*t,-40,40)
gx,gy=np.meshgrid(np.arange(w),np.arange(h)); gx=gx.astype(np.float32); gy=gy.astype(np.float32)
def slope(f):
    s=np.zeros((h,w))
    for t0,a in TR:
        if f<=t0: continue
        for q in SRC:
            d=np.hypot(WX_-q[0],WY_-q[1]); u=d-(f-t0)*.085; s+=a*np.exp(-(u/.26)**2)*np.sin(u*24)*np.exp(-.03*(f-t0))/(.6+d)*np.sign(WX_-q[0]+1e-3)
        s+=a*.35*np.exp(-(f-t0)/9)*np.sin(WX_*31+f*1.9)*np.sin(WY_*27-f*1.3)*(f-t0<40)
    return s
import os
os.makedirs('/root/pud/o',exist_ok=True); PU=dust.PU
for f in range(44):
    s=slope(f).astype(np.float32)*ms; k=cv2.remap(key,gx+3*s,gy+17*s,1,borderMode=1); k=k*(1+np.clip(s,-.6,.9)[...,None]*.55); o,m=warp.warp(22,f,k)
    d=np.load(f'/root/pud/pos/k22_{f:04d}.npz'); G3=np.dstack([gx,gy,gx*0]); mp,_=warp.warp(22,f,G3); fl=m[...,0]>.95; A_=np.c_[gx[fl],gy[fl],np.ones(fl.sum())][::37]; X_=np.linalg.lstsq(A_,mp[...,:2][fl][::37],rcond=None)[0].astype(np.float32); u=gx*X_[0,0]+gy*X_[1,0]+X_[2,0]; v_=gx*X_[0,1]+gy*X_[1,1]+X_[2,1]
    o=np.where(m>.02,o,0)*m+cv2.remap(k,u,v_,1,borderMode=cv2.BORDER_REFLECT)*(1-m)
    lamp=1+sum(-.30*a*np.exp(-(f-t0)/2.2)*np.cos((f-t0)*1.9) for t0,a in TR if f>=t0); yy=np.linspace(0,1,h)[:,None,None]; o=o*(1+(lamp-1)*.8)
    v=(o[...,::-1]/255).clip(0,1).astype(np.float32); z=d['z'].astype(np.float32); from warp import np as _
    a=np.zeros((h,w,3),np.float32); dust.SPKL=np.zeros((h,w,3),np.float32); dust.PU=PU; A=dust.comp(f,a.copy()+.05,z); dust.PU=[]; B=dust.comp(f,a.copy()+.05,z); q=np.maximum(A-B,0)*np.array([.7,.9,1.1],np.float32)*1.2
    v=1-(1-v)*(1-np.clip(q,0,.8)); cv2.imwrite(f'/root/pud/o/{f:04d}.png',(v[...,::-1]*255+np.random.default_rng(f).normal(0,2.2,(h,w,1))).clip(0,255).astype(np.uint8)); print(f,round(float(m.mean()),3),round(float(lamp),2),end=' | ',flush=True)
