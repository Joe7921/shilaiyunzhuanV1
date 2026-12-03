const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

const sections = ['#home', '#recipes', '#explore', '#book'];
const routes = [
  ['recipes', 'recipes', '.recipe-directory'], ['explore', 'explore', '.food-directory'],
  ['book', 'book', '.food-notebook'], ['home/chat', 'home', '.kchat'],
  ['home/ritual/cards', 'home', '.rr-page'], ['home/ritual/zodiac', 'home', '.rr-page'],
  ['season', 'recipes', '.recipe-directory'], ['calendar', 'recipes', '.calendar-directory'],
  ['blindbox', 'explore', '.box-page'], ['dessert', 'explore', '.box-page'],
  ...['mood', 'wheel', 'match', 'card'].map(tab => ['table/' + tab, 'explore', '.table-page']),
  ...['pantry', 'diet', 'party', 'saving', 'wish', 'seasonal', 'coach', 'pitfalls'].map(tab =>
    ['planner/' + tab, 'explore', '[data-tool="' + tab + '"]']),
  ['magic', 'explore', '.magic-room'], ['scenery', 'explore', '.scenery-page'],
  ['reading', 'book', '.mr-page'], ['community', 'book', '.notebook-feed'],
];
const captured = new Set(['home/chat', 'home/ritual/cards', 'home/ritual/zodiac', 'planner/pantry',
  'planner/wish', 'table/wheel', 'magic', 'reading', 'community', 'scenery']);
const viewports = [['桌面', 1440, 900], ['手机', 390, 844], ['窄屏', 320, 568]];

function playwright() {
  let modulePath;
  try {
    modulePath = require.resolve('playwright');
  } catch {
    modulePath = require.resolve(path.join(os.homedir(), '.cache', 'codex-runtimes',
      'codex-primary-runtime', 'dependencies', 'node', 'node_modules', 'playwright'));
  }
  return require(modulePath);
}

function argumentsForCheck() {
  const [address, folder, ...extra] = process.argv.slice(2);
  assert(address && folder && !extra.length,
    '用法: node scripts/check-integration-scenes.cjs <本地预览地址> <全新报告目录>');
  const url = new URL(address);
  assert(['http:', 'https:'].includes(url.protocol) &&
    ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
    !url.username && !url.password && !url.search && !url.hash && url.pathname === '/',
    '请使用本地预览的根地址，例如 http://127.0.0.1:8790/');
  return {url, output: path.resolve(folder)};
}

const button = (page, name) => page.getByRole('button', {name, exact: true});
const idea = page => page.getByRole('textbox', {name: '你的菜谱灵感', exact: true});
const composer = page => page.getByRole('textbox', {name: '给菜谱助手发消息', exact: true});
const frames = page => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
const atHash = (page, route) => page.waitForFunction(id => location.hash === '#' + id, route);

async function navigate(page, route, selector) {
  await page.evaluate(id => { location.hash = id; }, route);
  await atHash(page, route);
  await page.locator(selector).waitFor();
  await frames(page);
}

async function screenshot(page, output, name) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({path: path.join(output, name + '.png'), animations: 'disabled'});
}

async function frame(page) {
  return page.evaluate(() => {
    const rect = element => {
      const {x, y, width, height} = element.getBoundingClientRect();
      return [x, y, width, height];
    };
    const hit = element => {
      const {x, y, width, height} = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(x + width / 2, y + height * .55));
    };
    const nav = [...document.querySelectorAll('#bottomBar a')];
    const castle = document.querySelector('.quiet-kitchen');
    const content = document.querySelector('#scene-page-content');
    return {
      background: getComputedStyle(document.querySelector('.q-land')).backgroundImage,
      castle: castle && rect(castle),
      logo: document.querySelector('.kh-brand img').getAttribute('src'),
      table: rect(document.querySelector('.worktable')),
      nav: nav.map(link => link.getAttribute('href')),
      active: nav.filter(link => link.getAttribute('aria-current') === 'page').map(link => link.getAttribute('href')),
      hits: nav.map(hit),
      navCount: [...document.querySelectorAll('nav[aria-label="主导航"]')].filter(el => rect(el)[3] > 0).length,
      overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth),
      content: content && rect(content),
      broken: [...document.images].filter(img => img.getAttribute('src') && img.complete && !img.naturalWidth)
        .map(img => img.getAttribute('src')),
    };
  });
}

