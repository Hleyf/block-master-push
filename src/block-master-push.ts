import type { Plugin } from "@opencode/plugin/promise/plugin"
import { Error as ToolError } from "@opencode/plugin/promise/tool"
import {
  blockedPushMessage,
  checkPushCommand,
  formatStatus,
  getPluginStatus,
  isDisabled,
} from "./config.ts"

export { isProtectedPush, parseArgs } from "./policy.ts"
export { checkPushCommand, getPluginStatus }

const STATUS_COMMANDS = new Set(["block-master-push status", "__bmp_status__"])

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

        if (STATUS_COMMANDS.has(cmd.trim())) {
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
