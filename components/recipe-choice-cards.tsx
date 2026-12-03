'use client';

import type { CSSProperties } from 'react';
import { ArrowUpRight, Check, ChevronDown, Clock3, Sparkles } from 'lucide-react';
import type { RecipeRecommendationProof, RecipeRecommendations } from '@/lib/ai/tasks';
import type { Recipe } from '@/lib/recipes';
import { FoodImage } from './ui';
import './recipe-choice-cards.css';

export type RecipeChoiceCardsProps = {
  selection: RecipeRecommendations;
  candidates: Recipe[];
  visibleCount: number;
  onChooseRecipe: (recipe: Recipe) => void;
  disabled?: boolean;
};

function evidenceLabel(point: RecipeRecommendationProof['matched'][number]) {
  if (point.source === 'idea') return '你的想法';
  if (point.source === 'preference') return '饮食条件';
  const direction = point.orientation === 'upright' ? '正位' : point.orientation === 'reversed' ? '逆位' : '';
  return [point.cardName || '牌面启发', direction].filter(Boolean).join(' · ');
}

function ChoiceEvidence({ proof }: { proof?: RecipeRecommendationProof }) {
  if (!proof) return null;
  return <details className="rcc-proof" data-recipe-proof="true">
    <summary><Sparkles size={13}/><span>为什么是它</span><ChevronDown size={13}/></summary>
    <div className="rcc-proof-body">
      {proof.matched.length > 0 && <ol>{proof.matched.map((point,index) => <li key={index}
        data-proof-source={point.source} data-proof-card-id={point.cardId}>
        <span className="rcc-evidence-label">{evidenceLabel(point)}</span>
        <p><strong>{point.condition}</strong><span className="rcc-evidence-arrow" aria-hidden="true">→</span><span>{point.fact}</span></p>
      </li>)}</ol>}
      {proof.caveat && <p className="rcc-caveat">{proof.caveat}</p>}
    </div>
  </details>;
}

/** Cards are mounted only as the parent presentation queue releases each choice. */
export default function RecipeChoiceCards({ selection, candidates, visibleCount, onChooseRecipe, disabled = false }: RecipeChoiceCardsProps) {
  const byId = new Map(candidates.map(recipe => [recipe.id, recipe]));
  const ids = [...new Set([selection.primary, ...selection.candidates])];
  const choices = ids.map(id => byId.get(id)).filter((recipe): recipe is Recipe => Boolean(recipe));
  const count = Math.max(0, Math.min(choices.length, Math.floor(visibleCount)));
  if (!choices.length || count === 0) return null;

  return <section className="rcc-choices" aria-label="选一道菜，继续聊做法" data-recipe-choices="true">
    <div className="rcc-intro"><span><Sparkles size={14}/>这一餐，挑你喜欢的</span><p>点一张，让小猫接着讲做法。</p></div>
    <div className="rcc-deck" style={{ '--choice-total': choices.length } as CSSProperties}>
      {choices.slice(0,count).map((recipe,index) => {
        const primary = recipe.id === selection.primary;
        const proof = selection.proofs?.[recipe.id];
        const reason = selection.reasons[recipe.id]
          || (proof?.matched[0] ? proof.matched[0].condition + '，' + proof.matched[0].fact : '这份旧推荐未保存详细依据，可以重新推荐确认。');
        return <article key={recipe.id} className={'rcc-card' + (primary ? ' rcc-primary' : '')}
          data-recipe-id={recipe.id} data-recipe-primary={primary ? 'true' : undefined} data-choice-index={index}>
          <button type="button" className="rcc-card-main" data-recipe-choice={recipe.id}
            aria-label={'查看' + recipe.title + '做法'} disabled={disabled} onClick={() => onChooseRecipe(recipe)}>
            <span className="rcc-picture"><FoodImage recipe={recipe}/><span className="rcc-badge">{primary ? <><Sparkles size={11}/>小猫主推</> : '另一种选择'}</span></span>
            <span className="rcc-main-copy"><h3>{recipe.title}</h3>
              <span className="rcc-meta"><Clock3 size={12}/>{recipe.time}分钟<span>·</span>{recipe.difficulty}</span>
              <span className="rcc-reason" data-recipe-reason="true">{reason}</span>
              <span className="rcc-comparison" data-recipe-comparison="true"><Check size={12}/><span>{proof?.comparison || '这份旧推荐没有保存候选比较，可重新推荐查看依据。'}</span></span>
              <span className="rcc-cta">选这道，聊做法<ArrowUpRight size={16}/></span>
            </span>
          </button>
          <ChoiceEvidence proof={proof}/>
        </article>;
      })}
    </div>
    {choices.length > 1 && <p className="rcc-swipe-hint" aria-hidden="true">左右看看，选一张喜欢的。</p>}
  </section>;
}
