import Resolver from '@forge/resolver';
import api, { getAppContext } from '@forge/api';
import { kvs } from '@forge/kvs';
import { registerResolvers } from './resolvers';
import type { Fetch, Store } from './service';

const appContext = () => {
  const c = getAppContext();
  return { environmentType: c.environmentType, license: c.license };
};
const store: Store = {
  get: (key) => kvs.get(key),
  set: (key, value, seconds) => kvs.set(key, value, { ttl: { value: seconds, unit: 'SECONDS' } }),
};
export const handler = registerResolvers({
  Resolver,
  fetch: api.fetch as unknown as Fetch,
  store,
  appContext,
});
