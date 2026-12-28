cd ~/f2/t1b; P=/root/f2/bv/bin/python
for t in "- 124 152"; do set -- $t
 a=131; b=145; [ $2 = 131 ] && a=138 && b=138
 $P mk.py in $a $2 & $P mk.py in $b $3; wait
 python3 /root/fin/keyj.py /root/fin/c$2.json $2 $3; ~/tv/bin/python /mnt/project-files/robot-fights/scripts/fx.py /root/fin/c$2.json; $P mk.py out $a $2; $P mk.py out $b $3
done; echo KEYSDONE
