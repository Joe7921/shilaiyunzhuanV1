/* Local browser verification. AI replies are mocked only inside this test browser. */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

function loadPlaywright() {
  try { return require('playwright'); }
  catch { return require(path.join(os.homedir(), '.cache', 'codex-runtimes', 'codex-primary-runtime', 'dependencies', 'node', 'node_modules', 'playwright')); }
}
const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:5173/');
assert(['http:', 'https:'].includes(base.protocol) && ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname), '仅接受本地预览地址');
const output = path.resolve('outputs', '塔罗流程验收', 'run-' + Date.now());
const primary = 'tomato-eggs';
const candidates = ['shrimp-broccoli', 'scallion-noodles'];
const reply = '今天主推番茄炒蛋：酸甜家常，十五分钟能做好。也可以选择鲜虾西兰花或葱油拌面。';
const firstIdea = '今天想吃点简单的家常菜';
const box = page => page.getByRole('textbox', { name: '你的菜谱灵感', exact: true });
const composer = page => page.getByRole('textbox', { name: '给菜谱助手发消息', exact: true });
const button = (page, name) => page.getByRole('button', { name, exact: true });
const stopButton = page => page.getByRole('button', { name: /停止推荐|停止生成/ });
const phases = page => page.evaluate(() => window.__tarotPhases || []);
const mockState = page => page.evaluate(() => ({ requests: window.__recipeMock.requests, cancelled: window.__recipeMock.cancelled, sent: window.__recipeMock.sent }));

async function installMock(context) {
  await context.addInitScript(({ primary, candidates, reply }) => {
    const realFetch = window.fetch.bind(window);
    window.__recipeMock = { requests: [], cancelled: 0, sent: 0, slow: false };
    window.__tarotPhases = [];
    const observe = () => {
      const state = document.querySelector('[data-tarot-phase]')?.getAttribute('data-tarot-phase');
      if (state && window.__tarotPhases.at(-1) !== state) window.__tarotPhases.push(state);
    };
    new MutationObserver(observe).observe(document, { attributes: true, childList: true, subtree: true });
    window.fetch = async (resource, options = {}) => {
      const url = new URL(typeof resource === 'string' ? resource : resource.url, location.href);
      if (url.pathname !== '/api/recipe-chat') return realFetch(resource, options);
      const input = JSON.parse(options.body || '{}');
      const state = window.__recipeMock;
      state.requests.push(input);
      state.sent = 0;
      if (options.signal?.aborted) throw new DOMException('aborted', 'AbortError');
      if (!new Headers(options.headers).get('accept')?.includes('text/event-stream')) return Response.json({ reply });
      const fixture = [
        ['cards', '看看三张牌', '测试牌面资料：三张牌及其正逆位已读取。'],
        ['idea', '听听你的想法', input.reading?.inspiration || '本轮没有预设方向。'],
        ['context', '看看今天的情况', '测试资料：节气可用；未取得位置与天气。'],
        ['catalog', '找找合适的菜', '测试菜库匹配：家常、酸甜、十五分钟。'],
      ];
      const events = input.recommend ? fixture.flatMap(([phase, title, content]) => [
        { type: 'phase', phase, title, content: '', status: 'running' },
        { type: 'phase', phase, title, content, status: 'complete' },
      ]) : [];
      if (input.recommend) events.push({ type: 'phase', phase: 'synthesis', title: '综合一下', content: '结合用户方向和菜谱实际特点生成建议。', status: 'running' });
      events.push({ type: 'delta', text: reply.slice(0, 18) }, { type: 'delta', text: reply.slice(18) });
      if (input.recommend) events.push({ type: 'phase', phase: 'synthesis', title: '综合一下', content: '本轮综合已完成。', status: 'complete' });
      events.push({ type: 'done', reply, ...(input.recommend ? { recommendations: {
        primary, candidates, reasons: { [primary]: '家常酸甜，十五分钟。', [candidates[0]]: '鲜甜配蔬菜。', [candidates[1]]: '一人份主食，做法简单。' },
      } } : {}) });
      let timer;
      let ended = false;
      let abort;
      const delay = state.slow ? 350 : 95;
      const stream = new ReadableStream({
        start(controller) {
          let index = 0;
          const stop = () => {
            if (ended) return;
            ended = true; clearTimeout(timer); state.cancelled++;
            options.signal?.removeEventListener('abort', abort);
            try { controller.close(); } catch {}
          };
          abort = stop;
          options.signal?.addEventListener('abort', abort, { once: true });
          const send = () => {
            if (ended) return;
            if (index === events.length) {
              ended = true; options.signal?.removeEventListener('abort', abort); controller.close(); return;
            }
            controller.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(events[index++]) + '\n\n'));
            state.sent++; timer = setTimeout(send, delay);
          };
          timer = setTimeout(send, delay);
        },
        cancel() {
          if (ended) return;
          ended = true; clearTimeout(timer); state.cancelled++;
          options.signal?.removeEventListener('abort', abort);
        },
      });
      return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
    };
  }, { primary, candidates, reply });
}

