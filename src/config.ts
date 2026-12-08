/**
 * Filesystem, environment, and status configuration shared by both adapters.
 *
 * Every host adapter goes through this module, so config lookup, disabled
 * semantics, the effective command check, and status text exist once.
 */

import { existsSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { checkCommand } from "./policy.ts"

const VERSION = "0.3.0"
const COMMIT = "bc5d48f"

const CONFIG_ENV_VAR = "BLOCK_MASTER_PUSH_CONFIG"
const DISABLED_ENV_VAR = "BLOCK_MASTER_PUSH_DISABLED"

export interface PluginStatus {
  active: boolean
  version: string
  commit: string
  reason?: string
}

function defaultConfigPath(): string {
  const xdg = process.env.XDG_CONFIG_HOME
  const root = xdg && xdg.length > 0 ? xdg : join(homedir(), ".config")
  return join(root, "opencode", "block-master-push.json")
}

type AllowList =
  | { ok: true; extra: Set<string> }
  | { ok: false; reason: string }

function loadUserAllowList(): AllowList {
  const path = process.env[CONFIG_ENV_VAR] || defaultConfigPath()
  if (!existsSync(path)) return { ok: true, extra: new Set() }

  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"))
  } catch {
    return { ok: false, reason: `config file ${path} is malformed JSON` }
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { ok: false, reason: `config file ${path} is not a JSON object` }
  }

  const extra = (parsed as { additionalAllowedOuterCommands?: unknown })
    .additionalAllowedOuterCommands
  if (extra === undefined) return { ok: true, extra: new Set() }
  if (!Array.isArray(extra) || extra.some((entry) => typeof entry !== "string")) {
    return {
      ok: false,
      reason: `config key 'additionalAllowedOuterCommands' in ${path} must be an array of strings`,
    }
  }

  return { ok: true, extra: new Set(extra as string[]) }
}

export function isDisabled(): boolean {
  return process.env[DISABLED_ENV_VAR] === "1"
}

export function getPluginStatus(): PluginStatus {
  if (isDisabled()) {
    return {
      active: false,
      version: VERSION,
      commit: COMMIT,
      reason: `${DISABLED_ENV_VAR}=1`,
    }
  }
  return { active: true, version: VERSION, commit: COMMIT }
}

/** The single status line used by both hosts, their commands, and the log. */
export function formatStatus(status: PluginStatus = getPluginStatus()): string {
  return (
    `[block-master-push: ${status.active ? "ACTIVE" : "INACTIVE"}] ` +
    `v${status.version} @ ${status.commit}` +
    (status.reason ? ` (${status.reason})` : "") +
    ` — pushes to master/main are ${status.active ? "blocked" : "NOT blocked"}`
  )
}

/** The single rejection message used by both hosts. */
export function blockedPushMessage(reason: string): string {
  return `Push to master/main blocked: ${reason}. Use a feature branch and open a PR instead.`
}

export function checkPushCommand(command: string): string | null {
  if (command.trim().length === 0) return null

  const allowList = loadUserAllowList()
  if (!allowList.ok) return allowList.reason

  return checkCommand(command, allowList.extra)
}
