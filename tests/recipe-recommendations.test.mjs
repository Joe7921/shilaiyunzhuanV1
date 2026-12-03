import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: { contents: "export {recommendationCatalog, planRecipeRecommendations} from './lib/recipe-recommendations'; export {prepareRecipeChat, finishRecipeRecommendation, recommendationReplyText, assessRecommendationOverview} from './lib/server/recipe-chat'; export {recipes} from './lib/recipes'; export {getTarotCard} from './lib/tarot';", resolveDir: process.cwd() },
  bundle: true, write: false, platform: 'node', format: 'esm',
  plugins: [{ name: 'test-worker-environment', setup(plugin) {
    plugin.onResolve({ filter: /^cloudflare:workers$/ }, () => ({ path: 'fixture', namespace: 'test-worker' }));
    plugin.onLoad({ filter: /.*/, namespace: 'test-worker' }, () => ({ contents: 'export const env = {};', loader: 'js' }));
  } }],
});
const { recommendationCatalog, planRecipeRecommendations, prepareRecipeChat, finishRecipeRecommendation, recommendationReplyText, assessRecommendationOverview, recipes, getTarotCard } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'));

const preferences = { excluded: [], avoid: [], tastes: [], maxTime: 0, vegetarian: false };
const base = recipes.find(recipe => recipe.id === 'tomato-eggs');
function dish(id, changes = {}) {
  return { ...base, id, title: id, description: '受控测试用汤品', category: '汤羹', cuisine: '中国家常',
    time: 20, difficulty: '简单', ingredients: [{ name: '青菜', amount: 100, unit: '克' }, { name: '水', amount: 400, unit: '毫升' }],
    allergens: [], vegetarian: true, tags: [], tastes: ['清淡'], tools: ['汤锅'], seasons: ['winter'],
    aliases: [], steps: ['食材洗净，水煮开后放入食材，煮熟调味。'], ...changes };
}
function card(id, orientation = 'upright') {
  const data = getTarotCard(id);
  assert(data, 'test must use a real card');
  return { id, name: data.nameZh, orientation, hint: data.culinaryPrompt[orientation] };
}
function plan(pool, inspiration, latest = inspiration || '', hints = [], prefs = preferences) {
  const catalog = recommendationCatalog(prefs, inspiration, latest, hints, { pool, season: 'winter' });
  return { catalog, selection: planRecipeRecommendations(catalog.matches) };
}

test('an explicit ingredient changes the primary through facts rather than a random model choice', () => {
  const tomato = dish('test-tomato-soup', { title: '番茄青菜汤', time: 20,
    ingredients: [{ name: '番茄', amount: 180, unit: '克' }, { name: '青菜', amount: 100, unit: '克' }] });
  const plain = dish('test-plain-soup', { title: '青菜清汤', time: 10 });
  const result = plan([plain, tomato], '有番茄，今天想喝汤');
  assert.equal(result.selection.primary, tomato.id, 'shorter time must not beat the explicitly requested ingredient');
  const proof = result.selection.proofs[tomato.id];
  assert(proof.matched.some(match => match.source === 'idea' && /番茄/.test(match.condition) && /番茄/.test(match.fact)));
  assert(proof.comparison && /青菜清汤|番茄/.test(proof.comparison), 'primary must explain its concrete advantage over another eligible dish');
  assert(result.selection.selectionSummary, 'the user needs a compact account of the selection');
});

test('diet and time restrictions remain hard filters even when a card points at an excluded ingredient', () => {
  const tofu = dish('test-tofu', { title: '豆腐青菜汤', ingredients: [{ name: '嫩豆腐', amount: 200, unit: '克' }], time: 12 });
  const egg = dish('test-egg', { title: '鸡蛋青菜汤', ingredients: [{ name: '鸡蛋', amount: 2, unit: '个' }], allergens: ['蛋'], time: 12 });
  const slow = dish('test-slow', { title: '慢煮青菜汤', time: 45 });
  const result = plan([egg, slow, tofu], '今天想喝汤', undefined, [card('major-08')], { ...preferences, excluded: ['蛋'], maxTime: 20 });
  assert.deepEqual(result.catalog.matches.map(match => match.recipe.id), [tofu.id]);
  assert.equal(result.selection.primary, tofu.id);
  assert.equal(result.selection.candidates.length, 0);
});

