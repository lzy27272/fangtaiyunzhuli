const BUSINESS_CODE_LABELS: Record<string, string> = {
  HOTEL_DELETE_BUSY: '门店有采集、发送或配置任务正在执行，请完成后重试。',
  HOTEL_DELETE_VERSION_CONFLICT: '门店资料已变化，请刷新门店状态并重新确认。',
  HOTEL_NAME_INVALID: '请输入 1 至 80 个字符的门店名称，不能包含不可见字符。',
  HOTEL_NAME_VERSION_CONFLICT: '门店资料已被更新，请读取最新资料后再修改。',
  HOTEL_NAME_BUSY: '门店状态正在变化，请稍后重试。',
  HOTEL_NAME_PERSIST_FAILED: '门店名称未能保存，请稍后重试。',
  PMS_FORECAST_SETUP_VERSION_CONFLICT: '门店或报表设置已变化，请核对当前状态后重试。',
  PMS_FORECAST_SETUP_BUSY: '本店正在执行采集或授权核对，请稍后再试。',
  PMS_FORECAST_SETUP_NOT_ELIGIBLE: '当前报表不适用自动补配，已保留本店配置。',
  PMS_FORECAST_SETUP_CATALOG_UNAVAILABLE: '暂时无法读取本店房型，请检查授权后重新核验。',
  PMS_FORECAST_SETUP_CATALOG_INCOMPLETE: '本店房型目录不完整，请在别样红核对房型后重试。',
  PMS_FORECAST_SETUP_CATALOG_INVALID: '本店房型资料有缺失或重复，请在别样红核对。',
  PMS_FORECAST_SETUP_CATALOG_TOO_LARGE: '本店房型目录超出可核验范围，请联系管理员。',
  PMS_FORECAST_SETUP_CATALOG_INVENTORY_MISMATCH: '本店房型与实体库存不一致，房态预测暂未启用。',
  PMS_FORECAST_SETUP_FORECAST_INCOMPLETE: '本店预测日期或可售房型不完整，其他报表继续采集。',
  PMS_FORECAST_SETUP_SHADOW_INCOMPLETE: '报表试采未通过完整性检查，保留原有配置。',
  PMS_FORECAST_SETUP_PERSIST_FAILED: '预测配置未能保存，原有报表继续采集。请稍后重试。',
  PMS_FORECAST_SETUP_BINDING_NOT_READY: '请先完成本店别样红授权，再核验预测报表。',
  PMS_FORECAST_SETUP_COOKIE_SCOPE_INVALID: '授权与本店不匹配，已停止补配。请核对当前登录门店。',
  PMS_FORECAST_SETUP_VALIDATION_FAILED: '房态预测核验未通过，其他报表继续采集。',
  HOTEL_DELETE_CONFIRMATION_INVALID: '删除确认信息不符，请核对门店编号并重新确认。',
  ACTIVE: '正常使用',
  AVAILABLE: '数据可用',
  ORDER_DEFINITION_UNVERIFIED: '入住订单口径待核验',
  UNAVAILABLE: '数据不可用',
  COMPLETE: '数据完整',
  PARTIAL: '数据不完整',
  PENDING: '等待处理',
  RUNNING: '正在处理',
  SUCCEEDED: '处理成功',
  SUCCESS: '处理成功',
  FAILED: '处理失败',
  DELIVERED: '发送成功',
  REJECTED: '发送失败',
  AMBIGUOUS: '结果待确认',
  NOT_CONFIGURED: '尚未配置',
  NOT_TESTED: '尚未验证',
  NOT_VALIDATED: '尚未验证',
  FORMAT_VALID: '格式正确',
  ENABLED: '已启用',
  DISABLED: '已停用',
  OPEN: '待处理',
  CLOSED: '已关闭',
  RESOLVED: '已解决',
  AUTH_REQUIRED: '需要登录验证',
  WAITING_FOR_OPERATOR: '等待人工验证',
  OFFLINE_REHEARSAL_COMPLETE: '验证演练完成',
  SINGLE_HOTEL_CONFIRMED: '单门店已确认',
  PMS_CONFIRMED: '以酒店系统营业日为准',
  CALENDAR_FALLBACK: '暂以系统日期为准',
  SYSTEM_DATE_FALLBACK: '暂以系统日期为准',
  HOURLY_SNAPSHOT_DIFF: '与上一小时对比',
  BASELINE_PENDING: '等待首个对比基准',
  PAUSE_TO_FIRST_BRIEF: '恢复后至首份简报',
  HOURLY: '按小时统计',
  MATCHED: '数据一致',
  P1_RISK: '存在高风险差异',
  SOLD_OUT: '已售罄',
  NO_CURRENT_RISK: '当前没有风险',
  COLLECTION_MISSING: '缺少采集数据',
  COLLECTION_FAILED: '采集失败',
  COLLECTION_INCOMPLETE: '采集数据不完整',
  DAILY_MORNING_REPAIR_FAILED: '每日早间自动修复失败',
  HOT_SELLING_SOLD_OUT: '热销房型售罄提醒',
  LATE_BRIEF_REPLAY: '延迟简报补发',
  INVENTORY_MISMATCH: '库存数据不一致',
  ORDER_SOURCE_MISSING: '缺少订单数据来源',
  ORDER_DATA_INCOMPLETE: '订单数据不完整',
  SOURCE_UNAVAILABLE: '数据来源暂不可用',
  COOKIE_NOT_CONFIGURED: '登录凭据尚未配置',
  REPORT_SOURCE_COOKIE_REQUIRED: '需要更新登录凭据',
  REPORT_SOURCE_ENABLED_REQUIRED: '需要启用报表采集',
  ZHUZHE_CLOUD_SESSION_REQUIRED: '住哲云 PMS 登录已失效，请更新本店 Cookie 后重新采集',
  ZHUZHE_CLOUD_STORE_BINDING_REQUIRED: '请先在本店登录配置中核对 PMS 酒店编号并确认绑定',
  ZHUZHE_CLOUD_STORE_SCOPE_MISMATCH: 'Cookie 对应的酒店与本店绑定不一致，请核对门店后更新',
  ZHUZHE_CLOUD_REPORT_CONFIG_INVALID: '本店住哲云报表配置不完整，请恢复厂家标准接口后重新采集',
  ZHUZHE_CLOUD_BUSINESS_DATE_CHANGED: '采集过程中发生夜审或营业日变化，请重新采集',
  ZHUZHE_CLOUD_ORDERS_PAGINATION_CHANGED: '订单在翻页期间发生变化，本轮未计为完整，请重新采集',
  PMS_ADAPTER_NOT_READY: 'PMS厂家接口尚未完成适配，配置已保留但暂不采集',
  GOLDEN_SWAN_HUMAN_AUTHORIZATION_REQUIRED: '金天鹅要求图片验证码，请点击“连接并验证”后填写厂家验证码',
  GOLDEN_SWAN_LOGIN_CREDENTIALS_MISSING: '请先保存本店金天鹅登录账号和密码',
  GOLDEN_SWAN_LOGIN_CREDENTIALS_INVALID: '金天鹅账号或密码未通过，请核对本店登录资料后重试',
  GOLDEN_SWAN_CAPTCHA_INVALID: '验证码未通过，请重新连接后填写新验证码',
  GOLDEN_SWAN_CHALLENGE_EXPIRED: '金天鹅验证码已过期，请重新连接获取新验证码',
  GOLDEN_SWAN_CHALLENGE_INVALID: '金天鹅验证码会话已变化，请重新连接',
  GOLDEN_SWAN_LOGIN_FAILED: '金天鹅登录流程未完成，请重新获取验证码后再试',
  GOLDEN_SWAN_SESSION_EXPIRED: '金天鹅登录已失效，请重新连接并完成验证码验证',
  GOLDEN_SWAN_HOTEL_SCOPE_MISMATCH: '金天鹅当前登录门店与本店不一致，请核对后重新登录',
  GOLDEN_SWAN_REPORT_INVALID: '金天鹅报表未通过数据校验，请查看本店采集详情',
  GOLDEN_SWAN_SESSION_REAUTH_REQUIRED: '金天鹅登录已失效，请重新连接并完成验证码验证',
  GOLDEN_SWAN_STORE_SCOPE_MISMATCH: '金天鹅当前登录门店与本店不一致，请核对后重新登录',
  GOLDEN_SWAN_CREDENTIAL_INVALID: '金天鹅登录口令格式不正确，请更新本店授权或使用账号密码连接',
  GOLDEN_SWAN_STORE_NOT_CONFIGURED: '请先配置本店金天鹅报表入口及对应门店',
  GOLDEN_SWAN_REPORT_CONFIG_INVALID: '本店报表地址与金天鹅接口格式不匹配，请检查采集配置',
  GOLDEN_SWAN_REPORTS_UNAVAILABLE: '金天鹅暂未返回可用经营数据，请查看本次采集详情',
  GOLDEN_SWAN_REPORT_DATA_INVALID: '金天鹅报表字段尚未通过校验，请查看本次采集详情',
  GOLDEN_SWAN_BRIEF_NOT_READY: '本次数据尚待营业日和经营指标核验，请先查看门店概览',
  GOLDEN_SWAN_LOGIN_NOT_COMPLETED: '金天鹅登录未完成，请重新连接并填写厂家验证码',
  GOLDEN_SWAN_LOGIN_REQUEST_INVALID: '金天鹅验证码请求不完整，请重新连接',
  GOLDEN_SWAN_LOGIN_CONFIG_CHANGED: '本店登录资料已更新，请重新连接获取验证码',
  GOLDEN_SWAN_SCOPE_INVALID: '本店金天鹅授权范围尚未确认，请检查登录账号和门店绑定',
  GOLDEN_SWAN_CAPTCHA_IMAGE_UNVERIFIED: '金天鹅验证码图片未通过校验，请重新连接',
  GOLDEN_SWAN_LOGIN_PAGE_UNVERIFIED: '金天鹅登录页面未通过校验，请联系管理员检查厂家入口',
  GOLDEN_SWAN_LOGIN_RESPONSE_UNAVAILABLE: '金天鹅未返回有效登录结果，请重新连接后重试',
  GOLDEN_SWAN_LOGIN_RESPONSE_INVALID: '未能完整读取金天鹅登录结果，请重新获取验证码后再试',
  GOLDEN_SWAN_LOGIN_FORM_UNAVAILABLE: '金天鹅登录页面未能完成提交，请重新获取验证码后再试',
  GOLDEN_SWAN_STORE_SELECTION_UNAVAILABLE: '金天鹅门店选择未完成，请重新获取验证码后再试',
  GOLDEN_SWAN_LOGIN_TICKET_UNVERIFIED: '金天鹅登录授权未通过校验，请重新连接',
  GOLDEN_SWAN_CAPTCHA_REJECTED: '金天鹅未接受此验证码，请重新连接后填写新验证码',
  GOLDEN_SWAN_LOGIN_CREDENTIALS_REJECTED: '金天鹅未接受此账号或密码，请核对本店登录资料',
  GOLDEN_SWAN_LOGIN_REJECTED: '金天鹅未接受本次登录，请核对资料后重新连接',
  GOLDEN_SWAN_CAPTCHA_EXPIRED: '金天鹅验证码已过期，请重新连接获取新验证码',
  GOLDEN_SWAN_CAPTCHA_UNAVAILABLE: '金天鹅验证码暂不可用，请重新连接',
  GOLDEN_SWAN_STORE_SCOPE_INVALID: '本店金天鹅授权范围尚未确认，请检查登录账号和门店绑定',
  GOLDEN_SWAN_LOGIN_CONFIG_INVALID: '金天鹅登录配置不完整，请先保存本店账号和密码',
  GOLDEN_SWAN_LOGIN_BUSY: '本店已有金天鹅登录任务，请等待当前验证完成',
  GOLDEN_SWAN_LOGIN_CHALLENGE_CHANGED: '金天鹅验证码会话已变化，请重新连接获取新验证码',
  PMS_LOGIN_CONFIG_INVALID: '登录配置不完整，请检查所选登录方式及对应资料',
  PMS_LOGIN_CREDENTIALS_INVALID: '请同时填写有效的本店账号和密码',
  PMS_LOGIN_COOKIE_INVALID: 'Cookie 格式不正确，请复制本店当前登录会话的完整 Cookie',
  PMS_LOGIN_PORTAL_URL_INVALID: '请填写厂家的完整安全登录网址，地址中不能包含账号、密码或令牌',
  PMS_LOGIN_CONFIG_PERSIST_FAILED: '登录配置暂未保存成功，请稍后重试',
  PMS_VENDOR_TEMPLATE_CHANGED: '厂家模板或本店配置已有更新，请刷新配置后再沿用',
  PMS_VENDOR_TEMPLATE_BUSY: '本店正在采集或更新配置，请等待完成后再沿用报表',
  PMS_VENDOR_TEMPLATE_NOT_FOUND: '该厂家暂无可沿用的已验证报表，请先完成首次采集验证',
  PMS_VENDOR_TEMPLATE_SOURCE_LIMIT: '本店报表数量已达上限，请先检查现有报表',
  WECOM_ZHUZHE_LIVE_REPORT_NOT_READY: '暂无通过时效校验的住哲简报。请回门店概览重新采集，再刷新播报记录',
  PMS_SESSION_REAUTH_REQUIRED: '酒店系统需要重新登录',
  PMS_SYSTEM_CHANGE_INVALID: '请选择新 PMS 厂家并确认门店已更换系统；其他厂家还需填写名称',
  PMS_SYSTEM_VERSION_CONFLICT: 'PMS 配置已被其他操作更新，请点击“刷新配置”后重新选择',
  PMS_SYSTEM_CHANGE_BUSY: '当前门店正在采集、登录或发送消息，请等待完成后再保存 PMS 厂家',
  PMS_SYSTEM_CHANGE_PERSIST_FAILED: 'PMS 配置暂未保存成功，请刷新状态核对后重试',
  PMS_SYSTEM_CHANGE_RECOVERY_REQUIRED: 'PMS 切换正在恢复，请稍后刷新配置；若持续失败请联系管理员',
  PMS_SYSTEM_SNAPSHOT_OBSOLETE: '该数据来自切换前的 PMS，已停止发送；请完成新系统授权并重新采集',
  PMS_FUTURE_DATA_NOT_READY: '新 PMS 的远期房态数据尚未就绪，已停止发送不完整的远期播报',
  PMS_INITIAL_COLLECTION_INCOMPLETE: '本次采集数据不完整，尚未确认自动采集已开启；请检查采集详情后重试',
  BIEYANGHONG_INITIAL_BINDING_INVALID: '首次接入需填写从美团界面独立核对的门店名称，并勾选确认它与当前后台门店是同一家店',
  BIEYANGHONG_STORE_ALREADY_BOUND: '这份美团授权已绑定其他后台门店，不能重复绑定；请核对美团当前门店或联系平台管理员处理',
  BIEYANGHONG_INITIAL_BINDING_NOT_ALLOWED: '本店已有授权或身份冲突，不能覆盖门店绑定；请刷新授权状态并联系平台管理员核对',
  BIEYANGHONG_INITIAL_BINDING_VERSION_CONFLICT: '门店配置已更新，请刷新授权状态后重新核对门店身份',
  BIEYANGHONG_INITIAL_SOURCE_CONTRACT_INVALID: '首次接入需要启用本店的订单、实体库存和经营概览三个固定报表，请先核对 PMS 数据入口',
  PMS_COOKIE_PERSIST_FAILED: '授权未能加密保存，原凭据已保留；请稍后重试或联系平台管理员检查存储状态',
  YILIAN_ACCESS_TOKEN_REQUIRED: '驿联云需要重新完成云端登录授权',
  YILIAN_SESSION_REAUTH_REQUIRED: '驿联云登录授权已失效，请重新云端登录',
  YILIAN_SOURCE_CONTRACT_INVALID: '驿联云数据接口配置不完整，请在采集配置中启用并验证固定的三个接口',
  YILIAN_REPORT_DATA_INVALID: '驿联云返回的数据结构与已验证口径不一致',
  YILIAN_AUTO_REAUTH_DISABLED: '驿联云云端自动重登已停用',
  YILIAN_BROWSER_RUNTIME_UNAVAILABLE: '服务器缺少云端浏览器运行环境',
  YILIAN_BROWSER_NOT_FOUND: '服务器未找到可用的云端浏览器',
  YILIAN_LOGIN_FORM_UNAVAILABLE: '驿联云官网登录页面结构已变化，请人工检查',
  YILIAN_LOGIN_TIMEOUT: '驿联云官网登录超时，旧令牌已保留',
  YILIAN_CONFIRM_LOGIN_TIMEOUT: '驿联云进入酒店系统超时，系统会限频重试',
  YILIAN_CREDENTIALS_REJECTED: '驿联云拒绝了当前账号或密码，已停止自动重试',
  YILIAN_CREDENTIALS_REQUIRED: '请先录入当前门店的驿联云登录账号和密码',
  YILIAN_CREDENTIALS_INVALID: '驿联云登录凭据无法读取，请重新录入',
  YILIAN_HUMAN_AUTHORIZATION_REQUIRED: '驿联云要求短信或验证码，请在官网完成人工授权',
  YILIAN_RISK_CONTROL_REQUIRED: '驿联云触发安全风控，已停止自动重试',
  YILIAN_AUTHENTICATION_NOT_COMPLETED: '驿联云未建立有效会话，可能出现新的人工验证步骤',
  YILIAN_HOTEL_SELECTION_AMBIGUOUS: '驿联云账号中有多个门店，无法唯一匹配本店',
  YILIAN_DEPARTMENT_SELECTION_AMBIGUOUS: '驿联云账号中有多个酒店部门，需要人工确认',
  YILIAN_SHIFT_SELECTION_UNAVAILABLE: '驿联云未返回可用班次，需要人工检查',
  YILIAN_SHADOW_VALIDATION_FAILED: '驿联云三个接口未全部通过，旧令牌与配置已保留',
  YILIAN_TOKEN_PERSIST_FAILED: '新令牌未能安全保存，旧令牌已回滚',
  YILIAN_SNAPSHOT_PERSIST_FAILED: '新会话已验证，但最新数据暂时无法安全保存；系统会限频重试',
  YILIAN_AUTO_REAUTH_FAILED: '驿联云云端自动重登未完成，旧令牌已保留',
  OTA_CHANNEL_CREDENTIALS_MISSING: '尚未配置飞猪账号密码，请先补充并保存',
  OTA_CHANNEL_CREDENTIALS_CONFLICT: '同一门店的飞猪数据源账号不一致，请统一后重试',
  OTA_CHANNEL_NOT_CONFIGURED: '当前门店尚未配置飞猪数据源',
  OTA_CONTROLLED_LOGIN_ALREADY_RUNNING: '已有飞猪登录任务正在处理，请稍后查看结果',
  OTA_FLIGGY_BROWSER_RUNTIME_UNAVAILABLE: '服务器缺少飞猪受控登录运行环境，请联系平台管理员',
  OTA_FLIGGY_BROWSER_NOT_FOUND: '服务器未找到可用浏览器，请联系平台管理员',
  OTA_FLIGGY_LOGIN_TIMEOUT: '飞猪登录在90秒内未完成，任务已停止，请按下方指引处理',
  OTA_FLIGGY_LOGIN_INTERRUPTED: '上次飞猪登录被服务重启中断，请重新尝试',
  OTA_FLIGGY_USERNAME_FORM_UNAVAILABLE: '未检测到飞猪账号输入页，官网页面可能已经变化',
  OTA_FLIGGY_PASSWORD_FORM_UNAVAILABLE: '账号提交后未进入密码页，当前账号可能不适用密码登录',
  OTA_FLIGGY_LOGIN_CONFIRMATION_UNAVAILABLE: '密码已提交，但飞猪未建立有效后台会话，可能要求二次验证或拒绝当前登录方式',
  OTA_FLIGGY_CREDENTIALS_REJECTED: '飞猪拒绝了当前账号或密码，请核对后重试',
  OTA_FLIGGY_ACCOUNT_LOCKED: '飞猪限制了当前账号登录，请按官网提示处理',
  OTA_FLIGGY_CODE_VERIFICATION_REQUIRED: '飞猪要求提交一次性验证码',
  OTA_FLIGGY_SLIDER_VERIFICATION_REQUIRED: '飞猪要求完成滑块验证',
  OTA_FLIGGY_QR_VERIFICATION_REQUIRED: '飞猪要求扫码确认登录',
  OTA_FLIGGY_EXTERNAL_VERIFICATION_REQUIRED: '飞猪要求完成额外身份验证',
  OTA_FLIGGY_SESSION_INCOMPLETE: '飞猪已登录，但未返回覆盖数据接口的完整会话',
  OTA_FLIGGY_MTOP_SESSION_UNAVAILABLE: '飞猪已登录，但数据接口所需令牌尚未建立',
  OTA_FLIGGY_VERIFICATION_EXPIRED: '飞猪验证码任务已过期，请重新登录',
  OTA_FLIGGY_VERIFICATION_LIMIT_REACHED: '验证码尝试次数已用完，请重新发起登录',
  OTA_FLIGGY_VERIFICATION_ATTEMPT_INVALID: '验证码任务不存在或已经结束，请重新登录',
  OTA_FLIGGY_LOGIN_RATE_LIMITED: '飞猪登录尝试已达安全上限，请在页面显示的时间后重试',
  LUOPAN_REPAIR_PROFILE_REQUIRED: '请先启用并验证当前门店的罗盘受控浏览器配置',
  LUOPAN_REPAIR_NOT_READY: '罗盘快速修复当前不可用，请检查配置和企业管理员绑定',
  LUOPAN_REPAIR_CHALLENGE_NOT_FOUND: '当前验证码任务不存在或已结束，请重新发起',
  LUOPAN_REPAIR_CHALLENGE_NOT_READY: '当前任务尚未等待验证码，请刷新修复状态',
  LUOPAN_REPAIR_CHALLENGE_EXPIRED: '当前验证码已过期，请重新发起快速修复',
  LUOPAN_REPAIR_ATTEMPTS_EXHAUSTED: '验证码尝试次数已用完，请重新发起快速修复',
  LUOPAN_REPAIR_NOTICE_NOT_DELIVERED: '验证码通知未送达，请检查企业管理员绑定或群修复链接',
  LUOPAN_QUICK_REPAIR_NOT_REQUIRED: '当前罗盘登录正常，无需发起验证码修复',
  LUOPAN_QUICK_REPAIR_REQUEST_INVALID: '快速修复请求格式不正确',
  LUOPAN_QUICK_REPAIR_SUBMISSION_INVALID: '验证码应为4至8位字母或数字',
  PMS_REPAIR_REQUIRED: 'PMS需要修复处理',
  PMS_SNAPSHOT_INCOMPLETE: 'PMS快照不完整',
  PMS_DATA_STALE: 'PMS数据超过90分钟未更新',
  PMS_DEVICE_REENROLL_REQUIRED: 'PMS采集设备需要重新绑定',
  PMS_SCOPE_NOT_APPROVED: 'PMS门店范围尚未授权',
  PMS_BUSINESS_DATE_UNAVAILABLE: '无法读取酒店营业日',
  PMS_BUSINESS_DATE_INVALID: '酒店营业日异常',
  PMS_COOKIE_VALIDATION_INCOMPLETE: 'Cookie 可连接酒店系统，但只读报表校验未全部通过；旧 Cookie 未被覆盖',
  PMS_COOKIE_VALIDATION_IN_PROGRESS: '当前门店正在验证 Cookie，请稍后再试',
  PMS_COOKIE_CHANGED_DURING_VALIDATION: '验证期间 Cookie 配置已变化，本次未覆盖',
  REPORT_SOURCE_CHANGED_DURING_VALIDATION: '验证期间报表配置已变化，本次未覆盖',
  BIEYANGHONG_COOKIE_INVALID: 'Cookie 格式不正确，请只粘贴 Cookie 原文',
  BIEYANGHONG_PMS_SCOPE_INVALID: '当前门店不是美团别样红 PMS，Cookie 未被保存',
  BIEYANGHONG_STORE_SCOPE_INVALID: 'Cookie 不属于当前门店，旧 Cookie 未被覆盖',
  BIEYANGHONG_EXPECTED_STORE_SCOPE_UNAVAILABLE: '尚未核对本店的美团 PMS 门店编号；首次接入或更换 PMS 后，请联系平台管理员核对官网门店编号和本店报表参数，再验证 Cookie。已有凭据未被覆盖',
  WECOM_REPAIR_BOT_CREDENTIALS_REQUIRED: '请先配置企业微信修复助手',
  WECOM_REPAIR_BOT_CONFIG_VERSION_CONFLICT: '机器人配置已被其他管理员更新，请重新确认后再保存',
  WECOM_REPAIR_BOT_NOT_CONNECTED: '企业微信修复助手尚未连接',
  WECOM_REPAIR_BOT_PAIRING_REQUIRED: '当前门店尚未绑定修复管理员',
  WECOM_REPAIR_BOT_PAIRING_LIMIT_REACHED: '当前门店修复管理员已达上限',
  WECOM_REPAIR_BOT_PAIRING_HOTEL_INVALID: '当前门店暂时无法绑定修复管理员',
  WECOM_REPAIR_ADMIN_NAME_INVALID: '请填写有效姓名，并选择人员岗位',
  WECOM_REPAIR_ADMIN_REGISTRATION_STALE: '此申请已失效、已处理或账号状态已变更，请让本人重新发送“激活”并刷新名单',
  WECOM_REPAIR_ADMIN_REGISTRATION_CONFIRM_REQUIRED: '请核对此人为在职员工，并确认所选门店后再批准',
  WECOM_REPAIR_APPROVAL_CONFIG_INVALID: '请最多选择两位绑定审批人',
  WECOM_REPAIR_APPROVAL_APPROVER_INVALID: '所选审批人已解绑或尚未核对通讯录身份，请刷新后重新选择',
  WECOM_REPAIR_APPROVAL_DIRECTORY_REQUIRED: '请先验证通讯录回调，并至少勾选一位已核对身份的审批人',
  WECOM_REPAIR_ADMIN_USER_INVALID: '请填写准确的企微机器人账号（UserID），不能使用姓名或手机号代替',
  WECOM_REPAIR_ADMIN_DIRECTORY_NOT_VERIFIED: '新人员免码授权需要先接通并验证下方通讯录回调；也可使用备用配对码',
  WECOM_REPAIR_ADMIN_HOTELS_INVALID: '请选择有效的负责门店；如需撤销全部权限，请使用解绑此人',
  WECOM_REPAIR_ADMIN_CAPACITY_REACHED: '所选门店已有20名管理员，请调整后再绑定',
  WECOM_REPAIR_ADMIN_MEMBER_NOT_FOUND: '该人员已解绑或不存在，请刷新名单后重试',
  WECOM_REPAIR_ADMIN_MEMBER_REVOKED: '该账号权限已撤销，请联系平台管理员核对人员状态',
  WECOM_REPAIR_ADMIN_DIRECTORY_USER_INVALID: '通讯录账号格式不正确，请填写成员的UserID',
  WECOM_REPAIR_ADMIN_DIRECTORY_USER_DUPLICATE: '该通讯录账号已关联其他机器人账号，请先核对并解除旧关联',
  WECOM_REPAIR_ADMIN_IDENTITY_CONFIRM_REQUIRED: '请确认通讯录成员和机器人账号属于同一个人',
  WECOM_REPAIR_ADMIN_DIRECTORY_CONFIG_INVALID: '请核对企业ID、通讯录回调Token和43位EncodingAESKey',
  WECOM_DIRECTORY_READ_CONFIG_INVALID: '请填写本企业自建应用的有效 Secret，不是机器人或回调密钥',
  WECOM_DIRECTORY_READ_CORP_MISMATCH: '通讯录读取必须使用与已配置离职回调相同的企业 ID',
  WECOM_DIRECTORY_READ_NOT_CONFIGURED: '请先展开“通讯录名称同步”，保存自建应用 Secret',
  WECOM_DIRECTORY_READ_BUSY: '名称同步正在进行，请稍后查看结果',
  WECOM_DIRECTORY_READ_CREDENTIAL_INVALID: '企业 ID 或应用 Secret 无效，请从企业微信应用管理重新核对',
  WECOM_DIRECTORY_READ_IP_FORBIDDEN: '企业微信拒绝服务器访问，请在自建应用的“企业可信 IP”添加本系统服务器 IP',
  WECOM_DIRECTORY_READ_SCOPE_FORBIDDEN: '应用无权读取通讯录，请使用自建应用 Secret 并检查应用可见的部门范围',
  WECOM_DIRECTORY_READ_RATE_LIMITED: '企业微信调用频率受限，请稍后重试',
  WECOM_DIRECTORY_READ_UNAVAILABLE: '企业微信接口暂不可用或请求超时，请稍后点击“同步企微名称”重试',
  WECOM_DIRECTORY_READ_RESPONSE_INVALID: '通讯录返回数据不完整或账号名称冲突，本次未覆盖已同步名称',
  WECOM_DIRECTORY_READ_LIMIT_EXCEEDED: '通讯录超出本次同步容量限制，本次未覆盖已同步名称，请联系平台管理员',
  WECOM_REPAIR_ADMIN_CORP_CHANGE_REQUIRES_UNLINK: '更换企业前，请先解除全部人员的旧通讯录账号关联',
  WECOM_PAYLOAD_INVALID: '企微消息格式校验失败',
  WECOM_HTTP_REJECTED: '企微接口拒绝请求',
  WECOM_BUSINESS_REJECTED: '企微平台拒绝发送',
  WECOM_NETWORK_RESULT_UNKNOWN: '发送结果待确认',
  WECOM_RESPONSE_UNREADABLE: '发送结果待确认',
  WECOM_RESPONSE_SCHEMA_INVALID: '发送结果待确认',
  WECOM_HTTP_RESULT_UNKNOWN: '发送结果待确认',
  WECOM_PROCESS_INTERRUPTED_RESULT_UNKNOWN: '服务重启前的发送结果待确认',
  WECOM_DELIVERY_LEDGER_UNAVAILABLE: '企微发送账本不可用，系统已暂停全部推送，请联系管理员恢复账本后重启服务',
  WECOM_DELIVERY_LEDGER_MISSING: '企微发送账本丢失，系统已暂停全部推送，请联系管理员恢复账本后重启服务',
  WECOM_DELIVERY_MESSAGE_KEY_ALREADY_CLAIMED: '同一批次已由另一服务进入发送流程；为避免重复群发，本次发送已阻止',
  WECOM_DELIVERY_MESSAGE_KEY_CLAIM_FAILED: '无法取得企微发送互斥凭据，系统已阻止本次发送',
  WECOM_DELIVERY_MESSAGE_KEY_CLAIM_UPDATE_FAILED: '企微发送互斥状态无法安全保存，系统已阻止本次发送',
  WECOM_LEGACY_TEST_ENDPOINT_DISABLED: '旧版企微测试通道已停用，请使用安全模板测试',
  WECOM_HOT_SELLING_RETRY_DELIVERY_NOT_FOUND: '原发送记录不存在或不属于当前门店',
  WECOM_HOT_SELLING_RETRY_ALREADY_ATTEMPTED: '该失败记录已经执行过重试，请刷新发送记录',
  WECOM_HOT_SELLING_RETRY_IN_PROGRESS: '当前门店正在处理另一条售罄预警，请稍后刷新',
  WECOM_HOT_SELLING_RETRY_NOT_CONFIGURED: '请先启用门店播报并配置企业微信机器人',
  WECOM_HOT_SELLING_RETRY_SLOT_INVALID: '当前采集时间无法生成安全的重试批次',
  WECOM_HOT_SELLING_ALREADY_DELIVERED: '该预警已经发送成功，无需重试',
  WECOM_HOT_SELLING_MANUAL_RECONCILIATION_REQUIRED: '发送结果尚未确认，请先在群内核对',
  WECOM_HOT_SELLING_PARTIAL_DELIVERY_RECONCILIATION_REQUIRED: '已有部分内容送达，请先在群内核对',
  WECOM_HOT_SELLING_DELIVERY_TYPE_NOT_SUPPORTED: '该消息类型不支持此重试操作',
  WECOM_HOT_SELLING_RETRY_BLOCKED: '当前发送记录不能重试',
  HOT_SELLING_SOLD_OUT_NONE: '当前没有可靠售罄的热销房型',
  HOT_SELLING_CURRENT_HOUR_ALREADY_ATTEMPTED: '本小时已有一条售罄预警进入发送流程',
  REVIEW_HOTEL_NOT_FOUND: '当前账号无法读取该门店，请返回门店总览重新选择，或联系管理员检查门店权限',
  REVIEW_ACCOUNT_SCOPE_FORBIDDEN: '当前账号无权读取或操作该门店，请联系管理员检查门店权限',
  REVIEW_SESSION_REQUIRED: '登录状态已失效，请重新登录',
  REVIEW_AUTH_REFRESH_INVALID: '登录状态已失效，请重新登录',
  LUOPAN_ORDER_DETAIL_NOT_CONFIGURED: '罗盘订单明细尚未配置',
  VERIFICATION_REQUIRED: '需要验证码',
  EXTERNAL_VERIFICATION_REQUIRED: '需要在官网完成验证',
  RATE_LIMITED: '操作过于频繁，请稍后重试',
  ROOM_ONLY: '不含早餐',
  BREAKFAST_INCLUDED: '含早餐',
  FULL_SYNC: '完整同步',
  PRIMARY_CALCULATION: '主要计算来源',
  AUXILIARY_CALCULATION: '辅助核对来源',
  ORDER_DETAIL: '订单明细',
  ROOM_REVENUE: '房费收入',
  PHYSICAL_INVENTORY: '实体房型库存',
  OTA_PRODUCT_INVENTORY: '渠道售卖库存',
  BUSINESS_DAY: '营业日与夜审',
  CUSTOM_REPORT: '其他辅助报表',
  PMS: '酒店系统',
  WECOM: '企业微信',
  CTRIP: '携程',
  MEITUAN: '美团',
  FLIGGY: '飞猪',
  DOUYIN: '抖音',
  QUNAR: '去哪儿',
  TONGCHENG: '同程',
}

