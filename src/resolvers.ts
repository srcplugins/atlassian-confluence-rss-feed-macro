import { resolveSafely } from './shared/resolver.mjs';
import { requireLicense, type AppLicense } from './license';
import { createService, UserError, type Fetch, type Store } from './service';

type ResolverRequest = { context?: unknown; payload?: unknown } | null | undefined;

export function registerResolvers({
  Resolver,
  fetch,
  store,
  appContext,
}: {
  Resolver: typeof import('@forge/resolver').default;
  fetch: Fetch;
  store: Store;
  appContext(): AppLicense;
}) {
  const service = createService({ fetch, store });
  const resolver = new Resolver();
  resolver.define('feed', (request: ResolverRequest) =>
    resolveSafely(
      () => {
        requireLicense(appContext());
        return service.load(request?.payload);
      },
      (error) => error instanceof UserError,
      "The feed couldn't be loaded. Reload the page to try again.",
    ),
  );
  return resolver.getDefinitions();
}
