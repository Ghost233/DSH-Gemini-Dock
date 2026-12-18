import { execFile } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { constants as fsConstants, existsSync, realpathSync } from 'node:fs'
import { access, chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path'

export const DEFAULT_SERVER_NAME = 'gemini-dock'
export const MIN_TOOL_CALL_TIMEOUT_MS = 190_000
export const DEFAULT_TOOL_CALL_TIMEOUT_MS = 240_000
export const MAX_TIMER_DELAY_MS = 2_147_483_647
export const DEFAULT_PREPARE_POOL_COUNT = 2
export const DEFAULT_MANAGEMENT_TIMEOUT_MS = 30_000
export const DEFAULT_COMPILE_TIMEOUT_MS = 120_000
export const PREPARE_POOL_MIN_TIMEOUT_MS = 180_000
export const PREPARE_POOL_PER_SLOT_TIMEOUT_MS = 60_000
export const REQUIRED_PLATFORM = 'darwin'
export const REQUIRED_ARCH = 'arm64'
export const STANDARD_PATH_ENTRIES = Object.freeze([
  '/opt/homebrew/bin',
  '/usr/local/bin',
  '/usr/bin',
  '/bin',
])
export const STATION_APP_PATH = '/Applications/Ghost DSH Station.app'
export const GEMINI_APP_PATH = '/Applications/Gemini.app'
export const ACCESSIBILITY_SETTINGS_URL =
  'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility'

const INVALID_MCP_NAME_CHARS = /[^A-Za-z0-9_-]/g
const MAX_PUBLIC_MCP_NAME_LENGTH = 64
const MCP_NAME_HASH_LENGTH = 12
const MAX_EXEC_BUFFER = 10 * 1024 * 1024
const HOMEBREW_PYTHON = '/opt/homebrew/bin/python3'
const SYSTEM_PYTHON = '/usr/bin/python3'

export function expandHomePath(value, homeDir = homedir()) {
  if (value === '~') return homeDir
  if (value.startsWith('~/') || value.startsWith('~\\')) return join(homeDir, value.slice(2))
  return value
}

export function publicMcpToolName(serverName, rawName) {
  const joined = `mcp__${serverName}__${rawName}`
  const normalized = joined.replace(INVALID_MCP_NAME_CHARS, '_')
  if (normalized === joined && normalized.length <= MAX_PUBLIC_MCP_NAME_LENGTH) return normalized
  const hash = createHash('sha256')
    .update(`${serverName}\0${rawName}`)
    .digest('hex')
    .slice(0, MCP_NAME_HASH_LENGTH)
  return `${normalized.slice(0, MAX_PUBLIC_MCP_NAME_LENGTH - MCP_NAME_HASH_LENGTH - 1)}_${hash}`
}

export function resolvePythonBin(configured, { existsSyncFn = existsSync, homeDir = homedir() } = {}) {
  if (configured !== undefined && configured !== null) {
    if (typeof configured !== 'string') throw new TypeError('pythonBin must be a string')
    const trimmed = configured.trim()
    if (trimmed.length > 0) return expandHomePath(trimmed, homeDir)
  }
  return existsSyncFn(HOMEBREW_PYTHON) ? HOMEBREW_PYTHON : SYSTEM_PYTHON
}

function normalizeOptionalString(value, fieldName) {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw new TypeError(`${fieldName} must be a string`)
  return value.trim()
}

export function resolveConfig(raw = {}, { dshHome, packageRoot, homeDir = homedir(), existsSyncFn = existsSync } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new TypeError('dsh-gemini-dock config must be an object')
  }
  if (typeof dshHome !== 'string' || !dshHome.trim()) {
    throw new Error('dshHome is required')
  }
  if (typeof packageRoot !== 'string' || !packageRoot.trim()) {
    throw new Error('packageRoot is required')
  }

  const resolvedDshHome = resolve(expandHomePath(dshHome.trim(), homeDir))
  const resolvedPkgRoot = resolve(packageRoot)

  const serverNameRaw = normalizeOptionalString(raw.serverName, 'serverName')
  const serverName = serverNameRaw || DEFAULT_SERVER_NAME

  const stateDirRaw = normalizeOptionalString(raw.stateDir, 'stateDir')
  const stateDir = stateDirRaw
    ? resolve(expandHomePath(stateDirRaw, homeDir))
    : join(resolvedDshHome, 'state', 'dsh-gemini-dock')

  const pythonBin = resolvePythonBin(raw.pythonBin, { existsSyncFn, homeDir })
  const defaultModel = normalizeOptionalString(raw.defaultModel, 'defaultModel')

  let parentRoots = []
  if (raw.parentRoots !== undefined && raw.parentRoots !== null) {
    if (!Array.isArray(raw.parentRoots)) throw new TypeError('parentRoots must be an array of strings')
    parentRoots = raw.parentRoots
      .map((item, idx) => {
        if (typeof item !== 'string') throw new TypeError(`parentRoots[${idx}] must be a string`)
        return item.trim()
      })
      .filter(Boolean)
      .map((item) => resolve(expandHomePath(item, homeDir)))
  }

  const autoRestart = raw.autoRestart === undefined ? false : raw.autoRestart
  if (typeof autoRestart !== 'boolean') {
    throw new TypeError('autoRestart must be a boolean')
  }

  const toolCallTimeoutMs = raw.toolCallTimeoutMs === undefined ? DEFAULT_TOOL_CALL_TIMEOUT_MS : raw.toolCallTimeoutMs
  if (typeof toolCallTimeoutMs !== 'number' || !Number.isFinite(toolCallTimeoutMs)) {
    throw new TypeError('toolCallTimeoutMs must be a finite number')
  }
  if (toolCallTimeoutMs < MIN_TOOL_CALL_TIMEOUT_MS) {
    throw new RangeError(
      `toolCallTimeoutMs must be >= ${MIN_TOOL_CALL_TIMEOUT_MS} ms (got ${toolCallTimeoutMs}); ` +
      'upstream mcp_server.py waits up to 165s synchronously'
    )
  }
  if (toolCallTimeoutMs > MAX_TIMER_DELAY_MS) {
    throw new RangeError(`toolCallTimeoutMs must be <= ${MAX_TIMER_DELAY_MS} ms (got ${toolCallTimeoutMs})`)
  }

  const toolLoading = raw.toolLoading === undefined ? 'eager' : raw.toolLoading
  if (toolLoading !== 'eager' && toolLoading !== 'on-demand') {
    throw new RangeError(`toolLoading must be "eager" or "on-demand" (got ${JSON.stringify(toolLoading)})`)
  }

  const vendorDir = join(resolvedPkgRoot, 'vendor', 'geminidock')
  const dataDir = join(resolvedDshHome, 'data', 'dsh-gemini-dock')

  return {
    serverName,
    pythonBin,
    defaultModel,
    parentRoots,
    autoRestart,
    toolCallTimeoutMs: Math.trunc(toolCallTimeoutMs),
    toolLoading,
    paths: {
      vendorDir,
      mcpServerPath: join(vendorDir, 'mcp_server.py'),
      cliBin: join(vendorDir, 'gemini-app-run'),
      helperSrc: join(vendorDir, 'ax_helper.swift'),
      dataDir,
      helperBin: join(dataDir, 'gemini-ax-helper'),
      helperShaPath: join(dataDir, 'ax_helper.sha256'),
      stateDir,
    },
  }
}