test('the latest direction overrides an earlier soup idea while retaining the original context', () => {
  const soup = dish('test-soup', { title: '番茄青菜汤' });
  const noodles = dish('test-noodles', { title: '番茄拌面', category: '主食',
    ingredients: [{ name: '面条', amount: 100, unit: '克' }, { name: '番茄', amount: 150, unit: '克' }] });
  const result = plan([soup, noodles], '今天想喝汤', '不喝汤了，想做拌面');
  assert.equal(result.selection.primary, noodles.id);
  assert(result.catalog.matches.every(match => match.recipe.id === noodles.id));
});

test('a preparation-only card does not invent a preference for fast soup', () => {
  const pool = [dish('test-fast', { time: 10 }), dish('test-slow', { time: 30 })];
  const without = plan(pool, null);
  const withCard = plan(pool, null, '', [card('major-00', 'reversed')]);
  const selected = [withCard.selection.primary, ...withCard.selection.candidates];
  assert.equal(withCard.selection.primary, without.selection.primary, 'preparation guidance alone must not change dish preference');
  for (const id of selected)
    assert(!withCard.selection.proofs[id].matched.some(match => match.source === 'card'), 'preparation reminder was falsely used as a discriminating dish feature');
  const text = JSON.stringify(withCard.selection);
  assert.doesNotMatch(text, /牌.*(?:快手|更快|省时).*所以/);
});

test('equal factual matches are presented as alternatives rather than a uniquely best dish', () => {
  const a = dish('test-a', { title: '同条件甲汤' });
  const b = dish('test-b', { title: '同条件乙汤' });
  const first = plan([a, b], '想喝清淡的汤').selection;
  const swapped = plan([b, a], '想喝清淡的汤').selection;
  assert.equal(first.primary, swapped.primary, 'pool iteration order must not masquerade as recommendation evidence');
  const proof = first.proofs[first.primary];
  assert.match([proof.comparison, proof.caveat, first.selectionSummary].filter(Boolean).join(' '), /同样|相同|接近|并列|唯一|难分|没有.*差|探索/,
    'a tie needs an honest limit, not an invented advantage');
});

test('card evidence points to the actual card orientation and an actual recipe fact', () => {
  const tofu = dish('test-tofu', { title: '嫩豆腐清汤', ingredients: [{ name: '嫩豆腐', amount: 200, unit: '克' }] });
  const cabbage = dish('test-cabbage', { title: '青菜清汤' });
  const hint = card('major-08');
  const result = plan([cabbage, tofu], '想喝汤', undefined, [hint]);
  assert.equal(result.selection.primary, tofu.id);
  const matches = result.selection.proofs[tofu.id].matched.filter(match => match.source === 'card');
  assert(matches.length, 'supported ingredient guidance should influence the choice');
  assert(matches.some(match => match.cardId === hint.id && match.orientation === hint.orientation && /豆腐/.test(match.fact)));
});

test('the solar term is not fabricated into measured cold weather or a dish advantage', t => {
  t.mock.method(Date, 'now', () => Date.parse('2026-12-03T04:00:00Z'));
  const body = {
    recommend: true, messages: [{ role: 'user', content: '还没想好吃什么' }], preferences,
    reading: { mode: 'cards', deckId: 'rws-78', inspiration: null,
      cards: [{ id: 'major-00', orientation: 'reversed' }, { id: 'wands-03', orientation: 'upright' }, { id: 'swords-10', orientation: 'reversed' }] },
  };
  const prepared = prepareRecipeChat(body);
  const context = prepared.phases.find(phase => phase.phase === 'context');
  assert.match(context.content, /小雪/);
  assert.match(context.content, /天气.*(?:未取得|尚未取得)/);
  const selection = planRecipeRecommendations(prepared.matches);
  assert.doesNotMatch(JSON.stringify(selection), /天气(?:很|较)?冷|气温(?:低|下降)|测得|实测|今日寒冷/);
});

