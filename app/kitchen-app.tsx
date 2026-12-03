'use client';

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowLeft, Check, Clock3, Leaf, LogIn, NotebookPen, Users } from 'lucide-react';
import { recipes, type Recipe } from '@/lib/recipes';
import { calendarYear } from '@/lib/calendar/calendar.mjs';
import { api, dayKey, matchesPrefs, defaultPrefs, type Preferences, type User } from '@/lib/client';
import { Tomato, Modal, RecipeCard, Empty } from '@/components/ui';
import ShareButton from '@/components/share-button';
import RecipeDetail from '@/components/recipe-detail';
import MealReading from '@/components/meal-reading';
import RecipeChatHome, { isKitchenHomeRoute, type KitchenHomeRoute } from '@/components/recipe-chat-home';
import { KitchenSceneShell } from '@/components/kitchen-home/SceneShell';
import { CommunityPage, FoodNotebook, type BookTab } from '@/components/food-notebook';
import PalaceKitchen from '@/components/palace-kitchen';
import BlindBox from '@/components/blindbox';
import TablePage from '@/components/table';
import PersonalityTool from '@/components/personality-tool';
import PlannerDesk from '@/components/planner';
import { RecordForm } from '@/components/social';
import { FortuneTool, WheelTool, PollTool } from '@/components/selection-tools';

import {Explore,Catalogue,FoodCalendar,type Page} from '@/components/kitchen-sections';
import MagicRoom,{emptyNotebook,type Notebook} from '@/components/magic-room';
import {zodiac,type Birth} from '@/lib/astro';
type Section = 'home' | 'recipes' | 'explore' | 'book';
const sections: Record<Page, Section> = {
  home: 'home', recipes: 'recipes', season: 'recipes', calendar: 'recipes',
  book: 'book', reading: 'book', community: 'book', explore: 'explore', magic: 'explore',
  table: 'explore', dessert: 'explore', blindbox: 'explore', planner: 'explore', scenery: 'explore',
};

type KitchenRoute = Page | KitchenHomeRoute;
function notebookTab():BookTab {
  const hash=window.location.hash;
  if(['#planner','#planner/pantry','#book/fridge'].includes(hash))return 'fridge';
  const sub=hash.slice(6);
  return sub==='menu'||sub==='diary'?sub:'favorites';
}
function pageFromHash(): KitchenRoute {
  const path = window.location.hash.slice(1);
  if(path==='planner/pantry'||path==='planner')return 'book';
  if (isKitchenHomeRoute(path)) return path;
  const id = path.split('/')[0];
  return Object.hasOwn(sections, id) ? id as Page : 'home';
}
type Dialog = 'fortune' | 'wheel' | 'personality' | 'poll' | 'preferences' | 'record' | 'login' | 'recipe' | null;

const allergens = Array.from(new Set(['蛋','奶','小麦','大豆','花生','坚果','鱼','虾','甲壳类','贝类','芝麻',...recipes.flatMap(r=>r.allergens)]));

