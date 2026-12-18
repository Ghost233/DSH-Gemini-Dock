import { isAbsolute } from 'node:path'
import {
  ACCESSIBILITY_SETTINGS_URL,
  GEMINI_APP_PATH,
  buildStatusPayload,
  execFileCaptured,
  normalizeFolderList,
  sameFolderLists,
} from './core.mjs'

const MAX_BODY_BYTES = 16_384
const MAX_PREPARE_SLOTS = 10

export const API_ROUTES = Object.freeze({
  status: '/api/gemini-dock/status',
  syncFolders: '/api/gemini-dock/sync-folders',
  preparePool: '/api/gemini-dock/prepare-pool',
  open: '/api/gemini-dock/open',
})

function sendJson(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(JSON.stringify(body))
}

async function readJsonBody(req) {
  let total = 0
  let raw = ''
  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : Buffer.from(chunk)
    total += buf.length
    if (total > MAX_BODY_BYTES) {
      throw Object.assign(new Error('Request body is too large'), { statusCode: 413 })
    }
    raw += buf.toString('utf8')
  }
  const trimmed = raw.trim()
  if (!trimmed) return {}
  let parsed
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    throw Object.assign(new Error('Request body must be valid JSON'), { statusCode: 400 })
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw Object.assign(new Error('Request body must be a JSON object'), { statusCode: 400 })
  }
  return parsed
}

function resolveEditor(ctx) {
  const editor = ctx?.get?.('configEditor')
  const entry = ctx?.fiber?.entry
  if (entry && typeof editor?.edit === 'function') {
    return { editor, entry, canSave: true }
  }
  return { editor: null, entry: null, canSave: false }
}

