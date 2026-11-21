import { randomUUID } from 'node:crypto'
import {
  linkSync, lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'

const MAX_REQUEST_BYTES = 2048
const MAX_ACTIVE_MS = 12 * 60_000
const REQUEST_STATES = new Set(['QUEUED', 'RUNNING', 'SUCCEEDED', 'PARTIAL', 'FAILED'])
const TERMINAL_STATES = new Set(['SUCCEEDED', 'PARTIAL', 'FAILED'])
const ERROR_CODE = /^[A-Z][A-Z0-9_]{2,63}$/u
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu

const fail = code => { throw new Error(code) }

export const zhuzhe016ShadowRequestPaths = dataPath => {
  if (!dataPath) return null
  const directory = dirname(dataPath)
  return {
    marker: join(directory, 'zhuzhe-016-shadow-request'),
    state: join(directory, 'zhuzhe-016-shadow-request-state.json'),
  }
}

const assertPrivateDirectory = directory => {
  const stat = lstatSync(directory)
  if (!stat.isDirectory() || stat.isSymbolicLink()
    || (process.platform !== 'win32' && (
      stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0
    ))) fail('ZHUZHE_SHADOW_REQUEST_STORE_UNSAFE')
}

const readPrivateFile = path => {
  const stat = lstatSync(path)
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_REQUEST_BYTES
    || (process.platform !== 'win32' && (
      stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0
    ))) fail('ZHUZHE_SHADOW_REQUEST_STORE_UNSAFE')
  return JSON.parse(readFileSync(path, 'utf8'))
}

const isoTime = value => {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))
    || new Date(value).toISOString() !== value) {
    fail('ZHUZHE_SHADOW_REQUEST_INVALID')
  }
  return value
}

const normalizedRequest = value => {
  if (value?.schemaVersion !== 1 || !UUID.test(value.id)
    || !REQUEST_STATES.has(value.state)) fail('ZHUZHE_SHADOW_REQUEST_INVALID')
  const request = {
    schemaVersion: 1, id: value.id,
    state: value.state, requestedAt: isoTime(value.requestedAt),
  }
  if (value.startedAt !== undefined) request.startedAt = isoTime(value.startedAt)
  if (value.completedAt !== undefined) request.completedAt = isoTime(value.completedAt)
  if (value.errorCode !== undefined) {
    if (typeof value.errorCode !== 'string' || !ERROR_CODE.test(value.errorCode)) {
      fail('ZHUZHE_SHADOW_REQUEST_INVALID')
    }
    request.errorCode = value.errorCode
  }
  if (request.state === 'RUNNING' && !request.startedAt) {
    fail('ZHUZHE_SHADOW_REQUEST_INVALID')
  }
  if (TERMINAL_STATES.has(request.state) && !request.completedAt) {
    fail('ZHUZHE_SHADOW_REQUEST_INVALID')
  }
  return request
}

const readIfPresent = path => {
  try { return normalizedRequest(readPrivateFile(path)) }
  catch (error) {
    if (error?.code === 'ENOENT') return null
    if (error instanceof SyntaxError) fail('ZHUZHE_SHADOW_REQUEST_INVALID')
    throw error
  }
}

const publicRequest = request => {
  if (!request) return null
  const { schemaVersion, ...publicFields } = request
  return publicFields
}

const withTimeout = (request, now) => {
  if (request && !TERMINAL_STATES.has(request.state)
    && now.getTime() - Date.parse(request.requestedAt) > MAX_ACTIVE_MS) {
    return {
      ...request, state: 'FAILED', completedAt: now.toISOString(),
      errorCode: 'ZHUZHE_SHADOW_REQUEST_TIMEOUT',
    }
  }
  return request
}

export const loadZhuzhe016ShadowRequest = (paths, now = new Date()) => {
  if (!paths) return null
  assertPrivateDirectory(dirname(paths.marker))
  // The marker represents a newer request while an earlier result remains in state.
  const marker = readIfPresent(paths.marker)
  const state = readIfPresent(paths.state)
  const selected = marker ?? state
  return publicRequest(withTimeout(selected, now))
}

