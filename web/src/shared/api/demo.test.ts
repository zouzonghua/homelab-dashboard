import { describe, expect, it } from 'vitest'
import { createDemoTransport } from './demo'

function storage() {
  const db=new Map<string,string>()
  return {getItem:(key:string)=>db.get(key)??null,setItem:(key:string,value:string)=>{db.set(key,value)},removeItem:(key:string)=>{db.delete(key)}}
}
const get=(demo:ReturnType<typeof createDemoTransport>,url:string)=>demo.request({url:'/api/v1'+url}).then(r=>r.json())
const write=(demo:ReturnType<typeof createDemoTransport>, url:string, method:string, value?:unknown)=>demo.request({url:'/api/v1'+url,method,...(value===undefined?{}:{body:JSON.stringify(value)})})

describe('public demo',()=>{
  it('uses public examples without a network or real dashboard and isolates edits across visitors',async()=>{
    const aStore=storage(),bStore=storage()
    const a=createDemoTransport(aStore),b=createDemoTransport(bStore)
    const initial=await get(a,'/export')
    expect(initial.title).toBe('Homelab Demo')
    expect(initial.items.length).toBe(4)
    expect((await get(a,'/status'))).toEqual({})
    const created=await write(a,'/categories','POST',{name:'Visitor A',icon:'fa-solid fa-folder'})
    expect(created.status).toBe(201)
    const cat=await created.json()
    expect((await write(a,'/services','POST',{categoryId:cat.id,name:'Test',url:'https://example.com',target:'_blank'})).status).toBe(201)
    expect((await get(a,'/export')).items.at(-1).name).toBe('Visitor A')
    expect((await get(b,'/export'))).toEqual(initial)
    expect((await get(createDemoTransport(aStore),'/export')).items.at(-1).name).toBe('Visitor A')
    const logs=await get(a,'/audit-logs')
    expect(logs.data).toHaveLength(2)
    expect(logs.data[0]).not.toHaveProperty('ipAddress')
    expect((await get(b,'/audit-logs')).data).toEqual([])
    expect((await write(a,'/categories/'+cat.id,'DELETE')).status).toBe(204)
    expect((await get(a,'/export')).items).toEqual(initial.items)
    const backup=await get(a,'/export')
    expect((await write(a,'/import','PUT',{...backup,title:'Imported'})).status).toBe(200)
    expect((await get(a,'/dashboard')).title).toBe('Imported')
    a.reset()
    expect(await get(a,'/export')).toEqual(initial)
    expect((await get(a,'/audit-logs')).data).toEqual([])
  })
})
