import type { Category, Service, DashboardSettings, ExportConfigResponse, ConfigService, MasonryPlacement, AuditLog } from '../web/src/shared/api/contract/types.gen'

export interface State {
  nextId: number
  settings: DashboardSettings
  categories: Category[]
  services: Service[]
}
export type Audit = Omit<AuditLog, 'id'>
export type Change = { response: unknown; status: number; audit: Audit }
export const MAX_DOCUMENT = 512 * 1024
// The existing frontend fetches one 100-item page per resource.
const MAX_RESOURCES = 100
const encoder = new TextEncoder()

export class ApiFailure extends Error {
  constructor(public status: number, public code: string, message: string, public fields?: {field: string; message: string}[]) { super(message) }
}
export const invalid = (message = 'invalid config') => new ApiFailure(400, 'invalid_config', message)
export const notFound = () => new ApiFailure(404, 'not_found', 'resource not found')
const conflict = () => new ApiFailure(409, 'invalid_order', 'order must contain each current resource exactly once')
const fieldError = (field: string, message: string): never => { throw new ApiFailure(422, 'validation', 'validation failed', [{field, message}]) }

export function object(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new ApiFailure(400, 'invalid_json', 'expected an object')
  return value as Record<string, unknown>
}
function str(value: unknown, field: string, max = 2048, required = false): string {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) fieldError(field, 'invalid string')
  return value as string
}
function int(value: unknown, field: string, min = 0): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) fieldError(field, 'invalid integer')
  return value as number
}
function httpURL(value: unknown, field: string, required: boolean): string {
  const raw = str(value, field, 2048, required)
  if (!raw && !required) return raw
  try {
    const url = new URL(raw)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error()
  } catch { fieldError(field, 'expected HTTP(S) URL without credentials') }
  return raw
}
function target(value: unknown): Service['target'] {
  if (value !== '_blank' && value !== '_self') fieldError('target', 'expected _blank or _self')
  return value as Service['target']
}
function bool(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') fieldError(field, 'expected boolean')
  return value as boolean
}
function logo(value: unknown): string {
  const raw = str(value, 'logo', 2048)
  if (!raw || /^\/?assets\/icons\/[\w./-]+$/.test(raw)) return raw
  return httpURL(raw, 'logo', false)
}
const sorted = <T extends {order: number; id: number}>(items: T[]) => [...items].sort((a,b) => a.order-b.order || a.id-b.id)
const servicesIn = (state: State, id: number) => sorted(state.services.filter(s => s.categoryId === id))
const cat = (state: State, id: number) => {
  const found = state.categories.find(c => c.id === id)
  if (!found) throw notFound()
  return found
}
const svc = (state: State, id: number) => {
  const found = state.services.find(s => s.id === id)
  if (!found) throw notFound()
  return found
}
const categoryDetail = (state: State, id: number): Category => ({...cat(state, id), services: servicesIn(state,id)})
const newOrder = (items: {order: number}[]) => Math.max(-1, ...items.map(i => i.order)) + 1
const allocate = (state: State) => state.nextId++

