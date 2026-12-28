import numpy as np,cv2,sys
from tone import tone
for f in sys.argv[1:]:
    c=np.load(f'/root/fn/tex/{int(f):04d}.npz')['c']; cv2.imwrite(f'/root/fn/t{int(f):04d}.png',(tone(c,1.6)*255).astype(np.uint8)[...,::-1])
