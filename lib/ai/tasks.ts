import type { Preferences } from '../client';
import { predictCookIssue, type CookIssuePrediction } from '../planner/cook-model';
import { identifyDish, type SuggestedDish } from '../vision/prediction';
import { sseData } from './sse';

export type RecipeChatMessage = { role: 'user' | 'assistant'; content: string };
export class RecipeSignInRequired extends Error {}
export type RecipeReading = {
  mode: 'cards' | 'zodiac'; title: string; meaning: string; recipeId?: string; inspiration?: string | null;
  deckId?: string; cards?: { id: string; orientation: 'upright' | 'reversed' }[];
};
export type RecipeRecommendationProof = {
  matched: {
    source: 'idea' | 'preference' | 'card'; condition: string; fact: string;
    cardId?: string; cardName?: string; orientation?: 'upright' | 'reversed';
  }[];
  comparison: string;
  caveat?: string;
};
export type RecipeRecommendations = {
  primary: string; candidates: string[]; reasons: Record<string,string>;
  proofs?: Record<string,RecipeRecommendationProof>;
  selectionSummary?: string;
};
export type RecipeChatEvent =
  | { type: 'phase'; phase: 'cards' | 'idea' | 'context' | 'catalog' | 'synthesis'; title: string; content: string; status: 'running' | 'complete' }
  | { type: 'delta'; text: string }
  | { type: 'done'; reply: string; recommendations?: RecipeRecommendations }
  | { type: 'error'; message: string; code?: string };
export type RecipeChatResult = { reply: string; recommendations?: RecipeRecommendations };
export type RecipeChatInput = {
  messages: RecipeChatMessage[];
  preferences: Preferences;
  reading?: RecipeReading | null;
  recommend?: boolean;
  recipeIds?: string[];
  fridge?:{enabled:true;items?:import('../planner/cost').PantryItem[]};
};

export type GroceryDraft={title?:string;servings?:number;items:{name:string;amount:number|null;unit:string;spec?:string;count?:number|null;evidence?:string}[]};
type AiTasks = {
  'fridge.import':{input:{source:'photo'|'order';image:Blob};output:GroceryDraft};
  'fridge.recipe':{input:{text:string};output:GroceryDraft};
  'recipe.chat': { input: RecipeChatInput; output: RecipeChatResult };
  'meal.identify': { input: { image: HTMLImageElement }; output: SuggestedDish[] };
  'cook.assess': { input: { method: string; outcome: string }; output: CookIssuePrediction };
};
export type AiTaskId = keyof AiTasks;
export type AiTaskResult<T extends AiTaskId> = AiTasks[T]['output'];
type Options = { signal?: AbortSignal };
type Adapters = {
  [T in AiTaskId]: {
    backend: 'server.dispatcher' | 'device.litert' | 'device.cook-model';
    run: (input: AiTasks[T]['input'], options: Options) => Promise<AiTaskResult<T>>;
  };
};

// Only the generation task has a network transport. The two device models take
// their native inputs directly; neither photos nor cooking observations are serialized.
function recipeBody({ messages, reading, preferences, recommend, recipeIds, fridge }: RecipeChatInput) {
  const context = {
    reading: reading ? {
      mode: reading.mode, title: reading.title, meaning: reading.meaning, recipeId: reading.recipeId,
      inspiration: reading.inspiration,
      deckId: reading.deckId, cards: reading.cards?.map(({ id, orientation }) => ({ id, orientation })),
    } : null,
    preferences: {
      excluded: preferences.excluded, avoid: preferences.avoid, tastes: preferences.tastes,
      maxTime: preferences.maxTime, vegetarian: preferences.vegetarian,
    },
    recommend, fridge,
    recipeIds,
  };
  const encoder = new TextEncoder();
  const encode = (history: RecipeChatMessage[]) => JSON.stringify({
    messages: history.map(({ role, content }) => ({ role, content })), ...context,
  });
  // The endpoint accepts up to 32 KiB. Remove older turns only in complete pairs.
  const kept = messages.slice(-1);
  let body = encode(kept);
  if (encoder.encode(body).byteLength > 30000) throw Error('本次消息和饮食偏好过长，请精简后再试。');
  for (let i = messages.length - 3; i >= 0 && kept.length < 31; i -= 2) {
    const next = encode([messages[i], messages[i + 1], ...kept]);
    if (encoder.encode(next).byteLength > 30000) break;
    kept.unshift(messages[i], messages[i + 1]);
    body = next;
  }
  return body;
}

