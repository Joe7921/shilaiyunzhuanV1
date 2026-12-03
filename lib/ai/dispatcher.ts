import { serverEnvironment } from '../server/runtime-env';
import { sseData } from './sse';

export type ModelMessage = { role: 'system' | 'user' | 'assistant'; content: string };
type ImageMessage = {role:'user';content:({type:'text';text:string}|{type:'image_url';image_url:{url:string}})[]};
type Bindings = Record<string, unknown>;
type ErrorCode = 'not_configured' | 'provider_auth' | 'model_unavailable' | 'rate_limited'
  | 'upstream_failure' | 'empty_reply' | 'timeout' | 'cancelled';

export class AiDispatchError extends Error {
  constructor(public code: ErrorCode, public status: number, message: string) { super(message); }
}

function configurationError() {
  return new AiDispatchError('not_configured', 503, 'AI 服务尚未配置完整，请联系应用管理员。');
}

function record(value: unknown): Bindings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw configurationError();
  return value as Bindings;
}

function configMap(raw: unknown): Bindings {
  if (typeof raw !== 'string') return record(raw);
  try { return record(JSON.parse(raw)); } catch { throw configurationError(); }
}

type GenerationParams = { enable_thinking?: boolean; max_tokens?: number; temperature?: number; top_p?: number };
function generationParams(value: unknown): GenerationParams {
  const result: GenerationParams = {};
  if (value === undefined) return result;
  for (const [key, v] of Object.entries(record(value))) {
    switch (key) {
      case 'enable_thinking':
        if (typeof v !== 'boolean') throw configurationError();
        result.enable_thinking = v;
        break;
      case 'max_tokens':
        if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 1) throw configurationError();
        result.max_tokens = v;
        break;
      case 'temperature':
        if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 2) throw configurationError();
        result.temperature = v;
        break;
      case 'top_p':
        if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || v > 1) throw configurationError();
        result.top_p = v;
        break;
      default:
        throw configurationError();
    }
  }
  return result;
}