const METRIC_LABELS: Record<string, string> = {
  totalRevenue: '当日预计房费',
  adr: '平均房价（ADR）',
  revPar: '单房收益（RevPAR）',
  soldRooms: '当日已售间夜',
  availableRooms: '当日剩余可售房',
  targetProgress: '营收目标完成率',
  sellProgress: '出租率（OCC）',
  EXPECTED_ROOM_REVENUE: '当日预计房费',
  ROOM_REVENUE: '当日房费收入',
  ADR: '平均房价（ADR）',
  REVPAR: '单房收益（RevPAR）',
  SOLD_ROOMS: '已售房间',
  SOLD_ROOM_NIGHTS: '当日已售间夜',
  AVAILABLE_ROOMS: '当日剩余可售房',
  PHYSICAL_AVAILABLE_ROOMS: '实体可售房间',
  OCCUPANCY_RATE: '出租率（OCC）',
  ORDER_COUNT: '订单量',
  STAY_ROOM_NIGHTS: '入住间夜',
  REVIEW_SCORE: '评价得分',
  GOOD_REVIEW_RATE: '好评率',
  VIEW_CONVERSION: '浏览转化率',
  PAYMENT_CONVERSION: '支付转化率',
}

const UNIT_LABELS: Record<string, string> = {
  CURRENCY: '元',
  CNY: '元',
  RMB: '元',
  ROOM: '间',
  ROOMS: '间',
  ROOM_NIGHT: '间夜',
  PERCENT: '%',
  COUNT: '条',
}

