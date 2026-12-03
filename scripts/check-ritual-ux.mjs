/* UX verification only: all model events in this browser are explicit test fixtures. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {pathToFileURL} from 'node:url';

async function loadPlaywright() {
  try { return await import('playwright'); }
  catch { return import(pathToFileURL(path.join(os.homedir(), '.cache', 'codex-runtimes', 'codex-primary-runtime', 'dependencies', 'node', 'node_modules', 'playwright','index.js')).href); }
}
const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:5173/');
assert(['localhost','127.0.0.1','[::1]'].includes(base.hostname), 'Only local previews are accepted');
const output = path.resolve('outputs','占卜交互打磨','ux-' + Date.now());
const primary = 'tomato-eggs';
const candidates = ['shrimp-broccoli','scallion-noodles'];
const reply = '今天主推番茄炒蛋。你想做一道简单的家常菜，番茄炒蛋只需要十五分钟，酸甜味也容易调整。三张牌给出的餐桌提示是调和、从容和选择熟悉的搭配，我把它们作为趣味启发，再按食材和做法挑选。候选可以考虑鲜虾西兰花或葱油拌面，根据手头食材选择就好。';
const phases = [
  ['cards','看看这三张牌','女祭司 · 正位：静听与耐心。节制 · 正位：调和与适量。星星 · 逆位：选择有把握的小改变。'],
  ['idea','听听你的想法','用户想吃简单的家常菜。'],
  ['context','看看今天的情况','测试节气和饮食偏好可用；未取得城市与天气。'],
  ['catalog','找找合适的菜','按食材、口味与时间筛选，找到真实目录内候选。'],
  ['synthesis','综合一下','结合已有资料整理建议。'],
];
const getButton = (page,name) => page.getByRole('button',{name,exact:true});
const input = page => page.getByRole('textbox',{name:'给菜谱助手发消息',exact:true});
const stop = page => page.getByRole('button',{name:/停止推荐|停止生成/});
const thread = page => page.locator('[data-chat-scroll]');
const round = page => page.locator('[data-run-id]').last();

async function install(context, snapshot) {
  await context.addInitScript(({primary,candidates,reply,phases,snapshot}) => {
    if (snapshot) for (const [key,value] of Object.entries(snapshot)) sessionStorage.setItem(key,value);
    const realFetch = window.fetch.bind(window);
    window.__ux = {requests:[],cancelled:0,mode:'fast',doneAt:0,stages:{},texts:{},maxPhasesAtStart:0};
    const visible = element => {
      if (!element || !element.getClientRects().length) return false;
      if (element.checkVisibility && !element.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})) return false;
      const style = getComputedStyle(element);
      const bounds = element.getBoundingClientRect();
      const clip = element.closest('[data-chat-scroll]')?.getBoundingClientRect();
      return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) > .15
        && bounds.bottom > (clip?.top ?? 0) && bounds.top < (clip?.bottom ?? innerHeight);
    };
    const observe = () => {
      const current = [...document.querySelectorAll('[data-run-id]')].at(-1);
      const id = current?.getAttribute('data-run-id');
      if (id) {
        const metrics = window.__ux.stages[id] ||= {};
        current.querySelectorAll('[data-tool-phase]').forEach(element => {
          if (visible(element)) metrics[element.getAttribute('data-tool-phase')] ??= performance.now();
        });
        current.querySelectorAll('[data-chat-bubble]').forEach((element,index) => {
          if (!visible(element)) return;
          const key = id + ':' + (element.getAttribute('data-chat-bubble') || index) + ':' + index;
          const text = element.textContent || '';
          const samples = window.__ux.texts[key] ||= [];
          if (text && samples.at(-1)?.text !== text) samples.push({at:performance.now(),text});
        });
      }
      requestAnimationFrame(observe);
    };
    requestAnimationFrame(observe);
    window.fetch = async (resource,options={}) => {
      const url = new URL(typeof resource === 'string' ? resource : resource.url,location.href);
      if (url.pathname !== '/api/recipe-chat') return realFetch(resource,options);
      const body = JSON.parse(options.body || '{}');
      const state = window.__ux;
      state.requests.push(body);
      const events = body.recommend ? phases.map(([phase,title,content]) => ({type:'phase',phase,title,content,status:'complete'})) : [];
      events.push({type:'delta',text:reply});
      events.push({type:'done',reply,...(body.recommend ? {recommendations:{primary,candidates,reasons:{[primary]:'酸甜家常，十五分钟。',[candidates[0]]:'鲜甜配蔬菜。',[candidates[1]]:'一人份主食，做法简单。'}}} : {})});
      let controller;
      let ended = false;
      let timer;
      const abort = () => {
        if (ended) return;
        ended = true;clearTimeout(timer);state.cancelled++;
        try {controller.close();} catch {}
      };
      const stream = new ReadableStream({
        start(value) {
          controller=value;
          if (options.signal?.aborted) return abort();
          options.signal?.addEventListener('abort',abort,{once:true});
          const send = () => {
            if (ended) return;
            // Fast mode deliberately places ALL stages, reply and completion in ONE transport chunk.
            controller.enqueue(new TextEncoder().encode(events.map(event=>'data: '+JSON.stringify(event)+'\n\n').join('')));
            state.doneAt=performance.now();ended=true;controller.close();
            options.signal?.removeEventListener('abort',abort);
          };
          timer=setTimeout(send,state.mode==='slow'?6000:20);
        },
        cancel:abort,
      });
      return new Response(stream,{headers:{'content-type':'text/event-stream'}});
    };
  },{primary,candidates,reply,phases,snapshot});
}

async function screenshot(page,name) {
  await page.screenshot({path:path.join(output,name+'.png'),fullPage:false});
}
async function geometry(page) {
  return page.evaluate(() => {
    const rect = node => node?.getBoundingClientRect().toJSON();
    const form=document.querySelector('form.rc-form');
    const action=form?.querySelector('.rc-send, .rp-stop');
    const scroll=document.querySelector('[data-chat-scroll]');
    return {viewport:{width:innerWidth,height:innerHeight},outer:{width:document.documentElement.scrollWidth,height:document.documentElement.scrollHeight,scrollY},
      form:rect(form),action:rect(action),inside:!!(form&&action&&form.contains(action)),
      thread:{rect:rect(scroll),height:scroll?.scrollHeight,clientHeight:scroll?.clientHeight,scrollTop:scroll?.scrollTop,overflow:scroll?getComputedStyle(scroll).overflowY:null},
      castle:!!document.querySelector('.quiet-kitchen'),table:!!document.querySelector('.worktable')};
  });
}
function assertGeometry(metrics) {
  const {viewport,outer,form,action,thread}=metrics;
  assert(outer.width<=viewport.width+1,'page became wider than viewport: '+JSON.stringify(metrics));
  assert(outer.height<=viewport.height+2,'page was pushed vertically instead of scrolling internally: '+JSON.stringify(metrics));
  assert.equal(outer.scrollY,0,'outer document scrolled');
  assert(form&&action&&metrics.inside,'action is not inside the input form');
  assert(action.left>=form.left+3&&action.right<=form.right-3&&action.top>=form.top+3&&action.bottom<=form.bottom-3,'action protrudes from form: '+JSON.stringify(metrics));
  assert(thread.rect.height>50&&['auto','scroll'].includes(thread.overflow),'chat has no independent usable scrollport');
  assert(metrics.castle&&metrics.table,'shared castle/table disappeared');
}
async function assertScrollable(page,name) {
  const recipe=page.locator('[data-recipe-primary] > .rp-recipe > summary');
  await recipe.click();
  await page.waitForTimeout(200);
  let metrics=await geometry(page);
  assertGeometry(metrics);
  assert(metrics.thread.height>metrics.thread.clientHeight,'expanded recipe should scroll inside the thread');
  const results=[];
  for (const fraction of [0,.5,1]) {
    await thread(page).evaluate((element,fraction)=>{element.scrollTop=(element.scrollHeight-element.clientHeight)*fraction;},fraction);
    await page.waitForTimeout(80);
    metrics=await geometry(page);assertGeometry(metrics);results.push(metrics);
  }
  await screenshot(page,name+'-内部滚动与框内按钮');
  return results;
}
async function enterTarot(page) {
  await page.goto(base.href+'#home');
  await page.getByRole('textbox',{name:'你的菜谱灵感',exact:true}).fill('今天想吃一点简单的家常菜');
  await page.getByRole('button',{name:/^选择占卜模式，当前/}).click();
  await page.getByRole('menuitemradio',{name:/塔罗占卜/}).click();
  await getButton(page,'发送').click();
  await page.locator('[data-tarot-phase="choosing"]').waitFor({timeout:20000});
  const before=await page.evaluate(()=>({height:document.documentElement.scrollHeight,viewport:innerHeight}));
  assert(before.height<=before.viewport+2,'tarot stage pushed the outer viewport');
  const cards=page.locator('[data-tarot-pick]');
  await cards.nth(0).click();await cards.nth(1).click();await cards.nth(2).click();
  await page.locator('[data-tarot-phase="reading"]').waitFor({timeout:15000});
  await getButton(page,'暂停阅读').click();
  await screenshot(page,'iPhone17-三牌解读');
  const reading=await page.evaluate(()=>({height:document.documentElement.scrollHeight,viewport:innerHeight}));
  assert(reading.height<=reading.viewport+2,'three-card explanation pushed the outer viewport');
  await getButton(page,'立即进入推荐').click();
}

async function verifyPacing(browser) {
  const context=await browser.newContext({viewport:{width:402,height:874},reducedMotion:'no-preference'});
  await install(context);
  const page=await context.newPage();
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  try {
    await enterTarot(page);
    await stop(page).waitFor();
    await page.waitForFunction(()=>window.__ux.doneAt>0);
    await page.locator('[data-tool-phase="cards"]').waitFor();
    await page.waitForTimeout(350);
    assert.equal(await page.locator('[data-tool-phase]').count(),1,'fast response surfaced all tool stages at once');
    assert.equal(await page.locator('[data-recipe-primary]').count(),0,'result surfaced before presentation was read');
    const before=await geometry(page);assertGeometry(before);
    await screenshot(page,'iPhone17-快返回逐步呈现');
    await stop(page).click();
    await input(page).waitFor({state:'visible'});
    await page.getByText(/已停止推荐|已停止生成/).first().waitFor();
    const stoppedCount=await page.locator('[data-tool-phase]').count();
    const stoppedText=await round(page).innerText();
    await page.waitForTimeout(1800);
    assert.equal(await page.locator('[data-tool-phase]').count(),stoppedCount,'queued stages surfaced after stop');
    assert.equal(await round(page).innerText(),stoppedText,'queued text continued after stop');
    assert.equal(await page.locator('[data-recipe-primary]').count(),0,'a late result appeared after stopping completed transport');
    const after=await geometry(page);assertGeometry(after);
    for (const axis of ['x','y']) assert(Math.abs(before.action[axis]-after.action[axis])<=1,'stop/send action moved: '+JSON.stringify({before,after}));
    await input(page).fill('改成两人份，少油一些');
    await getButton(page,'发送').click();
    await page.locator('[data-recipe-primary]').waitFor({timeout:30000});
    await input(page).waitFor({state:'visible'});
    await page.waitForTimeout(500);
    const observed=await page.evaluate(()=>window.__ux);
    const id=await round(page).getAttribute('data-run-id');
    const stageTimes=Object.entries(observed.stages[id]||{});
    assert.deepEqual(stageTimes.map(([phase])=>phase),phases.map(([phase])=>phase),'phases were missing or reordered');
    for(let i=1;i<stageTimes.length;i++) assert(stageTimes[i][1]-stageTimes[i-1][1]>=1000,'tool stages have no perceptible interval: '+JSON.stringify(stageTimes));
    const incremental=Object.entries(observed.texts).filter(([key])=>key.startsWith(id+':')).some(([,samples])=>new Set(samples.map(item=>item.text.length)).size>=4);
    assert(incremental,'no locally streamed bubble text growth was observable');
    const process=page.locator('details[data-recipe-process]').last();
    assert.equal(await process.getAttribute('open'),null,'process did not collapse after completion');
    assert.deepEqual(observed.requests[0].reading.cards,observed.requests[1].reading.cards,'supplement redrew the cards');
    await screenshot(page,'iPhone17-最终推荐');
    const scrollMetrics=await assertScrollable(page,'iPhone17');
    const snapshot=await page.evaluate(()=>Object.fromEntries(Object.entries(sessionStorage)));
    assert.deepEqual(errors,[]);
    return {ok:true,stageTimes,networkDoneAt:observed.doneAt,scrollMetrics,snapshot};
  } catch(error) {await screenshot(page,'iPhone17-失败').catch(()=>{});throw error;}
  finally {await context.close();}
}

async function verifyLayout(browser,name,width,height,snapshot) {
  const context=await browser.newContext({viewport:{width,height},reducedMotion:'no-preference'});
  await install(context,snapshot);
  const page=await context.newPage();
  try {
    await page.goto(base.href+'#home/chat');
    await input(page).waitFor({state:'visible'});
    // Restore uses the product's exact session, including the recipe-open state outside storage.
    const metrics=await assertScrollable(page,name);
    await page.evaluate(()=>{window.__ux.mode='slow';});
    await input(page).fill('请再说说做法');await getButton(page,'发送').click();
    await stop(page).waitFor();
    const before=await geometry(page);assertGeometry(before);
    await stop(page).click();await input(page).waitFor({state:'visible'});
    await page.waitForTimeout(150);
    assert((await page.evaluate(()=>window.__ux.cancelled))>0,'slow network was not aborted');
    assertGeometry(await geometry(page));
    await screenshot(page,name+'-慢请求停止');
    return {ok:true,metrics};
  } catch(error) {await screenshot(page,name+'-失败').catch(()=>{});throw error;}
  finally {await context.close();}
}

async function main() {
  await fs.mkdir(output,{recursive:true});
  const runtime=await loadPlaywright();
  const {chromium}=runtime.chromium?runtime:runtime.default;
  const browser=await chromium.launch({channel:'chrome',headless:true});
  const report={mockedAi:true,baseURL:base.href,results:{},ok:false};
  try {
    let snapshot;
    try {const result=await verifyPacing(browser);snapshot=result.snapshot;delete result.snapshot;report.results['iPhone17节奏与停止']=result;}
    catch(error) {report.results['iPhone17节奏与停止']={ok:false,error:error.stack||String(error)};throw error;}
    for(const [name,width,height] of [['手机390',390,844],['窄屏320',320,568],['桌面',1440,900]]) {
      try {report.results[name]=await verifyLayout(browser,name,width,height,snapshot);}
      catch(error) {report.results[name]={ok:false,error:error.stack||String(error)};throw error;}
    }
    report.ok=true;
  } finally {
    await fs.writeFile(path.join(output,'结果.json'),JSON.stringify(report,null,2));
    await browser.close();
    console.log(output);
  }
  if(!report.ok)process.exitCode=1;
}
main().catch(error=>{console.error(error);process.exitCode=1;});
