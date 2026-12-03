import type { RecipeChatEvent } from './tasks';

type Phase = Extract<RecipeChatEvent, {type:'phase'}>;
export type PresentedPhase = Phase & { narration:string; visibleText:string; toolVisible:boolean };
export type PresentationClock = {now:()=>number; sleep:(ms:number,signal:AbortSignal)=>Promise<void>};
export const RECIPE_PHASE_MIN_MS = 1400;
export const RECIPE_CHOICE_INTERVAL_MS = 850;

export function phaseNarration(phase: Phase['phase']) {
  return {
    cards:'三张牌已经收好，先看看它们带来了哪些餐桌灵感。',
    idea:'接着听听你的想法，给这一餐留住你喜欢的方向。',
    context:'再看看今天的节气，以及你已经设置的饮食偏好。',
    catalog:'有了这些线索，我来菜库里找找合适的食材和做法。',
    synthesis:'把这些信息放在一起，再为你选出主推和备选。',
  }[phase];
}

const browserClock: PresentationClock = {
  now:()=>Date.now(),
  sleep(ms,signal) {
    signal.throwIfAborted();
    return new Promise((resolve,reject) => {
      const abort = () => {clearTimeout(timer); reject(signal.reason || new DOMException('Aborted','AbortError'));};
      const timer = setTimeout(() => {signal.removeEventListener('abort',abort);resolve();},ms);
      signal.addEventListener('abort',abort,{once:true});
    });
  },
};

/** Presentation pacing only. Tool facts and completion states always come from real events. */
export class RecipePresentation {
  private controller = new AbortController();
  private phases = new Map<Phase['phase'],Phase>();
  private shown = new Map<Phase['phase'],PresentedPhase>();
  private queue: Phase['phase'][] = [];
  private target = '';
  private visible = '';
  private finished = false;
  private choices:string[] = [];
  private choiceCount = 0;
  private wake: (()=>void) | null = null;
  private completion:Promise<void>;
  private clock:PresentationClock;
  private parent:AbortSignal;
  private parentAbort:()=>void;

  constructor(private options:{signal:AbortSignal;onPhase:(phase:PresentedPhase)=>void;onText:(text:string)=>void;onChoice?:(count:number)=>void;clock?:PresentationClock}) {
    this.clock = options.clock || browserClock;
    this.parent = options.signal;
    this.parentAbort = () => this.cancel();
    this.parent.addEventListener('abort',this.parentAbort,{once:true});
    if (this.parent.aborted) this.cancel();
    this.completion = this.pump();
    // A user can stop before the network reaches finish(); keep that rejection handled.
    void this.completion.catch(()=>{});
  }

  push(event:RecipeChatEvent) {
    if (this.controller.signal.aborted || this.finished) return;
    if (event.type === 'phase') {
      if (!this.phases.has(event.phase)) this.queue.push(event.phase);
      this.phases.set(event.phase,event);
      const shown = this.shown.get(event.phase);
      if (shown) this.publish({...shown,...event});
    } else if (event.type === 'delta') this.target += event.text;
    this.wake?.();
  }

  async finish(reply:string,choices:string[] = []) {
    this.controller.signal.throwIfAborted();
    if (this.visible && !reply.startsWith(this.visible)) {
      this.visible='';
      this.options.onText('');
    }
    this.target = reply;
    this.choices = [...choices];
    this.finished = true;
    this.wake?.();
    await this.completion;
  }

  cancel() {
    this.controller.abort(new DOMException('Presentation stopped','AbortError'));
    this.queue = [];
    this.wake?.();
  }

  private publish(phase:PresentedPhase) {
    this.controller.signal.throwIfAborted();
    this.shown.set(phase.phase,phase);
    this.options.onPhase(phase);
  }

  private async present(id:Phase['phase']) {
    const started = this.clock.now();
    const narration = phaseNarration(id);
    const letters = Array.from(narration);
    this.publish({...this.phases.get(id)!,narration,visibleText:'',toolVisible:false});
    await this.clock.sleep(180,this.controller.signal);
    for(let i=2;i<letters.length+2;i+=2) {
      this.publish({...this.phases.get(id)!,narration,visibleText:letters.slice(0,i).join(''),toolVisible:false});
      await this.clock.sleep(38,this.controller.signal);
    }
    await this.clock.sleep(160,this.controller.signal);
    this.publish({...this.phases.get(id)!,narration,visibleText:narration,toolVisible:true});
    await this.clock.sleep(Math.max(0,RECIPE_PHASE_MIN_MS-(this.clock.now()-started)),this.controller.signal);
  }

  private async pump() {
    try {
      for (;;) {
        this.controller.signal.throwIfAborted();
        const next = this.queue.shift();
        if (next) {await this.present(next);continue;}
        if (this.visible.length < this.target.length) {
          const remainder = Array.from(this.target.slice(this.visible.length));
          // Never jump from a buffered full reply to a single rendered paragraph.
          const count = remainder.length > 1000 ? 12 : remainder.length > 300 ? 5 : 2;
          this.visible += remainder.slice(0,count).join('');
          this.options.onText(this.visible);
          await this.clock.sleep(26,this.controller.signal);
          continue;
        }
        if (this.finished) {
          if (this.choiceCount < this.choices.length) {
            await this.clock.sleep(this.choiceCount === 0 ? 300 : RECIPE_CHOICE_INTERVAL_MS,this.controller.signal);
            this.controller.signal.throwIfAborted();
            this.choiceCount++;
            this.options.onChoice?.(this.choiceCount);
            continue;
          }
          if (this.choices.length) await this.clock.sleep(600,this.controller.signal);
          return;
        }
        await new Promise<void>(resolve => {this.wake=resolve;});
        this.wake=null;
      }
    } finally {
      this.parent.removeEventListener('abort',this.parentAbort);
    }
  }
}
