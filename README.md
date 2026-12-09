# block-master-push

A shell gate that aborts `git push` commands whose destination ref is `master`
or `main`. It runs natively in **OpenCode** and **Pi** from one shared policy:
the host adapters are thin, and every decision, config lookup, and status line
comes from the same code.

## What it does

- Blocks a push whose destination is `master` or `main`, including
  `refs/heads/master`, `+master`, `feature:master`, `master:`, `--all`, and
  `--mirror`.
- Allows pushes to other branches, dry runs (`--dry-run`, `-n`), and ordinary
  git commands.
- Classifies every segment of a chained shell command before it runs.
- Rejects interpreters, scripts, and launchers that it cannot see inside
  (`bash -c`, `sh -c`, `env`, `python3 -c`, `node -e`, `awk`, subshells, brace
  groups) with:
  `'<word>' is not in the allow-list of outer commands this gate can verify`.
- Honours configuration for extra outer commands and a disabled switch.

This is **not** a sandbox and does not claim to be a complete security boundary.
See [Known limitations](#known-limitations-and-security) before relying on it.

## Requirements

- Node.js **22.19 or newer** (the version required by the Pi host package used
  for types and integration tests).
- OpenCode 2.x **or** Pi 1.8.0.

The Pi host provides `@earendil-works/pi-coding-agent` at runtime. This
repository declares it as a `devDependency` so the adapter can be type-checked
and integration-tested without shipping a second copy.

## Install with OpenCode

The plugin entry point is the default export of `src/block-master-push.ts`. It
follows the OpenCode v2 Promise contract (`{ id, setup }`) and registers an
`execute.before` tool hook.

Register this module from your OpenCode plugin configuration, either as a local
path into this checkout or through the package/Git reference your OpenCode
version supports. Use your OpenCode release's plugin loader syntax; this
repository does not pin a configuration schema.

## Install with Pi

The Pi entry point is `src/pi-extension.ts`. It is **not** a single-file copy:
it imports its sibling modules (`./config.ts`, `./policy.ts`), so point Pi at
the file in this checkout rather than copying it alone.

Quick test:

```bash
pi -e "$(pwd)/src/pi-extension.ts"
```

Persistent install: add the absolute path to the `extensions` array in your Pi
settings (`~/.pi/agent/settings.json`):

```json
{
  "extensions": ["/absolute/path/to/block-master-push/src/pi-extension.ts"]
}
```

The Pi adapter subscribes to `tool_call` for the `bash` tool, reports status on
`session_start`, clears it on `session_shutdown`, and registers the
`/block-master-push` command.

## Configuration

The allow-list config is read from, in order:

1. `BLOCK_MASTER_PUSH_CONFIG` (absolute path to a JSON file).
2. `${XDG_CONFIG_HOME:-~/.config}/opencode/block-master-push.json`.

Both hosts deliberately share the existing `opencode` directory so the current
OpenCode configuration keeps working for Pi users.

```json
{
  "additionalAllowedOuterCommands": ["sed", "xargs"]
}
```

- Missing file: built-in allow-list only.
- `additionalAllowedOuterCommands` must be an array of strings.
- A malformed file or a wrong value type **fails closed**: every command is
  rejected with the config error as the reason.
- `BLOCK_MASTER_PUSH_DISABLED=1` disables the gate and reports the inactive
  status. The gate is active by default.

> Configuring extra outer commands widens what the gate cannot see inside. Only
> add commands you trust to never launch a push on their own.

## Status

- **OpenCode:** a banner is written to stdout when the plugin loads. Run
  `block-master-push status` or `__bmp_status__` as a shell command to report
  the current state.
- **Pi:** the footer reports the status on `session_start` and the status is
  cleared on `session_shutdown`. Run `/block-master-push` to see it.

Active status looks like:

```text
[block-master-push: ACTIVE] v0.3.0 @ bc5d48f — pushes to master/main are blocked
```

With `BLOCK_MASTER_PUSH_DISABLED=1` it reports `INACTIVE` and the reason.

## Known limitations and security

The gate inspects the command string the agent intends to run. It does not
execute a shell to discover what the shell would do, and it does not sandbox
the host. The suite pins these limits instead of hiding them:

- Bare `git push` and `git push origin HEAD` are allowed; the destination is
  resolved inside git.
- Shell aliases are not expanded, so `git p` is invisible to the gate.
- Variable expansion, command substitution, ANSI-C quoting, and brace expansion
  are not evaluated. `git push origin $MASTER` looks like a non-protected ref.
- `git --dry-run`/`-n` is allowed by design; it moves no ref.
- Only the `bash` tool call is gated. Another host tool or an MCP tool that
  runs commands is outside this hook.
- The outer allow-list is a mitigation for launchers the gate cannot inspect,
  not a proof of safety. Allow-listing a path-qualified `git` (for example
  `/usr/bin/git`) also bypasses the push check, because the git rule matches
  the literal word `git`.
- A command in `additionalAllowedOuterCommands` that can itself start a process
  (a task runner, a shell wrapper, an editor with shell escapes) can push.
- Run the agent under an account that cannot push to protected branches if you
  need a hard guarantee.

## Development

```bash
pnpm install
npm test        # OpenCode and Pi behaviour, including the public Pi loader/runner
npm run lint    # tsc --noEmit
```

On pnpm 11 and newer every dependency with a build script needs an explicit
approve-or-deny decision: an undecided one fails the install with
`ERR_PNPM_IGNORED_BUILDS`. `pnpm-workspace.yaml` records both decisions.
`msgpackr-extract` is approved. `protobufjs` is denied because its only install
script prints an advisory version-scheme warning to stderr and writes no files,
and the package ships a prebuilt `dist/`; skipping it leaves the installed code
untouched.
