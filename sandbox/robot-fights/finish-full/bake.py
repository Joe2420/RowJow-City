"""Robot meshes for the preview: skin weights once, then a deformed mesh for any frame."""
import numpy as np, os, cv2
from chore import *
import beast
from beast import Bind, weights, joints, fangs, deform, follow
D = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))+'/v3/'
class Body:
    def __init__(s, kind):
        p = ('rh','fit_rs','RH') if kind == 'rhino' else ('wh','fit_ws','WH'); b = Bind(kind, D+p[0]+'_sym.ply', D+p[1]+'.json'); t = np.load(D+p[2]+'_tex.npz'); n, Wt = weights(b); f = b.f; v = b.v
        fn = np.cross(v[f[:,1]]-v[f[:,0]], v[f[:,2]]-v[f[:,0]]); c = v[f].mean(1)
        if (fn*(c-c.mean(0))).sum() < 0: f = f[:,::-1]
        b.constants(); v, f, Wt, U, VI = joints(b, f, Wt, n, t['uv'], t['vis']); b.v = v
        if 'fangs' in b.c: v, f, Wt, U, VI = fangs(b, f, Wt, n, U, VI); b.v = v
        s.b, s.n, s.W, s.v, s.f, s.uv, s.vis = b, n, Wt, v, f, U, VI; s.rob, s.fn = (R, rhino) if kind == 'rhino' else (W, wolf)
        s.dom = Wt.argmax(1)
    def at(s, f): return deform(s.v, s.W, s.n, follow(s.b, s.rob.solve(s.fn(f))))
class Body6:
    """monsters/v6 robots: rebuilt shapes with whole legs, on the same skeleton"""
    def __init__(s, kind):
        import beast6 as b6
        rh = kind == 'rhino'; s.b6 = b6; s.d6 = os.path.dirname(D[:-1])+('/v6/rhino/' if rh else '/v6/'); d = np.load(s.d6+('rr.npz' if rh else 'rw.npz')); s.kind = kind
        s.v = d['v'].astype(float)*[1,1. if rh else 1.16,1]; s.f = d['f']; s.W = d['w'].astype(float); s.n = [str(q) for q in d['names']]; s.uv = d['uv']*[1,-1]+[0,1]; s.glow = d['glow'].astype(np.float32); s.raw = d['raw']; s.uvl = d['uvl'] if 'uvl' in d.files else None; s.tint = d['tint'].astype(np.float32) if 'tint' in d.files else None
        b6.CFG[kind].update(**(dict(thick=1.1, jawopen=10) if rh else dict(thick=1.15, headsize=1.08, jawopen=34))); s.b = b6.Bind(kind, D+('rh_sym.ply' if rh else 'wh_sym.ply'), D+('fit_rs.json' if rh else 'fit_ws.json')); s.b.constants(); s.rob, s.fn = (R, rhino) if rh else (W, wolf); s.dom = s.W.argmax(1); s.vis = np.ones(len(s.v), np.float32)
        s.leg = {l: s.W[:,[i for i, k in enumerate(s.n) if k[:2] == l]].sum(1) for l in LEGS}; s.foot = {l: s.dom == s.n.index(l+'4') for l in LEGS}
    def at(s, f, lift=True):
        v = s.b6.deform(s.v, s.W, s.n, s.b6.follow(s.b, s.rob.solve(s.fn(f))))
        if lift: # a sole that dips under the floor lifts the lower leg with it, fading out towards the knee
            for l in LEGS:
                d = -v[s.foot[l],2].min()-.01
                if d > 0: h = np.clip(1-(v[:,2]+d)/1.5, 0, 1); v[:,2] += d*h*h*(3-2*h)*s.leg[l]
        return v
if __name__ == '__main__':
    from scipy.spatial import cKDTree
    r, w = Body('rhino'), Body('wolf'); feet = {}
    for nm, B in (('rhino',r),('wolf',w)):
        sole = {l: np.where((B.dom == B.n.index(l+'4')))[0] for l in LEGS}; prev = None; sl = []; zz = []
        for f in range(0, N, 1):
            v = B.at(f); P = B.fn(f); cur = {}
            for l in LEGS:
                q = v[sole[l]]; cur[l] = (np.r_[np.median(q[:,:2],0), q[:,2].min()], P['feet'][l][1]); 
                if P['feet'][l][1][2] < .001: zz.append((round(float(q[:,2].min()),2), f, l))
                if prev is not None and np.linalg.norm(P['feet'][l][1]-prev[l][1]) < 1e-6: sl.append((round(float(np.linalg.norm(cur[l][0][:2]-prev[l][0][:2])),3), f, l))
            prev = cur
        sl.sort(reverse=True); zz.sort(); print(nm, 'planted foot moves (m/frame): worst', sl[:8], 'share over 3 cm %.1f%%'%(100*np.mean([q[0] > .03 for q in sl]))); print('  sole height: lowest', zz[:3], 'highest', zz[-3:])
    for f in range(150, 200, 3):
        d, _ = cKDTree(r.at(f)[::5]).query(w.at(f)[::5]); print(f, round(float(d.min()),2), end=' | ')
