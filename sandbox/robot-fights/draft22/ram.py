"""Ironhorn comes through the outer wall: runs at it from the yard, the wall stops it. Real time, 24 fps"""
import numpy as np
from chore import R,LEGS,ss
import os
WY=17.3; TH=float(os.environ.get("WTH",".22")); CX=-.15; HITF=30.; NOSE=4.72; NB_=160; DEC=float(os.environ.get('DEC','2.05')); BACK=float(os.environ.get('BACK','2.0'))
_f=np.arange(-30,NB_+6,.1); _v=np.where(_f<HITF,5.4,0.)
for i,f in enumerate(_f):
    if f>=HITF: t=(f-HITF)/24.; _v[i]=5.4*np.exp(-t*DEC)*(1-ss((t-1.05)/.5))-BACK*float(ss((t-1.75)/.7))
_x=np.cumsum(_v)*.1/24; _x-=np.interp(HITF,_f,_x)
def y_(f): return WY+TH+NOSE-np.interp(f,_f,_x)   # body centre
def sh(f,a,w,d=2.2): t=(f-HITF)/24.; return 0. if t<0 else a*np.exp(-d*t)*np.sin(w*t)
def pose(f):
    t=(f-HITF)/24.; g=1. if t<0 else float(max(np.exp(-t*2.),.45*ss((t-1.75)/.7))); d=f*.42
    P=dict(pos=(CX,y_(f),-.22+.05*g*np.sin(2*d)),yaw=-90.,pitch=-2.5*sh(f,1,9)+1.5*g*np.sin(d),roll=1.2*g*np.sin(d+.5)+sh(f,1.5,11),bend=1.5*g*np.sin(d+1),twist=0.,
      neck=-19+sh(f,9,7)+5*float(ss((t-.9)/.7)),head=-9-sh(f,6,8)+4*float(ss((t-1.3)/.6)),nyaw=sh(f,5,6)-6*float(ss((t-1.5)/.8)),hroll=sh(f,4,9),jaw=6+10*float(ss((t-1.4)/.4))*(1-float(ss((t-2.6)/.6))))
    # legs are behind the wall: simple steps that keep up with the body
    F={}
    for k,l in enumerate(LEGS):
        u=(-np.interp(f,_f,_x)/3.2+k*.27); w=u%1.; c=np.array([CX,y_(f)]); q=R.neutral(c,-90,l); s=(w-.5)*1.6 if w<.62 else ((1-w)/.38-.5)*1.; q=q+np.array([0,(s if t<2 else s),0]); q[2]=0 if w<.62 else .3*np.sin(np.pi*(w-.62)/.38); F[l]=('W',q,0.)
    P['feet']=F; return P
