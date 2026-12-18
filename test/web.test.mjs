import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { describe, it } from 'node:test'
import {
  ACCESSIBILITY_SETTINGS_URL,
  GEMINI_APP_PATH,
  classifyWorkspaces,
  matchConnectedFolder,
  normalizeFolderList,
  resolveConfig,
  sameFolderLists,
} from '../lib/core.mjs'
import { API_ROUTES, createWebHandlers } from '../lib/web.mjs'

function makeReq(method, body) {
  const chunks = body === undefined
    ? []
    : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body), 'utf8')]
  const stream = Readable.from(chunks)
  stream.method = method
  return stream
}

function makeRes() {
  const state = { status: 0, headers: {}, raw: '' }
  return {
    state,
    writeHead(status, headers) {
      state.status = status
      state.headers = headers
    },
    end(chunk = '') {
      state.raw += String(chunk)
    },
    json() {
      return JSON.parse(state.raw)
    },
  }
}

function makeConfig(overrides = {}) {
  return resolveConfig(overrides, {
    dshHome: '/dsh',
    packageRoot: '/pkg',
    homeDir: '/Users/dev',
    existsSyncFn: () => false,
  })
}

describe('folder matching and workspace classification', () => {
  it('matches exact, longest parent, avoids sibling prefix false match, and resolves symlinks', () => {
    const roots = ['/Volumes/disk/repo', '/Volumes/disk/repo/sub', '/tmp/root']
    const realpathFn = (p) => p.replace(/^\/tmp(\/|$)/, '/private/tmp$1')

    assert.deepEqual(matchConnectedFolder('/Volumes/disk/repo', roots, { realpathFn }), {
      mode: 'exact',
      mountDir: '/Volumes/disk/repo',
    })
    assert.deepEqual(matchConnectedFolder('/Volumes/disk/repo/sub/pkg', roots, { realpathFn }), {
      mode: 'parent',
      mountDir: '/Volumes/disk/repo/sub',
    })
    assert.deepEqual(matchConnectedFolder('/Volumes/disk/repo2', roots, { realpathFn }), {
      mode: 'unconnected',
      mountDir: null,
    })
    assert.deepEqual(matchConnectedFolder('/private/tmp/root/app', roots, { realpathFn }), {
      mode: 'parent',
      mountDir: '/tmp/root',
    })
  })

  it('normalizes and compares folder lists order-independently and classifies workspaces', () => {
    assert.equal(sameFolderLists(['/b', '/a', '/a/'], ['/a', '/b']), true)
    assert.deepEqual(normalizeFolderList(['~/z', ' ', '/a'], { homeDir: '/Users/dev' }), ['/a', '/Users/dev/z'])

    const rows = classifyWorkspaces(
      [
        { path: '/work', title: 'Work' },
        { path: '/work/app' },
        { path: '/other', title: 'Other' },
        { path: '/work', title: 'Dup' },
      ],
      ['/work'],
      { realpathFn: (p) => p }
    )
    assert.deepEqual(rows, [
      { path: '/work', title: 'Work', mode: 'exact', mountDir: '/work' },
      { path: '/work/app', title: 'app', mode: 'parent', mountDir: '/work' },
      { path: '/other', title: 'Other', mode: 'unconnected', mountDir: null },
    ])
  })
})

