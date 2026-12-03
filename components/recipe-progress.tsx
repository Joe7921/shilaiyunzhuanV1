'use client';

import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { Check, ChevronDown, LoaderCircle, Sparkles, Square } from 'lucide-react';
import type { RecipeChatEvent, RecipeRecommendations } from '@/lib/ai/tasks';
import type { Recipe } from '@/lib/recipes';
import { phaseNarration, type PresentedPhase } from '@/lib/ai/recipe-presentation';
import DivinerPortrait from './kitchen-home/DivinerPortrait';
import RecipeChoiceCards from './recipe-choice-cards';
import './recipe-progress.css';

export type CatOrigin = { left: number; top: number; width: number };
export type ProgressPhase = Extract<RecipeChatEvent, {type:'phase'}> & Partial<Pick<PresentedPhase,'narration'|'visibleText'|'toolVisible'>>;
export type RecommendationRun = {
  id: string;
  status: 'running' | 'complete' | 'stopped' | 'error';
  phases: ProgressPhase[];
  recommend: boolean;
  recommendations?: RecipeRecommendations;
  visibleChoices?: number;
  message?: string;
  loginHref?: string;
};

export function ConversationHost({ origin, busy }: { origin: CatOrigin | null; busy: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = host.current;
    if (!element || !origin || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const target = element.getBoundingClientRect();
    const animation = element.animate([
      {transform:`translate(${origin.left - target.left}px, ${origin.top - target.top}px) scale(${origin.width / target.width})`},
      {transform:'translate(0, 0) scale(1)'},
    ], {duration:650, easing:'cubic-bezier(.22,.7,.25,1)', fill:'backwards'});
    return () => animation.cancel();
  }, [origin]);
  return <div className="rp-host-row" data-busy={busy}>
    <div ref={host} className="rp-host" data-chat-host="true"><DivinerPortrait alt="英短蓝金渐层占卜师小猫"/></div>
    <div className="rp-greeting"><span><Sparkles size={14}/>小猫的灵感餐桌</span>
      <p>{busy ? '把牌里的灵感，慢慢变成这一餐。' : '灵感已经上桌，接着聊聊怎么做吧。'}</p></div>
  </div>;
}

function toolSummary(phase:ProgressPhase) {
  if (phase.phase === 'cards') return '三张塔罗牌 · 牌义与正逆位';
  if (phase.phase === 'idea') return '你的灵感方向';
  if (phase.phase === 'context') return '节气与饮食偏好';
  if (phase.phase === 'catalog') return phase.content.match(/找到\d+道菜/)?.[0] || '菜库里的合适选择';
  return phase.status === 'complete' ? '推荐已整理' : '正在综合这些线索';
}

function PhaseBubbles({ phases, halted = false, compact = false }: { phases:ProgressPhase[]; halted?:boolean; compact?:boolean }) {
  return <div className="rp-steps">{phases.map(phase => <div className="rp-step" key={phase.phase} data-phase={phase.phase}>
    {!compact && <p className="rp-speech" data-chat-bubble={phase.phase}>
      {phase.visibleText ?? phase.narration ?? phaseNarration(phase.phase)}
      {!halted && !phase.toolVisible && phase.visibleText !== undefined && <span className="rp-caret" aria-hidden="true"/>}
    </p>}
    {(compact || phase.toolVisible !== false) && <details className="rp-tool" data-tool-phase={phase.phase} data-state={halted && phase.status === 'running' ? 'stopped' : phase.status}>
      <summary>{phase.status === 'complete' ? <Check size={13}/> : halted ? <Square size={11}/> : <LoaderCircle size={13} className="rp-spinning"/>}
        <span>{toolSummary(phase)}</span><ChevronDown size={13}/></summary>
      <div className="rp-tool-detail"><strong>{phase.title}</strong><p>{phase.content}</p></div>
    </details>}
  </div>)}</div>;
}

export function RecommendationProgress({ run, children, candidates, onChooseRecipe, choiceDisabled = false }: {
  run: RecommendationRun; children: ReactNode; candidates: Recipe[]; onChooseRecipe:(recipe:Recipe)=>void; choiceDisabled?:boolean;
}) {
  const process = useRef<HTMLDivElement>(null);
  const previousHeight = useRef(0);
  const choiceCount=typeof run.visibleChoices === 'number' ? run.visibleChoices
    : run.status === 'complete' && run.recommendations ? 1+run.recommendations.candidates.length : 0;
  const folded=run.status === 'complete' || choiceCount > 0;
  useLayoutEffect(() => {
    const element = process.current;
    if (!element) return;
    const height = element.getBoundingClientRect().height;
    const before = previousHeight.current;
    previousHeight.current = height;
    if (!folded || !before || Math.abs(before-height) < 5
      || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const animation = element.animate([{height:before+'px'},{height:height+'px'}],{duration:420,easing:'cubic-bezier(.22,.7,.25,1)'});
    return () => animation.cancel();
  }, [folded,run.phases]);
  const selection = run.recommendations;
  return <div className="rp-round" data-run-status={run.status} data-presented-status={run.status} data-run-id={run.id}>
    <div ref={process} className="rp-process-frame">{run.phases.length > 0 && (folded
      ? <details className="rp-process" data-recipe-process="true"><summary><Sparkles size={15}/><span>这餐的推荐过程 · {run.phases.length}个步骤</span><ChevronDown size={16}/></summary>
          <PhaseBubbles phases={run.phases} compact/></details>
      : <PhaseBubbles phases={run.phases} halted={run.status === 'stopped' || run.status === 'error'}/>)}</div>
    {run.status === 'running' && run.phases.length === 0 && <div className="rp-connecting" role="status"><span/>小猫正在接过这份灵感…</div>}
    {children}
    {selection && choiceCount > 0 && <RecipeChoiceCards selection={selection} candidates={candidates} visibleCount={choiceCount}
      onChooseRecipe={onChooseRecipe} disabled={choiceDisabled}/>}
    {(run.status === 'stopped' || run.status === 'error') && <div className="rp-result-status" role="status">
      {run.status === 'stopped' ? <Square size={13}/> : <Sparkles size={14}/>}
      <span>{run.message || (run.status === 'stopped' ? '已停止推荐，可以补充想法后继续。' : '这次推荐未完成，可以重试或补充想法。')}
        {run.loginHref && <> <a href={run.loginHref} target="_top">前往登录</a></>}</span>
    </div>}
  </div>;
}
