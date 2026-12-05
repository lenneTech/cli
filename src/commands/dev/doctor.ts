import { spawn } from 'child_process';
import { GluegunCommand } from 'gluegun';

import { ExtendedGluegunToolbox } from '../../interfaces/extended-gluegun-toolbox';
import {
  caddyAvailable,
  caddyDaemonRunning,
  paths as caddyPaths,
  compareLoadedConfig,
  detectCaddyOwner,
  foreignCaddyLines,
  hasLegacyLoopbackBind,
  readCaddyfile,
  validateCaddyfile,
} from '../../lib/caddy';
import { privilegedPortProblem, runningCaddyMissesCapability } from '../../lib/dev-privileged-ports';
import { probePorts, unseenOwnerIsCaddy } from '../../lib/dev-process';
import { resolveLayout } from '../../lib/dev-project';
import {
  caddyLaunchMode,
  caddyRestartCommand,
  getServicePaths,
  getServiceStatus,
  platformSupported,
  resolveCaddyBin,
  runningCaddyPid,
  systemCaddyLines,
  systemCaddyService,
} from '../../lib/dev-service';
import { detectSlugConflict, loadRegistry, paths as statePaths } from '../../lib/dev-state';
import { checkGlobalSetupTicketSafe, resolveDevIdentity } from '../../lib/dev-ticket';
import { windowsTrustsCaddyRoot } from '../../lib/dev-wsl-ca';
import { isWsl, wslWindowsHostAddress } from '../../lib/wsl';

/**
 * Diagnose Caddy / CA / DNS / port issues for `lt dev`.
 *
 * Categorical output (OK / WARN / FAIL) so developers can quickly see
 * what is missing on a fresh machine. Exit code 0 = all green,
 * 1 = at least one FAIL.
 *
 * Checks our OWN LaunchAgent / systemd-user unit — not
 * `brew services caddy`. The latter cannot host our Caddyfile.
 */
