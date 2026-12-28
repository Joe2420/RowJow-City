"""Take 1, ten seconds, one continuous piece of movement: frame -> poses of both robots, contacts, cameras. Metres, z up, 24 fps."""
import sys, os, numpy as np
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from scipy.interpolate import PchipInterpolator
from rig import *
N = 240; FPS = 24.
_c = {}
def K(f, *k):
    s = repr(k)
    if s not in _c: x = [a[0] for a in k]; _c[s] = (PchipInterpolator(x, np.array([a[1] for a in k], float)), x[0], x[-1])
    p, a, b = _c[s]; r = p(np.clip(f, a, b)); return float(r) if np.ndim(r) == 0 else r
def ss(x): x = np.clip(x, 0, 1); return x*x*(3-2*x)
def hit(f, f0, amp, dec=.25, w=1.5): t = f-f0; return 0. if t < 0 else amp*np.exp(-dec*t)*np.sin(w*t)
class Skel(Robot):
    """the film skeleton without its grey bodies"""
    def __init__(s, kind):
        s.k = kind; s.parts = {}
        if kind == 'rhino':
            s.H=2.75; s.hip=dict(F=V(1.65,1.0,-.15),H=V(-1.95,.95,0)); s.L=dict(F=(1.3,1.2),H=(1.25,1.1)); s.ank=dict(F=V(-.05,0,.45),H=V(-.28,0,.75))
            s.neckb=V(2.25,0,.35); s.nl=1.0; s.jp=V(.55,0,-.5); s.foot0=dict(F=V(1.75,1.12,0),H=V(-2.0,1.05,0))
        else:
            s.H=2.95; s.hip=dict(F=V(1.2,.58,-.2),H=V(-1.7,.5,.05)); s.L=dict(F=(1.35,1.35),H=(1.35,1.4)); s.ank=dict(F=V(-.12,0,.4),H=V(-.62,0,.95))
            s.neckb=V(1.55,0,.45); s.nl=1.15; s.jp=V(.3,0,-.26); s.foot0=dict(F=V(1.35,.55,0),H=V(-1.75,.6,0))
R, W = Skel('rhino'), Skel('wolf')
# ---------------------------------------------------------------- time base, sampled ten times a frame
DT = .1; FF = np.arange(-40, N+20, DT)
WALL1 = -30.; NOSE = 4.75            # horn tip ahead of the body centre
VK = ((-40,5.0),(0,5.4),(38,6.6),(44,6.4),(48,5.8),(58,5.6),(74,3.9),(87,2.3),(96,2.6),(106,5.6),(120,9.4),(138,12.7),(158,14.6),(188,14.9),(194,14.0),(197,12.6),(201,9.6),(207,8.0),(210,7.0),(219,4.9),(228,2.2),(235,.5),(240,.1),(262,.0))
v_ = np.array(K(FF, *VK)); x_ = np.cumsum(v_)*DT/FPS; x_ += (WALL1-NOSE)-np.interp(44, FF, x_)
rx = lambda f: float(np.interp(f, FF, x_)); rv = lambda f: float(np.interp(f, FF, v_))
ac = np.gradient(v_, DT/FPS); ac = np.convolve(ac, np.ones(41)/41, 'same'); ra = lambda f: float(np.interp(f, FF, ac))
WALL2 = rx(197)+NOSE; COLX = rx(207.5)+NOSE; WX = rx(165)+NOSE+3.0  # where the wolf stands: the horn arrives when it has just left
gal = lambda v: float(ss((v-3.)/7.)); gv = np.array([gal(v) for v in v_]); gv = np.convolve(np.pad(gv,100,'edge'), np.hanning(201)/np.hanning(201).sum(), 'valid')
stride = 2.0+.7*np.clip(v_/3,0,1)+gv*4.9; phi_ = np.cumsum(v_/stride)*DT/FPS; duty_ = .70-.38*gv
OFF_W = dict(HL=0.,FL=.25,HR=.5,FR=.75); OFF_G = dict(HL=0.,HR=.12,FL=.5,FR=.64)
def plan():
    """foot contacts found by walking the timeline once: a foot stays exactly where it landed until it lifts"""
    out = {}
    for l in LEGS:
        u = phi_-(OFF_W[l]+(OFF_G[l]-OFF_W[l])*gv); w = u-np.floor(u); on = w < duty_; ev = []; i = 0
        while i < len(FF):
            if on[i]:
                j = i
                while j+1 < len(FF) and on[j+1] and w[j+1] >= w[j]-.5 and x_[j]-x_[i] < 2.15: j += 1
                x = (x_[i]+x_[j])/2; f = (FF[i]+FF[j])/2
                ev.append([FF[i], FF[j], R.neutral((x, rside(f)), ryaw(f), l)]); i = j+(1 if not (j+1 < len(FF) and on[j+1]) else 45)
            else: i += 1
        out[l] = ev
    return out