function checkScene(state, home, section) {
  assert(state.castle && state.castle[2] > 0 && state.castle[3] > 0, '缺少城堡背景');
  assert.equal(state.background, home.background, '窗外背景发生变化');
  assert.equal(state.logo, home.logo, '品牌图像发生变化');
  assert.deepEqual(state.table, home.table, '桌面位置发生变化');
  assert.deepEqual(state.nav, sections);
  assert.deepEqual(state.active, ['#' + section]);
  assert.deepEqual(state.hits, [true, true, true, true], '主导航点击区域被遮挡');
  assert.equal(state.navCount, 1);
  assert.equal(state.overflow, 0, '出现横向溢出');
  assert.deepEqual(state.broken, []);
}

async function lastControl(page) {
  const controls = page.locator('#scene-page-content :is(button:enabled,a[href],input:enabled,textarea:enabled,summary,select:enabled)')
    .filter({visible: true});
  if (await controls.count() === 0) return null;
  const last = controls.last();
  await last.evaluate(el => el.scrollIntoView({block: 'center', behavior: 'instant'}));
  await frames(page);
  const result = await last.evaluate(el => {
    const {x, y, width, height, bottom} = el.getBoundingClientRect();
    return {
      label: (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 70),
      hit: el.contains(document.elementFromPoint(x + width / 2, y + height / 2)),
      bottom, tableTop: document.querySelector('#bottomBar').getBoundingClientRect().top,
    };
  });
  assert(result.hit, '末尾控件被遮挡 ' + JSON.stringify(result));
  return result;
}

async function runCase(page, output, name, result, key, action) {
  try {
    result[key] = {ok: true, ...await action()};
  } catch (error) {
    result[key] = {ok: false, url: page.url(), error: error.stack || String(error)};
    console.error(name, key, error.message);
    await screenshot(page, output, name + '-失败-' + key.replaceAll('/', '-')).catch(() => {});
  }
}

async function openHome(page, url) {
  await page.goto(url.href + '#home', {waitUntil: 'domcontentloaded'});
  await idea(page).waitFor();
  await page.locator('#bottomBar img').last().waitFor();
  await page.evaluate(() => document.fonts.ready);
  await frames(page);
}

async function sweep(page, output, name, home, result) {
  for (const [route, section, selector] of routes) {
    await runCase(page, output, name, result, route, async () => {
      await navigate(page, route, selector);
      const initial = await frame(page);
      checkScene(initial, home, section);
      if (captured.has(route)) await screenshot(page, output, name + '-' + route.replaceAll('/', '-'));
      const end = await lastControl(page);
      checkScene(await frame(page), home, section);
      return {active: initial.active, end};
    });
  }
}

function replyTo(number) {
  if (number === 1) return '# 番茄鸡蛋饭\n\n' + Array.from({length: 14},
    (_, i) => (i + 1) + '. 把食材处理好，再放入锅中翻炒。').join('\n');
  return '场景验证回复 ' + number + '，请按当前人数准备食材。';
}

async function watchRecipeRequests(page) {
  const requests = [];
  await page.route('**/api/recipe-chat', async route => {
    requests.push(route.request().postDataJSON());
    await route.fulfill({json: {reply: replyTo(requests.length)}});
  });
  return requests;
}

async function directChat(page, output, name, home) {
  const requests = await watchRecipeRequests(page);
  const prompt = '有番茄和鸡蛋，给我一人份的晚饭。';
  const followup = '请改成两人份';
  await idea(page).fill(prompt);
  await idea(page).press('Enter');
  await atHash(page, 'home/chat');
  await page.locator('.kchat-assistant').first().waitFor();
  assert.equal(requests[0].reading, null);
  assert.deepEqual(requests[0].messages, [{role: 'user', content: prompt}]);
  await composer(page).fill(followup);
  await button(page, '发送').click();
  await page.getByText(replyTo(2), {exact: true}).waitFor();
  assert.equal(requests.length, 2);
  assert.equal(requests[1].reading, null);
  assert.deepEqual(requests[1].messages, [...requests[0].messages,
    {role: 'assistant', content: replyTo(1)}, {role: 'user', content: followup}]);
  const input = await composer(page).evaluate(el => {
    const b = el.getBoundingClientRect();
    return {hit: el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)),
      bottom: b.bottom, tableTop: document.querySelector('#bottomBar').getBoundingClientRect().top};
  });
  assert(input.hit && input.bottom <= input.tableTop, JSON.stringify(input));
  checkScene(await frame(page), home, 'home');
  await screenshot(page, output, name + '-对话续问');
  await button(page, '新对话').click();
  await atHash(page, 'home');
  await idea(page).waitFor();
  assert.equal(await idea(page).inputValue(), '');
  return {requests: requests.length, input};
}

