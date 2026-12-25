/**
 * `lt blocks` / `lt blocks add` after the auth blocks left nuxt-base-components
 * (src/lib/removed-blocks.ts): both name where the auth pages are, exit 1 and load nothing. A
 * command removed outright falls through to gluegun's main menu with exit 0, which a script reads
 * as success.
 */
import axios from 'axios';
import { GluegunCommand } from 'gluegun';

import { ExtendedGluegunToolbox } from '../src/interfaces/extended-gluegun-toolbox';
import { REMOVED_BLOCKS_NOTICE } from '../src/lib/removed-blocks';

vi.mock('axios', () => ({ default: { get: vi.fn() } }));
const axiosGet = axios.get as unknown as ReturnType<typeof vi.fn>;

function stubToolbox(options: Record<string, unknown> = {}) {
  const messages: { level: string; text: string }[] = [];
  const log = (level: string) => (text: string) => messages.push({ level, text });
  const toolbox = {
    config: { getNoConfirm: () => true, loadConfig: () => ({}) },
    parameters: { first: 'BlockLogin', options },
    print: { error: log('error'), info: log('info'), success: log('success'), warning: log('warning') },
  } as unknown as ExtendedGluegunToolbox;
  return { messages, toolbox };
}

type Loaded = { default: GluegunCommand };
const COMMANDS = [
  ['lt blocks add', async () => ((await import('../src/commands/blocks/add')) as unknown as Loaded).default],
  ['lt blocks', async () => ((await import('../src/commands/blocks/blocks')) as unknown as Loaded).default],
] as const;

let previousExitCode: typeof process.exitCode;
beforeEach(() => {
  previousExitCode = process.exitCode;
  process.exitCode = undefined;
});
afterEach(() => {
  process.exitCode = previousExitCode;
  axiosGet.mockReset();
  vi.restoreAllMocks();
});

describe.each(COMMANDS)('%s', (_name, load) => {
  it('names the starter pages and useLtAuth, exits 1 and loads nothing', async () => {
    const command = await load();
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    const { messages, toolbox } = stubToolbox();

    expect(await command.run(toolbox)).toBe('auth blocks removed');

    expect(process.exitCode).toBe(1);
    // ADR-023: a failure path sets the exit code and lets the process drain; process.exit() can
    // cut off the notice it just printed.
    expect(exit).not.toHaveBeenCalled();
    expect(axiosGet).not.toHaveBeenCalled();
    const text = messages.map((m) => m.text).join('\n');
    expect(text).toContain('app/pages/auth/');
    expect(text).toContain('useLtAuth');
    expect(messages[0]).toEqual({ level: 'error', text: REMOVED_BLOCKS_NOTICE[0] });
  });

  it('leaves the exit code and the process alone inside the interactive menu', async () => {
    const command = await load();
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    const { toolbox } = stubToolbox({ fromGluegunMenu: true });

    await command.run(toolbox);

    expect(process.exitCode).toBeUndefined();
    expect(exit).not.toHaveBeenCalled();
  });
});

describe('REMOVED_BLOCKS_NOTICE', () => {
  it('links the auth pages of nuxt-base-starter, where they are maintained', () => {
    expect(REMOVED_BLOCKS_NOTICE.join('\n')).toContain(
      'https://github.com/lenneTech/nuxt-base-starter/tree/main/nuxt-base-template/app/pages/auth',
    );
  });
});
