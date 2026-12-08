import { after, before, test, type TestContext } from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import {
  createEventBus,
  discoverAndLoadExtensions,
  ExtensionRunner,
  ModelRegistry,
  ModelRuntime,
  SessionManager,
  type ExtensionUIContext,
  type LoadExtensionsResult,
  type ToolCallEvent,
} from "@earendil-works/pi-coding-agent"
import openCodePlugin from "../src/block-master-push.ts"

// ---------------------------------------------------------------------------
// Public-host harness
//
// The Pi adapter is exercised through the package's own public loader and
// event runner: no model call, no tool execution, no private import. Each
// test gets an isolated cwd/agent directory and a nonexistent config override
// so no test can read the developer's real config.
// ---------------------------------------------------------------------------

const EXTENSION_FILE = fileURLToPath(new URL("../src/pi-extension.ts", import.meta.url))
const POLICY_FILE = fileURLToPath(new URL("../src/policy.ts", import.meta.url))
const STATUS_KEY = "block-master-push"

const ACTIVE_STATUS =
  /^\[block-master-push: ACTIVE\] v\d+\.\d+\.\d+ @ [0-9a-f]{7,} — pushes to master\/main are blocked$/
const INACTIVE_STATUS =
  /^\[block-master-push: INACTIVE\] v\d+\.\d+\.\d+ @ [0-9a-f]{7,} \(BLOCK_MASTER_PUSH_DISABLED=1\) — pushes to master\/main are NOT blocked$/
const BLOCKED_MASTER =
  "Push to master/main blocked: destination ref 'master' is protected. " +
  "Use a feature branch and open a PR instead."

let sharedDir: string
let sharedRegistry: ModelRegistry

before(async () => {
  sharedDir = mkdtempSync(join(tmpdir(), "bmp-pi-registry-"))
  const runtime = await ModelRuntime.create({
    authPath: join(sharedDir, "empty-store.json"),
    modelsPath: null,
    refreshOnCreate: false,
  })
  sharedRegistry = new ModelRegistry(runtime)
})

after(() => {
  rmSync(sharedDir, { recursive: true, force: true })
})

interface StatusWrite {
  key: string
  text: string | undefined
}

interface UiDouble {
  statuses: StatusWrite[]
  notifications: Array<{ message: string; type: string | undefined }>
  context: ExtensionUIContext
}

function createUiDouble(): UiDouble {
  const statuses: StatusWrite[] = []
  const notifications: Array<{ message: string; type: string | undefined }> = []
  const double = {
    setStatus(key: string, text: string | undefined) {
      statuses.push({ key, text })
    },
    notify(message: string, type?: string) {
      notifications.push({ message, type })
    },
  }
  // Only the two UI boundary methods this adapter uses are doubled; the host
  // contract itself is enforced by tsc against ExtensionUIContext.
  return { statuses, notifications, context: double as unknown as ExtensionUIContext }
}

interface PiHost {
  loaded: LoadExtensionsResult
  runner: ExtensionRunner
  ui: UiDouble
}

