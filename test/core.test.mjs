import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import {
  DEFAULT_TOOL_CALL_TIMEOUT_MS,
  MAX_TIMER_DELAY_MS,
  MIN_TOOL_CALL_TIMEOUT_MS,
  buildExecEnv,
  buildManagementCommand,
  buildMcpEnv,
  buildMcpRegistration,
  createHelperEnsurer,
  createManagementTools,
  createMcpToolInterceptor,
  ensureHelperBinary,
  publicMcpToolName,
  resolveConfig,
  resolveTargetDir,
} from '../lib/core.mjs'

function makeTempDir(prefix = 'dsh-gemini-dock-test-') {
  return mkdtempSync(join(tmpdir(), prefix))
}

describe('resolveConfig', () => {
  it('applies defaults and resolves paths under dshHome and packageRoot', () => {
    const cfg = resolveConfig(
      {},
      {
        dshHome: '/Users/dev/.dsh',
        packageRoot: '/pkg/dsh-gemini-dock',
        homeDir: '/Users/dev',
        existsSyncFn: (p) => p === '/opt/homebrew/bin/python3',
      }
    )

    assert.equal(cfg.serverName, 'gemini-dock')
    assert.equal(cfg.pythonBin, '/opt/homebrew/bin/python3')
    assert.equal(cfg.autoRestart, false)
    assert.equal(cfg.defaultModel, '')
    assert.deepEqual(cfg.parentRoots, [])
    assert.equal(cfg.toolCallTimeoutMs, DEFAULT_TOOL_CALL_TIMEOUT_MS)
    assert.equal(cfg.toolLoading, 'eager')
    assert.equal(cfg.paths.helperBin, '/Users/dev/.dsh/data/dsh-gemini-dock/gemini-ax-helper')
    assert.equal(cfg.paths.helperShaPath, '/Users/dev/.dsh/data/dsh-gemini-dock/ax_helper.sha256')
    assert.equal(cfg.paths.stateDir, '/Users/dev/.dsh/state/dsh-gemini-dock')
    assert.equal(cfg.paths.mcpServerPath, '/pkg/dsh-gemini-dock/vendor/geminidock/mcp_server.py')
    assert.equal(cfg.paths.cliBin, '/pkg/dsh-gemini-dock/vendor/geminidock/gemini-app-run')
    assert.equal(cfg.paths.helperSrc, '/pkg/dsh-gemini-dock/vendor/geminidock/ax_helper.swift')
  })

  it('resolves pythonBin in order: configured -> homebrew -> /usr/bin/python3', () => {
    const base = { dshHome: '/dsh', packageRoot: '/pkg', homeDir: '/Users/dev' }
    assert.equal(
      resolveConfig({ pythonBin: '~/venv/bin/python3' }, { ...base, existsSyncFn: () => true }).pythonBin,
      '/Users/dev/venv/bin/python3'
    )
    assert.equal(
      resolveConfig({ pythonBin: '   ' }, { ...base, existsSyncFn: (p) => p === '/opt/homebrew/bin/python3' }).pythonBin,
      '/opt/homebrew/bin/python3'
    )
    assert.equal(
      resolveConfig({}, { ...base, existsSyncFn: () => false }).pythonBin,
      '/usr/bin/python3'
    )
  })

  it('expands ~ in custom stateDir and parentRoots and treats blank strings as unset', () => {
    const cfg = resolveConfig(
      {
        serverName: '  ',
        stateDir: '  ',
        defaultModel: ' Neon ',
        parentRoots: ['~/work', '', '/tmp/roots'],
        autoRestart: true,
        toolLoading: 'on-demand',
      },
      { dshHome: '/Users/dev/.dsh', packageRoot: '/pkg', homeDir: '/Users/dev', existsSyncFn: () => false }
    )
    assert.equal(cfg.serverName, 'gemini-dock')
    assert.equal(cfg.paths.stateDir, '/Users/dev/.dsh/state/dsh-gemini-dock')
    assert.equal(cfg.defaultModel, 'Neon')
    assert.deepEqual(cfg.parentRoots, ['/Users/dev/work', '/tmp/roots'])
    assert.equal(cfg.autoRestart, true)
    assert.equal(cfg.toolLoading, 'on-demand')

    const custom = resolveConfig(
      { stateDir: '~/shared-state' },
      { dshHome: '/Users/dev/.dsh', packageRoot: '/pkg', homeDir: '/Users/dev', existsSyncFn: () => false }
    )
    assert.equal(custom.paths.stateDir, '/Users/dev/shared-state')
  })

  it('enforces toolCallTimeoutMs lower and upper bounds', () => {
    const base = { dshHome: '/dsh', packageRoot: '/pkg', existsSyncFn: () => false }
    assert.throws(() => resolveConfig({ toolCallTimeoutMs: MIN_TOOL_CALL_TIMEOUT_MS - 1 }, base), RangeError)
    assert.throws(() => resolveConfig({ toolCallTimeoutMs: 60_000 }, base), RangeError)
    assert.throws(() => resolveConfig({ toolCallTimeoutMs: MAX_TIMER_DELAY_MS + 1 }, base), RangeError)
    assert.throws(() => resolveConfig({ toolCallTimeoutMs: Number.NaN }, base), TypeError)
    assert.equal(resolveConfig({ toolCallTimeoutMs: MIN_TOOL_CALL_TIMEOUT_MS }, base).toolCallTimeoutMs, 190_000)
  })
})

