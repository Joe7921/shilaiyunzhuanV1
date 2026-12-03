import {readFridge} from '@/lib/server/fridge';
import {groupItems,ingredient,usable} from '@/lib/fridge/model';
import { assertSameOrigin, fail, getUser, HttpError, json, readJson } from '@/lib/server/http';
import { fridgeRecipeReply, finishRecipeRecommendation, prepareRecipeChat, type PreparedRecipeChat } from '@/lib/server/recipe-chat';
import { AiDispatchError, dispatchChat, dispatchChatStream } from '@/lib/ai/dispatcher';
import type { RecipeChatEvent } from '@/lib/ai/tasks';

export const dynamic = 'force-dynamic';

function recipeStream(request: Request, prepared: PreparedRecipeChat): Response {
  const abort = new AbortController();
  const cancel = () => abort.abort();
  if (request.signal.aborted) cancel();
  request.signal.addEventListener('abort', cancel, { once: true });
  const encoder = new TextEncoder();
  let closed = false;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: RecipeChatEvent) => {
        abort.signal.throwIfAborted();
        if (!closed) controller.enqueue(encoder.encode('data: ' + JSON.stringify(event) + '\n\n'));
      };
      try {
        for (const phase of prepared.phases) send(phase);
        if (prepared.recommend && !prepared.matches.length)
          throw new HttpError(422, '当前菜库里没有同时符合这些条件的菜，请调整灵感或饮食条件后再试。');
        if (prepared.recommend) send({ type: 'phase', phase: 'synthesis', title: '综合一下',
          content: '正在结合牌面、你的想法和菜谱特点，整理这顿饭的建议。', status: 'running' });
        const content = await dispatchChatStream('recipe.chat', prepared.messages, {
          signal: abort.signal, jsonObject:prepared.recommend, maxTokens: prepared.recommend ? 2000 : 1600,
          onDelta(delta) {
            abort.signal.throwIfAborted();
            // Buffer recommendation overviews until their claims are checked against
            // the plan. Ordinary follow-up chat keeps the actual token stream.
            if (!prepared.recommend) send({ type: 'delta', text: delta });
          },
        });
        const result = prepared.recommend ? finishRecipeRecommendation(content, prepared.matches,prepared.plan) : { reply: fridgeRecipeReply(content,prepared) };
        abort.signal.throwIfAborted();
        if(prepared.recommend) send({type:'delta',text:result.reply});
        if (prepared.recommend) send({ type: 'phase', phase: 'synthesis', title: '综合一下',
          content: '已结合本轮资料与菜谱特点，整理好主推和候选菜。', status: 'complete' });
        send({ type: 'done', ...result });
      } catch (error) {
        if (!abort.signal.aborted) {
          const known = error instanceof AiDispatchError || error instanceof HttpError;
          send({ type: 'error', message: known ? error.message : '这次推荐没有完整完成，请重试。',
            code: error instanceof AiDispatchError ? error.code : undefined });
        }
      } finally {
        request.signal.removeEventListener('abort', cancel);
        if (!closed) { closed = true; controller.close(); }
      }
    },
    cancel() { closed = true; abort.abort(); request.signal.removeEventListener('abort', cancel); },
  });
  return new Response(stream, { headers: {
    'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'private, no-cache, no-store',
    'X-Content-Type-Options': 'nosniff', 'X-Accel-Buffering': 'no',
  } });
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const localPreview = import.meta.env.DEV && ['localhost','127.0.0.1','[::1]'].includes(new URL(request.url).hostname);
    if (!localPreview && !getUser(request)) throw new HttpError(401, '请先登录，再开始菜谱对话。');
    const body=await readJson(request);
    const setting=body.fridge as {enabled?:boolean;items?:unknown}|undefined;
    let inventory;
    if(setting?.enabled===true){
      const user=getUser(request);
      const rows=user?usable(await readFridge(user.id)):ingredient.array().max(400).safeParse(setting.items||[]);
      if('success' in rows&&!rows.success)throw new HttpError(400,'本机库存格式有误，请重新打开冰箱。');
      const items=groupItems(Array.isArray(rows)?rows:rows.data!);
      const chinese:Record<string,number>={一:1,两:2,二:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9,十:10};
      let people=2;
      for(const turn of Array.isArray(body.messages)?body.messages:[]){
        if(turn?.role!=='user'||typeof turn.content!=='string')continue;
        for(const match of turn.content.matchAll(/(\d{1,2}|[一两二三四五六七八九十])\s*(?:个?人|份)/g))people=Math.max(1,Math.min(50,Number(match[1])||chinese[match[1]]||2));
      }
      inventory={items,people};
    }
    const prepared = prepareRecipeChat(body,inventory);

    if (request.headers.get('accept')?.includes('text/event-stream')) return recipeStream(request, prepared);
    if (prepared.recommend && !prepared.matches.length)
      throw new HttpError(422, '当前菜库里没有同时符合这些条件的菜，请调整灵感或饮食条件后再试。');
    const reply = await dispatchChat('recipe.chat', prepared.messages, {signal: request.signal, jsonObject:prepared.recommend, maxTokens: prepared.recommend ? 2000 : 1600});
    return json(prepared.recommend ? finishRecipeRecommendation(reply, prepared.matches,prepared.plan) : {reply:fridgeRecipeReply(reply,prepared)});
  } catch (error) {
    return error instanceof AiDispatchError ? json({error: error.message, code: error.code}, error.status) : fail(error);
  }
}
