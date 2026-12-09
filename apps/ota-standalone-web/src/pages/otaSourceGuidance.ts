interface OtaSourceGuidance {
  reason: string
  fields: string[]
  action: string
}

const GUIDANCE: Record<string, OtaSourceGuidance> = {
  OTA_SOURCE_NOT_CONFIGURED: {
    reason: '该OTA来源尚未补充数据接口',
    fields: ['OTA数据接口网址（可选）'],
    action: '如需自动采集，请展开来源并补充返回JSON的数据接口；仅保存渠道资料则无需处理。',
  },
  OTA_COOKIE_REQUIRED_FOR_REFRESH: {
    reason: '立即刷新需要当前OTA登录会话的Cookie',
    fields: ['Cookie'],
    action: '打开OTA后台登录后，更新Cookie并保存，再执行刷新。',
  },
  OTA_HTTP_ERROR: {
    reason: 'OTA数据接口返回HTTP错误，登录会话可能已失效',
    fields: ['Cookie', 'OTA数据接口网址'],
    action: '优先更新Cookie；仍失败时核对数据接口网址和当前账号权限。',
  },
  OTA_HTTP_401: {
    reason: 'OTA数据接口未认可当前登录身份（HTTP 401）',
    fields: ['Cookie'],
    action: '重新登录对应OTA门店，并从该数据请求中更新完整Cookie。',
  },
  OTA_HTTP_403: {
    reason: 'OTA平台拒绝当前数据请求（HTTP 403）',
    fields: ['Cookie', 'OTA账号权限', '门店与接口参数'],
    action: '更新该接口请求使用的完整Cookie，并核对账号是否有权查看当前门店。',
  },
  OTA_HTTP_429: {
    reason: 'OTA平台限制了当前请求频率（HTTP 429）',
    fields: ['轮询间隔'],
    action: '暂停手动重试并调大轮询间隔，等待平台限流窗口恢复。',
  },
  OTA_RESPONSE_NOT_JSON: {
    reason: 'OTA接口未返回JSON，可能填写了后台页面网址或已跳转登录页',
    fields: ['OTA数据接口网址', 'Cookie'],
    action: '填写浏览器网络面板中真实返回JSON的数据接口，并更新Cookie。',
  },
  OTA_REQUEST_PAYLOAD_INVALID: {
    reason: 'OTA POST请求载荷不是有效JSON对象',
    fields: ['POST请求载荷'],
    action: '从成功请求中复制原始JSON请求体后重新保存。',
  },
  OTA_REFRESH_TIMEOUT: {
    reason: 'OTA接口刷新超时',
    fields: ['OTA数据接口网址', 'POST请求载荷'],
    action: '核对接口与查询范围后重试。',
  },
  OTA_NETWORK_FAILED: {
    reason: '无法连接OTA数据接口',
    fields: ['OTA数据接口网址'],
    action: '核对网址、网络和OTA服务状态后重试。',
  },
  OTA_SESSION_INVALID: {
    reason: 'OTA接口已跳转至登录页，当前会话已失效',
    fields: ['Cookie或账号受控登录'],
    action: '飞猪可使用渠道顶部“账号登录并刷新”；其他渠道请更新Cookie。',
  },
  OTA_HTTP_REDIRECT: {
    reason: 'OTA接口返回了非登录跳转，当前接口网址可能已变化',
    fields: ['OTA数据接口网址'],
    action: '从浏览器网络面板重新确认实际返回JSON的接口网址。',
  },
  OTA_ENDPOINT_DNS_FAILED: {
    reason: 'OTA数据接口域名无法解析',
    fields: ['OTA数据接口网址'],
    action: '核对域名拼写和网络环境。',
  },
  OTA_ENDPOINT_PRIVATE_NETWORK_BLOCKED: {
    reason: '为防止访问本机或内网，已阻止该数据接口',
    fields: ['OTA数据接口网址'],
    action: '仅允许配置可公开解析的HTTPS OTA接口。',
  },
  OTA_ENDPOINT_UNSAFE: {
    reason: 'OTA数据接口不符合HTTPS安全要求',
    fields: ['OTA数据接口网址'],
    action: '移除网址中的账号、密码、片段或非443端口。',
  },
  OTA_RESPONSE_TOO_LARGE: {
    reason: 'OTA响应超过安全读取上限',
    fields: ['POST请求载荷'],
    action: '缩小查询日期或房型范围后重试。',
  },
  OTA_CTRIP_ORDER_SCHEMA_UNRECOGNIZED: {
    reason: '当前版本尚未安全识别携程订单结构，不能形成经营数据',
    fields: ['携程订单适配版本', '经授权的脱敏响应样例', '字段与分页口径'],
    action: '请保留现有配置，不要反复更换 Cookie；由平台管理员取得授权脱敏样例后完成专用适配与验证。',
  },
  OTA_CTRIP_SESSION_INVALID: {
    reason: '携程登录会话已过期，接口只返回了业务错误包装',
    fields: ['携程Cookie', '携程官方后台登录状态'],
    action: '重新登录携程商家后台，更新此来源的完整Cookie并保存；接口网址和请求参数无需修改，保存后系统会立即重新采集。',
  },
  OTA_CTRIP_ORDER_BUSINESS_ERROR: {
    reason: '携程订单接口返回业务错误，没有形成可用订单数据',
    fields: ['携程Cookie', '门店与账号权限'],
    action: '先确认该账号可以打开当前门店订单列表，再更新完整Cookie并保存。',
  },
  OTA_MEITUAN_ORDER_BUSINESS_ERROR: {
    reason: '美团订单接口返回业务错误，HTTP 连接成功但没有有效订单数据',
    fields: ['Cookie', '门店与账号权限', '订单数据接口网址'],
    action: '更新该门店美团Cookie，并确认当前账号有权查看订单列表。',
  },
  OTA_MEITUAN_ORDER_SCHEMA_UNRECOGNIZED: {
    reason: '美团订单返回结构已变化，系统无法安全识别订单汇总',
    fields: ['订单数据接口网址'],
    action: '保留当前配置并联系管理员更新美团订单适配器。',
  },
  OTA_DOUYIN_ORDER_BUSINESS_ERROR: {
    reason: '抖音订单接口返回业务错误，当前会话或门店权限可能失效',
    fields: ['Cookie', '门店与账号权限'],
    action: '更新该门店抖音Cookie后重新刷新。',
  },
  OTA_DOUYIN_ORDER_SCHEMA_UNRECOGNIZED: {
    reason: '抖音订单返回结构已变化，系统无法安全识别订单记录',
    fields: ['订单数据接口网址', 'POST请求载荷'],
    action: '保留配置并联系管理员更新抖音订单适配器。',
  },
  OTA_DOUYIN_REVIEW_BUSINESS_ERROR: {
    reason: '抖音评价接口返回业务错误，当前会话或门店权限可能失效',
    fields: ['Cookie', '门店与账号权限'],
    action: '更新该门店抖音Cookie后重新刷新。',
  },
  OTA_DOUYIN_REVIEW_SCHEMA_UNRECOGNIZED: {
    reason: '抖音评价返回结构已变化，系统无法安全识别评价记录',
    fields: ['评价数据接口网址'],
    action: '保留配置并联系管理员更新抖音评价适配器。',
  },
  OTA_FLIGGY_SESSION_INVALID: {
    reason: '飞猪登录会话已失效或缺少短效签名所需的登录Cookie',
    fields: ['飞猪受控登录或Cookie'],
    action: '优先使用渠道顶部“账号登录并刷新”；也可手工更新Cookie。接口网址无需保留t、sign或bx临时参数。',
  },
  OTA_FLIGGY_CODE_VERIFICATION_REQUIRED: {
    reason: '飞猪要求一次性验证码，本次自动续期已安全停止',
    fields: ['渠道顶部验证码框'],
    action: '由已授权管理员在10分钟内完成验证码；最多提交3次。',
  },
  OTA_FLIGGY_SLIDER_VERIFICATION_REQUIRED: {
    reason: '飞猪要求滑块安全验证，系统不会自动绕过',
    fields: ['飞猪后台或Cookie'],
    action: '请人工登录飞猪后台完成验证后更新Cookie，再执行刷新。',
  },
  OTA_FLIGGY_QR_VERIFICATION_REQUIRED: {
    reason: '飞猪要求扫码验证，系统不会采集或展示二维码令牌',
    fields: ['飞猪后台或Cookie'],
    action: '请人工登录飞猪后台完成验证后更新Cookie，再执行刷新。',
  },
  OTA_FLIGGY_LOGIN_RATE_LIMITED: {
    reason: '飞猪受控登录已达到30分钟内3次的安全上限',
    fields: ['等待窗口'],
    action: '请勿继续尝试，待后台显示的限次窗口结束后再操作。',
  },
  OTA_CHANNEL_CREDENTIALS_MISSING: {
    reason: '尚未配置飞猪账号密码',
    fields: ['飞猪账号', '飞猪密码'],
    action: '在任一飞猪数据源中填写并保存一次；账号密码只会加密保存。',
  },
  OTA_CHANNEL_CREDENTIALS_CONFLICT: {
    reason: '同一门店的飞猪数据源配置了不同账号密码',
    fields: ['各飞猪数据源账号密码'],
    action: '保留一组统一账号密码，或清除其他飞猪来源的冲突凭据。',
  },
  OTA_FLIGGY_BUSINESS_ERROR: {
    reason: '飞猪接口返回业务错误，当前会话、门店权限或接口参数可能失效',
    fields: ['飞猪Cookie', '门店权限', '数据接口网址'],
    action: '更新Cookie并确认该账号可查看对应订单、评价或排名页面。',
  },
  OTA_FLIGGY_REQUEST_DATA_INVALID: {
    reason: '飞猪接口缺少可解析的data查询参数',
    fields: ['数据接口网址'],
    action: '从飞猪后台复制返回JSON的完整接口网址；系统会自动移除临时签名参数。',
  },
  OTA_FLIGGY_REQUEST_PAYLOAD_INVALID: {
    reason: '飞猪旧版评价接口缺少必要的POST请求参数，只有Cookie不能返回评价列表',
    fields: ['POST请求载荷', '飞猪Cookie'],
    action: '在飞猪评价页的网络请求中找到guestReviewV3.do，将Form Data按键值填入POST请求载荷后保存；系统会自动转为表单编码。',
  },
  OTA_FLIGGY_PAGINATION_STALLED: {
    reason: '飞猪接口分页没有继续返回新数据，已停止本次采集以避免重复',
    fields: ['数据接口网址', 'Cookie'],
    action: '更新Cookie后重试；仍失败时需核对接口分页字段。',
  },
  OTA_FLIGGY_METHOD_UNSUPPORTED: {
    reason: '当前飞猪MTop适配器仅支持GET接口',
    fields: ['请求方式'],
    action: '将该数据源请求方式改为GET后保存。',
  },
}

