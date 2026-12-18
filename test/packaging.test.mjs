import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { stageUpstream, verifyStaged } from '../scripts/stage-upstream.mjs'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

describe('packaging and upstream staging', () => {
  it('verifies staged files and rejects tampered or unexpected vendor files', () => {
    const lock = verifyStaged({ repoRoot: REPO_ROOT })
    assert.equal(lock.tag, 'v1.4.2')

    const cliMode = statSync(join(REPO_ROOT, 'vendor', 'geminidock', 'gemini-app-run')).mode & 0o777
    assert.notEqual(cliMode & 0o111, 0, 'gemini-app-run must remain executable')

    const tmp = mkdtempSync(join(tmpdir(), 'dsh-gemini-dock-stage-'))
    try {
      cpSync(join(REPO_ROOT, 'upstream', 'geminidock.lock.json'), join(tmp, 'upstream', 'geminidock.lock.json'))
      cpSync(join(REPO_ROOT, 'vendor'), join(tmp, 'vendor'), { recursive: true })
      cpSync(join(REPO_ROOT, 'LICENSE.upstream'), join(tmp, 'LICENSE.upstream'))
      verifyStaged({ repoRoot: tmp, lockPath: join(tmp, 'upstream', 'geminidock.lock.json') })

      writeFileSync(join(tmp, 'vendor', 'geminidock', 'stray.txt'), 'nope')
      assert.throws(
        () => verifyStaged({ repoRoot: tmp, lockPath: join(tmp, 'upstream', 'geminidock.lock.json') }),
        /Unexpected file/
      )
      rmSync(join(tmp, 'vendor', 'geminidock', 'stray.txt'))

      const src = join(tmp, 'src')
      cpSync(join(REPO_ROOT, 'vendor', 'geminidock'), src, { recursive: true })
      cpSync(join(REPO_ROOT, 'LICENSE.upstream'), join(src, 'LICENSE'))
      stageUpstream({
        repoRoot: tmp,
        lockPath: join(tmp, 'upstream', 'geminidock.lock.json'),
        sourceDir: src,
        allowFetch: false,
      })

      writeFileSync(join(src, 'mcp_server.py'), '# tampered\n')
      assert.throws(
        () => stageUpstream({
          repoRoot: tmp,
          lockPath: join(tmp, 'upstream', 'geminidock.lock.json'),
          sourceDir: src,
          allowFetch: false,
        }),
        /SHA-256 mismatch/
      )
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('packs only the exact allowlisted files in npm pack --dry-run', () => {
    const raw = execFileSync('npm', ['pack', '--dry-run', '--json'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    })
    const parsed = JSON.parse(raw)
    const pack = Array.isArray(parsed) ? parsed[0] : (parsed['dsh-gemini-dock'] ?? parsed)
    const packedPaths = pack.files.map((f) => f.path).sort()
    const expected = [
      'LICENSE',
      'LICENSE.upstream',
      'README.md',
      'client.js',
      'cordis.patch.yml',
      'icon.svg',
      'index.mjs',
      'lib/core.mjs',
      'lib/web.mjs',
      'locale/en.json',
      'locale/zh.json',
      'package.json',
      'skills/gemini-app/SKILL.md',
      'vendor/geminidock/ax_helper.swift',
      'vendor/geminidock/gemini-app-run',
      'vendor/geminidock/mcp_server.py',
      'vendor/geminidock/run_status.py',
    ].sort()
    assert.deepEqual(packedPaths, expected)

    const cliEntry = pack.files.find((f) => f.path === 'vendor/geminidock/gemini-app-run')
    assert.ok(cliEntry, 'gemini-app-run entry must be present')
    assert.notEqual(cliEntry.mode & 0o111, 0, 'gemini-app-run must be executable inside tarball')
  })
})
