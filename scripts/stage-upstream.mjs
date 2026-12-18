#!/usr/bin/env node
/**
 * Stage the pinned upstream GeminiDock files into `vendor/geminidock/` and
 * `LICENSE.upstream`, verifying every file against `upstream/geminidock.lock.json`.
 *
 * Flags:
 *   --check          Verify staged outputs match the lockfile (no network, no writes).
 *   --source <dir>   Read upstream files from a local checkout instead of `upstream/geminidock`.
 *   --no-fetch       Fail instead of fetching when the local checkout is absent or outdated.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const LOCK_PATH = join(REPO_ROOT, 'upstream', 'geminidock.lock.json')

export function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex')
}

function readLock(lockPath = LOCK_PATH) {
  const lock = JSON.parse(readFileSync(lockPath, 'utf8'))
  if (!lock || typeof lock !== 'object' || !Array.isArray(lock.files) || lock.files.length === 0) {
    throw new Error(`Invalid lockfile: ${lockPath}`)
  }
  if (!/^[0-9a-f]{40,64}$/.test(lock.commit ?? '')) {
    throw new Error(`Invalid lockfile commit: ${lock.commit}`)
  }
  return lock
}

function parseMode(modeStr) {
  const parsed = Number.parseInt(String(modeStr), 8)
  if (!Number.isInteger(parsed)) {
    throw new Error(`Invalid file mode in lockfile: ${modeStr}`)
  }
  return parsed & 0o777
}

function runGit(args, cwd) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

function gitHead(dir) {
  try {
    return runGit(['rev-parse', 'HEAD'], dir)
  } catch {
    return ''
  }
}

function ensureGitCheckout(upstreamDir, lock, { allowFetch }) {
  const hasGit = existsSync(join(upstreamDir, '.git'))
  if (hasGit && gitHead(upstreamDir) === lock.commit) {
    return
  }
  if (!allowFetch) {
    const current = hasGit ? gitHead(upstreamDir) || '(unborn)' : '(missing)'
    throw new Error(
      `Upstream checkout at ${upstreamDir} is ${current}, expected ${lock.commit} (${lock.tag}). ` +
      'Run without --no-fetch or pass --source <dir>.'
    )
  }
  if (hasGit) {
    const dirty = runGit(['status', '--porcelain'], upstreamDir)
    if (dirty) {
      throw new Error(`Refusing to update dirty upstream checkout at ${upstreamDir}. Clean or remove it first.`)
    }
  } else {
    if (existsSync(upstreamDir)) {
      rmSync(upstreamDir, { recursive: true, force: true })
    }
    mkdirSync(upstreamDir, { recursive: true })
    runGit(['init', '--quiet'], upstreamDir)
    runGit(['remote', 'add', 'origin', lock.repository], upstreamDir)
  }

  let fetchedCommit = ''
  if (lock.tag) {
    try {
      runGit(['fetch', '--quiet', '--depth', '1', 'origin', `refs/tags/${lock.tag}:refs/tags/${lock.tag}`], upstreamDir)
      fetchedCommit = runGit(['rev-parse', `${lock.tag}^{commit}`], upstreamDir)
    } catch {
      fetchedCommit = ''
    }
  }
  if (fetchedCommit !== lock.commit) {
    runGit(['fetch', '--quiet', '--depth', '1', 'origin', lock.commit], upstreamDir)
    fetchedCommit = runGit(['rev-parse', 'FETCH_HEAD^{commit}'], upstreamDir)
  }
  if (fetchedCommit !== lock.commit) {
    throw new Error(`Fetched commit ${fetchedCommit} does not match locked commit ${lock.commit}`)
  }
  runGit(['checkout', '--quiet', '--detach', lock.commit], upstreamDir)
}

function listFilesRecursive(rootDir, currentDir = rootDir, acc = []) {
  if (!existsSync(currentDir)) return acc
  for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
    const full = join(currentDir, entry.name)
    if (entry.isDirectory()) {
      listFilesRecursive(rootDir, full, acc)
    } else {
      acc.push(relative(rootDir, full).replaceAll('\\', '/'))
    }
  }
  return acc
}

export function verifyStaged({ repoRoot = REPO_ROOT, lockPath = LOCK_PATH } = {}) {
  const lock = readLock(lockPath)
  const expectedVendor = new Set()
  const errors = []

  for (const entry of lock.files) {
    const destPath = join(repoRoot, entry.dest)
    if (entry.dest.startsWith('vendor/')) {
      expectedVendor.add(entry.dest.slice('vendor/'.length))
    }
    if (!existsSync(destPath)) {
      errors.push(`Missing staged file: ${entry.dest}`)
      continue
    }
    const actualSha = sha256File(destPath)
    if (actualSha !== entry.sha256) {
      errors.push(`SHA-256 mismatch for ${entry.dest}: got ${actualSha}, expected ${entry.sha256}`)
    }
    const expectedMode = parseMode(entry.mode)
    const actualMode = statSync(destPath).mode & 0o777
    if ((expectedMode & 0o111) !== 0 && (actualMode & 0o111) === 0) {
      errors.push(`Expected executable bit on ${entry.dest} (mode 0${actualMode.toString(8)})`)
    }
  }

  const vendorDir = join(repoRoot, 'vendor')
  const actualVendor = listFilesRecursive(vendorDir)
  for (const rel of actualVendor) {
    if (!expectedVendor.has(rel)) {
      errors.push(`Unexpected file under vendor/: ${rel}`)
    }
  }

  if (errors.length > 0) {
    throw new Error(errors.join('\n'))
  }
  return lock
}

export function stageUpstream({
  repoRoot = REPO_ROOT,
  lockPath = LOCK_PATH,
  sourceDir,
  allowFetch = true,
} = {}) {
  const lock = readLock(lockPath)
  const explicitSource = Boolean(sourceDir)
  const upstreamDir = resolve(sourceDir ?? join(repoRoot, 'upstream', 'geminidock'))

  if (!explicitSource) {
    ensureGitCheckout(upstreamDir, lock, { allowFetch })
  } else if (!existsSync(upstreamDir)) {
    throw new Error(`Upstream source directory does not exist: ${upstreamDir}`)
  }

  // Verify every source file before mutating vendor/ or LICENSE.upstream.
  for (const entry of lock.files) {
    const srcPath = join(upstreamDir, entry.source)
    if (!existsSync(srcPath)) {
      throw new Error(`Missing upstream file: ${srcPath}`)
    }
    const actualSha = sha256File(srcPath)
    if (actualSha !== entry.sha256) {
      throw new Error(
        `Upstream SHA-256 mismatch for ${entry.source} (expected ${lock.tag} @ ${lock.commit}): ` +
        `got ${actualSha}, expected ${entry.sha256}`
      )
    }
  }

  const vendorDir = join(repoRoot, 'vendor')
  rmSync(vendorDir, { recursive: true, force: true })

  for (const entry of lock.files) {
    const srcPath = join(upstreamDir, entry.source)
    const destPath = join(repoRoot, entry.dest)
    mkdirSync(dirname(destPath), { recursive: true })
    copyFileSync(srcPath, destPath)
    chmodSync(destPath, parseMode(entry.mode))
  }

  verifyStaged({ repoRoot, lockPath })
  return lock
}

function parseCliArgs(argv) {
  const opts = { check: false, allowFetch: true, sourceDir: undefined }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--check') opts.check = true
    else if (arg === '--no-fetch') opts.allowFetch = false
    else if (arg === '--source') {
      const value = argv[i + 1]
      if (!value) throw new Error('--source requires a directory path')
      opts.sourceDir = value
      i += 1
    } else {
      throw new Error(`Unknown argument: ${arg}`)
    }
  }
  return opts
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const opts = parseCliArgs(process.argv.slice(2))
    if (opts.check) {
      const lock = verifyStaged()
      console.error(`Verified ${lock.files.length} staged files (${lock.tag} @ ${lock.commit.slice(0, 7)}).`)
    } else {
      const lock = stageUpstream({ sourceDir: opts.sourceDir, allowFetch: opts.allowFetch })
      console.error(`Staged ${lock.files.length} files from geminidock ${lock.tag} (${lock.commit.slice(0, 7)}).`)
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}
