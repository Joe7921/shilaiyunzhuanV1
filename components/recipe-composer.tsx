'use client';

import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type RefObject } from 'react';
import {
  ArrowUp, Carrot, Check, ChevronDown, Clock3,
  LoaderCircle, MessageCircle, MoonStar, SlidersHorizontal, Soup, Sparkles, Square,
} from 'lucide-react';

export type RecipeMode = 'none' | 'cards' | 'zodiac';
export type ComposerProps = {
  value: string;
  onChange: (value: string) => void;
  mode: RecipeMode;
  onMode: (mode: RecipeMode) => void;
  onSend: () => void;
  busy?: boolean;
  onPreferences?: () => void;
};

const modes = [
  { id: 'none', name: '普通对话', icon: MessageCircle },
  { id: 'cards', name: '塔罗占卜', icon: Sparkles },
  { id: 'zodiac', name: '星座食占', icon: MoonStar },
] as const;

export const recipeHeadlines = [
  ['写下灵感，', '把它做成一道菜'],
  ['报上食材，', '为你配份菜谱'],
  ['说说口味，', '让下一餐有做法'],
] as const;

export const recipeExamples = [
  { icon: Carrot, title: '用冰箱里的菜', prompt: '用我冰箱里现有的食材，帮我搭一顿饭。' },
  { icon: Clock3, title: '快手晚餐', prompt: '给我一道下班后 20 分钟就能做好的晚餐，写清食材用量和步骤。' },
  { icon: Soup, title: '一个人也好好吃', prompt: '想给自己做一人份热乎的饭，帮我配一道简单的菜谱。' },
];

type ModePickerProps = Pick<ComposerProps, 'mode' | 'onMode'> & { disabled: boolean; locked: boolean };

function ModePicker({ mode, onMode, disabled, locked }: ModePickerProps) {
  const selected = modes.find(item => item.id === mode)!;
  const SelectedIcon = selected.icon;
  const [open, setOpen] = useState(false);
  const controls = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const choices = useRef<(HTMLButtonElement | null)[]>([]);
  const menuId = useId();
  const showMenu = open && !disabled && !locked;

  useEffect(() => {
    if (!showMenu) return;
    choices.current[modes.findIndex(item => item.id === mode)]?.focus();
    function outside(event: PointerEvent) {
      if (!controls.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [showMenu, mode]);

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  function move(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') { event.preventDefault(); close(); return; }
    const keys = ['ArrowUp', 'ArrowDown', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    const index = choices.current.findIndex(button => button === document.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? modes.length - 1
      : (index + (event.key === 'ArrowDown' ? 1 : -1) + modes.length) % modes.length;
    choices.current[next]?.focus();
  }

  if (locked) return <span className="rc-mode rc-mode-fixed" data-reading={mode !== 'none'}>
    <SelectedIcon size={16} aria-hidden="true"/>{selected.name}
  </span>;

  return <div className="rc-picker" ref={controls} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);
  }}>
    <button type="button" className="rc-mode" data-reading={mode !== 'none'} aria-label={'选择占卜模式，当前' + selected.name}
      ref={trigger} disabled={disabled} aria-haspopup="menu" aria-expanded={showMenu} aria-controls={showMenu ? menuId : undefined}
      onClick={() => setOpen(previous => !previous)} onKeyDown={event => {
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') { event.preventDefault(); setOpen(true); }
      }}>
      <SelectedIcon size={16} aria-hidden="true"/><span>{selected.name}</span><ChevronDown size={15} aria-hidden="true"/>
    </button>
    {showMenu && <div role="menu" aria-label="对话与占卜模式" id={menuId} className="rc-menu" onKeyDown={move}>
      {modes.map(({id,name,icon: Icon}, index) => <button key={id} type="button" role="menuitemradio"
        ref={element => {choices.current[index] = element;}} aria-checked={id === mode} tabIndex={-1}
        onClick={() => {onMode(id); close();}}>
        <Icon size={17} aria-hidden="true"/><span>{name}</span>{id === mode && <Check size={16} aria-hidden="true"/>}
      </button>)}
    </div>}
  </div>;
}

type RecipeComposerProps = ComposerProps & {
  compact?: boolean;
  onStop?: () => void;
  lockMode?: boolean;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  externalAction?: boolean;
};

export function RecipeComposer({ value, onChange, mode, onMode, onSend, busy = false, compact = false, onStop, onPreferences,
  lockMode = false, inputRef, externalAction = false }: RecipeComposerProps) {
  const composing = useRef(false);
  const canSend = !busy && (Boolean(value.trim()) || (!compact && mode !== 'none'));

  function send(event: FormEvent) {
    event.preventDefault();
    if (!composing.current && canSend) onSend();
  }

  return <form className={'rc-form' + (compact ? ' rc-form-compact' : '')} data-reading={mode !== 'none'}
    aria-label={compact ? '继续菜谱对话' : '输入菜谱灵感'} onSubmit={send}>
    <textarea ref={inputRef} className="rc-input" rows={compact ? 2 : 3} value={value} maxLength={2000} readOnly={busy && !compact} aria-label={compact ? '给菜谱助手发消息' : '你的菜谱灵感'}
      placeholder={compact ? '想换个食材，或调整份量？' : '写下食材、口味或一个念头，我来帮你配菜谱…'}
      onChange={event => onChange(event.target.value)}
      onCompositionStart={() => {composing.current = true;}} onCompositionEnd={() => {composing.current = false;}}
      onKeyDown={event => {
        if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || composing.current || event.nativeEvent.keyCode === 229) return;
        event.preventDefault();
        if (!event.repeat && canSend) onSend();
      }}/>
    <div className="rc-toolbar">
      {onPreferences && <button className="rc-prefs" type="button" disabled={busy} aria-label="设置饮食偏好" title="设置饮食偏好" onClick={onPreferences}><SlidersHorizontal size={17}/></button>}
      <ModePicker mode={mode} onMode={onMode} locked={lockMode} disabled={busy}/>
      {externalAction ? null : busy && onStop
        ? <button type="button" className="rc-send" aria-label="停止生成" title="停止生成" onClick={onStop}><Square size={16} fill="currentColor"/></button>
        : <button type="submit" className="rc-send" disabled={!canSend} aria-label="发送" title="发送">
          {busy ? <LoaderCircle size={18} className="rc-spinner" aria-hidden="true"/> : <ArrowUp size={21} strokeWidth={2} aria-hidden="true"/>}
        </button>}
    </div>
  </form>;
}