export const queueZhuzhe016ShadowRequest = (paths, now = new Date()) => {
  if (!paths) fail('ZHUZHE_SHADOW_REQUEST_UNAVAILABLE')
  assertPrivateDirectory(dirname(paths.marker))
  const existing = loadZhuzhe016ShadowRequest(paths, now)
  if (existing && !TERMINAL_STATES.has(existing.state)) return existing
  const oldMarker = readIfPresent(paths.marker)
  if (oldMarker) {
    // A stopped path unit must not leave the button permanently stuck.
    if (now.getTime() - Date.parse(oldMarker.requestedAt) <= MAX_ACTIVE_MS) {
      return publicRequest(oldMarker)
    }
    // Only the exact expired marker may be removed; the service may have claimed it.
    const stillPresent = readIfPresent(paths.marker)
    if (stillPresent?.id === oldMarker.id) {
      try { unlinkSync(paths.marker) }
      catch (error) {
        if (error?.code !== 'ENOENT') throw error
        return loadZhuzhe016ShadowRequest(paths, now)
      }
    } else return loadZhuzhe016ShadowRequest(paths, now)
  }
  const next = normalizedRequest({
    schemaVersion: 1, id: randomUUID(),
    state: 'QUEUED', requestedAt: now.toISOString(),
  })
  const temporary = join(dirname(paths.marker), `.zhuzhe-016-request-${next.id}.tmp`)
  try {
    writeFileSync(temporary, `${JSON.stringify(next)}\n`, { flag: 'wx', mode: 0o600 })
    // An atomic hard link makes the complete request visible to systemd.path.
    linkSync(temporary, paths.marker)
  } catch (error) {
    if (error?.code === 'EEXIST') {
      const pending = loadZhuzhe016ShadowRequest(paths, now)
      if (pending && !TERMINAL_STATES.has(pending.state)) return pending
    }
    throw error
  } finally {
    try { unlinkSync(temporary) } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
  }
  return publicRequest(next)
}

const writeState = (paths, request) => {
  assertPrivateDirectory(dirname(paths.state))
  const next = normalizedRequest(request)
  const temporary = join(dirname(paths.state), `.zhuzhe-016-state-${randomUUID()}.tmp`)
  try {
    writeFileSync(temporary, `${JSON.stringify(next)}\n`, { flag: 'wx', mode: 0o600 })
    renameSync(temporary, paths.state)
  } finally {
    try { unlinkSync(temporary) } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
  }
  return publicRequest(next)
}

export const beginZhuzhe016ShadowRequest = (paths, now = new Date()) => {
  if (!paths) return null
  assertPrivateDirectory(dirname(paths.marker))
  const marker = readIfPresent(paths.marker)
  if (!marker) return null // Scheduled refresh; it is not a manual request.
  if (marker.state !== 'QUEUED') fail('ZHUZHE_SHADOW_REQUEST_INVALID')
  // The service is serialized by systemd and flock. Claiming removes PathExists.
  renameSync(paths.marker, paths.state)
  return writeState(paths, {
    ...marker, state: 'RUNNING', startedAt: now.toISOString(),
  })
}

export const finishZhuzhe016ShadowRequest = (
  paths, activeRequest, state, { now = new Date(), errorCode } = {},
) => {
  if (!paths || !activeRequest) return null
  if (!TERMINAL_STATES.has(state)) fail('ZHUZHE_SHADOW_REQUEST_INVALID')
  const current = readIfPresent(paths.state)
  if (current?.id !== activeRequest.id || current.state !== 'RUNNING') {
    fail('ZHUZHE_SHADOW_REQUEST_STATE_CHANGED')
  }
  return writeState(paths, {
    ...current, state, completedAt: now.toISOString(),
    ...(errorCode ? { errorCode } : {}),
  })
}