export function businessCodeLabel(code?: string | null, fallback = '系统状态') {
  if (!code) return fallback
  return BUSINESS_CODE_LABELS[code] ?? fallback
}

export function metricLabel(code: string, unit?: string) {
  if (code === 'soldRooms' && unit === 'ROOM') return '当日已售房间'
  return METRIC_LABELS[code] ?? '经营指标'
}

export function unitLabel(unit?: string | null) {
  if (!unit) return ''
  return UNIT_LABELS[unit] ?? ''
}

export function formatBusinessTime(value?: string | null, fallback = '暂无记录') {
  if (!value) return fallback
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return value
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit',
  }).format(parsed)
}

export function safeBusinessText(value?: string | null, fallback = '暂无说明') {
  if (!value) return fallback
  if (/^[A-Z][A-Z0-9_:-]+$/.test(value)) return businessCodeLabel(value, fallback)
  return value.replace(/[A-Z][A-Z0-9_:-]{3,}/g, (code) =>
    BUSINESS_CODE_LABELS[code] ?? '系统信息')
}

export function businessErrorMessage(cause: unknown, fallback: string) {
  if (!(cause instanceof Error) || !cause.message.trim()) return fallback
  const message = cause.message.trim()
  if (/[A-Za-z]{4}/.test(message) && !/[\u3400-\u9fff]/.test(message)) {
    return businessCodeLabel(message, fallback)
  }
  return safeBusinessText(message, fallback)
}

