import { GluegunCommand } from 'gluegun';

import { ExtendedGluegunToolbox } from '../../interfaces/extended-gluegun-toolbox';
import { checkMarketplaceExists, findClaudeCli, runClaudeCommand } from '../../lib/claude-cli';
import {
  DEFAULT_EXTERNAL_PLUGINS,
  fetchAvailablePlugins,
  getAllMarketplaces,
  PluginConfig,
  PRIMARY_MARKETPLACE_NAME,
  printAvailablePlugins,
} from '../../lib/marketplace';
import { readConfiguredMarketplaces } from '../../lib/marketplace-config';
import {
  EMPTY_PLUGIN_CONTENTS,
  handleMissingEnvVars,
  PluginContents,
  PluginEnvVar,
  PostInstallResult,
  printPluginSummary,
  processPostInstall,
  readPluginContents,
  setupPermissions,
  setupShortcuts,
  ShortcutSetupResult,
} from '../../lib/plugin-utils';
import { getPreferredShellConfig } from '../../lib/shell-config';

/**
 * Install a single plugin (marketplace must already be added and updated)
 */
async function installPlugin(
  plugin: PluginConfig,
  cli: string,
  toolbox: ExtendedGluegunToolbox,
): Promise<{
  action: string;
  contents: PluginContents;
  postInstall: null | PostInstallResult;
  shortcuts: null | ShortcutSetupResult;
  success: boolean;
}> {
  const {
    print: { error, info, spin, warning },
  } = toolbox;

  // Step 1: Install or update plugin.
  //
  // `claude plugin install` is a no-op for an already-installed plugin: it reports
  // "already installed" and leaves the active version pinned to whatever was installed
  // before. To actually pull a newer release from the (freshly updated) marketplace
  // cache, an existing install must be bumped with `claude plugin update`.
  const fullPluginName = `${plugin.pluginName}@${plugin.marketplaceName}`;
  const pluginSpinner = spin(`Installing/updating ${plugin.pluginName}`);
  let installResult = runClaudeCommand(cli, `plugin install ${fullPluginName}`);

  let pluginAction = 'installed';
  if (installResult.output.includes('already installed')) {
    // Plugin was already present — follow up with an update to reach the latest version.
    installResult = runClaudeCommand(cli, `plugin update ${fullPluginName}`);
    pluginAction = installResult.output.includes('already') ? 'up to date' : 'updated';
  }

  if (installResult.success || installResult.output.includes('already')) {
    pluginSpinner.succeed(`${plugin.pluginName} ${pluginAction}`);
  } else {
    pluginSpinner.fail(`Failed to install ${plugin.pluginName}`);
    error(installResult.output);
    info('');
    info('Manual installation:');
    info(`  /plugin marketplace add ${plugin.marketplaceRepo}`);
    info(`  /plugin install ${fullPluginName}`);
    info(`  /plugin update ${fullPluginName}`);
    return { action: 'failed', contents: EMPTY_PLUGIN_CONTENTS, postInstall: null, shortcuts: null, success: false };
  }

  // Step 2: Read plugin contents
  const pluginContents = readPluginContents(plugin.marketplaceName, plugin.pluginName);

  // Warn if plugin seems empty (but not for LSP plugins which don't have skills/commands)
  const isLspPlugin = plugin.pluginName.endsWith('-lsp');
  if (!isLspPlugin && pluginContents.skills.length === 0 && pluginContents.commands.length === 0) {
    info('');
    info(`Warning: No skills or commands found for ${plugin.pluginName}. Plugin may not be installed correctly.`);
  }

  // Step 3: Sync permissions. Also for a plugin that ships no rules (any more): rules an
  // earlier run wrote for it, and the ones it names in formerPatterns, still have to go.
  const permSpinner = spin(`Configuring permissions for ${plugin.pluginName}`);
  const permResult = setupPermissions(plugin, pluginContents, error);

  if (!permResult.success) {
    permSpinner.fail(`Failed to configure permissions for ${plugin.pluginName}`);
    if (permResult.written.length > 0) {
      info('');
      info(`Add manually to ${permResult.settingsPath}:`);
      info(JSON.stringify({ permissions: { allow: permResult.written } }, null, 2));
    }
  } else if (permResult.added.length > 0 || permResult.removed.length > 0) {
    const changes = [
      permResult.added.length > 0 ? `${permResult.added.length} added` : '',
      permResult.removed.length > 0 ? `${permResult.removed.length} removed` : '',
    ].filter(Boolean);
    permSpinner.succeed(`Permissions configured for ${plugin.pluginName} (${changes.join(', ')})`);
    for (const rule of permResult.removed) {
      info(`  removed: ${rule}`);
    }
  } else if (permResult.written.length > 0) {
    permSpinner.succeed(`Permissions already configured for ${plugin.pluginName}`);
  } else {
    permSpinner.stop();
  }
  if (permResult.success && permResult.skipped.length > 0) {
    // ${CLAUDE_PLUGIN_ROOT} cannot be scoped safely (see plugin-permissions.ts); Claude asks instead.
    info(`  not written (uses \${CLAUDE_PLUGIN_ROOT}, Claude will ask): ${permResult.skipped.length} rule(s)`);
  }

  // Step 4: Sync shell shortcuts. Also for a plugin without shortcuts.json (any more): a
  // block an earlier run wrote for it has to go. The lines come from the CLI, see
  // plugin-shortcuts.ts; names that already mean something in the shell are not set.
  const shortcutSpinner = spin(`Configuring shortcuts for ${plugin.pluginName}`);
  const shortcutResult = setupShortcuts(plugin, pluginContents);
  const shortcutChanges = [
    shortcutResult.added.length > 0 ? `${shortcutResult.added.length} added` : '',
    shortcutResult.updated.length > 0 ? `${shortcutResult.updated.length} updated` : '',
    shortcutResult.removed.length > 0 ? `${shortcutResult.removed.length} removed` : '',
  ].filter(Boolean);
  if (!shortcutResult.success) {
    shortcutSpinner.fail(`Failed to configure shortcuts for ${plugin.pluginName}: ${shortcutResult.error}`);
  } else if (shortcutChanges.length > 0) {
    shortcutSpinner.succeed(
      `Shortcuts configured for ${plugin.pluginName} in ${shortcutResult.shellConfigPath} (${shortcutChanges.join(', ')})`,
    );
  } else if (shortcutResult.unchanged.length > 0) {
    shortcutSpinner.succeed(`Shortcuts already configured for ${plugin.pluginName}`);
  } else {
    shortcutSpinner.stop();
  }
  const describeShortcut = (alias: string) => {
    const description = shortcutResult.shortcuts.find((shortcut) => shortcut.alias === alias)?.description;
    return description ? `${alias} - ${description}` : alias;
  };
  for (const alias of shortcutResult.added) {
    info(`  added: ${describeShortcut(alias)}`);
  }
  for (const alias of shortcutResult.updated) {
    info(`  updated: ${describeShortcut(alias)}`);
  }
  for (const alias of shortcutResult.removed) {
    info(`  removed: ${alias}`);
  }
  for (const { alias, reason } of shortcutResult.conflicts) {
    info(`  not set: ${alias}, already ${reason}`);
  }
  for (const message of shortcutResult.warnings) {
    warning(`  shortcuts: ${message}`);
  }

  // Step 5: Process post-installation requirements (for LSP plugins, etc.)
  const postInstallResult = processPostInstall(plugin.pluginName, toolbox);

  return {
    action: pluginAction,
    contents: pluginContents,
    postInstall: postInstallResult,
    shortcuts: shortcutResult,
    success: true,
  };
}