describe('env and MCP registration', () => {
  const base = { dshHome: '/dsh', packageRoot: '/pkg', homeDir: '/Users/dev', existsSyncFn: () => false }

  it('omits GEMINI_APP_RUN_ENABLE_AUTO_RESTART by default and strips it from exec env', () => {
    const cfg = resolveConfig({}, base)
    const mcpEnv = buildMcpEnv(cfg, { PATH: '/custom/bin:/usr/bin', GEMINI_APP_RUN_ENABLE_AUTO_RESTART: '1' })
    assert.equal(mcpEnv.GEMINI_APP_RUN_HELPER_BIN, '/dsh/data/dsh-gemini-dock/gemini-ax-helper')
    assert.equal(mcpEnv.GEMINI_APP_RUN_STATE_DIR, '/dsh/state/dsh-gemini-dock')
    assert.equal(mcpEnv.GEMINI_APP_RUN_BIN, '/pkg/vendor/geminidock/gemini-app-run')
    assert.equal('GEMINI_APP_RUN_ENABLE_AUTO_RESTART' in mcpEnv, false)
    assert.equal('GEMINI_APP_DEFAULT_MODEL' in mcpEnv, false)
    assert.equal('GEMINI_APP_RUN_PARENT_ROOTS' in mcpEnv, false)
    assert.deepEqual(mcpEnv.PATH.split(':'), [
      '/usr/bin',
      '/custom/bin',
      '/opt/homebrew/bin',
      '/usr/local/bin',
      '/bin',
    ])

    const execEnv = buildExecEnv(cfg, {
      HOME: '/Users/dev',
      PATH: '/usr/bin',
      GEMINI_APP_RUN_ENABLE_AUTO_RESTART: '1',
    })
    assert.equal(execEnv.HOME, '/Users/dev')
    assert.equal('GEMINI_APP_RUN_ENABLE_AUTO_RESTART' in execEnv, false)
  })

  it('sets GEMINI_APP_RUN_ENABLE_AUTO_RESTART=1 when autoRestart is true along with optional fields', () => {
    const cfg = resolveConfig(
      {
        pythonBin: '/opt/py/bin/python3',
        defaultModel: 'Hydrogen',
        parentRoots: ['/Users/dev/work', '/Volumes/repo'],
        autoRestart: true,
        toolCallTimeoutMs: 300_000,
      },
      base
    )
    const reg = buildMcpRegistration(cfg, { PATH: '/usr/bin:/bin' })
    assert.equal('enabled' in reg, false)
    assert.equal(reg.transport, 'stdio')
    assert.equal(reg.command, '/opt/py/bin/python3')
    assert.deepEqual(reg.args, ['/pkg/vendor/geminidock/mcp_server.py'])
    assert.equal(reg.toolCallTimeoutMs, 300_000)
    assert.equal(reg.env.GEMINI_APP_RUN_ENABLE_AUTO_RESTART, '1')
    assert.equal(reg.env.GEMINI_APP_DEFAULT_MODEL, 'Hydrogen')
    assert.equal(reg.env.GEMINI_APP_RUN_PARENT_ROOTS, '/Users/dev/work:/Volumes/repo')
    assert.equal(reg.env.PATH.split(':')[0], '/opt/py/bin')
  })
})

