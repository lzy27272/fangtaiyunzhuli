import { useState, type FormEvent } from 'react'
import type { Entry, Platform, Store, Update } from '../../api/operations'
import { dateAt, fmt, money, Note, Pair, pct, projectedDifference, Segments, sign, Table, time, valid } from './common'
import { OrderChange } from './StoreAnalysis'

type Props={ store:Store; admin:boolean; update:Update; busy:boolean; date:string }
const categories = { action:'记录调整',price:'同条件比价',promotion:'活动与限制',cost:'成本核算',scenario:'收益试算',audit:'核准夜审' }
function EntryForm({store,admin,update,busy,date}:Props) {
  const [index,setIndex]=useState(0)
  const [result,setResult]=useState('')
  const options=admin ? Object.keys(categories) as Entry['type'][] : ['action'] as const
  const type=options[index]??'action'
  const competitors=store.config?.competitors??[]
  async function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form=e.currentTarget, values=new FormData(form)
    const text=(name:string)=>String(values.get(name)??'').trim()
    const num=(name:string)=>Number(text(name))
    const platform=text('platform') as Platform
    let entry:Entry
    switch(type) {
      case 'promotion':
        if(platform!=='MEITUAN'&&platform!=='CTRIP')return
        entry={type,platform,campaign:text('campaign'),restrictions:text('restrictions'),
          ...(text('attributedOrders')?{attributedOrders:num('attributedOrders')}:{}),
          ...(text('organicVisitors')?{organicVisitors:num('organicVisitors')}:{}),
        };break
      case 'action':entry={type,platform,summary:text('summary')};break
      case 'scenario':entry={type,label:text('label'),nights:num('nights'),price:num('price'),fee:num('fee')};break
      case 'audit':
        if (!values.has('confirmed')||num('sold')>num('rooms')) {setResult('请核准夜审，已售间夜不可超过实体房量。'); return}
        entry={type,date:text('date'),rooms:num('rooms'),sold:num('sold'),revenue:num('revenue'),confirmed:true};break
      case 'price':entry={type,platform,competitor:text('competitor'),roomType:text('roomType'),stayDate:text('stayDate'),
        price:num('price'),ownPrice:num('ownPrice'),conditions:text('conditions'),comparable:values.has('comparable')};break
      case 'cost':entry={type,platform,fee:num('fee'),subsidy:num('subsidy'),spend:num('spend'),
        attributedRevenue:num('attributedRevenue'),revenue:num('revenue'),refund:num('refund')};break
    }
    const ok=await update({action:'record',hotelId:store.hotelId,entry})
    if (ok) form.reset()
    setResult(ok?'已保存，可查看本店收益分析与复盘。':'请核对填写内容与权限后重试。')
  }
  const number=(name:string,label:string,step=0.01,min=0)=><label>{label}<input name={name} type="number" step={step} required min={min} /></label>
  const field=(name:string,label:string,maxLength=60)=><label>{label}<input name={name} required maxLength={maxLength}/></label>
  return <section className="box padded">
    <div className="spread wrap"><h2>本店经营记录</h2>
      <Segments options={options.map(o=>categories[o])} value={index} select={i=>{setIndex(i);setResult('')}}/></div>
    <p className="subtle">金额单位为元。仅用于经营分析，记录中请勿包含个人信息或登录凭据。</p>
    {type==='price'&&!competitors.length ? <Note>请在经营策略中先添加竞品门店。</Note> :
      <form key={type} onSubmit={submit}>
        <div className="fields">
          {['price','promotion','cost','action'].includes(type)&&<label>渠道<select name="platform">
            <option value="MEITUAN">美团</option><option value="CTRIP">携程</option>{type==='action' && <option value="PMS">PMS</option>}</select></label>}
          {type==='action'&&field('summary','调整内容，供前后两小时复盘',160)}
          {type==='promotion'&&<>
            {field('campaign','今日活动及有效状态',80)}
            {field('restrictions','平台违规或限制核验结果',100)}
            <label>活动归因订单（选填）<input name="attributedOrders" type="number" min={0} step={1}/></label>
            <label>自然访客（选填）<input name="organicVisitors" type="number" min={0} step={1}/></label>
          </>}
          {type==='price'&&<>
            <label>竞品<select name="competitor" required>{competitors.map(c=><option key={c.name}>{c.name}</option>)}</select></label>
            <label>入住日<input name="stayDate" type="date" min={date} defaultValue={date} required/></label>
            {field('roomType','房型')}{number('price','竞品价',0.01,0.01)}{number('ownPrice','本店价',0.01,0.01)}
            {field('conditions','比较条件，如含早、礼包和取消政策',150)}
          </>}
          {type==='scenario'&&<>{field('label','方案名称',30)}{number('nights','预计增售间夜',1)}{number('price','均价')}{number('fee','总费用')}</>}
          {type==='audit'&&<>
            <label>已夜审营业日<input name="date" type="date" max={dateAt(date,-1)} required/></label>
            {number('rooms','实体房量',1,1)}{number('sold','已售间夜',1)}{number('revenue','夜审房费')}
          </>}
          {type==='cost'&&<>
            {number('revenue','当日收入')}{number('fee','佣金')}{number('refund','退款')}{number('subsidy','补贴')}
            {number('spend','推广支出')}{number('attributedRevenue','推广归因收入')}
          </>}
        </div>
        {type==='price'&&<label className="check">确认同入住日、房型、入住人数、权益和取消条件可比<input type="checkbox" name="comparable"/></label>}
        {type==='audit'&&<label className="check">已核对夜审报表，同日修订将用于后续预测回测<input required type="checkbox" name="confirmed"/></label>}
        <button className="primary below" disabled={busy}>保存{categories[type]}</button>
      </form>}
    {result&&<p className="subtle" role="status">{result}</p>}
  </section>
}

