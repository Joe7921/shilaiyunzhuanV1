'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronDown, CookingPot, Copy, Plus, RefreshCw, SlidersHorizontal, Sparkles } from 'lucide-react';
import type { Preferences } from '@/lib/client';
import type { Recipe } from '@/lib/recipes';
import { RecipeSignInRequired, readRecipeRecommendations, streamAiTask, type RecipeChatMessage as ModelMessage, type RecipeReading as Reading } from '@/lib/ai/tasks';
import { resolveTarotDraws, tarotReading, TAROT_DECK_ID } from '@/lib/tarot';
import { RecipePresentation } from '@/lib/ai/recipe-presentation';
import { RecipeComposer } from './recipe-composer';
import {CookButton} from './fridge/cook';
import {loadFridge} from '@/lib/fridge/client';
import {groupItems,usable} from '@/lib/fridge/model';
import KitchenHome from './kitchen-home/KitchenHome';
import RecipeRitual from './recipe-ritual';
import { ConversationHost, RecommendationProgress, type CatOrigin, type RecommendationRun } from './recipe-progress';
import './recipe-viewport.css';

type RitualMode = 'cards' | 'zodiac';
type Mode = 'none' | RitualMode;
type Message = ModelMessage & { run?: RecommendationRun };
export type KitchenHomeRoute = 'home' | 'home/chat' | `home/ritual/${RitualMode}`;
export function isKitchenHomeRoute(value: string): value is KitchenHomeRoute {
  return value === 'home' || value === 'home/chat' || value === 'home/ritual/cards' || value === 'home/ritual/zodiac';
}
type Conversation = {
  fridge:boolean;
  mode: Mode;
  lastMode: RitualMode;
  draft: string;
  chatDraft: string;
  reading: Reading | null;
  ritualResult: Reading | null;
  ritualIdea: string | null;
  focusedRecipeId: string | null;
  messages: Message[];
};
const blank: Conversation = {fridge:false,mode:'none', lastMode:'cards', draft:'', chatDraft:'', reading:null, ritualResult:null, ritualIdea:null, focusedRecipeId:null, messages:[]};
const isRitual = (mode: unknown): mode is RitualMode => mode === 'cards' || mode === 'zodiac';
const storageKey = 'sl-recipe-conversation-v1';

function asksForNewChoices(text:string) {
  if (/不(?:用|要)(?:再|重新)?推荐/.test(text)) return false;
  return /再推荐|重新推荐|推荐(?:几道|一些|别的|其他)|换一组|换个菜|换(?:一|几)道菜|换一道[，。！？?！]?$|再来几道|还有别的(?:菜|选择)/.test(text);
}

function savedReading(input: unknown): Reading | null {
  if (!input || typeof input !== 'object') return null;
  const r = input as Partial<Reading>;
  if (!isRitual(r.mode) || typeof r.title !== 'string' || typeof r.meaning !== 'string') return null;
  if (r.mode === 'cards' && r.cards !== undefined) {
    if (r.deckId !== undefined && r.deckId !== TAROT_DECK_ID) return null;
    const cards = resolveTarotDraws(r.cards);
    return cards ? tarotReading(cards, typeof r.inspiration === 'string' ? r.inspiration.slice(0,2000) : null) : null;
  }
  if (typeof r.recipeId !== 'string') return null;
  return {mode:r.mode, title:r.title, meaning:r.meaning, recipeId:r.recipeId,
    ...(r.inspiration === null || (typeof r.inspiration === 'string' && r.inspiration.length <= 2000)
      ? {inspiration:r.inspiration} : {})};
}

function savedMessage(message: Message): Message {
  const run = message.run;
  if (!run || typeof run.id !== 'string' || !['running','complete','stopped','error'].includes(run.status)
    || !Array.isArray(run.phases)) return {role:message.role,content:message.content};
  const phases = run.phases.filter(phase => phase && ['cards','idea','context','catalog','synthesis'].includes(phase.phase)
    && typeof phase.title === 'string' && typeof phase.content === 'string'
    && ['running','complete'].includes(phase.status)).slice(0,5);
  const selection = readRecipeRecommendations(run.recommendations);
  const maxChoices=selection ? 1+selection.candidates.length : 0;
  const visibleChoices=run.status === 'complete' ? maxChoices : typeof run.visibleChoices === 'number' && Number.isFinite(run.visibleChoices)
    ? Math.max(0,Math.min(maxChoices,Math.floor(run.visibleChoices))) : 0;
  return {...message, run:{...run, phases,recommendations:selection || undefined,visibleChoices,
    ...(run.status === 'running' ? {status:'stopped',message:'上次推荐已中断，可以补充想法后继续。'} : {})}};
}

