import {randomInt} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {check} from './analysis.mjs'
import {decide,verifyTarget,send} from './deepseek.mjs'
import {binding,directory} from './runner.mjs'
import {fingerprintWeComWebhook} from './wecom-group-robot.mjs'

// No tenant figures are used in the enrollment handshake.
export async function enroll({apiKey,url,groups=directory,scope=binding,model=decide,deliver=send}){
  check(typeof apiKey==='string'&&/^sk-[a-zA-Z0-9_-]{16,240}$/.test(apiKey),'KEY_FORMAT')
  const target=fingerprintWeComWebhook(url)
  const seal=scope()
  verifyTarget(url,target,groups())
  const answer=await model({ready:true,ideas:['LIST'],facts:{
    pms:{rooms:100,available:50},metrics:{EXPOSURE_UV:{value:1000,peer:1000},BROWSE_UV:{value:105,peer:175}}
  }},apiKey)
  check(answer?.mode==='MODEL'&&answer.action==='LIST','MODEL_PREFLIGHT')
  const challenge=String(randomInt(100000,1000000))
  const existing=groups()
  verifyTarget(url,target,existing)
  const receipt=await deliver('四方馆｜经营综合简报｜测试群核对\n仅用于验证运营测试群。请在试点配置窗口输入校验码 '+challenge+'，五分钟内有效。此消息不含门店数据。',{url,target,existing})
  check(receipt==='DELIVERED','GROUP_PREFLIGHT')
  return {scope:seal,target,url,apiKey,challenge,issued:Date.now()}
}
export function confirm(record,answer,now=Date.now()){
  check(/^[0-9]{6}$/.test(answer)&&answer===record.challenge&&record.issued<=now&&now-record.issued<300000,'BAD_CODE')
  const {apiKey,url,target,scope}=record
  return {apiKey,url,target,scope,start:now}
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  try{
    check(!process.stdout.isTTY&&!process.stdin.isTTY,'NO_TERMINAL_OUTPUT')
    const lines=readFileSync(0,'utf8').trimEnd().split('\n')
    if(process.argv[2]==='begin'&&lines.length===2){
      const record=await enroll({apiKey:lines[0],url:lines[1]})
      process.stdout.write(JSON.stringify(record))
    }else if(process.argv[2]==='complete'&&lines.length===2){
      process.stdout.write(JSON.stringify(confirm(JSON.parse(lines[0]),lines[1])))
    }else throw Error('BAD_INPUT')
  }catch(err){
    const msgs={KEY_FORMAT:'请检查 DeepSeek 密钥格式。',MODEL_PREFLIGHT:'模型测试未通过。请核对账号额度、密钥及模型响应。',
      GROUP_PREFLIGHT:'测试群未返回明确的成功回执。请先检查测试群消息和机器人状态。',
      UNSAFE_GROUP:'机器人与门店群重复或网址异常。请使用独立运营测试群的专属机器人。',BAD_CODE:'校验码不匹配或已失效。'}
    console.error(msgs[err.message]??'未通过试点配置校验。请核对机器人网址和现有试点状态。')
    process.exitCode=1
  }
}
