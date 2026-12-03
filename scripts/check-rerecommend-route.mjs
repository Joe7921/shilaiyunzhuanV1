/* One local routing regression, restored from an actual saved product session. No real model request. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:5173/');
assert(['localhost', '127.0.0.1', '[::1]'].includes(base.hostname), 'Only local previews are accepted');
const source = path.resolve(process.env.SOURCE_SESSION_FILE || 'outputs/塔罗流程验收/真实浏览器/真实续聊恢复验收/最终真实会话.json');
const saved = JSON.parse(await fs.readFile(source, 'utf8'));
assert(saved.reading?.cards?.length === 3 && saved.messages?.length, 'The source must be an actual completed three-card session');
const output = path.resolve('outputs', '推荐依据与卡片验收', '重荐路由-' + Date.now());
await fs.mkdir(output, { recursive: true });
let runtime;
try { runtime = await import('playwright'); }
catch { runtime = await import(pathToFileURL(path.join(os.homedir(), '.cache', 'codex-runtimes', 'codex-primary-runtime', 'dependencies', 'node', 'node_modules', 'playwright', 'index.js')).href); }
const { chromium } = runtime.chromium ? runtime : runtime.default;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 402, height: 874 } });
const report = { mockedAi: true, source, ok: false };
try {
  await context.addInitScript(saved => {
    sessionStorage.setItem('sl-recipe-conversation-v1', JSON.stringify(saved));
    const original = window.fetch.bind(window);
    window.__rerecommendQA = { body: null, count: 0, aborted: false };
    window.fetch = async (resource, options = {}) => {
      const url = new URL(typeof resource === 'string' ? resource : resource.url, location.href);
      if (url.pathname !== '/api/recipe-chat') return original(resource, options);
      window.__rerecommendQA.count++;
      window.__rerecommendQA.body = JSON.parse(options.body || '{}');
      const stream = new ReadableStream({ start(controller) {
        options.signal?.addEventListener('abort', () => {
          window.__rerecommendQA.aborted = true;
          try { controller.close(); } catch {}
        }, { once: true });
      } });
      return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
    };
  }, saved);
  const page = await context.newPage();
  await page.goto(base.href + '#home/chat');
  const input = page.getByRole('textbox', { name: '给菜谱助手发消息', exact: true });
  await input.waitFor({ state: 'visible' });
  assert.equal(await page.evaluate(() => window.__rerecommendQA.count), 0, 'session restore resent a request');
  const prompt = '重新推荐几道清淡的汤';
  await input.fill(prompt);
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await page.waitForFunction(() => window.__rerecommendQA.body !== null);
  const request = await page.evaluate(() => window.__rerecommendQA.body);
  assert.equal(request.recommend, true, 'explicit re-recommendation fell through to unstructured ordinary chat');
  assert.equal(request.messages.at(-1).content, prompt);
  assert.deepEqual(request.reading.cards, saved.reading.cards, 're-recommendation redrew the cards');
  await page.getByRole('button', { name: /停止推荐|停止生成/ }).click();
  await input.waitFor({ state: 'visible' });
  assert.equal(await page.evaluate(() => window.__rerecommendQA.aborted), true);
  assert.equal(await page.evaluate(() => window.__rerecommendQA.count), 1);
  await page.screenshot({ path: path.join(output, '重新推荐后停止.png'), fullPage: false });
  Object.assign(report, { ok: true, requestCount: 1, prompt, recommend: request.recommend, threeCardsPreserved: true, aborted: true });
} catch (error) { report.error = error.stack || String(error); throw error; }
finally {
  await fs.writeFile(path.join(output, '结果.json'), JSON.stringify(report, null, 2));
  await context.close(); await browser.close(); console.log(output);
}
