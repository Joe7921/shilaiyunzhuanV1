import source from '@/docs/占卜/韦特史密斯塔罗/deck.json';

export type TarotOrientation = 'upright' | 'reversed';
export type TarotDraw = { id: string; orientation: TarotOrientation };
export type TarotCard = {
  id: string;
  arcana: string;
  suit: string | null;
  rank: string;
  nameZh: string;
  nameEn: string;
  symbols: string;
  meaning: Record<TarotOrientation, string>;
  culinaryPrompt: Record<TarotOrientation, string>;
  meaningReference: string;
  originalPlate: string;
};
export type ResolvedTarotDraw = TarotDraw & {
  card: TarotCard;
  sourceMeaning: string;
  culinaryPrompt: string;
};

export const TAROT_DECK_ID = 'rws-78';
export const tarotCards: readonly TarotCard[] = source.cards;
const catalogue = new Map(tarotCards.map(card => [card.id, card]));

export function getTarotCard(id: string): TarotCard | undefined {
  return catalogue.get(id);
}

export function tarotImage(id: string) {
  return '/images/tarot/' + id + '.webp';
}

/** A reading is reconstructed from IDs; client-supplied meanings are never trusted. */
export function resolveTarotDraws(value: unknown): ResolvedTarotDraw[] | null {
  if (!Array.isArray(value) || value.length !== 3) return null;
  const seen = new Set<string>();
  const resolved: ResolvedTarotDraw[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') return null;
    const draw = raw as Record<string, unknown>;
    if (typeof draw.id !== 'string' || (draw.orientation !== 'upright' && draw.orientation !== 'reversed')) return null;
    const card = getTarotCard(draw.id);
    if (!card || seen.has(card.id)) return null;
    seen.add(card.id);
    resolved.push({ id: card.id, orientation: draw.orientation, card,
      sourceMeaning: card.meaning[draw.orientation], culinaryPrompt: card.culinaryPrompt[draw.orientation] });
  }
  return resolved;
}

function randomIndex(length: number) {
  const values = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / length) * length;
  do { globalThis.crypto.getRandomValues(values); } while (values[0] >= limit);
  return values[0] % length;
}

/** Shuffle the full deck first, then reveal only the responsive subset of backs. */
export function createTarotPile(count = 24): TarotDraw[] {
  if (!Number.isInteger(count) || count < 3 || count >= tarotCards.length) throw new RangeError('展示牌数应在3至77张之间。');
  const pile = tarotCards.map(card => card.id);
  for (let i = pile.length - 1; i > 0; i--) {
    const j = randomIndex(i + 1);
    [pile[i], pile[j]] = [pile[j], pile[i]];
  }
  return pile.slice(0, count).map(id => ({ id, orientation: randomIndex(2) ? 'upright' : 'reversed' }));
}

export function tarotReading(draws: readonly TarotDraw[], inspiration: string | null = null) {
  const resolved = resolveTarotDraws(draws);
  if (!resolved) throw new RangeError('塔罗结果需要三张不同的有效牌。');
  return {
    mode: 'cards' as const, deckId: TAROT_DECK_ID,
    title: '三张牌的美食灵感', inspiration: inspiration?.trim() || null,
    cards: resolved.map(({ id, orientation }) => ({ id, orientation })),
    meaning: resolved.map(({ card, orientation, sourceMeaning, culinaryPrompt }) =>
      `${card.nameZh}（${orientation === 'upright' ? '正位' : '逆位'}）：${sourceMeaning}。饮食启发：${culinaryPrompt}`).join('\n'),
  };
}