async function screenshot(page, name) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(output, name + '.png'), fullPage: true });
}
async function scene(page) {
  return page.evaluate(() => ({
    castle: !!document.querySelector('.quiet-kitchen'),
    table: !!document.querySelector('.worktable'),
    logo: document.querySelector('.kh-brand img')?.getAttribute('src'),
    nav: [...document.querySelectorAll('#bottomBar a')].map(link => link.getAttribute('href')),
    overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth),
    broken: [...document.images].filter(image => image.src && image.complete && !image.naturalWidth).map(image => image.src),
  }));
}
async function checkScene(page, expected) {
  const state = await scene(page);
  assert(state.castle && state.table, '缺少城堡或桌子');
  assert.equal(state.logo, expected.logo, 'LOGO改变');
  assert.deepEqual(state.nav, expected.nav, '桌面菜单改变');
  assert.equal(state.overflow, 0, '出现横向溢出');
  assert.deepEqual(state.broken, [], '有图片加载失败');
}
async function actionMetrics(locator) {
  return locator.evaluate(element => {
    const rect = node => { const b = node?.getBoundingClientRect(); return b ? { x: b.x, y: b.y, width: b.width, height: b.height } : null; };
    const shell = element.closest('.rp-composer-shell');
    return { scrollY, viewport: [innerWidth, innerHeight], pageHeight: document.documentElement.scrollHeight,
      action: rect(element), shell: rect(shell), form: rect(shell?.querySelector('form')),
      offsetParent: element.offsetParent?.className,
      shellStyle: shell ? { position: getComputedStyle(shell).position, bottom: getComputedStyle(shell).bottom } : null };
  });
}
async function chooseTarot(page) {
  await page.getByRole('button', { name: /^选择占卜模式，当前/ }).click();
  await page.getByRole('menuitemradio', { name: /塔罗占卜|抽食签/, exact: false }).click();
}
async function drawThree(page, name, expectedCount) {
  await page.locator('[data-tarot-phase="choosing"]').waitFor({ timeout: 20000 });
  const cards = page.locator('[data-tarot-pick]');
  assert.equal(await cards.count(), expectedCount);
  await screenshot(page, name + '-铺牌');
  const first = cards.nth(0), second = cards.nth(1), third = cards.nth(2);
  const ids = await cards.evaluateAll(nodes => nodes.slice(0, 3).map(node => node.getAttribute('data-tarot-pick')));
  await first.focus(); await first.press('Enter');
  await page.waitForFunction(() => document.querySelector('[data-tarot-phase]')?.getAttribute('data-tarot-selected') === '1');
  await second.click(); await third.click();
  await page.locator('[data-tarot-phase="reading"]').waitFor({ timeout: 15000 });
  await button(page, '暂停阅读').click();
  const frozen = await page.locator('[data-tarot-phase]').getAttribute('data-tarot-selected');
  assert.equal(frozen, '3');
  await page.waitForTimeout(1100);
  assert.equal(await page.locator('[data-tarot-phase]').getAttribute('data-tarot-phase'), 'reading');
  assert.equal(await page.getByRole('group', { name: '三张牌的解读', exact: true }).count(), 1);
  await screenshot(page, name + '-三牌解读');
  const order = await phases(page);
  for (const phase of ['shuffling', 'dealing', 'choosing', 'settling', 'collecting', 'presenting', 'revealing', 'reading'])
    assert(order.includes(phase), '缺少阶段 ' + phase + ': ' + order.join(','));
  return ids;
}
async function waitDone(page, name) {
  await page.locator('[data-recipe-primary]').waitFor({ timeout: 20000 });
  await composer(page).waitFor();
  assert.equal(await page.locator('[data-recipe-primary]').count(), 1);
  const ids = await page.locator('[data-recipe-id]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-recipe-id')));
  assert(ids.includes(primary), '缺少主推菜');
  assert(candidates.every(id => ids.includes(id)), '缺少候选菜');
  const process = page.locator('details[data-recipe-process]').last();
  assert.equal(await process.getAttribute('open'), null, '完成后过程未折叠');
  await page.waitForTimeout(900); // Let the collapse and composer/scroll transitions settle before measuring.
  await page.waitForFunction(() => {
    const latest = [...document.querySelectorAll('[data-recipe-id]')].at(-1)?.getBoundingClientRect();
    const dock = document.querySelector('.rp-composer-shell')?.getBoundingClientRect();
    return latest && dock && latest.bottom <= dock.top + 1 && latest.bottom > 0;
  }, undefined, { timeout: 6000 });
  const readingArea = await page.evaluate(() => ({
    latestBottom: [...document.querySelectorAll('[data-recipe-id]')].at(-1).getBoundingClientRect().bottom,
    composerTop: document.querySelector('.rp-composer-shell').getBoundingClientRect().top,
    scrollY,
  }));
  if (name) await page.screenshot({ path: path.join(output, name + '-最终视口.png'), fullPage: false });
  await process.locator('summary').click();
  const ordered = await process.locator('[data-phase]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-phase')));
  assert.deepEqual(ordered, ['cards', 'idea', 'context', 'catalog', 'synthesis']);
  await process.locator('summary').click();
  return readingArea;
}

