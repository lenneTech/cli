import { ExtendedGluegunToolbox } from '../../interfaces/extended-gluegun-toolbox';
import { reportRemovedComponents } from '../../lib/removed-components';

/**
 * Removed: lenneTech/nuxt-base-components was retired (see `src/lib/removed-components.ts`).
 * The group no longer opens a menu; it prints where UI building blocks come from and exits 1
 * through `failRun` alone, without `process.exit()`, as on every failure path (ADR-023).
 */
module.exports = {
  alias: ['cp'],
  description: 'Show where components went',
  hidden: true,
  name: 'components',
  run: async (toolbox: ExtendedGluegunToolbox) => reportRemovedComponents(toolbox),
};
