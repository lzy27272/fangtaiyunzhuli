import { createHash } from 'node:crypto'

export const PMS_REPAIR_STALE_AFTER_MS = 90 * 60 * 1000

const LUOPAN_REPAIR_GUIDANCE_VERSION = 'LUOPAN_GUIDANCE_V1'
const YILIAN_REPAIR_GUIDANCE_VERSION = 'YILIAN_GUIDANCE_V2'
const YILIAN_AUTOMATIC_GUIDANCE_ERRORS = new Set([
  'YILIAN_SESSION_REAUTH_REQUIRED',
  'YILIAN_LOGIN_TIMEOUT',
  'YILIAN_CONFIRM_LOGIN_TIMEOUT',
  'YILIAN_BROWSER_LOGIN_FAILED',
  'YILIAN_REQUEST_TIMEOUT',
  'YILIAN_REQUEST_FAILED',
  'YILIAN_HTTP_ERROR',
  'YILIAN_EMPTY_RESPONSE',
  'YILIAN_RESPONSE_JSON_INVALID',
  'YILIAN_SHADOW_VALIDATION_FAILED',
  'YILIAN_TOKEN_PERSIST_FAILED',
  'YILIAN_SNAPSHOT_PERSIST_FAILED',
])

const luopanFailureLabel = (errorCode) => {
  switch (errorCode) {
    case 'LUOPAN_REAUTH_REQUIRED':
      return '罗盘登录会话已失效'
    case 'LUOPAN_FORECAST_TABLE_UNAVAILABLE':
      return '罗盘房态报表页未返回可识别表格'
    case 'LUOPAN_FORECAST_FORM_UNAVAILABLE':
      return '罗盘房态查询表单未正常加载'
    case 'LUOPAN_BUSINESS_DATE_UNAVAILABLE':
      return '罗盘营业日暂时无法读取'
    case 'LUOPAN_HOTEL_SCOPE_AMBIGUOUS':
    case 'LUOPAN_HOTEL_SCOPE_CHANGED':
    case 'LUOPAN_HOTEL_SCOPE_UNVERIFIED':
      return '罗盘门店范围需要重新确认'
    default:
      return '罗盘采集未完成，需要重新检测'
  }
}

export const luopanPmsRepairGuidance = (lastErrorCode) => {
  const normalized = typeof lastErrorCode === 'string'
    ? lastErrorCode.trim()
    : ''
  if (normalized === 'LUOPAN_REAUTH_REQUIRED') {
    return {
      diagnosis: luopanFailureLabel(normalized),
      captchaRequired: true,
      captchaText:
        '罗盘会话需重新核验；修复任务取得验证码图片后，系统会尝试私聊已授权修复人员。本条预警不代表验证码已送达。',
      action:
        '请本店管理员查看企业微信修复助手私聊，收到图片后直接回复“门店编号 验证码”；若未收到，请联系管理员在修复后台核对发送状态与绑定。',
    }
  }
  return {
    diagnosis: luopanFailureLabel(normalized),
    captchaRequired: false,
    captchaText:
      '未检测到登录失效，本次无需验证码，机器人不会发送无效验证码。',
    action:
      '进入修复后台检查罗盘官方页面并重新验证；若官网要求登录，系统会转入验证码流程。',
  }
}