export function mergePath(pythonBin, basePath = '') {
  const ordered = []
  const seen = new Set()
  const add = (entry) => {
    if (!entry || seen.has(entry)) return
    seen.add(entry)
    ordered.push(entry)
  }

  if (typeof pythonBin === 'string' && isAbsolute(pythonBin)) {
    add(dirname(pythonBin))
  }
  for (const part of String(basePath ?? '').split(':')) {
    add(part)
  }
  for (const standard of STANDARD_PATH_ENTRIES) {
    add(standard)
  }
  return ordered.join(':')
}

export function buildMcpEnv(config, baseEnv = process.env) {
  const env = {
    GEMINI_APP_RUN_HELPER_BIN: config.paths.helperBin,
    GEMINI_APP_RUN_STATE_DIR: config.paths.stateDir,
    GEMINI_APP_RUN_BIN: config.paths.cliBin,
    PATH: mergePath(config.pythonBin, baseEnv?.PATH),
  }
  if (config.defaultModel) {
    env.GEMINI_APP_DEFAULT_MODEL = config.defaultModel
  }
  if (config.parentRoots.length > 0) {
    env.GEMINI_APP_RUN_PARENT_ROOTS = config.parentRoots.join(':')
  }
  if (config.autoRestart === true) {
    env.GEMINI_APP_RUN_ENABLE_AUTO_RESTART = '1'
  }
  return env
}

