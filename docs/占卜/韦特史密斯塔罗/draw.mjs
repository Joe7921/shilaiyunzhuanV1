import { randomInt } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import deck from './deck.json' with { type: 'json' };

const catalogue = new Map(deck.cards.map(card => [card.id, card]));

export function resolveReading(draws, inspiration = null) {
  if (inspiration !== null && typeof inspiration !== 'string') {
    throw new TypeError('灵感应为文字或 null。');
  }
  if (!Array.isArray(draws) || draws.length !== deck.spread.positions.length) {
    throw new RangeError('该牌阵需要三张牌。');
  }
  const seen = new Set();
  const cards = draws.map((draw, index) => {
    const card = catalogue.get(draw?.cardId);
    if (!card || seen.has(card.id)) throw new RangeError('出现未知牌或重复牌。');
    if (!['upright', 'reversed'].includes(draw.orientation)) {
      throw new RangeError('每张牌必须注明正位或逆位。');
    }
    seen.add(card.id);
    const { id, label } = deck.spread.positions[index];
    return {
      position: id, positionName: label, cardId: card.id, cardName: card.nameZh,
      orientation: draw.orientation,
      symbols: card.symbols,
      sourceMeaning: card.meaning[draw.orientation],
      optionalCulinaryPrompt: card.culinaryPrompt[draw.orientation],
      meaningReference: card.meaningReference,
    };
  });
  return {
    mode: 'cards',
    deckId: deck.deckId, contentVersion: deck.contentVersion, spreadId: deck.spread.id,
    inspiration: inspiration?.trim() ? inspiration : null,
    cards,
  };
}

export function drawReading(inspiration = null) {
  const pile = deck.cards.map(card => card.id);
  const draws = deck.spread.positions.map(() => {
    const index = randomInt(pile.length);
    const [cardId] = pile.splice(index, 1);
    return { cardId, orientation: randomInt(2) === 0 ? 'upright' : 'reversed' };
  });
  return resolveReading(draws, inspiration);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  console.log(JSON.stringify(drawReading(process.argv.slice(2).join(' ')), null, 2));
}
