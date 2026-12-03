import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';

const client = await build({
  stdin: { contents: "export {streamAiTask, RecipeSignInRequired} from './lib/ai/tasks'; export {sseData} from './lib/ai/sse';", resolveDir: process.cwd() },
  bundle: true, write: false, platform: 'node', format: 'esm',
});
const { streamAiTask, RecipeSignInRequired, sseData } = await import(
  'data:text/javascript;base64,' + Buffer.from(client.outputFiles[0].text).toString('base64'));
const encoder = new TextEncoder();
const frame = event => 'data: ' + JSON.stringify(event) + '\r\n\r\n';
function byteStream(content, size = 3, onCancel = () => {}) {
  const bytes = encoder.encode(content);
  let offset = 0;
  return new ReadableStream({
    pull(controller) {
      if (offset >= bytes.length) return controller.close();
      controller.enqueue(bytes.slice(offset, offset += size));
    },
    cancel: onCancel,
  });
}
const draws = [
  { id: 'major-00', orientation: 'upright' },
  { id: 'major-01', orientation: 'reversed' },
  { id: 'major-02', orientation: 'upright' },
];
const input = {
  messages: [{ role: 'user', content: '今晚想吃一点家常菜' }],
  preferences: { vegetarian: false, excluded: [], avoid: [], tastes: [], maxTime: 0 },
  recommend: true,
  reading: { mode: 'cards', deckId: 'rws-78', title: '三张牌', meaning: 'CLIENT MEANING', inspiration: '今晚想吃一点家常菜', cards: draws },
};
const recommendations = { primary: 'tomato-eggs', candidates: ['shrimp-broccoli'],
  reasons: { 'tomato-eggs': '酸甜家常，十五分钟可完成。', 'shrimp-broccoli': '鲜甜配蔬菜。' } };

test('SSE decoding preserves split UTF-8, CRLF frames, multiline data and comments', async () => {
  const content = ': heartbeat\r\n\r\nevent: unused\r\ndata: 第一行😺\r\ndata: 第二行\r\n\r\ndata: 尾帧\r\n\r\n';
  const result = [];
  for await (const data of sseData(byteStream(content, 1))) result.push(data);
  assert.deepEqual(result, ['第一行😺\n第二行', '尾帧']);
});

test('stream task uses the unified endpoint and emits real phases, deltas and validated completion', async t => {
  const events = [
    { type: 'phase', phase: 'cards', title: '看看三张牌', content: '愚者、魔术师、女祭司', status: 'complete' },
    { type: 'phase', phase: 'synthesis', title: '综合一下', content: '结合家常菜方向', status: 'running' },
    { type: 'delta', text: '今天推荐😺' },
    { type: 'delta', text: '番茄炒蛋。' },
    { type: 'done', reply: '今天推荐😺番茄炒蛋。', recommendations },
  ];
  let request;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    request = { url, headers: new Headers(options.headers), body: JSON.parse(options.body) };
    return new Response(byteStream(events.map(frame).join(''), 2), { headers: { 'Content-Type': 'text/event-stream' } });
  });
  const received = [];
  const result = await streamAiTask('recipe.chat', input, { onEvent: event => received.push(event) });
  assert.equal(request.url, '/api/recipe-chat');
  assert.equal(request.headers.get('accept'), 'text/event-stream');
  assert.equal(request.body.recommend, true);
  assert.deepEqual(request.body.reading.cards, draws);
  assert.equal(request.body.reading.inspiration, input.reading.inspiration);
  assert.deepEqual(received, events);
  assert.deepEqual(result, { reply: events.at(-1).reply, recommendations });
});

test('stream task rejects truncated streams, error events and malformed completion instead of synthetic success', async t => {
  const scenarios = [
    [frame({ type: 'delta', text: '尚未完成' }), /中途断开|完整/],
    [frame({ type: 'error', message: '模型服务暂时繁忙', code: 'rate_limited' }), /模型服务暂时繁忙/],
    [frame({ type: 'done', reply: '说明', recommendations: { primary: 'x', candidates: [], reasons: null } }), /格式/],
    ['data: {broken}\n\n', /格式/],
  ];
  for (const [body, error] of scenarios) {
    const fetchMock = t.mock.method(globalThis, 'fetch', async () => new Response(byteStream(body), { headers: { 'Content-Type': 'text/event-stream' } }));
    await assert.rejects(streamAiTask('recipe.chat', input, { onEvent() {} }), error);
    fetchMock.mock.restore();
  }
});