export function buildExecEnv(config, baseEnv = process.env) {
  const env = { ...baseEnv, ...buildMcpEnv(config, baseEnv) }
  if (config.autoRestart !== true) {
    delete env.GEMINI_APP_RUN_ENABLE_AUTO_RESTART
  }
  return env
}

export function buildMcpRegistration(config, baseEnv = process.env) {
  return {
    transport: 'stdio',
    command: config.pythonBin,
    args: [config.paths.mcpServerPath],
    env: buildMcpEnv(config, baseEnv),
    toolCallTimeoutMs: config.toolCallTimeoutMs,
    toolLoading: config.toolLoading,
  }
}

export function execFileCaptured(command, args, { env, timeoutMs, signal, maxBuffer = MAX_EXEC_BUFFER } = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    execFile(
      command,
      args,
      { env, timeout: timeoutMs, signal, maxBuffer, encoding: 'utf8' },
      (error, stdout, stderr) => {
        if (!error) {
          resolvePromise({ exitCode: 0, stdout: stdout ?? '', stderr: stderr ?? '', timedOut: false, signalName: null })
          return
        }
        if (signal?.aborted || error.name === 'AbortError') {
          rejectPromise(error)
          return
        }
        if (typeof error.code === 'number') {
          resolvePromise({
            exitCode: error.code,
            stdout: stdout ?? '',
            stderr: stderr ?? '',
            timedOut: false,
            signalName: error.signal ?? null,
          })
          return
        }
        if (error.killed || error.signal) {
          resolvePromise({
            exitCode: null,
            stdout: stdout ?? '',
            stderr: stderr ?? '',
            timedOut: Boolean(timeoutMs && error.killed),
            signalName: error.signal ?? null,
          })
          return
        }
        rejectPromise(error)
      }
    )
  })
}

async function isExecutable(filePath) {
  try {
    await access(filePath, fsConstants.X_OK)
    return true
  } catch {
    return false
  }
}

