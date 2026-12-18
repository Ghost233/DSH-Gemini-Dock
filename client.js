window.__ModuleLoader__.load({
  id: 'dsh-gemini-dock',
  factory(require) {
    const { createElement: h, useCallback, useEffect, useRef, useState } = require('react')

    const BUNDLE_KEY = 'dsh-gemini-dock'
    const LOCALE_NS = 'gemini-dock.panel'
    const API = {
      status: '/api/gemini-dock/status',
      syncFolders: '/api/gemini-dock/sync-folders',
      preparePool: '/api/gemini-dock/prepare-pool',
      open: '/api/gemini-dock/open',
    }

    const dictionaries = {
      zh: {
        title: '环境检查与挂载同步',
        checkedAt: '上次检查',
        loading: '正在检查本机环境…',
        loadError: '无法读取 Gemini Dock 状态，请稍后重试。',
        recheck: '重新检查',
        checking: '检查中…',
        openGemini: '打开 Gemini.app',
        openAccessibility: '打开辅助功能设置',
        ready: '已就绪',
        needPermission: '缺少辅助功能权限',
        notReady: '未就绪',
        permSection: '权限与运行状态',
        accessibility: '辅助功能权限',
        trustedYes: '已授权',
        trustedNo: '未授权（退出码 10）',
        trustedUnknown: '未知',
        geminiApp: 'Gemini.app',
        running: '运行中',
        installedStopped: '已安装（未运行）',
        notInstalled: '未安装',
        accountPrefix: '账号',
        screen: '屏幕状态',
        screenNormal: '正常',
        screenLocked: '已锁屏（派发将失败）',
        screenAsleep: '显示器息屏',
        mcp: 'MCP 服务',
        toolsUnit: '个工具',
        helper: '辅助程序',
        helperUpToDate: '已最新',
        helperCompiled: '刚编译',
        helperMissing: '未就绪',
        stateDir: '状态目录',
        tccSteps: '请勾选以下两项（若刚更新 Station 或重编 helper，请先点 - 移除再点 + 重新添加），然后从菜单栏完全退出并重开 Ghost DSH Station.app。',
        copy: '复制',
        copied: '已复制',
        copyPath: '复制路径',
        foldersSection: '挂载的文件夹',
        syncFolders: '再次同步',
        syncing: '同步中…',
        inSync: '已与配置同步',
        outOfSync: '待同步到配置',
        unreadable: '未读取到目录列表',
        connectedTitle: 'Gemini.app 已关联目录',
        connectedEmpty: '尚未检测到已关联目录。请点上方「打开 Gemini.app」，在「设置 → 任务 → 关联的文件夹」添加父目录后，再点「再次同步」。',
        prepareSlot: '预建槽位 (+1)',
        preparing: '建槽中…',
        prepareHint: '会短暂弹出一次 Gemini.app 文件夹菜单',
        prepareNeedTcc: '请先授予辅助功能权限后再预建槽位',
        workspacesTitle: 'DSH 工作区对照',
        workspacesEmpty: '当前 DSH 暂无已登记的工作区。',
        modeExact: '已直接关联',
        modeParent: '命中父目录',
        modeUnconnected: '未关联',
        poolTitle: '会话复用池',
        poolEmpty: '暂无输出。',
        syncSaved: '已同步 {count} 个目录到 parentRoots 配置。',
        syncAlready: '已刷新，共 {count} 个目录，与当前配置一致。',
        syncReadOnly: '已刷新，共 {count} 个目录（当前 profile 配置只读，未写入 parentRoots）。',
        syncUnavailable: '无法读取 Gemini.app 目录列表，未修改现有配置。',
        syncNotInstalled: '未检测到 Gemini.app，未修改现有配置。',
        syncFailed: '同步失败：',
        prepareOk: '已为 {dir} 预建 1 个槽位。',
        prepareFailed: '预建槽位失败：',
        openFailed: '打开失败：',
        footnote: '上游 geminidock 已禁用自动弹出系统文件选择器（防止强切前台）。如需新增未关联目录，请在 Gemini.app「设置 → 任务 → 关联的文件夹」手动添加一次，再点「再次同步」。',
      },
      en: {
        title: 'Environment Check & Folder Sync',
        checkedAt: 'Last checked',
        loading: 'Checking local environment…',
        loadError: 'Could not load Gemini Dock status. Try again.',
        recheck: 'Recheck',
        checking: 'Checking…',
        openGemini: 'Open Gemini.app',
        openAccessibility: 'Open Accessibility Settings',
        ready: 'Ready',
        needPermission: 'Accessibility Required',
        notReady: 'Not Ready',
        permSection: 'Permissions & Runtime',
        accessibility: 'Accessibility',
        trustedYes: 'Granted',
        trustedNo: 'Not granted (exit 10)',
        trustedUnknown: 'Unknown',
        geminiApp: 'Gemini.app',
        running: 'Running',
        installedStopped: 'Installed (stopped)',
        notInstalled: 'Not installed',
        accountPrefix: 'account',
        screen: 'Display',
        screenNormal: 'Active',
        screenLocked: 'Locked (dispatch will fail)',
        screenAsleep: 'Asleep',
        mcp: 'MCP server',
        toolsUnit: 'tools',
        helper: 'Helper binary',
        helperUpToDate: 'up-to-date',
        helperCompiled: 'compiled',
        helperMissing: 'unavailable',
        stateDir: 'State directory',
        tccSteps: 'Enable both entries below (after a Station rebuild or helper recompile, remove with - and add back with +), then fully quit and reopen Ghost DSH Station.app from the menu bar.',
        copy: 'Copy',
        copied: 'Copied',
        copyPath: 'Copy path',
        foldersSection: 'Connected Folders',
        syncFolders: 'Sync again',
        syncing: 'Syncing…',
        inSync: 'In sync',
        outOfSync: 'Out of sync',
        unreadable: 'Unread',
        connectedTitle: 'Connected in Gemini.app',
        connectedEmpty: 'No connected folders found. Open Gemini.app -> Settings -> Tasks -> Connected folders, add a parent folder, then click Sync again.',
        prepareSlot: 'Prepare slot (+1)',
        preparing: 'Preparing…',
        prepareHint: 'Briefly opens the Gemini.app folder menu',
        prepareNeedTcc: 'Grant Accessibility permission before preparing a slot',
        workspacesTitle: 'DSH Workspaces',
        workspacesEmpty: 'No registered DSH workspaces.',
        modeExact: 'Exact match',
        modeParent: 'Via parent',
        modeUnconnected: 'Not connected',
        poolTitle: 'Session Pool',
        poolEmpty: 'No output.',
        syncSaved: 'Synced {count} folder(s) to parentRoots.',
        syncAlready: 'Refreshed ({count} folder(s)); already in sync.',
        syncReadOnly: 'Refreshed ({count} folder(s)); profile config is read-only.',
        syncUnavailable: 'Could not read Gemini.app folders; existing config kept.',
        syncNotInstalled: 'Gemini.app is not installed; existing config kept.',
        syncFailed: 'Sync failed: ',
        prepareOk: 'Prepared 1 slot for {dir}.',
        prepareFailed: 'Prepare slot failed: ',
        openFailed: 'Could not open target: ',
        footnote: 'Upstream geminidock disables automatic file pickers to avoid stealing focus. Add new folders once inside Gemini.app Settings -> Tasks -> Connected folders, then click Sync again.',
      },
    }

    function fmt(template, vars) {
      if (!vars) return template
      return String(template).replace(/\{(\w+)\}/g, (_, k) => (k in vars ? String(vars[k]) : `{${k}}`))
    }

    async function copyText(text) {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        try {
          await navigator.clipboard.writeText(text)
          return true
        } catch {}
      }
      try {
        const area = document.createElement('textarea')
        area.value = text
        area.setAttribute('readonly', '')
        area.style.position = 'fixed'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        const ok = document.execCommand('copy')
        document.body.removeChild(area)
        return ok
      } catch {
        return false
      }
    }

    const border = 'var(--dsw-alias-border-subtle, color-mix(in srgb, currentColor 14%, transparent))'
    const surface = 'var(--dsw-alias-bg-layer, color-mix(in srgb, currentColor 4%, transparent))'
    const muted = 'var(--dsw-alias-label-secondary, color-mix(in srgb, currentColor 65%, transparent))'
    const mono = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace'

    const toneColors = {
      ok: { fg: '#16a34a', bg: 'color-mix(in srgb, #16a34a 14%, transparent)', bd: 'color-mix(in srgb, #16a34a 35%, transparent)' },
      warn: { fg: '#d97706', bg: 'color-mix(in srgb, #d97706 14%, transparent)', bd: 'color-mix(in srgb, #d97706 35%, transparent)' },
      err: { fg: '#dc2626', bg: 'color-mix(in srgb, #dc2626 14%, transparent)', bd: 'color-mix(in srgb, #dc2626 35%, transparent)' },
      neutral: { fg: muted, bg: surface, bd: border },
    }

    function Badge(tone, text) {
      const c = toneColors[tone] || toneColors.neutral
      return h('span', {
        style: {
          display: 'inline-flex',
          alignItems: 'center',
          padding: '2px 8px',
          borderRadius: 999,
          fontSize: '0.75rem',
          fontWeight: 500,
          lineHeight: 1.4,
          color: c.fg,
          background: c.bg,
          border: `1px solid ${c.bd}`,
          whiteSpace: 'nowrap',
        },
      }, text)
    }

    function Btn({ label, onClick, disabled, title, compact }) {
      return h('button', {
        type: 'button',
        onClick,
        disabled: Boolean(disabled),
        title,
        style: {
          padding: compact ? '3px 9px' : '5px 12px',
          borderRadius: 6,
          border: `1px solid ${border}`,
          background: surface,
          color: 'inherit',
          font: 'inherit',
          fontSize: compact ? '0.78rem' : '0.82rem',
          lineHeight: 1.4,
          cursor: disabled ? 'not-allowed' : 'pointer',
          opacity: disabled ? 0.5 : 1,
          whiteSpace: 'nowrap',
        },
      }, label)
    }

    function formatTime(iso) {
      if (!iso) return ''
      try {
        return new Date(iso).toLocaleTimeString()
      } catch {
        return iso
      }
    }

    function Panel({ translate }) {
      const t = (key, vars) => fmt(translate(key), vars)
      const [data, setData] = useState(null)
      const [loading, setLoading] = useState(true)
      const [busy, setBusy] = useState(null) // 'check' | 'sync' | 'prepare:<dir>' | 'open:<target>'
      const [error, setError] = useState(null)
      const [notice, setNotice] = useState(null) // { tone, text }
      const [copiedKey, setCopiedKey] = useState(null)
      const abortRef = useRef(null)
      const copyTimerRef = useRef(null)

      const markCopied = useCallback((key) => {
        setCopiedKey(key)
        if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
        copyTimerRef.current = setTimeout(() => setCopiedKey(null), 1500)
      }, [])

      const handleCopy = useCallback(async (key, text) => {
        if (await copyText(text)) markCopied(key)
      }, [markCopied])

      const loadStatus = useCallback(async ({ initial = false } = {}) => {
        if (abortRef.current) abortRef.current.abort()
        const controller = new AbortController()
        abortRef.current = controller
        if (initial) setLoading(true)
        else setBusy('check')
        setError(null)
        try {
          const res = await fetch(API.status, { cache: 'no-store', signal: controller.signal })
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          const body = await res.json()
          if (controller.signal.aborted) return
          setData(body)
        } catch (err) {
          if (controller.signal.aborted) return
          setError(t('loadError'))
        } finally {
          if (!controller.signal.aborted) {
            setLoading(false)
            setBusy((cur) => (cur === 'check' ? null : cur))
          }
        }
      }, [])

      useEffect(() => {
        loadStatus({ initial: true })
        return () => {
          if (abortRef.current) abortRef.current.abort()
          if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
        }
      }, [loadStatus])

      const handleSync = async () => {
        setBusy('sync')
        setNotice(null)
        setError(null)
        try {
          const res = await fetch(API.syncFolders, { method: 'POST', cache: 'no-store' })
          const body = await res.json().catch(() => ({}))
          if (!res.ok) {
            setNotice({ tone: 'err', text: t('syncFailed') + (body.message || `HTTP ${res.status}`) })
            return
          }
          setData(body)
          const s = body.sync || {}
          if (s.reason === 'saved') setNotice({ tone: 'ok', text: t('syncSaved', { count: s.count ?? 0 }) })
          else if (s.reason === 'already-in-sync') setNotice({ tone: 'neutral', text: t('syncAlready', { count: s.count ?? 0 }) })
          else if (s.reason === 'read-only') setNotice({ tone: 'warn', text: t('syncReadOnly', { count: s.count ?? 0 }) })
          else if (s.reason === 'gemini-not-installed') setNotice({ tone: 'warn', text: t('syncNotInstalled') })
          else setNotice({ tone: 'warn', text: t('syncUnavailable') })
        } catch (err) {
          setNotice({ tone: 'err', text: t('syncFailed') + (err && err.message ? err.message : String(err)) })
        } finally {
          setBusy(null)
        }
      }

      const handlePrepare = async (dir) => {
        setBusy(`prepare:${dir}`)
        setNotice(null)
        try {
          const res = await fetch(API.preparePool, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ dir, count: 1 }),
          })
          const body = await res.json().catch(() => ({}))
          if (body.status) setData(body.status)
          if (!res.ok || !body.prepare || !body.prepare.ok) {
            const detail = (body.prepare && (body.prepare.stderr || body.prepare.hint || body.prepare.output))
              || body.message || `HTTP ${res.status}`
            setNotice({ tone: 'err', text: t('prepareFailed') + detail })
            return
          }
          setNotice({ tone: 'ok', text: t('prepareOk', { dir }) })
        } catch (err) {
          setNotice({ tone: 'err', text: t('prepareFailed') + (err && err.message ? err.message : String(err)) })
        } finally {
          setBusy(null)
        }
      }

      const handleOpen = async (target) => {
        setBusy(`open:${target}`)
        setNotice(null)
        try {
          const res = await fetch(API.open, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ target }),
          })
          if (!res.ok) {
            const body = await res.json().catch(() => ({}))
            setNotice({ tone: 'err', text: t('openFailed') + (body.message || `HTTP ${res.status}`) })
          }
        } catch (err) {
          setNotice({ tone: 'err', text: t('openFailed') + (err && err.message ? err.message : String(err)) })
        } finally {
          setBusy(null)
        }
      }

      const perm = data && data.permission
      const mcp = data && data.mcp
      const diag = data && data.diagnostics
      const folders = data && data.folders
      const pool = data && data.pool

      let overallTone = 'neutral'
      let overallLabel = loading ? t('checking') : t('notReady')
      if (perm) {
        if (perm.ok) { overallTone = 'ok'; overallLabel = t('ready') }
        else if (perm.exitCode === 10 || perm.trusted === false) { overallTone = 'warn'; overallLabel = t('needPermission') }
        else { overallTone = 'err'; overallLabel = t('notReady') }
      }

      const cardStyle = {
        border: `1px solid ${border}`,
        borderRadius: 10,
        padding: '14px 16px',
        marginBottom: 16,
        background: 'var(--dsw-alias-bg-elevated, transparent)',
      }
      const sectionStyle = {
        marginTop: 14,
        paddingTop: 12,
        borderTop: `1px solid ${border}`,
      }
      const subHeadingStyle = {
        margin: '0 0 8px',
        fontSize: '0.88rem',
        fontWeight: 600,
      }
      const kvRow = (label, valueNode) => h('div', {
        style: {
          display: 'flex',
          flexDirection: 'column',
          gap: 2,
          padding: '8px 10px',
          borderRadius: 8,
          background: surface,
          border: `1px solid ${border}`,
          minWidth: 0,
        },
      },
        h('span', { style: { fontSize: '0.75rem', color: muted } }, label),
        h('div', { style: { fontSize: '0.84rem', overflowWrap: 'anywhere' } }, valueNode),
      )

      const geminiText = !perm ? '-' : (
        perm.geminiInstalled === false ? t('notInstalled')
          : `${perm.geminiRunning ? t('running') : t('installedStopped')}${perm.activeUserAlias ? ` · ${t('accountPrefix')}: ${perm.activeUserAlias}` : ''}`
      )
      const screenText = !perm ? '-' : (
        perm.screenLocked ? t('screenLocked') : (perm.displayAsleep ? t('screenAsleep') : t('screenNormal'))
      )
      const helperShortSha = diag && diag.helperSha256 ? diag.helperSha256.slice(0, 12) : null
      const helperStateText = !diag ? '-' : (
        helperShortSha
          ? `${diag.helperCompiled ? t('helperCompiled') : t('helperUpToDate')} · ${helperShortSha}`
          : t('helperMissing')
      )

      const copyablePathRow = (key, path) => h('div', {
        key,
        style: {
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          padding: '4px 8px',
          borderRadius: 6,
          background: surface,
          border: `1px solid ${border}`,
          marginTop: 6,
        },
      },
        h('code', { style: { fontFamily: mono, fontSize: '0.78rem', overflowWrap: 'anywhere' } }, path),
        Btn({
          label: copiedKey === key ? t('copied') : t('copy'),
          onClick: () => handleCopy(key, path),
          compact: true,
        }),
      )

      const syncBadge = !folders ? null : (
        !folders.readable ? Badge('neutral', t('unreadable'))
          : (folders.inSync ? Badge('ok', t('inSync')) : Badge('warn', t('outOfSync')))
      )

      return h('section', { style: cardStyle, 'data-testid': 'gemini-dock-panel' },
        // Header
        h('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
            h('h2', { style: { margin: 0, fontSize: '0.98rem', fontWeight: 600 } }, t('title')),
            Badge(overallTone, overallLabel),
            data && data.checkedAt
              ? h('span', { style: { fontSize: '0.75rem', color: muted } }, `${t('checkedAt')}: ${formatTime(data.checkedAt)}`)
              : null,
          ),
          h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6 } },
            Btn({
              label: busy === 'check' ? t('checking') : t('recheck'),
              onClick: () => { setNotice(null); loadStatus() },
              disabled: Boolean(busy) || loading,
            }),
            Btn({
              label: t('openGemini'),
              onClick: () => handleOpen('gemini'),
              disabled: Boolean(busy) || (data && data.platform && !data.platform.supported),
            }),
            Btn({
              label: t('openAccessibility'),
              onClick: () => handleOpen('accessibility'),
              disabled: Boolean(busy) || (data && data.platform && !data.platform.supported),
            }),
          ),
        ),

        notice ? h('div', {
          role: 'status',
          style: {
            marginTop: 10,
            padding: '8px 10px',
            borderRadius: 6,
            fontSize: '0.82rem',
            color: (toneColors[notice.tone] || toneColors.neutral).fg,
            background: (toneColors[notice.tone] || toneColors.neutral).bg,
            border: `1px solid ${(toneColors[notice.tone] || toneColors.neutral).bd}`,
            whiteSpace: 'pre-wrap',
            overflowWrap: 'anywhere',
          },
        }, notice.text) : null,

        loading ? h('p', { style: { margin: '12px 0 0', fontSize: '0.84rem', color: muted } }, t('loading')) : null,
        !loading && error ? h('p', { role: 'alert', style: { margin: '12px 0 0', fontSize: '0.84rem', color: toneColors.err.fg } }, error) : null,

        !loading && data ? h('div', null,
          // 1. Permissions & runtime
          h('div', { style: sectionStyle },
            h('h3', { style: subHeadingStyle }, t('permSection')),
            h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: 8 } },
              kvRow(t('accessibility'), perm.trusted ? Badge('ok', t('trustedYes')) : (perm.exitCode === 10 ? Badge('warn', t('trustedNo')) : Badge('err', t('trustedUnknown')))),
              kvRow(t('geminiApp'), geminiText),
              kvRow(t('screen'), screenText),
              kvRow(t('mcp'), mcp ? `${mcp.serverName} · ${mcp.state}${mcp.toolCount ? ` (${mcp.toolCount} ${t('toolsUnit')})` : ''}` : '-'),
              kvRow(t('helper'), helperStateText),
              kvRow(t('stateDir'), h('code', { style: { fontFamily: mono, fontSize: '0.76rem' } }, diag ? diag.stateDir : '-')),
            ),
            (!perm.trusted || perm.error) ? h('div', {
              style: {
                marginTop: 10,
                padding: '10px 12px',
                borderRadius: 8,
                background: (perm.exitCode === 10 ? toneColors.warn : toneColors.err).bg,
                border: `1px solid ${(perm.exitCode === 10 ? toneColors.warn : toneColors.err).bd}`,
                fontSize: '0.82rem',
              },
            },
              h('div', { style: { marginBottom: 4, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } },
                perm.exitCode === 10 ? t('tccSteps') : (perm.hint || perm.error || t('notReady'))
              ),
              perm.exitCode === 10 ? h('div', null,
                copyablePathRow('station', perm.stationAppPath),
                copyablePathRow('helper', perm.helperBin),
              ) : null,
            ) : null,
          ),

          // 2. Mounted folders & sync
          h('div', { style: sectionStyle },
            h('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 } },
              h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
                h('h3', { style: { ...subHeadingStyle, margin: 0 } }, t('foldersSection')),
                syncBadge,
              ),
              Btn({
                label: busy === 'sync' ? t('syncing') : t('syncFolders'),
                onClick: handleSync,
                disabled: Boolean(busy),
                compact: true,
              }),
            ),

            // Connected in Gemini.app
            h('div', { style: { fontSize: '0.8rem', fontWeight: 500, color: muted, marginBottom: 4 } }, t('connectedTitle')),
            folders.connected.length === 0
              ? h('p', { style: { margin: '0 0 10px', fontSize: '0.82rem', color: muted } }, t('connectedEmpty'))
              : h('ul', { style: { listStyle: 'none', margin: '0 0 10px', padding: 0, display: 'flex', flexDirection: 'column', gap: 6 } },
                folders.connected.map((dir) => {
                  const isPreparingThis = busy === `prepare:${dir}`
                  return h('li', {
                    key: dir,
                    style: {
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      padding: '6px 10px',
                      borderRadius: 8,
                      background: surface,
                      border: `1px solid ${border}`,
                    },
                  },
                    h('code', { style: { fontFamily: mono, fontSize: '0.8rem', overflowWrap: 'anywhere' } }, dir),
                    Btn({
                      label: isPreparingThis ? t('preparing') : t('prepareSlot'),
                      onClick: () => handlePrepare(dir),
                      disabled: Boolean(busy) || !perm.trusted,
                      title: perm.trusted ? t('prepareHint') : t('prepareNeedTcc'),
                      compact: true,
                    }),
                  )
                }),
              ),

            // DSH workspaces comparison
            h('div', { style: { fontSize: '0.8rem', fontWeight: 500, color: muted, marginBottom: 4 } }, t('workspacesTitle')),
            folders.workspaces.length === 0
              ? h('p', { style: { margin: '0 0 10px', fontSize: '0.82rem', color: muted } }, t('workspacesEmpty'))
              : h('ul', { style: { listStyle: 'none', margin: '0 0 10px', padding: 0, display: 'flex', flexDirection: 'column', gap: 6 } },
                folders.workspaces.map((ws) => {
                  const badge = ws.mode === 'exact'
                    ? Badge('ok', t('modeExact'))
                    : (ws.mode === 'parent' ? Badge('ok', t('modeParent')) : Badge('warn', t('modeUnconnected')))
                  return h('li', {
                    key: ws.path,
                    style: {
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      padding: '6px 10px',
                      borderRadius: 8,
                      background: surface,
                      border: `1px solid ${border}`,
                    },
                  },
                    h('div', { style: { display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, flex: '1 1 220px' } },
                      h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
                        h('span', { style: { fontSize: '0.84rem', fontWeight: 500 } }, ws.title),
                        badge,
                      ),
                      h('code', { style: { fontFamily: mono, fontSize: '0.76rem', color: muted, overflowWrap: 'anywhere' } }, ws.path),
                      ws.mode === 'parent' && ws.mountDir
                        ? h('span', { style: { fontSize: '0.74rem', color: muted } }, `↳ ${ws.mountDir}`)
                        : null,
                    ),
                    ws.mode === 'unconnected'
                      ? Btn({
                        label: copiedKey === `ws:${ws.path}` ? t('copied') : t('copyPath'),
                        onClick: () => handleCopy(`ws:${ws.path}`, ws.path),
                        compact: true,
                      })
                      : null,
                  )
                }),
              ),

            // Pool status summary
            h('div', { style: { fontSize: '0.8rem', fontWeight: 500, color: muted, marginBottom: 4 } }, t('poolTitle')),
            h('pre', {
              style: {
                margin: '0 0 8px',
                padding: '8px 10px',
                borderRadius: 8,
                background: surface,
                border: `1px solid ${border}`,
                fontFamily: mono,
                fontSize: '0.76rem',
                lineHeight: 1.45,
                whiteSpace: 'pre-wrap',
                overflowWrap: 'anywhere',
              },
            }, (pool && (pool.output || pool.stderr)) ? (pool.output || pool.stderr) : t('poolEmpty')),

            h('p', { style: { margin: 0, fontSize: '0.76rem', color: muted, lineHeight: 1.5 } }, t('footnote')),
          ),
        ) : null,
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        if (ctx.locale && typeof ctx.locale.register === 'function') {
          ctx.effect(() => ctx.locale.register(LOCALE_NS, dictionaries))
        }
        const translate = (key) => {
          try {
            if (ctx.locale && typeof ctx.locale.bind === 'function') {
              const bound = ctx.locale.bind(LOCALE_NS)(key)
              if (bound && bound !== key) return bound
            }
          } catch {}
          const lang = String((ctx.locale && (ctx.locale.language || ctx.locale.locale)) || 'zh').toLowerCase()
          const dict = lang.startsWith('en') ? dictionaries.en : dictionaries.zh
          return dict[key] || dictionaries.zh[key] || key
        }
        ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register(
          { name: 'plugins.bundle.config', key: BUNDLE_KEY, locale: LOCALE_NS },
          (ownerProps) => {
            if (ownerProps && ownerProps.view === 'summary') return null
            return h(Panel, { translate })
          }
        ))
      },
    }
  },
})
