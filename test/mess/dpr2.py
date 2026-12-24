import asyncio,sys,json
from playwright.async_api import async_playwright
sys.path.insert(0,'/home/claude/3nps-src/test')
from nav import tab as open_tab
T='/home/claude/3nps/test/'
met=lambda m:{x['name']:x['value'] for x in m['metrics']}
async def run(p,ue,optik=None,sek=12,thr=4,prof=False,dev='new',extra=None):
    b=await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required']);ctx=await b.new_context(viewport={'width':1366,'height':1024},device_scale_factor=2,service_workers='block')
    await ctx.add_init_script("localStorage.setItem('3nps-device','%s');"%dev+(extra or ''))
    pg=await ctx.new_page();cdp=await ctx.new_cdp_session(pg);await cdp.send('Performance.enable')
    await pg.goto('http://localhost:8765/index.html');await pg.wait_for_timeout(2500)
    await open_tab(pg,'looper');await pg.select_option('#loopCountIn','0')
    for i,f in enumerate(['chords/c_pop_strum','loops/funk_104_3T','loops/guitar_only_95_4T']):
        await pg.set_input_files(f'#file{i}',T+f+'.wav');await pg.wait_for_timeout(3500)
        if await pg.is_visible('#impDlg'):await pg.click('#impOk');await pg.wait_for_timeout(500)
    if 'aus' in (await pg.inner_text('#loopDrums')):await pg.click('#loopDrums')
    if ue:await pg.click('#uebenBtn')
    await pg.wait_for_timeout(6000)
    await cdp.send('Emulation.setCPUThrottlingRate',{'rate':thr})
    await pg.evaluate("window.__f=[];(function f(t){__f.push(t);requestAnimationFrame(f)})(performance.now())")
    if prof:await cdp.send('Profiler.enable');await cdp.send('Profiler.start')
    a=met(await cdp.send('Performance.getMetrics'));await pg.wait_for_timeout(sek*1000);z=met(await cdp.send('Performance.getMetrics'))
    fr=await pg.evaluate("(()=>{const d=__f.slice(1).map((x,i)=>x-__f[i]);return [d.length/((__f.at(-1)-__f[0])/1000),d.filter(x=>x>20).length/d.length*100,d.filter(x=>x>50).length/d.length*100,Math.max(...d)].map(x=>+x.toFixed(1))})()")
    r={k:round((z[k]-a[k])/sek*(1000 if 'Duration' in k else 1)) for k in('TaskDuration','ScriptDuration','LayoutDuration','RecalcStyleDuration','LayoutCount')}
    print('Üben' if ue else 'ohne',optik or '',dev,'x%d'%thr,r,'fps,>20%,>50%,max',fr,flush=True)
    if prof:
        P=(await cdp.send('Profiler.stop'))['profile'];n={x['id']:x for x in P['nodes']};c={}
        for i,d in zip(P['samples'],P['timeDeltas']):
            f=n[i]['callFrame'];k=f"{f['functionName'] or 'anonym'}:{f['lineNumber']+1}";c[k]=c.get(k,0)+d/1000/sek
        print([(k,round(v,1)) for k,v in sorted(c.items(),key=lambda x:-x[1])[:22]],flush=True)
    await b.close()
async def main():
    async with async_playwright() as p:
        await run(p,False,prof=True);await run(p,False);await run(p,True);await run(p,False);await run(p,True)
asyncio.run(main())