/**
 * Prepare marketplaces (add and update cache) for a list of plugins
 * Returns the set of successfully prepared marketplace names
 */
function prepareMarketplaces(plugins: PluginConfig[], cli: string, toolbox: ExtendedGluegunToolbox): Set<string> {
  const {
    print: { error, spin },
  } = toolbox;

  // Get unique marketplaces from plugins
  const marketplaceMap = new Map<string, PluginConfig>();
  for (const plugin of plugins) {
    if (!marketplaceMap.has(plugin.marketplaceName)) {
      marketplaceMap.set(plugin.marketplaceName, plugin);
    }
  }

  const preparedMarketplaces = new Set<string>();

  for (const [marketplaceName, plugin] of marketplaceMap) {
    // Check if marketplace already exists
    const marketplaceExists = checkMarketplaceExists(marketplaceName);

    // Add marketplace only if it doesn't exist yet
    if (!marketplaceExists) {
      const addSpinner = spin(`Adding marketplace ${marketplaceName}`);
      const addResult = runClaudeCommand(cli, `plugin marketplace add ${plugin.marketplaceRepo}`);

      if (addResult.success || addResult.output.includes('already')) {
        addSpinner.succeed(`Marketplace ${marketplaceName} added`);
      } else {
        addSpinner.fail(`Failed to add marketplace ${marketplaceName}`);
        error(addResult.output);
        continue;
      }
    }

    // Always update marketplace cache to get latest plugin versions
    const updateSpinner = spin(`Updating ${marketplaceName} cache`);
    const updateResult = runClaudeCommand(cli, `plugin marketplace update ${marketplaceName}`);

    if (updateResult.success) {
      updateSpinner.succeed(`${marketplaceName} cache updated`);
    } else {
      updateSpinner.stopAndPersist({
        symbol: '⚠',
        text: `Could not update ${marketplaceName} cache, using cached version`,
      });
    }

    preparedMarketplaces.add(marketplaceName);
  }

  return preparedMarketplaces;
}