test('stream task preserves authentication errors and refuses non-SSE transport', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'login' }, { status: 401 }));
  await assert.rejects(streamAiTask('recipe.chat', input, { onEvent() {} }), RecipeSignInRequired);
  mock.mock.mockImplementation(async () => Response.json({ reply: 'unexpected transport' }));
  await assert.rejects(streamAiTask('recipe.chat', input, { onEvent() {} }), /流式回复/);
});

test('aborting a running stream cancels its reader and suppresses later events', async t => {
  let cancelled = false;
  let controller;
  const abort = new AbortController();
  const received = [];
  const stream = new ReadableStream({ start(value) { controller = value; }, cancel() { cancelled = true; } });
  t.mock.method(globalThis, 'fetch', async () => new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } }));
  const pending = streamAiTask('recipe.chat', input, { signal: abort.signal, onEvent(event) { received.push(event); } });
  await new Promise(resolve => setImmediate(resolve));
  controller.enqueue(encoder.encode(frame({ type: 'delta', text: '已显示的内容' })));
  await new Promise(resolve => setImmediate(resolve));
  abort.abort();
  await assert.rejects(pending, error => error.name === 'AbortError');
  assert.equal(cancelled, true);
  assert.deepEqual(received, [{ type: 'delta', text: '已显示的内容' }]);
  await assert.rejects(streamAiTask('recipe.chat', input, { signal: abort.signal, onEvent() {} }), error => error.name === 'AbortError');
});

test('long conversation trimming keeps complete message pairs, the latest supplement and independent three-card context', async t => {
  let sent;
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    sent = JSON.parse(options.body);
    return new Response(frame({ type: 'done', reply: '已收到补充' }), { headers: { 'Content-Type': 'text/event-stream' } });
  });
  const messages = [];
  for (let index = 0; index < 14; index++) messages.push(
    { role: 'user', content: '更早的问题' + '菜'.repeat(500) },
    { role: 'assistant', content: '更早的回答' + '饭'.repeat(500) });
  messages.push({ role: 'user', content: '最新补充：改成两人份' });
  await streamAiTask('recipe.chat', { ...input, messages, recipeIds: ['tomato-eggs', 'shrimp-broccoli'] }, { onEvent() {} });
  assert.ok(sent.messages.length < messages.length);
  assert.equal(sent.messages.length % 2, 1);
  assert.ok(sent.messages.every((message, index) => message.role === (index % 2 ? 'assistant' : 'user')));
  assert.equal(sent.messages.at(-1).content, '最新补充：改成两人份');
  assert.deepEqual(sent.reading.cards, draws);
  assert.deepEqual(sent.recipeIds, ['tomato-eggs', 'shrimp-broccoli']);
  assert.equal(sent.reading.inspiration, input.reading.inspiration);
  assert.ok(encoder.encode(JSON.stringify(sent)).byteLength <= 30000);
});

const serverBundle = await build({
  stdin: { contents: "import {POST} from './app/api/recipe-chat/route'; export default {fetch: POST};", resolveDir: process.cwd() },
  bundle: true, write: false, platform: 'browser', format: 'esm', external: ['cloudflare:workers'],
  define: { 'import.meta.env.DEV': 'false' },
});
const worker = { modules: true, script: serverBundle.outputFiles[0].text, compatibilityDate: '2026-05-15' };
const bindings = {
  AI_PROVIDERS: JSON.stringify({ test: { baseURL: 'https://model.example/v1', apiKeyEnv: 'TEST_AI_KEY' } }),
  AI_ROUTES: JSON.stringify({ 'recipe.chat': { provider: 'test', model: 'test/catalog-model' } }),
  TEST_AI_KEY: 'test-secret-only',
};
function post(mf, body = input, headers = {}) {
  return mf.dispatchFetch('https://kitchen.example/api/recipe-chat', {
    method: 'POST', headers: { 'content-type': 'application/json', accept: 'text/event-stream', 'oai-authenticated-user-id': 'test-user', ...headers },
    body: JSON.stringify(body),
  });
}
async function serverEvents(response) {
  assert.match(response.headers.get('content-type') || '', /text\/event-stream/);
  return (await response.text()).split(/\r?\n\r?\n/).filter(Boolean).map(block => {
    const data = block.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
    return data ? JSON.parse(data) : null;
  }).filter(Boolean);
}