async function verifyViewport(browser, name, width, height, reducedMotion) {
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion });
  await installMock(context);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(base.href + '#home');
    await box(page).waitFor();
    const shared = await scene(page);
    await box(page).fill(firstIdea);
    await chooseTarot(page);
    await button(page, '发送').click();
    const ids = await drawThree(page, name, width >= 640 ? 24 : height < 640 ? 10 : 15);
    await checkScene(page, shared);
    await page.evaluate(() => { window.__recipeMock.slow = true; });
    await button(page, '立即进入推荐').click();
    await stopButton(page).waitFor({ timeout: 10000 });
    await page.waitForFunction(() => window.__recipeMock.sent >= 3);
    assert.equal(await composer(page).count(), 0, '首轮完成前输入框提前出现');
    await screenshot(page, name + '-推荐进行中');
    const beforeStop = await actionMetrics(stopButton(page));
    const stopRect = await stopButton(page).boundingBox();
    await stopButton(page).click();
    await composer(page).waitFor();
    await page.getByText(/已停止推荐|已停止生成/).first().waitFor();
    await page.waitForTimeout(1000);
    assert.equal(await page.locator('[data-recipe-primary]').count(), 0, '停止后出现迟到推荐');
    assert((await mockState(page)).cancelled > 0, '停止没有取消流');
    const sendRect = await button(page, '发送').boundingBox();
    const afterStop = await actionMetrics(button(page, '发送'));
    await screenshot(page, name + '-停止状态');
    const anchors = JSON.stringify({ stopRect, sendRect, beforeStop, afterStop });
    assert(Math.abs(stopRect.x + stopRect.width / 2 - sendRect.x - sendRect.width / 2) <= 1, '停止与发送横向锚点不同 ' + anchors);
    assert(Math.abs(stopRect.y + stopRect.height / 2 - sendRect.y - sendRect.height / 2) <= 1, '停止与发送纵向锚点不同 ' + anchors);
    await page.evaluate(() => { window.__recipeMock.slow = false; });
    await composer(page).fill('改成两人份，少油一些');
    await button(page, '发送').click();
    const readingArea = await waitDone(page, name);
    let state = await mockState(page);
    assert.equal(state.requests.length, 2);
    assert.equal(state.requests[0].reading.inspiration, firstIdea);
    assert.equal(state.requests[1].recommend, true);
    assert.deepEqual(state.requests[1].reading.cards, state.requests[0].reading.cards);
    assert.deepEqual(state.requests[0].reading.cards.map(card => card.id), ids);
    await screenshot(page, name + '-停止后补充完成');
    await composer(page).fill('请把步骤写得更详细');
    await button(page, '发送').click();
    await page.waitForFunction(() => window.__recipeMock.requests.length === 3);
    await stopButton(page).waitFor({ state: 'hidden' });
    state = await mockState(page);
    assert.equal(state.requests[2].recommend, false);
    assert.deepEqual(state.requests[2].recipeIds, [primary, ...candidates], '后续跟做未携带实际推荐菜编号');
    assert.deepEqual(state.requests[2].reading.cards, state.requests[0].reading.cards);
    await checkScene(page, shared);
    assert.deepEqual(errors, []);
    return { ok: true, requests: state.requests.length, phases: await phases(page), cancelled: state.cancelled,
      overflow: (await scene(page)).overflow, anchors: { stopRect, sendRect, beforeStop, afterStop }, readingArea };
  } catch (error) {
    await screenshot(page, name + '-异常').catch(() => {});
    const diagnostic = await page.evaluate(() => ({
      hash: location.hash, status: document.querySelector('section[data-recipe-phase]')?.getAttribute('data-recipe-phase'),
      composers: [...document.querySelectorAll('textarea')].map(node => ({ label: node.getAttribute('aria-label'), rect: node.getBoundingClientRect().toJSON(), display: getComputedStyle(node).display, visibility: getComputedStyle(node).visibility })),
      text: document.body.innerText.slice(-1800),
    })).catch(() => null);
    error.message += '\nBrowser diagnostic: ' + JSON.stringify(diagnostic);
    throw error;
  } finally { await context.close(); }
}

