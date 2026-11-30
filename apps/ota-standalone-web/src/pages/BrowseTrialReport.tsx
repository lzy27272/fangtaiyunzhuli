import { useState } from 'react'
import type { HourlyBrowseTrial } from '../api/hourlyForecast'

const trialHours = Array.from({ length: 12 }, (_, index) => index + 12)
const statusLabels: Record<HourlyBrowseTrial['status'], string> = {
  SCHEDULED: '尚未开始',
  RUNNING: '试跑中',
  RECONCILING: '等待对账',
  COMPLETE: '已完成 14 日对账',
  INCOMPLETE: '试跑期结束，仍有缺口',
}
const number = (value: number | null | undefined, decimals = 1) =>
  typeof value === 'number' && Number.isFinite(value)
    ? value.toLocaleString('zh-CN', { maximumFractionDigits: decimals }) : '—'
const signed = (value: number | null | undefined, decimals = 1) =>
  typeof value === 'number' && Number.isFinite(value)
    ? `${value > 0 ? '+' : ''}${number(value, decimals)}` : '—'
const people = (value: number | null | undefined, decimals = 1) =>
  typeof value === 'number' && Number.isFinite(value) ? `${number(value, decimals)} 人` : '—'
const signedPeople = (value: number | null | undefined, decimals = 1) =>
  typeof value === 'number' && Number.isFinite(value) ? `${signed(value, decimals)} 人` : '—'
const time = (value: string | null | undefined) => {
  const date = value ? new Date(value) : null
  return date && Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', hourCycle: 'h23', hour: '2-digit', minute: '2-digit',
  }).format(date) : '—'
}

export function BrowseTrialReport({ trial, selectedDate }: { trial: HourlyBrowseTrial | null; selectedDate: string }) {
  const [chosenHour, setChosenHour] = useState<number | null>(null)
  if (!trial) return <section className="hourly-card hourly-trial" aria-label="浏览预测试跑">
    <h3>浏览预测试跑</h3><p>尚未收到试跑配置或对账数据，请稍后刷新。</p>
  </section>

  const inRange = selectedDate >= trial.startDate && selectedDate <= trial.endDate
  const day = trial.day?.date === selectedDate && inRange ? trial.day : null
  const hour = chosenHour ?? [...(day?.rows ?? [])].sort((a, b) => b.hour - a.hour)
    .find((row) => row.baseline != null || row.candidate != null)?.hour ?? 18
  const selected = day?.rows.find((row) => row.hour === hour)
  const verified = Boolean(day?.verifiedAt && day.actualBrowse != null)
  const officialBrowse = verified ? day?.actualBrowse : null
  const metrics = [{ label: '全部可比整点', ...trial.metrics.overall },
    ...trialHours.map((item) => ({ label: `${item}:00`, ...trial.metrics.byHour.find((row) => row.hour === item) }))]

  return <section className="hourly-card hourly-trial" aria-labelledby="browse-trial-title">
    <div className="hourly-row"><h3 id="browse-trial-title">浏览预测试跑</h3>
      <strong className="hourly-trial-status">{statusLabels[trial.status]}</strong></div>
    <p>{trial.startDate} 至 {trial.endDate} · {trial.businessDays} 个营业日 · 美团 009 归来。试跑结果用于后台对账。</p>
    <dl className="hourly-trial-progress">
      <div><dt>已过去营业日</dt><dd>{number(trial.elapsedDays, 0)}/{trial.businessDays}</dd></div>
      <div><dt>终值已核验营业日</dt><dd>{number(trial.verifiedDays, 0)}/{trial.businessDays}</dd></div>
      <div><dt>12 个整点均完成对账</dt><dd>{number(trial.completeDays, 0)}/{trial.businessDays}</dd></div>
    </dl>

    <div className="hourly-trial-section">
      <div className="hourly-row"><h3>{selectedDate} · 官方浏览终值与逐时对照</h3>
        {day && <label className="hourly-trial-hour">选择预测时间
          <select value={hour} onChange={(event) => setChosenHour(Number(event.target.value))}>
            {trialHours.map((item) => <option key={item} value={item}>{item}:00</option>)}
          </select></label>}
      </div>
      {!inRange ? <p>所选营业日不在试跑日期内。选择 {trial.startDate} 至 {trial.endDate} 查看逐时对照。</p>
        : !day ? <p>所选营业日尚无试跑记录或尚未完成读取。</p>
          : <>
            <p>{verified ? '已核验官方收盘浏览' : '官方收盘浏览待核验'} <strong>{people(officialBrowse, 0)}</strong>
              {officialBrowse != null ? ` · 核验时间 ${time(day.verifiedAt)}（北京时间）` : ' · 终值待核验'}</p>
            <dl className="hourly-trial-selection">
              <div><dt>{hour}:00 原方案预计剩余浏览</dt><dd>{people(selected?.baseline)}</dd></div>
              <div><dt>{hour}:00 试跑方案预计剩余浏览</dt><dd>{people(selected?.candidate)}</dd></div>
              <div><dt>{hour}:00 实际剩余浏览</dt><dd>{people(verified ? selected?.actualRemaining : null)}</dd></div>
            </dl>
            <div className="hourly-scroll" tabIndex={0} role="region" aria-label="浏览预测试跑逐时对照">
              <table><thead><tr><th scope="col">预测时间</th><th scope="col">发出时间</th>
                <th scope="col">原方案</th><th scope="col">试跑方案</th><th scope="col">实际剩余</th>
                <th scope="col">原方案误差</th><th scope="col">试跑方案误差</th></tr></thead>
                <tbody>{trialHours.map((item) => { const row = day.rows.find((entry) => entry.hour === item)
                  return <tr key={item} className={item === hour ? 'hourly-trial-selected' : ''}>
                    <th scope="row">{item}:00</th><td>{time(row?.issuedAt)}</td>
                    <td>{number(row?.baseline)}</td><td>{number(row?.candidate)}</td><td>{number(verified ? row?.actualRemaining : null)}</td>
                    <td>{signed(verified ? row?.baselineError : null)}</td><td>{signed(verified ? row?.candidateError : null)}</td>
                  </tr> })}</tbody></table>
            </div>
          </>}
    </div>

    <div className="hourly-trial-section">
      <h3>相同营业日与整点的误差比较</h3>
      <p>只统计原方案、试跑方案和实际剩余浏览三项齐全的配对。MAE 越小越接近实绩；有符号偏差为预测减实绩，正值表示高估。</p>
      <div className="hourly-scroll" tabIndex={0} role="region" aria-label="浏览预测试跑误差比较">
        <table><thead><tr><th scope="col">预测时间</th><th scope="col">可比配对</th>
          <th scope="col">原方案 MAE</th><th scope="col">试跑方案 MAE</th>
          <th scope="col">原方案有符号偏差</th><th scope="col">试跑方案有符号偏差</th></tr></thead>
          <tbody>{metrics.map((row) => <tr key={row.label}><th scope="row">{row.label}</th>
            <td>{number(row.pairs, 0)} 组</td><td>{people(row.baselineMae, 2)}</td>
            <td>{people(row.candidateMae, 2)}</td><td>{signedPeople(row.baselineBias, 2)}</td>
            <td>{signedPeople(row.candidateBias, 2)}</td></tr>)}</tbody></table>
      </div>
    </div>
  </section>
}