async function readTrimmedIfExists(filePath) {
  try {
    return (await readFile(filePath, 'utf8')).trim()
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
}

export async function ensureHelperBinary({
  helperSrc,
  helperBin,
  helperShaPath,
  platform = process.platform,
  arch = process.arch,
  swiftcBin = '/usr/bin/swiftc',
  lipoBin = '/usr/bin/lipo',
  execFn = execFileCaptured,
  existsSyncFn = existsSync,
  compileTimeoutMs = DEFAULT_COMPILE_TIMEOUT_MS,
  signal,
  env = process.env,
}) {
  if (platform !== REQUIRED_PLATFORM || arch !== REQUIRED_ARCH) {
    throw new Error(
      `dsh-gemini-dock requires macOS ${REQUIRED_ARCH} (${REQUIRED_PLATFORM}/${REQUIRED_ARCH}), ` +
      `but detected ${platform}/${arch}.`
    )
  }

  let sourceBytes
  try {
    sourceBytes = await readFile(helperSrc)
  } catch (error) {
    if (error?.code === 'ENOENT') {
      throw new Error(`Missing helper source file: ${helperSrc}`)
    }
    throw error
  }
  const sha256 = createHash('sha256').update(sourceBytes).digest('hex')

  let rebuildReason = null
  if (!(await isExecutable(helperBin))) {
    rebuildReason = 'missing'
  } else {
    const recordedSha = await readTrimmedIfExists(helperShaPath)
    if (recordedSha !== sha256) {
      rebuildReason = 'sha-mismatch'
    } else {
      try {
        const lipoResult = await execFn(lipoBin, ['-archs', helperBin], {
          env,
          timeoutMs: 10_000,
          signal,
        })
        const archs = lipoResult.stdout.trim().split(/\s+/).filter(Boolean)
        if (lipoResult.exitCode !== 0 || !archs.includes(arch)) {
          rebuildReason = 'arch-mismatch'
        }
      } catch (error) {
        if (signal?.aborted || error?.name === 'AbortError') throw error
        rebuildReason = 'arch-mismatch'
      }
    }
  }

  if (rebuildReason === null) {
    return { helperBin, sha256, compiled: false, reason: 'up-to-date' }
  }

  if (isAbsolute(swiftcBin) && !existsSyncFn(swiftcBin)) {
    throw new Error(
      `swiftc not found at ${swiftcBin}; install Xcode Command Line Tools with: xcode-select --install`
    )
  }

  const dataDir = dirname(helperBin)
  await mkdir(dataDir, { recursive: true })
  const suffix = `${process.pid}.${randomBytes(4).toString('hex')}`
  const tmpBin = join(dataDir, `.gemini-ax-helper.tmp.${suffix}`)
  const tmpSha = join(dirname(helperShaPath), `.ax_helper.sha256.tmp.${suffix}`)

  try {
    let compileResult
    try {
      compileResult = await execFn(
        swiftcBin,
        ['-O', '-framework', 'Cocoa', '-framework', 'ApplicationServices', helperSrc, '-o', tmpBin],
        { env, timeoutMs: compileTimeoutMs, signal }
      )
    } catch (error) {
      if (error?.code === 'ENOENT') {
        throw new Error(
          `swiftc not found (${swiftcBin}); install Xcode Command Line Tools with: xcode-select --install`
        )
      }
      throw error
    }

    if (compileResult.exitCode !== 0) {
      const detail = (compileResult.stderr || compileResult.stdout || '').trim()
      const hint = /xcode-select|command line developer tools|no developer tools/i.test(detail)
        ? ' Run `xcode-select --install` first.'
        : ''
      const status = compileResult.timedOut
        ? `timed out after ${compileTimeoutMs} ms`
        : `exit ${compileResult.exitCode ?? compileResult.signalName ?? 'unknown'}`
      throw new Error(
        `Failed to compile gemini-ax-helper (${status}).${hint}${detail ? `\n${detail}` : ''}`
      )
    }

    await chmod(tmpBin, 0o755)
    await rename(tmpBin, helperBin)
    await mkdir(dirname(helperShaPath), { recursive: true })
    await writeFile(tmpSha, `${sha256}\n`, 'utf8')
    await rename(tmpSha, helperShaPath)
  } catch (error) {
    await rm(tmpBin, { force: true }).catch(() => {})
    await rm(tmpSha, { force: true }).catch(() => {})
    throw error
  }

  return { helperBin, sha256, compiled: true, reason: rebuildReason }
}

function raceWithSignal(promise, signal) {
  if (!signal) return promise
  if (signal.aborted) {
    return Promise.reject(signal.reason ?? Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }))
  }
  return new Promise((resolvePromise, rejectPromise) => {
    const onAbort = () => {
      rejectPromise(signal.reason ?? Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolvePromise(value)
      },
      (error) => {
        signal.removeEventListener('abort', onAbort)
        rejectPromise(error)
      }
    )
  })
}

export function createHelperEnsurer({ shutdownSignal, ensureFn = ensureHelperBinary, ...options }) {
  let inFlight = null
  return (callerSignal) => {
    if (callerSignal?.aborted) {
      return Promise.reject(
        callerSignal.reason ?? Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })
      )
    }
    if (!inFlight) {
      let run
      try {
        run = Promise.resolve(ensureFn({ ...options, signal: shutdownSignal }))
      } catch (error) {
        run = Promise.reject(error)
      }
      inFlight = run
      const clear = () => {
        if (inFlight === run) inFlight = null
      }
      run.then(clear, clear)
    }
    return raceWithSignal(inFlight, callerSignal)
  }
}

export function resolveTargetDir(args, exec, homeDir = homedir()) {
  const given = args?.dir
  if (given !== undefined && given !== null) {
    if (typeof given !== 'string') throw new TypeError('dir must be a string')
    const trimmed = given.trim()
    if (trimmed.length > 0) return expandHomePath(trimmed, homeDir)
  }
  const sessionCwd = exec?.agent?.session?.header?.cwd
  if (typeof sessionCwd === 'string' && sessionCwd.trim().length > 0) {
    return sessionCwd.trim()
  }
  throw new Error('Missing required "dir" argument and no active session workspace cwd is available')
}