ryaw = lambda f: K(f, (150,0),(168,-1.5),(190,0),(206,-2),(214,-8),(228,-12),(240,-13)); rside = lambda f: K(f, (150,0),(170,-.35),(190,-.3),(210,-.2),(228,-.35))
CON = plan()
def foot(ev, f, lift, kick):
    for a, b, p in ev:
        if a <= f <= b: return ('W', p, 0.)
    prev = [e for e in ev if e[1] < f]; nxt = [e for e in ev if e[0] > f]
    if not prev or not nxt: return ('W', (prev or nxt)[0 if not prev else -1][2], 0.)
    a, b = prev[-1], nxt[0]; q = (f-a[1])/(b[0]-a[1]); e = q*q*(3-2*q); p = a[2]+(b[2]-a[2])*e; p[2] = lift*np.sin(np.pi*q)**.9
    return ('W', p, -kick*np.sin(np.pi*min(1, q*1.3))*(1-q))
# springs: every landing foot pushes the heavy body down, it comes back slowly
def spring(events, gain, fr=2.1, z=.34):
    y = np.zeros(len(FF)); v = 0.; p = 0.; w = 2*np.pi*fr; dt = DT/FPS; k = {}
    for f, a in events: k[int(round((f-FF[0])/DT))] = k.get(int(round((f-FF[0])/DT)), 0)+a
    for i in range(len(FF)): v += -k.get(i, 0)*gain; v += (-w*w*p-2*z*w*v)*dt; p += v*dt; y[i] = p
    return y
STEPS = sorted((e[0], l, e[2], rv(e[0])) for l in LEGS for e in CON[l] if e[0] > -30)
SP = spring([(s[0], .35+.05*s[3]) for s in STEPS]+[(44,.8),(198,1.5),(208,1.6),(235,2.6)], .95)
def rhino(f):
    v = rv(f); g = gal(v); mv = min(1, v/1.5); d = 2*np.pi*float(np.interp(f, FF, phi_)); a = np.clip(ra(f), -16, 9); sink = float(np.interp(f, FF, SP))
    P = dict(pos=(rx(f), rside(f), 0), yaw=ryaw(f))
    z = -.10-.12*g+.20*g*np.sin(d+2.2)+.05*(1-g)*mv*np.cos(2*d+.6)+max(sink, -.42)
    pit = 6.*g*np.sin(d+.7)+.34*a*(1 if a > 0 else .42); bend = 4.5*g*np.sin(d+2.0)
    roll = (2.6*(1-g)*np.sin(d+.8)+2.0*g*np.sin(d))*mv; tw = 3*(1-g)*np.sin(d)*mv
    neck = K(f, (0,-10),(36,-20),(44,-27),(49,-6),(56,8),(66,-4),(80,-8),(88,-16),(96,-25),(112,-20),(150,-23),(186,-26),(196,-31),(201,-14),(206,-20),(212,4),(222,-12),(230,-20),(240,-8))
    neck -= hit(f,235,15,.16,.42); neck -= 5*g*np.sin(d+.4)+3*(1-g)*mv*np.sin(2*d+1.8)
    P.update(neck=neck-(pit+bend)*.72, head=K(f, (0,-12),(44,-8),(52,-2),(70,-14),(96,-10),(196,-8),(204,6),(214,-4),(240,-14)),
        nyaw=hit(f,58,17,.09,.62)+K(f, (150,0),(160,-5),(167,-12),(174,-5),(184,0),(214,0),(226,-9),(240,-26))+hit(f,198,9,.2,1.0), hroll=hit(f,59,12,.1,.62)+hit(f,208,10,.16,.9),
        jaw=K(f, (40,4),(47,20),(56,24),(68,6),(84,3),(94,14),(104,6),(150,10),(166,24),(180,8),(196,4),(202,26),(214,12),(226,18),(240,8))+1.5*np.sin(f*.8),
        pitch=pit+K(f,(206,0),(212,-4),(222,-2.5),(240,-.5)), bend=bend, roll=roll+hit(f,198,-4,.16,.8)+hit(f,208,9,.13,.55), twist=tw+hit(f,208,-7,.13,.55))
    z += -K(f,(200,0),(214,.34),(226,.30),(240,.12)); P['pos'] = (P['pos'][0], P['pos'][1], z)
    lift = .42+.42*g; P['feet'] = {l: foot(CON[l], f, lift*(1 if l[0] == 'F' else .8), 24+22*g) for l in LEGS}
    # a leg only leaves the ground pushed off: stop the skeleton from over-reaching
    return P