async function guidedChat(page, output, name, home, mode) {
  const requests = await watchRecipeRequests(page);
  const cards = mode === 'cards';
  const prompt = cards ? '我今天想喝点暖胃的汤' : '今天想吃点家常菜';
  const route = 'home/ritual/' + mode;
  await idea(page).fill(prompt);
  await page.getByRole('button', {name: /^选择占卜模式，当前/}).click();
  await page.getByRole('menuitemradio', {name: cards ? '抽食签' : '星座食占', exact: true}).click();
  await button(page, '发送').click();
  await atHash(page, route);
  await button(page, '返回输入框').click();
  await idea(page).waitFor();
  assert.equal(await idea(page).inputValue(), prompt);
  await button(page, '发送').click();
  await atHash(page, route);
  if (cards) await button(page, '翻开麦穗食签').click();
  else {
    await button(page, '双鱼座').click();
    await button(page, '解读星盘').click();
  }
  const title = page.locator('.rr-reveal-copy h1');
  await title.waitFor();
  const dish = (await title.innerText()).trim();
  assert(dish, '占卜结果缺少菜名');
  checkScene(await frame(page), home, 'home');
  await screenshot(page, output, name + '-' + mode + '-占卜结果');
  assert.equal(requests.length, 0, '用户确认之前不应请求模型');
  await button(page, '把这道灵感做成菜谱').click();
  await atHash(page, 'home/chat');
  await page.locator('.kchat-assistant').first().waitFor();
  assert.equal(requests.length, 1);
  const first = requests[0];
  assert.deepEqual(first.messages, [{role: 'user', content: prompt}]);
  assert.equal(first.reading.mode, mode);
  assert.equal(first.reading.inspiration, prompt);
  assert(first.reading.recipeId && first.reading.title && first.reading.meaning);
  const reference = page.locator('.kchat-reading');
  await reference.locator('summary').first().click();
  await reference.getByText('查看这次占卜的参考菜谱 · ' + dish, {exact: true}).waitFor();
  const followup = '请按四人份再写一遍。';
  await composer(page).fill(followup);
  await button(page, '发送').click();
  await page.getByText(replyTo(2), {exact: true}).waitFor();
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[1].reading, first.reading);
  assert.deepEqual(requests[1].messages, [...first.messages,
    {role: 'assistant', content: replyTo(1)}, {role: 'user', content: followup}]);
  checkScene(await frame(page), home, 'home');
  return {dish, recipeId: first.reading.recipeId, inspiration: first.reading.inspiration, requests: requests.length};
}

async function oldInteractions(page, output, name, home) {
  await navigate(page, 'blindbox', '.box-page');
  await button(page, '拆开美食盲盒').click();
  await button(page, '查看完整做法').click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor();
  assert(await dialog.evaluate(node => node.open), '应打开原生菜谱弹窗');
  await screenshot(page, output, name + '-盲盒菜谱弹窗');
  await dialog.getByRole('button', {name: '关闭弹窗', exact: true}).click();
  await button(page, '返回探索').click();
  await atHash(page, 'explore/solo');
  await page.locator('.food-directory').waitFor();
  checkScene(await frame(page), home, 'explore');

  await navigate(page, 'planner/pantry', '[data-tool="pantry"]');
  await button(page, '返回探索').click();
  await atHash(page, 'explore/kitchen');
  await page.locator('.food-directory').waitFor();
  await page.goBack();
  await atHash(page, 'planner/pantry');
  await page.locator('[data-tool="pantry"]').waitFor();
  checkScene(await frame(page), home, 'explore');
  await page.goForward();
  await atHash(page, 'explore/kitchen');
  await page.locator('.food-directory').waitFor();

  await page.getByRole('link', {name: '和朋友玩', exact: true}).click();
  await page.getByRole('button', {name: /^好友投票/}).click();
  await dialog.waitFor();
  await dialog.getByRole('heading', {name: '让饭搭子来决定', exact: true}).waitFor();
  await dialog.getByRole('button', {name: '关闭弹窗', exact: true}).click();
  await page.locator('#bottomBar a[href="#book"]').click();
  await button(page, '小饭圈').click();
  await atHash(page, 'community');
  await page.locator('.notebook-feed').waitFor();
  await button(page, '返回饭本').click();
  await atHash(page, 'book');
  await page.locator('.food-notebook').waitFor();

  await page.getByRole('button', {name: /切换季节/}).click();
  await page.getByRole('menuitemradio', {name: '冬雪', exact: true}).click();
  const winter = (await frame(page)).background;
  assert.notEqual(winter, home.background);
  for (const [route, selector] of [['home/chat', '.kchat'], ['home/ritual/zodiac', '.rr-page'],
    ['calendar', '.calendar-directory'], ['magic', '.magic-room'], ['reading', '.mr-page']]) {
    await navigate(page, route, selector);
    assert.equal((await frame(page)).background, winter, route + ' 应沿用选定的季节');
  }
  return {blindboxModal: true, backForward: true, pollModal: true, communityReturn: true, seasonShared: true};
}