export function buildManagementCommand(toolName, args = {}, config, exec, homeDir = homedir()) {
  const input = args && typeof args === 'object' ? args : {}
  switch (toolName) {
    case 'gemini_dock_check':
      return {
        command: config.paths.helperBin,
        args: ['check'],
        timeoutMs: DEFAULT_MANAGEMENT_TIMEOUT_MS,
      }
    case 'gemini_dock_resolve_mount': {
      const dir = resolveTargetDir(input, exec, homeDir)
      return {
        command: config.pythonBin,
        args: [config.paths.cliBin, 'resolve-mount', '--dir', dir, '--json'],
        timeoutMs: DEFAULT_MANAGEMENT_TIMEOUT_MS,
        dir,
      }
    }
    case 'gemini_dock_pool_status':
      return {
        command: config.pythonBin,
        args: [config.paths.cliBin, 'pool-status'],
        timeoutMs: DEFAULT_MANAGEMENT_TIMEOUT_MS,
      }
    case 'gemini_dock_prepare_pool': {
      const dir = resolveTargetDir(input, exec, homeDir)
      const count = input.count === undefined ? DEFAULT_PREPARE_POOL_COUNT : input.count
      if (typeof count !== 'number' || !Number.isInteger(count) || count < 1) {
        throw new RangeError(`count must be a positive integer (got ${JSON.stringify(count)})`)
      }
      return {
        command: config.pythonBin,
        args: [config.paths.cliBin, 'prepare-pool', '--dir', dir, '--count', String(count)],
        timeoutMs: Math.max(PREPARE_POOL_MIN_TIMEOUT_MS, count * PREPARE_POOL_PER_SLOT_TIMEOUT_MS),
        dir,
        count,
      }
    }
    default:
      throw new Error(`Unknown management tool: ${toolName}`)
  }
}

export function tccAccessibilityHint(helperBin) {
  return (
    '缺少 macOS 辅助功能权限（退出码 10）。请打开“系统设置 → 隐私与安全性 → 辅助功能”，' +
    `勾选 ${STATION_APP_PATH} 与 ${helperBin}。` +
    '两者均为 ad-hoc 签名：若刚刚更新过 Station 或重新编译过 helper，请先点 - 移除再点 + 重新添加。'
  )
}

function parseJsonObject(text) {
  const trimmed = String(text ?? '').trim()
  if (!trimmed) return null
  try {
    const parsed = JSON.parse(trimmed)
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    const lines = trimmed.split(/\r?\n/)
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const line = lines[i].trim()
      if (!line.startsWith('{')) continue
      try {
        const parsed = JSON.parse(line)
        if (parsed && typeof parsed === 'object') return parsed
      } catch {
        continue
      }
    }
    return null
  }
}

function baseDiagnostics(config, helperInfo = null) {
  return {
    helperBin: config.paths.helperBin,
    helperSha256: helperInfo?.sha256 ?? null,
    helperCompiled: helperInfo?.compiled ?? false,
    helperBuildReason: helperInfo?.reason ?? null,
    stateDir: config.paths.stateDir,
    mcpServerName: config.serverName,
    pythonBin: config.pythonBin,
    autoRestart: config.autoRestart,
  }
}

export function formatCheckResult({ exitCode, stdout, stderr, timedOut, helperInfo, config }) {
  const parsed = parseJsonObject(stdout)
  const result = {
    ok: !timedOut && exitCode === 0 && parsed?.ok === true,
    exitCode,
    diagnostics: baseDiagnostics(config, helperInfo),
  }
  if (parsed) result.helper = parsed
  else if (stdout?.trim()) result.stdout = stdout.trim()
  if (stderr?.trim()) result.stderr = stderr.trim()
  if (timedOut) result.timedOut = true
  if (exitCode === 10) result.hint = tccAccessibilityHint(config.paths.helperBin)
  return result
}

const OPEN_OBJECT_OUTPUT = Object.freeze({
  schema: Object.freeze({ type: 'object', additionalProperties: true }),
  render(_args, value) {
    return [{ type: 'text', text: JSON.stringify(value, null, 2) }]
  },
})

