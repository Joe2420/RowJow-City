"""Ironhorn stands, breathes, then walks a few heavy steps and stops. frame -> pose (24 fps, metres)"""
import sys,os,numpy as np
sys.path[:0]=[os.path.expanduser('~/f2/t2'),os.path.expanduser('~/f2')]
from chore import R,LEGS,foot,V,ss
N=240; DT=.1; FF=np.arange(-20,N+20,DT); HEAD=np.radians(66.); YAW=66.; P0=np.array([-3.1,-17.6]); CYC=3; STR=2.05; DUTY=.79; U0=.77
OFF=dict(HL=0.,FL=.25,HR=.5,FR=.75)
v_=ss((FF-34)/34)*(1-ss((FF-186)/30)); v_=v_/(v_.sum()*DT/24)*CYC*STR; x_=np.cumsum(v_)*DT/24; u_=U0+x_/STR
xy=lambda f:P0+np.interp(f,FF,x_)*np.array([np.cos(HEAD),np.sin(HEAD)])
ev={}
for l in LEGS:
    w=(u_-OFF[l])%1; on=w<DUTY; e=[]; i=0
    while i<len(FF):
        if on[i]:
            j=i
            while j+1<len(FF) and on[j+1] and w[j+1]>=w[j]-.5: j+=1
            # the foot stands where the body will be above it at the middle of this phase
            k=np.floor(u_[i]-OFF[l]+1e-6); xm=(k+OFF[l]+DUTY/2-U0)*STR; c=P0+xm*np.array([np.cos(HEAD),np.sin(HEAD)]); e.append([FF[i],FF[j],R.neutral(c,YAW,l)]); i=j+1
        else: i+=1
    ev[l]=e
STEPS=sorted((e[0],l,e[2]) for l in LEGS for e in ev[l] if e[0]>0)
def spring(evs,gain,fr=1.7,z=.45):
    y=np.zeros(len(FF)); v=p=0.; w=2*np.pi*fr; dt=DT/24; k={int(round((f-FF[0])/DT)):a for f,a in evs}
    for i in range(len(FF)): v+=-k.get(i,0)*gain; v+=(-w*w*p-2*z*w*v)*dt; p+=v*dt; y[i]=p
    return y
SP=spring([(s[0]+.6,1. if s[1][0]=='F' else .7) for s in STEPS],.42)
def pose(f):
    mv=np.interp(f,FF,v_)/v_.max(); d=2*np.pi*np.interp(f,FF,u_); br=np.sin(f/24*2*np.pi*.32); p=xy(f); ac=np.interp(f,FF,np.gradient(v_,DT/24))
    sup=np.sin(d+.9)   # weight goes over the standing side
    side=.10*sup*mv; n=np.array([-np.sin(HEAD),np.cos(HEAD)]); z=-.06+.012*br*(1-.6*mv)+float(np.interp(f,FF,SP))+.03*mv*np.cos(2*d+.5)
    P=dict(pos=(*(p+n*side),z),yaw=YAW+1.2*mv*np.sin(d),pitch=.5*ac+1.1*mv*np.sin(2*d+.9),roll=2.2*mv*np.sin(d+.9),twist=2.6*mv*np.sin(d+.2),bend=1.0*mv*np.sin(2*d+1.6)+.5*br*(1-mv),
        neck=-13-5*mv-2.8*mv*np.sin(2*d+1.9)+.7*np.sin(f/24*2*np.pi*.32-.7)-6*float(ss((f-196)/26)), head=-11+1.6*mv*np.sin(2*d+2.6)+.4*br, nyaw=-3+9*float(ss((f-6)/22))*(1-float(ss((f-40)/40)))-7*float(ss((f-200)/30))-2*mv*np.sin(d+.4), hroll=1.5*mv*np.sin(d+1), jaw=5+2*br)
    P['feet']={l:foot(ev[l],f,.36 if l[0]=='F' else .30,20) for l in LEGS}; return P
