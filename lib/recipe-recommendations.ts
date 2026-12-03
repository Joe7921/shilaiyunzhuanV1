import {buildShoppingList,ingredientInfo,type PantryItem} from './planner/cost';
import { matchesPrefs, type Preferences } from './client';
import { ritualRecipes } from './recipe-inspiration';
import { recipes, type Recipe } from './recipes';

export type RecommendationEvidence = {
  source: 'idea' | 'preference' | 'card'; condition: string; fact: string;
  cardId?: string; cardName?: string; orientation?: 'upright' | 'reversed';
};
export type RecommendationProof = { matched: RecommendationEvidence[]; comparison: string; caveat?: string };
export type RecommendationPlan = {
  primary: string; candidates: string[]; reasons: Record<string,string>;
  proofs: Record<string,RecommendationProof>; selectionSummary: string;
};
export type RecipeCardHint = {id:string;name:string;orientation:'upright'|'reversed';hint:string};
export type RecipeFacts = {
  id:string; title:string; description:string; ingredients:string[]; mainIngredients:string[];
  category:string; tastes:string[]; methods:string[]; tools:string[]; cookware:string[]; time:number;
  difficulty:string; tags:string[]; seasons:string[]; vegetarian:boolean; stepCount:number; cuisine:string;
};
type Signal = RecommendationEvidence & {key:string;points:number};
export type RecipeMatch = {
  recipe:Recipe; facts:RecipeFacts; score:number; evidence:string[];
  matched:RecommendationEvidence[]; priority:{idea:number;preference:number;card:number}; signals:Signal[];
  unmatched:RecommendationEvidence[];
  stock?:{missing:number;matched:number;mainMatches:number;note:string};
  notes:string[];
};

const methods: [string,RegExp][] = [
  ['炒',/炒|煸/], ['煮',/煮|煮沸|微沸/], ['炖',/炖|焖/], ['蒸',/蒸/], ['煎',/煎/], ['烤',/烤/], ['拌',/拌匀|凉拌|沙拉/],
];
const seasoning = /^(?:水|油|食用油|橄榄油|植物油|香油|黄油|盐|糖|白糖|冰糖|蜂蜜|生抽|老抽|酱油|鱼露|鱼油|蚝油|醋|米醋|料酒|淀粉|玉米淀粉|面粉|胡椒|黑胡椒|白胡椒|葱|小葱|葱花|姜|生姜|蒜|大蒜|蒜末)(?:粉|粒|片|末)?$/;
const homeCuisine = /中国|家常|川菜|粤菜|湘菜|鲁菜|苏菜|浙菜|闽菜|徽菜|本帮|东北|客家|淮扬|潮汕/;
const ingredientAliases:[string,RegExp][] = [
  ['番茄',/番茄|西红柿/], ['鸡蛋',/鸡蛋|蛋液|蛋清|蛋黄/], ['豆腐',/豆腐/], ['鸡肉',/鸡肉|鸡胸|鸡腿|鸡翅|鸡块|鸡丝|整鸡/],
  ['牛肉',/牛肉|肥牛|牛腩|牛排|牛柳/], ['猪肉',/猪肉|五花肉|排骨|猪小排|里脊肉|猪蹄/], ['鱼',/鱼(?!露|油|胶|酱)|鲈|鲫|鳕|鳜|三文鱼/],
  ['虾',/虾/], ['土豆',/土豆|马铃薯/], ['南瓜',/南瓜/], ['西兰花',/西兰花/], ['蘑菇',/蘑菇|菌菇|香菇|口蘑|白玉菇/],
  ['黄瓜',/黄瓜/], ['茄子',/茄子/], ['青菜',/青菜|小白菜|菠菜|油麦菜/], ['白菜',/白菜|娃娃菜/], ['萝卜',/萝卜/],
  ['玉米',/玉米/], ['山药',/山药/], ['莲藕',/莲藕|粉藕/], ['面条',/面条|挂面|拉面|意面/], ['米饭',/米饭|大米|稻米/],
  ['牛奶',/牛奶|纯牛奶/], ['奶酪',/奶酪|芝士/], ['裙带菜',/裙带菜/], ['味噌',/味噌/], ['昆布',/昆布/],
  ['花菜',/(?:^|[^黄])花菜|菜花/], ['豌豆',/青豌豆|豌豆(?!凉粉)/],
];
// Exact catalog names fill the gap beyond the small synonym list. No outside food
// knowledge or invented ingredient normalization is used for these literal names.
const catalogIngredientNames=[...new Set(recipes.flatMap(recipe=>recipe.ingredients.map(item=>item.name.trim())))].filter(Boolean)
  .sort((a,b)=>b.length-a.length||a.localeCompare(b));
