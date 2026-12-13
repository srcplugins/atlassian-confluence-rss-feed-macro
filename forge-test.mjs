// Hosted acceptance for RSS Feed Macro for Confluence (`npx forge-test suite <name> [--only a,b]`): delivery to the
// Forge development environment, then the journeys in tests/hosted. A failed delivery step stops
// it. Add a runner step (with its cleanup) for anything a browser journey can't reach, such as a
// Rovo action, and put it in `full` and `release`.

/** The guarded Forge CLI wrapper (only development without the owner's opt-in). */
export const forge = ['node', 'config/forge.mjs'];
/** The host product: doctor, prepare and install act on Confluence. */
export const product = 'confluence';
/**
 * What the hosted runs change, so other apps' runs can share the site: this app's installation
 * and its own marked fixtures. Name each shared fixture the journeys write (another app's space,
 * the administrator's personal space) so those runs take turns.
 */
export const leaseUses = [
  'app:rss-feed-macro',
  'confluence:rss-feed-macro-fixture',
  'confluence:admin-personal-space',
];

const step = (name, command, env = {}, more = {}) => ({ name, command, env, ...more });
const prerequisite = (name, command) => step(name, command, {}, { prerequisite: true });
const forgeTest = (...args) => ['npx', 'forge-test', ...args];

const doctor = prerequisite('Confluence credentials', forgeTest('doctor'));
const deploy = prerequisite('Deploy to development', [
  ...forge,
  'deploy',
  '-e',
  'development',
  '--non-interactive',
]);
const install = prerequisite('Install or upgrade on the primary site', forgeTest('install'));
const journeys = step('Feature journeys', forgeTest('lane', 'features'));

export const suites = {
  features: [doctor, deploy, install, journeys],
  full: [doctor, deploy, install, journeys],
  // Publish deploys its tagged build to development itself, then runs this.
  release: [doctor, install, journeys],
};
