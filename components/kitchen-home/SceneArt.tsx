'use client';

import {useEffect, useId, useRef, type CSSProperties} from 'react';
import type {Season} from '@/lib/palace';
import {mountStickerBurst} from './sticker-burst';
import './scene-art.css';

export function KitchenBackdrop({season}: {season: Season}) {
  return <div className="quiet-kitchen" data-season={season} aria-hidden="true">
    <div className="q-bay">
      <div className="q-land" />
      <div className="q-sill" />
      <div className="q-trim q-cap" />
      <div className="q-trim q-stem" />
      <div className="q-trim q-hem" />
    </div>
  </div>;
}

export function KitchenCounter() {
  const shape = useId();
  const style = {'--table-silhouette': `url("#${shape}")`} as CSSProperties;
  return <div className="q-counter" aria-hidden="true" style={style}>
    <svg width="0" height="0" focusable="false">
      <defs><clipPath id={shape} clipPathUnits="objectBoundingBox">
        <path d="M.051 .012 Q.044 .013 .040 .057 C.026 .194 .005 .534 .002 .629 Q-.001 .690 .001 .774 L.004 .900 Q.006 .966 .013 1 H.987 Q.994 .968 .996 .904 L.999 .769 Q1 .696 .998 .633 C.993 .506 .975 .230 .960 .057 Q.956 .013 .949 .012 Q.728 .002 .50 .008 T.051 .012Z" />
      </clipPath></defs>
    </svg>
  </div>;
}

export function KitchenBurst({season, replay}: {season: Season; replay: number}) {
  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (stage.current) return mountStickerBurst(stage.current, season);
  }, [season, replay]);

  return <div ref={stage} id="kitchenBurst" className="kb-stage" aria-hidden="true">
    <div className="kb-food" /><div className="kb-flare" />
  </div>;
}
