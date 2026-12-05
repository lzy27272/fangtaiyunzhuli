const API_PREFIX = '/api/v1/ota-console/golden-swan-repair'

export const renderGoldenSwanMobileRepairPage = () => `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
  <meta name="referrer" content="no-referrer">
  <title>金天鹅采集修复 · 四方馆</title>
  <style>
    :root{font-family:system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;color:#17332d;background:#f3f0e8;font-size:16px}*{box-sizing:border-box}body{margin:0;padding:24px 16px;padding-bottom:max(24px,env(safe-area-inset-bottom))}main{max-width:480px;margin:0 auto;background:#fff;border:1px solid #d8d4c8;border-radius:16px;padding:24px}h1{font-size:25px;line-height:1.3;margin:0 0 12px}.hint,.foot,.expiry{color:#52665e;line-height:1.65}.hint{margin:0 0 20px}.store{margin:0 0 16px;padding:14px;border-radius:12px;background:#f0f6f2;font-weight:700;overflow-wrap:anywhere}.status{padding:14px;border-radius:12px;background:#f7f4eb;line-height:1.65;overflow-wrap:anywhere}.status.error{color:#962c22;background:#fff0ed}.status.success{color:#126044;background:#eaf7f0}.expiry{font-size:14px;margin:10px 0 0;font-variant-numeric:tabular-nums}form{margin-top:20px}label{display:block;font-weight:700;margin:16px 0 8px}input{width:100%;min-height:48px;padding:12px;border:1px solid #96a99f;border-radius:10px;font:inherit;font-size:20px;letter-spacing:3px;caret-color:#176b52}button{display:block;min-height:48px;width:100%;padding:12px 14px;border:0;border-radius:10px;background:#176b52;color:#fff;font:inherit;font-weight:700;cursor:pointer}button:hover:not(:disabled){background:#125641}button:active:not(:disabled){background:#0e4433}button:disabled{background:#d9e4de;color:#475e52;cursor:wait}button:focus-visible,input:focus-visible{outline:3px solid #176b52;outline-offset:3px}::selection{background:#cceadd;color:#17332d}.action{margin-top:16px}.secondary{background:#eef5f0;color:#176b52;border:1px solid #adc2b5}.secondary:hover:not(:disabled){background:#dfece4}.captcha-button{width:240px;max-width:100%;margin:0 auto;padding:8px;border:1px solid #c3d2c8;background:#f6f9f7;color:#365c48}.captcha-button:hover:not(:disabled){background:#eef5f0}.captcha-button img{display:block;width:100%;height:auto;min-height:60px;object-fit:contain;image-rendering:auto}.captcha-button span{display:block;font-size:13px;font-weight:400;margin-top:6px}.captcha-button.enlarged{width:100%}.input-hint{font-size:14px;color:#52665e;margin:8px 0 0;line-height:1.5}.foot{font-size:13px;margin:24px 0 0;padding-top:16px;border-top:1px solid #d8e1d9}[hidden]{display:none!important}@media(max-width:400px){body{padding:16px 12px}main{padding:20px}h1{font-size:23px}}@media(orientation:landscape) and (max-height:500px){body{padding-top:12px}main{max-width:600px}}
  </style>
  <script src="${API_PREFIX}/client.js" defer></script>
</head>
<body>
<main>
  <h1>金天鹅采集修复</h1>
  <p class="hint">核对门店后，填写厂商图片中的验证码即可修复。无需登录管理后台。</p>
  <div id="store" class="store">正在读取门店信息…</div>
  <div id="status" class="status" role="status" aria-live="polite">正在检查修复链接…</div>
  <p id="expiry" class="expiry"></p>
  <button id="prepare" class="action" type="button" hidden>获取验证码</button>
  <form id="form" autocomplete="off" novalidate hidden>
    <button id="zoom" class="captcha-button" type="button" aria-pressed="false" aria-label="放大验证码图片">
      <img id="captcha" alt="金天鹅官方登录验证码">
      <span id="zoom-label">点图放大</span>
    </button>
    <label for="answer">验证码</label>
    <input id="answer" name="captcha" type="text" inputmode="text" minlength="1" maxlength="8" pattern="[A-Za-z0-9]{1,8}" required autocomplete="off" autocapitalize="off" spellcheck="false" aria-describedby="input-hint">
    <p id="input-hint" class="input-hint">请手动输入图片中的 1–8 位字母或数字。</p>
    <button id="submit" class="action" type="submit">验证并采集</button>
  </form>
  <button id="retry" class="action secondary" type="button" hidden>重新检查状态</button>
  <p class="foot">修复链接仅限当前门店，30 分钟内有效。验证码单独计时，过期后可重新获取。本页不展示账号、密码或 Cookie，也不会发送群消息。</p>
</main>
</body>
</html>`

