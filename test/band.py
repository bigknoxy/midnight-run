from PIL import Image
import sys
im=Image.open(sys.argv[1]).convert('RGB'); px=im.load(); w,h=im.size
y0,y1=int(h*0.58),int(h*0.95)
rows=[sum(sum(px[x,y]) for x in range(int(w*0.15),int(w*0.85)))/int(w*0.7) for y in range(y0,y1)]
# high-pass: remove a 15-row moving average, keep the residual = banding amplitude
res=[]
for i in range(7,len(rows)-7):
    win=rows[i-7:i+8]
    res.append(rows[i]-sum(win)/len(win))
rms=(sum(r*r for r in res)/len(res))**0.5
print(sys.argv[1].split('/')[-1], 'banding RMS =', round(rms,3), ' peak =', round(max(abs(r) for r in res),2))
