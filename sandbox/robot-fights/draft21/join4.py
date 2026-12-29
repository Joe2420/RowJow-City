"""join4.py OUT : locked opening (0-43) + new frames 44-239 + the approved sound"""
import cv2,subprocess,sys
P=lambda f:cv2.resize(cv2.imread(f'/root/pud/o/{f:04d}.png'),(1280,720),interpolation=cv2.INTER_LANCZOS4) if f<44 else cv2.imread(f'/root/fn/f3/{f:04d}.png')
c=['ffmpeg','-v','error','-y','-f','rawvideo','-pix_fmt','bgr24','-s','1280x720','-r','24','-i','-','-i','/mnt/project-files/robot-fights/film2/take1/sound.wav','-c:a','aac','-b:a','192k','-c:v','libx264','-preset','slow','-crf','15','-pix_fmt','yuv420p','-t','10','-movflags','+faststart',sys.argv[1]]
q=subprocess.Popen(c,stdin=subprocess.PIPE); [q.stdin.write(P(f).tobytes()) for f in range(240)]; q.stdin.close(); print(q.wait())
