import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: { contents: "export {RecipePresentation} from './lib/ai/recipe-presentation';", resolveDir: process.cwd() },
  bundle: true, write: false, platform: 'node', format: 'esm',
});
const { RecipePresentation } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'));

const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
class Clock {
  time = 0;
  waiting = [];
  now = () => this.time;
  sleep = (milliseconds, signal) => new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Stopped', 'AbortError'));
    const waiter = { at: this.time + milliseconds, resolve, reject, signal, abort: null };
    waiter.abort = () => {
      this.waiting = this.waiting.filter(item => item !== waiter);
      signal?.removeEventListener('abort', waiter.abort);
      reject(new DOMException('Stopped', 'AbortError'));
    };
    signal?.addEventListener('abort', waiter.abort, { once: true });
    this.waiting.push(waiter);
  });
  async advance(milliseconds) {
    const until = this.time + milliseconds;
    await flush();
    while (this.waiting.some(waiter => waiter.at <= until)) {
      const at = Math.min(...this.waiting.map(waiter => waiter.at));
      this.time = at;
      const ready = this.waiting.filter(waiter => waiter.at <= at);
      this.waiting = this.waiting.filter(waiter => waiter.at > at);
      ready.forEach(waiter => { waiter.signal?.removeEventListener('abort', waiter.abort); waiter.resolve(); });
      await flush();
    }
    this.time = until;
    await flush();
  }
}

const phases = [
  ['cards', '看看这三张牌', '女祭司 · 正位：静听与耐心。节制 · 正位：调和与适量。星星 · 逆位：选择有把握的小改变。'],
  ['idea', '听听你的想法', '今天想吃简单家常菜。'],
  ['context', '看看今天的情况', '真实日期与节气可用，城市和天气尚未取得。'],
  ['catalog', '找找合适的菜', '根据食材、时间和做法找到合格候选。'],
  ['synthesis', '综合一下', '结合本轮资料整理建议。'],
].map(([phase, title, content]) => ({ type: 'phase', phase, title, content, status: 'complete' }));
const reply = '今天主推番茄炒蛋。你想做简单家常菜，这道菜只需要十五分钟，酸甜口味也容易调整。也可以考虑鲜虾西兰花或葱油拌面，按手头食材选择就好。';

function setup() {
  const clock = new Clock();
  const abort = new AbortController();
  const phaseLog = [];
  const textLog = [];
  const choiceLog = [];
  const presentation = new RecipePresentation({
    signal: abort.signal, clock,
    onPhase(value) { phaseLog.push({ at: clock.now(), value: structuredClone(value) }); },
    onText(value) { textLog.push({ at: clock.now(), value }); },
    onChoice(count) { choiceLog.push({ at: clock.now(), count }); },
  });
  return { clock, abort, phaseLog, textLog, choiceLog, presentation };
}

test('fast completed network data remains a readable staged presentation instead of instant result', async () => {
  const state = setup();
  phases.forEach(phase => state.presentation.push(phase));
  state.presentation.push({ type: 'delta', text: reply });
  state.presentation.push({ type: 'done', reply });
  let finished = false;
  const pending = state.presentation.finish(reply).then(() => { finished = true; });
  await state.clock.advance(600);
  assert.equal(finished, false, 'network done must not immediately finish visual presentation');
  assert.equal(new Set(state.phaseLog.map(event => event.value.phase)).size, 1, 'all phases appeared in the first moment');
  await state.clock.advance(60000);
  await pending;
  const first = new Map();
  for (const event of state.phaseLog) if (!first.has(event.value.phase)) first.set(event.value.phase, event.at);
  assert.deepEqual([...first.keys()], phases.map(phase => phase.phase));
  const times = [...first.values()];
  for (let i = 1; i < times.length; i++) assert(times[i] - times[i - 1] >= 1400, 'stages need a readable interval');
  assert.equal(state.textLog.at(-1).value, reply);
  assert(new Set(state.textLog.map(event => event.value.length)).size >= 3, 'reply must grow incrementally even when upstream returns one chunk');
  assert(state.textLog.every((event, index) => !index || event.value.startsWith(state.textLog[index - 1].value)), 'streamed public text must grow without replacing earlier characters');
});

test('narration is visible before its tool row, and tool state can update without replaying a phase', async () => {
  const state = setup();
  state.presentation.push({ ...phases[0], content: '', status: 'running' });
  await state.clock.advance(350);
  state.presentation.push(phases[0]);
  const pending = state.presentation.finish('一道简单的家常菜。');
  await state.clock.advance(60000);
  await pending;
  const events = state.phaseLog.filter(event => event.value.phase === 'cards');
  const narration = events.find(event => event.value.visibleText?.length > 0);
  const tool = events.find(event => event.value.toolVisible);
  assert(narration && tool, 'narration and tool row must both be observable');
  assert(tool.at > narration.at, 'tool row must not jump out with the first narration character');
  assert.equal(events.at(-1).value.status, 'complete');
});

