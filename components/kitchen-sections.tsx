'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  ArrowUpRight, BookOpen, CalendarDays, ChefHat, ChevronRight, Coins, Dices,
  Flower2, Gift, HeartHandshake, Leaf, NotebookPen, PartyPopper, ScrollText,
  Search, SlidersHorizontal, Sparkles, Star, ThermometerSnowflake, Users,
  type LucideIcon,
} from 'lucide-react';
import { recipes, type Recipe } from '@/lib/recipes';
import { calendarYear, upcomingEvents, CALENDAR_SOURCE, CALENDAR_YEARS } from '@/lib/calendar/calendar.mjs';
import { Empty, FoodImage } from './ui';

export type Page = 'home' | 'explore' | 'recipes' | 'book' | 'blindbox' | 'dessert'
  | 'table' | 'planner' | 'magic' | 'scenery' | 'season' | 'calendar' | 'community' | 'reading';
export type Tool = 'fortune' | 'wheel' | 'personality' | 'poll' | 'preferences';
type CardProps = { pool: Recipe[]; renderCard: (recipe: Recipe) => ReactNode };

type Destination = { tool: Tool } | { page: Page } | { href: string };
type DirectoryItem = { label: string; detail: string; icon: LucideIcon } & Destination;
type GroupKey = 'solo' | 'friends' | 'kitchen';
const directory: { id: GroupKey; label: string; items: DirectoryItem[] }[] = [
  {
    id: 'solo', label: '一个人玩',
    items: [
      { label: '美食大转盘', detail: '转一圈，从候选菜中选一道', icon: Dices, tool: 'wheel' },
      { label: '美食盲盒', detail: '开一份正餐或甜品', icon: Gift, page: 'blindbox' },
      { label: '按心情选菜', detail: '让现在的心情决定口味', icon: Leaf, href: '#table/mood' },
      { label: '美食人格测试', detail: '答 12 道题，看看你的饮食偏好', icon: Flower2, tool: 'personality' },
      { label: '星座占卜', detail: '用生日找今天的星座幸运菜', icon: Star, page: 'magic' },
      { label: '经典三选一翻牌', detail: '翻一张牌，看幸运数字和食材', icon: ScrollText, tool: 'fortune' },
    ],
  },
  {
    id: 'friends', label: '和朋友玩',
    items: [
      { label: '好友投票', detail: '选出候选菜，请朋友投一票', icon: Users, tool: 'poll' },
      { label: '组队点菜转盘', detail: '按整桌人的忌口，转出一道菜', icon: Dices, href: '#table/wheel' },
      { label: '口味默契测试', detail: '收集口味卡，看看大家爱吃什么', icon: HeartHandshake, href: '#table/match' },
    ],
  },
  {
    id: 'kitchen', label: '厨房工具',
    items: [
      { label: '冰箱库存', detail: '登记食材，看看能做哪些菜', icon: ThermometerSnowflake, href: '#book/fridge' },
      { label: '定制食谱', detail: '为一天或一周安排三餐', icon: BookOpen, href: '#planner/diet' },
      { label: '饭局菜单', detail: '按人数配菜、安排上菜顺序', icon: PartyPopper, href: '#planner/party' },
      { label: '省钱厨房', detail: '按预算配餐，记录买菜花费', icon: Coins, href: '#planner/saving' },
      { label: '反向许愿', detail: '写下想吃的东西，生成配方', icon: Sparkles, href: '#planner/wish' },
      { label: '时令推荐', detail: '挑当季食材、查看节气提醒', icon: CalendarDays, href: '#planner/seasonal' },
      { label: '厨艺闯关', detail: '复盘一道菜，记录烹饪进步', icon: ChefHat, href: '#planner/coach' },
      { label: '踩坑笔记', detail: '查看做这道菜时容易出错的地方', icon: NotebookPen, href: '#planner/pitfalls' },
      { label: '厨房窗景', detail: '换季节、节日主题和窗外天气', icon: Flower2, page: 'scenery' },
    ],
  },
];