test('SSE endpoint validates authentication and three-card identities before a provider request', async t => {
  let called = 0;
  const mf = new Miniflare({ ...worker, bindings, outboundService: () => { called++; return Response.json({}); } });
  t.after(() => mf.dispose());
  assert.equal((await post(mf, input, { 'oai-authenticated-user-id': '' })).status, 401);
  assert.equal((await post(mf, input, { origin: 'https://other.example' })).status, 403);
  for (const cards of [draws.slice(0, 2), [draws[0], draws[0], draws[2]],
    [draws[0], draws[1], { id: 'unknown', orientation: 'upright' }],
    [draws[0], draws[1], { id: 'major-02', orientation: 'sideways' }]]) {
    assert.equal((await post(mf, { ...input, reading: { ...input.reading, cards } })).status, 400);
  }
  assert.equal(called, 0);
});

function planForModel(body) {
  const content = body.messages[1].content;
  const prefix = '应用提供的本轮推荐资料：';
  assert.ok(content.startsWith(prefix));
  const data = JSON.parse(content.slice(prefix.length, content.indexOf('\n\n')));
  const catalog = data.合格菜谱;
  assert.ok(catalog.length > 1);
  assert(data.推荐计划?.primary && data.推荐计划.proofs, 'server must provide a factual plan rather than ask the model to choose arbitrary IDs');
  return data.推荐计划;
}
function fixtureForModel(body) {
  planForModel(body);
  return { reply: '先按你的方向和饮食条件筛选，再用能对应菜谱事实的牌面提示辅助比较😺。各道的匹配条件和实际差异会放在卡片里；同样适合时，没有唯一正确的选择。' };
}
function providerStream(content, { complete = true, finish = 'stop', reasoning = false } = {}) {
  let body = reasoning ? frame({ choices: [{ delta: { reasoning_content: 'PRIVATE_REASONING_MUST_NOT_LEAK' } }] }) : '';
  for (let offset = 0; offset < content.length; offset += 11)
    body += frame({ choices: [{ delta: { content: content.slice(offset, offset + 11) } }] });
  if (complete) body += frame({ choices: [{ delta: {}, finish_reason: finish }] }) + 'data: [DONE]\n\n';
  return new Response(byteStream(body, 2), { headers: { 'Content-Type': 'text/event-stream' } });
}

