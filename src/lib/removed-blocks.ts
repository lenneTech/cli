import { ExtendedGluegunToolbox } from '../interfaces/extended-gluegun-toolbox';
import { failRun } from './fail-run';

/**
 * `lt blocks` and `lt blocks add` copied the four auth blocks of lenneTech/nuxt-base-components
 * (BlockLogin, BlockRegister, BlockPasswordReset, BlockPasswordSet) into `pages/`. The blocks were
 * removed there in December 2026, agreed between the nuxt-base-components, nuxt-base-starter,
 * nuxt-extensions and CLI sessions: auth pages are kept in one place only, nuxt-base-starter's
 * `app/pages/auth/`, with the logic in nuxt-extensions (`useLtAuth`). The blocks had drifted from
 * that set: they linked `/auth/password-reset`, which the starter does not have, landed as
 * `/login` next to the starter's `/auth/login`, and brought vee-validate and yup into projects that
 * validate with Valibot.
 *
 * Both commands stay as a notice that exits 1, and load nothing. Removing them would make a call
 * fall through to gluegun's main menu, which ends with exit 0 even without a terminal (measured
 * with `lt starter chrome-extension`, removed in 1.62.0), so a script running
 * `lt blocks add BlockLogin --noConfirm` would read the run as success.
 */
export const REMOVED_BLOCKS_NOTICE = [
  'The auth blocks (BlockLogin, BlockRegister, BlockPasswordReset, BlockPasswordSet) were removed from lenneTech/nuxt-base-components.',
  'Their pages come with nuxt-base-starter, under app/pages/auth/ (login, register, forgot-password, reset-password, 2fa, verify-email, …), built on useLtAuth from @lenne.tech/nuxt-extensions.',
  'A project created with lt fullstack init or lt frontend nuxt has them already. An older project can take them from https://github.com/lenneTech/nuxt-base-starter/tree/main/nuxt-base-template/app/pages/auth (they need @lenne.tech/nuxt-extensions).',
];

/**
 * Print where the auth pages are now and mark the run as failed (exit code 1 outside the
 * interactive menu, see `failRun`).
 */
export function reportRemovedBlocks(toolbox: ExtendedGluegunToolbox): string {
  const { print } = toolbox;
  print.error(REMOVED_BLOCKS_NOTICE[0]);
  for (const line of REMOVED_BLOCKS_NOTICE.slice(1)) {
    print.info(line);
  }
  failRun(toolbox);
  return 'auth blocks removed';
}