# ---------------------------------------------------------------- the wolf
JUMP, LAND = 159., 169.
wx = lambda f: WX+K(f, (100,0),(150,-.25),(158,-.15),(169,.35),(184,.3),(200,.9),(240,1.6))
wy = lambda f: K(f, (0,.0),(120,0),(146,-.05),(157,-.42),(160,.35),(164.5,2.35),(169,4.15),(174,5.05),(181,5.55),(188,5.65),(210,5.5),(240,5.3))
wyaw = lambda f: K(f, (0,180),(140,180),(158,177),(164,190),(170,212),(182,252),(196,292),(212,318),(240,326))
def wolf_contacts():
    c = {}; first = dict(FL=(JUMP+1.0,LAND+.0), FR=(JUMP-1.5,LAND+1.5), HL=(JUMP+2.2,LAND+1.8), HR=(JUMP+.6,LAND+3.2))
    # small shifts of weight before it goes, then a skid on landing, then steps that turn the body after the rhino
    turn = dict(FR=(183,188), HL=(186,191), FL=(190,195), HR=(193,198)); turn2 = dict(FR=(202,207), HL=(205,210), FL=(209,214), HR=(212,217)); pre = dict(FR=(118,124), HL=(126,131), FL=(134,140), HR=(141,146))
    for l in LEGS:
        a = W.neutral((WX,0),180,l, 1.05); p = W.neutral((WX-.2,-.05),180,l,1.35); lo, la = first[l]
        s0 = W.neutral((wx(la+1), wy(la)+.75), 212, l, 1.45); sk = np.array([.15, wy(182)-wy(la)-.45, 0])
        s2 = W.neutral((wx(198), wy(198)), wyaw(198), l, 1.2); s3 = W.neutral((wx(222), wy(222)), wyaw(222), l, 1.1)
        c[l] = [(-50, pre[l][0], a, 0), (pre[l][1], lo, p, 0), (la, turn[l][0], s0, sk), (turn[l][1], turn2[l][0], s2, 0), (turn2[l][1], 400, s3, 0)]
    return c
WC = wolf_contacts()
def wfoot(l, f):
    ev = WC[l]
    def at_(e, q): return e[2]+(np.zeros(3) if np.isscalar(e[3]) else e[3]*(1-(1-np.clip((q-e[0])/13., 0, 1))**2.2))
    for e in ev:
        if e[0] <= f <= e[1]: return ('W', at_(e, f), 0.)
    for a, b in zip(ev, ev[1:]):
        if a[1] < f < b[0]:
            q = (f-a[1])/(b[0]-a[1]); e = q*q*(3-2*q); p = at_(a, a[1])+(b[2]-at_(a, a[1]))*e; j = a[1] > 150 and a[1] < 175; p[2] = (1.15 if j else .38)*np.sin(np.pi*q)**.85
            return ('W', p, (-38 if j else -18)*np.sin(np.pi*min(1, q*1.3))*(1-q))
