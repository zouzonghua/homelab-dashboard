import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm, readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'

const wrangler = join(process.cwd(),'node_modules','wrangler','bin','wrangler.js')
const password = 'local-test-only-password-123'
const auth = 'Basic '+Buffer.from('admin:'+password).toString('base64')
const config=JSON.parse(await readFile(new URL('../wrangler.jsonc',import.meta.url),'utf8'))
const dbId=config.d1_databases[0].database_id

async function start(t, { persist, bundle, secret = true, monitor = '', outbound = [], demo = false }) {
  const modules = (await readdir(bundle)).filter(file=>file.endsWith('.js')||file.endsWith('.yaml')).map(file=>({
    type:file.endsWith('.yaml')?'Text':'ESModule',path:join(bundle,file),
  })).sort((a,b)=>a.type==='ESModule'?-1:1)
  const mf=new Miniflare(convertV4MiniflareOptions({
    modules, modulesRoot:bundle, compatibilityDate:config.compatibility_date,
    d1Databases:{DB:dbId}, resourcePersistencePath:join(persist,'v3'),
    bindings:{DASHBOARD_PASSWORD:secret?password:'',MONITOR_ORIGINS:monitor,DEMO_MODE:demo?'1':''},
    assets:{directory:join(process.cwd(),config.assets.directory),binding:config.assets.binding,run_worker_first:config.assets.run_worker_first,
      assetConfig:{not_found_handling:config.assets.not_found_handling},routerConfig:{has_user_worker:true,invoke_user_worker_ahead_of_assets:config.assets.run_worker_first}},
    outboundService:request=>{
      outbound.push({url:request.url,method:request.method,authorization:request.headers.get('authorization')})
      return new Response(null,{status:302,headers:{Location:'https://untrusted.example/path'}})
    },
  }))
  t.after(()=>mf.dispose())
  await mf.ready
  const request=(path,init)=>mf.dispatchFetch('https://dashboard.example'+path,init)
  request.dispose=()=>mf.dispose()
  return request
}
async function bundleWorker(persist) {
  const bundle=join(persist,'bundle')
  const r=spawnSync(process.execPath,[wrangler,'deploy','--dry-run','--outdir',bundle],{
    encoding:'utf8',env:{...process.env,WRANGLER_SEND_METRICS:'false',WRANGLER_HIDE_BANNER:'true',XDG_CONFIG_HOME:persist,XDG_CACHE_HOME:persist}})
  assert.equal(r.status,0,r.stdout+r.stderr)
  return bundle
}
function migrate(persist) {
  const r=spawnSync(process.execPath,[wrangler,'d1','migrations','apply','DB','--local','--persist-to',persist],{encoding:'utf8',env:{...process.env,WRANGLER_SEND_METRICS:'false',WRANGLER_HIDE_BANNER:'true',XDG_CONFIG_HOME:persist,XDG_CACHE_HOME:persist}})
  assert.equal(r.status,0,r.stdout+r.stderr)
}
async function api(base,path,method='GET',data,expected=200,headers={}) {
  const response=await base('/api/v1'+path,{method,headers:{Authorization:auth,...(data!==undefined?{'Content-Type':'application/json'}:{}),...headers},...(data!==undefined?{body:JSON.stringify(data)}:{})})
  assert.equal(response.status,expected,method+' '+path+' '+(response.status===expected?'':await response.text()))
  return expected===204?null:response.json()
}
test('one-click Worker: migration, auth, real D1 persistence, CRUD, audited CAS, backup and protected assets', {timeout:120000},async t=>{
  const persist=await mkdtemp(join(tmpdir(),'homelab-d1-'))
  t.after(()=>rm(persist,{recursive:true,force:true}))
  migrate(persist)
  migrate(persist) // idempotent deploy migration
  const bundle=await bundleWorker(persist)
  const base=await start(t,{persist,bundle})
  for(const path of ['/','/api/v1/dashboard','/api/v1/export','/icons/app.svg','/api/openapi.yaml','/api/v1/categories']) {
    const res=await base(path)
    assert.equal(res.status,401,path)
    assert.match(res.headers.get('www-authenticate'),/Basic/)
    assert.match(res.headers.get('cache-control'),/no-store/)
  }
  assert.equal((await base('/',{headers:{Authorization:'Basic '+Buffer.from('admin:wrong-password').toString('base64')}})).status,401)
  const index=await base('/',{headers:{Authorization:auth}})
  assert.equal(index.status,200)
  assert.match(await index.text(),/<div id="root"><\/div>/)
  const asset=await base('/icons/app.svg',{headers:{Authorization:auth}})
  assert.equal(asset.status,200)
  assert.match(asset.headers.get('content-type'),/svg/)
  assert.equal((await base('/api/openapi.yaml',{headers:{Authorization:auth}})).status,200)
  assert.equal((await base('/readyz',{headers:{Authorization:auth}})).status,200)
  assert.equal((await api(base,'/dashboard')).statusMode,'disabled')
  assert.equal((await api(base,'/categories')).data.length,0)
  await api(base,'/categories','POST',{name:'bad-origin',icon:'fa-folder'},403,{Origin:'https://other.example'})
  await api(base,'/categories','POST',{name:'',icon:'fa-folder'},422)
  const a=await api(base,'/categories','POST',{name:'A',icon:'fa-folder'},201)
  const b=await api(base,'/categories','POST',{name:'B',icon:'fa-folder'},201)
  const concurrency=await Promise.all([1,2].map(i=>api(base,'/categories','POST',{name:'Concurrent '+i,icon:'fa-folder'},201)))
  assert.notEqual(concurrency[0].id,concurrency[1].id)
  const svc=await api(base,'/services','POST',{name:'Test',categoryId:a.id,url:'https://example.invalid',target:'_blank',monitorEnabled:true},201)
  await api(base,'/services','POST',{name:'Unsafe',categoryId:a.id,url:'javascript:alert(1)',target:'_blank'},422)
  await api(base,'/services','PATCH',{name:'Updated'},405)
  await api(base,'/services/'+svc.id,'PATCH',{name:'<script>& test'})
  const icon=await base('/api/v1/services/'+svc.id+'/icon',{headers:{Authorization:auth}})
  assert.equal(icon.status,200)
  assert.match(await icon.text(),/&lt;/)
  assert.deepEqual(await api(base,'/status'),{})
  assert.equal((await base('/api/v1/status/stream',{headers:{Authorization:auth}})).status,204)
  const ids=[b.id,a.id,...concurrency.map(c=>c.id)]
  await api(base,'/order','PUT',{ids:[a.id,a.id]},409)
  await api(base,'/order','PUT',{ids,masonry:{capacity:2,sizes:[2,2]}},204)
  const backup=await api(base,'/export')
  assert.deepEqual(backup.items.map(c=>c.name),['B','A','Concurrent 1','Concurrent 2'])
  assert.deepEqual(backup.masonryLayouts['2'],{categoryIndexes:[0,1,2,3],sizes:[2,2]})
  assert.equal(backup.items[1].list[0].monitorEnabled,true)
  await api(base,'/import','PUT',{...backup,masonryLayouts:{2:{categoryIndexes:[99],sizes:[1]}}},400)
  assert.deepEqual(await api(base,'/export'),backup)
  await api(base,'/import','PUT',backup)
  assert.deepEqual(await api(base,'/export'),backup)
  const settings=await api(base,'/dashboard')
  assert.notDeepEqual(settings.masonryPlacements['2'].ids,ids)
  assert.deepEqual(settings.masonryPlacements['2'].sizes,[2,2])
  const services=await api(base,'/services')
  assert.equal(services.data.length,1)
  const current=services.data[0]
  assert.notEqual(current.id,svc.id)
  await api(base,'/services/'+current.id,'DELETE',undefined,204)
  await api(base,'/services/'+current.id,'GET',undefined,404)
  const logs=await api(base,'/audit-logs?action=category.create&limit=2')
  assert.equal(logs.pagination.total,4)
  assert.equal(logs.data.length,2)
  assert.equal(logs.pagination.hasMore,true)
  assert.ok(logs.data[0].id>logs.data[1].id)
  assert.equal((await api(base,'/audit-logs?action=config.import')).pagination.total,1)
  await base.dispose()
  const probes=[]
  const second=await start(t,{persist,bundle,monitor:'https://status.example.com',outbound:probes})
  assert.equal((await api(second,'/categories')).pagination.total,4)
  assert.equal((await api(second,'/services')).pagination.total,0)
  assert.equal((await api(second,'/dashboard')).statusMode,'poll')
  const currentCategory=(await api(second,'/categories')).data[0]
  const allowed=await api(second,'/services','POST',{categoryId:currentCategory.id,name:'Public',url:'https://status.example.com/health',target:'_blank',monitorEnabled:true},201)
  await api(second,'/services','POST',{categoryId:currentCategory.id,name:'LAN',url:'http://192.168.1.10',target:'_blank',monitorEnabled:true},201)
  await api(second,'/services','POST',{categoryId:currentCategory.id,name:'Other',url:'https://untrusted.example/health',target:'_blank',monitorEnabled:true},201)
  const status=await api(second,'/status')
  assert.equal(status[allowed.id].status,'up')
  assert.deepEqual(Object.keys(status),[String(allowed.id)])
  assert.deepEqual(probes,[{url:'https://status.example.com/health',method:'HEAD',authorization:null}])
  await api(second,'/categories/'+currentCategory.id,'DELETE',undefined,204)
  assert.equal((await api(second,'/services')).pagination.total,0)
  await second.dispose()
  const closed=await start(t,{persist,bundle,secret:false})
  assert.equal((await closed('/api/v1/dashboard',{headers:{Authorization:auth}})).status,503)
  assert.equal((await closed('/',{headers:{Authorization:auth}})).status,503)
  await closed.dispose()
  const publicDemo=await start(t,{persist,bundle,secret:false,demo:true})
  assert.equal((await publicDemo('/')).status,200)
  assert.equal((await publicDemo('/healthz')).status,200)
  assert.equal((await publicDemo('/api/v1/dashboard')).status,404)
  assert.equal((await publicDemo('/api/v1/export',{headers:{Authorization:auth}})).status,404)
  assert.equal((await publicDemo('/api/v1/categories',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"name":"unsafe"}'})).status,404)
  assert.equal((await publicDemo('/icons/app.svg')).status,200)
})
