# block-master-push

A shell gate that aborts `git push` commands whose destination ref is `master`
or `main`. It runs natively in **OpenCode**. The push policy, config lookup and
status line are host-independent, so the same implementation can back another
host adapter.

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

## Install with OpenCode

The plugin entry point is the default export of `src/block-master-push.ts`. It
follows the OpenCode v2 Promise contract (`{ id, setup }`) and registers an
`execute.before` tool hook.

Register this module from your OpenCode plugin configuration, either as a local
path into this checkout or through the package/Git reference your OpenCode
version supports. Use your OpenCode release's plugin loader syntax; this
repository does not pin a configuration schema.

## Configuration

The allow-list config is read from, in order:

1. `BLOCK_MASTER_PUSH_CONFIG` (absolute path to a JSON file).
2. `${XDG_CONFIG_HOME:-~/.config}/opencode/block-master-push.json`.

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
npm test        # gate policy, config and adapter behaviour
npm run lint    # tsc --noEmit
```