describe('web handlers', () => {
  function setup({
    config = makeConfig({ parentRoots: ['/a'] }),
    checkResult,
    poolResult = { ok: true, output: 'empty' },
    prepareResult = { ok: true, exitCode: 0, output: 'slot ready' },
    prepareDelayMs = 0,
    canSave = true,
    editError = null,
    platform = 'darwin',
    arch = 'arm64',
    openExitCode = 0,
  } = {}) {
    const edits = []
    const openCalls = []
    const prepareCalls = []
    const entry = { id: 'include:gemini-dock' }
    const editor = {
      async edit(targetEntry, change) {
        if (editError) throw editError
        assert.equal(targetEntry, entry)
        const next = change({ defaultModel: 'Neon', parentRoots: config.parentRoots })
        edits.push(next)
      },
    }
    const ctx = {
      fiber: canSave ? { entry } : {},
      get(name) {
        if (name === 'configEditor') return canSave ? editor : undefined
        if (name === 'workspaceRegistry') {
          return { list: () => [{ path: '/a/proj', title: 'Proj' }, { path: '/c', title: 'Outside' }] }
        }
        return undefined
      },
      mcpManager: {
        list: () => [{ name: 'gemini-dock', configured: true, status: { state: 'connected', toolCount: 3 } }],
      },
      logger: { warn() {} },
    }
    const toolsByName = new Map([
      ['gemini_dock_check', { execute: async () => checkResult }],
      ['gemini_dock_pool_status', { execute: async () => poolResult }],
      [
        'gemini_dock_prepare_pool',
        {
          execute: async (args) => {
            prepareCalls.push(args)
            if (prepareDelayMs > 0) await new Promise((r) => setTimeout(r, prepareDelayMs))
            return prepareResult
          },
        },
      ],
    ])
    const routes = new Map(
      createWebHandlers({
        ctx,
        config,
        toolsByName,
        platform,
        arch,
        execFn: async (cmd, args) => {
          openCalls.push([cmd, args])
          return { exitCode: openExitCode, stdout: '', stderr: openExitCode ? 'boom' : '' }
        },
      }).map((r) => [r.path, r.handler])
    )
    return { routes, edits, openCalls, prepareCalls }
  }

  const baseCheck = {
    ok: false,
    exitCode: 10,
    hint: 'grant tcc',
    diagnostics: { helperBin: '/dsh/data/dsh-gemini-dock/gemini-ax-helper', helperSha256: 'abc123', stateDir: '/dsh/state/dsh-gemini-dock' },
    helper: {
      ok: false,
      trusted: false,
      gemini_installed: true,
      gemini_running: true,
      active_user_alias: 'user1',
      screen_locked: false,
      display_asleep: false,
      connected_folders: ['/b', '/a'],
    },
  }

  it('serves GET /status with no-store header and rejects POST', async () => {
    const { routes } = setup({ checkResult: baseCheck })
    const bad = makeRes()
    await routes.get(API_ROUTES.status)(makeReq('POST'), bad)
    assert.equal(bad.state.status, 405)

    const res = makeRes()
    await routes.get(API_ROUTES.status)(makeReq('GET'), res)
    assert.equal(res.state.status, 200)
    assert.equal(res.state.headers['Cache-Control'], 'no-store')
    const body = res.json()
    assert.equal(body.permission.trusted, false)
    assert.equal(body.permission.exitCode, 10)
    assert.equal(body.mcp.state, 'connected')
    assert.equal(body.mcp.toolCount, 3)
    assert.deepEqual(body.folders.connected, ['/a', '/b'])
    assert.equal(body.folders.inSync, false)
    assert.equal(body.folders.workspaces.find((w) => w.path === '/a/proj').mode, 'parent')
    assert.equal(body.folders.workspaces.find((w) => w.path === '/c').mode, 'unconnected')
  })

  it('sync-folders writes updated parentRoots preserving other keys even when trusted is false', async () => {
    const { routes, edits } = setup({ checkResult: baseCheck })
    const res = makeRes()
    await routes.get(API_ROUTES.syncFolders)(makeReq('POST'), res)
    assert.equal(res.state.status, 200)
    const body = res.json()
    assert.equal(body.sync.saved, true)
    assert.equal(body.sync.reason, 'saved')
    assert.equal(body.folders.inSync, true)
    assert.deepEqual(body.folders.configuredParentRoots, ['/a', '/b'])
    assert.deepEqual(edits, [{ defaultModel: 'Neon', parentRoots: ['/a', '/b'] }])
  })

  it('sync-folders skips edit when already in sync, unavailable, not installed, or read-only', async () => {
    const synced = setup({ config: makeConfig({ parentRoots: ['/a', '/b'] }), checkResult: baseCheck })
    const r1 = makeRes()
    await synced.routes.get(API_ROUTES.syncFolders)(makeReq('POST'), r1)
    assert.equal(r1.json().sync.reason, 'already-in-sync')
    assert.equal(synced.edits.length, 0)

    const unavailable = setup({ checkResult: { ok: false, exitCode: 15, error: 'no swiftc' } })
    const r2 = makeRes()
    await unavailable.routes.get(API_ROUTES.syncFolders)(makeReq('POST'), r2)
    assert.equal(r2.json().sync.reason, 'check-unavailable')
    assert.equal(unavailable.edits.length, 0)

    const noApp = setup({
      checkResult: { ...baseCheck, helper: { ...baseCheck.helper, gemini_installed: false, connected_folders: [] } },
    })
    const r3 = makeRes()
    await noApp.routes.get(API_ROUTES.syncFolders)(makeReq('POST'), r3)
    assert.equal(r3.json().sync.reason, 'gemini-not-installed')
    assert.equal(noApp.edits.length, 0)

    const readOnly = setup({ checkResult: baseCheck, canSave: false })
    const r4 = makeRes()
    await readOnly.routes.get(API_ROUTES.syncFolders)(makeReq('POST'), r4)
    assert.equal(r4.json().sync.reason, 'read-only')

    const rejected = setup({ checkResult: baseCheck, editError: new Error('locked') })
    const r5 = makeRes()
    await rejected.routes.get(API_ROUTES.syncFolders)(makeReq('POST'), r5)
    assert.equal(r5.state.status, 409)
  })

  it('prepare-pool validates input, defaults count to 1, and blocks concurrent runs', async () => {
    const { routes, prepareCalls } = setup({ checkResult: baseCheck, prepareDelayMs: 30 })
    const bad1 = makeRes()
    await routes.get(API_ROUTES.preparePool)(makeReq('POST', { dir: 'relative' }), bad1)
    assert.equal(bad1.state.status, 400)

    const bad2 = makeRes()
    await routes.get(API_ROUTES.preparePool)(makeReq('POST', { dir: '/a', count: 11 }), bad2)
    assert.equal(bad2.state.status, 400)

    const resA = makeRes()
    const resB = makeRes()
    await Promise.all([
      routes.get(API_ROUTES.preparePool)(makeReq('POST', { dir: '/a' }), resA),
      routes.get(API_ROUTES.preparePool)(makeReq('POST', { dir: '/a' }), resB),
    ])
    assert.deepEqual([resA.state.status, resB.state.status].sort(), [200, 409])
    assert.deepEqual(prepareCalls, [{ dir: '/a', count: 1 }])
  })

  it('open strictly allows accessibility and gemini on darwin', async () => {
    const { routes, openCalls } = setup({ checkResult: baseCheck })
    const r1 = makeRes()
    await routes.get(API_ROUTES.open)(makeReq('POST', { target: 'accessibility' }), r1)
    assert.equal(r1.state.status, 200)

    const r2 = makeRes()
    await routes.get(API_ROUTES.open)(makeReq('POST', { target: 'gemini' }), r2)
    assert.equal(r2.state.status, 200)

    const r3 = makeRes()
    await routes.get(API_ROUTES.open)(makeReq('POST', { target: 'file:///etc/passwd' }), r3)
    assert.equal(r3.state.status, 400)

    assert.deepEqual(openCalls, [
      ['/usr/bin/open', [ACCESSIBILITY_SETTINGS_URL]],
      ['/usr/bin/open', ['-a', GEMINI_APP_PATH]],
    ])

    const linux = setup({ checkResult: baseCheck, platform: 'linux', arch: 'x64' })
    const r4 = makeRes()
    await linux.routes.get(API_ROUTES.open)(makeReq('POST', { target: 'gemini' }), r4)
    assert.equal(r4.state.status, 400)
  })
})