function validateSize(state: State) {
  if (state.categories.length > MAX_RESOURCES || state.services.length > MAX_RESOURCES) {
    throw new ApiFailure(413, 'resource_limit', 'Cloudflare edition supports up to 100 categories and 100 services')
  }
  if (encoder.encode(JSON.stringify(state)).length > MAX_DOCUMENT) throw new ApiFailure(413, 'request_too_large', 'dashboard exceeds 512 KiB')
}
function sizesValid(capacity: number, sizes: unknown, count: number): sizes is number[] {
  return Number.isInteger(capacity) && capacity >= 1 && capacity <= 5 && Array.isArray(sizes) && sizes.length >= 1 && sizes.length <= 5 &&
    sizes.every(s => Number.isSafeInteger(s) && s >= 0) && sizes.reduce((a,b) => a+b,0) === count
}
function uniqueIds(value: unknown, expected: number[]): value is number[] {
  return Array.isArray(value) && value.length === expected.length && new Set(value).size === value.length && value.every(i => expected.includes(i))
}
function serviceFields(data: Record<string,unknown>, previous?: Service): ConfigService {
  return {
    name: data.name === undefined && previous ? previous.name : str(data.name,'name',128,true),
    logo: data.logo === undefined ? previous?.logo ?? '' : logo(data.logo),
    url: data.url === undefined && previous ? previous.url : httpURL(data.url,'url',true),
    target: data.target === undefined && previous ? previous.target : target(data.target),
    monitorUrl: data.monitorUrl === undefined ? previous?.monitorUrl ?? '' : httpURL(data.monitorUrl,'monitorUrl',false),
    monitorEnabled: data.monitorEnabled === undefined ? previous?.monitorEnabled ?? false : bool(data.monitorEnabled,'monitorEnabled'),
  }
}
function exportService(service: Service): ConfigService {
  const {name, url, target, logo = '', monitorUrl, monitorEnabled} = service
  return {name,url,target,logo,...(monitorUrl ? {monitorUrl} : {}),...(monitorEnabled ? {monitorEnabled} : {})}
}
export function exportConfig(state: State): ExportConfigResponse {
  const categories = sorted(state.categories)
  const indexes = new Map(categories.map((c,i) => [c.id,i]))
  const layouts: NonNullable<ExportConfigResponse['masonryLayouts']> = {}
  for (const [capacity, placement] of Object.entries(state.settings.masonryPlacements ?? {})) {
    if (!sizesValid(Number(capacity),placement.sizes,placement.ids.length)) continue
    let offset = 0
    const categoryIndexes: number[] = []
    const sizes = placement.sizes.map(size => {
      const column = placement.ids.slice(offset,offset+size)
      offset += size
      let kept = 0
      for (const id of column) {
        const index = indexes.get(id)
        if (index !== undefined && !categoryIndexes.includes(index)) {categoryIndexes.push(index);kept++}
      }
      return kept
    })
    layouts[capacity] = {categoryIndexes,sizes}
  }
  return { date: state.settings.date ?? '', title: state.settings.title, columns: String(state.settings.columns),
    items: categories.map(c => ({name:c.name,icon:c.icon,list:servicesIn(state,c.id).map(exportService)})),
    ...(Object.keys(layouts).length ? {masonryLayouts:layouts} : {}) }
}
function replaceConfig(state: State, input: Record<string,unknown>) {
  if (!Array.isArray(input.items) || input.items.length > MAX_RESOURCES) throw invalid()
  if (typeof input.columns !== 'string' || !/^\d{1,2}$/.test(input.columns) || Number(input.columns) > 10) throw invalid('invalid columns')
  state.settings = { title:str(input.title,'title',128,true), date:str(input.date ?? '', 'date',128), columns:Number(input.columns) }
  state.categories = []
  state.services = []
  for (const item of input.items) {
    const data = object(item)
    const category: Category = {id:allocate(state),order:state.categories.length,name:str(data.name,'name',128,true),icon:str(data.icon,'icon',128,true)}
    state.categories.push(category)
    if (!Array.isArray(data.list)) throw invalid('invalid service list')
    for (const raw of data.list) {
      if (state.services.length >= MAX_RESOURCES) throw new ApiFailure(413,'resource_limit','too many services')
      const service = object(raw)
      const fields = serviceFields({...service,target:service.target ?? '_blank'})
      state.services.push({...fields,monitorEnabled:fields.monitorEnabled ?? false,id:allocate(state),categoryId:category.id,order:servicesIn(state,category.id).length})
    }
  }
  if (input.masonryLayouts !== undefined) {
    const layouts = object(input.masonryLayouts)
    const placements: Record<string,MasonryPlacement> = {}
    for (const [key, raw] of Object.entries(layouts)) {
      const layout = object(raw)
      const indices = layout.categoryIndexes
      if (!Array.isArray(indices) || new Set(indices).size !== indices.length ||
        !indices.every(i => Number.isSafeInteger(i) && i >= 0 && i < state.categories.length) ||
        !sizesValid(Number(key),layout.sizes,indices.length) || String(Number(key)) !== key) throw invalid('invalid masonry layout')
      placements[key] = {ids:indices.map(i => state.categories[i].id),sizes:layout.sizes}
    }
    state.settings.masonryPlacements = placements
  }
}
function audit(request: Request, action: string, type: string, summary: string, id?: number, before?: object, after?: object): Audit {
  return { actorType:'user',actorId:'admin',action,resourceType:type,summary,
    ...(id === undefined ? {} : {resourceId:String(id)}),
    ...(before === undefined ? {} : {before:structuredClone(before) as Record<string,unknown>}),
    ...(after === undefined ? {} : {after:structuredClone(after) as Record<string,unknown>}),
    createdAt:new Date().toISOString(),
    ...(request.headers.get('CF-Connecting-IP') ? {ipAddress:request.headers.get('CF-Connecting-IP')!.slice(0,64)} : {}),
    ...(request.headers.get('User-Agent') ? {userAgent:request.headers.get('User-Agent')!.slice(0,512)} : {}),
  }
}
export function change(state: State, request: Request, path: string, input: Record<string,unknown>): Change {
  const method = request.method
  const match = path.match(/^\/(categories|services)\/(\d+)$/)
  const finish = (response: unknown, status: number, entry: Audit): Change => {
    validateSize(state)
    return {response,status,audit:entry}
  }
  if (path === '/import' && method === 'PUT') {
    const before = exportConfig(state)
    try { replaceConfig(state,input) } catch (error) {
      if (error instanceof ApiFailure && error.status !== 413) throw invalid(error.message)
      throw error
    }
    const after = exportConfig(state)
    return finish(after,200,audit(request,'config.import','config','Imported dashboard config',1,before,after))
  }
  if (path === '/order' && method === 'PUT') {
    const scope = input.categoryId == null ? state.categories : servicesIn(state,int(input.categoryId,'categoryId',1))
    const ids = input.ids
    if (!uniqueIds(ids,scope.map(i=>i.id)) || ids.length === 0) throw conflict()
    if (input.masonry !== undefined) {
      const m = object(input.masonry)
      if (input.categoryId != null || !sizesValid(Number(m.capacity),m.sizes,ids.length) || typeof m.capacity !== 'number') throw conflict()
      state.settings.masonryPlacements ??= {}
      state.settings.masonryPlacements[String(m.capacity)] = {ids,sizes:m.sizes}
    }
    ids.forEach((id, order) => {scope.find(i => i.id === id)!.order = order})
    return finish(null,204,audit(request,'dashboard.reorder','dashboard','Updated dashboard order',undefined,undefined,input))
  }
  if (path === '/categories' && method === 'POST') {
    const created: Category = {id:allocate(state),order:newOrder(state.categories),name:str(input.name,'name',128,true),icon:str(input.icon,'icon',128,true)}
    state.categories.push(created)
    return finish(created,201,audit(request,'category.create','category','Created category '+created.name,created.id,undefined,created))
  }
  if (path === '/services' && method === 'POST') {
    const categoryId = int(input.categoryId,'categoryId',1)
    cat(state,categoryId)
    const fields = serviceFields(input)
    const created: Service = {...fields,monitorEnabled:fields.monitorEnabled ?? false,id:allocate(state),categoryId,order:newOrder(servicesIn(state,categoryId))}
    state.services.push(created)
    return finish(created,201,audit(request,'service.create','service','Created service '+created.name,created.id,undefined,created))
  }
  if (match) {
    const id = Number(match[2])
    if (!Number.isSafeInteger(id) || id <= 0) throw notFound()
    if (match[1] === 'categories') {
      const existing = cat(state,id)
      const before = structuredClone(categoryDetail(state,id))
      if (method === 'DELETE') {
        state.categories = state.categories.filter(c=>c.id!==id)
        state.services = state.services.filter(s=>s.categoryId!==id)
        return finish(null,204,audit(request,'category.delete','category','Deleted category '+existing.name,id,before))
      }
      if (method === 'PATCH') {
        if (input.name !== undefined) existing.name = str(input.name,'name',128,true)
        if (input.icon !== undefined) existing.icon = str(input.icon,'icon',128,true)
        if (input.order !== undefined) existing.order = int(input.order,'order')
        const after = categoryDetail(state,id)
        return finish(after,200,audit(request,'category.update','category','Updated category '+existing.name,id,before,after))
      }
    } else {
      const existing = svc(state,id)
      const before = structuredClone(existing)
      if (method === 'DELETE') {
        state.services = state.services.filter(s=>s.id!==id)
        return finish(null,204,audit(request,'service.delete','service','Deleted service '+existing.name,id,before))
      }
      if (method === 'PATCH') {
        const fields = serviceFields(input,existing)
        const categoryId = input.categoryId === undefined ? existing.categoryId : int(input.categoryId,'categoryId',1)
        cat(state,categoryId)
        const order = input.order === undefined ? existing.order : int(input.order,'order')
        Object.assign(existing,fields,{categoryId,order})
        return finish(existing,200,audit(request,'service.update','service','Updated service '+existing.name,id,before,existing))
      }
    }
  }
  throw new ApiFailure(405,'method_not_allowed','method not allowed')
}
export function page<T>(items: T[], query: URLSearchParams, defaultLimit = 100) {
  const {limit,offset} = pagination(query,defaultLimit)
  return {data:items.slice(offset,offset+limit),pagination:{limit,offset,total:items.length,hasMore:offset+limit<items.length}}
}
export function pagination(query: URLSearchParams, defaultLimit: number) {
  const rawLimit = Number(query.get('limit')), rawOffset = Number(query.get('offset'))
  return {limit:Number.isSafeInteger(rawLimit)&&rawLimit>0?Math.min(rawLimit,200):defaultLimit,
    offset:Number.isSafeInteger(rawOffset)&&rawOffset>0?rawOffset:0}
}
export function readState(state: State, path: string, query: URLSearchParams) {
  if (path === '/export') return exportConfig(state)
  if (path === '/categories') return page(sorted(state.categories),query)
  if (path === '/services') {
    const filter = query.get('categoryId')
    if (filter && (!Number.isSafeInteger(Number(filter)) || Number(filter)<=0)) throw new ApiFailure(400,'invalid_query','invalid categoryId')
    return page(filter ? servicesIn(state,Number(filter)) : [...state.services].sort((a,b)=>a.categoryId-b.categoryId||a.order-b.order||a.id-b.id),query)
  }
  const match = path.match(/^\/(categories|services)\/(\d+)$/)
  if (match) return match[1] === 'categories' ? categoryDetail(state,Number(match[2])) : svc(state,Number(match[2]))
  throw notFound()
}
export const findService = svc