export function Explore({ go, tool }: { go: (page: Page) => void; tool: (name: Tool) => void }) {
  const [group, setGroup] = useState<GroupKey>('solo');
  useEffect(() => {
    function followHash() {
      const id = window.location.hash.split('/')[1];
      setGroup(id === 'friends' || id === 'kitchen' ? id : 'solo');
    }
    followHash();
    window.addEventListener('hashchange', followHash);
    return () => window.removeEventListener('hashchange', followHash);
  }, []);
  const active = directory.find(section => section.id === group)!;

  return <section className="page-content food-directory">
    <header className="directory-heading"><h1>探索</h1></header>
    <nav className="directory-switch" aria-label="探索分类">
      {directory.map(section => <a key={section.id} href={'#explore/' + section.id}
        aria-current={active.id === section.id ? 'page' : undefined}>{section.label}</a>)}
    </nav>
    <ul className="directory-list" aria-label={active.label}>
      {active.items.map(item => {
        const Icon = item.icon;
        const content = <><span className="directory-icon"><Icon size={23} aria-hidden="true"/></span>
          <span className="directory-label"><b>{item.label}</b><small>{item.detail}</small></span>
          <ChevronRight size={17} aria-hidden="true"/></>;
        return <li key={item.label}>{'href' in item
          ? <a href={item.href}>{content}</a>
          : <button type="button" onClick={() => 'page' in item ? go(item.page) : tool(item.tool)}>{content}</button>}
        </li>;
      })}
    </ul>
  </section>;
}

type Occasion = {
  id: string; name: string; date: string; kind: string; menu: string[]; theme: string;
  isFestival: boolean; daysUntil?: number;
};
function forEvent(event: Occasion, pool: Recipe[]) {
  return pool.filter(recipe => recipe.festivals.includes(event.name)
    || event.menu.some(dish => [recipe.title, ...recipe.aliases].includes(dish)));
}

const featuredIds = ['tomato-eggs', 'pan-seared-salmon', 'teriyaki-chicken', 'mapo-tofu'];
const kitchenShelves = ['全部', '编辑精选', '半小时开饭', '一碗热汤', '饭后甜点'] as const;

function onShelf(recipe: Recipe, shelf: string) {
  switch (shelf) {
    case '半小时开饭': return recipe.time <= 30;
    case '一碗热汤': return /汤羹|汤品/.test(recipe.category);
    case '饭后甜点': return /甜品|糖水|甜点/.test(recipe.category);
    default: return true;
  }
}

function CollectionNav({ current }: { current: 'recipes' | 'season' | 'calendar' }) {
  return <nav className="collection-sections" aria-label="菜谱栏目">
    {([{ id: 'recipes', name: '全部菜谱' }, { id: 'season', name: '四季食养馆' }, { id: 'calendar', name: '节日食历' }] as const)
      .map(section => <a key={section.id} href={'#' + section.id}
        aria-current={section.id === current ? 'page' : undefined}>{section.name}</a>)}
  </nav>;
}

export function Catalogue({ pool, renderCard, onPrefs, seasonal = false }: CardProps & { onPrefs: () => void; seasonal?: boolean }) {
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('全部');
  const [cuisine, setCuisine] = useState('全部');
  const [shelf, setShelf] = useState('全部');
  const [limit, setLimit] = useState(24);
  const source = useMemo(() => seasonal ? recipes.filter(recipe => recipe.series) : recipes, [seasonal]);
  const groups = [...new Set(seasonal
    ? source.map(recipe => recipe.series!)
    : [...source.map(recipe => recipe.category), '快手菜', '一人食', '轻负担'])];
  const cuisines = [...new Set(source.map(recipe => recipe.cuisine))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  const list = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const matching = pool.filter(recipe => {
      if (seasonal && !recipe.series) return false;
      if (group !== '全部' && (seasonal ? recipe.series !== group : recipe.category !== group && !recipe.tags.includes(group))) return false;
      if (cuisine !== '全部' && recipe.cuisine !== cuisine) return false;
      if (!onShelf(recipe, shelf)) return false;
      if (!needle) return true;
      return [recipe.title, ...recipe.aliases, recipe.cuisine, recipe.category, ...recipe.tags,
        ...recipe.tastes, ...recipe.ingredients.map(ingredient => ingredient.name)]
        .some(word => word.toLowerCase().includes(needle));
    });
    if (shelf !== '编辑精选') return matching;
    const selected = featuredIds.flatMap(id => matching.find(recipe => recipe.id === id) ?? []);
    return [...selected, ...matching.filter(recipe => !featuredIds.includes(recipe.id) && !recipe.alcohol)].slice(0, 4);
  }, [pool, seasonal, group, cuisine, query, shelf]);
  const clear = () => { setQuery(''); setGroup('全部'); setCuisine('全部'); setShelf('全部'); setLimit(24); };

  return <section className="page-content recipe-directory">
    <header className="directory-heading"><h1>{seasonal ? '四季食养馆' : '菜谱'}</h1></header>
    <CollectionNav current={seasonal ? 'season' : 'recipes'}/>
    <div className="catalogue-controls">
      <label className="catalogue-search"><Search size={19} aria-hidden="true"/>
        <input aria-label="搜索菜名或食材" type="search" placeholder={seasonal ? '搜索汤水或食材' : '搜索菜名或食材'}
          value={query} onChange={event => { setQuery(event.target.value); setLimit(24); }}/>
      </label>
      {!seasonal && <label className="catalogue-select"><span>菜系</span>
        <select value={cuisine} onChange={event => { setCuisine(event.target.value); setLimit(24); }}>
          <option value="全部">全部菜系</option>{cuisines.map(name => <option key={name}>{name}</option>)}
        </select>
      </label>}
      <label className="catalogue-select"><span>{seasonal ? '系列' : '类别'}</span>
        <select value={group} onChange={event => { setGroup(event.target.value); setLimit(24); }}>
          <option value="全部">{seasonal ? '全部系列' : '全部类别'}</option>{groups.map(name => <option key={name}>{name}</option>)}
        </select>
      </label>
      <button type="button" className="catalogue-preferences" onClick={onPrefs}><SlidersHorizontal size={16}/>饮食偏好</button>
    </div>
    {!seasonal && <div className="catalogue-shelves" aria-label="菜谱筛选">
      {kitchenShelves.map(name => <button type="button" key={name} aria-pressed={name === shelf}
        onClick={() => { setShelf(name); setLimit(24); }}>{name}</button>)}
    </div>}
    <p className="catalogue-count" role="status">共 {list.length} 道{seasonal ? '汤水与饮品' : '菜谱'}</p>
    {list.length > 0 ? <div className="recipe-grid">{list.slice(0, limit).map(renderCard)}</div>
      : <Empty title="没有找到合适的菜" text="可以换个食材，或调整饮食偏好。">
        <button className="flat-button" onClick={clear}>清空搜索与筛选</button></Empty>}
    {list.length > limit && <button type="button" className="load-more secondary-button"
      onClick={() => setLimit(limit + 24)}>再看 {Math.min(list.length - limit, 24)} 道</button>}
  </section>;
}

