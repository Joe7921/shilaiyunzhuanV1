'use client';
import {useEffect,useMemo,useState} from 'react';
import {ChevronDown,SlidersHorizontal} from 'lucide-react';
import {matchesPrefs,type Preferences,type User} from '@/lib/client';
import {recipes,type Recipe} from '@/lib/recipes';
import {assessNutrition,conditionNotes,nutritionConditions,nutritionSources,type NutritionCondition} from '@/lib/planner/nutrition';
import {defaultConstraints,overallPrefs,sections,tabNames,toolsFit,toolOptions,words,type DeskTab,type Constraints} from '@/lib/planner/local';
import {Pantry} from './pantry';
import {MenuDesk} from './menus';
import {PracticeDesk,SeasonalDesk,WishDesk} from './creative';
import {usePlannerData} from './use-planner-data';

type PlannerProps={day:string;prefs:Preferences;user:User|null;profileLoading:boolean;open:(r:Recipe)=>void;onPrefs:()=>void};

function currentTool():DeskTab {
 const section=typeof window==='undefined'?'':window.location.hash.split('/')[1];
 return sections.find(item=>item===section)||'pantry';
}
function readSettings(key:string,loading:boolean) {
 const initial={conditions:defaultConstraints,remember:false,reminder:false};
 if(loading||typeof window==='undefined')return initial;
 try {
   initial.reminder=localStorage.getItem('sl-desk-seasonal')==='yes';
   const saved=JSON.parse(localStorage.getItem(key)||'null');
   if(saved&&['conditions','tools','avoid','tastes'].every(field=>Array.isArray(saved[field]))) {
     initial.conditions={...defaultConstraints,...saved};
     initial.remember=true;
   }
 } catch { /* Device storage is optional. */ }
 return initial;
}
export default function PlannerDesk(props:PlannerProps){
 return <PlannerTools key={props.profileLoading?'loading':props.user?.id||'guest'} {...props}/>;
}
function PlannerTools({day,prefs,user,profileLoading,open,onPrefs}:PlannerProps){
 const key='sl-desk-filters-'+(user?.id||'guest');
 const [initial]=useState(()=>readSettings(key,profileLoading));
 const [tab,setTab]=useState<DeskTab>(currentTool),[c,setC]=useState<Constraints>(initial.conditions);
 useEffect(()=>{
   const route=()=>setTab(currentTool());
   route();window.addEventListener('hashchange',route);return ()=>window.removeEventListener('hashchange',route);
 },[]);
 const [extra,setExtra]=useState(initial.conditions.avoid.join('，')),[remember,rememberSettings]=useState(initial.remember),[reminder,setReminder]=useState(initial.reminder);
 const store=usePlannerData(user?.id||null,profileLoading);
 useEffect(()=>{if(profileLoading)return;try{if(remember)localStorage.setItem(key,JSON.stringify(c));else localStorage.removeItem(key)}catch{}},[remember,c,key,profileLoading]);
 const combined=useMemo(()=>overallPrefs(prefs,c),[prefs,c]);
 const health=c.conditions.filter((v):v is NutritionCondition=>nutritionConditions.includes(v as NutritionCondition));
 const pool=useMemo(()=>recipes.filter(r=>matchesPrefs(r,combined)&&toolsFit(r,c.tools)).map(r=>({r,s:assessNutrition(r,c.conditions as NutritionCondition[])})).filter(x=>x.s.eligible)
  .sort((a,b)=>b.s.score-a.s.score||Number(b.r.tastes.some(t=>combined.tastes?.includes(t)))-Number(a.r.tastes.some(t=>combined.tastes?.includes(t)))).map(x=>x.r),[combined,c]);
 function toggle(key:'conditions'|'tools'|'tastes',v:string){setC(p=>({...p,[key]:p[key].includes(v)?p[key].filter(x=>x!==v):key==='tools'&&v==='仅基础餐具'?[v]:[...p[key].filter(x=>key!=='tools'||x!=='仅基础餐具'),v]}))}
 function setSeasonReminder(v:boolean){setReminder(v);try{localStorage.setItem('sl-desk-seasonal',v?'yes':'no')}catch{}}
 const dims=c.conditions.filter(x=>nutritionConditions.includes(x as NutritionCondition));
 const usesBudget=tab==='diet'||tab==='party'||tab==='saving'||tab==='wish';
 const usesPeople=usesBudget||tab==='pantry';
 return <div className="desk-page page-content kitchen-tool-page">
 <header className="kitchen-tool-heading"><h1>{tabNames[tab]}</h1></header>
 {usesPeople&&<div className="desk-base"><label>用餐人数<input type="number" aria-label="计划用餐人数" min="1" max="30" value={c.people||''} onChange={e=>setC({...c,people:Math.min(30,Math.max(0,Math.floor(Number(e.target.value))))})}/></label>
 {usesBudget&&<label>总预算（元）<input type="number" aria-label="计划总预算（元）" min="0" step=".5" value={c.budget} onChange={e=>setC({...c,budget:Math.max(0,Number(e.target.value))})}/></label>}</div>}
 <details className="desk-detail desk-conditions"><summary><SlidersHorizontal size={16}/> 口味、身体情况和厨具 <ChevronDown size={15}/></summary>
 <button className="desk-button" onClick={onPrefs}>修改过敏与忌口</button><p className="desk-foot">{pool.length} 道菜符合当前条件。</p>
 <h4>选餐时考虑</h4><div className="desk-chips">{nutritionConditions.map(x=><button key={x} aria-pressed={dims.includes(x)} onClick={()=>toggle('conditions',x)}>{x}</button>)}</div>
 {health.map(h=><p className="desk-foot" key={h}>{conditionNotes[h]} <a href={nutritionSources[h].url} target="_blank" rel="noreferrer">参考依据</a></p>)}
 <h4>我想吃的口味</h4><div className="desk-chips">{['咸鲜','酸甜','蒜香','麻辣','清淡','奶香'].map(x=><button key={x} aria-pressed={c.tastes.includes(x)} onClick={()=>toggle('tastes',x)}>{x}</button>)}</div>
 <label>本次所有人不吃的食材<input value={extra} onChange={e=>{setExtra(e.target.value);setC({...c,avoid:words(e.target.value)})}} placeholder="例如 香菜，花生，牛肉"/></label>
 <h4>可用厨具</h4><p className="desk-foot">未选择表示不限。刀板和碗筷按基础餐具处理。</p><div className="desk-chips">{toolOptions.map(x=><button key={x} aria-pressed={c.tools.includes(x)} onClick={()=>toggle('tools',x)}>{x}</button>)}</div>
 <label className="desk-inline"><input type="checkbox" checked={remember} onChange={e=>rememberSettings(e.target.checked)}/>仅在本机记住以上规划条件</label></details>
 {usesPeople&&!c.people?<p role="status">请输入至少 1 位用餐人数。</p>:<section className="desk-panel" data-tool={tab}>
 {store.error&&<p role="alert">{store.error} <button className="desk-link" onClick={store.reload}>重新读取</button></p>}
 {tab==='pantry'&&<Pantry pool={pool} people={c.people} today={day} store={store} open={open} restricted={!!(health.length||combined.vegetarian||combined.excluded.length||combined.avoid?.length)}/>}
 {(tab==='diet'||tab==='party'||tab==='saving')&&<MenuDesk key={tab} kind={tab} conditions={{...c,tastes:combined.tastes||[]}} pool={pool} today={day} store={store} open={open}/>}
 {tab==='wish'&&<WishDesk c={c} prefs={combined}/>}
 {tab==='seasonal'&&<SeasonalDesk conditions={health} day={day} pool={pool} open={open} reminder={reminder} onReminder={setSeasonReminder}/>}
 {(tab==='coach'||tab==='pitfalls')&&<PracticeDesk key={tab} kind={tab} pool={pool} store={store} open={open} restricted={!!(health.length||combined.vegetarian||combined.excluded.length||combined.avoid?.length)}/>}</section>}</div>
}
