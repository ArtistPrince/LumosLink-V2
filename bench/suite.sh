export OMP_NUM_THREADS=1; cd "$(dirname "$0")"; rm -f results.txt
K4="W=3840,H=2160,os=1,blur=1.0,cblur=2.0,ewhite=600"
{ cat <<X
new|1080p camera 30 fps, sender 20 fps|dict(fill=.94,txfps=20,capfps=30,ncap=30)
new|1080p camera 30 fps, sender 30 fps|dict(fill=.94,txfps=30,capfps=30,ncap=30)
new|1080p camera 60 fps, sender 30 fps|dict(fill=.94,txfps=30,capfps=60,ncap=30)
new|1080p camera 60 fps, sender 60 fps|dict(fill=.94,txfps=60,capfps=60,ncap=30)
new|Default setting (density Standard, 20 fps), 1080p 30|dict(tx=12,ty=6,s=3,fill=.9,txfps=20,capfps=30,ncap=30)
new|Density Fast, 1080p 30, sender 20 fps|dict(tx=16,ty=9,s=2,fill=.92,txfps=20,capfps=30,ncap=24)
new|Heavily smoothed colour, Fast|dict(tx=16,ty=9,s=2,fill=.92,txfps=20,capfps=30,ncap=24,cblur=4.)
new|Heavily smoothed colour, Standard|dict(tx=12,ty=6,s=3,fill=.92,txfps=20,capfps=30,ncap=24,cblur=4.)
new|30% blurrier lens, Fast|dict(tx=16,ty=9,s=2,fill=.92,txfps=20,capfps=30,ncap=24,blur=1.2)
new|Long exposure 16 ms, Fast|dict(tx=16,ty=9,s=2,fill=.92,txfps=20,capfps=30,ncap=24,expo=.016)
new|Dim picture, four times less light, Fast|dict(tx=16,ty=9,s=2,fill=.92,txfps=20,capfps=30,ncap=24,ewhite=300)
new|Phone filmed upside down, Maximum, sender 30|dict(fill=.94,txfps=30,capfps=30,ncap=24,rot=180.5,vary=False)
new|Code fills 60% of the picture, Standard|dict(tx=12,ty=6,s=3,fill=.6,txfps=20,capfps=30,ncap=24)
new|Tilted view, Standard|dict(tx=12,ty=6,s=3,fill=.8,txfps=20,capfps=30,ncap=24,tilt=(.15,.12))
base|Original app, camera 30 fps, sender 30 fps|dict(txfps=30,capfps=30,secs=1.0)
base|Original app, camera 60 fps, sender 60 fps|dict(txfps=60,capfps=60,secs=.6)
base|Original app, camera 60 fps, sender 30 fps|dict(txfps=30,capfps=60,secs=.6)
new|4K camera 30 fps, sender 20 fps|dict(tx=25,ty=14,s=2,fill=.94,txfps=20,capfps=30,ncap=14,$K4)
new|4K camera 30 fps, sender 30 fps|dict(tx=25,ty=14,s=2,fill=.94,txfps=30,capfps=30,ncap=14,$K4)
new|4K camera 60 fps, sender 60 fps|dict(tx=25,ty=14,s=2,fill=.94,txfps=60,capfps=60,ncap=14,$K4)
X
} | xargs -P4 -d'\n' -I{} bash -c 'IFS="|" read k n a <<< "{}"; if [ $k = new ]; then r=$(python3 run.py "$a"); else r=$(python3 base.py "$a"); fi; echo "$k|$n|$r" >> results.txt'
echo finished >> results.txt
