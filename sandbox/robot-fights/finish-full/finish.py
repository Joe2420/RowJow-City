"""Frames + sound -> clip. A short blur along the measured movement joins the two half-exposures of fast parts."""
import cv2, numpy as np, subprocess, sys
from chore import CUTS, N
D, W, H = '/tmp/fd', 1280, 720; im = [cv2.imread(f'{D}/{f:04d}.jpg') for f in range(N)]; dis = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM); g = [cv2.cvtColor(i, cv2.COLOR_BGR2GRAY) for i in im]
h, w = g[0].shape; yy, xx = np.mgrid[0:h,0:w].astype(np.float32); starts = {a for _, a, _ in CUTS}; fade = 5
p = subprocess.Popen(['ffmpeg','-v','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s',f'{W}x{H}','-r','24','-i','-','-i',sys.argv[1],'-af','afade=t=out:st=9.75:d=0.25,apad','-t','10','-c:v','libx264','-crf','17','-preset','medium','-pix_fmt','yuv420p','-c:a','aac','-b:a','192k','-movflags','+faststart',sys.argv[2]], stdin=subprocess.PIPE)
for f in range(N):
    o = f-1 if (f+1 in starts or f+1 == N) else f+1; fl = dis.calc(g[f], g[o], None)*(1 if o > f else -1); fl = cv2.GaussianBlur(np.clip(fl, -60, 60), (0,0), 3).astype(np.float32); a = 0
    for t in map(np.float32, np.linspace(-.13, .13, 5)): a = a+cv2.remap(im[f], xx+fl[...,0]*t, yy+fl[...,1]*t, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE).astype(np.float32)
    a = cv2.resize(a/5, (W,H), interpolation=cv2.INTER_LANCZOS4).clip(0,255).astype(np.uint8); cv2.imwrite(f'/tmp/fin_{f:04d}.jpg', a) if f in (56,92,150,167,216,239) else 0; p.stdin.write(a[...,::-1].tobytes())
p.stdin.close(); p.wait()
