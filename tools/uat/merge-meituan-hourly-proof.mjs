import { mkdtempSync, openSync, closeSync, existsSync, lstatSync, readFileSync, readSync, realpathSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const hotelId = '6a3cc0e8-7915-45dd-abe2-52aba7ae6ab9'
const tenantId = '10000000-0000-4000-8000-000000000001'
const source = 'MEITUAN_OFFICIAL_ORDER_EXPORT'
const hourMs = 3_600_000
const maxBytes = 1_000_000
const timestamp = value => typeof value === 'string' && /T\d{2}:\d{2}.*(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? Date.parse(value) : NaN

function assert(condition, code) {
  if (!condition) throw new Error(code)
}

export function mergeMeituanHourlyProof(ledger, proof, now = Date.now()) {
  assert(ledger?.version === 1 && ledger.tenantId === tenantId && ledger.hotelId === hotelId
    && ledger.source === 'VERIFIED_MEITUAN_REPORT' && ledger.days && typeof ledger.days === 'object'
    && !Array.isArray(ledger.days), 'LEDGER_SCOPE_INVALID')
  assert(proof?.version === 1 && proof.tenantId === tenantId && proof.hotelId === hotelId
    && proof.platformCode === 'MEITUAN' && proof.poiId === '1492755909' && proof.source === source, 'PROOF_SCOPE_INVALID')

  const { businessDate, observedAt, verifiedThroughHour, fileSha256, orderCount, pendingHours, hourly } = proof
  assert(proof.basis === 'SAME_NIGHT_REALIZED_PURCHASE_HOUR_AT_EXPORT' && proof.fullScopeConfirmed === true
    && proof.expectedCount === orderCount, 'PROOF_EXPORT_COVERAGE_UNCONFIRMED')
  const beginning = typeof businessDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(businessDate)
    ? Date.parse(`${businessDate}T00:00:00+08:00`) : NaN
  const observed = timestamp(observedAt)
  assert(Number.isFinite(beginning) && new Date(beginning + 8 * hourMs).toISOString().slice(0, 10) === businessDate
    && Number.isInteger(verifiedThroughHour) && verifiedThroughHour >= 1 && verifiedThroughHour <= 24
    && observed >= beginning + verifiedThroughHour * hourMs && observed <= now, 'PROOF_TIME_INVALID')
  assert(typeof fileSha256 === 'string' && /^[a-f0-9]{64}$/.test(fileSha256)
    && Number.isSafeInteger(orderCount) && orderCount >= 0 && orderCount <= 10_000
    && hourly && typeof hourly === 'object' && !Array.isArray(hourly)
    && Array.isArray(pendingHours), 'PROOF_SHAPE_INVALID')
  const pending = new Set(pendingHours)
  assert(pending.size === pendingHours.length && [...pending].every(hour => Number.isInteger(hour)
    && hour >= 1 && hour <= verifiedThroughHour), 'PROOF_PENDING_INVALID')

  const existing = ledger.days[businessDate]
  const previousEvidence = existing?.evidence
  const lastObserved = Date.parse(previousEvidence?.observedAt)
  if (previousEvidence?.source === source && Number.isFinite(lastObserved)) {
    assert(observed >= lastObserved && verifiedThroughHour >= previousEvidence.verifiedThroughHour, 'PROOF_OLDER_THAN_STORED')
    if (observed === lastObserved) {
      assert(fileSha256 === previousEvidence.fileSha256 && verifiedThroughHour === previousEvidence.verifiedThroughHour,
        'PROOF_SAME_TIME_CONFLICT')
      return ledger
    }
  }

  const nextHourly = { ...existing?.hourly }
  assert(Object.keys(hourly).length + pending.size === verifiedThroughHour, 'PROOF_HOURLY_COVERAGE_INVALID')
  for (let hour = 1; hour <= verifiedThroughHour; hour++) {
    if (pending.has(hour)) {
      assert(!Object.hasOwn(hourly, hour), 'PROOF_HOUR_PENDING_CONFLICT')
      delete nextHourly[hour]
      continue
    }
    const value = hourly[hour]
    const verified = timestamp(value?.verifiedAt)
    assert(value?.hour === hour && value.verified === true && Number.isSafeInteger(value.netRooms)
      && value.netRooms >= 0 && value.netRooms <= 10_000 && verified >= observed && verified <= now, 'PROOF_HOUR_INVALID')
    nextHourly[hour] = { hour, netRooms: value.netRooms, verified: true, verifiedAt: new Date(verified).toISOString() }
  }

  const evidence = { source, fileSha256, observedAt: new Date(observed).toISOString(), orderCount, verifiedThroughHour,
    pendingHours: [...pending].sort((a, b) => a - b) }
  return { ...ledger, days: { ...ledger.days, [businessDate]: { ...existing, businessDate, evidence, hourly: nextHourly } } }
}

function readLedger(path) {
  const stat = lstatSync(path)
  assert(stat.isFile() && stat.nlink === 1 && stat.size <= maxBytes, 'LEDGER_FILE_INVALID')
  return JSON.parse(readFileSync(path, 'utf8'))
}

function main() {
  const [rawPath] = process.argv.slice(2)
  assert(rawPath && process.argv.length === 3 && process.stdin.isTTY !== true, 'USAGE_LEDGER_PATH_AND_PROOF_STDIN')
  const path = resolve(rawPath)
  const input = Buffer.alloc(16_385)
  let length = 0
  while (length < input.length) {
    const bytes = readSync(0, input, length, input.length - length)
    if (bytes === 0) break
    length += bytes
  }
  assert(length < input.length, 'PROOF_SIZE_INVALID')
  const proof = JSON.parse(input.toString('utf8', 0, length))
  let lock
  let temporary
  try {
    lock = openSync(`${path}.import-lock`, 'wx', 0o600)
    const ledger = readLedger(path)
    const next = mergeMeituanHourlyProof(ledger, proof)
    if (next !== ledger) {
      const contents = JSON.stringify(next)
      assert(Buffer.byteLength(contents) <= maxBytes, 'LEDGER_SIZE_INVALID')
      temporary = mkdtempSync(join(dirname(path), '.meituan-proof-'))
      const newFile = join(temporary, 'proof.json')
      writeFileSync(newFile, contents, { mode: 0o600, flag: 'wx' })
      renameSync(newFile, path)
    }
    const saved = next.days[proof.businessDate]
    process.stdout.write(JSON.stringify({ imported: next !== ledger, businessDate: proof.businessDate,
      verifiedThroughHour: saved.evidence.verifiedThroughHour, pendingHours: saved.evidence.pendingHours }) + '\n')
  } finally {
    if (temporary) {
      // Directory contains only the temporary file and is private to this invocation.
      rmSync(join(temporary, 'proof.json'), { force: true })
      rmdirSync(temporary)
    }
    if (lock !== undefined) {
      closeSync(lock)
      rmSync(`${path}.import-lock`, { force: true })
    }
  }
}

if (process.argv[1] && existsSync(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try { main() }
  catch (error) {
    process.stderr.write((/^[A-Z_]{3,80}$/.test(error.message) ? error.message : 'MEITUAN_ORDER_PROOF_IMPORT_FAILED') + '\n')
    process.exitCode = 1
  }
}