const catalogIngredientSet=new Set(catalogIngredientNames);
const tasteSignals:[string,RegExp,RegExp][] = [
  ['清淡口味',/清淡|清爽|原味|本味/,/清淡|清鲜|清爽|原鲜/],
  ['辣味',/麻辣|香辣|酸辣|微辣|辣一点|吃辣/,/辣/],
  ['酸味',/酸鲜|酸甜|酸一点|酸味|酸香/,/酸/],
  ['甜味',/香甜|清甜|甜一点|甜味|微甜/,/甜/],
  ['奶香',/奶香|奶味/,/奶香|椰香/],
  ['鲜味',/鲜味|鲜香|鲜美|菌香|咸鲜/,/鲜|菌香/],
];

export function recipeFacts(recipe:Recipe):RecipeFacts {
  return { id:recipe.id,title:recipe.title,description:recipe.description,ingredients:recipe.ingredients.map(i=>i.name),
    mainIngredients:recipe.ingredients.map(i=>i.name).filter(name=>!seasoning.test(name)).slice(0,4),
    category:recipe.category,tastes:recipe.tastes,methods:methods.filter(([,pattern])=>pattern.test(recipe.steps.join(' '))).map(([name])=>name),
    tools:recipe.tools,cookware:recipe.tools.filter(tool=>/锅|烤箱|微波炉|电饭煲|炉/.test(tool)&&!/锅铲|锅盖|汤勺|漏勺/.test(tool)),time:recipe.time,difficulty:recipe.difficulty,tags:recipe.tags,seasons:recipe.seasons,
    vegetarian:recipe.vegetarian,stepCount:recipe.steps.length,cuisine:recipe.cuisine };
}

function positive(text:string) {
  return text.replace(/(?:不想|不要|不吃|不喝|不放|不做|排除)[^，。；;！!\n]*/g,'');
}
function ingredientTerms(text:string) {
  const aliases=ingredientAliases.filter(([,pattern])=>pattern.test(text));
  const literals=catalogIngredientNames.filter(name=>name.length>1 ? text.includes(name) : text.trim()===name);
  const extra=literals.filter(name=>!aliases.some(([,pattern])=>pattern.test(name))
    && !literals.some(longer=>longer!==name&&longer.includes(name)));
  return [...new Set([...aliases.map(([name])=>name),...extra])];
}
function ingredientPattern(term:string) {return ingredientAliases.find(([name])=>name===term)?.[1];}
function matchingIngredient(recipe:Recipe,term:string) {
  return recipe.ingredients.find(item=>(ingredientPattern(term)?.test(item.name)
    || (catalogIngredientSet.has(term)&&item.name===term))
    && (term!=='鱼'||!/鱼(?:露|油|胶|酱)/.test(item.name)))?.name;
}
type RequiredIngredientGroup={terms:string[];any:boolean};
function requiredIngredientGroups(text:string):RequiredIngredientGroup[] {
  const spans=[...text.matchAll(/(?:用|拿)([^，。；;！!\n]{1,40}?)(?:来做|做|煮|炖|蒸|炒|煎|烤|拌|熬)/g),
    ...text.matchAll(/(?:必须|一定|务必)(?:要|得)?(?:有|含|用|放|包含)([^，。；;！!\n]{1,40})/g),
    ...text.matchAll(/以([^，。；;！!\n]{1,30}?)(?:为主|作主料|当主料)/g)];
  return spans.map(match=>({terms:ingredientTerms(match[1]),any:/或|任选|任意一种/.test(match[1])})).filter(group=>group.terms.length>0);
}
function timeLimit(text:string) {
  const numeric=/(\d{1,3})\s*分钟(?:内|以内|左右)?/.exec(text);
  if(numeric) return Number(numeric[1]);
  if(/半小时/.test(text)) return 30;
  const chinese=/([一二两三四五六七八九十百]+)分钟/.exec(text)?.[1];
  if(!chinese) return 0;
  const n:Record<string,number>={一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9};
  if(chinese==='十') return 10;
  const [tens,ones]=chinese.split('十');
  return chinese.includes('十') ? (n[tens]||1)*10+(n[ones]||0) : n[chinese]||0;
}
function negativeIngredients(text:string) {
  const clauses=text.match(/(?:不想吃|不要|不吃|不放|排除)[^，。；;！!\n]*/g)||[];
  return [...new Set(clauses.flatMap(ingredientTerms))];
}
function directionName(text:string) {
  const value=positive(text);
  if(/甜品|甜点|糖水|蛋糕|饼干/.test(value)) return '甜品';
  if(/面条|拌面|汤面|意面|拉面/.test(value)) return '面食';
  if(/粥/.test(value)) return '粥';
  if(/汤(?!圆|包|面|粉|汁)|羹/.test(value)) return '汤羹';
  if(/米饭|炒饭|盖饭/.test(value)) return '米饭';
  if(/凉拌|凉菜|沙拉/.test(value)) return '凉菜';
  if(/家常/.test(value)) return '家常';
  return null;
}
function satisfiesDirection(recipe:Recipe,direction:string|null) {
  if(direction==='米饭') return /饭/.test(recipe.title)||recipe.ingredients.some(i=>/米饭/.test(i.name));
  if(direction==='凉菜') return recipe.category==='凉菜';
  if(direction==='家常') return homeCuisine.test(recipe.cuisine);
  return true;
}

