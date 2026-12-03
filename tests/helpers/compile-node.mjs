import { build } from 'esbuild';
import { createRequire, isBuiltin } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);

/** Compile actual server code; only the external authentication SDK is a session fixture. */
export async function compileNode(source) {
  const fixtureUrl = new URL('./node-kitchen.mjs', import.meta.url).href;
  const { outputFiles } = await build({
    stdin: { contents: source, resolveDir: process.cwd() },
    bundle: true, write: false, platform: 'node', format: 'esm', packages: 'external',
    plugins: [{ name: 'node-kitchen-auth-fixture', setup(builder) {
      builder.onResolve({ filter: /^next-auth(?:\/next)?$/ }, args => ({ path: args.path, namespace: 'node-session-fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'node-session-fixture' }, args => {
        const actual = pathToFileURL(require.resolve(args.path)).href;
        return { loader: 'js', contents: `
          import * as actual from ${JSON.stringify(actual)};
          export * from ${JSON.stringify(actual)};
          export {fixtureGetServerSession as getServerSession} from ${JSON.stringify(fixtureUrl)};
          const actualDefault = actual.default && typeof actual.default === 'object' && 'default' in actual.default ? actual.default.default : actual.default;
          export default actualDefault;
        ` };
      });
      builder.onResolve({ filter: /^file:/ }, args => ({ path: args.path, external: true }));
      builder.onResolve({ filter: /^[^./]/ }, args => {
        if (args.path.startsWith('@/') || /^[a-z]:[\\/]/i.test(args.path)) return undefined;
        if (isBuiltin(args.path)) return { path: args.path, external: true };
        // Next's extensionless subpaths resolve through CommonJS to real .js files.
        if (args.path.startsWith('next/')) return { path: pathToFileURL(require.resolve(args.path)).href, external: true };
        return { path: import.meta.resolve(args.path), external: true };
      });
    } }],
  });
  return import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'));
}
