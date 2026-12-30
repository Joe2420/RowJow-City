"""the puddle in the opening: outline, and a surface that trembles with each step outside, then with the blow"""
import numpy as np,cv2
OFF=20            # film frame = physics frame + OFF : the wall is hit at film frame 50
X0,X1,Y0,Y1=-3.6,3.9,1.7,9.6; C=(.15,4.7)
STEP=[(14,.4),(26,.65),(38,1.),(50,2.6)]   # steps outside coming closer, then the blow
_g=np.random.default_rng(31)
def fb(seed,n,k0,sh=(512,512)):
    r=np.random.default_rng(seed); a=0
    for i in range(n): k=k0*2**i; a=a+cv2.resize(r.normal(0,1,(k,k)).astype(np.float32),sh,interpolation=cv2.INTER_CUBIC)*.55**i
    return a/a.std()
N1=fb(5,6,5); N2=fb(6,5,12)
def sm(n,x,y): return cv2.remap(n,((x-X0)/(X1-X0)*511).astype(np.float32),((y-Y0)/(Y1-Y0)*511).astype(np.float32),1,borderMode=cv2.BORDER_REFLECT)
def depth(x,y):
    """above 0: water. below 0: distance to the shore, about in metres"""
    e=1-np.sqrt(((x-C[0])/2.75)**2+((y-C[1])/2.6)**2); return e+.17*sm(N1,x,y)+.05*sm(N2,x,y)
SRC=[(-2.2,9.3),(2.6,9.0),(.4,9.6),(-3.4,6.4),(3.7,5.6),(.25,3.9)]   # waves start at the far shore, the side the steps come from
def height(x,y,f):
    t=f/24.; h=.00022*np.sin(5.1*x+3.*y+1.7*t)+.00018*np.sin(-3.7*x+7.3*y-2.1*t)
    for s,(px,py) in enumerate(SRC):
        r=np.hypot(x-px,y-py)
        for f0,a in STEP:
            q=(f-f0)/24.-.04*s
            if q<=0: continue
            if a>2: a=.45 if s==5 else 1.5      # the blow: chop from the far shore, not a neat ring
            c=1.9; lam=(.16,.21,.13,.19,.15,.17)[s]; ph=r-c*q; h=h+(1.7 if s==5 else 1.25)*a*.0030*np.exp(-q*1.5)*np.exp(-r*.12)*np.where(ph<0,1.,np.exp(-(ph/.10)**2))*np.exp(np.minimum(ph,0)*.8)*np.sin(2*np.pi*ph/lam+s)
    for f0,a in STEP:      # the ground itself shakes: a fine standing pattern that dies fast
        q=(f-f0)/24.
        if q>0: h=h+min(a,.8)*.0007*np.exp(-q*5.)*np.sin(2*np.pi*x/.11+.7*np.sin(y*3))*np.sin(2*np.pi*y/.13+.8*np.sin(x*2.3))*np.cos(2*np.pi*7*q)
    return h