function restore(): Conversation {
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey) || 'null');
    if (!saved || !isRitual(saved.lastMode)
      || !(saved.mode === 'none' || isRitual(saved.mode)) || typeof saved.draft !== 'string'
      || !Array.isArray(saved.messages) || !saved.messages.every((m: Message) => m && ['user','assistant'].includes(m.role) && typeof m.content === 'string')) return blank;
    const reading = savedReading(saved.reading);
    // Earlier sessions used a single draft field for both input screens.
    const legacyChat = saved.view === 'chat' && typeof saved.chatDraft !== 'string';
    return {fridge:saved.fridge===true,mode:saved.mode,lastMode:saved.lastMode,messages:saved.messages.map(savedMessage),reading,
      focusedRecipeId:typeof saved.focusedRecipeId === 'string' ? saved.focusedRecipeId : null,
      draft:legacyChat ? '' : saved.draft,
      chatDraft:typeof saved.chatDraft === 'string' ? saved.chatDraft : legacyChat ? saved.draft : '',
      ritualResult:savedReading(saved.ritualResult) ?? (legacyChat ? reading : null),
      ritualIdea:saved.ritualIdea === null ? null : typeof saved.ritualIdea === 'string'
        ? saved.ritualIdea.slice(0,2000) : saved.draft.trim() || null};
  } catch { return blank; }
}

function formatted(text: string) {
  return text.split(/(\*\*[^*\n]+\*\*)/g).map((part, index) =>
    part.startsWith('**') && part.endsWith('**') ? <strong key={index}>{part.slice(2,-2)}</strong> : part);
}
function Answer({text}: {text: string}) {
  const blocks: ReactNode[] = [];
  const lines = text.trim().split(/\r?\n/);
  for (let i = 0; i < lines.length;) {
    const line = lines[i++].trim();
    if (!line) continue;
    if (/^#{1,6}\s/.test(line)) { blocks.push(<h3 key={i}>{formatted(line.replace(/^#+\s+/,''))}</h3>); continue; }
    const ordered = /^\d+[.、)]\s*/;
    const bullet = /^[-*•]\s+/;
    const marker = ordered.test(line) ? ordered : bullet.test(line) ? bullet : null;
    if (!marker) { blocks.push(<p key={i}>{formatted(line)}</p>); continue; }
    const items = [line.replace(marker,'')];
    while (i < lines.length && marker.test(lines[i].trim())) items.push(lines[i++].trim().replace(marker,''));
    const List = marker === ordered ? 'ol' : 'ul';
    blocks.push(<List key={i}>{items.map((item, n) => <li key={n}>{formatted(item)}</li>)}</List>);
  }
  return <div className="kchat-prose">{blocks}</div>;
}

function CopyReply({text}: {text: string}) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!copied && !failed) return;
    const timer = setTimeout(() => {setCopied(false);setFailed(false);}, 2200);
    return () => clearTimeout(timer);
  }, [copied, failed]);
  return <button className="kchat-copy" type="button" aria-label="复制这条回复" onClick={async () => {
    try { await navigator.clipboard.writeText(text); setCopied(true); } catch { setFailed(true); }
  }}>{copied ? <Check size={15}/> : <Copy size={15}/>}<span>{copied ? '已复制' : failed ? '请选中文字复制' : '复制'}</span></button>;
}

