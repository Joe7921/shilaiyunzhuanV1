'use client';
/* eslint-disable @next/next/no-img-element -- The small, pre-sized WebP pieces are served directly with the other scene textures. */

import { useEffect, useId, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react';
import { Check, ChevronDown, Flower2, Leaf, RotateCcw, Snowflake, Sun } from 'lucide-react';
import type { Season } from '@/lib/palace';
import { KitchenBackdrop, KitchenBurst, KitchenCounter } from './SceneArt';
import './home.css';

const seasons = [
  { id: 'spring', label: '春樱', icon: Flower2 },
  { id: 'summer', label: '夏荫', icon: Sun },
  { id: 'autumn', label: '秋枫', icon: Leaf },
  { id: 'winter', label: '冬雪', icon: Snowflake },
] as const;

const destinations = [
  { id: 'home', label: '灵感厨房' },
  { id: 'recipes', label: '菜谱' },
  { id: 'explore', label: '探索' },
  { id: 'book', label: '饭本' },
] as const;

function SeasonPicker({ season, onSelect }: { season: Season; onSelect: (season: Season) => void }) {
  const [open, setOpen] = useState(false);
  const element = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const options = useRef<(HTMLButtonElement | null)[]>([]);
  const menuId = useId();
  const active = seasons.findIndex(entry => entry.id === season);
  const { label, icon: SeasonIcon } = seasons[active];

  useEffect(() => {
    if (!open) return;
    options.current[active]?.focus({ preventScroll: true });
    function handleOutside(event: PointerEvent) {
      if (!element.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('pointerdown', handleOutside);
    return () => document.removeEventListener('pointerdown', handleOutside);
  }, [open, active]);

  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }
  function handleMenuKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') { event.preventDefault(); close(); return; }
    const count = seasons.length;
    const current = options.current.findIndex(option => option === document.activeElement);
    const at = { Home: 0, End: count - 1, ArrowUp: (current + count - 1) % count, ArrowDown: (current + 1) % count }[event.key];
    if (at !== undefined) { event.preventDefault(); options.current[at]?.focus({ preventScroll: true }); }
  }
  return <div className="kh-season" ref={element} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);
  }}>
    <button ref={trigger} type="button" className="kh-tool" aria-label={'切换季节，当前' + label}
      aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined}
      onClick={() => setOpen(previous => !previous)} onKeyDown={event => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setOpen(true); }
      }}>
      <SeasonIcon aria-hidden="true"/>{label}<ChevronDown aria-hidden="true" className="kh-chevron"/>
    </button>
    {open && <div id={menuId} role="menu" aria-label="选择窗外季节" className="kh-season-menu" onKeyDown={handleMenuKey}>
      {seasons.map(({ id, label: name, icon: Icon }, index) => <button key={id} type="button" role="menuitemradio"
        aria-checked={season === id} tabIndex={-1} ref={option => { options.current[index] = option; }}
        onClick={() => { onSelect(id); close(); }}>
        <Icon aria-hidden="true"/>{name}{id === season && <Check className="kh-season-check" aria-hidden="true"/>}
      </button>)}
    </div>}
  </div>;
}

type SceneSection = typeof destinations[number]['id'];
const seasonKey = 'sl-kitchen-scene-season';
const seasonListeners = new Set<() => void>();
let tabSeason: Season | undefined;

function currentSeason(): Season {
  if (!tabSeason) {
    try {
      const saved = sessionStorage.getItem(seasonKey);
      tabSeason = seasons.find(option => option.id === saved)?.id;
    } catch { /* Storage is optional. */ }
    tabSeason ??= 'spring';
  }
  return tabSeason;
}

function subscribeSeason(notify: () => void) {
  seasonListeners.add(notify);
  return () => { seasonListeners.delete(notify); };
}

function selectSeason(next: Season) {
  tabSeason = next;
  try { sessionStorage.setItem(seasonKey, next); } catch { /* The selection stays in memory. */ }
  seasonListeners.forEach(notify => notify());
}

const serverSeason = (): Season => 'spring';

export function KitchenSceneShell({ section, children, headerActions, landing = false, view }: {
  section: SceneSection;
  children: ReactNode;
  headerActions?: ReactNode;
  landing?: boolean;
  view?: string;
}) {
  const season = useSyncExternalStore(subscribeSeason, currentSeason, serverSeason);
  const [replay, setReplay] = useState(0);
  const home = landing;
  const Brand = home ? 'div' : 'a';
  const label = destinations.find(destination => destination.id === section)?.label;
  return <section className={home ? 'kitchen-home' : 'kitchen-home kh-directory'} data-season={season} data-view={view} aria-label={label}>
    <KitchenBackdrop season={season}/>
    {home && <KitchenBurst season={season} replay={replay}/>}
    <header className="kh-topbar">
      <Brand className="brand kh-brand" href={home ? undefined : '#home'} aria-label={home ? undefined : '食来运转首页'}>
        <img src="/images/kitchen-home/badge.webp" alt="" width={32} height={29}/>
        <strong>食来运转</strong>
      </Brand>
      <div className="scene-tools kh-tools">
        <SeasonPicker season={season} onSelect={selectSeason}/>
        {home && <button type="button" className="kh-tool" aria-label="重播贴纸爆开动效" title="重播贴纸爆开动效"
          onClick={() => setReplay(count => count + 1)}>
          <RotateCcw aria-hidden="true"/><span>重播贴纸</span>
        </button>}
        {headerActions}
      </div>
    </header>
    <div id={home ? undefined : 'scene-page-content'} className={home ? 'kh-landing-content' : 'kh-page-content scene-page-content'} tabIndex={home ? undefined : -1}>{children}</div>
    <div className="worktable">
      <KitchenCounter/>
      <nav className="kh-table-nav" id="bottomBar" aria-label="主导航">
        {destinations.map(({ id, label }) => <a key={id} className="table-object" href={'#' + id}
          onClick={() => {
            if (window.location.hash === '#' + id) window.scrollTo({ top: 0, behavior: 'instant' });
          }} data-section={id} aria-current={id === section ? 'page' : undefined}>
          <span className="kh-object-foot"><img src={'/images/kitchen-home/table/' + id + '.webp'} alt=""
            width={180} height={140} draggable={false}/></span>
          <span className="kh-object-name">{label}</span>
        </a>)}
      </nav>
    </div>
  </section>;
}