test('stop cancels a queued fast response and prevents later phases or text from surfacing', async () => {
  const state = setup();
  phases.forEach(phase => state.presentation.push(phase));
  state.presentation.push({ type: 'delta', text: reply });
  const pending = state.presentation.finish(reply).catch(() => undefined);
  await state.clock.advance(450);
  state.presentation.cancel();
  await flush();
  const counts = [state.phaseLog.length, state.textLog.length];
  state.presentation.push({ type: 'delta', text: '迟到内容不能再显示' });
  state.presentation.push(phases[4]);
  await state.clock.advance(60000);
  await pending;
  assert.deepEqual([state.phaseLog.length, state.textLog.length], counts);
  assert.equal(new Set(state.phaseLog.map(event => event.value.phase)).size, 1);
});

test('caller abort stops the active typewriter and a fresh run remains independent', async () => {
  const old = setup();
  old.presentation.push(phases[0]);
  const pending = old.presentation.finish(reply).catch(() => undefined);
  await old.clock.advance(250);
  old.abort.abort();
  await flush();
  const counts = [old.phaseLog.length, old.textLog.length];
  await old.clock.advance(60000);
  await pending;
  assert.deepEqual([old.phaseLog.length, old.textLog.length], counts);
  const next = setup();
  const completed = next.presentation.finish('新的补充，只属于新一轮。');
  await next.clock.advance(60000);
  await completed;
  assert.equal(next.textLog.at(-1).value, '新的补充，只属于新一轮。');
  assert.equal(next.phaseLog.length, 0);
});

test('a fast recommendation reveals selectable dishes one by one after the explanation', async () => {
  const state = setup();
  const ids = ['tomato-eggs', 'shrimp-broccoli', 'scallion-noodles'];
  phases.forEach(phase => state.presentation.push(phase));
  state.presentation.push({ type: 'delta', text: reply });
  let completedAt;
  const pending = state.presentation.finish(reply, ids).then(() => { completedAt = state.clock.now(); });
  await state.clock.advance(600);
  assert.equal(state.choiceLog.filter(event => event.count > 0).length, 0, 'cards appeared before the explanation was read');
  assert.equal(completedAt, undefined);
  await state.clock.advance(60000);
  await pending;
  const shown = state.choiceLog.filter(event => event.count > 0);
  assert.deepEqual(shown.map(event => event.count), [1, 2, 3]);
  for (let index = 1; index < shown.length; index++)
    assert(shown[index].at - shown[index - 1].at >= 650, 'result cards were mounted together');
  assert(shown[0].at >= state.textLog.at(-1).at, 'a dish appeared before its public explanation finished');
  assert(completedAt >= shown.at(-1).at, 'the run ended before the last card appeared');
});

test('stopping after the first dish cancels remaining cards even when the network is already done', async () => {
  const state = setup();
  state.presentation.push({ type: 'delta', text: '先给你一道主推，再留两个备选。' });
  const pending = state.presentation.finish('先给你一道主推，再留两个备选。', ['tomato-eggs', 'shrimp-broccoli', 'scallion-noodles'])
    .catch(() => undefined);
  for (let count = 0; count < 300 && !state.choiceLog.some(event => event.count > 0); count++) await state.clock.advance(100);
  assert.deepEqual(state.choiceLog.filter(event => event.count > 0).map(event => event.count), [1]);
  state.abort.abort();
  await flush();
  const snapshot = structuredClone(state.choiceLog);
  await state.clock.advance(60000);
  await pending;
  assert.deepEqual(state.choiceLog, snapshot, 'remaining result cards surfaced after stop');
});

test('a corrected final public reply replaces an earlier prefix without concatenating unrelated text', async () => {
  const state = setup();
  state.presentation.push({ type: 'delta', text: '之前的概述尚未核对。' });
  await state.clock.advance(110);
  assert(state.textLog.length, 'test must exercise an already displayed prefix');
  const corrected = '按已核对的菜谱条件，这几道都是可选项。';
  const pending = state.presentation.finish(corrected);
  await state.clock.advance(60000);
  await pending;
  assert.equal(state.textLog.at(-1).value, corrected);
  assert.doesNotMatch(state.textLog.at(-1).value, /之前/);
});

test('trimming final reply whitespace does not drop or duplicate the public body', async () => {
  const state = setup();
  const text = '这道菜的实际用量来自原配方。';
  state.presentation.push({ type: 'delta', text: '  ' + text + '\n' });
  await state.clock.advance(130);
  const pending = state.presentation.finish(text);
  await state.clock.advance(60000);
  await pending;
  assert.equal(state.textLog.at(-1).value, text);
});
