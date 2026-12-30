cd ~/f2/t4; export GAIN=1.05 DUST=.12 GLOW=1.1 KTOL=.9 KSOFT=4 KFAC=.06,.25 KEYS=208:/root/hd/k/q208c.png:/root/hd/V3/0208.npz:560:40:1100
export LOW=${LOW:-1.0,-3.6,.62,195,5.5,50}
~/f2/bv/bin/python shotC.py $1 ${WD:-1280} ${SPP:-24} "${@:2}" 2>&1 | grep --line-buffered -E "^F|^key|rror|line "
