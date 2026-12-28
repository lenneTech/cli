import { GluegunCommand } from 'gluegun';

import { ExtendedGluegunToolbox } from '../../interfaces/extended-gluegun-toolbox';
import { reportRemovedComponents } from '../../lib/removed-components';

/**
 * Removed: lenneTech/nuxt-base-components was retired (see `src/lib/removed-components.ts`).
 * Kept as a notice that exits 1, so a script calling it does not read the run as success. Hidden,
 * so shell completion no longer offers it. The exit code comes from `failRun` alone, without
 * `process.exit()`, as on every failure path (ADR-023).
 */
const AddComponentCommand: GluegunCommand = {
  description: 'Show where components went',
  hidden: true,
  name: 'add',
  run: async (toolbox: ExtendedGluegunToolbox) => reportRemovedComponents(toolbox),
};

export default AddComponentCommand;
