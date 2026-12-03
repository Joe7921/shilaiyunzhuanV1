import { resolveTarotDraws, type TarotDraw } from './tarot';

export type TarotPhase = 'arriving' | 'shuffling' | 'dealing' | 'choosing' | 'settling'
  | 'collecting' | 'presenting' | 'revealing' | 'reading' | 'returning' | 'complete';
export type TarotState = {
  phase: TarotPhase;
  pile: TarotDraw[];
  selected: TarotDraw[];
  revealed: number;
  countdown: number;
  paused: boolean;
};
export type TarotAction = { type: 'init'; pile: TarotDraw[] } | { type: 'pick'; id: string }
  | { type: 'next' } | { type: 'tick' } | { type: 'pause' } | { type: 'continue' };

export const TAROT_TIMINGS = { arriving: 650, shuffling: 1100, dealing: 900,
  settling: 380, collecting: 700, presenting: 500, revealing: 900, returning: 800 } as const;

export function initialTarotState(reading?: { cards?: unknown } | null): TarotState {
  const restored = resolveTarotDraws(reading?.cards);
  return { phase: restored ? 'reading' : 'arriving', pile: [],
    selected: restored?.map(({ id, orientation }) => ({ id, orientation })) || [],
    revealed: restored ? 3 : 0, countdown: 5, paused: false };
}

export function tarotReducer(state: TarotState, action: TarotAction): TarotState {
  if (action.type === 'init') return state.phase === 'arriving' && !state.pile.length
    ? { ...state, pile: action.pile } : state;
  if (action.type === 'pick') {
    if (state.phase !== 'choosing' || state.selected.length >= 3 || state.selected.some(card => card.id === action.id)) return state;
    const card = state.pile.find(item => item.id === action.id);
    if (!card) return state;
    const selected = [...state.selected, card];
    return { ...state, selected, phase: selected.length === 3 ? 'settling' : 'choosing' };
  }
  if (action.type === 'pause') return state.phase === 'reading' ? { ...state, paused: !state.paused } : state;
  if (action.type === 'continue') return state.phase === 'reading' ? { ...state, phase: 'returning' } : state;
  if (action.type === 'tick') {
    if (state.phase !== 'reading' || state.paused) return state;
    return state.countdown <= 1 ? { ...state, countdown: 0, phase: 'returning' }
      : { ...state, countdown: state.countdown - 1 };
  }
  if (action.type !== 'next') return state;
  const next: Partial<Record<TarotPhase, TarotPhase>> = {
    arriving: 'shuffling', shuffling: 'dealing', dealing: 'choosing', settling: 'collecting',
    collecting: 'presenting', presenting: 'revealing', returning: 'complete',
  };
  if (state.phase === 'revealing') {
    const revealed = Math.min(3, state.revealed + 1);
    return { ...state, revealed, phase: revealed === 3 ? 'reading' : 'revealing' };
  }
  const phase = next[state.phase];
  return phase ? { ...state, phase } : state;
}
