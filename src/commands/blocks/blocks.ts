import { ExtendedGluegunToolbox } from '../../interfaces/extended-gluegun-toolbox';
import { reportRemovedBlocks } from '../../lib/removed-blocks';

/**
 * Removed: the auth blocks left lenneTech/nuxt-base-components (see `src/lib/removed-blocks.ts`).
 * The group no longer opens a menu; it prints where the auth pages are and exits 1 through
 * `failRun` alone, without `process.exit()`, as on every failure path (ADR-023).
 */
module.exports = {
  alias: ['bl'],
  description: 'Show where auth blocks went',
  hidden: true,
  name: 'blocks',
  run: async (toolbox: ExtendedGluegunToolbox) => reportRemovedBlocks(toolbox),
};