export default function RecipeChatHome({userId=null,profileLoading=false,ready, route, navigate, candidates, preferences, onPreferences, renderSource}: {
  userId?:string|null;profileLoading?:boolean;ready: boolean; route: KitchenHomeRoute; navigate: (destination: KitchenHomeRoute) => void;
  candidates: Recipe[]; preferences: Preferences; onPreferences: () => void; renderSource: (recipe: Recipe) => ReactNode;
}) {
  const [session, setSession] = useState<Conversation>(() => ready ? restore() : blank);
  const [busy, setBusy] = useState(false);
  const active = useRef<{controller:AbortController; id:string} | null>(null);
  const [catOrigin, setCatOrigin] = useState<CatOrigin | null>(null);
  const answerAnchor = useRef<HTMLDivElement>(null);
  const scrollArea = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const {messages, mode, reading} = session;
  const inChat = route === 'home/chat';
  const isTarot = Boolean(reading?.mode === 'cards' && reading.cards);
  const lastRun = messages.at(-1)?.run;
  const firstRecommendation = isTarot && !session.focusedRecipeId && !messages.some(message => message.run?.status === 'complete');
  const hideComposer = busy && firstRecommendation;
  const recordRitual = useCallback((ritualResult: Reading | null) => {
    setSession(s => ({...s,ritualResult:ritualResult ? {...ritualResult,inspiration:s.ritualIdea} : null}));
  }, []);

  useEffect(() => {
    if (!ready) return;
    try { sessionStorage.setItem(storageKey, JSON.stringify(session)); } catch { /* This tab can still chat in memory. */ }
  }, [session, ready]);
  useEffect(() => () => {active.current?.controller.abort(); active.current = null;}, []);
  useEffect(() => {
    const element = scrollArea.current;
    if (!element) return;
    const onScroll = () => {
      stickToBottom.current = element.scrollHeight-element.scrollTop-element.clientHeight < 80;
    };
    element.addEventListener('scroll', onScroll, {passive:true});
    return () => element.removeEventListener('scroll', onScroll);
  }, [inChat]);
  useEffect(() => {
    if (!inChat || !stickToBottom.current) return;
    const scroll = () => {const element=scrollArea.current;if(element && stickToBottom.current) element.scrollTop=element.scrollHeight;};
    const frame = window.requestAnimationFrame(scroll);
    const timer = lastRun?.status === 'complete' ? window.setTimeout(scroll,460) : undefined;
    return () => {window.cancelAnimationFrame(frame);window.clearTimeout(timer);};
  }, [messages, inChat,lastRun?.status]);
  useEffect(() => {
    if (inChat || !active.current) return;
    const {controller,id} = active.current;
    active.current = null; controller.abort(); setBusy(false);
    setSession(s => ({...s,messages:s.messages.map(message => message.run?.id === id
      ? {...message,run:{...message.run,status:'stopped',message:'已离开本轮推荐，可以补充后继续。'}} : message)}));
  }, [inChat]);

  function changeMode(next: Mode) {
    setSession(s => ({...s, mode:next, lastMode:next === 'none' ? s.lastMode : next}));
  }
  function stop() {
    const pending = active.current;
    if (!pending) return;
    active.current = null;
    pending.controller.abort();
    setBusy(false);
    setSession(s => ({...s,messages:s.messages.map(message => message.run?.id === pending.id
      ? {...message,run:{...message.run,status:'stopped',message:message.run.recommend ? '已停止推荐，可以补充想法后继续。' : '已停止生成，可以补充后继续。'}} : message)}));
  }
  function restart() {
    active.current?.controller.abort();
    active.current = null;
    setBusy(false); setCatOrigin(null);
    setSession({...blank});
    navigate('home');
  }
  async function generate(history: Message[], context: Reading | null, recommend: boolean, chosenId: string | null = session.focusedRecipeId) {
    if (active.current) return;
    const controller = new AbortController();
    const id = crypto.randomUUID();
    active.current = {controller,id};
    const run: RecommendationRun = {id,status:'running',phases:[],recommend};
    setSession(s => ({...s,messages:[...history,{role:'assistant',content:'',run}]}));
    setBusy(true); stickToBottom.current = true;
    function update(change: (message: Message) => Message) {
      if (controller.signal.aborted || active.current?.id !== id) return;
      setSession(s => ({...s,messages:s.messages.map(message => message.run?.id === id ? change(message) : message)}));
    }
    const presenter = new RecipePresentation({signal:controller.signal,
      onPhase(event) {update(message => {
        const phases=message.run!.phases;
        return {...message,run:{...message.run!,phases:phases.some(phase=>phase.phase===event.phase)
          ? phases.map(phase=>phase.phase===event.phase ? event : phase) : [...phases,event]}};
      });},
      onText(text) {update(message=>({...message,content:text}));},
      onChoice(count) {update(message=>({...message,run:{...message.run!,visibleChoices:count}}));},
    });
    try {
      const input = history.map(({role,content,run}) => ({role,content:content || (run?.status === 'stopped' ? '（本轮推荐已由用户停止）' : '（上一轮回答未完成）')}));
      const selection = [...history].reverse().find(message => message.run?.recommendations)?.run?.recommendations;
      const references = selection ? [selection.primary,...selection.candidates] : [];
      const preferred=chosenId && candidates.some(recipe=>recipe.id===chosenId) ? chosenId : null;
      const recipeIds = preferred ? [preferred,...references.filter(id=>id!==preferred)].slice(0,4) : references.length ? references : undefined;
      if(session.fridge&&profileLoading)throw Error('正在打开账号资料，请稍后再试。');
      const fridge=session.fridge?{enabled:true as const,...(userId?{}:{items:groupItems(usable(await loadFridge(null)))})}:undefined;
      const data = await streamAiTask('recipe.chat', {messages:input,reading:context,preferences,recommend,recipeIds,fridge}, {
        signal:controller.signal,
        onEvent(event) {presenter.push(event);},
      });
      if (data.recommendations) update(message=>({...message,run:{...message.run!,recommendations:data.recommendations,visibleChoices:0}}));
      const choices=data.recommendations ? [data.recommendations.primary,...data.recommendations.candidates] : [];
      await presenter.finish(data.reply,choices);
      update(message => ({...message,content:data.reply,run:{...message.run!,status:'complete',recommendations:data.recommendations,
        visibleChoices:choices.length,
        phases:message.run!.phases.map(phase => ({...phase,status:'complete'}))}}));
    } catch (err) {
      presenter.cancel();
      if (active.current?.id === id && !controller.signal.aborted) {
        const message = err instanceof TypeError ? '连接中断，请检查网络后重试。'
          : err instanceof Error ? err.message : '暂时没有收到回复，请重试。';
        const returnTo = window.location.pathname + window.location.search + '#home/chat';
        update(turn => ({...turn,run:{...turn.run!,status:'error',message,
          ...(err instanceof RecipeSignInRequired ? {loginHref:'/signin-with-chatgpt?return_to=' + encodeURIComponent(returnTo)} : {})}}));
      }
    } finally {
      if (active.current?.id === id) {active.current = null;setBusy(false);}
    }
  }
  function submit(context: Reading | null) {
    if (inChat && active.current) return;
    const draft = inChat ? session.chatDraft : context ? session.ritualIdea || '' : session.draft;
    const content = draft.trim() || (!inChat && context ? '请结合这次占卜，推荐一道主推菜和几道候选，并说明理由。' : '');
    if (!content) return;
    if (!inChat && active.current) {
      active.current.controller.abort();
      active.current = null;
    }
    const previous = inChat ? [...messages] : [];
    // A legacy interrupted session can end on a user turn; keep the model history alternating.
    if (previous.at(-1)?.role === 'user') previous.push({role:'assistant',content:'（上一轮回答未完成）'});
    const history: Message[] = [...previous, {role:'user',content}];
    const recommend = Boolean(context?.cards && (!inChat || asksForNewChoices(content) || !messages.some(message => message.run?.recommendations) || (lastRun?.status === 'stopped' && lastRun.recommend)));
    setSession(s => ({...s, chatDraft:'', reading:context,focusedRecipeId:recommend ? null : s.focusedRecipeId}));
    if (!inChat) navigate('home/chat');
    void generate(history, context, recommend,recommend ? null : session.focusedRecipeId);
  }
  function chooseRecipe(recipe:Recipe) {
    const pending=active.current;
    active.current=null;
    pending?.controller.abort();
    const history:Message[]=messages.map(message=>pending && message.run?.id===pending.id
      ? {...message,run:{...message.run!,status:'stopped',message:'已选好这道菜，接下来看看怎么做。'}} : message);
    if(history.at(-1)?.role === 'user') history.push({role:'assistant',content:'（上一轮回答未完成）'});
    history.push({role:'user',content:`我想做「${recipe.title}」，请按这道菜的菜谱，告诉我食材用量和做法。`});
    setSession(s=>({...s,focusedRecipeId:recipe.id,chatDraft:''}));
    void generate(history,reading,false,recipe.id);
  }
  function beginRitual(ritualMode: RitualMode, inspiration: string | null) {
    active.current?.controller.abort();
    active.current = null;
    setBusy(false);
    const rect = document.querySelector('.kh-diviner-portrait')?.getBoundingClientRect();
    setCatOrigin(rect ? {left:rect.left,top:rect.top,width:rect.width} : null);
    setSession(s => ({...s, mode:ritualMode, lastMode:ritualMode, ritualResult:null, ritualIdea:inspiration,focusedRecipeId:null}));
    navigate(`home/ritual/${ritualMode}`);
  }
  function start() {
    if (isRitual(mode)) beginRitual(mode, session.draft.trim() || null);
    else submit(null);
  }
  if (route === 'home') return <KitchenHome fridge={session.fridge} onFridge={prompt=>setSession(s=>({...s,fridge:!s.fridge,draft:s.fridge?(s.draft===prompt?'':s.draft):s.draft.trim()?s.draft:prompt}))} value={session.draft} onChange={draft => setSession(s => ({...s,draft}))}
    mode={mode} onMode={changeMode} onSend={start} busy={!ready} onPreferences={onPreferences}
    onDivine={() => beginRitual('cards', null)}/>;
  if (route === 'home/ritual/cards' || route === 'home/ritual/zodiac') {
    const ritualMode = route === 'home/ritual/cards' ? 'cards' : 'zodiac';
    return <RecipeRitual mode={ritualMode} candidates={candidates}
    inspiration={session.ritualIdea}
    reading={session.ritualResult?.mode === ritualMode ? session.ritualResult : null}
    onRead={recordRitual}
    onMode={next => beginRitual(next, session.ritualIdea)}
    tastes={preferences.tastes || []} onCancel={() => navigate('home')}
    onPreferences={onPreferences} catOrigin={catOrigin || undefined} onComplete={result => {
      const rect = document.querySelector('[data-tarot-host]')?.getBoundingClientRect();
      setCatOrigin(rect ? {left:rect.left,top:rect.top,width:rect.width} : null);
      submit({...result,inspiration:session.ritualIdea});
    }}/>;
  }

  const reference = reading && candidates.find(recipe => recipe.id === reading.recipeId);
  return <section className={'kchat' + (isTarot ? ' rp-chat' : '')} aria-label="AI 菜谱对话" data-recipe-phase={lastRun?.status || 'ready'}>
    <header className="kchat-top"><div><CookingPot size={21}/><h1>菜谱对话</h1></div>
      <div><button type="button" aria-pressed={session.fridge} disabled={busy} onClick={()=>setSession(s=>({...s,fridge:!s.fridge}))}>{session.fridge?'已用冰箱':'用冰箱里的菜'}</button><button type="button" disabled={busy} onClick={onPreferences} aria-label="饮食偏好" title="饮食偏好"><SlidersHorizontal size={17}/></button>
        <button type="button" onClick={restart}><Plus size={16}/>新对话</button></div>
    </header>
    {isTarot && <ConversationHost origin={catOrigin} busy={busy}/>}
    <div className="kchat-thread" ref={scrollArea} data-chat-scroll="true" tabIndex={0} aria-label="菜谱对话内容">
      {reading && !isTarot && <details className="kchat-reading">
        <summary><Sparkles size={17}/><span>{reading.title}</span><ChevronDown size={16}/></summary>
        {reading.inspiration !== undefined && <p>{reading.inspiration
          ? <>沿着你的灵感 <q>{reading.inspiration}</q></>
          : '这餐交给食签决定。'}</p>}
        <p>{reading.meaning}</p>{reference && <details className="kchat-reference"><summary>查看这次占卜的参考菜谱 · {reference.title}</summary>{renderSource(reference)}</details>}
      </details>}
      {messages.map((message, index) => <div key={message.run?.id || index}
        className={'kchat-turn kchat-'+message.role}>
        {message.role === 'assistant' ? message.run ? <RecommendationProgress run={message.run} candidates={candidates} onChooseRecipe={chooseRecipe}
          choiceDisabled={busy && lastRun?.recommend === false}>
          {message.content && <div className="rp-reply"><div className="kchat-speaker"><CookingPot size={16}/>食来运转</div>
            <Answer text={message.content}/>{message.run.status === 'complete' && <><CopyReply text={message.content}/>{!message.run.recommend&&!profileLoading&&<CookButton userId={userId} text={message.content}/>}</>}</div>}
          {index === messages.length - 1 && (message.run.status === 'error' || message.run.status === 'stopped') && <><button className="rp-retry" type="button" disabled={busy}
            onClick={() => void generate(messages.slice(0,index),reading,message.run!.recommend)}><RefreshCw size={14}/>重新推荐</button>{session.fridge&&<a href="#book/fridge">去我的冰箱</a>}</>}
        </RecommendationProgress> : <><div className="kchat-speaker"><CookingPot size={16}/>食来运转</div>
          <Answer text={message.content}/><CopyReply text={message.content}/>{!profileLoading&&<CookButton userId={userId} text={message.content}/>}</> : <p>{message.content}</p>}
      </div>)}
      {messages.at(-1)?.role === 'user' && !busy && <div className="kchat-error">
        <p role="status">上次回答尚未完成，可以重试或补充想法。</p>
        <button onClick={() => void generate(messages, reading,isTarot)}>重试</button>
      </div>}
      <div ref={answerAnchor}/>
    </div>
    <div className={'kchat-compose' + (isTarot ? ' rp-composer-shell' : '')} data-input-hidden={hideComposer}>
      <RecipeComposer value={session.chatDraft} onChange={chatDraft => setSession(s => ({...s,chatDraft}))}
          mode={reading?.mode || 'none'} onMode={changeMode} onSend={() => submit(reading)} compact lockMode busy={busy}
          onStop={busy ? stop : undefined}/>
    </div>
  </section>;
}
