'use client';

import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { ArrowLeft, ArrowRight, Orbit, SlidersHorizontal, Sparkles } from 'lucide-react';
import { seasonOf, signs } from '@/lib/astro';
import type { RecipeReading } from '@/lib/ai/tasks';
import { dayKey, hash } from '@/lib/client';
import type { Recipe } from '@/lib/recipes';
import { ritualRecipes } from '@/lib/recipe-inspiration';
import { ZodiacIcon } from './food-icons';
import { FoodImage } from './ui';
import DivinerPortrait from './kitchen-home/DivinerPortrait';
import TarotRitual from './tarot-ritual';

export type RitualReading = RecipeReading;

type RitualProps = {
  mode: RitualReading['mode'];
  candidates: Recipe[];
  tastes: string[];
  inspiration: string | null;
  reading: RitualReading | null;
  onRead: (reading: RitualReading | null) => void;
  onMode: (mode: RitualReading['mode']) => void;
  onComplete: (reading: RitualReading) => void;
  onCancel: () => void;
  onPreferences: () => void;
  catOrigin?: { left: number; top: number; width: number };
};

const elements = [
  { name: '土', colors: ['yellow', 'orange'], word: '从一味熟悉的食材开始，让今晚的餐桌踏实一点。' },
  { name: '风', colors: ['white', 'green'], word: '顺着好奇心，给熟悉的餐桌换一种味道。' },
  { name: '水', colors: ['green', 'white'], word: '给自己留一点从容，把喜欢的味道慢慢做出来。' },
  { name: '火', colors: ['red', 'orange'], word: '给这顿饭添一点热闹，先从最抢眼的颜色找灵感。' },
];

function keyIngredient(recipe: Recipe) {
  return recipe.ingredients.find(item => recipe.luckyIngredient && item.name.includes(recipe.luckyIngredient))?.name
    || recipe.ingredients[0]?.name || recipe.luckyIngredient || recipe.title;
}

function dishTaste(recipe: Recipe, tastes: string[]) {
  return recipe.tastes.find(taste => tastes.includes(taste)) || recipe.tastes[0] || '家常';
}

function rankedRecipes(pool: Recipe[], seed: string, tastes: string[], colors: string[] = [], inspiration = '') {
  const season = seasonOf(dayKey());
  return pool.map(recipe => ({
    recipe,
    score: recipe.ingredients.filter(item => item.name.length > 1 && inspiration.includes(item.name)).length * 6
      + Number(recipe.tastes.some(item => inspiration.includes(item))) * 5
      + Number(recipe.tastes.some(item => tastes.includes(item))) * 4
      + Number(colors.includes(recipe.color)) * 2
      + Number(recipe.seasons.includes(season)) * .5
      + hash(seed + '/' + recipe.id) / 4294967296 * 2,
  })).sort((a, b) => b.score - a.score).map(item => item.recipe);
}

function useReveal(reading: RitualReading | null, reveal: (reading: RitualReading) => void) {
  useEffect(() => {
    if (!reading) return;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const timer = window.setTimeout(() => reveal(reading), reducedMotion ? 0 : 850);
    return () => window.clearTimeout(timer);
  }, [reading, reveal]);
}

function Zodiac({ pool, tastes, inspiration, reveal }: { pool: Recipe[]; tastes: string[]; inspiration: string | null; reveal: (reading: RitualReading) => void }) {
  const [selected, setSelected] = useState<number | null>(null);
  const [casting, setCasting] = useState<RitualReading | null>(null);
  useReveal(casting, reveal);
  function cast() {
    if (selected === null || casting) return;
    const element = elements[selected % elements.length];
    const sign = signs[selected] + '座';
    const [recipe] = rankedRecipes(pool, dayKey() + '/' + sign, tastes, element.colors, inspiration || '');
    setCasting({
      mode:'zodiac', title: sign + ' · ' + dishTaste(recipe, tastes), recipeId: recipe.id,
      meaning: sign + '的' + element.name + '象食占：' + element.word + '今日的食材是' + keyIngredient(recipe) + '，灵感菜是「' + recipe.title + '」。',
    });
  }
  return <div className="rr-celestial" data-casting={Boolean(casting)}>
    <div className="rr-dial" role="group" aria-label="选择你的星座">
      <div className="rr-dial-ring" aria-hidden="true"/>
      <div className="rr-planet" aria-live="polite">{selected === null
        ? <><Orbit size={32} aria-hidden="true"/><span>选一个星座</span></>
        : <><ZodiacIcon index={selected}/><span>{signs[selected]}座</span></>}
      </div>
      {signs.map((sign, index) => {
        const angle = index * Math.PI / 6;
        const position: CSSProperties = { left: (50 + 41.5 * Math.sin(angle)) + '%', top: (50 - 41.5 * Math.cos(angle)) + '%' };
        return <button type="button" key={sign} className="rr-star" style={position}
          disabled={Boolean(casting)}
          aria-pressed={selected === index} aria-label={sign + '座'} onClick={() => setSelected(index)}>
          <ZodiacIcon index={index}/><span>{sign}</span>
        </button>;
      })}
    </div>
    <button type="button" className="rr-primary" disabled={selected === null || Boolean(casting)} onClick={cast}><Sparkles size={16}/>{casting ? '星光正在汇拢…' : '解读星盘'}</button>
    {casting && <p className="rr-progress" role="status">让星光为这一餐挑一味灵感…</p>}
  </div>;
}

