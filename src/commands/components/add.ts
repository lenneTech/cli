import { GluegunCommand } from 'gluegun';

import { ExtendedGluegunToolbox } from '../../interfaces/extended-gluegun-toolbox';
import { failRun } from '../../lib/fail-run';
import { addFromLibrary } from '../../lib/nuxt-base-components';

const AddComponentCommand: GluegunCommand = {
  description: 'Add Nuxt component',
  name: 'add',
  run: async (toolbox: ExtendedGluegunToolbox) => {
    const { config, parameters } = toolbox;

    // Load configuration
    const ltConfig = config.loadConfig();

    // Determine noConfirm with priority: CLI > config > global > default (false)
    const noConfirm = config.getNoConfirm({
      cliValue: parameters.options.noConfirm,
      commandConfig: ltConfig?.commands?.components?.add,
      config: ltConfig,
    });

    const componentName = parameters.first;
    // A failed download, a rate limit, a failed install or an unknown name exits 1.
    if (!(await addFromLibrary(toolbox, 'components', componentName, noConfirm))) {
      failRun(toolbox);
    }

    if (!parameters.options.fromGluegunMenu) {
      process.exit();
    }
    return `added component ${componentName || 'selected'}`;
  },
};

export default AddComponentCommand;