function listWorkspaces(ctx) {
  try {
    const list = ctx?.get?.('workspaceRegistry')?.list?.()
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

function listMcpServers(ctx) {
  try {
    const list = ctx?.mcpManager?.list?.()
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

export function createWebHandlers({
  ctx,
  config,
  toolsByName,
  execFn = execFileCaptured,
  platform = process.platform,
  arch = process.arch,
  openBin = '/usr/bin/open',
}) {
  let preparing = false
  let syncing = false
  const checkTool = toolsByName.get('gemini_dock_check')
  const poolStatusTool = toolsByName.get('gemini_dock_pool_status')
  const preparePoolTool = toolsByName.get('gemini_dock_prepare_pool')

  async function collectSnapshot(parentRootsOverride) {
    const [checkResult, poolResult] = await Promise.all([
      checkTool.execute({}, {}),
      poolStatusTool.execute({}, {}).catch((error) => ({
        ok: false,
        exitCode: null,
        output: '',
        stderr: error instanceof Error ? error.message : String(error),
      })),
    ])
    const { canSave } = resolveEditor(ctx)
    const status = buildStatusPayload({
      config,
      checkResult,
      poolResult,
      mcpServers: listMcpServers(ctx),
      workspaces: listWorkspaces(ctx),
      canSave,
      parentRootsOverride,
      platform,
      arch,
    })
    return { checkResult, status }
  }

  async function handleStatus(req, res) {
    if (req.method !== 'GET') return sendJson(res, 405, { error: 'method' })
    try {
      const { status } = await collectSnapshot()
      return sendJson(res, 200, status)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return sendJson(res, 500, { error: 'status-failed', message })
    }
  }

  async function handleSyncFolders(req, res) {
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'method' })
    if (syncing) return sendJson(res, 409, { error: 'sync-in-progress', message: 'A folder sync is already running' })
    syncing = true
    try {
      const { checkResult, status } = await collectSnapshot()
      const helper = checkResult?.helper
      if (!helper || !Array.isArray(helper.connected_folders)) {
        return sendJson(res, 200, {
          ...status,
          sync: { attempted: false, changed: false, saved: false, reason: 'check-unavailable' },
        })
      }
      if (helper.gemini_installed === false) {
        return sendJson(res, 200, {
          ...status,
          sync: { attempted: false, changed: false, saved: false, reason: 'gemini-not-installed' },
        })
      }

      const nextRoots = normalizeFolderList(helper.connected_folders)
      if (sameFolderLists(nextRoots, config.parentRoots)) {
        return sendJson(res, 200, {
          ...status,
          sync: { attempted: true, changed: false, saved: false, count: nextRoots.length, reason: 'already-in-sync' },
        })
      }

      const { editor, entry, canSave } = resolveEditor(ctx)
      if (!canSave) {
        return sendJson(res, 200, {
          ...status,
          sync: { attempted: true, changed: true, saved: false, count: nextRoots.length, reason: 'read-only' },
        })
      }

      try {
        await editor.edit(entry, (current) => ({ ...(current && typeof current === 'object' ? current : {}), parentRoots: nextRoots }))
      } catch (error) {
        ctx?.logger?.warn?.('[dsh-gemini-dock] failed to persist synced parentRoots', error)
        const message = error instanceof Error ? error.message : String(error)
        return sendJson(res, 409, { error: 'settings-rejected', message })
      }

      const updatedStatus = buildStatusPayload({
        config,
        checkResult,
        poolResult: status.pool,
        mcpServers: listMcpServers(ctx),
        workspaces: listWorkspaces(ctx),
        canSave: true,
        parentRootsOverride: nextRoots,
        checkedAt: status.checkedAt,
        platform,
        arch,
      })
      return sendJson(res, 200, {
        ...updatedStatus,
        sync: { attempted: true, changed: true, saved: true, count: nextRoots.length, reason: 'saved' },
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return sendJson(res, 500, { error: 'sync-failed', message })
    } finally {
      syncing = false
    }
  }

  async function handlePreparePool(req, res) {
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'method' })
    if (preparing) {
      return sendJson(res, 409, { error: 'prepare-in-progress', message: 'A pool slot preparation is already running' })
    }
    let body
    try {
      body = await readJsonBody(req)
    } catch (error) {
      return sendJson(res, error.statusCode ?? 400, { error: 'invalid-body', message: error.message })
    }

    const dir = typeof body.dir === 'string' ? body.dir.trim() : ''
    if (!dir || !isAbsolute(dir)) {
      return sendJson(res, 400, { error: 'invalid-dir', message: 'dir must be a non-empty absolute path' })
    }
    const count = body.count === undefined ? 1 : body.count
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > MAX_PREPARE_SLOTS) {
      return sendJson(res, 400, {
        error: 'invalid-count',
        message: `count must be an integer between 1 and ${MAX_PREPARE_SLOTS}`,
      })
    }

    if (preparing) {
      return sendJson(res, 409, { error: 'prepare-in-progress', message: 'A pool slot preparation is already running' })
    }
    preparing = true
    try {
      const result = await preparePoolTool.execute({ dir, count }, {})
      const { status } = await collectSnapshot()
      return sendJson(res, 200, { prepare: result, status })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return sendJson(res, 500, { error: 'prepare-failed', message })
    } finally {
      preparing = false
    }
  }

  async function handleOpen(req, res) {
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'method' })
    if (platform !== 'darwin') {
      return sendJson(res, 400, { error: 'unsupported-platform', message: 'Only supported on macOS' })
    }
    let body
    try {
      body = await readJsonBody(req)
    } catch (error) {
      return sendJson(res, error.statusCode ?? 400, { error: 'invalid-body', message: error.message })
    }

    let args
    if (body.target === 'accessibility') {
      args = [ACCESSIBILITY_SETTINGS_URL]
    } else if (body.target === 'gemini') {
      args = ['-a', GEMINI_APP_PATH]
    } else {
      return sendJson(res, 400, { error: 'invalid-target', message: 'target must be "accessibility" or "gemini"' })
    }

    try {
      const run = await execFn(openBin, args, { timeoutMs: 10_000 })
      if (run.exitCode !== 0) {
        const message = (run.stderr || run.stdout || `exit ${run.exitCode}`).trim()
        return sendJson(res, 500, { error: 'open-failed', message })
      }
      return sendJson(res, 200, { ok: true, target: body.target })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return sendJson(res, 500, { error: 'open-failed', message })
    }
  }

  return [
    { path: API_ROUTES.status, handler: handleStatus },
    { path: API_ROUTES.syncFolders, handler: handleSyncFolders },
    { path: API_ROUTES.preparePool, handler: handlePreparePool },
    { path: API_ROUTES.open, handler: handleOpen },
  ]
}

export function registerWebRoutes(deps) {
  const { ctx } = deps
  ctx?.inject?.(['webServer'], (child) => {
    const routes = createWebHandlers(deps)
    for (const { path, handler } of routes) {
      child.effect(
        () => child.webServer.register({ kind: 'exact', path, auth: 'required', handler }),
        `gemini-dock.http:${path}`
      )
    }
  })
}
