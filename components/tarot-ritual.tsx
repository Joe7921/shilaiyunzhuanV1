'use client';
/* eslint-disable @next/next/no-img-element -- The original deck artwork is served locally. */

import { useEffect, useLayoutEffect, useReducer, useRef, useState, type CSSProperties } from 'react';
import { ArrowLeft, ArrowRight, Pause, Play, Sparkles, Star } from 'lucide-react';
import type { RecipeReading } from '@/lib/ai/tasks';
import { createTarotPile, getTarotCard, tarotImage, tarotReading, type TarotDraw } from '@/lib/tarot';
import { initialTarotState, TAROT_TIMINGS, tarotReducer, type TarotPhase } from '@/lib/tarot-ritual-state';
import DivinerPortrait from './kitchen-home/DivinerPortrait';
import TarotParticles, { type TarotSparkPulse } from './tarot-particles';
import './tarot-ritual.css';

export type TarotCatOrigin = { left: number; top: number; width: number };
type Props = {
  inspiration: string | null;
  reading: RecipeReading | null;
  onRead: (reading: RecipeReading | null) => void;
  onComplete: (reading: RecipeReading) => void;
  onCancel: () => void;
  onPreferences: () => void;
  onMode?: (mode: RecipeReading['mode']) => void;
  catOrigin?: TarotCatOrigin | null;
};
type Flight = { id: string; left: number; top: number; width: number; x: number; y: number; scale: number };

const hostLines: Record<TarotPhase, string> = {
  arriving: '带上你的心意，来占一餐吧。',
  shuffling: '把小小的灵感，轻轻洗进牌里…',
  dealing: '水晶球，把今晚的可能展开吧！',
  choosing: '凭直觉选三张，我替你先收好。',
  settling: '三张心意收到了，稍等我一下。',
  collecting: '其他的可能，先回球里休息吧。',
  presenting: '现在，把舞台交给你的三张牌。',
  revealing: '一张一张，看看它们带来了什么。',
  reading: '读一读这些启发，再一起想想吃什么。',
  returning: '心意收好啦，我们去把它变成一餐。',
  complete: '一起把今天的灵感做成菜吧。',
};

function CardBack() {
  return <span className="tr-card-back" aria-hidden="true"><span className="tr-card-border"/>
    <Star className="tr-back-star tr-back-star-top"/><span className="tr-back-moon">☾</span>
    <span className="tr-back-orbit"/><Sparkles className="tr-back-spark"/><Star className="tr-back-star tr-back-star-bottom"/>
  </span>;
}