test('a model may describe the plan but cannot silently replace the primary or supply its own proof', () => {
  const prepared = plan([dish('test-a', { time: 10 }), dish('test-b', { time: 20 })], '想喝汤');
  const { selection, catalog } = prepared;
  const result = finishRecipeRecommendation(JSON.stringify({ reply: '按实际条件整理好了这餐的建议。' }), catalog.matches, selection);
  assert.equal(result.recommendations.primary, selection.primary);
  assert.deepEqual(result.recommendations.proofs, selection.proofs);
  const altered = { reply: '模型想随便换菜。', primary: selection.candidates[0], candidates: [selection.primary], reasons: {} };
  assert.throws(() => finishRecipeRecommendation(JSON.stringify(altered), catalog.matches, selection), /推荐|方案|一致|有效/);
  const invented = { reply: '推荐说明', primary: selection.primary, candidates: selection.candidates,
    reasons: Object.fromEntries([selection.primary, ...selection.candidates].map(id => [id, '因为天气零下20度，必须吃这道。'])) };
  const grounded = finishRecipeRecommendation(JSON.stringify(invented), catalog.matches, selection);
  assert.doesNotMatch(JSON.stringify(grounded.recommendations), /零下20/);
  assert.deepEqual(grounded.recommendations.proofs, selection.proofs);
});

test('fish sauce is not evidence of fish as a requested main ingredient and fish exclusions remain conservative', () => {
  const fish = dish('test-fish', { title: '清蒸鲈鱼', category: '热菜', ingredients: [{ name: '鲈鱼', amount: 200, unit: '克' }],
    steps: ['鲈鱼上蒸锅蒸熟。'], tools: ['蒸锅'], vegetarian: false, allergens: ['鱼'] });
  const seasoned = dish('test-fish-sauce', { title: '鱼露拌青菜', category: '凉菜', ingredients: [
    { name: '青菜', amount: 200, unit: '克' }, { name: '鱼露', amount: 5, unit: '毫升' }], allergens: ['鱼'] });
  const plain = dish('test-plain-vegetables', { title: '原味青菜' });
  const requested = plan([seasoned, fish, plain], '今天想吃鱼，做法简单一点');
  assert.equal(requested.selection.primary, fish.id);
  const sauceProof = requested.catalog.matches.find(match => match.recipe.id === seasoned.id).matched;
  assert(!sauceProof.some(match => match.source === 'idea' && /鱼/.test(match.condition)), 'a seasoning was falsely counted as the requested fish main');
  const sauceIdea = plan([seasoned, fish, plain], '想试试鱼露调味');
  assert(!sauceIdea.catalog.matches.find(match => match.recipe.id === fish.id).matched.some(match => match.source === 'idea' && /鲈鱼|主料.*鱼/.test(match.fact)),
    'mentioning fish sauce was reinterpreted as wanting a fish dish');
  const restricted = plan([seasoned, fish, plain], null, '', [], { ...preferences, excluded: ['鱼'], avoid: ['鱼肉'] });
  assert.deepEqual(restricted.catalog.matches.map(match => match.recipe.id), [plain.id]);
});

