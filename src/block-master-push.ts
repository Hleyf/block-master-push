import type { Plugin } from "@opencode/plugin/promise/plugin"
import { Error as ToolError } from "@opencode/plugin/promise/tool"
import {
  blockedPushMessage,
  formatStatus,
  getPluginStatus,
  isDisabled,
  loadUserAllowList,
} from "./config.ts"

export { getPluginStatus }

const PROTECTED = new Set(["master", "main"])

const SAFE_OUTER_COMMANDS = new Set([
  "echo",
  "cat",
  "head",
  "tail",
  "less",
  "more",
  "tr",
  "cut",
  "paste",
  "sort",
  "uniq",
  "wc",
  "grep",
  "ls",
  "pwd",
  "date",
  "whoami",
  "id",
  "uname",
  "file",
  "df",
  "du",
  "diff",
  "comm",
  "cmp",
  "true",
  "false",
  "test",
  "tee",
  "cp",
  "mv",
  "rm",
  "mkdir",
  "rmdir",
  "touch",
])

export function parseArgs(input: string): string[] {
  const out: string[] = []
  let current = ""
  let quote: false | '"' | "'" = false
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]
    if (quote) {
      if (ch === quote) quote = false
      else current += ch
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === " " || ch === "\t") {
      if (current.length > 0) {
        out.push(current)
        current = ""
      }
      continue
    }
    current += ch
  }
  if (current.length > 0) out.push(current)
  return out
}

function normaliseRef(ref: string): string {
  let r = ref
  if (r.startsWith("+")) r = r.slice(1)
  if (r.startsWith("refs/heads/")) r = r.slice("refs/heads/".length)
  return r.toLowerCase()
}

function destinationsOf(args: string[]): string[] {
  const positional: string[] = []
  for (const a of args) if (!a.startsWith("-")) positional.push(a)
  if (positional.length < 2) return []
  const refs = positional.slice(1)
  const destinations: string[] = []
  for (const ref of refs) {
    if (ref.includes(":")) {
      const parts = ref.split(":", 2)
      const src = parts[0]
      const dst = parts[1]
      const effective = dst || src
      if (effective) destinations.push(normaliseRef(effective))
    } else {
      destinations.push(normaliseRef(ref))
    }
  }
  return destinations
}

export function isProtectedPush(args: string[]): string | null {
  if (args.includes("--all") || args.includes("--mirror")) {
    return "--all / --mirror pushes every ref, including master/main"
  }
  for (const dst of destinationsOf(args)) {
    if (PROTECTED.has(dst)) return `destination ref '${dst}' is protected`
  }
  return null
}

function splitSegments(command: string): string[] {
  const segments: string[] = []
  let current = ""
  let quote: false | '"' | "'" = false

  const flush = () => {
    const trimmed = current.trim()
    if (trimmed.length > 0) segments.push(trimmed)
    current = ""
  }

  for (const ch of command) {
    if (quote) {
      current += ch
      if (ch === quote) quote = false
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      current += ch
      continue
    }
    if (ch === ";" || ch === "&" || ch === "|" || ch === "\n" || ch === "\r") {
      flush()
      continue
    }
    current += ch
  }
  flush()
  return segments
}

const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/

function stripEnvPrefix(tokens: string[]): string {
  for (const token of tokens) {
    if (!ENV_ASSIGNMENT.test(token)) return token
  }
  return ""
}

function notAllowed(word: string): string {
  return `'${word}' is not in the allow-list of outer commands this gate can verify`
}

export function checkPushCommand(command: string): string | null {
  if (command.trim().length === 0) return null

  const allowList = loadUserAllowList()
  if (!allowList.ok) return allowList.reason

  const effective = new Set(SAFE_OUTER_COMMANDS)
  for (const extra of allowList.extra) effective.add(extra)

  for (const segment of splitSegments(command)) {
    const args = parseArgs(segment)
    const word = stripEnvPrefix(args)
    if (word.length === 0) continue

    if (word === "git") {
      const pushIdx = args.indexOf("push")
      if (pushIdx < 0) continue

      const pushArgs = args.slice(pushIdx)
      if (pushArgs.includes("--dry-run") || pushArgs.includes("-n")) continue

      const reason = isProtectedPush(pushArgs)
      if (reason) return reason
      continue
    }

    if (effective.has(word)) continue

    return notAllowed(word)
  }

  return null
}

export const BlockMasterPush: Plugin = {
  id: "block-master-push",
  setup: async (ctx) => {
    console.log(formatStatus())

    const reg = await ctx.tool.hook(
      "execute.before",
      async (event) => {
        if (event.tool !== "bash") return
        const input = event.input
        if (typeof input !== "object" || input === null) return
        const cmd = (input as { command?: unknown }).command
        if (typeof cmd !== "string") return

        const trimmed = cmd.trim()
        if (trimmed === "block-master-push status" || trimmed === "__bmp_status__") {
          throw new ToolError({ message: formatStatus() })
        }

        if (isDisabled()) return

        const reason = checkPushCommand(cmd)
        if (reason) {
          throw new ToolError({ message: blockedPushMessage(reason) })
        }
      }
    )

    return async () => {
      await reg.dispose()
    }
  },
}

export default BlockMasterPush