export function Revenue(props:Props) {
  const { store:s,admin }=props
  const p=s.pms
  return <div className="mg-revenue">
    {(!p.observedAt||p.businessDate!==props.date||p.basis?.includes('已过时'))&&
      <p role="status" className="note">PMS {p.observedAt?'营业日 '+p.businessDate+' · ':''}{p.basis||'暂无已核验数据'}</p>}
    <section className="box padded mg-income">
      <div>
        <div className="row wrap"><h2>{p.businessDate===props.date?'今日房费收入':'营业日房费收入'}</h2>
          <strong>{money(p.revenue)}</strong>
          {valid(p.completion)&&<span className="badge green">已完成 {pct(p.completion)}</span>}
        </div>
        {valid(p.completion)&&<div className="track"><i style={{width:Math.min(100,Math.max(0,p.completion))+'%'}}/></div>}
        <div className="spread wrap mute"><span>{!valid(p.gap)?'房费缺口':p.gap<0?'超出':p.gap===0?'已达标':'还差'} <b>{money(valid(p.gap)?Math.abs(p.gap):null)}</b></span>
          <span>目标 {money(p.target)}</span></div>
      </div>
      <div>平均房价<strong>{money(p.adr)}</strong></div>
      <div>每间可售房收入<strong>{money(p.revpar)}</strong></div>
    </section>
    <div className="panes">
      <OrderChange store={s}/>
      <section className="box padded mg-estimate">
        <h2>达标压力与日终预测</h2>
        <Pair name="当前剩余可售">{fmt(p.available,' 间')}</Pair>
        <Pair name="预计日终房费">{money(p.forecast)}</Pair>
        <Pair name="预计剩余净增">{sign(p.remaining,' 间夜')}</Pair>
        <Pair name="预计新增房费">{money(valid(p.forecast)&&valid(p.revenue)?p.forecast-p.revenue:null)}</Pair>
        <Pair name="预计日终差额">{money(projectedDifference(p))}</Pair>
        <div className="mg-answer"><Pair name="按预计增售量达标所需均价">{money(p.requiredAdr)}</Pair></div>
        <Pair name="余房全部售出时达标所需均价">{money(p.selloutAdr)}</Pair>
        <Pair name="预计出租率 / ADR / RevPAR">{pct(p.forecastOcc)} / {money(p.forecastAdr)} / {money(p.forecastRevpar)}</Pair>
        <p className="subtle">{p.explanation}</p>
      </section>
    </div>
    {s.orders.events ? <>
      <section className="box storeTable">
        <h2 className="boxhd">罗盘渠道订单变化</h2>
        <Table headers={['渠道','新增单数','取消次数','新增间夜','取消间夜','净增间夜']} rows={s.orders.channels.map(c=>[
          c.name,fmt(c.createdOrders),fmt(c.cancellationEvents),fmt(c.added),fmt(c.cancelled),sign(c.net),
        ])} empty="已核验范围内没有订单变动"/>
      </section>
      <section className="box storeTable">
        <h2 className="boxhd">近两小时新增与取消明细</h2>
        <Table headers={['发生时间（北京）','本次订单序号','变动','渠道','间夜']} rows={s.orders.events.details.map(e=>[
          e.timePrecision==='SECOND'?new Date(e.occurredAt).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai',hourCycle:'h23'}):time(e.occurredAt,true),
          e.sequence,e.kind==='CREATED'?'新增':'取消',e.channel,fmt(e.roomNights),
        ])} empty="已核验范围内没有订单变动"/>
        <p className="note">相同序号代表本次统计中的同一订单。未核验的间夜和次数显示为 —。</p>
      </section>
    </> : <section className="box storeTable">
      <h2 className="boxhd">渠道订单变化 · 间夜</h2>
      <Table headers={['渠道','新增','取消','净增','房费','ADR']} rows={s.orders.channels.map(c=>[
        c.name,fmt(c.added),fmt(c.cancelled),sign(c.net),money(c.revenue),money(c.adr),
      ])}/>
    </section>}
    <div className="panes">
      <section className="box padded"><h2>经营复盘</h2>
        {s.review.length ? s.review.map((r,i)=><p className="bare" key={i}>{r}</p>):<p className="empty">暂无复盘记录</p>}</section>
      <section className="box storeTable">
        <h2 className="boxhd">收益试算</h2><Table headers={['方案','增售间夜','均价','预计净增收益']} rows={s.scenarios.map(c=>[
          c.label,fmt(c.nights),money(c.price),money(c.net),
        ])}/><p className="note">净增收益按增售间夜乘均价减总费用计算，可售量不足或未核验时留空。试算不执行调价。</p>
      </section>
    </div>
    <EntryForm {...props}/>
    {admin&&<details className="box padded space"><summary>本店操作记录</summary>
      <Table headers={['时间','摘要']} rows={s.history.map(e=>[time(e.at),<p className="long">{e.summary}</p>])}/></details>}
  </div>
}
