'use client';
/* eslint-disable @next/next/no-img-element -- The pre-sized animation frames are served with the scene artwork. */

import { useEffect, useRef, type CSSProperties } from 'react';
import './diviner-motion.css';

export default function DivinerPortrait({ className = '', alt = '' }: { className?: string; alt?: string }) {
  const portrait = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    let typingTimer: number | undefined;
    const scene = portrait.current?.closest('.kitchen-home');
    function visibilityChanged() {
      if (portrait.current) portrait.current.dataset.paused = String(document.hidden);
    }
    function typing(event: Event) {
      if (!(event.target instanceof HTMLTextAreaElement) || !event.target.matches('.rc-input')) return;
      if (portrait.current) portrait.current.dataset.typing = 'true';
      window.clearTimeout(typingTimer);
      typingTimer = window.setTimeout(() => {
        if (portrait.current) portrait.current.dataset.typing = 'false';
      }, 1600);
    }
    visibilityChanged();
    const blink = portrait.current?.querySelector<HTMLImageElement>('.diviner-blink');
    if (blink?.complete && blink.naturalWidth && portrait.current) portrait.current.dataset.blinkReady = 'true';
    document.addEventListener('visibilitychange', visibilityChanged);
    scene?.addEventListener('input', typing);
    return () => {
      window.clearTimeout(typingTimer);
      document.removeEventListener('visibilitychange', visibilityChanged);
      scene?.removeEventListener('input', typing);
    };
  }, []);

  return <span ref={portrait} className={'diviner-portrait ' + className}>
    <span className="diviner-body">
    <img className="diviner-base" src="/images/kitchen-home/diviner-cat-a.webp" width={640} height={640}
      draggable={false} alt={alt}/>
    <img className="diviner-blink" src="/images/kitchen-home/diviner-cat-a-blink.webp" width={640} height={640}
      draggable={false} alt="" aria-hidden="true" onLoad={() => {
        if (portrait.current) portrait.current.dataset.blinkReady = 'true';
      }}/>
    <span className="diviner-orb" aria-hidden="true"/>
    <span className="diviner-charm" aria-hidden="true"/>
    </span>
    <span className="diviner-particles" aria-hidden="true">
      {Array.from({length:12}, (_, index) => <span key={index} className="diviner-particle"
        style={{'--dust-step':index} as CSSProperties}/>)}
    </span>
  </span>;
}