export function createManagementTools({ config, ensureHelper, execFn = execFileCaptured, baseEnv = process.env, homeDir = homedir() }) {
  const env = () => buildExecEnv(config, baseEnv)

  return [
    {
      name: 'gemini_dock_check',
      description:
        '检查本机 GeminiDock 环境（macOS 辅助功能权限、Gemini.app 运行状态、当前账号与已关联文件夹），' +
        '并附加插件诊断信息（helper 路径、SHA-256、stateDir）。若 helper 尚未编译会自动编译。',
      parameters: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
      output: OPEN_OBJECT_OUTPUT,
      async execute(args, exec) {
        let helperInfo
        try {
          helperInfo = await ensureHelper(exec?.signal)
        } catch (error) {
          if (exec?.signal?.aborted || error?.name === 'AbortError') throw error
          return {
            ok: false,
            exitCode: 15,
            error: error instanceof Error ? error.message : String(error),
            diagnostics: baseDiagnostics(config),
          }
        }
        const spec = buildManagementCommand('gemini_dock_check', args, config, exec, homeDir)
        const run = await execFn(spec.command, spec.args, {
          env: env(),
          timeoutMs: spec.timeoutMs,
          signal: exec?.signal,
        })
        return formatCheckResult({ ...run, helperInfo, config })
      },
    },
    {
      name: 'gemini_dock_resolve_mount',
      description:
        '解析目标项目目录在 Gemini.app 中对应的已关联挂载目录（调用 gemini-app-run resolve-mount --dir <dir> --json）。' +
        '不传 dir 时默认使用当前会话工作目录。',
      parameters: {
        type: 'object',
        properties: {
          dir: { type: 'string', description: '目标项目目录路径；省略时回落到当前会话 cwd。' },
        },
        additionalProperties: false,
      },
      output: OPEN_OBJECT_OUTPUT,
      async execute(args, exec) {
        const spec = buildManagementCommand('gemini_dock_resolve_mount', args, config, exec, homeDir)
        await ensureHelper(exec?.signal)
        const run = await execFn(spec.command, spec.args, {
          env: env(),
          timeoutMs: spec.timeoutMs,
          signal: exec?.signal,
        })
        const parsed = parseJsonObject(run.stdout)
        const result = {
          ok: !run.timedOut && run.exitCode === 0 && parsed?.ok !== false,
          exitCode: run.exitCode,
          dir: spec.dir,
        }
        if (parsed) result.mount = parsed
        else if (run.stdout.trim()) result.stdout = run.stdout.trim()
        if (run.stderr.trim()) result.stderr = run.stderr.trim()
        if (run.timedOut) result.timedOut = true
        if (run.exitCode === 10) result.hint = tccAccessibilityHint(config.paths.helperBin)
        return result
      },
    },
    {
      name: 'gemini_dock_pool_status',
      description: '查看 GeminiDock 会话复用池当前状态（调用 gemini-app-run pool-status，返回文本输出）。',
      parameters: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
      output: OPEN_OBJECT_OUTPUT,
      async execute(args, exec) {
        const spec = buildManagementCommand('gemini_dock_pool_status', args, config, exec, homeDir)
        const run = await execFn(spec.command, spec.args, {
          env: env(),
          timeoutMs: spec.timeoutMs,
          signal: exec?.signal,
        })
        const result = {
          ok: !run.timedOut && run.exitCode === 0,
          exitCode: run.exitCode,
          stateDir: config.paths.stateDir,
          output: run.stdout.trim(),
        }
        if (run.stderr.trim()) result.stderr = run.stderr.trim()
        if (run.timedOut) result.timedOut = true
        return result
      },
    },
    {
      name: 'gemini_dock_prepare_pool',
      description:
        '为已关联父目录预建 Gemini.app 空闲会话槽位（调用 gemini-app-run prepare-pool --dir <dir> --count <N>，默认 count=2）。' +
        '不传 dir 时默认使用当前会话工作目录。注意：建槽时会短暂弹出 Gemini.app 文件夹菜单，仅在首次或无空闲槽位时按需调用。',
      parameters: {
        type: 'object',
        properties: {
          dir: { type: 'string', description: '已关联父目录或目标目录路径；省略时回落到当前会话 cwd。' },
          count: { type: 'integer', minimum: 1, default: DEFAULT_PREPARE_POOL_COUNT, description: '要预建的槽位数量，默认 2。' },
        },
        additionalProperties: false,
      },
      output: OPEN_OBJECT_OUTPUT,
      async execute(args, exec) {
        const spec = buildManagementCommand('gemini_dock_prepare_pool', args, config, exec, homeDir)
        await ensureHelper(exec?.signal)
        const run = await execFn(spec.command, spec.args, {
          env: env(),
          timeoutMs: spec.timeoutMs,
          signal: exec?.signal,
        })
        const result = {
          ok: !run.timedOut && run.exitCode === 0,
          exitCode: run.exitCode,
          dir: spec.dir,
          count: spec.count,
          output: run.stdout.trim(),
        }
        if (run.stderr.trim()) result.stderr = run.stderr.trim()
        if (run.timedOut) result.timedOut = true
        if (run.exitCode === 10) result.hint = tccAccessibilityHint(config.paths.helperBin)
        return result
      },
    },
  ]
}