async function verifyNoIdea(browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  await installMock(context);
  const page = await context.newPage();
  try {
    await page.goto(base.href + '#home'); await box(page).waitFor();
    await box(page).fill('这段草稿不应带入直接占卜');
    await page.getByRole('button', { name: '开启美食占卜', exact: true }).click();
    await drawThree(page, '无灵感', 24);
    await button(page, '立即进入推荐').click();
    await waitDone(page, '无灵感');
    const state = await mockState(page);
    assert.equal(state.requests[0].reading.inspiration, null);
    await screenshot(page, '无灵感-最终推荐');
    return { ok: true, inspiration: null, requests: state.requests.length };
  } finally { await context.close(); }
}

async function verifyRecovery(browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  await installMock(context);
  const page = await context.newPage();
  try {
    await page.goto(base.href + '#home'); await box(page).waitFor();
    await box(page).fill(firstIdea); await chooseTarot(page); await button(page, '发送').click();
    await button(page, '返回输入框').click(); await box(page).waitFor();
    assert.equal(await box(page).inputValue(), firstIdea);
    await button(page, '发送').click();
    await drawThree(page, '刷新恢复', 24);
    const before = await page.evaluate(() => JSON.parse(sessionStorage.getItem('sl-recipe-conversation-v1')).ritualResult.cards);
    await page.reload();
    await page.locator('[data-tarot-phase="reading"]').waitFor();
    await button(page, '暂停阅读').click();
    assert.equal(await page.locator('[data-tarot-phase]').getAttribute('data-tarot-revealed'), '3');
    const after = await page.evaluate(() => JSON.parse(sessionStorage.getItem('sl-recipe-conversation-v1')).ritualResult.cards);
    assert.deepEqual(after, before);
    await page.evaluate(() => { window.__recipeMock.slow = true; });
    await button(page, '继续倒计时').click();
    await stopButton(page).waitFor({ timeout: 12000 });
    await page.waitForFunction(() => window.__recipeMock.sent >= 2);
    await page.reload();
    await page.locator('section[data-recipe-phase="stopped"]').waitFor();
    await composer(page).waitFor();
    assert.equal((await mockState(page)).requests.length, 0, '刷新后静默重复请求模型');
    const saved = await page.evaluate(() => JSON.parse(sessionStorage.getItem('sl-recipe-conversation-v1')));
    assert.deepEqual(saved.reading.cards, before);
    assert.equal(saved.reading.inspiration, firstIdea);
    await screenshot(page, '刷新恢复-生成中断');
    return { ok: true, preservedCards: before, restartedRequests: 0 };
  } finally { await context.close(); }
}

