import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import {
  beginZhuzhe016ShadowRequest,
  finishZhuzhe016ShadowRequest,
  loadZhuzhe016ShadowRequest,
  queueZhuzhe016ShadowRequest,
  zhuzhe016ShadowRequestPaths,
} from '../../../tools/uat/zhuzhe-016-shadow-request.mjs'
import { zhuzhe016RefreshRequestState } from '../../../tools/uat/zhuzhe-016-shadow-refresh.mjs'

const at = (minutes = 0) => new Date(Date.parse('2026-11-21T08:00:00.000Z') + minutes * 60_000)
const fixture = run => {
  const root = mkdtempSync(join(tmpdir(), 'zhuzhe-shadow-request-'))
  try { return run(zhuzhe016ShadowRequestPaths(join(root, 'report-sources.json'))) }
  finally { rmSync(root, { recursive: true, force: true }) }
}

test('queues one private request, claims it for the service, and publishes terminal result', () => fixture(paths => {
  const queued = queueZhuzhe016ShadowRequest(paths, at())
  assert.equal(queued.state, 'QUEUED')
  assert.equal(existsSync(paths.marker), true)
  assert.equal(queueZhuzhe016ShadowRequest(paths, at(1)).id, queued.id)
  const active = beginZhuzhe016ShadowRequest(paths, at(2))
  assert.equal(active.id, queued.id)
  assert.equal(active.state, 'RUNNING')
  assert.equal(existsSync(paths.marker), false)
  assert.equal(queueZhuzhe016ShadowRequest(paths, at(3)).id, queued.id)
  const result = finishZhuzhe016ShadowRequest(paths, active, 'SUCCEEDED', { now: at(4) })
  assert.equal(result.state, 'SUCCEEDED')
  assert.equal(loadZhuzhe016ShadowRequest(paths, at(5)).state, 'SUCCEEDED')
  const next = queueZhuzhe016ShadowRequest(paths, at(6))
  assert.notEqual(next.id, queued.id)
  assert.equal(next.state, 'QUEUED')
}))

test('a run only succeeds when live metrics and the other sections were read', () => fixture(paths => {
  assert.equal(zhuzhe016RefreshRequestState({ liveKpi: 'READ', roomstate: 'READ', orders: 'READ',
    businessDaily: 'READ', nightAudit: 'READ' }), 'SUCCEEDED')
  assert.equal(zhuzhe016RefreshRequestState({ liveKpi: 'FAILED', roomstate: 'READ', orders: 'READ',
    businessDaily: 'READ', nightAudit: 'READ' }), 'PARTIAL')
  assert.equal(zhuzhe016RefreshRequestState({ liveKpi: 'FAILED', roomstate: 'FAILED', orders: 'FAILED',
    businessDaily: 'FAILED', nightAudit: 'FAILED' }), 'FAILED')
  const queued = queueZhuzhe016ShadowRequest(paths, at())
  const active = beginZhuzhe016ShadowRequest(paths, at(1))
  const result = finishZhuzhe016ShadowRequest(paths, active, 'PARTIAL', {
    now: at(2), errorCode: 'ZHUZHE_SHADOW_PARTIAL_FAILURE',
  })
  assert.equal(result.id, queued.id)
  assert.equal(result.state, 'PARTIAL')
  assert.equal(result.errorCode, 'ZHUZHE_SHADOW_PARTIAL_FAILURE')
  assert.throws(() => finishZhuzhe016ShadowRequest(paths, active, 'FAILED', { now: at(3) }),
    /ZHUZHE_SHADOW_REQUEST_STATE_CHANGED/u)
}))

test('a scheduled refresh has no manual request to claim', () => fixture(paths => {
  assert.equal(beginZhuzhe016ShadowRequest(paths, at()), null)
  assert.equal(loadZhuzhe016ShadowRequest(paths, at()), null)
}))

test('expired active request reports a timeout and allows a later request', () => fixture(paths => {
  const original = queueZhuzhe016ShadowRequest(paths, at())
  const active = beginZhuzhe016ShadowRequest(paths, at(1))
  assert.equal(active.id, original.id)
  const overdue = loadZhuzhe016ShadowRequest(paths, at(13))
  assert.equal(overdue.state, 'FAILED')
  assert.equal(overdue.errorCode, 'ZHUZHE_SHADOW_REQUEST_TIMEOUT')
  assert.notEqual(queueZhuzhe016ShadowRequest(paths, at(13)).id, original.id)
}))

test('an expired queued marker can be replaced after a stopped path unit', () => fixture(paths => {
  const original = queueZhuzhe016ShadowRequest(paths, at())
  assert.equal(loadZhuzhe016ShadowRequest(paths, at(13)).errorCode,
    'ZHUZHE_SHADOW_REQUEST_TIMEOUT')
  const retried = queueZhuzhe016ShadowRequest(paths, at(13))
  assert.notEqual(retried.id, original.id)
  assert.equal(retried.state, 'QUEUED')
  assert.equal(beginZhuzhe016ShadowRequest(paths, at(14)).id, retried.id)
}))

test('malformed or symlinked request files fail closed', () => fixture(paths => {
  writeFileSync(paths.marker, '{broken', { mode: 0o600 })
  assert.throws(() => loadZhuzhe016ShadowRequest(paths), /ZHUZHE_SHADOW_REQUEST_INVALID/u)
  rmSync(paths.marker)
  if (process.platform === 'win32') return // Windows requires developer-mode symlink privilege.
  const target = join(dirname(paths.marker), 'target.json')
  writeFileSync(target, '{}', { mode: 0o600 })
  symlinkSync(target, paths.marker)
  assert.throws(() => queueZhuzhe016ShadowRequest(paths), /ZHUZHE_SHADOW_REQUEST_STORE_UNSAFE/u)
}))