function deviceText(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function deviceValue(key: string) {
  try { return JSON.parse(deviceText(key) || 'null'); } catch { return null; }
}

function initialPrefs(): Preferences {
  const prefs = deviceValue('sl-prefs');
  if (!prefs || !Array.isArray(prefs.excluded)) return defaultPrefs;
  const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter(item => typeof item === 'string') : [];
  return {
    excluded: strings(prefs.excluded).filter(item => allergens.includes(item)),
    maxTime: [0, 15, 20, 30].includes(prefs.maxTime) ? prefs.maxTime : 0,
    vegetarian: Boolean(prefs.vegetarian), avoid: strings(prefs.avoid), tastes: strings(prefs.tastes),
  };
}

const subscribeHydration = () => () => {};
export default function KitchenApp() {
  const localReady = useSyncExternalStore(subscribeHydration, () => true, () => false);
  return <KitchenWorkspace key={localReady ? 'device' : 'server'} localReady={localReady}/>;
}

function KitchenWorkspace({ localReady }: { localReady: boolean }) {
  const [route, setRoute] = useState<KitchenRoute>(() => localReady ? pageFromHash() : 'home');
  const page: Page = isKitchenHomeRoute(route) ? 'home' : route;
  const landing = route === 'home';
  const contentId = landing ? 'food-content' : 'scene-page-content';
  const [link] = useState(() => {
    const query = new URLSearchParams(localReady ? window.location.search : '');
    return {poll: query.get('poll') || undefined, recipe: recipes.find(item => item.id === query.get('recipe')) || null};
  });
  const [dialog, setDialog] = useState<Dialog>(link.poll ? 'poll' : link.recipe ? 'recipe' : null);
  const [selectedRecipe, setSelectedRecipe] = useState<Recipe | null>(link.recipe);
  const [initialPoll, setInitialPoll] = useState(link.poll);
  const [recordRecipe, setRecordRecipe] = useState<Recipe | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [favorites, setFavorites] = useState<string[]>(() => {
    const saved = localReady ? deviceValue('sl-favorites') : [];
    return Array.isArray(saved) ? saved.filter(id => recipes.some(item => item.id === id)) : [];
  });
  const [personality, setPersonality] = useState<string | null>(() => localReady ? deviceText('sl-personality') : null);
  const [prefs, setPrefs] = useState<Preferences>(() => localReady ? initialPrefs() : defaultPrefs);
  const [birth,setBirth]=useState<Birth>({date:'',time:''});
  const [notebook,setNotebook]=useState<Notebook>(emptyNotebook);
  const [loadedNotebook,setLoadedNotebook]=useState('');
  const notebookKey='sl-v2-notebook-'+(user?.id||'device');

  const [bookTab, setBookTab] = useState<BookTab>(()=>localReady?notebookTab():'favorites');
  const [toast, setToast] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [visitorId] = useState(() => localReady ? deviceText('sl-visitor') || globalThis.crypto?.randomUUID?.() || 'little-tomato' : 'little-tomato');
  const [today, setToday] = useState(() => localReady ? dayKey() : '');
  const [profileLoading, setProfileLoading] = useState(true);
  const [profileReady, setProfileReady] = useState(false);
  const [profileError, setProfileError] = useState('');
  const favoriteSaving = useRef(false);

  useEffect(() => {
    if (!localReady) return;
    try { localStorage.setItem('sl-visitor', visitorId); } catch { /* Optional device identity. */ }
    let active = true;
    function restoreNotebook(id?: string) {
      const key = 'sl-v2-notebook-' + (id || 'device');
      const raw = deviceValue(key);
      const saved = raw && Array.isArray(raw.history) && raw.menus && typeof raw.menus === 'object'
        ? {birth: raw.birth && zodiac(raw.birth.date) ? raw.birth : null, history: raw.history, menus: raw.menus}
        : emptyNotebook;
      setNotebook(saved);
      setBirth(saved.birth || {date:'',time:''});
      setLoadedNotebook(key);
    }
    async function loadAccount() {
      try {
        const data = await api<{user: User | null}>('?resource=me');
        if (!active) return;
        setUser(data.user);
        restoreNotebook(data.user?.id);
        if (data.user) {
          try {
            const profile = await api<{favorites: string[]; personality: string | null}>('?resource=profile');
            if (!active) return;
            setFavorites(profile.favorites);
            setPersonality(profile.personality);
          } catch (error) {
            if (active) setProfileError((error as Error).message || '饭本暂时没能加载，请重试。');
            return;
          }
        }
        setProfileReady(true);
      } catch {
        if (active) restoreNotebook();
      } finally {
        if (active) setProfileLoading(false);
      }
    }
    void loadAccount();
    return () => { active = false; };
  }, [localReady, visitorId]);
  function saveNotebook(n:Notebook){
    setNotebook(n);
    try{localStorage.setItem(notebookKey,JSON.stringify(n))}catch{setToast('当前浏览器无法保存，下次打开后需重新填写')}
  }
  useEffect(()=>{
    const refresh=()=>setToday(dayKey());
    const readRoute=()=>{if(pageFromHash()==='book')setBookTab(notebookTab());setRoute(pageFromHash());setDialog(null);setInitialPoll(undefined);window.scrollTo({top:0,behavior:'instant'});};
    const timer=setInterval(refresh,10000);window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',refresh);window.addEventListener('hashchange',readRoute);
    return ()=>{clearInterval(timer);window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh);window.removeEventListener('hashchange',readRoute)};
  },[]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  const candidates = useMemo(() => recipes.filter(r => matchesPrefs(r, prefs)), [prefs]);
  function goTo(next: KitchenRoute) {
    closeDialog();
    setRoute(next);
    window.location.hash = next;
    window.scrollTo({top:0, behavior:'instant'});
  }
  function openRecipe(recipe: Recipe) { setSelectedRecipe(recipe); setDialog('recipe'); }
  function closeDialog() {
    setDialog(null); setInitialPoll(undefined);
    if (window.location.search) window.history.replaceState(null, '', window.location.pathname+window.location.hash);
  }
  function record(recipe?: Recipe) { setRecordRecipe(recipe || null); setDialog('record'); }
  async function retryProfile() {
    setProfileLoading(true); setProfileError('');
    try {
      const profile = await api<{favorites: string[]; personality: string | null}>('?resource=profile');
      setFavorites(profile.favorites); setPersonality(profile.personality); setProfileReady(true);
    } catch(e) { setProfileError((e as Error).message); }
    finally { setProfileLoading(false); }
  }
  async function toggleFavorite(id: string) {
    if (profileLoading) { setToast('正在打开饭本，马上就好'); return; }
    if (user && !profileReady) { setToast('请先重新加载账号饭本，再保存收藏'); return; }
    if (favoriteSaving.current) { setToast('上一份收藏正在保存，稍等一下'); return; }
    favoriteSaving.current = true;
    const previous = favorites;
    const next = favorites.includes(id) ? favorites.filter(r => r !== id) : [...favorites, id];
    setFavorites(next);
    try {
      if (user) { const saved = await api<{favorites:string[]}>('', { action:'save-profile', favorites:next }); setFavorites(saved.favorites); }
      else localStorage.setItem('sl-favorites', JSON.stringify(next));
      setToast(next.includes(id) ? (user ? '这份美味，已经收进饭本啦' : '已收藏在当前设备') : '已从收藏夹移除');
    } catch(e) { setFavorites(previous); setToast((e as Error).message || '收藏没保存成功，请重试。'); }
    finally { favoriteSaving.current = false; }
  }
  async function savePersonality(id: string) {
    setPersonality(id);
    try {
      if (user) await api('', { action:'save-profile', personality:id });
      else localStorage.setItem('sl-personality', id);
    } catch { setToast('结果已生成，保存暂未成功。'); }
  }
  function savePrefs(next: Preferences) {
    setPrefs(next);
    try { localStorage.setItem('sl-prefs', JSON.stringify(next)); } catch { setToast('偏好已应用，当前设备无法持久保存。'); }
  }
  const renderCard = (recipe: Recipe) => <RecipeCard key={recipe.id} recipe={recipe} favorite={favorites.includes(recipe.id)} onFavorite={() => toggleFavorite(recipe.id)} onOpen={() => openRecipe(recipe)}/>;

  const section = sections[page];
  const menuIds = notebook.menus[today] || [];
  const renderDetail = (recipe: Recipe) => (
    <RecipeDetail key={recipe.id} recipe={recipe} userId={user?.id||null} profileLoading={profileLoading}
      restricted={Boolean(prefs.vegetarian || prefs.excluded.length || prefs.avoid?.length || ['planner','table','dessert'].includes(page))}
      favorite={favorites.includes(recipe.id)}
      onFavorite={() => toggleFavorite(recipe.id)} onRecord={() => record(recipe)}
      onAlternative={id => { const next = recipes.find(item => item.id === id); if (next) openRecipe(next); }}/>
  );
  function addToMenu(recipe: Recipe) {
    if (menuIds.includes(recipe.id) || loadedNotebook !== notebookKey) return;
    saveNotebook({...notebook, menus:{...notebook.menus, [today]:[...menuIds, recipe.id]}});
    setToast('已加入饭本的今日菜单');
  }
  function selectPreferences() { setDialog('preferences'); }
  const renderReadingRecipe = (recipe: Recipe) => <>
    {renderDetail(recipe)}
    <button className="meal-menu-save" disabled={loadedNotebook!==notebookKey || menuIds.includes(recipe.id)}
      onClick={() => addToMenu(recipe)}><NotebookPen size={16}/>{menuIds.includes(recipe.id)?'已加入今日菜单':'加入今日菜单'}</button>
  </>;
  function showLogin() { setDialog('login'); }
  function returnToSection() {
    if (section !== 'explore') return goTo(section);
    const group = page === 'planner' || page === 'scenery' ? 'kitchen'
      : page === 'table' && location.hash !== '#table/mood' ? 'friends' : 'solo';
    window.location.hash = 'explore/' + group;
  }

  const notification = toast && <div className="toast" role="status"><Check size={18}/>{toast}</div>;
  return <div className={'app-shell food-app' + (landing ? ' food-scene-home' : ' food-scene-section')}>
    <a className="skip-content" href={'#' + contentId} onClick={event => {
      event.preventDefault();
      document.getElementById(contentId)?.focus();
    }}>跳到主要内容</a>
    <main id="food-content" tabIndex={-1}>
      <KitchenSceneShell section={section} landing={landing} view={route} headerActions={!landing && <ShareButton/>}>
        {page === 'recipes' && <Catalogue pool={candidates} renderCard={renderCard} onPrefs={selectPreferences}/>}
        {page === 'explore' && <Explore go={goTo} tool={setDialog}/>}
        {page === 'book' && <>
          {profileError && <div className="profile-load-error" role="alert">
            <span>账号饭本暂未加载：{profileError}</span><button className="text-button" onClick={retryProfile} disabled={profileLoading}>重新加载</button>
          </div>}
          <FoodNotebook pool={candidates} user={user} profileLoading={profileLoading} favorites={favorites} menuIds={menuIds}
            tab={bookTab} setTab={tab=>{setBookTab(tab);window.location.hash='book/'+tab;}} renderCard={renderCard} onRemove={id => saveNotebook({...notebook, menus:{...notebook.menus,[today]:menuIds.filter(item=>item!==id)}})}
            onDraw={() => goTo('reading')} onBrowse={() => goTo('recipes')} onRecord={() => record()} onLogin={showLogin}
            onOpen={openRecipe} onPrefs={selectPreferences} onCommunity={() => goTo('community')} refreshKey={refreshKey}/>
        </>}
      {page!==section && section==='explore' && <div className="section-back"><button onClick={returnToSection}><ArrowLeft size={16}/>返回探索</button></div>}

      {isKitchenHomeRoute(route) && <>
        <RecipeChatHome userId={user?.id||null} profileLoading={profileLoading} route={route} navigate={goTo} ready={localReady} candidates={candidates} preferences={prefs} onPreferences={selectPreferences}
          renderSource={renderReadingRecipe}/>
        {route!=='home' && <SeasonReminder day={today}/>}
      </>}
      {page==='reading' && <><div className="section-back"><button onClick={() => goTo('book')}><ArrowLeft size={16}/>返回饭本</button></div>
        <MealReading candidates={candidates} ready={localReady} identity={visitorId} tastes={prefs.tastes || []}
          onPreferences={selectPreferences} renderRecipe={renderReadingRecipe}/></>}
      {page==='scenery' && <div className="scenery-page page-content"><PalaceKitchen day={today} recipes={()=>goTo('recipes')} fortune={()=>goTo('home')}/></div>}
      {(page==='dessert'||page==='blindbox') && <BlindBox key={page} dessert={page==='dessert'} candidates={candidates} open={openRecipe} onPrefs={selectPreferences}/>}
      {page==='table' && <TablePage key={profileLoading?'loading':user?.id||'guest'} prefs={prefs} identity={user?.id||'guest'} open={openRecipe} onPrefs={selectPreferences}/>}
      {page==='planner' && <PlannerDesk key={profileLoading?'loading':user?.id||'guest'} day={today||dayKey()} prefs={prefs} user={user} profileLoading={profileLoading} open={openRecipe} onPrefs={selectPreferences}/>}
      {page==='magic' && <MagicRoom day={today} birth={birth} onBirth={setBirth} notebook={notebook} onSave={saveNotebook} candidates={candidates}
        tastes={prefs.tastes||[]} onOpen={openRecipe} onPrefs={selectPreferences} onToast={setToast} ready={loadedNotebook===notebookKey}/>}
      {page==='season' && <Catalogue seasonal pool={candidates} renderCard={renderCard} onPrefs={selectPreferences}/>}
      {page==='calendar' && <FoodCalendar day={today} birthday={birth.date} pool={candidates} renderCard={renderCard}/>}
      {page==='community' && <CommunityPage user={user} refreshKey={refreshKey} onRecord={() => record()} onLogin={showLogin} onOpen={openRecipe} onBook={() => goTo('book')}/>}
      {notification}
      </KitchenSceneShell>
    </main>


    {dialog === 'fortune' && <Modal title="今天的美味，藏在哪张牌里？" subtitle="凭第一感觉选一张，拆开你的今日幸运菜。" onClose={closeDialog}><FortuneTool candidates={candidates} seed={(today || dayKey()) + ':' + (user?.id || visitorId)} onOpen={openRecipe} onPrefs={() => setDialog('preferences')}/></Modal>}
    {dialog === 'wheel' && <Modal title="今天吃什么大转盘" subtitle="选择困难到此结束。转一圈，认真吃一餐。" onClose={closeDialog}><a className="wheel-team-link" href="#table/wheel"><Users size={16}/>和好友一起转</a><WheelTool candidates={candidates} onOpen={openRecipe} onPrefs={() => setDialog('preferences')}/></Modal>}
    {dialog === 'personality' && <Modal title="每一口，都是你的美食人格" subtitle="12 个小问题，聊聊你喜欢的味道和平时怎么吃。" onClose={closeDialog}>{profileLoading?<p role="status">正在打开你的口味档案…</p>:<PersonalityTool key={user?.id||'guest'} onResult={savePersonality} onOpen={openRecipe} candidates={candidates} identity={user?.id||'guest'} personality={personality}/>}</Modal>}
    {dialog === 'poll' && <Modal title="让饭搭子来决定" subtitle="自己纠结的事，让朋友一起选。" onClose={closeDialog}><PollTool user={user} candidates={candidates} initialId={initialPoll} onLogin={() => setDialog('login')} onOpen={openRecipe} onToast={setToast}/></Modal>}
    {dialog === 'preferences' && <Modal title="好吃，也要合你的口味" subtitle="偏好保存在本机，用于选菜。发送 AI 消息时，会一并提供这些饮食条件。" onClose={closeDialog}><PreferencesForm value={prefs} onChange={savePrefs} onDone={() => { closeDialog(); setToast('记住啦！接下来按你的口味选菜'); }} count={candidates.length}/></Modal>}
    {dialog === 'recipe' && selectedRecipe && <Modal title={selectedRecipe.title} onClose={closeDialog} wide>{renderDetail(selectedRecipe)}</Modal>}
    {dialog === 'record' && <Modal title="记录这一餐" onClose={closeDialog}><RecordForm user={user} initialRecipe={recordRecipe} onLogin={showLogin} onSaved={() => {goTo('book');window.location.hash='book/diary';setRefreshKey(k => k+1);setBookTab('diary');setToast('已保存到饭本');}}/></Modal>}
    {dialog === 'login' && <Modal title="给你的饭本，留一个专属位置" onClose={closeDialog}><Empty icon={<Tomato size={76}/>} title="登录后，把美味好好收藏" text="保存照片日记、发起朋友投票，都需要先登录。"><a className="primary-button" href={'/signin-with-chatgpt?return_to=' + encodeURIComponent(typeof window === 'undefined' ? '/' : window.location.pathname + window.location.search + window.location.hash)} target="_top"><LogIn size={18}/>使用 ChatGPT 登录</a></Empty></Modal>}
  </div>;
}

function watchSeasonPreference(notify: () => void) {
  window.addEventListener('storage', notify);
  return () => window.removeEventListener('storage', notify);
}
function seasonPreference() {
  try { return localStorage.getItem('sl-desk-seasonal') === 'yes'; } catch { return false; }
}
function SeasonReminder({day}: {day: string}) {
  const enabled = useSyncExternalStore(watchSeasonPreference, seasonPreference, () => false);
  if (!enabled || !day) return null;
  const term = calendarYear(Number(day.slice(0,4))).filter(event => event.kind === 'term' && event.date <= day).at(-1);
  return term ? <a className="food-season-note" href="#planner/seasonal"><Leaf size={16}/>{term.name} · 看看当期时令食材</a> : null;
}

function PreferencesForm({ value, onChange, onDone, count }: { value: Preferences; onChange: (p: Preferences) => void; onDone: () => void; count: number }) {
  const [draft,setDraft]=useState((value.avoid||[]).join('，'));
  return <div className="preferences-form"><h3>这些食材，先不选</h3><p className="muted">选择需要避开的食材类别。包装食品的配料也请自行核对。</p><div className="allergen-options">{allergens.map(item => <button key={item} className={value.excluded.includes(item) ? 'selected' : ''} aria-pressed={value.excluded.includes(item)} onClick={() => onChange({...value,excluded:value.excluded.includes(item)?value.excluded.filter(x=>x!==item):[...value.excluded,item]})}>{item}{value.excluded.includes(item)&&<Check size={15}/>}</button>)}</div><label className="pref-input">其他忌口食材<input className="field" value={draft} placeholder="例如：香菜，牛肉" onChange={e=>{setDraft(e.target.value);onChange({...value,avoid:e.target.value.split(/[，、,]/).map(x=>x.trim()).filter(Boolean)})}}/></label><h3>偏爱的口味</h3><div className="allergen-options">{['清淡','酸甜','咸鲜','麻辣','奶香','蒜香','甜'].map(t=><button key={t} className={value.tastes?.includes(t)?'selected':''} aria-pressed={!!value.tastes?.includes(t)} onClick={()=>onChange({...value,tastes:value.tastes?.includes(t)?value.tastes.filter(a=>a!==t):[...(value.tastes||[]),t]})}>{t}</button>)}</div><h3>今天有多少时间做饭？</h3><div className="time-options">{[{value:0,label:'慢慢来，不限时'},{value:15,label:'15 分钟内'},{value:20,label:'20 分钟内'},{value:30,label:'30 分钟内'}].map(item => <button key={item.value} className={value.maxTime===item.value?'selected':''} onClick={()=>onChange({...value,maxTime:item.value})} aria-pressed={value.maxTime===item.value}><Clock3 size={16}/>{item.label}</button>)}</div><label className="vegetarian-option"><input type="checkbox" checked={value.vegetarian} onChange={e=>onChange({...value,vegetarian:e.target.checked})}/><span><strong>这次想吃素</strong><small>不含肉、鱼虾，保留蛋和奶。</small></span><span className="toggle-visual" aria-hidden="true"/></label><p className="preference-result">现在有 <strong>{count}</strong> 道菜符合你的偏好。{count === 0 ? '可以放宽时间限制，或调整食材选择。' : '一会儿见，好味道！'}</p><div className="button-row"><button className="text-button" onClick={()=>{setDraft('');onChange(defaultPrefs)}}>重置偏好</button><button className="primary-button" onClick={onDone}><Check size={17}/>就按这个选</button></div></div>;
}