test('recommendation SSE reconstructs cards, reports five genuine stages and returns catalog-bound primary plus candidates', async t => {
  const calls = [];
  let expected;
  let expectedPlan;
  const mf = new Miniflare({ ...worker, bindings, outboundService: async request => {
    const body = await request.json();
    calls.push({ url: request.url, body });
    expected = fixtureForModel(body);
    expectedPlan = planForModel(body);
    return providerStream(JSON.stringify(expected), { reasoning: true });
  } });
  t.after(() => mf.dispose());
  const events = await serverEvents(await post(mf));
  const complete = events.filter(event => event.type === 'phase' && event.status === 'complete');
  assert.deepEqual(complete.map(event => event.phase), ['cards', 'idea', 'context', 'catalog', 'synthesis']);
  assert.ok(events.some(event => event.type === 'phase' && event.phase === 'synthesis' && event.status === 'running'));
  assert.match(complete[0].content, /愚者.*正位.*魔术师.*逆位.*女祭司/s);
  assert.match(complete[1].content, new RegExp(input.reading.inspiration));
  assert.match(complete[2].content, /UTC\+8/);
  assert.match(complete[2].content, /天气.*尚未取得/);
  const done = events.at(-1);
  assert.equal(done.type, 'done');
  assert.deepEqual(done, { type: 'done', reply: expected.reply, recommendations: expectedPlan });
  assert(Object.values(done.recommendations.proofs).every(proof => proof.comparison && Array.isArray(proof.matched)));
  assert.equal(events.filter(event => event.type === 'delta').map(event => event.text).join(''), expected.reply);
  assert.doesNotMatch(JSON.stringify(events), /CLIENT MEANING|PRIVATE_REASONING|test-secret-only/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://model.example/v1/chat/completions');
  assert.equal(calls[0].body.stream, true);
  assert.equal(calls[0].body.model, 'test/catalog-model');
  assert.doesNotMatch(JSON.stringify(calls[0].body.messages), /CLIENT MEANING/);
});

test('non-streaming upstream and JSON callers remain compatible through the same configured capability', async t => {
  const calls = [];
  const mf = new Miniflare({ ...worker, bindings, outboundService: async request => {
    const body = await request.json(); calls.push(body);
    return Response.json({ choices: [{ message: { content: JSON.stringify(fixtureForModel(body)) } }] });
  } });
  t.after(() => mf.dispose());
  const events = await serverEvents(await post(mf));
  assert.equal(events.at(-1).type, 'done');
  assert.equal(events.filter(event => event.type === 'delta').length, 1, 'JSON fallback must not fake per-word token generation');
  const jsonResponse = await post(mf, input, { accept: 'application/json' });
  assert.equal(jsonResponse.status, 200);
  const result = await jsonResponse.json();
  assert.ok(result.reply && result.recommendations.primary && result.recommendations.candidates.length);
  assert.deepEqual(calls.map(call => call.stream), [true, false]);
});

test('a plain-text overview reaches public presentation with the canonical dish proof after validation', async t => {
  const text = '几道汤都符合这次的方向，主推只是一个起点；每张卡会说明实际用料、用时和与其他选择的差异。';
  let planned;
  const mf = new Miniflare({ ...worker, bindings, outboundService: async request => {
    planned = planForModel(await request.json());
    return providerStream(text, { reasoning: true });
  } });
  t.after(() => mf.dispose());
  const events = await serverEvents(await post(mf));
  assert.equal(events.at(-1).type, 'done');
  assert.equal(events.at(-1).reply, text);
  assert.deepEqual(events.at(-1).recommendations, planned);
  const deltas = events.filter(event => event.type === 'delta');
  assert(deltas.length >= 1, 'validated plain text never reached the presentation layer');
  assert.equal(deltas.map(event => event.text).join(''), text);
  assert.doesNotMatch(JSON.stringify(events), /PRIVATE_REASONING/);
});

test('unsupported model overview text never leaks through public deltas before the checked fallback', async t => {
  const raw = '今天小雪，天气很冷，所以只有这道菜才最合适。';
  let planned;
  const mf = new Miniflare({ ...worker, bindings, outboundService: async request => {
    planned = planForModel(await request.json());
    return providerStream(JSON.stringify({ reply: raw }));
  } });
  t.after(() => mf.dispose());
  const events = await serverEvents(await post(mf));
  const done = events.at(-1);
  assert.equal(done.type, 'done');
  assert.equal(done.reply, planned.selectionSummary);
  const publicText = events.filter(event => event.type === 'delta').map(event => event.text).join('');
  assert.equal(publicText, done.reply);
  assert.doesNotMatch(publicText, /天气很冷|只有这道菜/);
  assert.equal(done.originalReply, undefined);
  assert.equal(done.usedFallback, undefined);
});

test('invented, reordered or noncanonical model choices cannot replace the server recommendation plan', async t => {
  for (const corrupt of [
    result => ({ ...result, primary: 'invented-dish-not-in-catalog' }),
    result => ({ ...result, candidates: [result.primary] }),
    result => ({ ...result, candidates: [] }),
    result => ({ ...result, primary: result.candidates[0], candidates: [result.primary, ...result.candidates.slice(1)] }),
  ]) {
    const mf = new Miniflare({ ...worker, bindings, outboundService: async request => {
      const body = await request.json();
      const content = JSON.stringify(corrupt({ ...planForModel(body), ...fixtureForModel(body) }));
      return providerStream(content);
    } });
    t.after(() => mf.dispose());
    const events = await serverEvents(await post(mf));
    assert.equal(events.at(-1).type, 'error');
    assert.ok(!events.some(event => event.type === 'done'));
    assert.ok(!events.some(event => event.type === 'phase' && event.phase === 'synthesis' && event.status === 'complete'));
  }
});

test('model-written reasons do not override the factual proof and comparison returned to the user', async t => {
  let planned;
  const mf = new Miniflare({ ...worker, bindings, outboundService: async request => {
    const body = await request.json(); planned = planForModel(body);
    const fabricated = Object.fromEntries([planned.primary, ...planned.candidates].map(id => [id, '天气零下20度，所以必须吃这道菜。']));
    return providerStream(JSON.stringify({ ...planned, ...fixtureForModel(body), reasons: fabricated }));
  } });
  t.after(() => mf.dispose());
  const events = await serverEvents(await post(mf));
  assert.equal(events.at(-1).type, 'done');
  assert.deepEqual(events.at(-1).recommendations, planned);
  assert.doesNotMatch(JSON.stringify(events.at(-1).recommendations), /零下20/);
});

test('truncated or token-limited upstream streams and missing model configuration cannot become completed replies', async t => {
  for (const options of [{ complete: false }, { finish: 'length' }]) {
    const mf = new Miniflare({ ...worker, bindings, outboundService: async request =>
      providerStream(JSON.stringify(fixtureForModel(await request.json())), options) });
    t.after(() => mf.dispose());
    const events = await serverEvents(await post(mf));
    assert.equal(events.at(-1).type, 'error');
    assert.ok(!events.some(event => event.type === 'done'));
  }
  const missing = new Miniflare(worker);
  t.after(() => missing.dispose());
  const events = await serverEvents(await post(missing));
  assert.equal(events.at(-1).type, 'error');
  assert.equal(events.at(-1).code, 'not_configured');
});

test('recommendation candidates respect allergies and a new direction while retaining the original inspiration', async t => {
  let catalog;
  const body = { ...input, messages: [{ role: 'user', content: '改为想喝点汤，二十分钟内' }],
    preferences: { ...input.preferences, excluded: ['蛋', '奶'], maxTime: 20 } };
  const mf = new Miniflare({ ...worker, bindings, outboundService: async request => {
    const data = await request.json();
    const content = data.messages[1].content;
    catalog = JSON.parse(content.slice('应用提供的本轮推荐资料：'.length, content.indexOf('\n\n'))).合格菜谱;
    return providerStream(JSON.stringify(fixtureForModel(data)));
  } });
  t.after(() => mf.dispose());
  const events = await serverEvents(await post(mf, body));
  assert.equal(events.at(-1).type, 'done');
  assert.ok(catalog.every(dish => dish.time <= 20 && /汤|羹/.test(dish.category)));
  const idea = events.find(event => event.type === 'phase' && event.phase === 'idea');
  assert.match(idea.content, new RegExp(input.reading.inspiration));
  assert.match(idea.content, /改为想喝点汤/);
  assert.match(events.find(event => event.type === 'phase' && event.phase === 'context').content, /蛋、奶/);
});

test('follow-up recipe references are rebuilt from catalog IDs and removed when current diet conflicts', async t => {
  const calls = [];
  const mf = new Miniflare({ ...worker, bindings, outboundService: async request => {
    calls.push(await request.json());
    return Response.json({ choices: [{ message: { content: '按实际配方换算份量。' } }] });
  } });
  t.after(() => mf.dispose());
  const body = { ...input, recommend: false, recipeIds: ['tomato-eggs', 'shrimp-broccoli'],
    recipeDetails: [{ id: 'tomato-eggs', servings: 999, ingredients: [{ name: '假配方', amount: 9999, unit: '克' }] }],
    messages: [{ role: 'user', content: '请把主推菜改成三人份' }] };
  const first = await serverEvents(await post(mf, body));
  assert.equal(first.at(-1).type, 'done');
  const background = index => {
    const text = calls[index].messages[1].content;
    return JSON.parse(text.slice('应用提供的背景：'.length, text.indexOf('\n\n用户：'))).本餐参考菜谱;
  };
  const reference = background(0);
  assert.equal(reference.length, 2);
  assert.equal(reference[0].编号, 'tomato-eggs');
  assert.equal(reference[0].菜名, '番茄炒蛋');
  assert.equal(reference[0].人数, 2);
  assert.deepEqual(reference[0].食材.find(ingredient => ingredient.名称 === '鸡蛋'), { 名称: '鸡蛋', 用量: 2, 单位: '个' });
  assert.ok(reference[0].做法.length >= 3);
  assert.doesNotMatch(JSON.stringify(calls[0]), /假配方|9999/);
  await serverEvents(await post(mf, { ...body, preferences: { ...input.preferences, excluded: ['蛋'] } }));
  const restricted = background(1)[0];
  assert.equal(restricted.编号, 'tomato-eggs');
  assert.match(restricted.提示, /不符合|冲突|饮食/);
  assert.equal(restricted.食材, undefined);
  assert.equal(restricted.做法, undefined);
  for (const recipeIds of [['unknown'], ['tomato-eggs', 'tomato-eggs'], [42], ['a', 'b', 'c', 'd', 'e']])
    assert.equal((await post(mf, { ...body, recipeIds })).status, 400);
  assert.equal(calls.length, 2);
});

test('Miniflare API-response cancellation propagation probe', { timeout: 8000 }, async t => {
  let upstreamCancelled = false;
  let upstreamSignalAborted = false;
  let upstreamStarted = false;
  const mf = new Miniflare({ ...worker, bindings, outboundService: async request => {
    upstreamStarted = true;
    request.signal.addEventListener('abort', () => { upstreamSignalAborted = true; }, { once: true });
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(frame({ choices: [{ delta: { content: '{"reply":"已经开始推荐' } }] })));
      },
      cancel() { upstreamCancelled = true; },
    }), { headers: { 'Content-Type': 'text/event-stream' } });
  } });
  t.after(() => mf.dispose());
  const response = await post(mf);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let received = '';
  while (!received.includes('"phase":"synthesis"')) {
    const result = await reader.read();
    assert.equal(result.done, false);
    received += decoder.decode(result.value, { stream: true });
  }
  const startDeadline = Date.now() + 1000;
  while (!upstreamStarted && Date.now() < startDeadline) await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(upstreamStarted, true, 'cancellation probe never reached the upstream request');
  await reader.cancel();
  const deadline = Date.now() + 1500;
  while (!upstreamCancelled && !upstreamSignalAborted && Date.now() < deadline)
    await new Promise(resolve => setTimeout(resolve, 20));
  if (!upstreamCancelled && !upstreamSignalAborted) {
    t.skip('Miniflare dispatchFetch did not expose cross-Worker cancellation; native route/dispatcher propagation is checked separately.');
    return;
  }
  assert.ok(upstreamCancelled || upstreamSignalAborted);
});