export function canonicalizeForCompare(dirPath, { realpathFn = realpathSync } = {}) {
  const abs = resolve(dirPath)
  try {
    return realpathFn(abs)
  } catch {
    return abs
  }
}

export function normalizeFolderList(folders, { homeDir = homedir() } = {}) {
  if (!Array.isArray(folders)) return []
  const seen = new Set()
  const result = []
  for (const raw of folders) {
    if (typeof raw !== 'string') continue
    const trimmed = raw.trim()
    if (!trimmed) continue
    const abs = resolve(expandHomePath(trimmed, homeDir))
    if (seen.has(abs)) continue
    seen.add(abs)
    result.push(abs)
  }
  return result.sort((a, b) => a.localeCompare(b))
}

export function sameFolderLists(a, b, options) {
  const left = normalizeFolderList(a, options)
  const right = normalizeFolderList(b, options)
  if (left.length !== right.length) return false
  for (let i = 0; i < left.length; i += 1) {
    if (left[i] !== right[i]) return false
  }
  return true
}

export function matchConnectedFolder(targetDir, connectedFolders, { realpathFn = realpathSync } = {}) {
  if (typeof targetDir !== 'string' || !targetDir.trim() || !Array.isArray(connectedFolders)) {
    return { mode: 'unconnected', mountDir: null }
  }
  const canonicalTarget = canonicalizeForCompare(targetDir.trim(), { realpathFn })
  let best = null
  let bestLen = -1
  for (const rawRoot of connectedFolders) {
    if (typeof rawRoot !== 'string' || !rawRoot.trim()) continue
    const canonicalRoot = canonicalizeForCompare(rawRoot.trim(), { realpathFn })
    if (canonicalTarget === canonicalRoot) {
      return { mode: 'exact', mountDir: rawRoot.trim() }
    }
    const prefix = canonicalRoot.endsWith(sep) ? canonicalRoot : `${canonicalRoot}${sep}`
    if (canonicalTarget.startsWith(prefix) && canonicalRoot.length > bestLen) {
      best = rawRoot.trim()
      bestLen = canonicalRoot.length
    }
  }
  return best ? { mode: 'parent', mountDir: best } : { mode: 'unconnected', mountDir: null }
}

export function classifyWorkspaces(workspaces, connectedFolders, options) {
  if (!Array.isArray(workspaces)) return []
  const seen = new Set()
  const rows = []
  for (const ws of workspaces) {
    if (!ws || typeof ws.path !== 'string') continue
    const trimmed = ws.path.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    const match = matchConnectedFolder(trimmed, connectedFolders, options)
    rows.push({
      path: trimmed,
      title: typeof ws.title === 'string' && ws.title.trim() ? ws.title.trim() : (basename(trimmed) || trimmed),
      mode: match.mode,
      mountDir: match.mountDir,
    })
  }
  return rows
}

