import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';

const compiled = await build({
  stdin: { contents: "export * from './lib/tarot'; export * from './lib/tarot-ritual-state';", resolveDir: process.cwd() },
  bundle: true, write: false, platform: 'node', format: 'esm',
});
const { tarotCards, TAROT_DECK_ID, getTarotCard, tarotImage, resolveTarotDraws,
  createTarotPile, tarotReading, initialTarotState, tarotReducer } = await import(
  'data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const draws = [
  { id: 'major-00', orientation: 'upright' },
  { id: 'major-01', orientation: 'reversed' },
  { id: 'major-02', orientation: 'upright' },
];

test('78 distinct tarot cards have actual WebP faces and both source meanings and food hints', async () => {
  assert.equal(tarotCards.length, 78);
  assert.equal(new Set(tarotCards.map(card => card.id)).size, 78);
  assert.equal(TAROT_DECK_ID, 'rws-78');
  for (const card of tarotCards) {
    assert.equal(getTarotCard(card.id), card);
    assert.ok(card.nameZh?.trim() && card.nameEn?.trim(), card.id);
    for (const orientation of ['upright', 'reversed']) {
      assert.ok(card.meaning[orientation]?.trim(), `${card.id} ${orientation} meaning`);
      assert.ok(card.culinaryPrompt[orientation]?.trim(), `${card.id} ${orientation} food hint`);
    }
    const image = await readFile('public' + tarotImage(card.id));
    assert.equal(image.toString('ascii', 8, 12), 'WEBP', card.id);
  }
  assert.equal(getTarotCard('not-a-card'), undefined);
});

test('draw validation requires exactly three different known cards and valid orientations', () => {
  for (const invalid of [null, {}, [], draws.slice(0, 2), [...draws, draws[0]],
    [draws[0], draws[0], draws[2]], [draws[0], draws[1], { id: 'unknown', orientation: 'upright' }],
    [draws[0], draws[1], { id: 'major-02', orientation: 'sideways' }]]) {
    assert.equal(resolveTarotDraws(invalid), null, JSON.stringify(invalid));
  }
  const resolved = resolveTarotDraws(draws.map(draw => ({ ...draw, sourceMeaning: 'CLIENT INJECTION' })));
  assert.equal(resolved.length, 3);
  assert.equal(resolved[1].sourceMeaning, getTarotCard('major-01').meaning.reversed);
  assert.equal(resolved[1].culinaryPrompt, getTarotCard('major-01').culinaryPrompt.reversed);
  assert.doesNotMatch(JSON.stringify(resolved), /CLIENT INJECTION/);
});

test('responsive piles sample the full deck without duplicate identities or unstable orientations', () => {
  for (const count of [3, 15, 24, 77]) {
    const pile = createTarotPile(count);
    assert.equal(pile.length, count);
    assert.equal(new Set(pile.map(card => card.id)).size, count);
    assert.ok(pile.every(card => getTarotCard(card.id) && ['upright', 'reversed'].includes(card.orientation)));
  }
  for (const count of [0, 2, 3.5, 78, 100]) assert.throws(() => createTarotPile(count), RangeError);
});

test('reading keeps original inspiration and three identities without pre-binding a dish or card positions', () => {
  const reading = tarotReading(draws, '  今天想喝点汤  ');
  assert.deepEqual(reading.cards, draws);
  assert.equal(reading.inspiration, '今天想喝点汤');
  assert.equal(reading.deckId, TAROT_DECK_ID);
  assert.equal(reading.mode, 'cards');
  assert.equal(reading.recipeId, undefined);
  assert.equal(reading.positions, undefined);
  assert.match(reading.meaning, /魔术师（逆位）/);
  assert.equal(tarotReading(draws).inspiration, null);
  assert.throws(() => tarotReading([draws[0], draws[0], draws[2]]), RangeError);
});

test('state machine locks the third pick and stages unused-card collection before revealing selected cards', () => {
  let state = initialTarotState();
  const pile = [...draws, { id: 'major-03', orientation: 'upright' }];
  const apply = action => (state = tarotReducer(state, action));
  apply({ type: 'init', pile });
  for (const phase of ['shuffling', 'dealing', 'choosing']) {
    apply({ type: 'next' }); assert.equal(state.phase, phase);
  }
  apply({ type: 'pick', id: draws[0].id });
  assert.equal(state.selected.length, 1);
  const once = state;
  apply({ type: 'pick', id: draws[0].id }); assert.equal(state, once);
  apply({ type: 'pick', id: 'not-a-card' }); assert.equal(state, once);
  apply({ type: 'pick', id: draws[1].id });
  apply({ type: 'pick', id: draws[2].id });
  assert.equal(state.phase, 'settling');
  const three = state;
  apply({ type: 'pick', id: 'major-03' }); assert.equal(state, three);
  assert.deepEqual(state.selected, draws);
  for (const phase of ['collecting', 'presenting', 'revealing']) {
    apply({ type: 'next' }); assert.equal(state.phase, phase);
  }
  assert.equal(state.revealed, 0);
  for (let count = 1; count <= 3; count++) {
    apply({ type: 'next' }); assert.equal(state.revealed, count);
    assert.equal(state.phase, count === 3 ? 'reading' : 'revealing');
  }
  assert.equal(state.countdown, 5);
  apply({ type: 'pause' });
  const paused = state;
  apply({ type: 'tick' }); assert.equal(state, paused);
  apply({ type: 'pause' });
  apply({ type: 'continue' }); assert.equal(state.phase, 'returning');
  apply({ type: 'next' }); assert.equal(state.phase, 'complete');
  const complete = state;
  apply({ type: 'next' }); assert.equal(state, complete);
});

test('reading countdown starts only after all three reveals and valid persisted cards restore for reading', () => {
  const fresh = initialTarotState();
  assert.equal(tarotReducer(fresh, { type: 'tick' }), fresh);
  let restored = initialTarotState({ cards: draws });
  assert.equal(restored.phase, 'reading');
  assert.equal(restored.revealed, 3);
  assert.deepEqual(restored.selected, draws);
  for (let i = 0; i < 4; i++) restored = tarotReducer(restored, { type: 'tick' });
  assert.equal(restored.countdown, 1);
  assert.equal(restored.phase, 'reading');
  restored = tarotReducer(restored, { type: 'tick' });
  assert.equal(restored.phase, 'returning');
  assert.equal(initialTarotState({ cards: [draws[0], draws[0], draws[2]] }).phase, 'arriving');
});
