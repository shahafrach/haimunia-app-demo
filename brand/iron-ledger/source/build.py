# Builds proto.html and board.html: embeds fonts, treated photos, art, computes contrast.
import base64, json, re, sys
sys.path.insert(0,'/home/claude/rebrand/f/build/')
B='/home/claude/rebrand/f/build/'; OUT='/home/claude/rebrand/f/'
b64=lambda p: base64.b64encode(open(p,'rb').read()).decode()
HEB='U+0307-0308,U+0590-05FF,U+200C-2010,U+20AA,U+25CC,U+FB1D-FB4F'
LAT='U+0000-00FF,U+2000-206F,U+2212,U+00D7'
def face(fam,path,w):
    return f"@font-face{{font-family:'{fam}';font-weight:{w};font-style:normal;font-display:block;src:url(data:font/woff2;base64,{b64(path)}) format('woff2');unicode-range:{{R}}}}"
FF='/tmp/fonts/'; PX='/tmp/ffonts/fontsource-ibm-plex-sans-hebrew-5.3.1/package/files/'
fonts=[]
for s,r in (('hebrew',HEB),('latin',LAT)):
    fonts.append(face('Karantina',f'{FF}fontsource-karantina-5.3.1/package/files/karantina-{s}-700-normal.woff2',700).replace('{R}',r))
    for w in (400,500,600,700):
        fonts.append(face('Plex',f'{PX}ibm-plex-sans-hebrew-{s}-{w}-normal.woff2',w).replace('{R}',r))
    fonts.append(face('Marker',f'{FF}fontsource-gveret-levin-5.3.1/package/files/gveret-levin-{s}-400-normal.woff2',400).replace('{R}',r))
FONTS='\n'.join(fonts)
TOKENS=open(B+'tokens.css').read()
img=lambda n: f"url(data:image/webp;base64,{b64(B+n+'.webp')})"
names=['floor','grip','plate','pair']
PH='[data-theme=dark]{'+''.join(f'--ph-{n}:{img(n+"-dark")};' for n in names)+'}\n'
PH+='[data-theme=light]{'+''.join(f'--ph-{n}:{img(n+"-light")};' for n in names)+'}\n'
PH+=':root{--ph-plate-dark:'+img('plate-dark')+';}\n'
ART=open(B+'art.js').read()

# ---- contrast ----
def hx(h): h=h.lstrip('#'); return [int(h[i:i+2],16)/255 for i in (0,2,4)]
def L(h):
    c=[x/12.92 if x<=0.04045 else ((x+0.055)/1.055)**2.4 for x in hx(h)]
    return 0.2126*c[0]+0.7152*c[1]+0.0722*c[2]
def cr(a,b):
    la,lb=(L(a) if isinstance(a,str) else a),(L(b) if isinstance(b,str) else b)
    hi,lo=max(la,lb),min(la,lb); return (hi+0.05)/(lo+0.05)
prim=dict(re.findall(r'--(p-[\w-]+):(#[0-9A-Fa-f]{6})',TOKENS))
def theme(name):
    blk=re.search(r'\[data-theme=%s\]\{(.*?)\}'%name,TOKENS,re.S).group(1)
    d={}
    for k,v in re.findall(r'--color-([\w-]+):([^;]+);',blk):
        v=v.strip(); m=re.match(r'var\(--(p-[\w-]+)\)',v)
        if m: v=prim[m.group(1)]
        if re.match(r'#[0-9A-Fa-f]{6}$',v): d[k]=v
    return d
T={t:theme(t) for t in ('dark','light')}
stats=json.load(open(B+'stats.json'))
PAIRS=[('ink','bg','text',4.5),('ink','surface','text',4.5),('ink','surface-2','text',4.5),('ink-2','bg','text',4.5),('ink-2','surface','text',4.5),('ink-2','surface-2','text',4.5),
 ('accent-ink','bg','text',4.5),('accent-ink','surface','text',4.5),('on-accent','accent','text',4.5),('board-ink','board','text',4.5),('board-ink-2','board','text',4.5),
 ('line','bg','ui',3),('line','surface','ui',3),('accent','bg','ui',3),('plate','bg','ui',3),('plate-edge','plate','ui',3),('steel','bg','ui',3),('ink','bg','ui',3)]
rows=[]; fails=[]
for t in ('dark','light'):
    for f,b,kind,need in PAIRS:
        r=cr(T[t][f],T[t][b]); rows.append((t,f,b,kind,need,r,T[t][f],T[t][b]))
        if r<need: fails.append((t,f,b,round(r,2)))
    # text on treated photos at the worst pixel
    for n in names:
        s=stats[f'{n}-{t}']; Y=s['maxY'] if t=='dark' else s['minY']
        r=cr(T[t]['on-photo'],Y); rows.append((t,'on-photo',f'photo:{n} worst px','text',4.5,r,T[t]['on-photo'],None))
        if r<4.5: fails.append((t,'on-photo',n,round(r,2)))
print('FAILS',fails)
json.dump([list(r) for r in rows],open(B+'contrast.json','w'))
def page(src,out,extra={}):
    h=open(B+src).read().replace('/*FONTS*/',FONTS).replace('/*TOKENS*/',TOKENS).replace('/*PHOTOS*/',PH).replace('/*ART*/',ART)
    for k,v in extra.items(): h=h.replace(k,v)
    open(OUT+out,'w').write(h); print(out,len(h)//1024,'KB')
if __name__=='__main__':
    page('proto.src.html','proto.html')
    if len(sys.argv)>1:
        import board; page('board.src.html','board.html',board.extra(rows,T,stats,b64,B))