function RitualSession({ mode, candidates, tastes, inspiration, reading, onRead, onMode, onComplete, onCancel, onPreferences }: RitualProps) {
  const pool = useMemo(() => ritualRecipes(candidates, inspiration), [candidates, inspiration]);
  const sent = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const result = reading && pool.find(recipe => recipe.id === reading.recipeId);
  const cardMode = mode === 'cards';

  useEffect(() => { heading.current?.focus({preventScroll:true}); }, [result]);

  return <section className={'rr-page rr-' + mode} aria-labelledby="recipe-ritual-heading">
    <div className="rr-toolbar">
    <button className="rr-back" type="button" onClick={onCancel}><ArrowLeft size={16}/>返回输入框</button>
    <div className="rr-mode-tabs" role="group" aria-label="占卜玩法">
      {([{id:'cards',label:'抽食签'}, {id:'zodiac',label:'星座食占'}] as const).map(({id,label}) =>
        <button key={id} type="button" aria-pressed={id === mode} onClick={() => { if (id !== mode) onMode(id); }}>{label}</button>)}
    </div></div>
    <div className="rr-intent"><Sparkles size={15} aria-hidden="true"/>{inspiration ? <q>{inspiration}</q> : <span>这餐交给占卜决定</span>}</div>
    {!pool.length ? <div className="rr-empty">
      <h1 id="recipe-ritual-heading" ref={heading} tabIndex={-1}>还没有符合条件的菜</h1>
      <p>{inspiration ? '这份灵感和当前饮食条件下，暂时没有合适的食签。可以回去改改灵感，或调整饮食偏好。' : '可以调整本次用时或饮食偏好，再来占一餐。'}</p>
      <button type="button" className="rr-primary" onClick={onPreferences}><SlidersHorizontal size={16}/>调整饮食偏好</button>
    </div> : result && reading ? <div className="rr-reveal">
      <div className="rr-result-art" aria-hidden="true"><FoodImage recipe={result}/></div>
      <div className="rr-reveal-copy">
        <span className="rr-label"><Sparkles size={15}/>{reading.title}</span>
        <h1 id="recipe-ritual-heading" ref={heading} tabIndex={-1}>{result.title}</h1>
        <p>{reading.meaning}</p>
        {inspiration && <p className="rr-result-direction">顺着你的想法，把这份食签变成更合口味的做法。</p>}
        <button type="button" className="rr-primary" onClick={() => {
          if (sent.current) return;
          sent.current = true;
          onComplete(reading);
        }}>把这道灵感做成菜谱<ArrowRight size={16}/></button>
        <button type="button" className="rr-redraw" onClick={() => onRead(null)}>{cardMode ? '重新抽签' : '重新占卜'}</button>
      </div>
    </div> : <div className="rr-stage">
      <h1 id="recipe-ritual-heading" ref={heading} tabIndex={-1}>{cardMode ? '翻开这一餐的食签' : '点亮这一餐的星光'}</h1>
      <div className="rr-guide"><DivinerPortrait className="rr-guide-cat"/>
        <p>{cardMode ? '小猫陪你挑一餐，凭直觉翻一张吧。' : '选一个星座，让星光帮你挑选食材与口味。'}</p></div>
      <Zodiac pool={pool} tastes={tastes} inspiration={inspiration} reveal={onRead}/>
    </div>}
  </section>;
}

export default function RecipeRitual(props: RitualProps) {
  if (props.mode === 'cards') return <TarotRitual inspiration={props.inspiration} reading={props.reading}
    onRead={props.onRead} onComplete={props.onComplete} onCancel={props.onCancel}
    onPreferences={props.onPreferences} onMode={props.onMode} catOrigin={props.catOrigin}/>;
  return <RitualSession key={props.mode} {...props}/>;
}
