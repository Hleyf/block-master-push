/**
 * Native Pi adapter.
 *
 * Thin by design: Pi's `tool_call` gate and status reporting call the same
 * shared config/policy path as the OpenCode adapter. No model calls, no tool
 * execution, and no second copy of the policy live here.
 */

import { isToolCallEventType, type ExtensionAPI } from "@earendil-works/pi-coding-agent"
import {
  blockedPushMessage,
  checkPushCommand,
  formatStatus,
  getPluginStatus,
  isDisabled,
} from "./config.ts"

const STATUS_KEY = "block-master-push"

export default function blockMasterPush(pi: ExtensionAPI): void {
  pi.on("session_start", (_event, ctx) => {
    ctx.ui.setStatus(STATUS_KEY, formatStatus(getPluginStatus()))
  })

  pi.on("session_shutdown", (_event, ctx) => {
    ctx.ui.setStatus(STATUS_KEY, undefined)
  })

  pi.on("tool_call", (event) => {
    // Direct `event.toolName === "bash"` narrowing cannot work because custom
    // tool calls carry `toolName: string`; use the host's own type guard.
    if (!isToolCallEventType("bash", event)) return
    if (isDisabled()) return

    const reason = checkPushCommand(event.input.command)
    if (reason) return { block: true, reason: blockedPushMessage(reason) }
    return
  })

  pi.registerCommand(STATUS_KEY, {
    description: "Report whether pushes to master/main are blocked",
    handler: async (_args, ctx) => {
      ctx.ui.notify(formatStatus(getPluginStatus()), "info")
    },
  })
}