async function verifyOtherFlows(browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  await installMock(context);
  const page = await context.newPage();
  try {
    await page.goto(base.href + '#home'); await box(page).waitFor();
    const shared = await scene(page);
    await box(page).fill('有番茄和鸡蛋，给我一人份晚饭'); await button(page, '发送').click();
    await page.locator('section[data-recipe-phase="complete"]').waitFor();
    await composer(page).waitFor();
    let state = await mockState(page);
    assert.equal(state.requests[0].reading, null);
    assert.equal(state.requests[0].recommend, false);
    await button(page, '新对话').click(); await box(page).waitFor();
    await page.getByRole('button', { name: /^选择占卜模式，当前/ }).click();
    await page.getByRole('menuitemradio', { name: '星座食占', exact: true }).click();
    await box(page).fill('今天想吃点家常菜'); await button(page, '发送').click();
    await button(page, '双鱼座').click(); await button(page, '解读星盘').click();
    await button(page, '把这道灵感做成菜谱').click();
    await page.locator('section[data-recipe-phase="complete"]').waitFor();
    state = await mockState(page);
    assert.equal(state.requests[1].reading.mode, 'zodiac');
    assert.equal(state.requests[1].reading.inspiration, '今天想吃点家常菜');
    for (const hash of ['recipes', 'explore', 'book', 'home']) {
      await page.locator(`#bottomBar a[href="#${hash}"]`).click();
      await page.waitForFunction(expected => location.hash === '#' + expected, hash);
      await checkScene(page, shared);
    }
    await screenshot(page, '回归-四个菜单');
    return { ok: true, ordinaryChat: true, zodiac: true, menus: 4 };
  } finally { await context.close(); }
}

async function main() {
  await fs.mkdir(output, { recursive: true });
  const executablePath = process.env.CHROME_PATH || path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe');
  const browser = await loadPlaywright().chromium.launch({ executablePath, headless: true,
    args: ['--no-first-run', '--disable-extensions', '--disable-background-networking'] });
  const report = { baseURL: base.href, mockedAi: true, executablePath, output, results: {}, ok: false };
  try {
    const viewports = [['桌面', 1440, 900, 'no-preference'], ['手机', 390, 844, 'reduce'], ['窄屏', 320, 568, 'reduce']]
      .filter(([name]) => !process.env.CHECK_VIEWPORT || process.env.CHECK_VIEWPORT === name);
    assert(viewports.length, 'CHECK_VIEWPORT 应为桌面、手机或窄屏');
    for (const [name, width, height, motion] of viewports) {
      try { report.results[name] = await verifyViewport(browser, name, width, height, motion); }
      catch (error) { report.results[name] = { ok: false, error: error.stack || String(error) }; }
      console.log(name, report.results[name].ok ? 'PASS' : report.results[name].error);
    }
    if (!process.env.CHECK_VIEWPORT) {
      try { report.results['无灵感'] = await verifyNoIdea(browser); }
      catch (error) { report.results['无灵感'] = { ok: false, error: error.stack || String(error) }; }
      try { report.results['刷新恢复'] = await verifyRecovery(browser); }
      catch (error) { report.results['刷新恢复'] = { ok: false, error: error.stack || String(error) }; }
      try { report.results['常规回归'] = await verifyOtherFlows(browser); }
      catch (error) { report.results['常规回归'] = { ok: false, error: error.stack || String(error) }; }
    }
    report.ok = Object.values(report.results).every(result => result.ok);
  } finally {
    await fs.writeFile(path.join(output, '结果.json'), JSON.stringify(report, null, 2));
    await browser.close();
  }
  console.log(output);
  if (!report.ok) process.exitCode = 1;
}
main().catch(error => { console.error(error); process.exitCode = 1; });
