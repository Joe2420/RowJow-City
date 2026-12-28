"""dust.py IN OUT frame-range|list : lays dust, haze and lens effects over the rendered frames, using their depth"""
import sys, os, numpy as np, cv2
from chore import *
from tone import tone
rg = np.random.default_rng(3); TX = []
for k in range(14):
    n = 0; g = np.random.default_rng(50+k)
    for o in range(5): s = 4*2**o; n = n+cv2.resize(g.random((s,s)).astype(np.float32), (192,192), interpolation=cv2.INTER_CUBIC)*.56**o
    n = (n-n.min())/np.ptp(n); y, x = np.mgrid[-1:1:192j,-1:1:192j]; r = np.hypot(x,y); a = np.clip((1-r)*1.7, 0, 1)*np.clip((n-.28)*2.1, 0, 1); a *= np.clip((1-r)*3, 0, 1); sh = np.clip(.75-.35*y+.6*(n-.5), .3, 1.5); TX.append(np.dstack([a, sh]).astype(np.float32))
PU = []
def puff(t, p, n, v, spread, up, r0, r1, life, dens, tint=(.21,.215,.22), dr=(0,0,0)):
    """t = frame it starts; speeds in m/s; the cloud shoots out, is braked by the air and hangs"""
    for _ in range(n):
        an = rg.uniform(0,2*pi); q = v*rg.uniform(.15,1); PU.append((t+rg.uniform(0,2.5), np.array(p,float)+rg.normal(0,1,3)*spread, np.array([cos(an)*q, sin(an)*q, up*rg.uniform(.1,1)])+np.array(dr)*rg.uniform(.2,1), r0*rg.uniform(.7,1.3), r1*rg.uniform(.6,1.4), life*rg.uniform(.7,1.3), dens*rg.uniform(.6,1.2), rg.integers(14), rg.uniform(0,360), tint))
for t, l, p, v in STEPS:
    if p[0] > WALL1-1: puff(t, p+V(0,0,.15), int(4+v*.7), .9+.22*v, (.25,.25,.05), .4+.09*v, .35, .9+.085*v, 26+v, .16+.022*v, dr=(.10*v,0,0))
for t, x, k in ((43.4,WALL1,1.),(196.8,WALL2,1.25)):
    puff(t, (x+.5,0,2.4), int(60*k), 4.5, (.3,1.4,1.3), 1.5, .5, 2.3, 70, .85, (.27,.27,.265), dr=(7*k,0,0)); puff(t+3, (x+.3,0,.4), int(40*k), 5, (.4,2.2,.2), .7, .6, 2.2, 90, .80, (.25,.25,.25), dr=(3.5,0,0)); puff(t+7, (x+.2,0,5.4), int(26*k), 1.2, (.3,2.2,.5), -.8, .4, 1.7, 70, .6, (.27,.27,.265))
for f in range(47,100,3): puff(f, (WALL1+.4,rg.uniform(-2.6,2.6),rg.uniform(3.5,5.8)), 1, .4, (.1,.3,.2), -1.6, .2, .8, 30, .3)
puff(235.5, (COLX-1,0,4.6), 40, 3.5, (.8,1.8,.3), .6, .4, 1.8, 40, .6)
for t in (4,12,19,25,30,35,38,41): puff(t, (WALL1+.6,rg.uniform(-4,4),rg.uniform(4,8)), 5, .2, (.1,1.2,.8), -1.2, .1, .5, 34, .28)
puff(209, (COLX,0,2), 40, 5, (.4,1,1.2), 1.5, .5, 2.1, 60, .6, dr=(5,0,0))
for f in range(206,236,2): puff(f, (rx(f)+2.5,rg.uniform(-1.6,1.6),.3), 5, 3, (.5,.8,.1), .8, .4, 1.6, 50, .34, dr=(.35*rv(f),0,0))
for f in np.arange(LAND, LAND+14, .8): puff(f, (wx(f)+rg.uniform(-2.2,1.2), -wy(f)-.7, .1), 3, 1.6, (.4,.3,.05), .7, .25, 1.1, 34, .30, dr=(0,-3.2,0))
puff(159.5, (WX,.2,.1), 16, 2.4, (1.2,.5,.05), .7, .3, 1.1, 30, .28, dr=(0,2.5,0))
SPK = [] # sparks: claws on the skid, horn on steel
def sparks(t, p, n, v, dr): 
    for _ in range(n): SPK.append((t+rg.uniform(0,1.5), np.array(p,float)+rg.normal(0,.12,3), rg.normal(0,1,3)*v*[1,1,.7]+np.array(dr)*rg.uniform(.4,1.3), rg.uniform(7,20)))
for f in np.arange(LAND, LAND+11, .5):
    for l in LEGS:
        P = wfoot(l, f)
        if P[1][2] < .02: sparks(f, P[1]*[1,-1,1]+[0,-.3,.05], 3, 1.5, (0,-5.5,2.4))
