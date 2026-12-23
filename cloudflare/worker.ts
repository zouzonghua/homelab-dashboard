import type { AuditLog, ServiceStatus } from '../web/src/shared/api/contract/types.gen'
import { ApiFailure, change, findService, MAX_DOCUMENT, notFound, object, pagination, readState, type State } from '../web/src/shared/api/state-model'
import openapi from '../api/openapi.yaml'

interface Env {
  DB: D1Database
  ASSETS: Fetcher
  DASHBOARD_PASSWORD?: string
  MONITOR_ORIGINS?: string
  DEMO_MODE?: string
}
const enc = new TextEncoder()
const json = (value: unknown, status = 200, headers?: HeadersInit) => {
  const h = new Headers(headers)
  h.set('Content-Type','application/json')
  return new Response(JSON.stringify(value),{status,headers:h})
}
const error = (e: ApiFailure) => json({code:e.code,message:e.message,...(e.fields?{fields:e.fields}:{})},e.status)
const methodError = () => new ApiFailure(405,'method_not_allowed','method not allowed')

async function authenticated(request: Request, password: string) {
  const auth = request.headers.get('Authorization') ?? ''
  if (!auth.startsWith('Basic ') || auth.length > 4096) return false
  let decoded: string
  try { decoded = new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(atob(auth.slice(6)),c=>c.charCodeAt(0))) }
  catch { return false }
  const a = new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(decoded)))
  const b = new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode('admin:'+password)))
  let diff = 0
  for (let i=0;i<a.length;i++) diff |= a[i]^b[i]
  return diff===0
}
function protect(response: Response) {
  const h = new Headers(response.headers)
  h.set('Cache-Control','private, no-store')
  h.set('X-Content-Type-Options','nosniff')
  h.set('Referrer-Policy','no-referrer')
  h.set('X-Frame-Options','DENY')
  h.set('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https: http:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
  h.set('Vary','Authorization')
  return new Response(response.body,{status:response.status,statusText:response.statusText,headers:h})
}
function requireSameOrigin(request: Request, url: URL) {
  const origin = request.headers.get('Origin')
  const site = request.headers.get('Sec-Fetch-Site')
  if ((origin !== null && origin !== url.origin) || site === 'cross-site' || site === 'same-site') {
    throw new ApiFailure(403,'forbidden','cross-origin mutation rejected')
  }
}
async function body(request: Request): Promise<Record<string,unknown>> {
  if (request.method === 'DELETE') return {}
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type') ?? '')) throw new ApiFailure(415,'invalid_json','expected application/json')
  if (Number(request.headers.get('Content-Length')) > MAX_DOCUMENT) throw new ApiFailure(413,'request_too_large','JSON body exceeds 512 KiB')
  const reader = request.body?.getReader()
  if (!reader) throw new ApiFailure(400,'invalid_json','missing JSON body')
  let length=0
  const chunks: Uint8Array[]=[]
  try {
    for (;;) {
      const {value,done}=await reader.read()
      if (done) break
      length+=value.byteLength
      if (length>MAX_DOCUMENT) { await reader.cancel(); throw new ApiFailure(413,'request_too_large','JSON body exceeds 512 KiB') }
      chunks.push(value)
    }
  } finally { reader.releaseLock() }
  const bytes=new Uint8Array(length)
  let offset=0
  for (const chunk of chunks) {bytes.set(chunk,offset);offset+=chunk.length}
  try {return object(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)))}
  catch {throw new ApiFailure(400,'invalid_json','invalid JSON')}
}
async function load(db: D1Database) {
  const row = await db.prepare('SELECT revision, document FROM dashboard_state WHERE id=1').first<{revision:number;document:string}>()
  if (!row) throw new ApiFailure(503,'database_unavailable','database migration required')
  return {revision:row.revision,state:JSON.parse(row.document) as State}
}
async function mutate(request: Request, env: Env, path: string) {
  const input=await body(request)
  // No cross-request state in memory. Re-read and revalidate if another tab
  // changes the dashboard between read and update, including order/import.
  for (let attempt=0;attempt<3;attempt++) {
    const {revision,state}=await load(env.DB)
    const result=change(state,request,path,input)
    const mutationId=crypto.randomUUID()
    const [update,log]=await env.DB.batch([
      env.DB.prepare('UPDATE dashboard_state SET revision=revision+1, mutation_id=?, document=? WHERE id=1 AND revision=?')
        .bind(mutationId,JSON.stringify(state),revision),
      env.DB.prepare('INSERT INTO audit_logs(mutation_id,action,resource_type,resource_id,entry) SELECT ?,?,?,?,? FROM dashboard_state WHERE id=1 AND mutation_id=?')
        .bind(mutationId,result.audit.action,result.audit.resourceType,result.audit.resourceId??'',JSON.stringify(result.audit),mutationId),
    ])
    if (update.meta.changes===1 && log.meta.changes===1) return result.status===204 ? new Response(null,{status:204}) : json(result.response,result.status)
    if (update.meta.changes!==0 || log.meta.changes!==0) throw new Error('inconsistent mutation')
  }
  throw new ApiFailure(409,'concurrent_update','dashboard changed; reload and retry')
}
async function auditLogs(db: D1Database, query: URLSearchParams) {
  const where:string[]=[]
  const args:string[]=[]
  for (const [key,column] of [['action','action'],['resourceType','resource_type'],['resourceId','resource_id']]) {
    const val=query.get(key)?.trim()
    if (val) {where.push(column+'=?');args.push(val)}
  }
  const clause=where.length?' WHERE '+where.join(' AND '):''
  const {limit,offset}=pagination(query,50)
  const [count,rows]=await db.batch([
    db.prepare('SELECT COUNT(*) AS total FROM audit_logs'+clause).bind(...args),
    db.prepare('SELECT id,entry FROM audit_logs'+clause+' ORDER BY id DESC LIMIT ? OFFSET ?').bind(...args,limit,offset),
  ])
  const total=Number((count.results[0] as {total:number}).total)
  const data=(rows.results as {id:number;entry:string}[]).map(r=>({...JSON.parse(r.entry),id:r.id}) as AuditLog)
  return json({data,pagination:{limit,offset,total,hasMore:offset+data.length<total}})
}
function monitorOrigins(env: Env) {
  const allowed=new Set<string>()
  for (const raw of (env.MONITOR_ORIGINS??'').split(',')) {
    try {
      const url=new URL(raw.trim())
      // Only explicit HTTPS hostnames owned/trusted by the deployer.
      if (url.protocol==='https:' && !url.username && !url.password && url.pathname==='/' && !url.search && !url.hash &&
        url.hostname.includes('.') && !/^\d+[.\d]*$/.test(url.hostname) && !/\.(local|localhost|internal|lan|home|test|invalid)$/.test(url.hostname)) allowed.add(url.origin)
    } catch { /* empty or invalid origin is disabled */ }
  }
  return allowed
}
async function status(state: State, env: Env, self: string) {
  const origins=monitorOrigins(env)
  const jobs=state.services.flatMap(service=>{
    if (!service.monitorEnabled) return []
    try {
      const url=new URL(service.monitorUrl||service.url)
      if (!origins.has(url.origin) || url.origin===self || url.username || url.password) return []
      return [{service,url}]
    } catch {return []}
  }).slice(0,20)
  const results:Record<string,ServiceStatus>={}
  // Up to 20 HEAD requests, no redirects, no credentials, no arbitrary
  // targets, no scheduled work. Use the Go deployment for LAN probes.
  await Promise.all(jobs.map(async ({service,url})=>{
    const started=Date.now()
    let code=0, message:string|undefined
    try {
      const response=await fetch(url.toString(),{method:'HEAD',redirect:'manual',signal:AbortSignal.timeout(3000)})
      code=response.status
      await response.body?.cancel()
    } catch {message='probe unavailable'}
    results[String(service.id)]={name:service.name,status:(code>=200&&code<400)||code===401||code===403?'up':'down',
      method:'HEAD',code,responseTimeMs:Math.max(1,Date.now()-started),checkedAt:new Date().toISOString(),...(message?{error:message}:{})}
  }))
  return results
}
const escapeXML=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]!))
function icon(name:string) {
  const initial=escapeXML(Array.from(name.trim()||'?')[0].toUpperCase())
  return new Response('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#665c54"/><text x="32" y="40" text-anchor="middle" font-family="sans-serif" font-size="28" fill="#fff">'+initial+'</text></svg>',{headers:{'Content-Type':'image/svg+xml'}})
}
const routes:Record<string,string[]>={
  '/dashboard':['GET'],'/export':['GET'],'/import':['PUT'],'/order':['PUT'],
  '/categories':['GET','POST'],'/services':['GET','POST'],'/audit-logs':['GET'],
  '/status':['GET'],'/status/stream':['GET'],
}
async function route(request:Request,env:Env,url:URL) {
  if (url.pathname==='/healthz' && request.method==='GET') return new Response(null)
  if (url.pathname==='/readyz' && request.method==='GET') {await env.DB.prepare('SELECT revision FROM dashboard_state WHERE id=1').first();return new Response(null)}
  if (url.pathname==='/api/openapi.yaml' && request.method==='GET') return new Response(openapi,{headers:{'Content-Type':'application/yaml'}})
  if (url.pathname==='/api/docs' && request.method==='GET') return new Response('<!doctype html><title>Homelab Dashboard API</title><h1>Homelab Dashboard API</h1><p><a href="/api/openapi.yaml">OpenAPI contract</a></p>',{headers:{'Content-Type':'text/html; charset=utf-8'}})
  if (!url.pathname.startsWith('/api/')) {
    if (request.method!=='GET'&&request.method!=='HEAD') throw methodError()
    return env.ASSETS.fetch(request)
  }
  if (!url.pathname.startsWith('/api/v1/')) throw notFound()
  const path=url.pathname.slice('/api/v1'.length)
  const methods=routes[path] ?? (/^\/(categories|services)\/\d+$/.test(path)?['GET','PATCH','DELETE']:/^\/services\/\d+\/icon$/.test(path)?['GET']:undefined)
  if (!methods) throw notFound()
  if (!methods.includes(request.method)) throw methodError()
  if (request.method!=='GET') {requireSameOrigin(request,url);return mutate(request,env,path)}
  if (path==='/audit-logs') return auditLogs(env.DB,url.searchParams)
  // Cloud mode does not run an infinite SSE loop. Older clients can fall
  // back to polling, current clients use statusMode from dashboard settings.
  if (path==='/status/stream') return new Response(null,{status:204})
  const {state}=await load(env.DB)
  if (path==='/dashboard') return json({...state.settings,statusMode:monitorOrigins(env).size?'poll':'disabled'})
  if (path==='/status') return json(await status(state,env,url.origin))
  const serviceIcon=path.match(/^\/services\/(\d+)\/icon$/)
  if (serviceIcon) return icon(findService(state,Number(serviceIcon[1])).name)
  return json(readState(state,path,url.searchParams),200,path==='/export'?{'Content-Disposition':'attachment; filename="homelab-dashboard-config.json"'}:undefined)
}
export default {
  async fetch(request:Request,env:Env):Promise<Response> {
    try {
      // Demo serves only frontend assets. Its edits live in the visitor's
      // browser. Never expose the private dashboard database or audit API.
      if (env.DEMO_MODE === '1') {
        const url=new URL(request.url)
        if (url.pathname==='/healthz' || url.pathname==='/readyz') {
          return protect(request.method==='GET' ? new Response(null) : error(methodError()))
        }
        if (url.pathname==='/api' || url.pathname.startsWith('/api/')) return protect(error(notFound()))
        if (!['GET','HEAD'].includes(request.method)) return protect(error(methodError()))
        return protect(await env.ASSETS.fetch(request))
      }
      // No default password and no unprotected static/API route. A missed
      // setup-page secret leaves the entire deployment closed.
      if (!env.DASHBOARD_PASSWORD || env.DASHBOARD_PASSWORD.length<16) return protect(new Response('Set DASHBOARD_PASSWORD (at least 16 characters) in Worker secrets.',{status:503}))
      if (!await authenticated(request,env.DASHBOARD_PASSWORD)) return protect(new Response('Authentication required',{status:401,headers:{'WWW-Authenticate':'Basic realm="Homelab", charset="UTF-8"'}}))
      return protect(await route(request,env,new URL(request.url)))
    } catch (e) {
      if (e instanceof ApiFailure) return protect(error(e))
      console.error('Cloudflare dashboard request failed')
      return protect(error(new ApiFailure(500,'internal_error','request failed')))
    }
  }
} satisfies ExportedHandler<Env>
