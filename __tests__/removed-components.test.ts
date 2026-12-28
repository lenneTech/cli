/**
 * `lt components` / `lt components add` after lenneTech/nuxt-base-components was retired
 * (src/lib/removed-components.ts): both name where UI building blocks come from, exit 1 and load
 * nothing. A command removed outright falls through to gluegun's main menu with exit 0, which a
 * script reads as success.
 */
import axios from 'axios';
import { GluegunCommand } from 'gluegun';

import { ExtendedGluegunToolbox } from '../src/interfaces/extended-gluegun-toolbox';
import { REMOVED_COMPONENTS_NOTICE } from '../src/lib/removed-components';

vi.mock('axios', () => ({ default: { get: vi.fn() } }));
const axiosGet = axios.get as unknown as ReturnType<typeof vi.fn>;

function stubToolbox(options: Record<string, unknown> = {}) {
  const messages: { level: string; text: string }[] = [];
  const log = (level: string) => (text: string) => messages.push({ level, text });
  const toolbox = {
    config: { getNoConfirm: () => true, loadConfig: () => ({}) },
    parameters: { first: 'FormInput', options },
    print: { error: log('error'), info: log('info'), success: log('success'), warning: log('warning') },
  } as unknown as ExtendedGluegunToolbox;
  return { messages, toolbox };
}

type Loaded = { default: GluegunCommand };
const COMMANDS = [
  ['lt components add', async () => ((await import('../src/commands/components/add')) as unknown as Loaded).default],
  ['lt components', async () => ((await import('../src/commands/components/components')) as unknown as Loaded).default],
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
  it('names Nuxt UI and the archived repository, exits 1 and loads nothing', async () => {
    const command = await load();
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    const { messages, toolbox } = stubToolbox();

    expect(await command.run(toolbox)).toBe('components removed');

    expect(process.exitCode).toBe(1);
    // ADR-023: a failure path sets the exit code and lets the process drain; process.exit() can
    // cut off the notice it just printed.
    expect(exit).not.toHaveBeenCalled();
    expect(axiosGet).not.toHaveBeenCalled();
    const text = messages.map((m) => m.text).join('\n');
    expect(text).toContain('https://ui.nuxt.com/docs/components');
    expect(text).toContain('https://github.com/lenneTech/nuxt-base-components');
    expect(messages[0]).toEqual({ level: 'error', text: REMOVED_COMPONENTS_NOTICE[0] });
  });

  it('leaves the exit code and the process alone inside the interactive menu', async () => {
    const command = await load();
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    const { toolbox } = stubToolbox({ fromGluegunMenu: true });

    await command.run(toolbox);

    expect(process.exitCode).toBeUndefined();
    expect(exit).not.toHaveBeenCalled();
  });

  it('is hidden from shell completion', async () => {
    expect((await load()).hidden).toBe(true);
  });
});