/** Public facts only; workflow reminders are retained but never silently converted to fast-food scores. */
export function recommendationCatalog(
  prefs:Preferences,inspiration:string|null,latest:string,cardHints:readonly(string|RecipeCardHint)[],
  options:{pool?:readonly Recipe[];season?:string;inventory?:{people:number;items:PantryItem[]}}={},
):{total:number;matches:RecipeMatch[];notes:string[];conditions:string[]} {
  const pool=options.pool||recipes;
  const fresh=positive(latest), original=positive(inspiration||'');
  const latestDirection=directionName(latest);
  const negateSoup=/(?:不想|不要|不喝|不吃)[^，。；;！!\n]*(?:汤|羹)/.test(latest);
  const originDirection=directionName(inspiration||'');
  const direction=latestDirection || (negateSoup && originDirection==='汤羹' ? null : originDirection);
  const directionText=latestDirection ? latest : negateSoup ? '' : inspiration;
  const openTime=/不限时间|不限制时间|不赶时间|慢慢做/.test(latest);
  const explicitLimit=timeLimit(latest)||(openTime?0:timeLimit(inspiration||''));
  const negatives=[...new Set([...negativeIngredients(inspiration||''),...negativeIngredients(latest)])];
  const combinedPrefs={...prefs,avoid:[...(prefs.avoid||[]),...negatives],maxTime:explicitLimit ? Math.min(prefs.maxTime||explicitLimit,explicitLimit) : prefs.maxTime};
  const basic=pool.filter(recipe=>matchesPrefs(recipe,combinedPrefs));
  const allowed=ritualRecipes([...basic],directionText||null).filter(recipe=>satisfiesDirection(recipe,direction)
    && (!negateSoup || !/汤|羹/.test(recipe.category)));
  const latestIngredients=ingredientTerms(fresh);
  const wantedIngredients=latestIngredients.length ? latestIngredients : ingredientTerms(original);
  const freshRequired=requiredIngredientGroups(fresh);
  const originalRequired=requiredIngredientGroups(original);
  const latestNegative=negativeIngredients(latest);
  const requirements=[...(/改用|换用|改成|换成|改为/.test(latest)&&freshRequired.length ? [] : originalRequired),...freshRequired]
    .map(group=>({...group,terms:group.terms.filter(term=>!latestNegative.includes(term))})).filter(group=>group.terms.length>0)
    .filter((group,index,all)=>all.findIndex(other=>other.any===group.any&&other.terms.join('/')===group.terms.join('/'))===index);
  const requiredTerms=new Set(requirements.flatMap(group=>group.terms));
  const softIngredients=wantedIngredients.filter(term=>!requiredTerms.has(term));
  const latestTastes=tasteSignals.filter(([,pattern])=>pattern.test(fresh));
  const wantedTastes=latestTastes.length ? latestTastes : tasteSignals.filter(([,pattern])=>pattern.test(original));
  const userText=[fresh,original].join(' ');
  const quick=(!openTime && /快手|省时|赶时间|十几分钟/.test(userText))||Boolean(explicitLimit);
  const simple=/简单|省事|新手|少步骤/.test(userText);
  const requestedMethods=(input:string)=>methods.filter(([method])=>new RegExp('想'+method+'|'+method+'一道|清'+method).test(input));
  const freshMethods=requestedMethods(fresh);
  const wantedMethods=freshMethods.length ? freshMethods : latestDirection&&latestDirection!==originDirection ? [] : requestedMethods(original);
  const noSpicy=/(?:不想|不要|不吃|不能)[^，。；;！!\n]*辣|不辣/.test([latest,inspiration||''].join(' '));
  const available=allowed.filter(recipe=>(!noSpicy || (!recipe.tastes.some(taste=>/辣/.test(taste))
    && !recipe.ingredients.some(i=>/辣椒|辣酱|辣油/.test(i.name))))
    && requirements.every(group=>group.any ? group.terms.some(term=>Boolean(matchingIngredient(recipe,term)))
      : group.terms.every(term=>Boolean(matchingIngredient(recipe,term)))));
  const notes:string[]=[];
  const conditions=[direction ? '想要'+direction : '',explicitLimit ? explicitLimit+'分钟以内' : '',noSpicy ? '不要辣味' : '',
    ...requirements.map(group=>'必须含'+group.terms.join(group.any?'或':'、')),
    ...softIngredients.map(term=>'提到'+term),...wantedTastes.map(([name])=>name)].filter(Boolean);
  const hints=cardHints.map((item,index)=>typeof item==='string'
    ? {id:undefined,name:'本次食占',orientation:undefined,hint:item,key:'hint-'+index}
    : {...item,key:item.id+'-'+item.orientation});
  const matches=available.map((recipe,index):RecipeMatch=>{
    const facts=recipeFacts(recipe),signals:Signal[]=[],unmatched:RecommendationEvidence[]=[];
    const add=(source:Signal['source'],key:string,condition:string,fact:string,points:number,card?:typeof hints[number])=>{
      signals.push({source,key,condition,fact,points,...(card?.id ? {cardId:card.id,cardName:card.name,orientation:card.orientation}: {})});
    };
    for(const [index,group] of requirements.entries()) {
      const actual=group.terms.map(term=>matchingIngredient(recipe,term)).filter(Boolean);
      add('idea','required:'+index,'你明确要用'+group.terms.join(group.any?'或':'、')+'做菜','实际配方含'+[...new Set(actual)].join('、'),100);
    }
    for(const term of softIngredients) {
      const ingredient=matchingIngredient(recipe,term);
      if(ingredient) add('idea','ingredient:'+term,'你提到'+term,'实际配方含'+ingredient,100);
      else unmatched.push({source:'idea',condition:'你提到'+term,fact:'配方未列'+term+'，需要接受换一种主料'});
    }
    for(const [name,,pattern] of wantedTastes) {
      if(facts.tastes.some(taste=>pattern.test(taste))) add('idea','taste:'+name,'你想要'+name,'菜谱味型是'+facts.tastes.join('、'),80);
      else unmatched.push({source:'idea',condition:'你偏向'+name,fact:'菜谱标为'+facts.tastes.join('、')+'味，未命中这项口味偏好'});
    }
    if(simple&&recipe.difficulty==='简单') add('idea','simple','你希望做法简单','菜谱标为简单，共'+facts.stepCount+'步',20);
    if(quick) add('idea','time','你希望'+(explicitLimit ? explicitLimit+'分钟以内' : '快手省时'),'预计'+recipe.time+'分钟',Math.max(1,65-recipe.time));
    for(const [method] of wantedMethods) if(facts.methods.includes(method))
      add('idea','method:'+method,'你提到'+method+'的做法','实际步骤包含'+method,50);
    for(const taste of prefs.tastes||[]) {
      if(facts.tastes.includes(taste)) add('preference','taste:'+taste,'你已保存'+taste+'口味偏好','菜谱味型含'+taste,10);
      else unmatched.push({source:'preference',condition:'你已保存'+taste+'口味偏好',fact:'菜谱标为'+facts.tastes.join('、')+'味，没有'+taste+'标签'});
    }
    for(const card of hints) {
      const quote='「'+card.hint+'」'; let actionable=false;
      if(/清淡|清爽|原味|本味|食材的味道/.test(card.hint)) {
        actionable=true;if(facts.tastes.some(taste=>/清淡|清鲜|清爽|原鲜/.test(taste)))
          add('card','light:'+card.key,quote,'菜谱标有'+facts.tastes.filter(taste=>/清淡|清鲜|清爽|原鲜/.test(taste)).join('、')+'味型',3,card);
      }
      if(/一口锅|一锅|减少同时开火/.test(card.hint)) {
        actionable=true;if(facts.cookware.length===1) add('card','one-pot:'+card.key,quote,'加热器皿只需'+facts.cookware[0]+'，共'+facts.stepCount+'步',3,card);
      }
      if(/慢炖|慢煮|炖煮/.test(card.hint)) {
        actionable=true;if(facts.methods.includes('炖')) add('card','stew:'+card.key,quote,'实际步骤包含炖或焖',3,card);
      }
      if(/温热|热汤|暖汤/.test(card.hint)) {
        actionable=true;if(/汤|羹/.test(facts.category)) add('card','warm-soup:'+card.key,quote,'菜谱类别为'+facts.category+'，步骤有加热煮制',3,card);
      }
      if(/熟悉的家常|熟悉家常|家常做法|家常味/.test(card.hint)) {
        actionable=true;if(homeCuisine.test(facts.cuisine)) add('card','home:'+card.key,quote,'菜谱标为'+facts.cuisine,3,card);
      }
      if(/易碎的豆腐|轻翻.*豆腐/.test(card.hint)) {
        actionable=true;if(facts.ingredients.some(name=>/豆腐/.test(name))) add('card','tofu:'+card.key,quote,'实际主料含豆腐，可在跟做时轻推翻动',3,card);
      }
      if(/当季|一季正当时/.test(card.hint)) {
        actionable=true;if(options.season && facts.seasons.includes(options.season) && facts.seasons.length<4)
          add('card','season:'+card.key,quote,'菜谱明确标注适用'+options.season+'季',3,card);
      }
      if(!actionable && index===0) notes.push(card.name+'的提示'+quote+'用于备料或做法提醒，没有据此指定某一道菜。');
    }
    if(direction) add('idea','direction','你想要'+direction,'菜谱分类为'+facts.category+'，菜系为'+facts.cuisine,0);
    if(combinedPrefs.maxTime) add('preference','limit','用时不超过'+combinedPrefs.maxTime+'分钟','预计'+recipe.time+'分钟，已通过时长条件',0);
    if(prefs.vegetarian) add('preference','vegetarian','你设置了素食条件','菜库标记为素食',0);
    if(prefs.excluded.length || combinedPrefs.avoid?.length) add('preference','diet','遵守本轮过敏与忌口条件','已按菜库过敏原与食材字段筛选',0);
    const priority={idea:signals.filter(s=>s.source==='idea').reduce((n,s)=>n+s.points,0),
      preference:signals.filter(s=>s.source==='preference').reduce((n,s)=>n+s.points,0),
      card:Math.min(12,signals.filter(s=>s.source==='card').reduce((n,s)=>n+s.points,0))};
    const matched=[...signals].sort((a,b)=>b.points-a.points).map(({source,condition,fact,cardId,cardName,orientation})=>
      ({source,condition,fact,...(cardId?{cardId,cardName,orientation}:{})}));
    return {recipe,facts,priority,signals,matched,unmatched,score:priority.idea*10000+priority.preference*100+priority.card,
      evidence:matched.map(e=>e.condition+' → '+e.fact),notes:[]};
  });
  // Stable ordering only breaks a genuine tie; the public caveat says neither is better.
  if(options.inventory){
    const {people,items}=options.inventory;
    for(const m of matches){
      const lines=buildShoppingList([{recipe:m.recipe,people}],items).items, missing=lines.filter(l=>l.toBuy>0);
      const note=people+' 人份，'+(missing.length?'还缺 '+missing.map(l=>l.name+' '+l.toBuy+l.unit).join('、'):'可用食材齐全');
      const main=new Set(m.facts.mainIngredients.map(n=>ingredientInfo(n).name));
      m.stock={missing:missing.length,matched:lines.filter(l=>l.fromPantry>0).length,mainMatches:lines.filter(l=>main.has(l.name)&&l.fromPantry>0).length,note};m.evidence.unshift(note);
    }
  }
  matches.sort((a,b)=>Number(!!a.stock?.missing)-Number(!!b.stock?.missing)||(b.stock?.mainMatches||0)-(a.stock?.mainMatches||0)||(a.stock?.missing||0)-(b.stock?.missing||0)||(b.stock?.matched||0)-(a.stock?.matched||0)||b.priority.idea-a.priority.idea||b.priority.preference-a.priority.preference||b.priority.card-a.priority.card||a.recipe.id.localeCompare(b.recipe.id));
  const uniqueNotes=[...new Set(notes)];
  for(const match of matches) match.notes=uniqueNotes;
  return {total:available.length,matches:(options.inventory&&matches.some(m=>!m.stock?.missing)?matches.filter(m=>!m.stock?.missing):matches).slice(0,16),notes:uniqueNotes,conditions};
}

