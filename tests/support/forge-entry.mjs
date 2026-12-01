// Shared srcplugins file, synchronized across repositories.
// What a test needs to load the deployed entry point, src/index.ts, with the real
// @forge/resolver and @forge/api, so the manifest's handlers, the resolver dispatch, the license
// Forge reports and the asUser/asApp transport are tested as deployed:
// 1. Default-import interop. Forge bundles the function, and the bundler gives
//    `import Resolver from '@forge/resolver'` the package's `exports.default`; plain Node gives
//    the whole CommonJS exports object. The hook below applies the bundler's rule to the Forge
//    packages the entry point imports, and nothing else.
// 2. A fake Forge runtime: the two globals the SDK itself reads, `__forge_runtime__` (for
//    getAppContext) and `__forge_fetch__` (for product requests).
// Call runtime() before importing src/index.ts: getAppContext() outside a runtime throws, as in
// Forge.
import { registerHooks } from 'node:module';

const bundled = (name) =>
  `data:text/javascript,${encodeURIComponent(`
    import { createRequire } from 'node:module';
    const m = createRequire(${JSON.stringify(import.meta.url)})(${JSON.stringify(name)});
    export default m && m.__esModule ? m.default : m;
    export const route = m.route;
    export const getAppContext = m.getAppContext;
  `)}`;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (/^@forge\/(resolver|api)$/.test(specifier) && context.parentURL?.endsWith('/src/index.ts'))
      return { url: bundled(specifier), shortCircuit: true };
    return nextResolve(specifier, context);
  },
});

/**
 * Installs a fake Forge runtime: the app context Forge would report, and answers for product
 * requests in order ({ status, body, proxyError }). Returns the requests made, with the actor
 * Forge would use for each (`provider` is 'user' for asUser and 'app' for asApp) and the path
 * exactly as sent. A request with no answer left fails the call.
 */
export function runtime(app, ...responses) {
  const requests = [];
  globalThis.__forge_runtime__ = {
    appContext: {
      appId: '00000000-0000-4000-8000-000000000001',
      environmentId: '00000000-0000-4000-8000-000000000002',
      installationId: '00000000-0000-4000-8000-000000000003',
      ...app,
    },
    lambdaContext: { getRemainingTimeInMillis: () => 20_000 },
  };
  globalThis.__forge_fetch__ = async (target, path, init) => {
    requests.push({ provider: target.provider, remote: target.remote, path, method: init.method });
    const next = responses.shift();
    if (!next) throw Error(`Unexpected product request: ${path}`);
    return {
      ok: (next.status ?? 200) < 300,
      status: next.status ?? 200,
      headers: { get: (name) => (name === 'forge-proxy-error' ? (next.proxyError ?? null) : null) },
      json: async () => structuredClone(next.body),
    };
  };
  return requests;
}