const DoctorCommand: GluegunCommand = {
  alias: ['doc'],
  description: 'Diagnose Caddy/CA/DNS/port issues',
  hidden: false,
  name: 'doctor',
  run: async (toolbox: ExtendedGluegunToolbox) => {
    const {
      filesystem,
      parameters,
      print: { colors, info },
    } = toolbox;

    info('');
    info(colors.bold('lt dev doctor'));
    info(colors.dim('─'.repeat(60)));

    let fails = 0;

    // 1. Caddy installed
    const hasCaddy = await caddyAvailable();
    if (hasCaddy) line('OK', colors.green, 'caddy on PATH');
    else {
      const installCaddy =
        process.platform === 'darwin'
          ? '`brew install caddy`'
          : process.platform === 'win32'
            ? '`winget install CaddyServer.Caddy`'
            : 'https://caddyserver.com/docs/install';
      line('FAIL', colors.red, `caddy not installed — install it (${installCaddy}), then run \`lt dev install\``);
      fails++;
    }

    // 1b. Linux: may Caddy bind 80/443 as this user? Without cap_net_bind_service every reload
    //     fails with `bind: permission denied` (dev-privileged-ports.ts).
    if (hasCaddy && process.platform === 'linux') {
      const bin = await resolveCaddyBin();
      const portProblem = bin ? await privilegedPortProblem(bin) : null;
      if (portProblem) {
        line('FAIL', colors.red, portProblem.reason);
        portProblem.commands.forEach((command) => info(`         ${command}`));
        fails++;
      } else {
        line('OK', colors.green, 'caddy may bind ports 80 and 443');
      }
    }

    // 2. Service installed (LaunchAgent / systemd-user)
    const plat = platformSupported();
    if (caddyLaunchMode() === 'on-demand') {
      line(
        'OK',
        colors.green,
        process.platform === 'win32'
          ? 'no service on Windows: `lt dev install` and `lt dev up` start Caddy when it is not running'
          : 'no systemd here, so no service: `lt dev install` and `lt dev up` start Caddy when it is not running',
      );
    } else if (plat === 'unsupported') {
      line('WARN', colors.yellow, `service management not supported on ${process.platform} — run caddy manually`);
    } else {
      const svc = await getServiceStatus();
      const servicePaths = getServicePaths();
      if (svc.installed && svc.loaded) {
        line('OK', colors.green, `lt-dev service loaded (${servicePaths.unitFile})`);
      } else if (svc.installed && !svc.loaded && svc.state && !['inactive', 'unknown'].includes(svc.state)) {
        // Enabled but not running: `activating` is systemd's restart loop, `failed` gave up on it.
        line(
          'FAIL',
          colors.red,
          `lt-dev service is ${svc.state}: Caddy does not stay up — see ${servicePaths.errFile}`,
        );
        fails++;
      } else if (svc.installed && !svc.loaded) {
        line('FAIL', colors.red, `service file exists but is not loaded — run \`lt dev install\``);
        fails++;
      } else {
        line('FAIL', colors.red, `lt-dev service not installed — run \`lt dev install\``);
        fails++;
      }
    }

    // 3. Caddy daemon admin endpoint
    let daemon = false;
    let foreign = false;
    if (hasCaddy) {
      daemon = await caddyDaemonRunning();
      if (daemon) line('OK', colors.green, 'caddy admin (:2019) reachable');
      else if (caddyLaunchMode() === 'on-demand') {
        // Nothing is wrong yet: without a service, `lt dev up` starts Caddy itself (after a reboot, too).
        line('WARN', colors.yellow, 'caddy is not running — `lt dev up` starts it');
      } else {
        line('FAIL', colors.red, 'caddy admin (:2019) unreachable — run `lt dev install`');
        fails++;
      }
    }

    // 3a. Is it lt dev's Caddy? lt dev routes nothing through a Caddy it did not start, and it
    //     never reloads or stops one, so this is a FAIL that names the commands, not a fix.
    if (daemon) {
      foreign = (await detectCaddyOwner()) === 'foreign';
      if (foreign) {
        const [first, ...rest] = [...foreignCaddyLines(), ...systemCaddyLines(await systemCaddyService())];
        line('FAIL', colors.red, first);
        rest.forEach((text) => info(`         ${text}`));
        fails++;
      } else {
        line('OK', colors.green, 'caddy on :2019 is the one lt dev runs');
      }
    }

    // 3b. Linux: Caddy's apt package enabled its system service. Not running now, so nothing
    //     collides yet, but at the next boot it takes :2019 and :80 before lt dev's Caddy.
    if (!foreign) {
      const [first, ...rest] = systemCaddyLines(await systemCaddyService());
      if (first) {
        line('WARN', colors.yellow, first);
        rest.forEach((text) => info(`         ${text}`));
      }
    }

    // 3c. Linux: did lt dev's running Caddy start before `setcap`? A process keeps the capabilities
    //     it started with, so every reload fails with `bind: permission denied` although the file
    //     is fine. Service and on demand alike (`runningCaddyPid`).
    if (daemon && !foreign && process.platform === 'linux') {
      const bin = await resolveCaddyBin();
      const pid = bin ? await runningCaddyPid() : undefined;
      if (bin && (await runningCaddyMissesCapability(bin, pid))) {
        line(
          'FAIL',
          colors.red,
          `the running Caddy (pid ${pid}) started before it was allowed to bind ports 80 and 443 — restart it: \`${caddyRestartCommand()}\``,
        );
        fails++;
      }
    }

    // 4. Caddyfile validates
    let valid = false;
    if (hasCaddy) {
      const v = await validateCaddyfile();
      valid = v.ok;
      if (v.ok) line('OK', colors.green, `Caddyfile valid (${caddyPaths.caddyfile})`);
      else line('WARN', colors.yellow, `Caddyfile validation: ${v.stderr.split('\n')[0]}`);
    }

    // 4a. The `default_bind` of CLI 1.51.0/1.51.1. Valid syntax, so check 4 passes it, but macOS
    //     lets an unprivileged Caddy bind port 443 only on the wildcard address: every reload
    //     fails and a restarted Caddy does not come up at all. Any `lt dev` command that writes
    //     the Caddyfile removes it; this names the cause while nothing has.
    if (hasLegacyLoopbackBind(readCaddyfile())) {
      const tag = process.platform === 'darwin' ? 'FAIL' : 'WARN';
      line(
        tag,
        tag === 'FAIL' ? colors.red : colors.yellow,
        'Caddyfile has `default_bind 127.0.0.1 [::1]` (lt 1.51.0/1.51.1), which macOS refuses to bind — run `lt dev up` to remove it',
      );
      if (tag === 'FAIL') fails++;
    }

    // 4b. Does the running Caddy serve this Caddyfile? A failed reload (a bind error, say) leaves
    //     Caddy on its previous config while the admin, validate and port checks all stay green,
    //     because `caddy validate` never binds. Read-only: compares, never reloads.
    if (daemon && valid && !foreign) {
      const loaded = await compareLoadedConfig();
      if (loaded === 'matches') {
        line('OK', colors.green, 'caddy serves the current Caddyfile');
      } else if (loaded === 'differs') {
        line('FAIL', colors.red, 'caddy is not serving the current Caddyfile — the last reload failed or none ran');
        line(
          'FAIL',
          colors.red,
          `  see Caddy's error: caddy reload --config ${caddyPaths.caddyfile} --adapter caddyfile`,
        );
        fails++;
      } else {
        line('WARN', colors.yellow, 'could not compare the config caddy serves with the Caddyfile');
      }
    }

    // 4. Port 80 / 443 free or held by Caddy
    //
    // "Is it bound" is now a TCP connect, so it answers on every platform — the
    // old `lsof`-only probe degraded to a WARN on Windows and doctor then exited
    // 0 while nothing worked. Only the OCCUPANT'S NAME can still be unavailable,
    // and that is reported as its own state rather than folded into either
    // verdict: a bound port we cannot attribute is not "free", and it is not
    // proof that Caddy is blocked either.
    const adminPort = Number(caddyPaths.admin.split(':').pop());
    const portProbe = await probePorts([80, 443, adminPort]);
    for (const port of [80, 443]) {
      if (!portProbe.bound.has(port)) {
        line('OK', colors.green, `port ${port} free`);
        continue;
      }
      const owner = portProbe.owners.get(port);
      if (
        !owner &&
        daemon &&
        !foreign &&
        process.platform === 'linux' &&
        unseenOwnerIsCaddy(portProbe, port, adminPort)
      ) {
        // A caddy with a file capability is non-dumpable: lsof / ss of the same user see none of
        // its sockets, the admin port's included (`unseenOwnerIsCaddy`).
        line('OK', colors.green, `port ${port} in use, by lt dev's Caddy (its sockets are not visible to your user)`);
        continue;
      }
      if (!owner) {
        line(
          'WARN',
          colors.yellow,
          `port ${port} is in use but the occupant could not be identified` +
            `${portProbe.ownersUnavailable ? ' (no lsof, ss or netstat available)' : ''}`,
        );
        continue;
      }
      if (owner.command.toLowerCase().startsWith('caddy')) {
        line('OK', colors.green, `port ${port} held by caddy (pid ${owner.pid})`);
        continue;
      }
      line('FAIL', colors.red, `port ${port} held by ${owner.command} (pid ${owner.pid}) — Caddy cannot bind`);
      fails++;
    }

    // 5. *.localhost resolves to 127.0.0.1
    const dnsOk = await dnsResolvesLocalhost('lt-dev-doctor.localhost');
    if (dnsOk) line('OK', colors.green, '*.localhost resolves to 127.0.0.1 (RFC 6761)');
    else line('WARN', colors.yellow, '*.localhost may not resolve — check /etc/hosts or system resolver');

    // 5b. WSL2: the browser runs on Windows. It needs the Caddy root in the Windows store, and its
    //     connections may arrive from the Windows host address (dev-wsl-ca.ts, wsl.ts). Read-only:
    //     `lt dev install` imports the root.
    if (process.platform === 'linux' && isWsl()) {
      const trust = daemon ? await windowsTrustsCaddyRoot() : 'unknown';
      if (trust === 'yes') line('OK', colors.green, 'Windows trusts the Caddy root CA (browser on Windows)');
      else if (trust === 'no') {
        line(
          'FAIL',
          colors.red,
          'Windows does not trust the Caddy root CA: the Windows browser rejects https://*.localhost — run `lt dev install`',
        );
        fails++;
      } else {
        line(
          'WARN',
          colors.yellow,
          'could not ask Windows whether it trusts the Caddy root CA (Caddy down or Windows interop off)',
        );
      }
      const host = wslWindowsHostAddress();
      line(
        'OK',
        colors.green,
        host
          ? `WSL NAT networking: lt dev's sites also accept the Windows host ${host}`
          : "WSL: Windows reaches lt dev's sites over loopback (mirrored networking or no default route)",
      );
    }

    // 6. Registry
    const reg = loadRegistry();
    const count = Object.keys(reg.projects).length;
    line('OK', colors.green, `registry: ${count} project(s) at ${statePaths.registry}`);

    // 7. Project-level (only when run inside a project): is a DB-wiping
    //    Playwright global-setup ticket/shard-safe? WARN (never auto-edit) if a
    //    bespoke allow-list would reject the per-ticket/shard `<base>-<id>-test`
    //    DBs that `lt ticket` / `lt dev test --shard` create.
    const layout = resolveLayout(filesystem.cwd(), filesystem);
    if (layout.apiDir || layout.appDir) {
      const gs = checkGlobalSetupTicketSafe(layout);
      if (gs.file && gs.hasDbReset && !gs.ticketSafe) {
        line(
          'WARN',
          colors.yellow,
          'global-setup allow-list rejects per-ticket/shard test DBs — `lt ticket` / `--shard` E2E cannot reset its DB',
        );
        line(
          'WARN',
          colors.yellow,
          `  ${gs.file}: widen isAllowedDb → /^<base>-(?:[a-z0-9-]+-)?test(?:-\\d+)?$/  (covers ticket and shard test DBs)`,
        );
      } else if (gs.file && gs.hasDbReset) {
        line('OK', colors.green, 'global-setup allow-list is ticket + shard safe');
      }

      // 7.5 check wrapper drift: the canonical root wrapper is the one of the
      //     newest lt-monorepo release, which `lt fullstack update` installs.
      //     A diverged copy silently misses fixes (idle-watchdog, install
      //     hoisting, summed test metrics) — surface it instead of letting
      //     copies drift apart.
      //
      //     Checked over the WHOLE copy set, not just `check.mjs`: the wrapper
      //     imports siblings, so a missing or stale one makes `check` die with
      //     ERR_MODULE_NOT_FOUND (or an import mismatch) before running a single
      //     step. Reporting only on `check.mjs` meant doctor printed a green
      //     "matches the canonical CLI version" for a project whose `check` was
      //     completely broken — and doctor is the tool people reach for exactly
      //     then.
      //
      //     Workspace roots only: a standalone starter project carries its own
      //     `scripts/check.mjs`, which is not a drifted copy of the root wrapper,
      //     and `lt fullstack update` deliberately leaves it alone.
      if (layout.workspace) {
        let release: import('../../lib/check-wrapper-release').CheckWrapperRelease | null = null;
        try {
          const { readFileSync: read } = await import('fs');
          const { join: j } = await import('path');
          const { fetchCheckWrapperRelease } = await import('../../lib/check-wrapper-release');
          const { keptWrapperReason, resolveCopySet } = await import('../../lib/heal-check-wrapper');
          const fetched = fetchCheckWrapperRelease();
          release = fetched.release;
          if (!release) {
            line('INFO', colors.cyan, `check wrapper not compared: ${fetched.error}`);
          } else {
            const releaseCheck = release.assetPath;
            const canonical = `lt-monorepo release ${release.version}`;
            const missing: string[] = [];
            const drifted: string[] = [];
            for (const { rel, source } of resolveCopySet(releaseCheck)) {
              const target = j(layout.root, rel);
              if (!filesystem.exists(target)) {
                missing.push(rel);
              } else if (read(target, 'utf8') !== read(source, 'utf8')) {
                drifted.push(rel);
              }
            }
            // A missing module only breaks `check` when the project's wrapper is the
            // canonical one that imports it (or the wrapper itself is missing). An
            // older wrapper does not import the newer modules (e.g. `lib/*.mjs`) and
            // still runs — calling that "cannot start" would be a false alarm.
            const wrapperDrifted = drifted.includes('scripts/check.mjs');
            // A project wrapper that heal refuses to replace (newer release, or the same
            // release with other content) is not drift to fix: pointing at
            // `lt fullstack update` there would recommend a no-op or a downgrade.
            const kept = keptWrapperReason(layout.root, releaseCheck);
            if (kept) {
              line('INFO', colors.cyan, `check wrapper: ${kept}`);
            } else if (missing.length > 0 && !wrapperDrifted) {
              line('ERROR', colors.red, `check wrapper incomplete — missing ${missing.join(', ')}`);
              line('ERROR', colors.red, '  `pnpm run check` cannot start; run `lt fullstack update` to install it');
            } else if (drifted.length > 0) {
              const outdated = [...drifted, ...missing.map((rel) => `${rel} (missing)`)];
              const verb = outdated.length === 1 ? 'differs' : 'differ';
              line('WARN', colors.yellow, `${outdated.join(', ')} ${verb} from the ${canonical}`);
              line('WARN', colors.yellow, '  run `lt fullstack update` to sync it (skips uncommitted local edits)');
            } else if (filesystem.exists(j(layout.root, 'scripts', 'check.mjs'))) {
              line('OK', colors.green, `check wrapper matches the ${canonical}`);
            }
          }
        } catch {
          /* best-effort diagnostics */
        } finally {
          release?.dispose();
        }
      }

      // 7.6 oxlint config filename: oxlint only auto-discovers `.oxlintrc.json`.
      //     Apps from the template before the rename carry `oxlint.json`, whose
      //     rules then silently never apply — lint passes on code the project's
      //     own rules forbid.
      if (layout.appDir) {
        // Behaviour-changing fix flags delete console calls once rules load.
        try {
          const { findDangerousFixFlagUsage } = await import('../../lib/heal-oxlintrc');
          const workspaceRoot = layout.root !== layout.appDir ? layout.root : undefined;
          const flagged = findDangerousFixFlagUsage(layout.appDir, workspaceRoot);
          if (flagged.length > 0) {
            line('WARN', colors.yellow, `oxlint --fix-suggestions/--fix-dangerously in ${flagged.join(', ')}`);
            line(
              'WARN',
              colors.yellow,
              '  they apply behaviour-changing fixes (e.g. delete console calls); run `lt fullstack update`',
            );
          }
        } catch {
          /* best-effort diagnostics */
        }
        const hasLegacy = filesystem.exists(filesystem.path(layout.appDir, 'oxlint.json'));
        const hasCurrent = filesystem.exists(filesystem.path(layout.appDir, '.oxlintrc.json'));
        if (hasLegacy && !hasCurrent) {
          line(
            'WARN',
            colors.yellow,
            'oxlint config not loaded — oxlint only reads .oxlintrc.json, the app has oxlint.json',
          );
          line('WARN', colors.yellow, '  run `lt fullstack update` to rename it');
        } else if (hasLegacy) {
          line('WARN', colors.yellow, 'oxlint.json is ignored next to .oxlintrc.json — merge its rules and delete it');
        }
      }

      // 8. Slug ↔ path: is this project's slug registered to a DIFFERENT checkout?
      //    Two clones of the same project (same package.json "name") share the
      //    slug → Caddy block / ports / DB and collide. Surface it proactively.
      const { identity } = resolveDevIdentity(layout);
      const conflict = detectSlugConflict(identity.slug, layout.root);
      if (conflict) {
        line(
          'WARN',
          colors.yellow,
          `slug "${identity.slug}" is also registered to another checkout${conflict.otherSessionAlive ? ' (currently RUNNING)' : ''}: ${conflict.otherPath}`,
        );
        line(
          'WARN',
          colors.yellow,
          '  two clones of the same project collide on URLs/ports/DB — rename one package.json "name", or run only one.',
        );
      }
    }

    info('');
    if (fails > 0) info(colors.red(`✗ ${fails} fail(s) — see above`));
    else info(colors.green('✓ all checks passed'));

    if (!parameters.options.fromGluegunMenu) process.exit(fails > 0 ? 1 : 0);
    return fails > 0 ? `dev doctor: ${fails} fails` : 'dev doctor: ok';

    function line(tag: string, color: (s: string) => string, msg: string): void {
      info(`  ${color(`[${tag.padEnd(4)}]`)} ${msg}`);
    }
  },
};

/**
 * Probe DNS — RFC 6761 mandates *.localhost MUST resolve to loopback.
 *
 * On macOS the resolver returns `::1` first (IPv6 loopback); on Linux
 * `127.0.0.1` (IPv4) is more common. Both are valid loopback addresses
 * and Caddy listens on both, so we accept either.
 */
function dnsResolvesLocalhost(host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(
      // `process.execPath`, not a bare `node`: the CLI may run from a Node that
      // is not on PATH at all (a version manager, a packaged install), and a
      // different `node` on PATH would answer for a different runtime.
      process.execPath,
      [
        '-e',
        `require('dns').lookup(${JSON.stringify(host)}, { all: true }, (e, addrs) => {
           if (e) process.exit(1);
           const loopback = (addrs || []).some(a => a.address === '127.0.0.1' || a.address === '::1');
           process.exit(loopback ? 0 : 1);
         });`,
      ],
      {
        stdio: ['ignore', 'ignore', 'ignore'],
      },
    );
    child.on('error', () => resolve(false));
    child.on('close', (code) => resolve(code === 0));
  });
}

module.exports = DoctorCommand;