export function otaSourceGuidance(
  errorCode: string | null | undefined,
  meituanCloudReview = false,
): OtaSourceGuidance {
  const code = errorCode ?? 'OTA_REFRESH_FAILED'
  if (meituanCloudReview) {
    if (['OTA_CLOUD_LOGIN_OR_STORE_REQUIRED', 'OTA_CLOUD_SESSION_EXPIRED',
      'MEITUAN_DATA_HTTP_401', 'MEITUAN_DATA_HTTP_403'].includes(code)) return {
      reason: '美团评价未通过云端登录或门店权限核验',
      fields: ['上方云端官方登录', '当前后台门店'],
      action: '打开云端官方登录，确认可查看本店评价，再点击“核对登录与门店”后重试。',
    }
    if (['OTA_CLOUD_STORE_CHANGED', 'OTA_CLOUD_STORE_ALREADY_BOUND',
      'OTA_CLOUD_STORE_CONFIRMATION_REQUIRED'].includes(code)) return {
      reason: '美团官方页面与本店绑定未核对一致',
      fields: ['官方门店名称', '当前后台门店'],
      action: '在上方云端窗口切换到当前门店并完成门店核对，不要跨店采集。',
    }
    if (['OTA_CLOUD_UNAVAILABLE', 'OTA_CLOUD_COLLECTION_TIMEOUT',
      'OTA_CLOUD_BUSY', 'OTA_CLOUD_IN_USE', 'OTA_CLOUD_CAPACITY_REACHED'].includes(code)) return {
      reason: '美团云端评价采集暂未完成',
      fields: ['云端采集状态'],
      action: '等待当前任务结束后重试；若服务持续不可用，请联系平台管理员。',
    }
    if (code === 'MEITUAN_DATA_HTTP_429') return {
      reason: '美团暂时限制评价请求频率',
      fields: ['平台限流状态'],
      action: '暂停重复刷新，等待平台恢复后再试。',
    }
    if (code.startsWith('MEITUAN_DATA_')) return {
      reason: '美团评价页面或返回数据尚未通过核验',
      fields: ['官方评价页面', '当前门店'],
      action: '确认云端已登录本店且可查看评价；仍失败时保留错误编号，联系平台管理员核对接口适配。',
    }
    return {
      reason: code.startsWith('OTA_CLOUD_') ? '美团云端评价采集未完成' : '美团评价上次刷新未完成',
      fields: ['云端登录及门店核对状态'],
      action: '本来源使用云端已核对登录，无需填写Cookie；请在上方核对门店后重新刷新。',
    }
  }
  return GUIDANCE[code] ?? {
    reason: `OTA刷新失败：${code}`,
    fields: ['Cookie', 'OTA数据接口网址', 'POST请求载荷'],
    action: '核对配置并保存，再执行立即刷新。',
  }
}