export function FoodCalendar({ day, birthday, pool, renderCard }: { day: string; birthday?: string } & CardProps) {
  const upcoming: Occasion[] = day ? upcomingEvents(day, birthday, 4) : [];
  const [chosen, setChosen] = useState('');
  const [manualYear, setYear] = useState<number | null>(null);
  const year = manualYear || Number((upcoming[0]?.date || day).slice(0, 4)) || 2026;
  const entries: Occasion[] = calendarYear(year, birthday);
  const active = entries.find(event => event.id === (chosen || upcoming[0]?.id)) || entries[0];
  const selected = active ? forEvent(active, pool) : [];

  return <section className="page-content recipe-directory calendar-directory">
    <header className="directory-heading"><h1>节日食历</h1></header>
    <CollectionNav current="calendar"/>
    {upcoming.length > 0 && <nav className="calendar-upcoming" aria-label="即将到来的节日与节气">
      {upcoming.map(event => <button type="button" key={event.date + event.id}
        aria-pressed={event.date === active?.date && event.id === active?.id}
        onClick={() => { setYear(Number(event.date.slice(0, 4))); setChosen(event.id); }}>
        <small style={{ minWidth: 0, whiteSpace: 'nowrap' }}>
          {event.daysUntil === 0 ? '今天' : event.date.slice(5).replace('-', ' / ')}
          {event.daysUntil != null && event.daysUntil > 0 && ` 还有${event.daysUntil}天`}
        </small><b>{event.name}</b>
      </button>)}
    </nav>}
    <div className="catalogue-controls">
      <label className="catalogue-select"><span>年份</span><select value={year}
        onChange={event => { setYear(Number(event.target.value)); setChosen('new-year'); }}>
        {CALENDAR_YEARS.map(value => <option key={value}>{value}</option>)}</select></label>
      <label className="catalogue-select"><span>节日与节气</span><select value={active?.id || ''} onChange={event => setChosen(event.target.value)}>
        {entries.map(event => <option key={event.id} value={event.id}>{event.date.slice(5)}　{event.name}</option>)}</select></label>
    </div>
    {active && <section className="calendar-feature"><div><small>{active.date}</small>
      <h2>{active.name}吃什么</h2><p>{active.menu.join(' / ')}</p></div>{selected[0] && <FoodImage recipe={selected[0]}/>}</section>}
    {selected.length > 0 ? <div className="recipe-grid">{selected.map(renderCard)}</div>
      : <Empty title="这期还没有符合偏好的菜" text="可以选择另一个节日或节气。"/>}
    <p className="calendar-source">历表覆盖 {CALENDAR_YEARS[0]}–{CALENDAR_YEARS.at(-1)} 年。<a target="_blank" rel="noreferrer" href={CALENDAR_SOURCE}>
      香港天文台历表 <ArrowUpRight size={13}/></a></p>
  </section>;
}
