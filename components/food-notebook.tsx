'use client';

import type { ReactNode } from 'react';
import { ArrowLeft, BookOpen, Camera, Heart, Settings2, Utensils, Users } from 'lucide-react';
import type { User } from '@/lib/client';
import { recipes, type Recipe } from '@/lib/recipes';
import { CookBadge } from './planner/cook-badge';
import { Feed } from './social';
import { FridgePanel } from './fridge/panel';
import { Empty } from './ui';

type FeedActions = {
  user: User | null;
  refreshKey: number;
  onRecord: () => void;
  onLogin: () => void;
  onOpen: (recipe: Recipe) => void;
};

export type BookTab = 'favorites' | 'diary' | 'menu' | 'fridge';
const tabs = [
  { id: 'favorites', name: '收藏菜谱' },
  { id: 'menu', name: '今日菜单' },
  { id: 'diary', name: '饮食日记' },
  { id:'fridge', name:'我的冰箱' },
] as const;

type NotebookProps = FeedActions & {
  pool: Recipe[];
  profileLoading: boolean;
  favorites: string[];
  menuIds: string[];
  tab: BookTab;
  setTab: (tab: BookTab) => void;
  renderCard: (recipe: Recipe) => ReactNode;
  onRemove: (id: string) => void;
  onDraw: () => void;
  onBrowse: () => void;
  onPrefs: () => void;
  onCommunity: () => void;
};

export function FoodNotebook({
  pool, user, profileLoading, favorites, menuIds, tab, setTab, renderCard, onRemove, onDraw, onBrowse,
  onRecord, onLogin, onOpen, onPrefs, onCommunity, refreshKey,
}: NotebookProps) {
  const recipeIds = tab === 'menu' ? menuIds : favorites;
  const dishes = recipes.filter(recipe => recipeIds.includes(recipe.id));
  return (
    <section className="food-notebook">
      <header className="notebook-top">
        <div className="notebook-heading">
          <BookOpen className="notebook-mark" size={26} aria-hidden="true" />
          <h1>{user ? user.name + '的饭本' : '我的饭本'}</h1>
        </div>
        <div className="notebook-actions">
          <button type="button" className="kitchen-line-button" onClick={onPrefs}><Settings2 size={16} />饮食偏好</button>
          <button type="button" className="kitchen-ink-button" onClick={onRecord}><Camera size={17} />记录一餐</button>
        </div>
      </header>

      <div className="notebook-index">
        <nav className="notebook-tabs" aria-label="饭本分类">
          {tabs.map(item => (
            <button key={item.id} type="button" aria-current={item.id === tab ? 'page' : undefined} onClick={() => setTab(item.id)}>
              {item.name}
            </button>
          ))}
        </nav>
        <button type="button" className="notebook-community" onClick={onCommunity}><Users size={16} />小饭圈</button>
      </div>

      <div className="notebook-contents" aria-label={tabs.find(item => item.id === tab)?.name}>
        {profileLoading ? <p className="notebook-status" role="status">正在打开饭本…</p> :
          tab === 'fridge' ? <FridgePanel key={user?.id||'guest'} userId={user?.id||null} pool={pool} open={onOpen}/> :
          tab === 'diary' ? <Feed scope="mine" user={user} refreshKey={refreshKey} onLogin={onLogin} onOpen={onOpen} onRecord={onRecord} /> :
            dishes.length ? (
              <>
                {tab === 'favorites' && !user && <p className="notebook-local">收藏保存在这台设备上。</p>}
                <div className="recipe-grid notebook-grid">
                  {dishes.map(recipe => (
                    <div key={recipe.id}>
                      {renderCard(recipe)}
                      {tab === 'menu' && <button type="button" className="notebook-remove" onClick={() => onRemove(recipe.id)} aria-label={'从今日菜单移除' + recipe.title}>移出菜单</button>}
                    </div>
                  ))}
                </div>
              </>
            ) : tab === 'menu' ? (
              <Empty icon={<Utensils />} title="今天的菜单还是空的" text="遇到想做的幸运菜，可以加入今日菜单。">
                <button type="button" className="kitchen-ink-button" onClick={onDraw}>去抽食签</button>
              </Empty>
            ) : (
              <Empty icon={<Heart />} title="还没有收藏的菜谱" text="在菜谱里点一下爱心，下次就能在这里找到。">
                <button type="button" className="kitchen-ink-button" onClick={onBrowse}>浏览菜谱</button>
              </Empty>
            )}
      </div>

      <details className="notebook-progress">
        <summary>我的厨艺进度</summary>
        <CookBadge key={user?.id || 'guest'} userId={user?.id || null} loading={profileLoading} />
      </details>
    </section>
  );
}

export function CommunityPage({
  user, refreshKey, onRecord, onLogin, onOpen, onBook,
}: FeedActions & { onBook: () => void }) {
  return (
    <section className="food-notebook notebook-feed">
      <button type="button" className="notebook-back" onClick={onBook}><ArrowLeft size={16} />返回饭本</button>
      <header className="notebook-top">
        <div>
          <h1>小饭圈</h1>
          <p>看看大家最近吃了什么。</p>
        </div>
        <button type="button" className="kitchen-ink-button" onClick={onRecord}><Camera size={17} />分享一餐</button>
      </header>
      <div className="notebook-contents">
        <Feed scope="community" user={user} refreshKey={refreshKey} onRecord={onRecord} onLogin={onLogin} onOpen={onOpen} />
      </div>
    </section>
  );
}
