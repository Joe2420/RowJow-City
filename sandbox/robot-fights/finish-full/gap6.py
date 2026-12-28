import numpy as np
from chore import *
from bake import Body,Body6
from scipy.spatial import cKDTree
r,w=Body('rhino'),Body6(); print([(f,round(float(cKDTree(r.at(f)[::4]).query(w.at(f)[::12])[0].min()),2)) for f in range(160,184,2)])
