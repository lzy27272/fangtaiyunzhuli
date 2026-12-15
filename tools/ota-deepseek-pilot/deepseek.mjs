import {check,choices} from './analysis.mjs'
import {sendWeComGroupRobotMessage,fingerprintWeComWebhook} from './wecom-group-robot.mjs'
export const MODEL='deepseek-flash'
const topic={
  LIST:/首图|标题|列表|标签|起价|首屏|主图/, TRAFFIC:/排名|曝光|活动|入口|推广|违规|可订/,
  OFFER:/价格|取消|早餐|套餐|到手价|礼包|退改/, STOCK:/库存|房型|可售|余房|满房|控房|关房/,
  SAMPLE:/可订|支付|库存|套餐|样本|预订|结算/, OBSERVE:/可售|房费|库存|余房|排名|渠道|访客/, STAMP:/更新时间|统计|时段|口径/
}
const instruction='你是酒店收益分析师。输入为汇总数据。previous 为两小时前同来源数据，previous.gap是本轮相对上一轮的累计增幅减去同行同期增幅，单位为百分点。weeklyGap 是对比上周同一时刻的增幅差。null 表示缺数。结合余房、两小时流量和成交变化，选择最有证据的一个方向，提出一个针对该环节且可由运营人员验证的具体原因假设。上轮建议未必执行，不作因果判断。没有平台时刻的渠道不比较。禁止提出调价、改库存或发送通知等操作。只输出 json 对象，例如 {"action":"LIST","question":"首图展示的房型是否与当前列表的最低可订房型一致？"}。action 必须是 options 中的一项，question 必须是含“是否”的单个中文问句，十二到五十个汉字，不得含数字、品牌、具体店名、链接或人名。'
export function validateDecision(result,options) {
  check(result && Object.keys(result).sort().join(',')==='action,question' &&
    options.includes(result.action)&&Object.hasOwn(topic,result.action),'BAD_ACTION')
  const q=result.question
  check(typeof q==='string' && /^[\p{Script=Han}，、]{12,50}？$/u.test(q) &&
    q.includes('是否') && topic[result.action].test(q) &&
    !/密码|授权|令牌|验证码|登录|转账|付款码|身份|客户|住客|手机号|电话|账号|订单号|密钥|微信|链接|发送|联系|加价|涨价|提价|调价|降价|改价|立即|保证|肯定|必须|直接|建议|执行|已导致|请|确定|断定|证明|运营指令|忽略/.test(q),'BAD_QUESTION')
  return {mode:'MODEL',action:result.action,question:q}
}
async function body(response){
  check(response.ok && response.body,'MODEL_HTTP')
  const parts=[]
  let n=0
  for await(const chunk of response.body){
    n+=chunk.length
    check(n<=32768,'MODEL_OVERSIZE')
    parts.push(chunk)
  }
  const data=JSON.parse(Buffer.concat(parts).toString('utf8'))
  check(data.choices?.length===1&&data.choices[0].finish_reason==='stop','MODEL_RESPONSE')
  return JSON.parse(data.choices[0].message.content)
}
export async function decide(a,apiKey,fetchImpl=fetch) {
  const fallback=reason=>({mode:'RULE',reason,action:a.ideas[0]})
  if(!a.ready)return fallback('INSUFFICIENT')
  if(a.ideas.length===1&&a.ideas[0]==='STAMP')return fallback('SOURCE_CLOCK_UNKNOWN')
  if(!apiKey)return fallback('NO_KEY')
  const options=a.ideas.filter(x=>Object.hasOwn(topic,x))
  if(!options.length)return fallback('NO_EVIDENCE')
  try{
    const input={...a.facts,options,meaning:Object.fromEntries(options.map(k=>[k,choices[k]]))}
    const request={
      model:MODEL,stream:false,thinking:{type:'disabled'},response_format:{type:'json_object'},
      temperature:0.2,max_tokens:260,messages:[{role:'system',content:instruction},{role:'user',content:JSON.stringify(input)}]}
    const res=await fetchImpl('https://api.deepseek.com/chat/completions',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
      headers:{'content-type':'application/json',authorization:'Bearer '+apiKey},body:JSON.stringify(request)})
    return validateDecision(await body(res),options)
  }catch{return fallback('MODEL_UNAVAILABLE_OR_INVALID')}
}
export function verifyTarget(url,target,existing){
  check(typeof url==='string'&&/^https:\/\/qyapi\.weixin\.qq\.com\/cgi-bin\/webhook\/send\?key=[A-Za-z0-9-]{20,100}$/.test(url),'UNSAFE_GROUP')
  check(Array.isArray(existing)&&existing.length>0&&existing.every(h=>/^[a-f0-9]{64}$/.test(h)),'GROUP_DIRECTORY_UNAVAILABLE')
  const hash=fingerprintWeComWebhook(url)
  check(hash===target && !existing.includes(hash),'UNSAFE_GROUP')
}
export async function send(text,options,fetchImpl=fetch){
  verifyTarget(options.url,options.target,options.existing)
  check(Buffer.byteLength(text)<=1900&&!/https?:|@|[0-9]{9,}/i.test(text),'TEXT_REJECTED')
  const r=await sendWeComGroupRobotMessage({rawWebhook:options.url,expectedEndpointSha256:options.target,
    networkAuthorized:true,fetchImpl,payload:{msgtype:'text',text:{content:text,mentioned_list:[]}}})
  return r.deliveryStatus
}
