import { mkdirSync, readFileSync, writeFileSync, renameSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Report } from './analytics.ts'
export class AnalyticsStore {
  private root:string
  constructor(root:string) { this.root=root }
  private folder(user:string,group:string) {
    if(!/^[a-z0-9_]{3,24}$/.test(user)||! /^[a-z0-9-]{1,20}$/.test(group)) throw Error('Invalid analytics scope')
    return join(this.root,user,group)
  }
  save(user:string,r:Report) {
    const dir=this.folder(user,r.group); if(!/^[0-9a-f-]{36}$/.test(r.id)) throw Error('Invalid session')
    mkdirSync(dir,{recursive:true}); const p=join(dir,r.id+'.json');writeFileSync(p+'.tmp',JSON.stringify(r),'utf8');renameSync(p+'.tmp',p)
  }
  list(user:string,group:string):Report[] {
    try {const dir=this.folder(user,group);return readdirSync(dir).filter(f=>/^[0-9a-f-]{36}\.json$/.test(f)).flatMap(f=>{try {const r=JSON.parse(readFileSync(join(dir,f),'utf8')) as Report;return r.group===group&&r.id+'.json'===f&&r.values?[r]:[]}catch{return []}}).sort((a,b)=>b.started-a.started)}catch{return []}
  }
}
