# Relaunches the app on the phone and joins quick screenshots of it opening into art/p.png
A="adb ${PHONE:+-s} ${PHONE:--d}"; N=${1:-9}
$A shell "am force-stop app.memotack; sleep 1; am start -n app.memotack/.MainActivity >/dev/null & sleep 1; for i in \$(seq 1 $N); do screencap /data/local/tmp/m\$i.raw; done"
for i in $(seq 1 $N); do $A pull /data/local/tmp/m$i.raw . >/dev/null; done; $A shell "rm /data/local/tmp/m*.raw"
py -c "
from PIL import Image
import struct,os
n=$N;c=Image.new('RGB',(n*200,430),'#888')
for i in range(n):
    b=open(f'm{i+1}.raw','rb').read(); w,h=struct.unpack('<II',b[:8]); im=Image.frombytes('RGBA',(w,h),b[len(b)-w*h*4:]).convert('RGB'); im.thumbnail((195,425)); c.paste(im,(i*200+2,2)); os.remove(f'm{i+1}.raw')
c.save('p.png')"