export default function TarotRitual({ inspiration, reading, onRead, onComplete, onCancel, onPreferences, onMode, catOrigin }: Props) {
  const [state, dispatch] = useReducer(tarotReducer, reading, initialTarotState);
  const [reduced, setReduced] = useState(false);
  const [error, setError] = useState('');
  const [flights, setFlights] = useState<Flight[]>([]);
  const [sparkPulse, setSparkPulse] = useState<TarotSparkPulse|null>(null);
  const [focusChoice, setFocusChoice] = useState<number|null>(null);
  const host = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLElement>(null);
  const deckButtons = useRef<(HTMLButtonElement | null)[]>([]);
  const traySlots = useRef<(HTMLSpanElement | null)[]>([]);
  const heroSlots = useRef<(HTMLDivElement | null)[]>([]);
  const trayOrigins = useRef<(DOMRect | null)[]>([]);
  const flightTimers = useRef<number[]>([]);
  const selectedIds = useRef(new Set(state.selected.map(card => card.id)));
  const initialized = useRef(false);
  const recorded = useRef(false);
  const sent = useRef(false);
  const initialOrigin = useRef(catOrigin);

  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const change = () => setReduced(query.matches);
    change();
    query.addEventListener('change', change);
    return () => query.removeEventListener('change', change);
  }, []);

  useEffect(() => {
    if (initialized.current || state.selected.length === 3) return;
    const frame = window.requestAnimationFrame(() => {
      initialized.current = true;
      try { dispatch({ type: 'init', pile: createTarotPile(window.innerWidth < 640 ? window.innerHeight < 640 ? 10 : 15 : 24) }); }
      catch { setError('暂时没能展开牌阵，请返回后再试一次。'); }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [state.selected.length]);

  useEffect(() => () => { flightTimers.current.forEach(timer => window.clearTimeout(timer)); }, []);

  useLayoutEffect(() => {
    const element = host.current;
    const parent = element?.offsetParent?.getBoundingClientRect();
    const target = element && parent ? { left: parent.left + element.offsetLeft,
      top: parent.top + element.offsetTop, width: element.offsetWidth } : null;
    const origin = initialOrigin.current;
    if (!target || !origin || !host.current || !origin.width) return;
    host.current.style.setProperty('--cat-from-x', `${origin.left - target.left}px`);
    host.current.style.setProperty('--cat-from-y', `${origin.top - target.top}px`);
    host.current.style.setProperty('--cat-from-scale', String(origin.width / target.width));
  }, []);

  useEffect(() => {
    if (error || (state.phase === 'arriving' && !state.pile.length)) return;
    if (state.phase === 'reading') {
      if (state.paused) return;
      const timer = window.setTimeout(() => dispatch({ type: 'tick' }), 1000);
      return () => window.clearTimeout(timer);
    }
    const delay = TAROT_TIMINGS[state.phase as keyof typeof TAROT_TIMINGS];
    if (delay === undefined) return;
    const timer = window.setTimeout(() => dispatch({ type: 'next' }), reduced ? 30 : delay);
    return () => window.clearTimeout(timer);
  }, [state.phase, state.revealed, state.countdown, state.paused, state.pile.length, reduced, error]);

  useEffect(() => {
    if (state.phase === 'reading' && !recorded.current) {
      recorded.current = true;
      onRead(tarotReading(state.selected, inspiration));
    }
    if (state.phase === 'complete' && !sent.current) {
      sent.current = true;
      onComplete(tarotReading(state.selected, inspiration));
    }
  }, [state.phase, state.selected, inspiration, onRead, onComplete]);

  useLayoutEffect(() => {
    const orb = host.current?.querySelector('.diviner-orb')?.getBoundingClientRect();
    if (!orb) return;
    const orbX = orb.left + orb.width / 2;
    const orbY = orb.top + orb.height / 2;
    if (state.phase === 'dealing' || state.phase === 'collecting') {
      deckButtons.current.forEach(button => {
        if (!button) return;
        const bounds = button.getBoundingClientRect();
        // Measure the untransformed grid box rather than the first animation frame.
        const parent = button.parentElement?.getBoundingClientRect();
        const box = parent || bounds;
        button.style.setProperty('--orb-x', `${orbX - box.left - box.width / 2}px`);
        button.style.setProperty('--orb-y', `${orbY - box.top - box.height / 2}px`);
      });
    }
    if (state.phase === 'collecting') trayOrigins.current = traySlots.current.map(slot => slot?.getBoundingClientRect() || null);
    if (state.phase === 'presenting' || state.phase === 'returning') {
      heroSlots.current.forEach((slot, index) => {
        if (!slot) return;
        const article = slot.parentElement!.getBoundingClientRect();
        const bounds = { left: article.left + (article.width - slot.offsetWidth) / 2,
          top: article.top, width: slot.offsetWidth };
        const tray = trayOrigins.current[index];
        if (tray) {
          slot.style.setProperty('--hero-from-x', `${tray.left + tray.width / 2 - bounds.left - bounds.width / 2}px`);
          slot.style.setProperty('--hero-from-y', `${tray.top - bounds.top}px`);
          slot.style.setProperty('--hero-from-scale', String(tray.width / bounds.width));
        }
        slot.style.setProperty('--hero-to-x', `${orbX - bounds.left - bounds.width / 2}px`);
        slot.style.setProperty('--hero-to-y', `${orbY - bounds.top}px`);
      });
    }
  }, [state.phase]);

  function choose(card: TarotDraw, index: number) {
    if (state.phase !== 'choosing' || selectedIds.current.has(card.id) || selectedIds.current.size >= 3) return;
    const slotIndex = selectedIds.current.size;
    selectedIds.current.add(card.id);
    const from = deckButtons.current[index]?.getBoundingClientRect();
    const to = traySlots.current[slotIndex]?.getBoundingClientRect();
    dispatch({ type: 'pick', id: card.id });
    if (from) setSparkPulse({key:slotIndex+1,x:from.left+from.width/2,y:from.top+from.height/2});
    if (!reduced && from && to) {
      setFlights(items => [...items, { id: card.id, left: from.left, top: from.top, width: from.width,
        x: to.left - from.left, y: to.top - from.top, scale: to.width / from.width }]);
      flightTimers.current.push(window.setTimeout(() => setFlights(items => items.filter(item => item.id !== card.id)), TAROT_TIMINGS.settling));
    }
  }

  const hero = ['presenting', 'revealing', 'reading', 'returning', 'complete'].includes(state.phase);
  const showDeck = ['dealing', 'choosing', 'settling', 'collecting'].includes(state.phase);
  const canChoose = state.phase === 'choosing';
  const focusedIndex = focusChoice ?? Math.max(0,state.revealed-1);
  const focusedDraw = state.selected[focusedIndex];
  const focusedCard = focusedDraw && getTarotCard(focusedDraw.id);

  return <section ref={root} className="tr-page" data-tarot-phase={state.phase}
    data-tarot-selected={state.selected.length} data-tarot-revealed={state.revealed} aria-labelledby="tarot-heading">
    <div className="tr-toolbar">
      <button type="button" className="tr-back" onClick={onCancel}><ArrowLeft size={16}/>返回输入框</button>
      <div className="tr-mode-switch" role="group" aria-label="占卜玩法">
        <button type="button" aria-pressed="true"><Sparkles size={14}/>塔罗占卜</button>
        {onMode && <button type="button" aria-pressed="false" onClick={() => onMode('zodiac')}>星座食占</button>}
      </div>
    </div>
    <div className="tr-intent">{inspiration ? <q>{inspiration}</q> : '还没想好吃什么？让三张牌带来一点启发。'}</div>
    <div className="tr-host-zone">
      <div ref={host} className="tr-host" data-tarot-host><DivinerPortrait alt="英短蓝金渐层小猫占卜师，轻抚水晶球"/>
        <span className="tr-orb-halo" aria-hidden="true"/>
        <span className="tr-magic-ring" aria-hidden="true"/>
        <span className="tr-spell-stars" aria-hidden="true">{Array.from({length:8}, (_, i) => <i key={i} style={{'--spark':i} as CSSProperties}>✦</i>)}</span>
      </div>
      <div className="tr-host-copy"><span className="tr-host-label"><Sparkles size={14}/>小猫的魔法餐桌</span>
        <h1 id="tarot-heading">{hero ? '三张牌，三份小小的启发' : '把今晚的灵感，交给三张牌'}</h1>
        <p className="tr-host-speech" role={state.phase === 'reading' ? undefined : 'status'}>{state.phase === 'reading'
          ? state.paused ? '慢慢读，灵感不会溜走。' : `${state.countdown} 秒后，去看看适合你的菜`
          : hostLines[state.phase]}</p>
        {state.phase === 'reading' && <div className="tr-reading-actions"><div>
          <button type="button" className="tr-pause" onClick={() => dispatch({ type: 'pause' })}>
            {state.paused ? <Play size={15}/> : <Pause size={15}/>}<span>{state.paused ? '继续倒计时' : '暂停阅读'}</span></button>
          <button type="button" className="tr-primary" onClick={() => dispatch({ type: 'continue' })}>立即进入推荐<ArrowRight size={15}/></button>
        </div></div>}
      </div>
      {!hero && <div className="tr-tray" role="group" aria-label="已选择的三张牌">
        {[0, 1, 2].map(index => <span key={index} ref={element => { traySlots.current[index] = element; }} className="tr-tray-slot" data-filled={Boolean(state.selected[index])}>
          {state.selected[index] ? <span className="tr-reserved-card"><CardBack/></span> : <span className="tr-slot-number">{index + 1}</span>}
        </span>)}
        <span className="tr-tray-count">已选 {state.selected.length} / 3</span>
      </div>}
    </div>

    <div className="tr-workspace">{error ? <div className="tr-error" role="alert"><p>{error}</p><button type="button" onClick={onCancel}>返回输入框</button></div>
      : hero ? <div className="tr-reading" role="group" aria-label="三张牌的解读">
        <div className="tr-hero-grid" role="tablist" aria-label="选择要读的牌" onKeyDown={event => {
          if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key) || !state.revealed) return;
          event.preventDefault();
          const next=event.key==='Home'?0:event.key==='End'?state.revealed-1
            :(focusedIndex+(event.key==='ArrowRight'?1:-1)+state.revealed)%state.revealed;
          setFocusChoice(next);
          root.current?.querySelector<HTMLButtonElement>('#tarot-tab-'+state.selected[next].id)?.focus({preventScroll:true});
        }}>{state.selected.map((draw, index) => {
          const card = getTarotCard(draw.id)!;
          const open = index < state.revealed;
          return <article key={draw.id} className="tr-reading-card" data-revealed={open} data-focused={open && index===focusedIndex} role="presentation">
            <div ref={element => { heroSlots.current[index] = element; }} className="tr-hero-slot" style={{'--card-order':index} as CSSProperties}>
              <div className="tr-flip-card"><div className="tr-flip-back"><CardBack/></div>
                <div className="tr-flip-front" aria-hidden={!open}><img src={tarotImage(draw.id)} width={704} height={1120} alt={card.nameZh + '塔罗牌面'}
                  data-reversed={draw.orientation === 'reversed'} draggable={false}/></div>
            </div><span className="tr-reveal-sparks" aria-hidden="true">✦{Array.from({length:8}, (_, spark) => <i key={spark} style={{'--spark':spark} as CSSProperties}>✧</i>)}</span>
            </div>
            <button className="tr-card-focus" id={'tarot-tab-'+draw.id} type="button" role="tab" disabled={!open}
              aria-selected={open && focusedIndex===index} aria-controls="tarot-interpretation" tabIndex={focusedIndex===index?0:-1}
              onClick={() => setFocusChoice(index)}>
              {open ? <><strong>{card.nameZh}</strong><span>{draw.orientation === 'upright' ? '正位' : '逆位'}</span></> : <span>第{index+1}张 · 待揭晓</span>}
            </button>
          </article>;
        })}</div>
        <div className="tr-card-interpretation tr-description" id="tarot-interpretation" role="tabpanel"
          aria-labelledby={focusedDraw ? 'tarot-tab-'+focusedDraw.id : undefined} aria-live="polite" tabIndex={0}>
          {focusedCard && focusedIndex<state.revealed ? <>
            <p className="tr-source-meaning"><span>牌面的意思</span>{focusedCard.meaning[focusedDraw.orientation]}</p>
            <p className="tr-food-hint"><span>给这一餐的启发</span>{focusedCard.culinaryPrompt[focusedDraw.orientation]}</p>
            <small>轻点上方的牌，分别看看三份启发。</small>
          </> : <p className="tr-description-wait">等小猫轻轻揭开第一张牌…</p>}
        </div>
        {state.phase === 'returning' && <p className="tr-return-message" role="status">把三张牌的启发带上，开始准备这一餐…</p>}
      </div> : <>
        {showDeck ? <div className="tr-deck" role="group" aria-label="从牌阵中选择三张牌">{state.pile.map((card, index) => {
          const picked = state.selected.some(item => item.id === card.id);
          return <span key={card.id} className="tr-deck-slot"><button ref={element => { deckButtons.current[index] = element; }} type="button"
            className="tr-card-pick" data-tarot-pick={card.id} data-selected={picked}
            style={{'--card-order': index, '--card-tilt': ((index % 3) - 1) * 1.7 + 'deg'} as CSSProperties}
            disabled={!canChoose || picked} aria-label={`选择第${index + 1}张牌`} onClick={() => choose(card, index)}><CardBack/>
          </button></span>;
        })}</div> : <div className="tr-spell-stage" aria-hidden="true"><span>✧</span><i/><span>✦</span><i/><span>✧</span></div>}
        <p className="tr-pick-progress" role="status">{canChoose ? `凭直觉选择三张 · 已选 ${state.selected.length} 张` : state.phase === 'collecting' ? '把余下的牌轻轻收好…' : state.phase === 'settling' ? '三张牌都选好啦！' : '小猫正在为你准备牌阵…'}</p>
      </>}</div>
    <button type="button" className="tr-preferences" onClick={onPreferences}>看看我的饮食偏好</button>
    {flights.map(flight => <span key={flight.id} className="tr-card-flight" aria-hidden="true" style={{left:flight.left, top:flight.top, width:flight.width,
      '--flight-x':`${flight.x}px`, '--flight-y':`${flight.y}px`, '--flight-scale':flight.scale} as CSSProperties}><CardBack/><span className="tr-flight-spark">✦</span>
      <span className="tr-pick-burst">{Array.from({length:8}, (_, spark) => <i key={spark} style={{'--spark':spark} as CSSProperties}>✦</i>)}</span></span>)}
    <TarotParticles root={root} host={host} phase={state.phase} revealed={state.revealed} pulse={sparkPulse}/>
  </section>;
}
