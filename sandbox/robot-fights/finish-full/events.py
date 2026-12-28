"""Contacts of take 1 in the same format as guide/events.json, read from the movement and the physics."""
import json, numpy as np, sys
from chore import *
Z = np.load('phys.npz', allow_pickle=True); P = Z['pose']; tag = Z['tag']; ev = []
def add(f, robot, kind, strength, note): 
    if 0 <= f < N: ev.append(dict(frame=int(round(f)), robot=robot, kind=kind, strength=round(float(strength),2), note=note))
for t, l, p, v in STEPS: add(t, 'rhino', 'footfall' if v < 9 else 'gallop', min(1, .35+.045*v), f'{l} foot, {v:.1f} m/s')
for l in LEGS:
    for e in WC[l]:
        if e[0] > 0: add(e[0], 'wolf', 'land' if LAND <= e[0] < LAND+5 else 'footfall', .8 if LAND <= e[0] < LAND+5 else .3, f'{SW[l]} foot')
add(43.5,'rhino','wall_break',1,'end wall bursts'); add(94,'wolf','growl',.5,'wolf waits in the foreground'); add(104,'rhino','roar',.7,'charge begins'); add(159,'wolf','leap',.6,'side leap'); add(165,'rhino','whoosh',.9,'horn misses by about half a metre to a metre'); add(LAND+1,'wolf','skid',.9,'claws scrape and spark for 13 frames')
add(197,'rhino','wall_break',1,'concrete wall'); add(208,'rhino','clang',1,'first steel column'); add(209,'rhino','clang',.9,'second steel column')
v = np.linalg.norm(np.diff(P[...,:3], axis=0), axis=2)*24; z = P[...,2]
for i in range(len(tag)): # heavy pieces reaching the floor
    if tag[i][-1] == 's': continue
    for f in range(2, len(v)-1):
        if v[f-1,i] > 4 and v[f,i] < v[f-1,i]*.55 and z[f,i] < 1.6 and (tag[i] in 'CDE' or f % 3 == 0): add(f, 'none', 'steel_fall' if tag[i] in 'CDE' else 'stone_fall', .8 if tag[i] in 'CDE' else .35, 'x %.0f'%P[f,i,0]); break
add(235,'none','steel_fall',1,'roof beam lands on the rhino'); ev.sort(key=lambda e: e['frame']); sh = []
for n, a, b in CUTS: sh.append(dict(id=n, title=n, start_s=a/24, end_s=b/24, frames=b-a, events=[dict(e, film_frame=e['frame'], time_s=round(e['frame']/24,3), frame=e['frame']-a) for e in ev if a <= e['frame'] < b]))
json.dump(dict(fps=24, total_frames=N, shots=sh), open(sys.argv[1],'w'), indent=1); print(len(ev), [(s['id'], len(s['events'])) for s in sh])