for t, p in ((208.5,(COLX,-.7,2.6)),(209.5,(COLX,.8,2.9)),(212,(COLX+.6,0,3))): sparks(t, p, 55, 4.5, (6,0,2.5))
def camera(f, W_, H_):
    c = cam(f); z = c['pos']-c['tgt']; z /= np.linalg.norm(z); x = np.cross((0,0,1), z); x /= np.linalg.norm(x); y = np.cross(z,x); M = np.eye(4); M[:3,0]=x; M[:3,1]=y; M[:3,2]=z; M = M@Rz(c['roll']); Ri = M[:3,:3].T; F = c['lens']/36*W_
    return lambda p: (lambda q: (W_/2+F*q[0]/max(.05,-q[2]), H_/2-F*q[1]/max(.05,-q[2]), -q[2], F))(Ri@(np.asarray(p)-c['pos'])), F
def ground(p, v, dt, up_g=9.8):
    q = p+v*dt+np.array([0,0,-.5*up_g*dt*dt]); return q
def comp(f, c, z):
    H_, W_ = z.shape; pr, F = camera(f, W_, H_); c = c.astype(np.float32); z = z.astype(np.float32)
    hz = 1-np.exp(-np.minimum(z,70)*.011); c = c*(1-hz[...,None])+np.array([.045,.056,.068],np.float32)*hz[...,None]
    L = []
    for t, p, v, r0, r1, life, dens, k, rot, tint in PU:
        a = (f-t)
        if a <= 0 or a > life: continue
        dt = a/24; q = p+v*(1-np.exp(-2.6*dt))/2.6+np.array([0,0,.10*dt]); q[2] = max(q[2], .12); r = r0+(r1-r0)*(1-np.exp(-2.2*dt)); X, Y, D, _ = pr(q)
        if D < .6: continue
        L.append((D, X, Y, F*r/D, r, dens*min(1,a/2.)*(1-(a/life))**1.2*min(1,(D-.6)/2.5), k, rot+a*.5, tint))
    for D, X, Y, R_, r, al, k, rot, tint in sorted(L, reverse=True):
        x0, x1, y0, y1 = int(max(0,X-R_)), int(min(W_,X+R_)), int(max(0,Y-R_)), int(min(H_,Y+R_))
        if x1-x0 < 2 or y1-y0 < 2 or al < .004: continue
        s = 96/R_; cr, sr = np.cos(np.radians(rot)), np.sin(np.radians(rot)); A = np.array([[cr*s,-sr*s,96+s*(cr*(x0-X)-sr*(y0-Y))],[sr*s,cr*s,96+s*(sr*(x0-X)+cr*(y0-Y))]],np.float32); tx = cv2.warpAffine(TX[k], A, (x1-x0,y1-y0), flags=cv2.INTER_LINEAR|cv2.WARP_INVERSE_MAP); a = tx[...,0]*al*np.clip((z[y0:y1,x0:x1]-(D-r*.6))/(r*1.2), 0, 1); b = c[y0:y1,x0:x1]; b += (np.array(tint,np.float32)*tx[...,1:2]*np.exp(-D*.011)-b)*a[...,None]
    for t, p, v, life in SPK:
        a = f-t
        if a <= 0 or a > life: continue
        dt = a/24; q = p+v*dt-np.array([0,0,4.9*dt*dt]); q0 = p+v*(dt-.022)-np.array([0,0,4.9*(dt-.022)**2])
        if q[2] < 0: continue
        X, Y, D, _ = pr(q); X0, Y0, D0, _ = pr(q0)
        if D < .5 or not (0 <= X < W_ and 0 <= Y < H_) or z[int(Y),int(X)] < D-.3: continue
        m = np.array([3.6,1.5,.42],np.float32)*(1-a/life)*2; lay = SPKL; cv2.line(lay, (int(X0*4),int(Y0*4)), (int(X*4),int(Y*4)), tuple(map(float,m)), max(1,int(F*.007/D)), cv2.LINE_AA, 2)
    c = c+SPKL+cv2.GaussianBlur(SPKL,(0,0),W_/260)*1.2; SPKL[:] = 0
    c = c*np.clip(.62+.9*c.max(2,keepdims=True)**.6, .6, 1.2); s = cv2.resize(c, (W_//4,H_//4), interpolation=cv2.INTER_AREA); br = np.maximum(s-.75, 0); gl = cv2.GaussianBlur(br,(0,0),W_/300)*.35+cv2.GaussianBlur(br,(0,0),W_/75)*.18; c += cv2.resize(gl,(W_,H_)); y, x = np.mgrid[-1:1:H_*1j,-1:1:W_*1j]; return c*(1-.30*np.clip(x*x*.6+y*y*.45,0,1))[...,None].astype(np.float32)
if __name__ == '__main__':
    IN, OUT, a = sys.argv[1:4]; os.makedirs(OUT, exist_ok=True); FR = range(*map(int, a.split(':'))) if ':' in a else [int(q) for q in a.split(',')]
    for f in FR:
        d = np.load(f'{IN}/{f:04d}.npz'); SPKL = np.zeros(d['c'].shape, np.float32); o = tone(comp(f, d['c'], d['z']), 1.25); cv2.imwrite(f'{OUT}/{f:04d}.jpg', (o*255+np.random.default_rng(f).normal(0,2.0,o.shape[:2])[...,None]).clip(0,255).astype(np.uint8)[...,::-1], [1,95])
