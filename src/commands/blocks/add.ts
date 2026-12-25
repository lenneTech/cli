import { GluegunCommand } from 'gluegun';

import { ExtendedGluegunToolbox } from '../../interfaces/extended-gluegun-toolbox';
import { reportRemovedBlocks } from '../../lib/removed-blocks';

/**
 * Removed: the auth blocks left lenneTech/nuxt-base-components (see `src/lib/removed-blocks.ts`).
 * Kept as a notice that exits 1, so a script calling it does not read the run as success. Hidden,
 * so shell completion no longer offers it. The exit code comes from `failRun` alone, without
 * `process.exit()`, as on every failure path (ADR-023).
 */
const AddBlockCommand: GluegunCommand = {
  description: 'Show where auth blocks went',
  hidden: true,
  name: 'add',
  run: async (toolbox: ExtendedGluegunToolbox) => reportRemovedBlocks(toolbox),
};

export default AddBlockCommand;
