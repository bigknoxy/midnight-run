from PIL import Image
import sys
f=sys.argv[1]
im=Image.open(f).convert('RGB')
W,H=im.size
cols,rows=int(sys.argv[2]) if len(sys.argv)>2 else 100, int(sys.argv[3]) if len(sys.argv)>3 else 40
im=im.resize((cols,rows),Image.BOX)
px=im.load()
ramp=" .:-=+*#%@"
for y in range(rows):
    line=""
    for x in range(cols):
        r,g,b=px[x,y]
        mx=max(r,g,b); mn=min(r,g,b)
        lum=(0.3*r+0.6*g+0.1*b)/255
        ch=ramp[min(9,int(lum*9*1.6))]
        if mx>60 and mx-mn>40:
            if r>g and r>b: ch='R' if g<120 else 'O'
            elif b>=r and g>r: ch='C'
            elif g>r*1.2 and g>b*1.1: ch='G'
            else: ch='Y'
        elif mx>170: ch='#'
        line+=ch
    print(line)
