/* Local UI verification only. Model events and evidence below are explicit fixtures. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';

const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:5173/');
assert(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname), 'Only local previews are accepted');
const output = path.resolve('outputs', '推荐依据与卡片验收', 'run-' + Date.now());
const ids = ['tomato-eggs', 'shrimp-broccoli', 'scallion-noodles'];
const names = { 'tomato-eggs': '番茄炒蛋', 'shrimp-broccoli': '鲜虾西兰花', 'scallion-noodles': '葱油拌面' };
const cards = [{ id: 'major-08', orientation: 'upright' }, { id: 'major-14', orientation: 'upright' }, { id: 'major-00', orientation: 'reversed' }];
const inspiration = '今天想吃简单的家常菜，二十分钟内做好';
const selection = {
  primary: ids[0], candidates: ids.slice(1),
  reasons: { [ids[0]]: '中国家常，简单，15分钟；原配方盐分两次加入。', [ids[1]]: '18分钟，鲜虾搭配西兰花。', [ids[2]]: '15分钟的主食，适合想把这一餐做成面食。' },
  proofs: {
    [ids[0]]: { matched: [
      { source: 'idea', condition: '简单的家常菜', fact: '菜谱为中国家常，难度简单' },
      { source: 'preference', condition: '20分钟内', fact: '菜谱用时15分钟' },
      { source: 'card', condition: '节制正位提示分次调味', fact: '原步骤先给蛋液一半盐，再给番茄剩余盐', cardId: 'major-14', cardName: '节制', orientation: 'upright' },
    ], comparison: '比同样符合条件的鲜虾西兰花少3分钟；比葱油拌面更贴近这次家常热菜方向。', caveat: '这不是唯一合适的菜，其他选择也符合用时条件。' },
    [ids[1]]: { matched: [{ source: 'preference', condition: '20分钟内', fact: '菜谱用时18分钟' }], comparison: '比主推多3分钟，适合更想吃虾和蔬菜的时候。' },
    [ids[2]]: { matched: [{ source: 'preference', condition: '20分钟内', fact: '菜谱用时15分钟' }], comparison: '与主推同样省时，但它是面食，选择取决于这一餐是否需要主食。' },
  },
  selectionSummary: '三道都在20分钟内。主推贴近家常热菜且便于分次调味，另外保留虾蔬菜和面食两种不同选择。',
};
const reply = '你想做20分钟内的简单家常菜。这三道都符合用时条件；番茄炒蛋是家常热菜，15分钟能做好，原配方又可分两次调味，正好接住节制牌的餐桌提示。鲜虾西兰花多3分钟，葱油拌面同样省时但属于主食，所以作为不同方向的备选，而不是说只有主推才正确。';
const reading = { mode: 'cards', deckId: 'rws-78', title: '三张牌的美食灵感', meaning: '测试牌面按真实ID提供', inspiration, cards };
const initialSession = { mode: 'cards', lastMode: 'cards', draft: '', chatDraft: '', reading, ritualResult: reading, ritualIdea: inspiration,
  messages: [{ role: 'user', content: inspiration }] };
const button = (page, name) => page.getByRole('button', { name, exact: true });
const input = page => page.getByRole('textbox', { name: '给菜谱助手发消息', exact: true });
const lastRound = page => page.locator('[data-run-id]').last();
const stop = page => page.getByRole('button', { name: /停止生成|停止推荐/ });
const choices = page => lastRound(page).locator('[data-recipe-choice]');

async function playwright() {
  try { return await import('playwright'); }
  catch { return import(pathToFileURL(path.join(os.homedir(), '.cache', 'codex-runtimes', 'codex-primary-runtime', 'dependencies', 'node', 'node_modules', 'playwright', 'index.js')).href); }
}

async function install(context, snapshot) {
  await context.addInitScript(({ snapshot, initialSession, selection, reply, names }) => {
    if (snapshot) for (const [key, value] of Object.entries(snapshot)) sessionStorage.setItem(key, value);
    else sessionStorage.setItem('sl-recipe-conversation-v1', JSON.stringify(initialSession));
    const original = window.fetch.bind(window);
    window.__choiceQA = { requests: [], mounts: {}, doneAt: 0 };
    const observe = () => {
      for (const current of document.querySelectorAll('[data-run-id]')) {
        const id = current.getAttribute('data-run-id');
        const log = window.__choiceQA.mounts[id] ||= {};
        current.querySelectorAll('[data-recipe-choice]').forEach(element => {
          const key = element.getAttribute('data-recipe-choice') || element.getAttribute('data-recipe-id');
          log[key] ??= performance.now();
        });
      }
      requestAnimationFrame(observe);
    };
    requestAnimationFrame(observe);
    window.fetch = async (resource, options = {}) => {
      const url = new URL(typeof resource === 'string' ? resource : resource.url, location.href);
      if (url.pathname !== '/api/recipe-chat') return original(resource, options);
      const body = JSON.parse(options.body || '{}');
      window.__choiceQA.requests.push(body);
      const phases = [
        ['cards', '看看三张牌', '力量正位、节制正位和愚者逆位的原始牌意已从本地读取。'],
        ['idea', '听听你的想法', body.messages.at(-1).content],
        ['context', '看看今天的情况', '节气是小雪；城市与天气未取得，不据此判断气温。'],
        ['catalog', '找找合适的菜', '三道均满足用时条件；比较实际食材、做法与用时。'],
        ['synthesis', '综合一下', '按可核对的资料形成主推与备选。'],
      ];
      const text = body.recommend ? reply : `来做${names[body.recipeIds?.[0]] || '这道菜'}。先按参考菜谱准备食材，再依照步骤操作；用量以你选择的份数换算。`;
      const events = body.recommend ? phases.map(([phase, title, content]) => ({ type: 'phase', phase, title, content, status: 'complete' })) : [];
      events.push({ type: 'delta', text }, { type: 'done', reply: text, ...(body.recommend ? { recommendations: selection } : {}) });
      const stream = new ReadableStream({ start(controller) {
        controller.enqueue(new TextEncoder().encode(events.map(event => 'data: ' + JSON.stringify(event) + '\n\n').join('')));
        window.__choiceQA.doneAt = performance.now();
        controller.close();
      } });
      return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
    };
  }, { snapshot, initialSession, selection, reply, names });
}

async function screenshot(page, name) { await page.screenshot({ path: path.join(output, name + '.png'), fullPage: false }); }
async function geometry(page) {
  return page.evaluate(() => {
    const form = document.querySelector('form.rc-form');
    const action = form?.querySelector('.rc-send');
    const thread = document.querySelector('[data-chat-scroll]');
    const rect = element => element?.getBoundingClientRect().toJSON();
    return { width: innerWidth, height: innerHeight, documentWidth: document.documentElement.scrollWidth,
      documentHeight: document.documentElement.scrollHeight, scrollY, form: rect(form), action: rect(action), thread: rect(thread),
      threadScrollHeight: thread?.scrollHeight, threadClientHeight: thread?.clientHeight };
  });
}
function assertGeometry(data) {
  assert(data.documentHeight <= data.height + 2 && data.documentWidth <= data.width + 1, 'content pushed the external viewport: ' + JSON.stringify(data));
  assert.equal(data.scrollY, 0);
  assert(data.form && data.action && data.action.left >= data.form.left + 2 && data.action.right <= data.form.right - 2
    && data.action.top >= data.form.top + 2 && data.action.bottom <= data.form.bottom - 2, 'action escaped the composer: ' + JSON.stringify(data));
}

async function verifyChoices(browser) {
  const context = await browser.newContext({ viewport: { width: 402, height: 874 }, reducedMotion: 'no-preference' });
  await install(context);
  const page = await context.newPage();
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(base.href + '#home/chat');
    await button(page, '重试').click();
    await choices(page).first().waitFor({ timeout: 35000 });
    await page.waitForTimeout(180);
    assert.equal(await choices(page).count(), 1, 'all recipe cards appeared in one frame');
    assert(await stop(page).isVisible(), 'result presentation finished before the remaining cards could be stopped');
    await screenshot(page, '首张卡与停止');
    await stop(page).click();
    await input(page).waitFor({ state: 'visible' });
    const stoppedCount = await choices(page).count();
    await page.waitForTimeout(1800);
    assert.equal(await choices(page).count(), stoppedCount, 'late cards surfaced after stopping');
    assert.equal(stoppedCount, 1, 'stopping should retain the already shown card');
    assertGeometry(await geometry(page));
    await input(page).fill('请沿用这三张牌，再比较一下这餐的主推和备选');
    await button(page, '发送').click();
    await page.waitForFunction(() => [...document.querySelectorAll('[data-run-id]')].at(-1)?.getAttribute('data-presented-status') === 'complete', { timeout: 35000 });
    assert.equal(await choices(page).count(), 3);
    const currentId = await lastRound(page).getAttribute('data-run-id');
    const state = await page.evaluate(() => window.__choiceQA);
    const times = Object.entries(state.mounts[currentId]);
    assert.deepEqual(times.map(([id]) => id), ids);
    for (let index = 1; index < times.length; index++) assert(times[index][1] - times[index - 1][1] >= 650, 'choice cards were not presented progressively: ' + JSON.stringify(times));
    const current = lastRound(page);
    assert.equal(await current.locator('[data-recipe-comparison]').count(), 3, 'some dishes lack a concrete comparison');
    const proof = current.locator('[data-recipe-primary] details[data-recipe-proof]');
    await proof.locator('summary').click();
    assert(await proof.locator('[data-proof-source="idea"]').count());
    assert(await proof.locator('[data-proof-card-id="major-14"]').count());
    await screenshot(page, '可追溯推荐依据');
    await button(page, '查看鲜虾西兰花做法').click();
    await page.waitForFunction(() => window.__choiceQA.requests.length === 3);
    const clicked = await page.evaluate(() => window.__choiceQA.requests.at(-1));
    assert.equal(clicked.recommend, false, 'recipe selection incorrectly restarted recommendation');
    assert.equal(clicked.recipeIds[0], ids[1], 'candidate was not made the focused recipe');
    assert.match(clicked.messages.at(-1).content, /鲜虾西兰花/);
    assert.match(clicked.messages.at(-1).content, /做法|怎么做|食材/);
    assert.deepEqual(clicked.reading.cards, cards, 'card selection redrew or lost the tarot result');
    await page.waitForFunction(() => [...document.querySelectorAll('[data-run-id]')].at(-1)?.getAttribute('data-presented-status') === 'complete', { timeout: 20000 });
    assert.match(await lastRound(page).innerText(), /鲜虾西兰花/);
    assert(await page.getByText(clicked.messages.at(-1).content, { exact: true }).count(), 'the selected-card prompt is not visible as a user turn');
    assertGeometry(await geometry(page));
    await screenshot(page, '点击候选后进入做法对话');
    const snapshot = await page.evaluate(() => Object.fromEntries(Object.entries(sessionStorage)));
    assert.deepEqual(errors, []);
    return { ok: true, times, clickedPrompt: clicked.messages.at(-1).content, focusedRecipe: clicked.recipeIds[0], snapshot };
  } catch (error) { await screenshot(page, '手机失败').catch(() => {}); throw error; }
  finally { await context.close(); }
}

async function verifyRestoredLayout(browser, width, height, snapshot) {
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'no-preference' });
  await install(context, snapshot);
  const page = await context.newPage();
  try {
    await page.goto(base.href + '#home/chat');
    await input(page).waitFor({ state: 'visible' });
    const measurements = [];
    for (const fraction of [0, .5, 1]) {
      await page.locator('[data-chat-scroll]').evaluate((element, fraction) => { element.scrollTop = (element.scrollHeight - element.clientHeight) * fraction; }, fraction);
      await page.waitForTimeout(80);
      const data = await geometry(page); assertGeometry(data); measurements.push(data);
    }
    assert.equal(await page.evaluate(() => window.__choiceQA.requests.length), 0, 'restoring a finished session resent a model request');
    await screenshot(page, `${width}x${height}-滚动与框内按钮`);
    return { ok: true, measurements };
  } finally { await context.close(); }
}

async function main() {
  await fs.mkdir(output, { recursive: true });
  const runtime = await playwright();
  const { chromium } = runtime.chromium ? runtime : runtime.default;
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const report = { mockedAi: true, baseURL: base.href, results: {}, ok: false };
  try {
    const result = await verifyChoices(browser); const snapshot = result.snapshot; delete result.snapshot;
    report.results['逐卡、停止、依据和点击做法'] = result;
    for (const [width, height] of [[390, 844], [320, 568], [1440, 900]])
      report.results[`${width}x${height}`] = await verifyRestoredLayout(browser, width, height, snapshot);
    report.ok = true;
  } catch (error) { report.error = error.stack || String(error); throw error; }
  finally {
    await fs.writeFile(path.join(output, '结果.json'), JSON.stringify(report, null, 2));
    await browser.close(); console.log(output);
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