export function buildStatusPayload({
  config,
  checkResult,
  poolResult,
  mcpServers = [],
  workspaces = [],
  canSave = false,
  parentRootsOverride,
  checkedAt = new Date().toISOString(),
  platform = process.platform,
  arch = process.arch,
  realpathFn = realpathSync,
}) {
  const helper = checkResult?.helper && typeof checkResult.helper === 'object' ? checkResult.helper : null
  const connected = Array.isArray(helper?.connected_folders)
    ? normalizeFolderList(helper.connected_folders)
    : []
  const configuredParentRoots = normalizeFolderList(
    parentRootsOverride === undefined ? config.parentRoots : parentRootsOverride
  )
  const serverView = Array.isArray(mcpServers)
    ? mcpServers.find((item) => item?.name === config.serverName)
    : undefined

  return {
    checkedAt,
    canSave: Boolean(canSave),
    platform: {
      current: `${platform}/${arch}`,
      supported: platform === REQUIRED_PLATFORM && arch === REQUIRED_ARCH,
    },
    permission: {
      ok: Boolean(checkResult?.ok),
      trusted: helper?.trusted === true,
      exitCode: checkResult?.exitCode ?? null,
      error: checkResult?.error ?? helper?.error ?? null,
      hint: checkResult?.hint ?? null,
      stationAppPath: STATION_APP_PATH,
      helperBin: config.paths.helperBin,
      geminiInstalled: typeof helper?.gemini_installed === 'boolean' ? helper.gemini_installed : null,
      geminiRunning: typeof helper?.gemini_running === 'boolean' ? helper.gemini_running : null,
      activeUserAlias: typeof helper?.active_user_alias === 'string' ? helper.active_user_alias : null,
      screenLocked: typeof helper?.screen_locked === 'boolean' ? helper.screen_locked : null,
      displayAsleep: typeof helper?.display_asleep === 'boolean' ? helper.display_asleep : null,
    },
    mcp: {
      serverName: config.serverName,
      registered: Boolean(serverView),
      configured: Boolean(serverView?.configured),
      state: serverView?.status?.state ?? 'unregistered',
      toolCount: typeof serverView?.status?.toolCount === 'number' ? serverView.status.toolCount : 0,
    },
    diagnostics: checkResult?.diagnostics ?? baseDiagnostics(config),
    folders: {
      readable: Array.isArray(helper?.connected_folders),
      connected,
      configuredParentRoots,
      inSync: Array.isArray(helper?.connected_folders) && sameFolderLists(connected, configuredParentRoots),
      workspaces: classifyWorkspaces(workspaces, connected, { realpathFn }),
    },
    pool: {
      ok: Boolean(poolResult?.ok),
      output: typeof poolResult?.output === 'string' ? poolResult.output : '',
      stderr: typeof poolResult?.stderr === 'string' ? poolResult.stderr : null,
    },
  }
}

export function createMcpToolInterceptor({ serverName, tools, ensureHelper }) {
  const targetTools = new Set([
    publicMcpToolName(serverName, 'dispatch'),
    publicMcpToolName(serverName, 'followup'),
  ])

  return async (exec, next) => {
    if (!targetTools.has(exec?.name)) return next()

    try {
      await ensureHelper(exec.signal)
    } catch (error) {
      if (exec.signal?.aborted || error?.name === 'AbortError') throw error
      const message = error instanceof Error ? error.message : String(error)
      return { isError: true, error: { message }, content: [{ type: 'text', text: `Error: ${message}` }] }
    }

    const args = exec.arguments && typeof exec.arguments === 'object' ? exec.arguments : {}
    const given = args.dir
    const hasDir = given !== undefined && given !== null && (typeof given !== 'string' || given.trim().length > 0)
    const cwd = exec.agent?.session?.header?.cwd
    if (hasDir || typeof cwd !== 'string' || !cwd.trim()) {
      return next()
    }

    const tool = tools?.get?.(exec.name, exec.agent)
    if (!tool) return next()

    try {
      const value = await tool.execute({ ...args, dir: cwd.trim() }, exec)
      return { isError: false, value, content: [] }
    } catch (error) {
      if (exec.signal?.aborted || error?.name === 'AbortError') throw error
      const message = error instanceof Error ? error.message : String(error)
      return { isError: true, error: { message }, content: [{ type: 'text', text: `Error: ${message}` }] }
    }
  }
}
