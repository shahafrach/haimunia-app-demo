# Art-directs the licensed photos: tight crop, contrast curve, tritone in brand
# colors, baked grain, then a luminance clamp so text contrast holds at the
# worst pixel. Writes treated JPEGs + stats.json.
import json, numpy as np
from PIL import Image, ImageFilter
SRC='/home/claude/rebrand/f/'; OUT='/home/claude/rebrand/f/build/'
def hx(h): h=h.lstrip('#'); return np.array([int(h[i:i+2],16) for i in (0,2,4)],float)/255
def lin(c): return np.where(c<=0.04045,c/12.92,((c+0.055)/1.055)**2.4)
def lum(rgb): l=lin(rgb); return 0.2126*l[...,0]+0.7152*l[...,1]+0.0722*l[...,2]
STOPS={
 'dark':[(0,'#040404'),(0.5,'#24201D'),(0.86,'#5A4A40'),(1,'#A8461E')],
 'light':[(0,'#8A857E'),(0.55,'#C4BFB6'),(1,'#F3F0EA')],
}
# clamp targets: dark photos must keep chalk text >= 4.5:1; light photos must keep ink >= 4.5:1
CHALK='#F1EDE6'; INK='#14110D'
def ramp(L,stops):
    out=np.zeros(L.shape+(3,))
    for (a,ca),(b,cb) in zip(stops,stops[1:]):
        m=(L>=a)&(L<=b); t=((L-a)/(b-a))[m][:,None]
        out[m]=hx(ca)*(1-t)+hx(cb)*t
    return out
CROPS={
 'floor':('log.webp',(0,180,1200,800),(520,268)),
 'grip':('circle.webp',(250,150,770,800),(520,650)),
 'plate':('log.webp',(560,420,1200,800),(520,309)),
 'pair':('calendar.webp',(120,40,880,560),(520,356)),

 'before':('log.webp',(0,0,1200,800),(600,400)),
}
rng=np.random.default_rng(7); stats={}
for name,(f,box,size) in CROPS.items():
    im=Image.open(SRC+f).convert('RGB').crop(box).resize(size,Image.LANCZOS)
    if name=='before': im.save(OUT+'before.jpg',quality=72); continue
    a=np.asarray(im,float)/255
    L=lum(a)**(1/2.2)
    # contrast curve: crush blacks, punch mids
    lo,hi=np.percentile(L,3),np.percentile(L,99)
    L=np.clip((L-lo)/(hi-lo),0,1); L=L*L*(3-2*L)
    g=rng.normal(0,1,L.shape)
    g=np.asarray(Image.fromarray(((g*40)+128).clip(0,255).astype('uint8')).filter(ImageFilter.GaussianBlur(0.45)),float)/255-0.5
    for th in ('dark','light'):
        Lt=np.clip(L+g*0.34,0,1)
        rgb=ramp(Lt,STOPS[th])
        Y=lum(rgb)
        if th=='dark':
            cap=(lum(hx(CHALK))+0.05)/4.6-0.05   # keep >=4.6:1 for chalk text
            s=np.minimum(1,cap/np.maximum(Y,1e-6)); rgb=rgb*np.where(s<1,s**(1/2.4),1)[...,None]
        else:
            floor=(lum(hx(INK))+0.05)*4.6-0.05
            short=Y<floor
            # lift too-dark pixels toward the floor color
            k=np.where(short,1,0)[...,None]; rgb=np.where(k>0,np.maximum(rgb,hx('#8F877B')),rgb)
        out=(rgb*255).round().clip(0,255).astype('uint8')
        q=Image.fromarray(out).quantize(28,method=Image.Quantize.MEDIANCUT,dither=Image.Dither.FLOYDSTEINBERG).convert('RGB')
        q.save(OUT+f'{name}-{th}.webp','WEBP',lossless=True,method=6)
        # re-measure from the encoded file: the worst pixel is what counts
        Y=lum(np.asarray(Image.open(OUT+f'{name}-{th}.webp').convert('RGB'),float)/255)
        stats[f'{name}-{th}']={'maxY':float(Y.max()),'minY':float(Y.min()),'p999':float(np.percentile(Y,99.9)),'p001':float(np.percentile(Y,0.1))}
json.dump(stats,open(OUT+'stats.json','w'),indent=1); print(json.dumps(stats,indent=0))
