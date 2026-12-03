'use client';
/* eslint-disable @next/next/no-img-element -- The pre-sized WebP mascots are served directly with the other scene textures. */

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { RecipeComposer, recipeExamples, recipeHeadlines, type ComposerProps } from '../recipe-composer';
import DivinerPortrait from './DivinerPortrait';
import './home-divination.css';

export default function KitchenHome({ onDivine,fridge,onFridge, ...composer }: ComposerProps & { fridge:boolean;onFridge:(prompt:string)=>void;onDivine: () => void }) {
  const [headline, setHeadline] = useState(0);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    function rotate() {
      if (motion.matches || document.hidden || document.activeElement === input.current
        || input.current?.closest('.kitchen-home')?.querySelector('[aria-expanded="true"]') || document.querySelector('[aria-modal="true"]')) return;
      setHeadline(index => (index + 1) % recipeHeadlines.length);
    }
    const timer = window.setInterval(rotate, 6900);
    return () => window.clearInterval(timer);
  }, []);

  return <>
    <div className="kh-main">
      <h1 id="headline" className="kh-headline" aria-label="写下食材或口味，生成菜谱">
        {recipeHeadlines[headline].map((text, i) => <span key={text} aria-hidden="true" className={i ? 'kh-flavor' : undefined}>{text}</span>)}
      </h1>
      <div className="kh-assembly">
        <button type="button" id="spell" className="mascot kh-cat kh-diviner" disabled={composer.busy}
          aria-label="开启美食占卜" title="还没想好吃什么？让小猫占一餐" onClick={onDivine}>
          <span className="kh-invite-aura" aria-hidden="true"/>
          <span className="kh-invite-sparkles" aria-hidden="true">{Array.from({length:16},(_,index) =>
            <span key={index} style={{'--invite-particle':index} as CSSProperties}>{index % 3 === 0 ? '✦' : '·'}</span>)}</span>
          <DivinerPortrait className="kh-diviner-portrait" alt="戴奶油女巫厨师帽、摸着水晶球的英短蓝金渐层占卜猫"/>
          <span className="kh-invite-message"><strong>这一餐，有点魔法</strong><span>来抽三张灵感牌</span></span>
          <span className="kh-diviner-sign"><span aria-hidden="true">✦</span> 美食占卜 <span className="kh-invite-arrow" aria-hidden="true">↗</span></span>
        </button>
        <img src="/images/kitchen-home/duck.webp" className="mascot kh-duck" width={116} height={104} draggable={false}
          alt="探在右侧窗沿的小鸭"/>
        <div id="windowFrame"><RecipeComposer {...composer} inputRef={input}/></div>
      </div>
      <div className="suggestions kh-suggestions" aria-label="灵感示例">
        {recipeExamples.map(({ icon: Icon, title, prompt }) => <button key={title} type="button" className="chip kh-chip"
          aria-pressed={title==='用冰箱里的菜'?fridge:undefined} disabled={composer.busy} onClick={() => { if(title==='用冰箱里的菜')onFridge(prompt);else composer.onChange(prompt); input.current?.focus({ preventScroll: true }); }}>
          <Icon aria-hidden="true"/>{title}
        </button>)}
      </div>
    </div>
  </>;
}