test('plain-text model overviews retain the canonical recommendation proof and stream real text incrementally', () => {
  const { catalog, selection } = plan([dish('test-a'), dish('test-b')], '想喝清淡的汤');
  const text = '这几道都符合清淡汤品的方向；主推只是一个起点，卡片会列出实际主料、用时和差异。';
  const complete = finishRecipeRecommendation(text, catalog.matches, selection);
  assert.equal(complete.reply, text);
  assert.deepEqual(complete.recommendations, selection);
  let previous = '';
  const increments = [];
  for (let end = 1; end <= text.length; end++) {
    const current = recommendationReplyText(text.slice(0, end));
    assert(current.startsWith(previous));
    increments.push(current.slice(previous.length)); previous = current;
  }
  assert.equal(increments.join(''), text);
});

test('plain-text compatibility cannot hide legacy selection keys or expose incomplete structured fragments', () => {
  const { catalog, selection } = plan([dish('test-a'), dish('test-b')], '想喝汤');
  for (const raw of ['先给你一些推荐。primary: wrong', '正文说明\ncandidates: ["wrong"]', '开头说明\nreasons：{wrong: "假理由"}',
    JSON.stringify({ reply: '说明', primary: 'wrong', candidates: [] })])
    assert.throws(() => finishRecipeRecommendation(raw, catalog.matches, selection), /推荐|有效/);
  assert.equal(recommendationReplyText('{"pri'), '');
  assert.equal(recommendationReplyText('正文说明\nprimary:wrong'), '');
});

test('explicit required ingredients are hard constraints while a pantry mention stays a preference', () => {
  const tofu = dish('test-tofu-soup', { title: '豆腐青菜汤', ingredients: [
    { name: '嫩豆腐', amount: 200, unit: '克' }, { name: '青菜', amount: 100, unit: '克' }] });
  const plain = dish('test-plain-soup', { title: '青菜清汤' });
  for (const request of ['用豆腐做汤', '必须有豆腐，想喝汤', '以豆腐为主做汤']) {
    const result = plan([plain, tofu], request);
    assert.deepEqual(result.catalog.matches.map(match => match.recipe.id), [tofu.id], `${request} was treated as a soft hint`);
    assert.equal(plan([plain], request).selection, null, 'required ingredient was silently relaxed when unavailable');
  }
  const soft = plan([plain, tofu], '手边有豆腐，想喝汤');
  assert.equal(soft.selection.primary, tofu.id);
  assert(soft.selection.candidates.includes(plain.id), 'a pantry mention was incorrectly made mandatory');
  const explanation = soft.selection.proofs[plain.id].comparison;
  assert.match(explanation, /豆腐/);
  assert.match(explanation, /不|未|缺|没有/, 'the candidate must state its trade-off instead of pretending it met the ingredient preference');
});

test('overview audit replaces unsupported equal-fit, weather and uniquely-best claims without changing the factual plan', () => {
  const { catalog, selection } = plan([dish('test-fast', { time: 10 }), dish('test-slow', { time: 35 })], '想做快手的汤');
  const cases = [
    ['这几道菜匹配程度相同，挑哪一道都一样。', 'unsupported_equal_fit'],
    ['今天小雪，天气很冷，所以这道汤最应景。', 'unverified_weather'],
    ['这道菜是唯一最优的选择，其他菜都不适合。', 'unsupported_unique_best'],
  ];
  for (const [raw, issue] of cases) {
    const audit = assessRecommendationOverview(raw, selection);
    assert.equal(audit.usedFallback, true);
    assert.equal(audit.originalReply, raw);
    assert(audit.issues.includes(issue), `missing audit issue ${issue}`);
    assert.equal(audit.reply, selection.selectionSummary);
    const final = finishRecipeRecommendation(JSON.stringify({ reply: raw }), catalog.matches, selection);
    assert.equal(final.reply, selection.selectionSummary);
    assert.deepEqual(final.recommendations, selection);
    assert.equal(final.originalReply, undefined, 'audit metadata belongs to verification, not product payload');
  }
  const valid = '按你的快手要求，主推预计10分钟，另一道需要35分钟，用时差异是本轮优先选择的依据。';
  const audit = assessRecommendationOverview(valid, selection);
  assert.equal(audit.usedFallback, false);
  assert.equal(audit.reply, valid);
});

