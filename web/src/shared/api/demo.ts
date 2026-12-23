import { ApiFailure, change, MAX_DOCUMENT, object, page, readState, type State } from './state-model'
import type { AuditLog, Category, Service } from './contract/types.gen'
import type { HttpRequestConfig } from './http'

const KEY = 'homelab-public-demo-v1'
interface DemoDocument { state: State; logs: AuditLog[]; nextAuditId: number }
type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export function createDemoDocument(): DemoDocument {
  const groups = [
    {name:'Infrastructure',icon:'fa-solid fa-server',items:[
      ['Kubernetes','https://kubernetes.io/'],['Proxmox','https://www.proxmox.com/'],['Docker','https://www.docker.com/'],
    ]},
    {name:'Monitoring',icon:'fa-solid fa-chart-line',items:[
      ['Grafana','https://grafana.com/'],['Prometheus','https://prometheus.io/'],['Uptime Kuma','https://github.com/louislam/uptime-kuma'],
    ]},
    {name:'Self-hosted',icon:'fa-solid fa-house',items:[
      ['Home Assistant','https://www.home-assistant.io/'],['Immich','https://immich.app/'],['Jellyfin','https://jellyfin.org/'],
    ]},
    {name:'Development',icon:'fa-solid fa-code',items:[
      ['GitHub','https://github.com/'],['Cloudflare','https://developers.cloudflare.com/'],['Go','https://go.dev/'],
    ]},
  ]
  let nextId = 1
  const categories: Category[] = []
  const services: Service[] = []
  for (const [order, group] of groups.entries()) {
    const categoryId = nextId++
    categories.push({id:categoryId,order,name:group.name,icon:group.icon})
    for (const [index,[name,url]] of group.items.entries()) {
      services.push({id:nextId++,categoryId,order:index,name,url,logo:'',target:'_blank',monitorEnabled:false})
    }
  }
  return {state:{nextId,settings:{title:'Homelab Demo',columns:4,date:''},categories,services},logs:[],nextAuditId:1}
}

const result = (data: unknown, status=200) => status===204
  ? new Response(null,{status}) : Response.json(data,{status})
const methods:Record<string,string[]> = {
  '/dashboard':['GET'],'/categories':['GET','POST'],'/services':['GET','POST'],
  '/order':['PUT'],'/import':['PUT'],'/export':['GET'],'/audit-logs':['GET'],'/status':['GET'],
}

export function createDemoTransport(storage?: StorageLike) {
  let memory = createDemoDocument()
  let storageHealthy = true
  function load(): DemoDocument {
    try {
      const raw = storageHealthy ? storage?.getItem(KEY) : null
      if (raw) {
        const data = JSON.parse(raw) as DemoDocument
        if (!data.state || !Array.isArray(data.state.categories) || !Array.isArray(data.state.services) || !Array.isArray(data.logs)) throw new Error("invalid demo storage")
        return data
      }
    } catch { storageHealthy = false }
    return structuredClone(memory)
  }
  function save(doc: DemoDocument) {
    memory = structuredClone(doc)
    try {if (storageHealthy) storage?.setItem(KEY,JSON.stringify(doc))} catch {storageHealthy = false}
  }
  function reset() {
    memory=createDemoDocument()
    try {storage?.removeItem(KEY); storageHealthy = true} catch {storageHealthy = false}
  }
  async function request(config:HttpRequestConfig): Promise<Response> {
    try {
      const url=new URL(config.url,'https://demo.invalid')
      if (!url.pathname.startsWith('/api/v1/')) throw new ApiFailure(404,'not_found','resource not found')
      const path=url.pathname.slice('/api/v1'.length)
      const method=config.method??'GET'
      const allowed=methods[path]??(/^\/(categories|services)\/\d+$/.test(path)?['GET','PATCH','DELETE']:undefined)
      if (!allowed) throw new ApiFailure(404,'not_found','resource not found')
      if (!allowed.includes(method)) throw new ApiFailure(405,'method_not_allowed','method not allowed')
      const doc=load()
      if (method==='GET') {
        if (path==='/dashboard') return result({...doc.state.settings,statusMode:'disabled'})
        if (path==='/status') return result({})
        if (path==='/audit-logs') return result(page(doc.logs.filter(log=>
          ['action','resourceType','resourceId'].every(key=>!url.searchParams.get(key)||log[key as 'action'|'resourceType'|'resourceId']===url.searchParams.get(key))),url.searchParams,50))
        return result(readState(doc.state,path,url.searchParams))
      }
      let input:Record<string,unknown>={}
      if (method!=='DELETE') {
        if (typeof config.body!=='string') throw new ApiFailure(400,'invalid_json','expected JSON body')
        if (new TextEncoder().encode(config.body).length>MAX_DOCUMENT) throw new ApiFailure(413,'request_too_large','JSON body exceeds 512 KiB')
        try {input=object(JSON.parse(config.body))} catch {throw new ApiFailure(400,'invalid_json','invalid JSON')}
      }
      const changed=change(doc.state,new Request(url,{method}),path,input)
      // No personal identifiers or private backend records in the demo. Keep
      // only 50 compact audit entries in this browser, never in a shared database.
      const {action,resourceType,resourceId,summary,createdAt}=changed.audit
      doc.logs.unshift({id:doc.nextAuditId++,actorType:'demo',action,resourceType,resourceId,summary,createdAt})
      doc.logs=doc.logs.slice(0,50)
      save(doc)
      return result(changed.response,changed.status)
    } catch(e) {
      if (e instanceof ApiFailure) return result({code:e.code,message:e.message,fields:e.fields},e.status)
      return result({code:'internal_error',message:'demo request failed'},500)
    }
  }
  return {request,reset}
}

function browserStorage(): StorageLike|undefined {
  try {return typeof window==='undefined'?undefined:window.localStorage} catch {return undefined}
}
export const demoTransport=createDemoTransport(browserStorage())
