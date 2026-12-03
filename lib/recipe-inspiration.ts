import { isDessert } from './blindbox';
import type { Recipe } from './recipes';

const meals = new Set(['主食', '热菜', '凉菜', '汤羹', '汤品', '早餐', '西式早餐', '中式早餐']);

/** Match explicit meal directions locally. The original text also goes to recipe chat. */
export function ritualRecipes(candidates: Recipe[], inspiration: string | null): Recipe[] {
  const available = candidates.filter(recipe => !recipe.alcohol);
  const regularMeals = available.filter(recipe => meals.has(recipe.category) && !isDessert(recipe));
  if (!inspiration) return regularMeals;
  const direction = inspiration.replace(/(?:不想|不吃|不要|不喝|不做)[^，。；;！!\n]*/g, '');
  if (/甜品|甜点|糖水|蛋糕|饼干/.test(direction)) return available.filter(isDessert);
  if (/面条|拌面|汤面|意面|拉面/.test(direction)) return regularMeals.filter(recipe => /面|粉/.test(recipe.title));
  if (/粥/.test(direction)) return regularMeals.filter(recipe => /粥/.test(recipe.title));
  if (/汤(?!圆|包|面|粉|汁)|羹/.test(direction))
    return regularMeals.filter(recipe => /汤|羹/.test(recipe.category));
  if (/家常/.test(direction))
    return regularMeals.filter(recipe => /中国|川菜|粤菜|湘菜|鲁菜|苏菜|浙菜|闽菜|徽菜|本帮|东北|客家/.test(recipe.cuisine));
  return regularMeals;
}
