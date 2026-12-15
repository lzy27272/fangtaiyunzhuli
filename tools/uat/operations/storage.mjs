import { createHash,randomUUID } from 'node:crypto'
import { readFileSync,existsSync,lstatSync,writeFileSync,renameSync,rmSync,mkdirSync,readdirSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { join } from 'node:path'
import { DAY,day,invalid } from './shared.mjs'

const digest = id => createHash('sha256').update(id).digest('hex')
const key = h=>digest(JSON.stringify([h.tenantId,h.hotelId]))
const generation = h=>digest(JSON.stringify([h.pmsSystemCode,h.pmsVendorName,h.pmsChangedAt]))
export function storage(root) {
  const memory=new Map(),versions=new Map(),pruned=new Map()
  function pathFor(id) {
    if (!existsSync(root)) mkdirSync(root,{recursive:true,mode:0o700})
    const stat=lstatSync(root)
    if(!stat.isDirectory()||stat.isSymbolicLink()) invalid('STORAGE')
    return join(root,id+'.json')
  }
  function load(id,init) {
    if (!memory.has(id)) {
      let data=init()
      if(root) {
        const file=pathFor(id)
        if(existsSync(file)) {
          const stat=lstatSync(file)
          if(!stat.isFile()||stat.nlink!==1||stat.size>64*1024*1024) invalid('STORAGE')
          const saved=JSON.parse(readFileSync(file,'utf8'))
          if (saved.version!==1 || saved.id!==id || !saved.data) invalid('STORAGE')
          data=saved.data
        }
      }
      memory.set(id,data)
    }
    return memory.get(id)
  }
  function save(id,data) {
    if(root) {
      const dest=pathFor(id), temp=dest+'.'+randomUUID()+'.tmp'
      const json=JSON.stringify({version:1,id,data})
      if(Buffer.byteLength(json)>64*1024*1024) invalid('STORAGE')
      const version=digest(json)
      if(versions.get(id)===version && existsSync(dest)) { memory.set(id,data);return }
      try {
        writeFileSync(temp,json,{mode:0o600,flag:'wx'})
        renameSync(temp,dest)
        versions.set(id,version)
      } catch {
        memory.delete(id)
        invalid('STORAGE')
      } finally {rmSync(temp,{force:true})}
    }
    memory.set(id,data)
  }
  return {
    config:()=>load('settings',()=>({revision:0,base:{},stores:{},regions:{},changes:{}})),
    saveConfig:cfg=>save('settings',cfg),
    // Keep only aggregates. Exclude product and room names, notices and identifiers of operators.
    capture(h,now,rooms) {
      if(!root || !rooms.observedAt || !rooms.dates.length) return
      const id=key(h),d=day(now)
      const dir=join(root,id+'.inventory')
      mkdirSync(dir,{recursive:true,mode:0o700})
      if(!lstatSync(dir).isDirectory()||lstatSync(dir).isSymbolicLink()) invalid('STORAGE')
      if(pruned.get(id)!==d) {
        for(const file of readdirSync(dir)) if(/^\d{4}-\d\d-\d\d-\d\d\.json\.gz$/.test(file) && file.slice(0,10)<day(now-364*DAY))
          rmSync(join(dir,file))
        pruned.set(id,d)
      }
      const slot=d+'-'+new Date(now+8*3600000).toISOString().slice(11,13)
      const dest=join(dir,slot+'.json.gz')
      const dates=rooms.dates.map(r=>({date:r.date,sold:r.sold,available:r.available,capacity:r.capacity,rooms:r.rooms.map(room=>({
        code:room.code,available:room.available,capacity:room.capacity,tags:room.tags,channels:room.channels.map(c=>({
          platform:c.platformCode,status:c.status,available:c.available,updatedAt:c.updatedAt,
          ...(c.platformCode==='MEITUAN' && c.status==='CLOSED' && ['MERCHANT','AUTOMATIC','MERCHANT_FULL'].includes(c.closureCause)
            && {closureCause:c.closureCause}),
          prices:(c.products??[]).filter(p=>p.status==='OPEN' && Number.isFinite(p.price) && p.price>0)
            .map(p=>({code:p.code,price:p.price,updatedAt:p.updatedAt??null,observedAt:p.observedAt??null}))
        }))}))}))
      const text=JSON.stringify({version:1,id,generation:generation(h),slot,pmsAt:rooms.observedAt,dates})
      const signature=digest(text)
      if(versions.get(id+'.inventory')===signature) return
      const temp=dest+'.'+randomUUID()+'.tmp'
      try {
        writeFileSync(temp,gzipSync(text),{flag:'wx',mode:0o600})
        renameSync(temp,dest)
        versions.set(id+'.inventory',signature)
      } finally {rmSync(temp,{force:true})}
    },
    get(h) {
      const gen=generation(h)
      const x=load(key(h),()=>({generation:gen}))
      // Never carry live room mappings or open cases across a PMS cutover.
      if(x.generation!==gen) {
        const fresh={generation:gen,days:x.days,audits:x.audits,auditRevisions:x.auditRevisions,entries:x.entries,
          archivedTasks:[...(x.archivedTasks??[]),...(x.tasks??[])],taskSequence:x.taskSequence}
        memory.set(key(h),fresh)
        return fresh
      }
      return x
    },
    save(h,data,now) {
      if(data.generation!==generation(h)) invalid('CONFLICT')
      const cutoff=years=>{const d=new Date(now);d.setUTCFullYear(d.getUTCFullYear()-years);return day(+d)}
      for(const [id,y] of Object.entries({audits:5,auditRevisions:5,days:5,forecasts:2,entries:3,archivedTasks:3,notices:3})) {
        const before=cutoff(y)
        if(data[id]) data[id]=data[id].filter(x=>(x.date??x.at??x.createdAt??'').slice(0,10)>=before)
      }
      for (const name of ['sent','rounds','digests']) {
        for(const k of Object.keys(data[name]??{})) if(k.slice(0,10)<day(now-364*DAY)) delete data[name][k]
      }
      save(key(h),data)
    },
  }
}
