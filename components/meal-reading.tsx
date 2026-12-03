'use client';

import { useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { Leaf, SlidersHorizontal, Soup, Sparkle, Sun, Wheat } from 'lucide-react';
import { dayKey, hash } from '@/lib/client';
import { isDessert } from '@/lib/blindbox';
import type { Recipe } from '@/lib/recipes';

type MealReadingProps = {
  candidates: Recipe[];
  ready: boolean;
  onPreferences: () => void;
  renderRecipe: (recipe: Recipe) => ReactNode;
  tastes: string[];
  identity: string;
};

type ReadingState = { recipeId: string; previousId: string; round: number };
const initialReading: ReadingState = { recipeId: '', previousId: '', round: 0 };
const sessionChange = 'meal-reading-change';
const temporaryReadings = new Map<string, string>();
const mealCategories = new Set(['主食', '热菜', '凉菜', '汤羹', '早餐', '西式早餐', '中式早餐']);
const cardArt = [
  { icon: Wheat, name: '麦穗', theme: 'grain' },
  { icon: Soup, name: '汤碗', theme: 'bowl' },
  { icon: Leaf, name: '青叶', theme: 'leaf' },
];

function subscribeReading(listener: () => void) {
  window.addEventListener(sessionChange, listener);
  window.addEventListener('storage', listener);
  return () => {
    window.removeEventListener(sessionChange, listener);
    window.removeEventListener('storage', listener);
  };
}

function sessionSnapshot(key: string) {
  if (temporaryReadings.has(key)) return temporaryReadings.get(key)!;
  try { return sessionStorage.getItem(key) ?? ''; } catch { return ''; }
}

function readSession(raw: string): ReadingState {
  try {
    if (raw) {
      const data = JSON.parse(raw) as ReadingState;
      if (typeof data.recipeId === 'string' && typeof data.previousId === 'string'
        && Number.isSafeInteger(data.round) && data.round >= 0) return data;
    }
  } catch { /* Drawing is available without browser storage. */ }
  return initialReading;
}

function readingFor(recipe: Recipe, tastes: string[]) {
  const taste = recipe.tastes.find(item => tastes.includes(item)) || recipe.tastes[0] || '家常';
  const ingredient = recipe.ingredients.find(item => item.name === recipe.luckyIngredient)
    || recipe.ingredients.find(item => item.name.includes(recipe.luckyIngredient))
    || recipe.ingredients[0];
  const ingredientName = ingredient?.name.split(/[（(]/)[0] || recipe.title;
  const opening = [
    { match: /酸/, text: '借一点酸，唤醒今天的胃口。' },
    { match: /辣|咖喱/, text: '给寻常的一餐添上一点热烈。' },
    { match: /清|淡/, text: '放轻调味，让食材自己说话。' },
    { match: /甜/, text: '给今天留一口回甘。' },
    { match: /香/, text: '厨房里的香气，是今天的开场。' },
    { match: /鲜/, text: '把这一口鲜，留给刚上桌的时候。' },
  ].find(line => line.match.test(taste))?.text || '今天，认真做一顿喜欢的饭。';
  return { taste, text: opening + '这一签，从' + ingredientName + '开始。' };
}

export default function MealReading({ candidates, ready, onPreferences, renderRecipe, tastes, identity }: MealReadingProps) {
  const storageKey = 'sl-meal-reading:' + identity + ':' + dayKey();
  const snapshot = useSyncExternalStore(subscribeReading,
    () => ready ? sessionSnapshot(storageKey) : null, () => null);
  const current = useMemo(() => snapshot === null ? null : readSession(snapshot), [snapshot]);
  const heading = useRef<HTMLHeadingElement>(null);
  const firstCard = useRef<HTMLButtonElement>(null);
  const focusNext = useRef<'result' | 'cards' | null>(null);

  const pool = useMemo(() => candidates.filter(recipe =>
    mealCategories.has(recipe.category) && !recipe.alcohol && !isDessert(recipe)
  ), [candidates]);
  const result = current && pool.find(recipe => recipe.id === current.recipeId);
  const cards = useMemo(() => {
    const choices = pool.length > 1 && current?.previousId ? pool.filter(item => item.id !== current.previousId) : pool;
    const seed = storageKey + '/' + (current?.round ?? 0) + '/';
    return choices.map(recipe => ({
      recipe,
      rank: hash(seed + recipe.id),
      preferred: recipe.tastes.some(taste => tastes.includes(taste)),
    })).sort((a, b) => Number(b.preferred) - Number(a.preferred) || a.rank - b.rank)
      .slice(0, 3).map(item => item.recipe);
  }, [pool, current, storageKey, tastes]);

  useEffect(() => {
    if (focusNext.current === 'result' && result) heading.current?.focus();
    else if (focusNext.current === 'cards' && !result) firstCard.current?.focus();
    focusNext.current = null;
  }, [result]);

  function save(value: ReadingState) {
    const raw = JSON.stringify(value);
    try {
      sessionStorage.setItem(storageKey, raw);
      temporaryReadings.delete(storageKey);
    } catch { temporaryReadings.set(storageKey, raw); }
    window.dispatchEvent(new Event(sessionChange));
  }

  if (result && current) {
    const reading = readingFor(result, tastes);
    return <section className="mr-page mr-opened" aria-labelledby="meal-reading-result">
      <div className="mr-result">
        <div className="mr-seal" aria-hidden="true"><Sparkle/><Soup/><Sparkle/></div>
        <div className="mr-answer">
          <p className="mr-eyebrow"><span className="mr-rule"/>{reading.taste}签</p>
          <h1 id="meal-reading-result" ref={heading} tabIndex={-1}>{result.title}</h1>
          <p className="mr-meaning">{reading.text}</p>
        </div>
        <button className="mr-again" onClick={() => {
          focusNext.current = 'cards';
          save({ recipeId: '', previousId: result.id, round: current.round + 1 });
        }}>再抽一签</button>
      </div>
      <div className="mr-recipe">{renderRecipe(result)}</div>
    </section>;
  }

  const empty = Boolean(current && !pool.length);
  const visibleArt = current ? cardArt.slice(0, cards.length) : cardArt;
  return <section className="mr-page" aria-labelledby="meal-reading-question">
    <div className="mr-sheet">
      <div className="mr-copy">
        <p className="mr-eyebrow"><Sun aria-hidden="true"/>今日食签</p>
        <h1 id="meal-reading-question">今天这顿，<br/><em>吃什么？</em></h1>
        <p className="mr-guide">{empty ? '现有饮食偏好下，暂时没有合适的菜。' : '想着今天这一餐，凭直觉选一张食签。'}</p>
        <button type="button" className="mr-prefs" onClick={onPreferences}><SlidersHorizontal aria-hidden="true"/>{empty ? '调整饮食偏好' : '设置口味与忌口'}</button>
      </div>
      <div className="mr-stage">
        <div className="mr-orbit" aria-hidden="true"/><div className="mr-orbit mr-orbit-small" aria-hidden="true"/>
        {empty ? <div className="mr-empty" aria-hidden="true"><Soup/></div>
          : <div className="mr-deck" role="group" aria-label="选一张食签" aria-busy={!current} data-count={visibleArt.length}>
            {visibleArt.map(({ icon: Icon, name, theme }, index) => <button
              key={theme} ref={index === 0 ? firstCard : undefined}
              className={'mr-card mr-card-' + theme} type="button" disabled={!current}
              aria-label={'抽取' + name + '图案的食签'} onClick={() => {
                if (!current || !cards[index]) return;
                focusNext.current = 'result';
                save({ ...current, recipeId: cards[index].id });
              }}>
              <span className="mr-frame" aria-hidden="true">
                <Sparkle className="mr-card-star"/><span className="mr-motif"><Icon/></span><Sparkle className="mr-card-star"/>
              </span>
            </button>)}
          </div>}
      </div>
    </div>
  </section>;
}
