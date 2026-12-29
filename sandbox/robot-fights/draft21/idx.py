import re
s=open('/root/f2/t3/render3.py').read(); s=s[:s.index("CUTS=(")]+"import json; json.dump([(o.name,[m.name for m in o.data.materials if m] if o.type=='MESH' else []) for o in MO],open('/root/env/mo.json','w'))\n"
import sys; sys.argv=['render3.py','/tmp/x_none','320','1','44']
exec(compile(s,'r','exec'))