function samePriority(a:RecipeMatch,b:RecipeMatch) {
  return a.priority.idea===b.priority.idea && a.priority.preference===b.priority.preference && a.priority.card===b.priority.card;
}
function overview(match:RecipeMatch) {
  return match.facts.mainIngredients.slice(0,2).join('、')+'为主料，'+match.facts.tastes.join('、')+'味，'+match.facts.time+'分钟';
}
function comparison(a:RecipeMatch,b:RecipeMatch,isPrimary:boolean) {
  if(!isPrimary && a.unmatched.length) {
    const tradeoff=a.unmatched[0];
    return tradeoff.condition+'，但这道'+tradeoff.fact+'；若愿意调整这一偏好，可把它作为备选。';
  }
  const differences=a.signals.filter(signal=>signal.points>0 && !b.signals.some(other=>other.key===signal.key&&other.points>=signal.points));
  if(isPrimary && differences.length) {
    const strongest=differences[0];
    if(strongest.key==='time') return a.recipe.title+'需'+a.facts.time+'分钟，'+b.recipe.title+'需'+b.facts.time+'分钟；本轮明确希望省时，所以前者优先。';
    if(strongest.key.startsWith('ingredient:')) return '这道'+strongest.fact+'；'+b.recipe.title+'以'+b.facts.mainIngredients.slice(0,2).join('、')+'为主料，前者更贴近你点出的食材。';
    if(strongest.key.startsWith('taste:')) return '这道是'+a.facts.tastes.join('、')+'味，'+b.recipe.title+'是'+b.facts.tastes.join('、')+'味，前者更贴近本轮口味。';
    if(strongest.key.startsWith('light:')) return '牌面提示保留本味；这道标有'+a.facts.tastes.join('、')+'味型，'+b.recipe.title+'是'+b.facts.tastes.join('、')+'味，前者更贴近这条饮食启发。';
    if(strongest.key.startsWith('one-pot:')) return '牌面提示减少同时开火；这道只需'+a.facts.cookware.join('、')+'，'+b.recipe.title+'需'+(b.facts.cookware.join('、')||b.facts.tools.join('、'))+'，加热器皿安排不同。';
    if(strongest.key.startsWith('stew:')) return '牌面提示慢炖；这道步骤含炖或焖，'+b.recipe.title+'的做法包含'+(b.facts.methods.join('、')||'其他处理')+'，前者更贴近这个烹饪方向。';
    if(strongest.key.startsWith('home:')) return '牌面提示熟悉家常味；这道标为'+a.facts.cuisine+'，'+b.recipe.title+'标为'+b.facts.cuisine+'，菜系取向不同。';
    if(strongest.key.startsWith('tofu:')) return '牌面提到轻翻豆腐；这道实际配方含'+a.facts.ingredients.find(name=>/豆腐/.test(name))+'，'+b.recipe.title+'主料为'+b.facts.mainIngredients.slice(0,2).join('、')+'，前者有直接对应。';
    if(strongest.key.startsWith('warm-soup:')) return '牌面饮食提示提到热汤；这道类别为'+a.facts.category+'，'+b.recipe.title+'为'+b.facts.category+'，前者直接对应汤品方向。';
    if(strongest.key.startsWith('season:')) return '牌面提示当季食材；这道明确标注'+a.facts.seasons.join('、')+'季适用，'+b.recipe.title+'标注'+b.facts.seasons.join('、')+'季。这里比较菜库季节标签，不推断当地天气。';
    return '这道'+strongest.fact+'；'+b.recipe.title+'以'+b.facts.mainIngredients.slice(0,2).join('、')+'为主，'+b.facts.time+'分钟。';
  }
  return a.recipe.title+'是'+a.facts.tastes.join('、')+'味、'+a.facts.time+'分钟；'+b.recipe.title+'是'+b.facts.tastes.join('、')+'味、'+b.facts.time+'分钟，可按口味选择。';
}