interface WeComDeliveryDiagnosticInput {
  deliveryStatus: string
  reasonCode?: string | null
  httpStatus?: number | null
  weComCode?: number | null
  networkAttempted?: boolean | null
  deliveredPartCount?: number
  partCount?: number
}

export function weComDeliveryDiagnostic(
  delivery: WeComDeliveryDiagnosticInput,
): string {
  if (delivery.deliveryStatus === 'DELIVERED') return '企业微信已确认接收。'
  if (
    delivery.deliveryStatus === 'AMBIGUOUS'
    || delivery.deliveryStatus === 'SENDING'
  ) {
    return '发送结果无法确认；为避免群内重复消息，系统不会自动重发，请先在群内核对。'
  }
  if (
    Number.isInteger(delivery.deliveredPartCount)
    && Number.isInteger(delivery.partCount)
    && Number(delivery.deliveredPartCount) > 0
  ) {
    return `已有 ${delivery.deliveredPartCount}/${delivery.partCount} 段送达；请先在群内核对，系统不会重发。`
  }
  if (delivery.reasonCode === 'WECOM_PAYLOAD_INVALID') {
    return '消息在本系统格式校验阶段被拦截，尚未请求企业微信；可重新采集当前库存后重试。'
  }
  if (delivery.reasonCode === 'WECOM_BUSINESS_REJECTED') {
    if (delivery.weComCode === 45009) {
      return '企业微信机器人当前发送频率受限；系统不会自动重发，请稍后重新采集并由管理员确认重试。'
    }
    const code = Number.isInteger(delivery.weComCode)
      ? `（错误码 ${delivery.weComCode}）`
      : ''
    return `企业微信拒绝了机器人消息${code}；请确认机器人仍在目标群且未停用，必要时更新 Webhook 后重试。`
  }
  if (delivery.reasonCode === 'WECOM_HTTP_REJECTED') {
    const status = Number.isInteger(delivery.httpStatus)
      ? `（HTTP ${delivery.httpStatus}）`
      : ''
    return `企业微信接口拒绝了请求${status}；请核对机器人 Webhook 后重试。`
  }
  if (delivery.networkAttempted === false) {
    return '消息在请求企业微信前失败；修正配置后可重新采集当前库存并重试。'
  }
  return `${businessCodeLabel(delivery.reasonCode, '企业微信未确认接收消息')}；请核对机器人配置后重试。`
}