function payload(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function chatEvent(value: unknown): RecipeChatEvent {
  const event = payload(value);
  if (!event) throw Error('收到的流式消息格式不正确，请重试。');
  if (event.type === 'phase' && ['cards', 'idea', 'context', 'catalog', 'synthesis'].includes(String(event.phase))
    && ['running', 'complete'].includes(String(event.status)) && typeof event.title === 'string' && typeof event.content === 'string')
    return event as RecipeChatEvent;
  if (event.type === 'delta' && typeof event.text === 'string') return event as RecipeChatEvent;
  if (event.type === 'error' && typeof event.message === 'string') return event as RecipeChatEvent;
  if (event.type === 'done' && typeof event.reply === 'string' && event.reply.trim()) {
    if (event.recommendations !== undefined) {
      const result = payload(event.recommendations);
      const reasons = payload(result?.reasons);
      if (!result || typeof result.primary !== 'string' || !Array.isArray(result.candidates)
        || result.candidates.length > 3 || result.candidates.some(id => typeof id !== 'string')
        || !reasons || Object.values(reasons).some(reason => typeof reason !== 'string'))
        throw Error('推荐结果格式不正确，请重试。');
      const ids = [result.primary,...result.candidates as string[]];
      if (new Set(ids).size !== ids.length || ids.some(id=>typeof reasons[id] !== 'string'))
        throw Error('推荐结果格式不正确，请重试。');
      if (result.selectionSummary !== undefined && typeof result.selectionSummary !== 'string')
        throw Error('推荐依据格式不正确，请重试。');
      if (result.proofs !== undefined) {
        const proofs=payload(result.proofs);
        if (!proofs || ids.some(id=>{
          const proof=payload(proofs[id]);
          return !proof || typeof proof.comparison !== 'string'
            || (proof.caveat !== undefined && typeof proof.caveat !== 'string')
            || !Array.isArray(proof.matched) || proof.matched.length > 20 || proof.matched.some(value=>{
              const item=payload(value);
              return !item || !['idea','preference','card'].includes(String(item.source))
                || typeof item.condition !== 'string' || typeof item.fact !== 'string'
                || (item.cardId !== undefined && typeof item.cardId !== 'string')
                || (item.cardName !== undefined && typeof item.cardName !== 'string')
                || (item.orientation !== undefined && item.orientation !== 'upright' && item.orientation !== 'reversed');
            });
        })) throw Error('推荐依据格式不正确，请重试。');
      }
    }
    return event as RecipeChatEvent;
  }
  throw Error('收到的流式消息格式不正确，请重试。');
}

/** Persisted UI selections use the same validation as fresh server results. */
export function readRecipeRecommendations(value:unknown):RecipeRecommendations|null {
  if (value === undefined || value === null) return null;
  try {
    const event=chatEvent({type:'done',reply:'恢复推荐',recommendations:value});
    return event.type === 'done' ? event.recommendations || null : null;
  } catch {return null;}
}

/** The same task/capability and endpoint as runAiTask; only its response transport differs. */
export async function streamAiTask(
  task: 'recipe.chat', input: RecipeChatInput,
  { signal, onEvent }: { signal?: AbortSignal; onEvent: (event: RecipeChatEvent) => void },
): Promise<RecipeChatResult> {
  if (task !== 'recipe.chat') throw Error('这个任务暂不支持流式回复。');
  signal?.throwIfAborted();
  const response = await fetch('/api/recipe-chat', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' }, body: recipeBody(input), signal,
  });
  signal?.throwIfAborted();
  if (!response.ok) {
    const data = payload(await response.json().catch(() => null));
    if (response.status === 401) throw new RecipeSignInRequired('请先登录，再开始菜谱对话。');
    throw Error(typeof data?.error === 'string' ? data.error : '暂时没有收到回复，请重试。');
  }
  if (!response.headers.get('content-type')?.includes('text/event-stream') || !response.body)
    throw Error('没有收到完整的流式回复，请重试。');
  for await (const data of sseData(response.body, signal)) {
    signal?.throwIfAborted();
    let value: unknown;
    try { value = JSON.parse(data); } catch { throw Error('收到的流式消息格式不正确，请重试。'); }
    const event = chatEvent(value);
    onEvent(event);
    if (event.type === 'error') throw Error(event.message);
    if (event.type === 'done') return { reply: event.reply, recommendations: event.recommendations };
  }
  signal?.throwIfAborted();
  throw Error('回复中途断开，请重试。');
}

async function readDraft(response:Response):Promise<GroceryDraft>{
  const draft=await response.json() as GroceryDraft&{error?:string};
  if(!response.ok||!Array.isArray(draft.items))throw Error(draft.error||'没有得到可核对的食材表。');
  return draft;
}
const adapters: Adapters = {
  'fridge.import':{backend:'server.dispatcher',async run({source,image},{signal}){
    return readDraft(await fetch('/api/fridge/draft?source='+source,{method:'POST',body:image,signal}));
  }},
  'fridge.recipe':{backend:'server.dispatcher',async run({text},{signal}){
    return readDraft(await fetch('/api/fridge/draft',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text}),signal}));
  }},
  'recipe.chat': {
    backend: 'server.dispatcher',
    async run(input, { signal }) {
      const response = await fetch('/api/recipe-chat', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: recipeBody(input), signal,
      });
      const raw: unknown = await response.json().catch(() => null);
      const data = raw && typeof raw === 'object' ? raw as Record<string, unknown> : null;
      signal?.throwIfAborted();
      if (response.status === 401) throw new RecipeSignInRequired('请先登录，再开始菜谱对话。');
      if (!response.ok || typeof data?.reply !== 'string' || !data.reply.trim()) {
        throw Error(typeof data?.error === 'string' ? data.error : '暂时没有收到回复，请重试。');
      }
      const event = chatEvent({ type: 'done', reply: data.reply, recommendations: data.recommendations });
      if (event.type !== 'done') throw Error('回复格式不正确，请重试。');
      return { reply: event.reply, ...(event.recommendations ? { recommendations: event.recommendations } : {}) };
    },
  },
  'meal.identify': {
    backend: 'device.litert',
    run: ({ image }, { signal }) => identifyDish(image, signal),
  },
  'cook.assess': {
    backend: 'device.cook-model',
    async run({ method, outcome }) { return predictCookIssue(method, outcome); },
  },
};

export async function runAiTask<T extends AiTaskId>(
  task: T, input: AiTasks[T]['input'], options: Options = {},
): Promise<AiTaskResult<T>> {
  options.signal?.throwIfAborted();
  return adapters[task].run(input, options);
}