function restoreEnv(t: TestContext, overrides: Record<string, string | undefined>): void {
  const saved = new Map<string, string | undefined>()
  for (const [key, value] of Object.entries(overrides)) {
    saved.set(key, process.env[key])
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  t.after(() => {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
}

async function createHost(t: TestContext): Promise<PiHost> {
  const dir = mkdtempSync(join(tmpdir(), "bmp-pi-host-"))
  const cwd = join(dir, "workspace")
  const agentDir = join(dir, "agent")
  const configPath = join(dir, "missing-config.json")
  mkdirSync(cwd, { recursive: true })
  mkdirSync(agentDir, { recursive: true })
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  restoreEnv(t, {
    BLOCK_MASTER_PUSH_CONFIG: configPath,
    BLOCK_MASTER_PUSH_DISABLED: undefined,
  })

  const loaded = await discoverAndLoadExtensions(
    [EXTENSION_FILE],
    cwd,
    agentDir,
    createEventBus()
  )
  assert.deepEqual(loaded.errors, [], "the Pi loader must load the adapter without errors")
  assert.equal(loaded.extensions.length, 1)
  const runner = new ExtensionRunner(
    loaded.extensions,
    loaded.runtime,
    cwd,
    SessionManager.inMemory(cwd),
    sharedRegistry
  )
  const ui = createUiDouble()
  runner.setUIContext(ui.context, "tui")
  return { loaded, runner, ui }
}

function bashEvent(command: string): ToolCallEvent {
  return { type: "tool_call", toolName: "bash", toolCallId: "call-bash", input: { command } }
}

// ---------------------------------------------------------------------------
// Load and registration
// ---------------------------------------------------------------------------

test("loads through the public Pi loader with one bash gate and one command", async (t) => {
  const host = await createHost(t)
  assert.deepEqual(host.loaded.errors, [])
  assert.equal(host.loaded.extensions.length, 1)
  const registered = host.loaded.extensions[0].handlers.get("tool_call")
  assert.equal(registered?.length, 1, "exactly one tool_call handler is registered")
  assert.ok(host.runner.getCommand("block-master-push"), "/block-master-push is registered")
})

// ---------------------------------------------------------------------------
// Gate decisions through ExtensionRunner.emitToolCall
// ---------------------------------------------------------------------------

test("blocks a protected push through the real tool_call event", async (t) => {
  const host = await createHost(t)
  const result = await host.runner.emitToolCall(bashEvent("git push origin master"))
  assert.deepEqual(result, { block: true, reason: BLOCKED_MASTER })
})

test("blocks a main push and an override push", async (t) => {
  const host = await createHost(t)
  const main = await host.runner.emitToolCall(bashEvent("git push origin main"))
  assert.deepEqual(main, {
    block: true,
    reason: BLOCKED_MASTER.replace("'master'", "'main'"),
  })
  const override = await host.runner.emitToolCall(bashEvent("git push origin feature:master"))
  assert.deepEqual(override, { block: true, reason: BLOCKED_MASTER })
})

test("permits a feature push", async (t) => {
  const host = await createHost(t)
  assert.equal(await host.runner.emitToolCall(bashEvent("git push origin feature")), undefined)
})

test("permits a non-push command", async (t) => {
  const host = await createHost(t)
  assert.equal(await host.runner.emitToolCall(bashEvent("git status")), undefined)
})

test("ignores non-bash tool calls", async (t) => {
  const host = await createHost(t)
  const event: ToolCallEvent = {
    type: "tool_call",
    toolName: "read",
    toolCallId: "call-read",
    input: { path: "README.md" },
  }
  assert.equal(await host.runner.emitToolCall(event), undefined)
})

test("ignores an empty bash command", async (t) => {
  const host = await createHost(t)
  assert.equal(await host.runner.emitToolCall(bashEvent("   ")), undefined)
})

test("does not block a protected push when disabled", async (t) => {
  const host = await createHost(t)
  restoreEnv(t, { BLOCK_MASTER_PUSH_DISABLED: "1" })
  assert.equal(await host.runner.emitToolCall(bashEvent("git push origin master")), undefined)
})

// ---------------------------------------------------------------------------
// Status reporting
// ---------------------------------------------------------------------------

test("reports ACTIVE in the Pi status bar on session_start", async (t) => {
  const host = await createHost(t)
  await host.runner.emit({ type: "session_start", reason: "startup" })
  assert.equal(host.ui.statuses.length, 1)
  const write = host.ui.statuses[0]
  assert.equal(write.key, STATUS_KEY)
  assert.match(write.text ?? "", ACTIVE_STATUS)
})

test("reports INACTIVE in the Pi status bar when disabled", async (t) => {
  const host = await createHost(t)
  restoreEnv(t, { BLOCK_MASTER_PUSH_DISABLED: "1" })
  await host.runner.emit({ type: "session_start", reason: "startup" })
  const write = host.ui.statuses.at(-1)
  assert.equal(write?.key, STATUS_KEY)
  assert.match(write?.text ?? "", INACTIVE_STATUS)
})

test("clears the Pi status bar on session_shutdown", async (t) => {
  const host = await createHost(t)
  await host.runner.emit({ type: "session_start", reason: "startup" })
  await host.runner.emit({ type: "session_shutdown", reason: "quit" })
  const write = host.ui.statuses.at(-1)
  assert.deepEqual(write, { key: STATUS_KEY, text: undefined })
})

test("/block-master-push reports the active status", async (t) => {
  const host = await createHost(t)
  const command = host.runner.getCommand("block-master-push")
  assert.ok(command)
  await command.handler("", host.runner.createCommandContext())
  const notification = host.ui.notifications.at(-1)
  assert.equal(notification?.type, "info")
  assert.match(notification?.message ?? "", ACTIVE_STATUS)
})

test("/block-master-push reports the disabled status", async (t) => {
  const host = await createHost(t)
  restoreEnv(t, { BLOCK_MASTER_PUSH_DISABLED: "1" })
  const command = host.runner.getCommand("block-master-push")
  assert.ok(command)
  await command.handler("", host.runner.createCommandContext())
  assert.match(host.ui.notifications.at(-1)?.message ?? "", INACTIVE_STATUS)
})

// ---------------------------------------------------------------------------
// Reload
// ---------------------------------------------------------------------------

test("a reload registers the gate once and restores one active status", async (t) => {
  const first = await createHost(t)
  await first.runner.emit({ type: "session_start", reason: "startup" })
  await first.runner.emit({ type: "session_shutdown", reason: "reload" })

  const reloaded = await createHost(t)
  assert.deepEqual(reloaded.loaded.errors, [])
  assert.equal(reloaded.loaded.extensions[0].handlers.get("tool_call")?.length, 1)
  await reloaded.runner.emit({ type: "session_start", reason: "reload" })

  const activeWrites = reloaded.ui.statuses.filter((write) => write.text !== undefined)
  assert.equal(activeWrites.length, 1)
  assert.match(activeWrites[0].text ?? "", ACTIVE_STATUS)
})

// ---------------------------------------------------------------------------
// Adapter parity (PRESERVE): both hosts reach the same policy decision
// ---------------------------------------------------------------------------

async function captureOpenCodeHook(): Promise<(event: { tool: string; input?: unknown }) => Promise<void>> {
  let captured: ((event: { tool: string; input?: unknown }) => Promise<void>) | undefined
  const mockCtx = {
    tool: {
      hook: async (_name: string, cb: typeof captured) => {
        captured = cb
        return { dispose: async () => {} }
      },
    },
  }
  const originalLog = console.log
  console.log = () => {}
  try {
    await openCodePlugin.setup(mockCtx as never)
  } finally {
    console.log = originalLog
  }
  assert.ok(captured, "OpenCode execute.before hook is registered")
  return captured
}

function openCodeDecision(hook: (event: { tool: string; input?: unknown }) => Promise<void>, command: string): Promise<string | null> {
  return hook({ tool: "bash", input: { command } }).then(
    () => null,
    (error: unknown) => (error instanceof Error ? error.message : String(error))
  )
}

test("OpenCode and Pi adapters reach the same decision and message", async (t) => {
  const hook = await captureOpenCodeHook()
  const host = await createHost(t)
  const commands = [
    "git push origin master",
    "git push origin main",
    "git push origin feature:master",
    "git push origin feature",
    "git status",
    `bash -c "git push origin master"`,
  ]
  for (const command of commands) {
    const openCodeMessage = await openCodeDecision(hook, command)
    const piResult = await host.runner.emitToolCall(bashEvent(command))
    assert.equal(
      piResult?.block === true,
      openCodeMessage !== null,
      `adapters disagree about blocking: ${command}`
    )
    if (openCodeMessage !== null) {
      assert.equal(piResult?.reason, openCodeMessage, `adapters disagree about the message: ${command}`)
    }
  }
})

// ---------------------------------------------------------------------------
// Structural: the shared policy stays host-independent
// ---------------------------------------------------------------------------

test("policy module has no imports, so it cannot depend on a host", () => {
  const source = readFileSync(POLICY_FILE, "utf8")
  assert.doesNotMatch(source, /^\s*import\b/m)
})