WS = spring([(LAND,1.3),(LAND+1.5,1.2),(LAND+2.5,1.),(188,.3),(191,.25),(195,.3),(198,.25),(207,.25),(214,.25)], 1.05, 2.4, .42)
def wolf0(f):
    y = wyaw(f); look = np.degrees(np.arctan2(-rside(f)-wy(f), rx(f)+(2.5 if f < 172 else 0)-wx(f))); rel = (look-y+180) % 360-180
    z = K(f, (0,-.38),(100,-.42),(140,-.62),(152,-.98),(157.5,-1.12),(161,-.35),(165,.12),(169,-.38),(173,-.95),(180,-.88),(192,-.62),(215,-.55),(240,-.62))+.025*np.sin(f*.27)+max(-.4, float(np.interp(f, FF, WS)))
    P = dict(pos=(wx(f), wy(f), z), yaw=y, pitch=K(f, (100,0),(150,-4),(158,-5),(163,7),(169,3),(174,-6),(186,-2),(240,-3)), roll=K(f, (140,0),(156,5),(161,-9),(165,-17),(170,-4),(175,10),(184,4),(196,0)),
        bend=K(f, (100,-3),(152,-9),(158,-12),(163,9),(169,-4),(174,-12),(186,-5),(240,-6)), twist=K(f, (150,0),(158,-5),(164,10),(172,8),(184,6),(200,0)),
        neck=K(f, (0,6),(110,2),(140,-12),(156,-20),(163,8),(172,-20),(188,-24),(214,-10),(240,-12)), head=K(f, (0,-14),(140,0),(156,8),(166,-6),(174,4),(240,-4)), jaw=K(f, (0,3),(100,5),(120,16),(150,22),(160,34),(168,12),(178,26),(200,14),(240,20))+1.2*np.sin(f*.55),
        blades=K(f, (0,.2),(110,.25),(140,.8),(156,1.),(166,.6),(176,1.),(220,.6)), tail=K(f, (0,-18),(140,-8),(157,12),(164,-24),(173,18),(190,-6),(240,-10)), tcurl=6, twag=6*np.sin(f*.21)*(f < 156)+K(f, (156,0),(162,13),(169,-6),(176,-15),(186,7),(200,-3),(214,0)))
    P['nyaw'] = np.clip(rel*.55, -38, 38); P['hyaw'] = np.clip(rel*.35, -24, 24); P['feet'] = {l: wfoot(l, f) for l in LEGS}; return P
SW = dict(FL='FR', FR='FL', HL='HR', HR='HL'); MY = np.array([1,-1,1.])
def wolf(f):
    """the wolf goes to the camera's side: the movement above, mirrored"""
    P = wolf0(f); Q = dict(P); Q['pos'] = tuple(np.array(P['pos'])*MY)
    for k in ('yaw','roll','twist','nyaw','hyaw','twag'): Q[k] = -P[k]
    Q['feet'] = {SW[l]: (a, p*MY, t) for l, (a, p, t) in P['feet'].items()}; return Q
# ---------------------------------------------------------------- cameras: cuts show the same scene from another side
CUTS = [('puddle',0,50),('breach',50,94),('standoff',94,113),('chase',113,154),('dodge',154,190),('crash',190,240)]
def smooth(fn, f, w): return np.mean([fn(f+i) for i in np.linspace(-w, w, 7)], 0)
def shake(f):
    s = 0.; X = np.array(camraw(f)[1][:3])
    for t, l, p, v in STEPS:
        if 0 < f-t < 14: s += (.25+.055*v)*np.exp(-.36*(f-t))*min(1., (7/max(3, np.linalg.norm(p-X)))**1.2)
    for t, a, x in ((44,1.4,WALL1),(198,2.2,WALL2),(208,1.8,COLX),(235,1.7,COLX)):
        if 0 < f-t < 30: s += a*np.exp(-.16*(f-t))*min(1., (16/max(8, abs(x-X[0]))))
    return s