test('a one-pot card compares heating vessels without counting spatulas or lids as extra pots', () => {
  const single = dish('zzz-single-pan', { title: '单锅青菜', category: '热菜', tools: ['炒锅', '锅铲', '锅盖'],
    steps: ['炒锅加热后翻炒青菜至熟。'] });
  const two = dish('aaa-two-pans', { title: '双锅青菜', category: '热菜', tools: ['炒锅', '汤锅', '汤勺'],
    steps: ['汤锅煮青菜，炒锅翻炒后合并。'] });
  const result = plan([two, single], '今天想做家常菜', undefined, [card('major-01', 'reversed')]);
  assert.equal(result.selection.primary, single.id);
  assert.deepEqual(result.catalog.matches.find(match => match.recipe.id === single.id).facts.cookware, ['炒锅']);
  const proof = result.selection.proofs[single.id];
  assert(proof.matched.some(match => match.source === 'card' && match.cardId === 'major-01' && /炒锅|一口锅|1口锅/.test(match.fact)));
  assert.match(proof.comparison, /炒锅|汤锅|加热|一口锅/);
});

test('required real catalog ingredients beyond the old alias list cannot silently widen the recommendation pool', () => {
  const cashew = plan(recipes, '用腰果做菜');
  assert(cashew.catalog.matches.length > 0, 'the real catalog contains 腰果 and should recognize it');
  assert(cashew.catalog.matches.every(match => match.recipe.ingredients.some(item => item.name === '腰果')));
  const cauliflowerSoup = plan(recipes, '用菜花做汤');
  const eligible = recipes.filter(recipe => /汤|羹/.test(recipe.category)
    && recipe.ingredients.some(item => /^(?:花菜|菜花)$/.test(item.name)));
  if (!eligible.length) {
    assert.equal(cauliflowerSoup.catalog.matches.length, 0, 'a missing required cauliflower soup must not become an unrelated soup');
    assert.equal(cauliflowerSoup.selection, null);
  } else assert(cauliflowerSoup.catalog.matches.every(match => eligible.some(recipe => recipe.id === match.recipe.id)));
  const peas = dish('test-peas', { title: '青豌豆汤', ingredients: [{ name: '青豌豆', amount: 120, unit: '克' }] });
  const starch = dish('test-pea-jelly', { title: '凉粉汤', ingredients: [{ name: '豌豆凉粉', amount: 120, unit: '克' }] });
  assert.deepEqual(plan([starch, peas], '用豌豆做汤').catalog.matches.map(match => match.recipe.id), [peas.id]);
  const flower = dish('test-cauliflower', { title: '花菜汤', ingredients: [{ name: '花菜', amount: 150, unit: '克' }] });
  const daylily = dish('test-daylily', { title: '黄花菜汤', ingredients: [{ name: '干黄花菜', amount: 20, unit: '克' }] });
  assert.deepEqual(plan([daylily, flower], '用菜花做汤').catalog.matches.map(match => match.recipe.id), [flower.id]);
});

test('two tied leaders do not turn a weaker third candidate into an equal match in the overview', () => {
  const a = dish('test-fast-a', { time: 10 });
  const b = dish('test-fast-b', { time: 10 });
  const c = dish('test-slower', { time: 35 });
  const result = plan([a, b, c], '想做快手汤');
  assert.equal(result.selection.candidates.length, 2);
  assert.doesNotMatch(result.selection.selectionSummary, /这几道匹配程度相同|全部同样|所有.*相同/);
  const audit = assessRecommendationOverview('这几道匹配程度相同，所以随便选哪道都一样。', result.selection);
  assert.equal(audit.usedFallback, true);
  assert(audit.issues.includes('unsupported_equal_fit'));
});
