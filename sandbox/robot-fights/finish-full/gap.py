from bake import *
from scipy.spatial import cKDTree
r, w = Body('rhino'), Body('wolf')
for f in range(160, 190, 3): d, _ = cKDTree(r.at(f)[::5]).query(w.at(f)[::5]); print(f, round(float(d.min()),2), end=' | ')