const mobileRepairClient = () => {
  const prefix = '/api/v1/ota-console/golden-swan-repair'
  let token = location.hash.slice(1)
  history.replaceState(null, '', location.pathname)
  const node = id => document.getElementById(id)
  const store = node('store'), status = node('status'), expiry = node('expiry')
  const prepare = node('prepare'), form = node('form'), answer = node('answer')
  const submit = node('submit'), retry = node('retry'), image = node('captcha')
  const zoom = node('zoom'), zoomLabel = node('zoom-label')
  const states = new Set(['IDLE', 'PREPARING', 'WAITING_FOR_CAPTCHA', 'VERIFYING',
    'COLLECTING', 'COMPLETE', 'PARTIAL', 'FAILED', 'EXPIRED'])
  let view = null, action = '', checking = false, revision = 0, stopped = false
  let pollTimer = null, clockTimer = null, checkRequired = false, feedback = ''
  let imageKey = '', hadCaptcha = false
  const setStatus = (message, kind = '') => {
    status.textContent = message
    status.className = 'status' + (kind ? ' ' + kind : '')
  }
  const stopTimers = () => {
    clearTimeout(pollTimer)
    clearInterval(clockTimer)
  }
  const clearImage = () => {
    image.removeAttribute('src')
    imageKey = ''
    answer.value = ''
    zoom.classList.remove('enlarged')
    zoom.setAttribute('aria-pressed', 'false')
    zoom.setAttribute('aria-label', '放大验证码图片')
    zoomLabel.textContent = '点图放大'
  }
  const requestNewLink = () => '请在企业微信发送“修复' + (view?.hotelCode || '017') + '”获取新链接。'
  const endLink = () => {
    stopped = true
    token = ''
    revision += 1
    stopTimers()
    clearImage()
    prepare.hidden = form.hidden = retry.hidden = true
    expiry.textContent = ''
    setStatus('修复链接已失效。' + requestNewLink(), 'error')
  }
  const remaining = date => Math.ceil((Date.parse(date) - Date.now()) / 1000)
  const duration = seconds => Math.floor(seconds / 60) + '分' + String(seconds % 60).padStart(2, '0') + '秒'
  const validImage = value => typeof value === 'string' && value.length <= 100000
    && /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(value)
  const captchaExpired = () => view?.state === 'WAITING_FOR_CAPTCHA'
    && (!Number.isFinite(Date.parse(view.captchaExpiresAt)) || remaining(view.captchaExpiresAt) <= 0)
  const countText = () => Number.isInteger(view?.attemptsRemaining)
    ? '剩余 ' + Math.max(0, view.attemptsRemaining) + ' 次提交机会。' : ''
  const render = () => {
    if (stopped || !view) return
    if (remaining(view.expiresAt) <= 0) { endLink(); return }
    store.textContent = view.hotelCode + ' · ' + view.hotelName
    expiry.textContent = '修复链接剩余 ' + duration(remaining(view.expiresAt))
    prepare.hidden = form.hidden = retry.hidden = true
    prepare.disabled = submit.disabled = answer.disabled = Boolean(action)
    if (action) {
      setStatus(action === 'prepare' ? '正在获取厂商验证码，请稍候…' : action === 'collect' ? '正在补采并核验全部来源，无需再次验证…' : '正在验证并采集，请稍候…')
      return
    }
    if (checkRequired) {
      retry.hidden = false
      retry.disabled = checking
      setStatus(feedback || '暂时无法读取修复状态，请稍后重新检查。', 'error')
      return
    }
    if (view.state === 'PARTIAL' || (view.state === 'FAILED' && view.loginVerified)) {
      clearImage()
      const result = view.collection
      const counts = Number.isInteger(result?.sourceCount) && Number.isInteger(result?.successfulSourceCount)
        ? result.successfulSourceCount + '/' + result.sourceCount + '个来源完整。' : ''
      const missing = Array.isArray(result?.missingSources) ? '待补齐：' + result.missingSources.join('、') + '。' : ''
      setStatus('登录已通过，但修复尚未完成。' + counts + missing + '无需再次输入验证码，可补采并重新核验。本次未自动群发。', 'error')
      if (view.collectionAttemptsRemaining !== 0) {
        prepare.hidden = false
        prepare.textContent = '补采并核验全部来源'
      } else setStatus('登录已通过，本次补采仍未齐。' + counts + missing + '补采次数已用完，请在企微发送“修复' + view.hotelCode + '”继续检查，无需重复验证码。', 'error')
      return
    }
    if (view.state === 'COMPLETE') {
      clearImage()
      const result = view.collection
      const counts = Number.isInteger(result?.sourceCount) && Number.isInteger(result?.successfulSourceCount)
        ? result.successfulSourceCount + '/' + result.sourceCount + ' 个来源可用。' : ''
      if (result?.status === 'SUCCEEDED') {
        setStatus('登录与本次 PMS 采集已完成。' + counts + '本页未发送群消息。', 'success')
      } else if (result?.status === 'PARTIAL') {
        setStatus('登录已恢复，本次采集仅部分数据可用。' + counts + '其余来源仍需核验。本页未发送群消息。')
      } else {
        setStatus('登录验证已完成，采集结果尚待确认。本页未发送群消息。')
      }
      expiry.textContent = ''
      stopped = true
      token = ''
      stopTimers()
      return
    }
    if (view.state === 'FAILED' || (view.state === 'IDLE' && view.attemptsRemaining === 0)) {
      clearImage()
      const message = view.reasonCode === 'GOLDEN_SWAN_STORE_SCOPE_MISMATCH'
        ? '厂商门店与本链接不匹配，请联系管理员核对绑定。'
        : view.reasonCode === 'GOLDEN_SWAN_LOGIN_CREDENTIALS_REJECTED'
          ? '厂商未接受登录资料，请联系门店管理员核对。'
          : '本次修复未完成。'
      setStatus(message + requestNewLink(), 'error')
      stopped = true
      token = ''
      stopTimers()
      return
    }
    if (view.state === 'EXPIRED') { endLink(); return }
    if (view.state === 'IDLE' || captchaExpired()) {
      const expired = captchaExpired() || view.reasonCode === 'GOLDEN_SWAN_CAPTCHA_EXPIRED'
      clearImage()
      prepare.hidden = false
      prepare.textContent = hadCaptcha || view.reasonCode ? '重新获取验证码' : '获取验证码'
      const message = expired ? '验证码已过期，修复链接仍有效。请重新获取验证码。'
        : view.reasonCode === 'GOLDEN_SWAN_CAPTCHA_REJECTED'
          ? '验证码未通过，请重新获取后再试。'
          : view.reasonCode ? '暂未完成厂商验证，请重新获取验证码。'
            : '点击“获取验证码”，再手动填写厂商图片中的验证码。'
      setStatus(message + countText(), view.reasonCode || expired ? 'error' : '')
      return
    }
    if (view.state === 'WAITING_FOR_CAPTCHA') {
      if (!view.challengeId || !validImage(view.captchaImage)) {
        checkRequired = true
        feedback = '验证码图片尚未就绪，请重新检查状态。'
        render()
        return
      }
      const key = view.challengeId + ':' + view.captchaImage
      if (imageKey !== key) {
        clearImage()
        image.src = view.captchaImage
        imageKey = key
      }
      hadCaptcha = true
      form.hidden = false
      submit.disabled = !/^[A-Za-z0-9]{1,8}$/.test(answer.value.trim())
      expiry.textContent += '；验证码剩余 ' + duration(remaining(view.captchaExpiresAt))
      setStatus(feedback || '请填写图片中的验证码。' + countText(), feedback ? 'error' : '')
      return
    }
    clearImage()
    setStatus(view.state === 'PREPARING' ? '正在准备厂商验证码，请稍候…'
      : view.state === 'COLLECTING' ? '登录已验证，正在重新采集 PMS 数据…'
        : '正在验证验证码，请稍候…')
  }
  const request = async (path, body) => {
    const response = await fetch(prefix + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: 'Repair ' + token,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    if ([401, 404, 410].includes(response.status)) {
      const error = new Error('LINK_INVALID')
      error.linkInvalid = true
      throw error
    }
    if (!response.ok) throw new Error('REQUEST_FAILED')
    const data = (await response.json()).data
    if (!data || !states.has(data.state) || typeof data.hotelCode !== 'string'
      || typeof data.hotelName !== 'string' || !Number.isFinite(Date.parse(data.expiresAt))) {
      throw new Error('RESPONSE_INVALID')
    }
    return data
  }
  const apply = data => {
    if (!data || stopped) return
    if (view?.challengeId !== data.challengeId) clearImage()
    view = data
    checkRequired = false
    feedback = ''
    render()
  }
  const schedulePoll = () => {
    clearTimeout(pollTimer)
    if (!stopped && token && !checkRequired && !action && view
      && ['PREPARING', 'WAITING_FOR_CAPTCHA', 'VERIFYING', 'COLLECTING'].includes(view.state)) {
      pollTimer = setTimeout(() => { void refresh() }, 1500)
    }
  }
  const refresh = async () => {
    if (stopped || checking || action) return
    if (!token) { endLink(); return }
    checking = true
    retry.disabled = true
    const started = revision
    try {
      const data = await request('/status')
      if (started === revision) apply(data)
    } catch (error) {
      if (started === revision && !stopped) {
        if (error.linkInvalid) endLink()
        else {
          checkRequired = true
          feedback = '暂时无法读取修复状态，请稍后重新检查。'
          if (view) render()
          else { retry.hidden = false; setStatus(feedback, 'error') }
        }
      }
    } finally {
      checking = false
      retry.disabled = false
      schedulePoll()
    }
  }
  const mutate = async (kind, body) => {
    if (stopped || action || checkRequired) return
    action = kind
    revision += 1
    clearTimeout(pollTimer)
    clearImage()
    render()
    try {
      const data = await request('/' + kind, body)
      action = ''
      apply(data)
    } catch (error) {
      action = ''
      if (!stopped) {
        if (error.linkInvalid) endLink()
        else {
          checkRequired = true
          feedback = kind === 'submit' ? '未能确认提交结果，请先检查状态。'
            : kind === 'collect' ? '未能确认补采结果，请先检查状态。'
              : '暂时无法获取验证码，请先检查状态。'
          retry.textContent = kind === 'submit' ? '检查提交结果' : '重新检查状态'
          render()
        }
      }
    } finally {
      schedulePoll()
    }
  }
  prepare.addEventListener('click', () => {
    if (view?.state === 'PARTIAL' || (view?.state === 'FAILED' && view.loginVerified)) {
      if (view.collectionAttemptsRemaining !== 0) void mutate('collect', {})
      return
    }
    if (!view || !['IDLE', 'WAITING_FOR_CAPTCHA'].includes(view.state)
      || (view.state === 'WAITING_FOR_CAPTCHA' && !captchaExpired())) return
    void mutate('prepare', {})
  })
  answer.addEventListener('input', () => {
    feedback = ''
    render()
  })
  form.addEventListener('submit', event => {
    event.preventDefault()
    if (action || checkRequired || stopped || view?.state !== 'WAITING_FOR_CAPTCHA') return
    if (captchaExpired()) { render(); return }
    const value = answer.value.trim()
    if (!/^[A-Za-z0-9]{1,8}$/.test(value)) {
      feedback = '请输入图片中的 1–8 位字母或数字。'
      render()
      return
    }
    void mutate('submit', { challengeId: view.challengeId, captcha: value })
  })
  retry.addEventListener('click', () => { void refresh() })
  zoom.addEventListener('click', () => {
    const enlarged = zoom.classList.toggle('enlarged')
    zoom.setAttribute('aria-pressed', String(enlarged))
    zoom.setAttribute('aria-label', enlarged ? '缩小验证码图片' : '放大验证码图片')
    zoomLabel.textContent = enlarged ? '点图缩小' : '点图放大'
  })
  clockTimer = setInterval(render, 1000)
  void refresh()
}

export const renderGoldenSwanMobileRepairClientScript = () => `(${mobileRepairClient.toString()})()`