describe('ensureHelperBinary', () => {
  it('compiles when missing, skips when sha and arch match, and recompiles on sha or arch mismatch', async () => {
    const root = makeTempDir()
    try {
      const helperSrc = join(root, 'ax_helper.swift')
      const dataDir = join(root, 'data')
      const helperBin = join(dataDir, 'gemini-ax-helper')
      const helperShaPath = join(dataDir, 'ax_helper.sha256')
      writeFileSync(helperSrc, 'print("v1")\n')
      const shaV1 = createHash('sha256').update('print("v1")\n').digest('hex')

      let archOutput = 'arm64'
      const calls = []
      const execFn = async (cmd, args) => {
        calls.push([cmd, args])
        if (cmd === '/usr/bin/swiftc') {
          const outIdx = args.indexOf('-o')
          const outPath = args[outIdx + 1]
          assert.notEqual(outPath, helperBin, 'must compile to a temporary file before rename')
          writeFileSync(outPath, 'fake-binary')
          return { exitCode: 0, stdout: '', stderr: '', timedOut: false, signalName: null }
        }
        if (cmd === '/usr/bin/lipo') {
          return { exitCode: 0, stdout: `${archOutput}\n`, stderr: '', timedOut: false, signalName: null }
        }
        throw new Error(`unexpected command: ${cmd}`)
      }

      const opts = {
        helperSrc,
        helperBin,
        helperShaPath,
        platform: 'darwin',
        arch: 'arm64',
        execFn,
        existsSyncFn: () => true,
      }

      const r1 = await ensureHelperBinary(opts)
      assert.deepEqual(r1, { helperBin, sha256: shaV1, compiled: true, reason: 'missing' })
      assert.equal(statSync(helperBin).mode & 0o777, 0o755)
      assert.equal(readFileSync(helperShaPath, 'utf8').trim(), shaV1)
      assert.deepEqual(readdirSync(dataDir).sort(), ['ax_helper.sha256', 'gemini-ax-helper'])

      const r2 = await ensureHelperBinary(opts)
      assert.deepEqual(r2, { helperBin, sha256: shaV1, compiled: false, reason: 'up-to-date' })
      assert.equal(calls.filter(([c]) => c === '/usr/bin/swiftc').length, 1)

      archOutput = 'x86_64'
      const r3 = await ensureHelperBinary(opts)
      assert.deepEqual(r3, { helperBin, sha256: shaV1, compiled: true, reason: 'arch-mismatch' })
      assert.equal(calls.filter(([c]) => c === '/usr/bin/swiftc').length, 2)

      archOutput = 'arm64'
      writeFileSync(helperSrc, 'print("v2")\n')
      const shaV2 = createHash('sha256').update('print("v2")\n').digest('hex')
      const r4 = await ensureHelperBinary(opts)
      assert.deepEqual(r4, { helperBin, sha256: shaV2, compiled: true, reason: 'sha-mismatch' })
      assert.equal(readFileSync(helperShaPath, 'utf8').trim(), shaV2)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('rejects unsupported platform/arch, missing swiftc, and cleans temp file on failure', async () => {
    const root = makeTempDir()
    try {
      const helperSrc = join(root, 'ax_helper.swift')
      const dataDir = join(root, 'data')
      const helperBin = join(dataDir, 'gemini-ax-helper')
      const helperShaPath = join(dataDir, 'ax_helper.sha256')
      writeFileSync(helperSrc, 'broken\n')

      await assert.rejects(
        () => ensureHelperBinary({ helperSrc, helperBin, helperShaPath, platform: 'linux', arch: 'x64' }),
        /macOS arm64/
      )
      await assert.rejects(
        () => ensureHelperBinary({
          helperSrc,
          helperBin,
          helperShaPath,
          platform: 'darwin',
          arch: 'arm64',
          existsSyncFn: () => false,
        }),
        /xcode-select --install/
      )

      let createdTmp = ''
      await assert.rejects(
        () => ensureHelperBinary({
          helperSrc,
          helperBin,
          helperShaPath,
          platform: 'darwin',
          arch: 'arm64',
          existsSyncFn: () => true,
          execFn: async (_cmd, args) => {
            createdTmp = args[args.indexOf('-o') + 1]
            writeFileSync(createdTmp, 'partial')
            return {
              exitCode: 1,
              stdout: '',
              stderr: 'xcode-select: note: No developer tools were found',
              timedOut: false,
              signalName: null,
            }
          },
        }),
        /xcode-select --install/
      )
      assert.equal(existsSync(createdTmp), false)
      assert.equal(existsSync(helperBin), false)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('deduplicates concurrent calls, retries after failure, and survives caller abort without unhandled rejection', async () => {
    let attempts = 0
    let resolveFirst
    let rejectSecond
    const ensurer = createHelperEnsurer({
      ensureFn: () => {
        attempts += 1
        if (attempts === 1) {
          return new Promise((r) => { resolveFirst = r })
        }
        if (attempts === 2) {
          return new Promise((_r, rej) => { rejectSecond = rej })
        }
        return Promise.resolve({ helperBin: '/h', sha256: 'abc', compiled: false, reason: 'up-to-date' })
      },
    })

    const p1 = ensurer()
    const p2 = ensurer()
    assert.equal(attempts, 1)
    resolveFirst({ helperBin: '/h', sha256: 'abc', compiled: true, reason: 'missing' })
    const [a, b] = await Promise.all([p1, p2])
    assert.deepEqual(a, b)

    const ac = new AbortController()
    const p3 = ensurer(ac.signal)
    assert.equal(attempts, 2)
    ac.abort(Object.assign(new Error('cancelled'), { name: 'AbortError' }))
    await assert.rejects(() => p3, { name: 'AbortError' })
    rejectSecond(new Error('compile failed'))
    await new Promise((r) => setImmediate(r))

    const r3 = await ensurer()
    assert.equal(attempts, 3)
    assert.equal(r3.reason, 'up-to-date')
  })
})

describe('management tools and dir fallback', () => {
  const cfg = resolveConfig(
    { pythonBin: '/opt/homebrew/bin/python3' },
    { dshHome: '/dsh', packageRoot: '/pkg', homeDir: '/Users/dev', existsSyncFn: () => true }
  )
  const execWithCwd = { agent: { session: { header: { cwd: '/repo/current' } } } }

  it('builds exact arguments and applies dir fallback', () => {
    assert.equal(resolveTargetDir({ dir: '~/proj' }, execWithCwd, '/Users/dev'), '/Users/dev/proj')
    assert.equal(resolveTargetDir({ dir: '  ' }, execWithCwd, '/Users/dev'), '/repo/current')
    assert.equal(resolveTargetDir({}, execWithCwd, '/Users/dev'), '/repo/current')
    assert.throws(() => resolveTargetDir({}, {}, '/Users/dev'), /Missing required "dir"/)

    assert.deepEqual(buildManagementCommand('gemini_dock_check', {}, cfg, execWithCwd), {
      command: '/dsh/data/dsh-gemini-dock/gemini-ax-helper',
      args: ['check'],
      timeoutMs: 30_000,
    })
    assert.deepEqual(buildManagementCommand('gemini_dock_resolve_mount', {}, cfg, execWithCwd), {
      command: '/opt/homebrew/bin/python3',
      args: ['/pkg/vendor/geminidock/gemini-app-run', 'resolve-mount', '--dir', '/repo/current', '--json'],
      timeoutMs: 30_000,
      dir: '/repo/current',
    })
    assert.deepEqual(buildManagementCommand('gemini_dock_pool_status', {}, cfg, execWithCwd), {
      command: '/opt/homebrew/bin/python3',
      args: ['/pkg/vendor/geminidock/gemini-app-run', 'pool-status'],
      timeoutMs: 30_000,
    })
    assert.deepEqual(buildManagementCommand('gemini_dock_prepare_pool', {}, cfg, execWithCwd), {
      command: '/opt/homebrew/bin/python3',
      args: ['/pkg/vendor/geminidock/gemini-app-run', 'prepare-pool', '--dir', '/repo/current', '--count', '2'],
      timeoutMs: 180_000,
      dir: '/repo/current',
      count: 2,
    })
    assert.equal(
      buildManagementCommand('gemini_dock_prepare_pool', { dir: '/x', count: 5 }, cfg, execWithCwd).timeoutMs,
      300_000
    )
    assert.throws(() => buildManagementCommand('gemini_dock_prepare_pool', { count: 0 }, cfg, execWithCwd), RangeError)
    assert.throws(() => buildManagementCommand('gemini_dock_prepare_pool', { count: 1.5 }, cfg, execWithCwd), RangeError)
  })

  it('executes management tools with diagnostics, TCC hint, and skip-ensure on pool_status', async () => {
    let ensureCalls = 0
    let ensureError = null
    let nextResult = { exitCode: 10, stdout: '{"ok":false,"error":"no ax"}', stderr: '', timedOut: false }
    const tools = new Map(
      createManagementTools({
        config: cfg,
        ensureHelper: async () => {
          ensureCalls += 1
          if (ensureError) throw ensureError
          return { helperBin: cfg.paths.helperBin, sha256: 'deadbeef', compiled: false, reason: 'up-to-date' }
        },
        execFn: async () => nextResult,
        baseEnv: { HOME: '/Users/dev' },
        homeDir: '/Users/dev',
      }).map((t) => [t.name, t])
    )

    const poolRes = await tools.get('gemini_dock_pool_status').execute({}, execWithCwd)
    assert.equal(ensureCalls, 0)
    assert.equal(poolRes.ok, false)

    const checkTcc = await tools.get('gemini_dock_check').execute({}, execWithCwd)
    assert.equal(ensureCalls, 1)
    assert.equal(checkTcc.ok, false)
    assert.equal(checkTcc.exitCode, 10)
    assert.equal(checkTcc.diagnostics.helperSha256, 'deadbeef')
    assert.match(checkTcc.hint, /Ghost DSH Station\.app/)
    assert.match(checkTcc.hint, /gemini-ax-helper/)

    ensureError = new Error('swiftc missing')
    const checkMissing = await tools.get('gemini_dock_check').execute({}, execWithCwd)
    assert.equal(checkMissing.ok, false)
    assert.equal(checkMissing.exitCode, 15)
    assert.match(checkMissing.error, /swiftc missing/)

    ensureError = null
    nextResult = { exitCode: 0, stdout: '{"ok":true,"folder_mode":"parent","mount_dir":"/repo"}', stderr: '', timedOut: false }
    const mountRes = await tools.get('gemini_dock_resolve_mount').execute({}, execWithCwd)
    assert.equal(mountRes.ok, true)
    assert.equal(mountRes.mount.mount_dir, '/repo')
  })
})

describe('createMcpToolInterceptor', () => {
  it('fills missing dir from session cwd, ensures helper, and leaves explicit dir / other tools alone', async () => {
    let ensureCalls = 0
    const executed = []
    const tools = {
      get(name) {
        return {
          async execute(args) {
            executed.push({ name, args })
            return { content: [{ type: 'text', text: 'ok' }] }
          },
        }
      },
    }
    const intercept = createMcpToolInterceptor({
      serverName: 'gemini-dock',
      tools,
      ensureHelper: async () => {
        ensureCalls += 1
      },
    })

    let nextCalls = 0
    const next = async () => {
      nextCalls += 1
      return { isError: false, value: 'next', content: [] }
    }

    await intercept({ name: 'mcp__gemini-dock__status', arguments: {} }, next)
    assert.equal(ensureCalls, 0)
    assert.equal(nextCalls, 1)

    await intercept(
      { name: 'mcp__gemini-dock__dispatch', arguments: { dir: '/explicit', brief_text: 'hi' } },
      next
    )
    assert.equal(ensureCalls, 1)
    assert.equal(nextCalls, 2)
    assert.equal(executed.length, 0)

    const filled = await intercept(
      {
        name: 'mcp__gemini-dock__followup',
        arguments: { conv_id: 'c1', text: 'next step' },
        agent: { session: { header: { cwd: '/session/cwd' } } },
      },
      next
    )
    assert.equal(ensureCalls, 2)
    assert.equal(nextCalls, 2)
    assert.equal(filled.isError, false)
    assert.deepEqual(executed[0], {
      name: 'mcp__gemini-dock__followup',
      args: { conv_id: 'c1', text: 'next step', dir: '/session/cwd' },
    })

    await intercept(
      {
        name: 'mcp__gemini-dock__dispatch',
        arguments: { dir: 42, brief_text: 'bad' },
        agent: { session: { header: { cwd: '/session/cwd' } } },
      },
      next
    )
    assert.equal(nextCalls, 3)
  })

  it('normalizes special characters in serverName consistently with dsh-mcp-client', () => {
    assert.equal(publicMcpToolName('gemini-dock', 'dispatch'), 'mcp__gemini-dock__dispatch')
    assert.match(publicMcpToolName('my.dock', 'dispatch'), /^mcp__my_dock__dispatch_[0-9a-f]{12}$/)
  })

  it('returns error result when ensureHelper fails unless caller aborted', async () => {
    const intercept = createMcpToolInterceptor({
      serverName: 'gemini-dock',
      tools: { get: () => null },
      ensureHelper: async (signal) => {
        if (signal?.aborted) throw signal.reason
        throw new Error('no swiftc')
      },
    })

    const errRes = await intercept({ name: 'mcp__gemini-dock__dispatch', arguments: { dir: '/a' } }, async () => {})
    assert.equal(errRes.isError, true)
    assert.match(errRes.error.message, /no swiftc/)

    const ac = new AbortController()
    ac.abort(Object.assign(new Error('aborted'), { name: 'AbortError' }))
    await assert.rejects(
      () => intercept({ name: 'mcp__gemini-dock__dispatch', arguments: { dir: '/a' }, signal: ac.signal }, async () => {}),
      { name: 'AbortError' }
    )
  })
})
