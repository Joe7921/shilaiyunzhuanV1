'use client';

import { useRef, useState } from 'react';
import { Camera, Check, ChefHat, Clock3, Heart, Minus, Plus } from 'lucide-react';
import type { Recipe } from '@/lib/recipes';
import { RecipePitfalls } from './planner/pitfalls';
import {CookButton} from './fridge/cook';
import ShareButton from './share-button';
import { FoodImage } from './ui';

type RecipeDetailProps = {
  userId:string|null; profileLoading:boolean;
  recipe: Recipe;
  restricted: boolean;
  favorite: boolean;
  onFavorite: () => void;
  onRecord: () => void;
  onAlternative: (id: string) => void;
};

export default function RecipeDetail({
  userId,profileLoading,recipe, restricted, favorite, onFavorite, onRecord, onAlternative,
}: RecipeDetailProps) {
  const [servings, setServings] = useState(recipe.servings);
  const [done, setDone] = useState<number[]>([]);
  const methodHeading = useRef<HTMLHeadingElement>(null);
  const scale = servings / recipe.servings;
  const maxServings = Math.max(8, recipe.servings);

  function toggleStep(index: number) {
    setDone(current => current.includes(index)
      ? current.filter(step => step !== index)
      : [...current, index]);
  }

  return (
    <article className="kitchen-recipe" aria-label={recipe.title + '菜谱'}>
      <header className="kitchen-recipe-intro">
        <FoodImage recipe={recipe} className="kitchen-recipe-photo" />
        <div className="kitchen-recipe-info">
          <p className="kitchen-recipe-origin">{recipe.cuisine} · {recipe.category}</p>
          <p className="kitchen-recipe-description">{recipe.description}</p>
          <div className="kitchen-recipe-facts">
            <span><Clock3 size={15} />{recipe.time} 分钟</span>
            <span><ChefHat size={15} />{recipe.difficulty}</span>
          </div>
          <div className="kitchen-recipe-actions">
            <button type="button" className="kitchen-line-button" aria-pressed={favorite} onClick={onFavorite}>
              <Heart size={17} fill={favorite ? 'currentColor' : 'none'} />{favorite ? '已收藏' : '收藏菜谱'}
            </button>
            <ShareButton recipe={recipe} />
          </div>
        </div>
      </header>

      {recipe.alcohol && (
        <div className="kitchen-recipe-warning">
          含酒精，加热后仍有酒精残留。
          {recipe.alternativeId && (
            <button type="button" className="text-button" onClick={() => onAlternative(recipe.alternativeId!)}>
              查看无酒精做法
            </button>
          )}
        </div>
      )}

      <div className="kitchen-recipe-columns">
        <section className="kitchen-ingredients" aria-label="食材">
          <div className="kitchen-section-title">
            <h3>食材</h3>
            <div className="kitchen-servings">
              <button type="button" aria-label="减少人数" disabled={servings <= 1} onClick={() => setServings(value => Math.max(1, value - 1))}><Minus size={15} /></button>
              <span aria-live="polite">{servings} 人份</span>
              <button type="button" aria-label="增加人数" disabled={servings >= maxServings} onClick={() => setServings(value => Math.min(maxServings, value + 1))}><Plus size={15} /></button>
            </div>
          </div>
          <button type="button" className="kitchen-skip-ingredients" onClick={() => methodHeading.current?.focus()}>跳到做法 ↓</button>
          <dl className="kitchen-ingredient-list">
            {recipe.ingredients.map((ingredient, index) => (
              <div key={ingredient.name + index}>
                <dt>{ingredient.name}</dt>
                <dd>{Number((ingredient.amount * scale).toFixed(2))} {ingredient.unit}</dd>
              </div>
            ))}
          </dl>
          {!profileLoading&&<CookButton key={recipe.id+'-'+servings} userId={userId} seed={{title:recipe.title,recipeId:recipe.id,servings,items:recipe.ingredients.map(i=>({...i,amount:Number((i.amount*scale).toFixed(6))}))}}/>}
          {recipe.allergens.length > 0 && <p className="kitchen-ingredients-note">过敏原：{recipe.allergens.join('、')}。调味料请核对包装配料。</p>}
          {recipe.tools.length > 0 && <p className="kitchen-ingredients-note">厨具：{recipe.tools.join('、')}</p>}
        </section>

        <section className="kitchen-method" aria-label="做法">
          <div className="kitchen-section-title">
            <h3 ref={methodHeading} tabIndex={-1}>做法</h3>
            <span className="kitchen-step-count" aria-live="polite">已完成 {done.length} / {recipe.steps.length} 步</span>
          </div>
          <ol className="kitchen-steps">
            {recipe.steps.map((step, index) => (
              <li key={index}>
                <button type="button" aria-pressed={done.includes(index)}
                  aria-label={(done.includes(index) ? '取消完成第' : '完成第') + (index + 1) + '步：' + step}
                  onClick={() => toggleStep(index)}>
                  <span className="kitchen-step-mark" aria-hidden="true">{done.includes(index) ? <Check size={16} /> : index + 1}</span>
                  <span>{step}</span>
                </button>
              </li>
            ))}
          </ol>
          {recipe.tip && <p className="kitchen-recipe-tip"><strong>做菜提示</strong>{recipe.tip}</p>}
          <button type="button" className="kitchen-ink-button kitchen-record-meal" onClick={onRecord}>
            <Camera size={17} />{done.length === recipe.steps.length ? '做好了，记录这一餐' : '记录这一餐'}
          </button>
        </section>
      </div>

      <footer className="kitchen-recipe-footnotes">
        <RecipePitfalls recipe={recipe} restricted={restricted} />
        <details>
          <summary>菜谱信息与来源</summary>
          <div className="kitchen-recipe-notes">
            <p>{[...recipe.tags, ...recipe.tastes, ...recipe.seasons].join(' · ')}</p>
            {recipe.tradition && <p>{recipe.tradition}</p>}
            {recipe.activeMinutes !== undefined && <p>动手约 {recipe.activeMinutes} 分钟，总耗时 {recipe.time} 分钟。</p>}
            <p>约 {Math.round(recipe.kcal / recipe.servings)} 千卡 / 人。{recipe.kcalBasis || '热量按整份原料和用油估算，再按人数均分。'}</p>
            {recipe.recipeSource && <p>做法参考 <a href={recipe.recipeSource} target="_blank" rel="noreferrer">{recipe.recipePublisher || '查看原文'}</a></p>}
            <p>{recipe.imageCredit}
              {recipe.imageSource && <> · <a href={recipe.imageSource} target="_blank" rel="noreferrer">原照片</a></>}
              {recipe.imageLicenseUrl && <> · <a href={recipe.imageLicenseUrl} target="_blank" rel="noreferrer">图片许可</a></>}
            </p>
          </div>
        </details>
      </footer>
    </article>
  );
}
