# board.html extras: contrast table, before/after crop, icon.
import io, base64
from PIL import Image
NAMES={'ink':'דיו / גיר','ink-2':'ברזל שחוק','accent-ink':'ברזל לוהט (טקסט)','on-accent':'על כתום','board-ink':'טוש','board-ink-2':'טוש משני','line':'קו','accent':'ברזל לוהט','plate':'לוחית','plate-edge':'שפת לוחית','steel':'פלדה','on-photo':'על צילום'}
def extra(rows,T,stats,b64,B):
    im=Image.open('/home/claude/rebrand/f/log.webp').convert('RGB').crop((0,180,1200,800)).resize((520,268),Image.LANCZOS)
    buf=io.BytesIO(); im.save(buf,'WEBP',quality=70); before='data:image/webp;base64,'+base64.b64encode(buf.getvalue()).decode()
    def img(n): return 'data:image/webp;base64,'+b64(B+n+'.webp')
    tr=[]
    for t,f,b,kind,need,r,cf,cb in rows:
        ok='עובר' if r>=need else 'נכשל'
        bg=f'background:{cb}' if cb else f"background-image:var(--ph-{b.split(':')[1].split()[0]});background-size:cover"
        sw=f'<span class="pair" data-theme="{t}" style="{bg};color:{cf}">א1</span>'
        bn=b if b.startswith('photo') else b
        tr.append(f'<tr><td>{sw}</td><td>{t}</td><td><b>{NAMES.get(f,f)}</b><br><code>{f}</code> על <code>{bn}</code></td><td class="tnum r">{r:.2f}:1</td><td class="tnum">{need}:1 {"טקסט" if kind=="text" else "UI"}</td><td class="{ok=="עובר" and "ok" or "bad"}">{ok}</td></tr>')
    sw=[]
    for t in ('dark','light'):
        cells=''.join(f'<div class="sw" style="background:{v}"><span style="color:{"#F1EDE6" if __import__("build").L(v)<.18 else "#14110D"}">{k}<br><code>{v}</code></span></div>' for k,v in T[t].items() if k in ('bg','surface','surface-2','ink','ink-2','line','accent','accent-ink','plate','plate-edge','steel','board'))
        sw.append(f'<h4>{"כהה · גיבור" if t=="dark" else "בהיר · בטון וגיר"}</h4><div class="sws">{cells}</div>')
    st=stats
    ph=f'''<tr><td>כהה</td><td class="tnum">{st["floor-dark"]["maxY"]:.3f}</td><td>גיר על הפיקסל הבהיר ביותר</td></tr><tr><td>בהיר</td><td class="tnum">{st["floor-light"]["minY"]:.3f}</td><td>דיו על הפיקסל הכהה ביותר</td></tr>'''
    return {'<!--CONTRAST-->':'\n'.join(tr),'<!--SWATCHES-->':'\n'.join(sw),'{{BEFORE}}':before,'{{AFTER_D}}':img('floor-dark'),'{{AFTER_L}}':img('floor-light'),'<!--PHSTATS-->':ph,'{{ICON}}':'data:image/svg+xml;base64,'+base64.b64encode(open('/home/claude/rebrand/f/icon-1024.svg','rb').read()).decode()}
