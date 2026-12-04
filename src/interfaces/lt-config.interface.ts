/**
 * Configuration for lenne.tech CLI
 * Can be stored in lt.config, lt.config.json, or lt.config.yaml in project root or parent directories
 *
 * Supported file formats (in priority order):
 * 1. lt.config.json - explicit JSON format
 * 2. lt.config.yaml - explicit YAML format
 * 3. lt.config - auto-detected format (tries JSON first, then YAML)
 *
 * Configuration files are searched from the current directory up to the root.
 * Configurations are merged hierarchically, with closer configs taking precedence.
 *
 * Priority (lowest to highest):
 * 1. Code default values
 * 2. Global defaults (from 'defaults' section)
 * 3. Config from parent directories
 * 4. Config from current directory (commands section)
 * 5. CLI parameters
 * 6. Interactive user input
 */
export interface LtConfig {
  /**
   * Command-specific configuration
   */
  commands?: {
    /**
     * Blocks-related configuration
     */
    blocks?: {
      /**
       * Configuration for 'lt blocks add' command
       */
      add?: {
        /**
         * Skip confirmation prompts when adding blocks
         */
        noConfirm?: boolean;
      };
    };

    /**
     * CLI-related configuration
     */
    cli?: {
      /**
       * Configuration for 'lt cli create' command
       */
      create?: {
        /**
         * Default author for new CLI projects
         * @example "John Doe <john@example.com>"
         */
        author?: string;

        /**
         * Link the CLI after creation
         */
        link?: boolean;

        /**
         * Skip confirmation prompts
         */
        noConfirm?: boolean;
      };
    };

    /**
     * Components-related configuration
     */
    components?: {
      /**
       * Configuration for 'lt components add' command
       */
      add?: {
        /**
         * Skip confirmation prompts when adding components
         */
        noConfirm?: boolean;
      };
    };

    /**
     * Config command configuration
     */
    config?: {
      /**
       * Configuration for 'lt config init' command
       */
      init?: {
        /**
         * Skip confirmation prompts when initializing config
         */
        noConfirm?: boolean;
      };
    };

    /**
     * Deployment-related configuration for 'lt deployment create'
     */
    deployment?: {
      /**
       * Default domain for deployments
       * @example "myproject.lenne.tech"
       */
      domain?: string;

      /**
       * Skip confirmation prompts. Every value is then resolved from CLI
       * flags, this config, or a default — the command never prompts.
       */
      noConfirm?: boolean;
    };

    /**
     * Directus-related configuration
     */
    directus?: {
      /**
       * Configuration for 'lt directus docker-setup' command
       */
      dockerSetup?: {
        /**
         * Default database type
         * @example "postgres" | "mysql" | "sqlite"
         */
        database?: 'mysql' | 'postgres' | 'sqlite';

        /**
         * Default instance name
         * @example "directus"
         */
        name?: string;

        /**
         * Skip confirmation prompts
         */
        noConfirm?: boolean;

        /**
         * Default port for Directus
         * If not specified, auto-detects next available port starting from 8055
         * @example 8055
         */
        port?: number;

        /**
         * Default Directus version
         * @example "latest" | "10" | "10.8.0"
         */
        version?: string;
      };

      /**
       * Configuration for 'lt directus remove' command
       */
      remove?: {
        /**
         * Skip confirmation prompts
         */
        noConfirm?: boolean;
      };

      /**
       * Configuration for 'lt directus sync' command
       */
      sync?: {
        /**
         * Skip confirmation prompts; runs the Directus CLI non-interactively
         */
        noConfirm?: boolean;
      };

      /**
       * Configuration for 'lt directus typegen' command
       */
      typegen?: {
        /**
         * Skip confirmation prompts
         */
        noConfirm?: boolean;

        /**
         * Default output file path
         * @example "./directus-schema.ts"
         */
        output?: string;

        /**
         * Directus API token (needs Administrator permissions)
         */
        token?: string;

        /**
         * Directus API URL
         * @example "http://localhost:8055"
         */
        url?: string;
      };
    };

    /**
     * Frontend-related configuration
     */
    frontend?: {
      /**
       * Configuration for 'lt frontend angular' command
       */
      angular?: {
        /**
         * Branch of ng-base-starter to use as template
         * @example "feature/new-auth"
         */
        branch?: string;

        /**
         * Path to local template directory to copy instead of cloning
         * @example "/path/to/local/ng-base-starter"
         */
        copy?: string;

        /**
         * @lenne.tech/ng-base as npm dependency (`npm`, default) or vendored into
         * `src/core/` (`vendor`) for `lt frontend angular`.
         * @example "npm" | "vendor"
         */
        frameworkMode?: 'npm' | 'vendor';

        /**
         * Path to local template directory to symlink instead of cloning
         * Fastest option for testing local changes (changes affect original)
         * @example "/path/to/local/ng-base-starter"
         */
        link?: string;

        /**
         * Enable Angular localize by default
         */
        localize?: boolean;

        /**
         * Skip confirmation prompts
         */
        noConfirm?: boolean;
      };

      /**
       * Configuration for 'lt frontend nuxt' command
       */
      nuxt?: {
        /**
         * Branch of nuxt-base-starter to clone as template
         * Defaults to the repository's default branch when omitted
         * @example "feature/new-auth"
         */
        branch?: string;

        /**
         * Path to local template directory to copy instead of cloning
         * @example "/path/to/local/nuxt-base-starter"
         */
        copy?: string;

        /**
         * Path to local template directory to symlink instead of cloning
         * Fastest option for testing local changes (changes affect original)
         * @example "/path/to/local/nuxt-base-starter"
         */
        link?: string;
      };
    };

    /**
     * Fullstack-related configuration for 'lt fullstack init'
     */
    fullstack?: {
      /**
       * Branch of nest-server-starter to use for API
       * @example "feature/new-auth"
       */
      apiBranch?: string;

      /**
       * Path to local API template directory to copy instead of cloning
       * @example "/path/to/local/nest-server-starter"
       */
      apiCopy?: string;

      /**
       * Path to local API template directory to symlink instead of cloning
       * Fastest option for testing local changes (changes affect original)
       * @example "/path/to/local/nest-server-starter"
       */
      apiLink?: string;

      /**
       * API mode for the server project
       * @example "Rest" | "GraphQL" | "Both"
       */
      apiMode?: 'Both' | 'GraphQL' | 'Rest';

      /**
       * Framework consumption mode for the backend:
       *
       *   "npm"    — Classic: @lenne.tech/nest-server is installed as an npm
       *              dependency. Framework source lives in
       *              node_modules/@lenne.tech/nest-server. Backend is cloned
       *              from nest-server-starter. Updates via
       *              /lt-dev:backend:update-nest-server.
       *
       *   "vendor" — Pilot: the framework's core/ directory is copied
       *              directly into projects/api/src/core/ as first-class
       *              project code. No @lenne.tech/nest-server dep. Backend
       *              is cloned from the nest-server framework repo itself
       *              and stripped of framework-internal content. Updates
       *              via /lt-dev:backend:update-nest-server-core; local
       *              patches are logged in src/core/VENDOR.md.
       *
       * Default is "vendor" — the lt CLI integrates the framework core directly.
       * @example "npm" | "vendor"
       */
      frameworkMode?: 'npm' | 'vendor';

      /**
       * Frontend framework consumption mode:
       *
       *   "npm"    — Classic: @lenne.tech/nuxt-extensions is installed as an
       *              npm dependency. Framework source lives in
       *              node_modules/@lenne.tech/nuxt-extensions. Updates via
       *              pnpm update or /lt-dev:fullstack:update.
       *
       *   "vendor" — Pilot: the nuxt-extensions module is copied
       *              directly into projects/app/app/core/ as first-class
       *              project code. No @lenne.tech/nuxt-extensions dep.
       *              Updates via /lt-dev:frontend:update-nuxt-extensions-core;
       *              local patches are logged in app/core/VENDOR.md.
       *
       * Default is "vendor" — the lt CLI integrates the framework core directly.
       * @example "npm" | "vendor"
       */
      /**
       * Default frontend framework
       * @example "angular" | "nuxt"
       */
      frontend?: 'angular' | 'nuxt';

      /**
       * Branch of frontend starter to use (ng-base-starter or nuxt-base-starter)
       * @example "feature/new-design"
       */
      frontendBranch?: string;

      /**
       * Path to local frontend template directory to copy instead of cloning
       * @example "/path/to/local/ng-base-starter"
       */
      frontendCopy?: string;

      /**
       * Local @lenne.tech/ng-base checkout, for testing unreleased library work
       * (Angular only; Nuxt ignores it). Vendor mode copies its WORKING TREE; npm
       * mode makes the dependency an injected `file:` dependency on its build (the
       * library's `outputPath` in angular.json, or the `dest` of its ng-package.json
       * up to 22.1.x). Accepts the repository root or its
       * `projects/ng-base/` directory.
       * @example "/path/to/local/ng-base"
       */
      frontendFrameworkCopy?: string;

      /**
       * Frontend framework consumption mode:
       *
       *   "npm"    — Classic: @lenne.tech/nuxt-extensions is installed as an
       *              npm dependency. Updates via pnpm update or
       *              /lt-dev:fullstack:update.
       *
       *   "vendor" — Pilot: the nuxt-extensions module is copied
       *              directly into projects/app/app/core/ as first-class
       *              project code. Updates via
       *              /lt-dev:frontend:update-nuxt-extensions-core.
       *
       * Default is "vendor".
       * @example "npm" | "vendor"
       */
      frontendFrameworkMode?: 'npm' | 'vendor';

      /**
       * Path to local frontend template directory to symlink instead of cloning
       * Fastest option for testing local changes (changes affect original)
       * @example "/path/to/local/ng-base-starter"
       */
      frontendLink?: string;

      /**
       * Push initial commit to remote repository
       * Git is always initialized with dev branch; this only controls the push.
       * Default is true — pushes when a gitLink is configured, otherwise the
       * scaffold stays local-only (a local repo is always created either way).
       */
      git?: boolean;

      /**
       * Git remote repository URL
       * Required when git is true
       */
      gitLink?: string;

      /**
       * Skip confirmation prompts
       */
      noConfirm?: boolean;
    };

    /**
     * Git-related configuration
     */
    git?: {
      /**
       * Default base branch for new feature branches
       * Used in 'lt git create'
       * @example "develop"
       */
      baseBranch?: string;

      /**
       * Configuration for 'lt git clean' command
       */
      clean?: {
        /**
         * Skip confirmation prompts when cleaning merged branches
         */
        noConfirm?: boolean;
      };

      /**
       * Configuration for 'lt git clear' command
       */
      clear?: {
        /**
         * Skip confirmation prompts when clearing changes
         */
        noConfirm?: boolean;
      };

      /**
       * Configuration for 'lt git create' command
       */
      create?: {
        /**
         * Default base branch for new feature branches
         * Overrides git.baseBranch for this specific command
         * @example "develop"
         */
        base?: string;

        /**
         * Skip confirmation prompts when creating branches
         */
        noConfirm?: boolean;
      };

      /**
       * Default branch name for new repositories
       * @example "main" | "develop"
       */
      defaultBranch?: string;

      /**
       * Configuration for 'lt git force-pull' command
       */
      forcePull?: {
        /**
         * Skip confirmation prompts when force pulling
         */
        noConfirm?: boolean;
      };

      /**
       * Configuration for 'lt git get' command
       */
      get?: {
        /**
         * Default mode for handling local commits
         * 'hard' will delete local commits without asking
         * @example "hard"
         */
        mode?: 'hard';

        /**
         * Skip confirmation prompts when checking out branches
         */
        noConfirm?: boolean;
      };

      /**
       * Skip confirmation prompts
       */
      noConfirm?: boolean;

      /**
       * Configuration for 'lt git rebase' command
       */
      rebase?: {
        /**
         * Default base branch for rebase operations
         * @example "dev" | "develop" | "main"
         */
        base?: string;

        /**
         * Skip confirmation prompts during rebase
         */
        noConfirm?: boolean;
      };

      /**
       * Configuration for 'lt git rename' command
       */
      rename?: {
        /**
         * Skip confirmation prompts when renaming branches
         */
        noConfirm?: boolean;
      };

      /**
       * Configuration for 'lt git reset' command
       */
      reset?: {
        /**
         * Skip confirmation prompts when resetting
         */
        noConfirm?: boolean;
      };

      /**
       * Configuration for 'lt git squash' command
       */
      squash?: {
        /**
         * Default author for squash commits
         * @example "John Doe <john@example.com>"
         */
        author?: string;

        /**
         * Default base branch for squash operations
         * @example "dev" | "develop" | "main"
         */
        base?: string;

        /**
         * Skip confirmation prompts during squash
         */
        noConfirm?: boolean;
      };

      /**
       * Configuration for 'lt git undo' command
       */
      undo?: {
        /**
         * Skip confirmation prompts when undoing commits
         */
        noConfirm?: boolean;
      };

      /**
       * Configuration for 'lt git update' command
       */
      update?: {
        /**
         * Skip npm install after update
         */
        skipInstall?: boolean;
      };
    };

    /**
     * NPM-related configuration
     */
    npm?: {
      /**
       * Configuration for 'lt npm reinit'
       */
      reinit?: {
        /**
         * Skip confirmation prompts
         */
        noConfirm?: boolean;

        /**
         * Update package.json before reinitializing
         */
        update?: boolean;
      };
    };

    /**
     * Server-related configuration
     */
    server?: {
      /**
       * Configuration for 'lt server addProp' command
       */
      addProp?: {
        /**
         * Skip lint after adding property
         */
        skipLint?: boolean;
      };

      /**
       * Configuration for 'lt server create' command
       */
      create?: {
        /**
         * API mode for the server project
         * @example "Rest" | "GraphQL" | "Both"
         */
        apiMode?: 'Both' | 'GraphQL' | 'Rest';

        /**
         * Default author for new server projects
         * @example "John Doe <john@example.com>"
         */
        author?: string;

        /**
         * Branch of nest-server-starter to use as template
         * @example "feature/new-auth"
         */
        branch?: string;

        /**
         * Default controller type for new server projects
         * @example "Rest" | "GraphQL" | "Both" | "auto"
         */
        controller?: 'auto' | 'Both' | 'GraphQL' | 'Rest';

        /**
         * Path to local template directory to copy instead of cloning
         * @example "/path/to/local/nest-server-starter"
         */
        copy?: string;

        /**
         * Default description for new server projects
         */
        description?: string;

        /**
         * Framework consumption mode for the backend — same semantics as
         * in `commands.fullstack.frameworkMode`. Default: `"npm"`.
         * @example "npm" | "vendor"
         */
        frameworkMode?: 'npm' | 'vendor';

        /**
         * Initialize git for new server projects
         */
        git?: boolean;

        /**
         * Path to local template directory to symlink instead of cloning
         * Fastest option for testing local changes (changes affect original)
         * @example "/path/to/local/nest-server-starter"
         */
        link?: string;

        /**
         * Skip confirmation prompts
         */
        noConfirm?: boolean;
      };

      /**
       * Configuration for 'lt server module' command
       */
      module?: {
        /**
         * Default controller type for new modules
         * @example "Rest" | "GraphQL" | "Both" | "auto"
         */
        controller?: 'auto' | 'Both' | 'GraphQL' | 'Rest';

        /**
         * Skip confirmation prompts
         */
        noConfirm?: boolean;

        /**
         * Skip lint after module creation
         */
        skipLint?: boolean;
      };

      /**
       * Configuration for 'lt server object' command
       */
      object?: {
        /**
         * Skip lint after object creation
         */
        skipLint?: boolean;
      };

      /**
       * Configuration for 'lt server permissions' command
       */
      permissions?: {
        /**
         * Print summary to console
         */
        console?: boolean;

        /**
         * Exit with code 1 when warnings are found (for CI/CD)
         */
        failOnWarnings?: boolean;

        /**
         * Output format
         * @example "md" | "json" | "html"
         */
        format?: 'html' | 'json' | 'md';

        /**
         * Skip confirmation prompts
         */
        noConfirm?: boolean;

        /**
         * Open report in browser after generation
         */
        open?: boolean;

        /**
         * Output file path
         * @example "permissions.md"
         */
        output?: string;

        /**
         * Path to NestJS project
         */
        path?: string;
      };
    };

    /**
     * Tools-related configuration
     */
    tools?: {
      /**
       * Configuration for 'lt tools crawl' command
       */
      crawl?: {
        /**
         * Parallel HTTP requests while crawling
         * @example 4
         */
        concurrency?: number;

        /**
         * Link depth to follow.
         *
         * `0` = only start page; `1` = + direct links; `N` = up to N
         * hops; `'all'` (or any negative number) = follow every
         * same-origin link, bounded by `maxPages`.
         * @example 1
         * @example "all"
         */
        depth?: 'all' | number;

        /**
         * Download images and inline them with local paths
         */
        includeImages?: boolean;

        /**
         * Also seed queue from <origin>/sitemap.xml
         */
        includeSitemap?: boolean;

        /**
         * Maximum number of pages to crawl (safety cap)
         * @example 200
         */
        maxPages?: number;

        /**
         * Skip confirmation prompts
         */
        noConfirm?: boolean;

        /**
         * Default output directory
         * @example "./knowledge"
         */
        out?: string;

        /**
         * Remove orphaned .md / image files from the output
         * directory after a multi-page crawl. Keeps the knowledge
         * base aligned when pages disappear upstream.
         * @default true
         */
        prune?: boolean;

        /**
         * Render pages through a headless browser before extraction.
         * Required for SPAs (Vue/Nuxt/React/Angular). Uses
         * playwright-core with system Chrome / Edge, falling back
         * to Playwright's bundled Chromium. Set to `false` for a
         * plain HTTP fetch on known-static sites.
         * @default true
         */
        renderJs?: boolean;

        /**
         * CSS selector for the main content container
         * @example "article"
         */
        selector?: string;

        /**
         * HTTP request timeout in ms
         * @example 20000
         */
        timeout?: number;
      };

      /**
       * Skip confirmation prompts for all tools commands
       */
      noConfirm?: boolean;
    };

    /**
     * TypeScript-related configuration
     */
    typescript?: {
      /**
       * Configuration for 'lt typescript create' command
       */
      create?: {
        /**
         * Default author for new TypeScript projects
         * @example "John Doe <john@example.com>"
         */
        author?: string;

        /**
         * Skip confirmation prompts
         */
        noConfirm?: boolean;

        /**
         * Update packages to latest versions during creation
         */
        updatePackages?: boolean;
      };
    };
  };
  /**
   * Global default settings that apply across multiple commands
   * These are overridden by command-specific settings in the 'commands' section
   */
  defaults?: {
    /**
     * Default API mode for server projects
     * Used by: server/create, fullstack/init
     * @example "Rest" | "GraphQL" | "Both"
     */
    apiMode?: 'Both' | 'GraphQL' | 'Rest';

    /**
     * Default author for commits and project creation
     * Used by: git/squash, server/create, cli/create
     * @example "John Doe <john@example.com>"
     */
    author?: string;

    /**
     * Default base branch for git operations
     * Used by: git/create, git/squash, git/rebase
     * @example "develop"
     */
    baseBranch?: string;

    /**
     * Default controller type for server modules and projects
     * Used by: server/module, server/create
     * @example "Rest" | "GraphQL" | "Both" | "auto"
     */
    controller?: 'auto' | 'Both' | 'GraphQL' | 'Rest';

    /**
     * Default domain pattern for deployments
     * Use {name} as placeholder for project name
     * Used by: deployment/create
     * @example "{name}.lenne.tech"
     */
    domain?: string;

    /**
     * Skip confirmation prompts globally
     * Used by: blocks/add, components/add, config/init, git/get, git/squash, git/create, git/clear, git/force-pull, git/rebase, git/rename, git/reset, git/undo, npm/reinit
     */
    noConfirm?: boolean;

    /**
     * Default package manager to use when no lockfile is found
     * Auto-detection from lockfiles takes precedence over this setting
     * Used as fallback by: all commands that run package manager operations
     * @example "npm" | "pnpm" | "yarn"
     */
    packageManager?: 'npm' | 'pnpm' | 'yarn';

    /**
     * Skip npm install operations globally
     * Used by: git/update
     */
    skipInstall?: boolean;

    /**
     * Skip lint operations globally
     * Used by: server/module, server/object, server/addProp
     */
    skipLint?: boolean;
  };

  /**
   * Metadata for the configuration file and project
   */
  meta?: {
    /**
     * Any additional metadata
     */
    [key: string]: any;

    /**
     * Project description
     */
    description?: string;

    /**
     * Project name
     */
    name?: string;

    /**
     * Tags for categorization
     */
    tags?: string[];

    /**
     * Configuration file version
     */
    version?: string;
  };
}