const cancellationBundle = await build({
  stdin: { contents: "export {POST} from './app/api/recipe-chat/route'; export {dispatchChatStream} from './lib/ai/dispatcher';", resolveDir: process.cwd() },
  bundle: true, write: false, platform: 'node', format: 'esm', define: { 'import.meta.env.DEV': 'false' },
  plugins: [{ name: 'test-only-worker-bindings', setup(bundle) {
    bundle.onResolve({ filter: /^cloudflare:workers$/ }, () => ({ path: 'bindings', namespace: 'test-bindings' }));
    bundle.onLoad({ filter: /.*/, namespace: 'test-bindings' }, () => ({ contents: 'export const env = ' + JSON.stringify(bindings) + ';', loader: 'js' }));
  } }],
});
const { POST: directPost, dispatchChatStream } = await import(
  'data:text/javascript;base64,' + Buffer.from(cancellationBundle.outputFiles[0].text).toString('base64'));

test('native route response cancellation aborts the actual dispatcher fetch and upstream reader', { timeout: 5000 }, async t => {
  let upstreamSignal;
  let readerCancelled = false;
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    upstreamSignal = options.signal;
    return new Response(new ReadableStream({
      start(controller) { controller.enqueue(encoder.encode(frame({ choices: [{ delta: { content: '{"reply":"已经开始推荐' } }] }))); },
      cancel() { readerCancelled = true; },
    }), { headers: { 'Content-Type': 'text/event-stream' } });
  });
  const response = await directPost(new Request('https://kitchen.example/api/recipe-chat', {
    method: 'POST', headers: { 'content-type': 'application/json', accept: 'text/event-stream', 'oai-authenticated-user-id': 'test-user' },
    body: JSON.stringify(input),
  }));
  const reader = response.body.getReader();
  let received = '';
  while (!received.includes('"phase":"synthesis"')) {
    const result = await reader.read(); assert.equal(result.done, false);
    received += new TextDecoder().decode(result.value);
  }
  await new Promise(resolve => setImmediate(resolve));
  assert(upstreamSignal, 'route cancellation test must reach the actual dispatcher fetch');
  await reader.cancel();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(upstreamSignal.aborted, true);
  assert.equal(readerCancelled, true);
});

test('dispatcher caller abort reaches fetch signal and cancels upstream reading without another delta', { timeout: 5000 }, async t => {
  let upstreamSignal;
  let readerCancelled = false;
  let resolveFirst;
  const first = new Promise(resolve => { resolveFirst = resolve; });
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    upstreamSignal = options.signal;
    return new Response(new ReadableStream({
      start(controller) { controller.enqueue(encoder.encode(frame({ choices: [{ delta: { content: '已经显示的正文' } }] }))); },
      cancel() { readerCancelled = true; },
    }), { headers: { 'Content-Type': 'text/event-stream' } });
  });
  const abort = new AbortController();
  const deltas = [];
  const pending = dispatchChatStream('recipe.chat', [{ role: 'user', content: '做一道家常菜' }], {
    signal: abort.signal, maxTokens: 1600, onDelta(text) { deltas.push(text); resolveFirst(); },
  });
  await first; abort.abort();
  await assert.rejects(pending, error => error.code === 'cancelled');
  assert.equal(upstreamSignal.aborted, true);
  assert.equal(readerCancelled, true);
  assert.deepEqual(deltas, ['已经显示的正文']);
});