async function checkViewport(browser, url, output, name, width, height, report) {
  const context = await browser.newContext({viewport: {width, height}, screen: {width, height},
    deviceScaleFactor: 1, isMobile: width < 700, hasTouch: width < 700,
    reducedMotion: 'reduce', locale: 'zh-CN', timezoneId: 'Asia/Hong_Kong', serviceWorkers: 'block'});
  const result = report.results[name] = {routes: {}, interactions: {}, errors: []};
  context.on('page', page => {
    page.setDefaultTimeout(12000);
    page.on('pageerror', e => result.errors.push(e.message));
  });
  try {
    const page = await context.newPage();
    await openHome(page, url);
    const home = result.baseline = await frame(page);
    checkScene(home, home, 'home');
    assert(home.background && home.background !== 'none' && home.logo, '首页场景基准缺失');
    await screenshot(page, output, name + '-首页');
    await sweep(page, output, name, home, result.routes);
    await page.close();

    const cases = [
      ['普通对话', p => directChat(p, output, name, home)],
      ['食签带原问题', p => guidedChat(p, output, name, home, 'cards')],
      ['星座带原问题', p => guidedChat(p, output, name, home, 'zodiac')],
      ['弹窗社交和导航', p => oldInteractions(p, output, name, home)],
    ];
    for (const [key, action] of cases) {
      const fresh = await context.newPage();
      try {
        await runCase(fresh, output, name, result.interactions, key, async () => {
          await openHome(fresh, url);
          return action(fresh);
        });
      } finally { await fresh.close(); }
    }
  } catch (error) {
    result.errors.push(error.stack || String(error));
  } finally {
    await context.close();
  }
  const outcomes = [...Object.values(result.routes), ...Object.values(result.interactions)];
  result.ok = outcomes.length === routes.length + 4 && outcomes.every(item => item.ok) && !result.errors.length;
  console.log(name, outcomes.filter(item => item.ok).length + '/' + (routes.length + 4), 'JS或启动错误', result.errors.length);
}

async function saveReport(output, report) {
  const target = path.join(output, '结果.json');
  const temporary = target + '.tmp';
  await fs.writeFile(temporary, JSON.stringify(report, null, 2), {flush: true});
  await fs.rename(temporary, target);
}

async function closeBrowser(browser) {
  const deadlineMs = 20000;
  const started = Date.now();
  let timer;
  try {
    const status = await Promise.race([
      browser.close().then(() => 'closed'),
      new Promise(resolve => { timer = setTimeout(() => resolve('timed-out'), deadlineMs); }),
    ]);
    return {status, elapsedMs: Date.now() - started, deadlineMs};
  } catch (error) {
    return {status: 'failed', elapsedMs: Date.now() - started, error: error.stack || String(error)};
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const {url, output} = argumentsForCheck();
  const {chromium} = playwright();
  await fs.mkdir(path.dirname(output), {recursive: true});
  await fs.mkdir(output); // Atomic reservation. Refuse existing folders, including old screenshot runs.
  const executablePath = path.join(process.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe');
  const report = {origin: url.origin, mockedAi: true, executablePath, results: {}, checksOk: false,
    cleanup: {status: 'not-started'}, ok: false};
  let browser;
  try {
    browser = await chromium.launch({executablePath, headless: true,
      args: ['--no-first-run', '--disable-extensions', '--disable-background-networking']});
    for (const [name, width, height] of viewports) {
      await checkViewport(browser, url, output, name, width, height, report);
    }
    report.checksOk = viewports.every(([name]) => report.results[name]?.ok);
  } catch (error) {
    report.error = error.stack || String(error);
    console.error(error);
  }
  report.cleanup = {status: browser ? 'pending' : 'not-started'};
  try {
    // Keep the complete scene evidence on disk before asking Chrome to close.
    await saveReport(output, report);
  } catch (error) {
    report.checkpointError = error.stack || String(error);
    console.error(error);
  } finally {
    if (browser) report.cleanup = await closeBrowser(browser);
  }
  const closeFailed = report.cleanup.status === 'timed-out' || report.cleanup.status === 'failed';
  report.ok = report.checksOk && !report.checkpointError && report.cleanup.status === 'closed';
  try {
    await saveReport(output, report);
  } finally {
    if (closeFailed) {
      console.error('浏览器清理未正常完成', report.cleanup);
      // An unresolved Playwright pipe can otherwise keep this verifier alive indefinitely.
      process.exit(1);
    }
  }
  if (!report.ok) process.exitCode = 1;
}

main().catch(error => { console.error(error); process.exitCode = 1; });