/**
 * Install/update Claude Code Plugins
 */
const PluginsCommand: GluegunCommand = {
  alias: ['p'],
  description: 'Install Claude Code plugins',
  name: 'plugins',
  run: async (toolbox: ExtendedGluegunToolbox) => {
    const {
      helper,
      parameters,
      print: { error, info, spin, success, warning },
      system,
    } = toolbox;

    // Start timer
    const timer = system.startTimer();

    // Check if claude CLI is available (before network requests)
    const cli = findClaudeCli();
    if (!cli) {
      error('Claude CLI not found. Please install Claude Code first.');
      info('');
      info('Installation: https://docs.anthropic.com/en/docs/claude-code');
      process.exit(1);
    }

    // Fetch available plugins from all marketplaces (built-in + configured)
    let availablePlugins: PluginConfig[];
    try {
      availablePlugins = await fetchAvailablePlugins(spin, cli);
    } catch (err) {
      error(`Failed to fetch plugins: ${(err as Error).message}`);
      info('');
      info('Check your internet connection or try again later.');
      process.exit(1);
    }

    if (availablePlugins.length === 0) {
      error('No plugins found in the repository.');
      process.exit(1);
    }

    // Get plugin names from parameters (if provided)
    const requestedPlugins = parameters.array?.filter((p): p is string => typeof p === 'string') || [];

    // Determine which plugins to install
    let pluginsToInstall: PluginConfig[];
    const notFoundPlugins: string[] = [];

    if (requestedPlugins.length > 0) {
      // Find specific plugins by name
      pluginsToInstall = [];

      for (const name of requestedPlugins) {
        const plugin = availablePlugins.find((p) => p.pluginName === name);
        if (plugin) {
          pluginsToInstall.push(plugin);
        } else {
          notFoundPlugins.push(name);
        }
      }

      // Warn about not found plugins but continue with the rest
      if (notFoundPlugins.length > 0) {
        warning(`Plugin${notFoundPlugins.length > 1 ? 's' : ''} not found: ${notFoundPlugins.join(', ')}`);
      }

      // Check if there are any plugins to install
      if (pluginsToInstall.length === 0) {
        error('No valid plugins to install.');
        info('');
        printAvailablePlugins(availablePlugins, info);
        process.exit(1);
      }

      info(
        `Installing ${pluginsToInstall.length} plugin${pluginsToInstall.length > 1 ? 's' : ''}: ${pluginsToInstall.map((p) => p.pluginName).join(', ')}`,
      );
    } else {
      // Install all plugins from primary marketplace (lenne-tech) plus default external plugins
      const primaryPlugins = availablePlugins.filter((p) => p.marketplaceName === PRIMARY_MARKETPLACE_NAME);

      // Add default external plugins
      const externalPlugins: PluginConfig[] = [];
      for (const defaultPlugin of DEFAULT_EXTERNAL_PLUGINS) {
        const plugin = availablePlugins.find(
          (p) => p.pluginName === defaultPlugin.pluginName && p.marketplaceName === defaultPlugin.marketplaceName,
        );
        if (plugin) {
          externalPlugins.push(plugin);
        }
      }

      // Also install plugins from configured auto-install marketplaces (e.g. the
      // internal one). They only appear in availablePlugins when the user has
      // repo access, so this auto-installs them for authorized team members and
      // is a no-op for everyone else.
      const autoInstallNames = new Set(
        getAllMarketplaces()
          .filter((m) => m.autoInstall && m.name !== PRIMARY_MARKETPLACE_NAME)
          .map((m) => m.name),
      );
      const internalPlugins = availablePlugins.filter((p) => autoInstallNames.has(p.marketplaceName));

      pluginsToInstall = [...primaryPlugins, ...externalPlugins, ...internalPlugins];

      if (externalPlugins.length > 0 || internalPlugins.length > 0) {
        info(`Installing ${primaryPlugins.length} plugins from ${PRIMARY_MARKETPLACE_NAME}`);
        if (externalPlugins.length > 0) {
          info(`  + ${externalPlugins.length} default plugins: ${externalPlugins.map((p) => p.pluginName).join(', ')}`);
        }
        if (internalPlugins.length > 0) {
          info(
            `  + ${internalPlugins.length} internal plugins: ${internalPlugins.map((p) => p.pluginName).join(', ')}`,
          );
        }
      } else {
        info(`Installing all plugins (${pluginsToInstall.length})...`);
      }
    }
    info('');

    // Prepare marketplaces (add and update cache once per marketplace)
    const preparedMarketplaces = prepareMarketplaces(pluginsToInstall, cli, toolbox);
    info('');

    // Install plugins (only from successfully prepared marketplaces)
    const results: Array<{
      action: string;
      contents: PluginContents;
      plugin: PluginConfig;
      postInstall: null | PostInstallResult;
      shortcuts: null | ShortcutSetupResult;
      success: boolean;
    }> = [];

    for (const plugin of pluginsToInstall) {
      // Skip plugins from marketplaces that failed to prepare
      if (!preparedMarketplaces.has(plugin.marketplaceName)) {
        results.push({
          action: 'failed',
          contents: EMPTY_PLUGIN_CONTENTS,
          plugin,
          postInstall: null,
          shortcuts: null,
          success: false,
        });
        continue;
      }

      const result = await installPlugin(plugin, cli, toolbox);
      results.push({ ...result, plugin });

      if (pluginsToInstall.length > 1 && results.length < pluginsToInstall.length) {
        info(''); // Add spacing between plugins
      }
    }

    // Summary
    const successCount = results.filter((r) => r.success).length;
    const failCount = results.filter((r) => !r.success).length;
    const totalIssues = failCount + notFoundPlugins.length;

    info('');
    if (totalIssues === 0) {
      success(
        `${successCount} plugin${successCount > 1 ? 's' : ''} processed in ${helper.msToMinutesAndSeconds(timer())}m.`,
      );
    } else {
      warning(
        `${successCount} succeeded, ${totalIssues} issue${totalIssues > 1 ? 's' : ''} in ${helper.msToMinutesAndSeconds(timer())}m.`,
      );
    }

    // Print summaries for successful installations
    const successfulResults = results.filter((r) => r.success);
    if (successfulResults.length > 0) {
      info('');
      info('Installed:');
      for (const result of successfulResults) {
        printPluginSummary(result.plugin.pluginName, result.contents, info);
      }
    }

    // Print failed installations
    const failedResults = results.filter((r) => !r.success);
    if (failedResults.length > 0) {
      info('');
      warning('Failed to install:');
      for (const result of failedResults) {
        info(`  ${result.plugin.pluginName}`);
      }
    }

    // Print not found plugins
    if (notFoundPlugins.length > 0) {
      info('');
      warning('Not found:');
      for (const name of notFoundPlugins) {
        info(`  ${name}`);
      }
      info('');
      printAvailablePlugins(availablePlugins, info);
    }

    // Collect missing environment variables from all successful installations
    const allMissingEnvVars = new Map<string, PluginEnvVar>();
    for (const result of successfulResults) {
      if (result.postInstall?.envVarsMissing) {
        for (const envVar of result.postInstall.envVarsMissing) {
          if (!allMissingEnvVars.has(envVar.name)) {
            allMissingEnvVars.set(envVar.name, envVar);
          }
        }
      }
    }

    // Handle missing environment variables
    const envVarsResult = await handleMissingEnvVars(allMissingEnvVars, toolbox);

    // Show next steps
    if (successCount > 0) {
      const steps: string[] = [];
      // Shell configs whose shortcuts changed in this run
      const sourceConfigs = new Set(
        successfulResults
          .filter((result) => result.shortcuts?.changed && result.shortcuts.shellConfigPath)
          .map((result) => result.shortcuts?.shellConfigPath as string),
      );
      if (envVarsResult.needed && !envVarsResult.configured) {
        steps.push('Set required environment variables (see above)');
      } else if (envVarsResult.configured || allMissingEnvVars.size > 0) {
        const shellConfig = getPreferredShellConfig();
        if (shellConfig) {
          sourceConfigs.add(shellConfig.path);
        } else {
          steps.push('Restart your terminal or run: source your shell config');
        }
      }
      for (const path of sourceConfigs) {
        steps.push(`Restart your terminal or run: source ${path}`);
      }
      steps.push('Restart Claude Code to activate the plugins');

      info('');
      info('Next:');
      if (steps.length === 1) {
        info(`  ${steps[0]}`);
      } else {
        steps.forEach((step, index) => info(`  ${index + 1}. ${step}`));
      }
    }
    info('');

    // Remind the user that marketplaces are configurable and used on every run.
    const configuredCount = readConfiguredMarketplaces().length;
    if (configuredCount > 0) {
      info(
        `Tip: ${configuredCount} extra marketplace${configuredCount > 1 ? 's' : ''} configured — manage with \`lt claude marketplaces\`.`,
      );
    } else {
      info(
        'Tip: Add private/internal or extra plugin marketplaces (GitLab, GitHub, any Git host) with `lt claude marketplaces`.',
      );
    }
    info('');

    if (!toolbox.parameters.options.fromGluegunMenu) {
      process.exit(totalIssues > 0 ? 1 : 0);
    }

    return `${successCount} plugin${successCount !== 1 ? 's' : ''} installed${totalIssues > 0 ? `, ${totalIssues} failed` : ''}`;
  },
};

export default PluginsCommand;
