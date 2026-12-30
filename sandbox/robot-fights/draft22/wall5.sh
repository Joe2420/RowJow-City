cd ~/f2/t4; export WTH=.30 DEC=1.62 BACK=1.0 GLOW=1.1 KTOL=1.4 KSOFT=3 KFAC=.04,.15 Q0=.34,.31,.25 KEYS=B:110:/root/hd/k/q110d.png:/root/hd/B6/0110.npz:600:190:768,C:208:/root/hd/k/q208c.png:/root/hd/V3/0208.npz:560:40:1100
~/f2/bv/bin/python shot5.py $1 $2 $3 ${@:4} 2>&1 | grep --line-buffered -E "^F|^key|rror|line "
