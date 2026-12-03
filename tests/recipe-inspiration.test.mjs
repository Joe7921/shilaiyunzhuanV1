import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: {
    contents: "export { ritualRecipes } from './lib/recipe-inspiration'; export { recipes } from './lib/recipes'; export { matchesPrefs, defaultPrefs } from './lib/client';",
    resolveDir: process.cwd(),
  },
  bundle: true, write: false, platform: 'node', format: 'esm',
});
const { ritualRecipes, recipes, matchesPrefs, defaultPrefs } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64')
);

test('a soup inspiration stays within soups for either divination method', () => {
  const soup = ritualRecipes(recipes, '我今天想喝点暖胃的汤');
  assert.ok(soup.length > 2);
  assert.ok(soup.every(recipe => /汤|羹/.test(recipe.category)));
  const allowed = recipes.filter(recipe => matchesPrefs(recipe, { ...defaultPrefs, excluded: ['奶', '蛋'] }));
  const restricted = ritualRecipes(allowed, '我今天想喝点暖胃的汤');
  assert.ok(restricted.length > 0);
  assert.ok(restricted.every(recipe => allowed.includes(recipe) && /汤|羹/.test(recipe.category)));
});

test('a home-style inspiration filters out unrelated international meals and a negated soup direction', () => {
  const home = ritualRecipes(recipes, '今天想吃点家常菜');
  assert.ok(home.length > 2);
  assert.ok(home.some(recipe => recipe.id === 'tomato-eggs'));
  assert.ok(!home.some(recipe => recipe.id === 'mushroom-pasta'));
  assert.deepEqual(ritualRecipes(recipes, '不想喝汤，今天想吃点家常菜'), home);
});

test('an empty starting point and a direction with no remaining candidates stay explicit', () => {
  const anyMeal = ritualRecipes(recipes, null);
  assert.ok(anyMeal.length > 20);
  assert.ok(anyMeal.every(recipe => !recipe.alcohol));
  assert.deepEqual(ritualRecipes(recipes.filter(recipe => !/汤|羹/.test(recipe.category)), '想喝汤'), []);
  assert.deepEqual(ritualRecipes([], null), []);
});
