# v168: Knopf „Üben“ zeigt laufende Sekunden (m:ss, ab 1 h h:mm:ss; „Minimal“ bleibt h:mm) und meldet Start/Stopp direkt am Knopf
# („Üben läuft …“, „Gespeichert: …“, „Unter 1 Minute – nicht gespeichert.“). Zählung unverändert. Erfundene Daten.
import asyncio, os, re
from playwright.async_api import async_playwright
U = os.environ.get('U', 'http://localhost:8765/')
ok = 0; tot = 0
def check(n, c, info=''):
    global ok, tot; tot += 1; ok += bool(c); print(('OK    ' if c else 'FEHLER') + '  ' + n + ('  · ' + str(info) if info else ''))
L = "JSON.parse(localStorage.getItem('3nps-uebezeit')||'null')"
async def page(b, dev, errs, w=1366, h=1024):
    ctx = await b.new_context(viewport={'width': w, 'height': h}); pg = await ctx.new_page()
    pg.on('pageerror', lambda e: errs.append(str(e)))
    await pg.add_init_script(f"if(!sessionStorage.getItem('i')){{sessionStorage.setItem('i',1);localStorage.setItem('3nps-device','{dev}');localStorage.removeItem('3nps-uebezeit')}}")
    await pg.goto(U + 'index.html'); await pg.wait_for_timeout(900); return ctx, pg
async def toast(pg):
    return await pg.evaluate("(()=>{const t=document.getElementById('uzToast');if(!t)return null;const s=getComputedStyle(t),r=t.getBoundingClientRect(),b=document.getElementById('uebenBtn').getBoundingClientRect();return {txt:t.textContent,op:+s.opacity,pos:s.position,top:r.top,bb:b.bottom,cx:Math.abs((r.left+r.width/2)-(b.left+b.width/2))}})()")
async def main():
    errs = []
    async with async_playwright() as p:
        b = await p.chromium.launch()
        ctx, pg = await page(b, 'new', errs)
        check('Version ab v168', int((await pg.inner_text('.brand')).split('· v')[1].split()[0]) >= 168)
        h0 = await pg.evaluate("document.querySelector('.looper-card').getBoundingClientRect().height")
        await pg.click('#uebenBtn'); await pg.wait_for_timeout(300)
        t = await toast(pg)
        check('Start: Meldung am Knopf sichtbar', t and t['op'] > 0.9 and 'Üben läuft' in t['txt'], t)
        check('Meldung fest positioniert unter dem Knopf', t and t['pos'] == 'fixed' and t['top'] >= t['bb'] and t['cx'] < 3, t)
        h1 = await pg.evaluate("document.querySelector('.looper-card').getBoundingClientRect().height")
        check('Karte springt nicht (Höhe gleich)', abs(h1 - h0) < 0.5, (h0, h1))
        a = await pg.inner_text('#uebenBtn'); await pg.wait_for_timeout(2300); c = await pg.inner_text('#uebenBtn')
        check('Sekunden laufen sichtbar (m:ss)', re.fullmatch(r'● 0:0[0-9]', a.strip()) and re.fullmatch(r'● 0:0[2-9]', c.strip()), (a, c))
        await pg.wait_for_timeout(4600); t = await toast(pg)
        check('Meldung verschwindet nach ein paar Sekunden', t and t['op'] < 0.1, t)
        await pg.click('#uebenBtn'); await pg.wait_for_timeout(300); t = await toast(pg)
        check('Stopp unter 1 min: Hinweis „nicht gespeichert“', t and t['op'] > 0.9 and 'Unter 1 Minute' in t['txt'], t)
        d = await pg.evaluate(L); check('unter 1 min nichts gespeichert, Lauf beendet', d and not d.get('run') and len(d.get('u', [])) == 0, d)
        check('Knopf wieder „Üben“', (await pg.inner_text('#uebenBtn')).strip() == 'Üben')
        # 25 min laufend → Stopp → „Gespeichert: 25 min“
        await pg.evaluate("localStorage.setItem('3nps-uebezeit',JSON.stringify({v:1,run:{s:Date.now()-25*60000-7000},th:'',nt:'',u:[]}))"); await pg.reload(); await pg.wait_for_timeout(900)
        a = (await pg.inner_text('#uebenBtn')).strip()
        check('nach Neuladen läuft Anzeige weiter (25:0x)', re.fullmatch(r'● 25:0[0-9]', a), a)
        await pg.click('#uebenBtn'); await pg.wait_for_timeout(300); t = await toast(pg)
        check('Stopp: „Gespeichert: 25 min“ am Knopf', t and 'Gespeichert: 25 min' in t['txt'], t)
        d = await pg.evaluate(L); check('Einheit 25 min gespeichert', d and len(d['u']) == 1 and abs(d['u'][0][1] - 1500) <= 60, d and d.get('u'))
        # über 1 h → h:mm:ss
        await pg.evaluate("localStorage.setItem('3nps-uebezeit',JSON.stringify({v:1,run:{s:Date.now()-(75*60+3)*1000},th:'',nt:'',u:[]}))"); await pg.reload(); await pg.wait_for_timeout(900)
        a = (await pg.inner_text('#uebenBtn')).strip(); check('ab 1 h: h:mm:ss', re.fullmatch(r'● 1:15:0[0-9]', a), a)
        w = await pg.evaluate("(()=>{const b=document.getElementById('uebenBtn'),r=document.createRange();r.selectNodeContents(b);const t=r.getBoundingClientRect(),k=b.getBoundingClientRect();return t.width+8<=k.width})()"); check('Text passt in den Knopf', w)
        # Meldung auch auf anderer Seite (Knopf unsichtbar) → unten mittig
        await pg.evaluate("window.UebeZeit ? 0 : 0")
        await ctx.close()
        # Profil Minimal: kein Sekundentakt, Format h:mm
        ctx, pg = await page(b, 'min', errs)
        await pg.click('#uebenBtn'); await pg.wait_for_timeout(1500)
        a = (await pg.inner_text('#uebenBtn')).strip(); check('Minimal: Anzeige h:mm (kein Sekundentakt)', re.fullmatch(r'● 0:00', a), a)
        t = await toast(pg); check('Minimal: Meldung trotzdem da', t and 'Üben läuft' in t['txt'], t)
        await ctx.close()
        # Altes iPad + Telefon
        for dev, w, h in (('old', 1366, 1024), ('new', 390, 844), ('new', 820, 1180)):
            ctx, pg = await page(b, dev, errs, w, h)
            await pg.click('#uebenBtn'); await pg.wait_for_timeout(1300); t = await toast(pg)
            a = (await pg.inner_text('#uebenBtn')).strip()
            check(f'{dev} {w}×{h}: Sekunden + Meldung', re.fullmatch(r'● 0:0[0-9]', a) and t and t['op'] > 0.9, (a, t))
            fit = await pg.evaluate("(()=>{const t=document.getElementById('uzToast').getBoundingClientRect();return t.left>=0&&t.right<=innerWidth})()"); check(f'{dev} {w}×{h}: Meldung im Bild', fit)
            await ctx.close()
        await b.close()
    check('keine Skriptfehler', not errs, errs[:3])
    print(f'{ok}/{tot}')
asyncio.run(main())
