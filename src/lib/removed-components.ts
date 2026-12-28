import { ExtendedGluegunToolbox } from '../interfaces/extended-gluegun-toolbox';
import { failRun } from './fail-run';

/**
 * `lt components` and `lt components add` copied files from lenneTech/nuxt-base-components (the
 * `main` branch, unpinned) into a Nuxt project. The library was retired in December 2026 and its
 * repository archived: no current Nuxt UI project was found to use it, the older apps that did
 * keep their own copies, and Nuxt UI, which nuxt-base-starter ships, covers nearly all of it.
 *
 * Both commands stay as a notice that exits 1, and load nothing. Removing them would make a call
 * fall through to gluegun's main menu, which ends with exit 0 (see `removed-blocks.ts`), so a
 * script running `lt components add FormInput --noConfirm` would read the run as success.
 */
export const REMOVED_COMPONENTS_NOTICE = [
  'lt components add was removed: the lenne.Tech component library (lenneTech/nuxt-base-components) is retired.',
  'UI building blocks come from Nuxt UI, which nuxt-base-starter ships: https://ui.nuxt.com/docs/components',
  'Components copied earlier stay in your project. The old files remain readable in the archived repository https://github.com/lenneTech/nuxt-base-components.',
];

/**
 * Print where UI building blocks come from now and mark the run as failed (exit code 1 outside
 * the interactive menu, see `failRun`).
 */
export function reportRemovedComponents(toolbox: ExtendedGluegunToolbox): string {
  const { print } = toolbox;
  print.error(REMOVED_COMPONENTS_NOTICE[0]);
  for (const line of REMOVED_COMPONENTS_NOTICE.slice(1)) {
    print.info(line);
  }
  failRun(toolbox);
  return 'components removed';
}