export const yilianPmsRepairGuidance = (lastErrorCode, hotelCode = null) => {
  const normalized = typeof lastErrorCode === 'string'
    ? lastErrorCode.trim()
    : ''
  if ([
    'YILIAN_HUMAN_AUTHORIZATION_REQUIRED',
    'YILIAN_RISK_CONTROL_REQUIRED',
    'YILIAN_AUTHENTICATION_NOT_COMPLETED',
    'YILIAN_HOTEL_SELECTION_AMBIGUOUS',
    'YILIAN_DEPARTMENT_SELECTION_AMBIGUOUS',
    'YILIAN_SHIFT_SELECTION_UNAVAILABLE',
  ].includes(normalized)) {
    return {
      diagnosis: '驿联云要求验证码或额外安全确认',
      weComQuickRecoveryAvailable: false,
      action:
        /^[0-9]{3}$/u.test(String(hotelCode ?? ''))
          ? `系统已停止自动重试；请先在驿联云官网完成人工验证，再回到企业微信发送“恢复 ${hotelCode}”，无需登录本系统。`
          : '系统已停止自动重试；请先在驿联云官网完成人工验证，再通过企业微信重试。',
    }
  }
  if ([
    'YILIAN_CREDENTIALS_REJECTED',
    'YILIAN_CREDENTIALS_REQUIRED',
    'YILIAN_CREDENTIALS_INVALID',
  ].includes(normalized)) {
    return {
      diagnosis: '驿联云后台登录凭据需要更新',
      weComQuickRecoveryAvailable: false,
      action:
        '请在修复后台更新本门店账号密码；凭据只会加密保存，不会在页面回显。',
    }
  }
  if (
    normalized
    && !YILIAN_AUTOMATIC_GUIDANCE_ERRORS.has(normalized)
  ) {
    return {
      diagnosis: '驿联云自动恢复条件需要人工检查',
      weComQuickRecoveryAvailable: false,
      action:
        '自动重试已暂停；请在修复后台检查浏览器运行环境、官网页面和三个接口配置。',
    }
  }
  return {
    diagnosis: '驿联云采集会话需要云端恢复',
    weComQuickRecoveryAvailable: true,
    action:
      /^[0-9]{3}$/u.test(String(hotelCode ?? ''))
        ? `在企业微信点击“一键快速恢复”，或发送“恢复 ${hotelCode}”；系统会使用后台加密凭据自动重登，并在三个接口只读验证全部通过后恢复采集；无需登录修复后台。`
        : '系统会使用后台加密凭据自动重登，并在三个接口只读验证全部通过后恢复采集；无需登录修复后台。',
  }
}

export const pmsRepairNoticeMessageKey = ({
  hotel,
  incident,
  providerLastErrorCode = null,
}) => {
  const base = `${hotel.hotelId}:PMS_REPAIR_REQUIRED:${incident.incidentId}`
  if (hotel.pmsSystemCode === 'OTHER' && hotel.pmsSystemName === '金天鹅') {
    return `${base}:GOLDEN_SWAN_GUIDANCE_V1:${providerLastErrorCode ?? 'DATA'}`
  }
  if (hotel.pmsSystemCode === 'LUOPAN_CLOUD') {
    const mode = providerLastErrorCode === 'LUOPAN_REAUTH_REQUIRED'
      ? 'REAUTH'
      : 'NONAUTH'
    return `${base}:${LUOPAN_REPAIR_GUIDANCE_VERSION}:${mode}`
  }
  if (hotel.pmsSystemCode === 'YILIAN_CLOUD') {
    const mode = [
      'YILIAN_HUMAN_AUTHORIZATION_REQUIRED',
      'YILIAN_RISK_CONTROL_REQUIRED',
      'YILIAN_AUTHENTICATION_NOT_COMPLETED',
      'YILIAN_HOTEL_SELECTION_AMBIGUOUS',
      'YILIAN_DEPARTMENT_SELECTION_AMBIGUOUS',
      'YILIAN_SHIFT_SELECTION_UNAVAILABLE',
    ].includes(providerLastErrorCode)
      ? 'HUMAN'
      : [
        'YILIAN_CREDENTIALS_REJECTED',
        'YILIAN_CREDENTIALS_REQUIRED',
        'YILIAN_CREDENTIALS_INVALID',
      ].includes(providerLastErrorCode)
        ? 'CREDENTIALS'
        : 'AUTOMATIC'
    return `${base}:${YILIAN_REPAIR_GUIDANCE_VERSION}:${mode}`
  }
  return base
}

