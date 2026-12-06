import { useEffect, useState } from 'react'
import { listPmsVendors, type PmsSystemCode, type PmsVendorOption } from '../api/business'

export const PMS_VENDOR_FALLBACK: PmsVendorOption[] = [
  { vendorKey: 'MEITUAN_BIEYANGHONG', pmsSystemCode: 'MEITUAN_BIEYANGHONG', pmsSystemName: '美团别样红 PMS', displayName: '美团别样红 PMS', verificationStatus: 'SUPPORTED' },
  { vendorKey: 'LUOPAN_CLOUD', pmsSystemCode: 'LUOPAN_CLOUD', pmsSystemName: '罗盘 PMS', displayName: '罗盘 PMS', verificationStatus: 'SUPPORTED' },
  { vendorKey: 'YILIAN_CLOUD', pmsSystemCode: 'YILIAN_CLOUD', pmsSystemName: '驿联云 PMS', displayName: '驿联云 PMS', verificationStatus: 'SUPPORTED' },
  { vendorKey: 'OTHER:住哲', pmsSystemCode: 'OTHER', pmsSystemName: '住哲', displayName: '住哲（旅智云） PMS', verificationStatus: 'SUPPORTED', portalUrl: 'https://sso.zhuzher.com/' },
  { vendorKey: 'OTHER:金天鹅', pmsSystemCode: 'OTHER', pmsSystemName: '金天鹅', displayName: '金天鹅 PMS', verificationStatus: 'SUPPORTED', portalUrl: 'https://pms.tianehui.cn/pms/' },
  { vendorKey: 'OTHER', pmsSystemCode: 'OTHER', pmsSystemName: '', displayName: '其他 PMS 厂家', verificationStatus: 'UNADAPTED' },
]

export function mergePmsVendorOptions(vendors: PmsVendorOption[]): PmsVendorOption[] {
  if (!Array.isArray(vendors) || vendors.some(option => !option || !option.vendorKey
    || !PMS_VENDOR_FALLBACK.some(item => item.pmsSystemCode === option.pmsSystemCode)
    || typeof option.pmsSystemName !== 'string' || typeof option.displayName !== 'string'
    || !['SUPPORTED', 'VERIFIED', 'UNADAPTED'].includes(option.verificationStatus))) {
    throw new Error('PMS_VENDOR_CATALOG_INVALID')
  }
  const unique = new Map(vendors.map(option => [option.vendorKey, option]))
  for (const fallback of PMS_VENDOR_FALLBACK) {
    if (!unique.has(fallback.vendorKey)) unique.set(fallback.vendorKey, fallback)
  }
  return [...unique.values()].filter(option => option.vendorKey !== 'OTHER')
    .concat(unique.get('OTHER')!)
}

export function pmsVendorKey(options: PmsVendorOption[], code: PmsSystemCode, name: string): string {
  const normalized = name.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()
  const alias = ['住哲', '旅智云', '住哲(旅智云)', '住哲 pms', '旅智云 pms', '住哲(旅智云) pms']
  const key = code !== 'OTHER' ? code : `OTHER:${alias.includes(normalized) ? '住哲' : normalized}`
  return options.find(option => option.vendorKey === key)?.vendorKey ?? 'OTHER'
}

export function pmsVendorStatus(option: PmsVendorOption): string {
  return option.verificationStatus === 'VERIFIED' ? '已验证厂家'
    : option.verificationStatus === 'UNADAPTED' ? option.vendorKey === 'OTHER' ? '可登记' : '待适配'
      : option.pmsSystemCode === 'MEITUAN_BIEYANGHONG' ? 'Cookie 直采' : '已支持'
}

export function pmsVendorDescription(option: PmsVendorOption): string {
  if (option.vendorKey === 'OTHER:住哲') return option.verificationStatus === 'VERIFIED'
    ? '已验证 016 试点接口；其他门店可预填模板，仍需完成本店授权和采集适配。'
    : '可配置住哲，本店授权与采集适配通过后启用。'
  if (option.vendorKey === 'OTHER:金天鹅') return option.verificationStatus === 'VERIFIED'
    ? '可沿用已验证报表接口；需配置本店门店范围并验证登录授权。'
    : '可配置金天鹅，需核对本店门店范围并验证登录授权和采集。'
  if (option.verificationStatus === 'VERIFIED') return '可沿用已验证厂家接口；新门店须独立配置登录并验证采集。'
  if (option.pmsSystemCode === 'MEITUAN_BIEYANGHONG') return '云端加密 Cookie 直采，无需安装门店软件。'
  if (option.pmsSystemCode === 'LUOPAN_CLOUD') return '沿用罗盘只读采集方式，使用本店登录资料验证。'
  if (option.pmsSystemCode === 'YILIAN_CLOUD') return '云端官方登录后加密更新授权令牌，使用本店资料验证。'
  if (option.verificationStatus === 'SUPPORTED') return '可沿用厂家接口；本店需独立配置登录并验证采集。'
  if (option.vendorKey !== 'OTHER') return '厂家已登记；采集与播报须完成本店适配和数据验证后启用。'
  return '可登记其他厂家；采集与播报须完成本店适配和数据验证后启用。'
}

export function usePmsVendorCatalog(canConfigure: boolean, tenantId?: string) {
  const key = canConfigure ? tenantId ?? 'DEFAULT' : 'READ_ONLY'
  const [result, setResult] = useState({ key, options: PMS_VENDOR_FALLBACK, error: '' })
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    if (!canConfigure) return
    let active = true
    setResult(previous => ({ key, options: previous.key === key ? previous.options : PMS_VENDOR_FALLBACK, error: '' }))
    listPmsVendors(tenantId).then(catalog => {
      if (tenantId && catalog.tenantId !== tenantId) throw new Error('PMS_VENDOR_CATALOG_SCOPE_INVALID')
      const options = mergePmsVendorOptions(catalog.vendors)
      if (active) setResult({ key, options, error: '' })
    }).catch(() => {
      if (active) setResult(previous => ({ key, options: previous.key === key ? previous.options : PMS_VENDOR_FALLBACK,
        error: '厂家目录暂时无法读取，可重试或先填写其他厂家；已登记名称不代表已验证。' }))
    })
    return () => { active = false }
  }, [canConfigure, tenantId, revision])
  const current = result.key === key ? result : { options: PMS_VENDOR_FALLBACK, error: '' }
  return { ...current, reload: () => setRevision(value => value + 1) }
}