function targetFor(capability: string, bindings: Bindings) {
  const routes = configMap(bindings.AI_ROUTES);
  const providers = configMap(bindings.AI_PROVIDERS);
  if (!Object.hasOwn(routes, capability)) throw configurationError();
  const route = record(routes[capability]);
  if (typeof route.provider !== 'string' || !Object.hasOwn(providers, route.provider)
      || typeof route.model !== 'string' || !route.model.trim()) throw configurationError();
  const provider = record(providers[route.provider]);
  if (typeof provider.baseURL !== 'string' || typeof provider.apiKeyEnv !== 'string'
      || !/^[A-Z][A-Z0-9_]*$/.test(provider.apiKeyEnv)) throw configurationError();
  const key = bindings[provider.apiKeyEnv];
  if (typeof key !== 'string' || !key.trim()) throw configurationError();
  let url: URL;
  try { url = new URL(provider.baseURL); } catch { throw configurationError(); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw configurationError();
  url.pathname = url.pathname.replace(/\/+$/, '') + '/chat/completions';
  return {url, model: route.model.trim(), key: key.trim(), params: generationParams(route.params)};
}

type DispatchOptions = { signal: AbortSignal; maxTokens: number; jsonObject?:boolean; onDelta?: (text: string) => void };

/** One provider transport for both response forms; client requests cannot select a target. */
async function dispatch(capability: string, messages: (ModelMessage|ImageMessage)[], options: DispatchOptions): Promise<string> {
  const target = targetFor(capability, serverEnvironment());
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (options.signal.aborted) controller.abort();
  options.signal.addEventListener('abort', cancel, {once: true});
  const timer = setTimeout(cancel, 120_000);
  try {
    // One request, including on rate limits, disconnects and ambiguous provider failures.
    const response = await fetch(target.url, {
      method: 'POST', headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + target.key},
      body: JSON.stringify({max_tokens: options.maxTokens, ...target.params, ...(options.jsonObject?{response_format:{type:'json_object'}}:{}), model: target.model, messages, stream: Boolean(options.onDelta)}),
      redirect: 'manual', signal: controller.signal,
    });
    if (!response.ok) {
      if (response.status === 429) throw new AiDispatchError('rate_limited', 429, '模型服务请求较多，请稍后再试。');
      if ([401, 403].includes(response.status)) throw new AiDispatchError('provider_auth', 503, '模型服务授权未生效，请联系应用管理员。');
      if (response.status === 404) throw new AiDispatchError('model_unavailable', 503, '找不到配置的模型，请联系应用管理员。');
      throw new AiDispatchError('upstream_failure', 502, '模型服务未能完成这次回答，请重试。');
    }
    let reply = '';
    if (!options.onDelta || response.headers.get('content-type')?.includes('application/json')) {
      // Some compatible platforms ignore stream:true. Deliver their real result once.
      const payload = await response.json() as {choices?: {message?: {content?: unknown}}[]};
      const content = payload?.choices?.[0]?.message?.content;
      if (typeof content === 'string') { reply = content; controller.signal.throwIfAborted(); options.onDelta?.(content); }
    } else {
      if (!response.body) throw new AiDispatchError('empty_reply', 502, '模型没有返回内容，请重试。');
      let complete = false;
      for await (const data of sseData(response.body, controller.signal)) {
        controller.signal.throwIfAborted();
        if (data.trim() === '[DONE]') { complete = true; break; }
        const payload = JSON.parse(data) as {error?: unknown; choices?: {delta?: {content?: unknown}; finish_reason?: unknown}[]};
        if (payload.error) throw new AiDispatchError('upstream_failure', 502, '模型服务未能完成这次回答，请重试。');
        const choice = payload.choices?.[0];
        // Deliberately ignore reasoning_content and all other provider-private fields.
        const content = choice?.delta?.content;
        if (typeof content === 'string' && content) {
          reply += content;
          if (reply.length > 32_000) throw new AiDispatchError('upstream_failure', 502, '模型回复过长，请缩小问题后重试。');
          options.onDelta(content);
        }
        if (choice?.finish_reason === 'length')
          throw new AiDispatchError('upstream_failure', 502, '模型回复未能完整生成，请重试。');
        if (typeof choice?.finish_reason === 'string') complete = true;
      }
      if (!complete) throw new AiDispatchError('upstream_failure', 502, '模型回复中途断开，请重试。');
    }
    controller.signal.throwIfAborted();
    if (!reply.trim()) throw new AiDispatchError('empty_reply', 502, '模型没有返回内容，请重试。');
    return reply.trim();
  } catch (error) {
    if (error instanceof AiDispatchError) throw error;
    if (options.signal.aborted) throw new AiDispatchError('cancelled', 499, '这次生成已停止。');
    if (controller.signal.aborted) throw new AiDispatchError('timeout', 504, '模型回答超时，请重试。');
    throw new AiDispatchError('upstream_failure', 502, '暂时联系不上模型服务，请稍后重试。');
  } finally {
    clearTimeout(timer);
    options.signal.removeEventListener('abort', cancel);
  }
}

/** Only trusted server code selects a capability. Credentials never come from a chat request. */
export async function dispatchChat(capability: string, messages: ModelMessage[], options: {
  signal: AbortSignal; maxTokens: number; jsonObject?:boolean;
}): Promise<string> {
  return dispatch(capability, messages, options);
}

export function identifyGroceries(instructions:string, image:string, signal:AbortSignal) {
  return dispatch('fridge.import', [{role:'system',content:instructions},{role:'user',content:[
    {type:'text',text:'请整理图片里购买的食材。'}, {type:'image_url',image_url:{url:image}}
  ]}], {signal,maxTokens:3000,jsonObject:true});
}

export async function dispatchChatStream(capability: string, messages: ModelMessage[], options: {
  signal: AbortSignal; maxTokens: number; jsonObject?:boolean; onDelta: (text: string) => void;
}): Promise<string> {
  return dispatch(capability, messages, options);
}