def camraw(f):
    q_ = min(N-1, max(0, int(np.floor(f+.5)))); n = [c[0] for c in CUTS if c[1] <= q_ < c[2]][0]  # half frames for motion blur stay in their own shot
    if n == 'puddle': p = (-9.3+.006*f, -.75, .20+.0008*f); t = (-30, .3, K(f,(0,.9),(38,1.2),(50,2.2))); L = 32; r = -1.5
    if n == 'breach': k = f-50; p = (-17.0+.03*k, 6.3-.02*k, .8+.004*k); x = smooth(rx, f, 6); t = (x*.62-10.4, .7, K(f,(50,2.6),(95,2.35))); L = 24; r = 2
    if n == 'standoff': k = f-95; p = (WX+4.4-.02*k, -6.2+.014*k, 1.5); t = (WX-7.5, -1.0, 2.35); L = 30; r = 1.5
    if n == 'chase': x = smooth(rx, f, 5); p = (x+K(f,(113,9.2),(155,6.4)), K(f,(113,-6.4),(155,-3.7)), K(f,(120,1.25),(155,.8))); t = (x+K(f,(120,.8),(155,1.6)), -.2, 2.15); L = 24; r = K(f,(120,-3),(155,2.5))
    if n == 'dodge': p = (WX-1.5+K(f,(155,0),(188,2.2)), K(f,(155,-13.4),(188,-14.2)), 1.0); a = np.array((WX-4.4, -.6, 2.4)); b = np.array((rx(min(f+1, 187))-2.2, -1.0, 2.3)); t = tuple(a+(b-a)*ss((f-166)/18)); L = 26; r = K(f,(155,1.5),(170,-2.5),(188,1))
    if n == 'crash': k = f-188; p = (COLX+K(f,(188,12.6),(215,12.4),(240,11.2)), -4.4-.005*k, K(f,(188,.8),(208,.9),(240,2.1))); t = (COLX+K(f,(188,-7),(206,-3),(222,.5),(240,3.)), K(f,(188,.3),(225,-.3),(240,-.7)), K(f,(188,2.8),(212,2.6),(240,2.3))); L = K(f,(188,24),(205,24),(240,28)); r = K(f,(188,-2),(240,1.5))
    return n, p, t, L, r
def cam(f):
    n, p, t, L, r = camraw(f); s = shake(f); q = lambda a, b: np.sin(f*a+b)
    p = np.array(p)+np.array([.010*q(.31,1)+.045*s*q(2.3,.4), .010*q(.23,2)+.045*s*q(2.7,1.9), .008*q(.27,.3)+.06*s*q(2.1,.9)])
    t = np.array(t)+np.array([0, .05*q(.19,.7)+.16*s*q(2.5,2.2), .04*q(.25,1.1)+.20*s*q(2.9,.1)]); return dict(name=n, pos=p, tgt=t, lens=L, roll=r+.9*s*q(2.2,1.2))
if __name__ == '__main__':
    print('wall2 %.1f col %.1f wolf %.1f'%(WALL2, COLX, WX), 'x:', [(f, round(rx(f),1), round(rv(f),1)) for f in range(0,241,20)]); print('steps', len(STEPS))
    # checks on the skeleton
    for nm, rob, fn in (('rhino',R,rhino),('wolf',W,wolf)):
        prev = None; short = {}; jump = 0; big = 0
        for f in range(0, N):
            P = fn(f); o = rob.solve(P); cur = {l: o[l+'4'][:3,3].copy() for l in LEGS}
            for l in LEGS:
                e = np.linalg.norm(P['feet'][l][1]-cur[l]); air = P['feet'][l][1][2] > .02
                if e > .05 and not air: short.setdefault(l, []).append((f, round(float(e),2)))
                if prev is not None: jump = max(jump, np.linalg.norm(cur[l]-prev[l]))
            prev = cur
        print(nm, 'planted feet out of reach', {l: (len(a), max(q[1] for q in a), [q[0] for q in a][:12]) for l, a in short.items()}, 'fastest foot m/frame %.2f'%jump)