/** Server-owned plan: the model explains the choice; it cannot freely replace it with an unrelated catalog ID. */
export function planRecipeRecommendations(matches:readonly RecipeMatch[]):RecommendationPlan|null {
  if(!matches.length) return null;
  const selected=matches.slice(0,4),primary=selected[0];
  const noDiscriminatingClue=!primary.priority.idea&&!primary.priority.preference&&!primary.priority.card;
  const proofs:Record<string,RecommendationProof>={},reasons:Record<string,string>={};
  for(const [index,match] of selected.entries()) {
    const peer=index===0 ? selected[1] : primary;
    const tied=peer && samePriority(match,peer);
    const caveat=noDiscriminatingClue
      ? '当前还没有足够的个人口味或食材线索区分这些菜，这道先作为一个起点。'
      : tied ? '这些条件下两道菜同样合适，主推不代表其他菜被排除。' : undefined;
    const compared=peer ? comparison(match,peer,index===0) : '当前筛选后仅剩这一道符合条件的菜。';
    proofs[match.recipe.id]={matched:match.matched,comparison:compared,...(caveat?{caveat}:{})};
    const first=match.matched[0];
    const shortCondition=first?.source==='card' ? (first.cardName||'牌面')+'的饮食启发' : first?.condition;
    reasons[match.recipe.id]=[(first ? shortCondition+'：'+first.fact+'。' : overview(match)+'。'),
      tied ? '与其他候选同样匹配，可按主料或口味选择。' : match.matched[1] ? match.matched[1].fact+'。' : '',
      noDiscriminatingClue ? '先给你一个起点，尚无足够线索判定唯一主推。' : ''].join(' ').trim();
  }
  const tied=selected[1] && samePriority(primary,selected[1]);
  const allTied=selected.length>1&&selected.every(match=>samePriority(primary,match));
  let selectionSummary=allTied
    ? '先按你的方向和饮食条件筛选，再参考能与菜谱事实对应的牌面提示。这几道匹配程度相同，主推只作为一个起点，差别列在各自卡片里。'
    : tied ? '先满足你的方向与饮食条件，主推与部分候选同样匹配，其余备选存在取舍，差别列在各自卡片里。'
      : '先满足你的灵感和饮食条件，再用牌面的饮食提示辅助比较。主推'+primary.recipe.title+'，具体匹配点和与其他菜的差异列在卡片里。';
  if(!selected.some(match=>match.matched.some(item=>item.source==='card'))) {
    selectionSummary=(allTied ? '这几道同样符合本轮条件，主推先作为一个起点。' : '先按你的明确需求与饮食条件筛选，候选的偏好取舍列在各自卡片里。')
      +(primary.notes.length ? '这次牌面主要提醒备料与操作，没有据此指定菜类。' : '本次牌面没有提供能区分这些菜的条件，没有把牌名强行绑定菜品。');
  }
  if(selected.length===1) selectionSummary='本轮可用菜谱中，仅有'+primary.recipe.title+'通过已设条件筛选；卡片列出了实际食材、做法与本轮要求的对应。这表示当前候选有限，不代表它是唯一最优的菜。';
  return {primary:primary.recipe.id,candidates:selected.slice(1).map(match=>match.recipe.id),reasons,proofs,selectionSummary};
}
