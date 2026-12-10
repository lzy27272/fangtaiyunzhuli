#!/usr/bin/env node

import { lstatSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import { createOtaCloudAccountStore } from './ota-cloud-account-store.mjs'

const MAX_INPUT_BYTES = 128 * 1024
const MAX_HOTEL_FILE_BYTES = 1024 * 1024
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu
const fail = code => { throw new Error(code) }

const readHotels = dataPath => {
  if (typeof dataPath !== 'string' || !isAbsolute(dataPath)) fail('OTA_CLOUD_ACCOUNT_IMPORT_CONFIG_INVALID')
  const path = join(dirname(dataPath), 'simulation-hotels.json')
  let raw
  try {
    const stat = lstatSync(path)
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_HOTEL_FILE_BYTES) {
      fail('OTA_CLOUD_ACCOUNT_IMPORT_HOTELS_INVALID')
    }
    raw = JSON.parse(readFileSync(path, 'utf8'))
  } catch { fail('OTA_CLOUD_ACCOUNT_IMPORT_HOTELS_INVALID') }
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 100) fail('OTA_CLOUD_ACCOUNT_IMPORT_HOTELS_INVALID')
  const hotelIds = new Set()
  for (const hotel of raw) {
    if (!hotel || typeof hotel !== 'object' || Array.isArray(hotel)
      || typeof hotel.tenantId !== 'string' || !UUID.test(hotel.tenantId)
      || typeof hotel.hotelId !== 'string' || !UUID.test(hotel.hotelId)
      || typeof hotel.collectionEnabled !== 'boolean'
      || typeof hotel.lifecycleStatus !== 'string'
      || hotelIds.has(hotel.hotelId.toLowerCase())) fail('OTA_CLOUD_ACCOUNT_IMPORT_HOTELS_INVALID')
    hotelIds.add(hotel.hotelId.toLowerCase())
  }
  return raw
}

const readInput = async () => {
  if (process.stdin.isTTY) fail('OTA_CLOUD_ACCOUNT_IMPORT_STDIN_REQUIRED')
  const chunks = []
  let bytes = 0
  for await (const chunk of process.stdin) {
    bytes += chunk.length
    if (bytes > MAX_INPUT_BYTES) {
      chunk.fill(0)
      for (const previous of chunks) previous.fill(0)
      fail('OTA_CLOUD_ACCOUNT_IMPORT_TOO_LARGE')
    }
    chunks.push(chunk)
  }
  if (!bytes) fail('OTA_CLOUD_ACCOUNT_IMPORT_STDIN_REQUIRED')
  let values
  const joined = Buffer.concat(chunks)
  try { values = JSON.parse(joined.toString('utf8')) }
  catch { fail('OTA_CLOUD_ACCOUNT_IMPORT_JSON_INVALID') }
  finally { joined.fill(0); for (const chunk of chunks) chunk.fill(0) }
  if (!Array.isArray(values)) fail('OTA_CLOUD_ACCOUNT_IMPORT_JSON_INVALID')
  return values
}

const main = async () => {
  const args = process.argv.slice(2)
  if (args.length > 1 || (args.length === 1 && args[0] !== '--dry-run')) {
    fail('OTA_CLOUD_ACCOUNT_IMPORT_ARGS_INVALID')
  }
  const dryRun = args[0] === '--dry-run'
  const hotels = readHotels(process.env.OTA_REVIEW_DATA_PATH?.trim())
  const values = await readInput()
  const store = createOtaCloudAccountStore({
    path: process.env.OTA_CLOUD_ACCOUNTS_FILE?.trim() || undefined,
    secretKey: process.env.OTA_REVIEW_SECRET_KEY?.trim(),
    hotels,
  })
  return store.importAccounts(values, { dryRun })
}

try {
  process.stdout.write(`${JSON.stringify(await main())}\n`)
} catch (error) {
  const code = typeof error?.message === 'string' && /^OTA_CLOUD_ACCOUNT_[A-Z0-9_]{1,80}$/u.test(error.message)
    ? error.message : 'OTA_CLOUD_ACCOUNT_IMPORT_FAILED'
  process.stdout.write(`${JSON.stringify({ code })}\n`)
  process.exitCode = 1
}