export const buildStoreRepairConsoleUrl = ({ publicOrigin, hotelCode }) => {
  if (!/^[0-9]{3}$/u.test(String(hotelCode ?? ''))) {
    throw new Error('PMS_REPAIR_HOTEL_CODE_INVALID')
  }
  const origin = new URL(String(publicOrigin ?? ''))
  if (
    origin.protocol !== 'https:'
    || origin.username
    || origin.password
  ) {
    throw new Error('PMS_REPAIR_PUBLIC_ORIGIN_INVALID')
  }
  const target = new URL('/ota-console/', origin.origin)
  target.searchParams.set('repairHotel', hotelCode)
  return target.toString()
}

const validTimestamp = (value) => {
  if (typeof value !== 'string' || value.trim() === '') return null
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

export const evaluatePmsRepair = ({
  monitor,
  trustedDeviceStatus = null,
  now = new Date(),
} = {}) => {
  const reasons = []
  const completeness = monitor?.completeness ?? 'UNAVAILABLE'
  const cutoffAt = validTimestamp(monitor?.cutoffAt)
  if (completeness !== 'COMPLETE' || !cutoffAt) {
    reasons.push({
      code: 'PMS_SNAPSHOT_INCOMPLETE',
      detail: 'PMS快照不完整',
    })
  }

  if (
    cutoffAt
    && now.getTime() - cutoffAt.getTime() > PMS_REPAIR_STALE_AFTER_MS
  ) {
    reasons.push({
      code: 'PMS_DATA_STALE',
      detail: 'PMS数据超过90分钟未更新',
    })
  }

  if (trustedDeviceStatus?.eligible) {
    const device = trustedDeviceStatus.device
    if (!device || device.reenrollRequired) {
      reasons.push({
        code: 'PMS_DEVICE_REENROLL_REQUIRED',
        detail: 'PMS采集设备需要重新绑定',
      })
    }
    if (device && device.scopeApprovalStatus !== 'APPROVED') {
      reasons.push({
        code: 'PMS_SCOPE_NOT_APPROVED',
        detail: 'PMS门店范围尚未授权',
      })
    }
  }

  return {
    required: reasons.length > 0,
    reasons,
    cutoffAt: cutoffAt?.toISOString() ?? null,
  }
}

export const pmsRepairIncidentFor = ({
  hotel,
  monitor,
  trustedDeviceStatus = null,
  now = new Date(),
}) => {
  const evaluation = evaluatePmsRepair({ monitor, trustedDeviceStatus, now })
  if (!evaluation.required) return null
  const reasonCodes = evaluation.reasons.map((reason) => reason.code).sort()
  const fingerprint = createHash('sha256')
    .update(JSON.stringify({
      hotelId: hotel.hotelId,
      reasonCodes,
      cutoffAt: evaluation.cutoffAt,
      deviceId: trustedDeviceStatus?.device?.deviceId ?? null,
      scopeApprovalStatus:
        trustedDeviceStatus?.device?.scopeApprovalStatus ?? null,
    }))
    .digest('hex')
    .slice(0, 16)
  const observedAt = now.toISOString()
  return {
    incidentId: `pms-repair-${fingerprint}`,
    type: 'PMS_REPAIR_REQUIRED',
    status: 'OPEN',
    sourceCode: 'PMS',
    directionCode: reasonCodes.join(','),
    openedAt: evaluation.cutoffAt ?? observedAt,
    lastObservedAt: observedAt,
  }
}

export const pmsRepairNoticeContent = ({
  hotel,
  incident,
  publicOrigin,
  providerLastErrorCode = null,
  weComQuickRecoveryReady = false,
  sourceSummary = null,
}) => {
  const labels = {
    PMS_SNAPSHOT_INCOMPLETE: 'PMS快照不完整',
    PMS_DATA_STALE: 'PMS数据超过90分钟未更新',
    PMS_DEVICE_REENROLL_REQUIRED: 'PMS采集设备需要重新绑定',
    PMS_SCOPE_NOT_APPROVED: 'PMS门店范围尚未授权',
  }
  const reasons = String(incident?.directionCode ?? '')
    .split(',')
    .map((code) => labels[code])
    .filter(Boolean)
  if (hotel.pmsSystemCode === 'OTHER' && hotel.pmsSystemName === '金天鹅') {
    const reauth = ['GOLDEN_SWAN_HUMAN_AUTHORIZATION_REQUIRED', 'GOLDEN_SWAN_COOKIE_REAUTH_REQUIRED'].includes(providerLastErrorCode)
    const cookie = providerLastErrorCode === 'GOLDEN_SWAN_COOKIE_REAUTH_REQUIRED'
    const rows = Array.isArray(sourceSummary) ? sourceSummary : []
    const complete = rows.filter(row => row.completeness === 'COMPLETE' && !row.errorCode).length
    const missingOrders = rows.some(row => row.sourceCode === 'GOLDEN_SWAN_NATIVE_RESERVATIONS' && row.completeness !== 'COMPLETE')
    return [
      reauth ? '【PMS登录授权需要更新】' : '【PMS数据待核验】',
      `门店：${hotel.hotelCode} · ${hotel.hotelName}`,
      '原因：' + (reauth ? '已检测到本店登录授权失效' : reasons.join('；') || 'PMS数据尚待核验'),
      ...(rows.length ? ['来源：' + complete + '/' + rows.length + '项完整' + (missingOrders ? '；预订单统计待核验' : '')] : []),
      cookie ? '处理：请更新本店Cookie授权；此方式不需要图片验证码。'
        : reauth ? '处理：系统会向已绑定的本店修复人员私聊验证码图片；收到后直接回复图片中的字母或数字，验证后自动重新采集。未收到图片可发送“修复' + hotel.hotelCode + '”。'
          : '处理：尚未检测到登录失效，请勿反复验证。私聊发送“修复' + hotel.hotelCode + '”可先复采；仅确认失登后才会发送图片验证码，无需先登录后台。',
      '备用数据详情：' + buildStoreRepairConsoleUrl({ publicOrigin, hotelCode: hotel.hotelCode }),
    ].join('\n')
  }
  const guidance = hotel.pmsSystemCode === 'LUOPAN_CLOUD'
    ? luopanPmsRepairGuidance(providerLastErrorCode)
    : hotel.pmsSystemCode === 'YILIAN_CLOUD'
      ? yilianPmsRepairGuidance(providerLastErrorCode, hotel.hotelCode)
      : null
  const bieyanghongCookieGuidance =
    hotel.pmsSystemCode === 'MEITUAN_BIEYANGHONG'
      ? '处理：打开修复后台，粘贴并验证本门店最新 Cookie；验证通过后服务器会立即恢复采集。'
      : null
  return [
    '【PMS需要修复处理】',
    `门店：${hotel.hotelCode} · ${hotel.hotelName}`,
    `原因：${reasons.join('；') || 'PMS状态异常'}`,
    ...(guidance ? [
      `诊断：${guidance.diagnosis}`,
      ...(guidance.captchaText
        ? [`验证码：${guidance.captchaText}`]
        : []),
      `处理：${
        hotel.pmsSystemCode === 'YILIAN_CLOUD'
        && guidance.weComQuickRecoveryAvailable
          ? weComQuickRecoveryReady
            ? `请私聊已绑定的企业微信修复助手，点击“一键快速恢复”卡片按钮或发送“恢复 ${hotel.hotelCode}”；系统会使用后台加密凭据自动重登，并在三个接口只读验证全部通过后恢复采集，无需登录修复后台。`
            : '系统会按策略自动重试；如需立即人工发起，请先为本店管理员完成企业微信配对授权，或使用修复后台。'
          : guidance.action
      }`,
    ] : [
      bieyanghongCookieGuidance
        ?? '处理：点击修复后台，登录后按页面指引操作。',
    ]),
    `${guidance?.weComQuickRecoveryAvailable && weComQuickRecoveryReady
      ? '备用修复后台'
      : '修复后台'}：${buildStoreRepairConsoleUrl({
      publicOrigin,
      hotelCode: hotel.hotelCode,
    })}`,
  ].join('\n')
}
