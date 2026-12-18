import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import z from '@deepseek-ai/schemastery'
import {
  DEFAULT_SERVER_NAME,
  DEFAULT_TOOL_CALL_TIMEOUT_MS,
  MAX_TIMER_DELAY_MS,
  MIN_TOOL_CALL_TIMEOUT_MS,
  buildExecEnv,
  buildMcpRegistration,
  createHelperEnsurer,
  createManagementTools,
  createMcpToolInterceptor,
  resolveConfig,
} from './lib/core.mjs'
import { registerWebRoutes } from './lib/web.mjs'

export const name = 'gemini-dock'
export const inject = ['mcpManager', 'tools']

export const Config = z.object({
  serverName: z.string().default(DEFAULT_SERVER_NAME).description('注册到 DSH MCP Manager 的服务名与工具命名空间。'),
  stateDir: z.string().default('').description('状态目录路径；留空默认使用 <dshHome>/state/dsh-gemini-dock。'),
  pythonBin: z.string().default('').description('Python 可执行文件路径；留空按 /opt/homebrew/bin/python3 → /usr/bin/python3 解析。'),
  defaultModel: z.string().default('').description('默认 Gemini.app 模型名（对应 GEMINI_APP_DEFAULT_MODEL）。'),
  parentRoots: z.array(z.string()).default([]).description('推荐的已关联父目录列表（对应 GEMINI_APP_RUN_PARENT_ROOTS）。'),
  autoRestart: z.boolean().default(false).description('是否允许 geminidock 自动重启 Gemini.app（显式开启 GEMINI_APP_RUN_ENABLE_AUTO_RESTART=1）。'),
  toolCallTimeoutMs: z
    .number()
    .step(1)
    .min(MIN_TOOL_CALL_TIMEOUT_MS)
    .max(MAX_TIMER_DELAY_MS)
    .default(DEFAULT_TOOL_CALL_TIMEOUT_MS)
    .description(`单次 MCP 工具调用超时（毫秒），不得低于 ${MIN_TOOL_CALL_TIMEOUT_MS}。`),
  toolLoading: z.union(['eager', 'on-demand']).default('eager').description('MCP 工具加载模式。'),
})

const PACKAGE_ROOT = dirname(fileURLToPath(import.meta.url))

export function apply(ctx, rawConfig = {}) {
  const config = resolveConfig(rawConfig, {
    dshHome: resolveDshHome(),
    packageRoot: PACKAGE_ROOT,
  })

  const shutdown = new AbortController()
  ctx.effect(() => () => shutdown.abort(), 'gemini-dock.shutdown')

  const ensureHelper = createHelperEnsurer({
    helperSrc: config.paths.helperSrc,
    helperBin: config.paths.helperBin,
    helperShaPath: config.paths.helperShaPath,
    env: buildExecEnv(config),
    shutdownSignal: shutdown.signal,
  })

  const disposeMcp = ctx.mcpManager.register(config.serverName, buildMcpRegistration(config))
  ctx.effect(() => disposeMcp, 'gemini-dock.mcp')

  const managementTools = createManagementTools({ config, ensureHelper })
  const toolsByName = new Map(managementTools.map((tool) => [tool.name, tool]))
  for (const tool of managementTools) {
    ctx.effect(() => ctx.tools.register(tool), `gemini-dock.tool:${tool.name}`)
  }

  registerWebRoutes({ ctx, config, toolsByName })

  ctx.on(
    'tools/execute',
    createMcpToolInterceptor({
      serverName: config.serverName,
      tools: ctx.tools,
      ensureHelper,
    })
  )

  void ensureHelper().then(
    (info) => {
      if (info.compiled) {
        ctx.logger?.info?.(
          `[dsh-gemini-dock] compiled gemini-ax-helper (${info.reason}) -> ${info.helperBin}`
        )
      }
    },
    (error) => {
      if (shutdown.signal.aborted) return
      const message = error instanceof Error ? error.message : String(error)
      ctx.logger?.warn?.(`[dsh-gemini-dock] helper unavailable: ${message}`)
    }
  )
}