const SAFE_READ_ERROR_MESSAGES: Record<string, string> = {
  '会话已失效，请重新登录': '登录状态已失效，请重新登录',
  '请求已被安全策略拒绝': '当前账号无权读取该门店，请联系管理员检查门店权限',
  '服务响应缺少data字段': '后台返回的数据格式异常，请刷新后重试',
}

function errorStatus(cause: unknown): number | null {
  if (!cause || typeof cause !== 'object' || !('status' in cause)) return null
  const status = (cause as { status?: unknown }).status
  return typeof status === 'number' && Number.isInteger(status) ? status : null
}

/**
 * Converts read failures into an allow-listed operator message. Unlike the
 * general command error formatter, this intentionally never echoes arbitrary
 * server detail because a fan-out read can cover secret-bearing resources.
 */
export function businessReadErrorMessage(cause: unknown, fallback: string) {
  const message = cause instanceof Error ? cause.message.trim() : ''
  if (/^[A-Z][A-Z0-9_:-]+$/.test(message)) {
    const label = businessCodeLabel(message, '')
    if (label) return label
  }
  if (SAFE_READ_ERROR_MESSAGES[message]) return SAFE_READ_ERROR_MESSAGES[message]

  const statusFromMessage = message.match(/^请求失败（(\d{3})）$/u)?.[1]
  const status = errorStatus(cause) ?? (statusFromMessage ? Number(statusFromMessage) : null)
  if (status === 401) return '登录状态已失效，请重新登录'
  if (status === 403) return '当前账号无权读取该门店，请联系管理员检查门店权限'
  if (status === 404) return '该门店已被移除或不在当前账号权限内，请返回门店总览重新选择'
  if (status === 429) return '请求过于频繁，请稍后再刷新'
  if (status !== null && status >= 500) return '后台服务读取失败，请稍后重试'
  if (/Failed to fetch|NetworkError|Load failed/i.test(message)) {
    return '无法连接后台服务，请检查网络后重试'
  }
  return fallback
}

export function businessReadFailureSummary(
  causes: unknown[],
  fallback: string,
) {
  const messages = [...new Set(
    causes
      .map((cause) => businessReadErrorMessage(cause, ''))
      .filter(Boolean),
  )]
  return messages.length ? messages.slice(0, 3).join('；') : fallback
}
