
export class ApiError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string) {
    super(`API request failed with HTTP ${status}`)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

// Player collection and summary
export type PlayerSummary = {
  resources: { crystals: number; mushrooms: number; souls: number }
  monsterCount: number
}

export type PlayerMonster = {
  id: string
  speciesId: string
  nameEn: string
  nameEs: string
  tier: number
  type: string
  imagePath: string
  maxHp: number
  atk: number
  spd: number
  aim: number
}

function isPlayerMonster(value: unknown): value is PlayerMonster {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  for (const field of ['id', 'speciesId', 'nameEn', 'nameEs', 'type', 'imagePath']) {
    if (typeof item[field] !== 'string' || item[field].length === 0) return false
  }
  for (const field of ['tier', 'maxHp', 'atk', 'spd', 'aim']) {
    if (typeof item[field] !== 'number' || !Number.isSafeInteger(item[field]) || item[field] < 0) return false
  }
  if (typeof item.tier !== 'number' || item.tier < 1 || item.tier > 6 || item.maxHp === 0) return false
  return typeof item.imagePath === 'string' && item.imagePath.startsWith('/') && !item.imagePath.startsWith('//')
}

function frontendMonsterType(type: string): string {
  if (type === 'feather' || type === 'feathers') return 'wings'
  return type
}

export async function getPlayerMonsters(signal?: AbortSignal): Promise<PlayerMonster[]> {
  const response = await fetch('/api/player/monsters', { method: 'GET', signal })
  await requireSuccessfulResponse(response)
  const data: unknown = await response.json()
  if (!data || typeof data !== 'object' || !('monsters' in data) || !Array.isArray(data.monsters) || !data.monsters.every(isPlayerMonster)) {
    throw new Error('Invalid monster list response')
  }
  return data.monsters.map((monster: PlayerMonster): PlayerMonster => ({ ...monster, type: frontendMonsterType(monster.type) }))
}

export type FusionResult = { outcome: 'no_recipe' } | { outcome: 'success'; monster: PlayerMonster }

export type ReleaseReward = { resource: 'crystals' | 'mushrooms' | 'souls'; amount: number }

export async function releaseMonster(id: string): Promise<ReleaseReward> {
  const csrfToken = await getCsrfToken()
  const response = await fetch(`/api/monsters/${encodeURIComponent(id)}/release`, {
    method: 'POST', headers: { 'X-CSRF-Token': csrfToken },
  })
  await requireSuccessfulResponse(response)
  const data: unknown = await response.json()
  if (!data || typeof data !== 'object' || !('resource' in data) || !('amount' in data) ||
    !['crystals', 'mushrooms', 'souls'].includes(data.resource as string) ||
    typeof data.amount !== 'number' || !Number.isSafeInteger(data.amount) || data.amount < 0) {
    throw new Error('Invalid release response')
  }
  return data as ReleaseReward
}

// Egg inventory and mutations
export type PlayerEgg = { id: string; tier: number; imagePath: string; createdAt: number; readyAt: number }
export type EggInventory = { eggs: PlayerEgg[]; capacity: number; serverTime: number }
export type EggResources = PlayerSummary['resources']

export async function getPlayerEggs(signal?: AbortSignal): Promise<EggInventory> {
  const response = await fetch('/api/eggs', { method: 'GET', signal })
  await requireSuccessfulResponse(response)
  const data: unknown = await response.json()
  if (!data || typeof data !== 'object' || !('eggs' in data) || !Array.isArray(data.eggs) ||
    !('capacity' in data) || typeof data.capacity !== 'number' || !Number.isSafeInteger(data.capacity) || data.capacity < 0 ||
    !('serverTime' in data) || typeof data.serverTime !== 'number' || !Number.isSafeInteger(data.serverTime) || data.serverTime < 0 ||
    !data.eggs.every((value: unknown): boolean => {
      if (!value || typeof value !== 'object') return false
      const egg = value as Record<string, unknown>
      return typeof egg.id === 'string' && egg.id.length > 0 &&
        typeof egg.tier === 'number' && Number.isInteger(egg.tier) && egg.tier >= 1 && egg.tier <= 4 &&
        typeof egg.imagePath === 'string' && egg.imagePath.startsWith('/') && !egg.imagePath.startsWith('//') &&
        typeof egg.createdAt === 'number' && Number.isSafeInteger(egg.createdAt) && egg.createdAt >= 0 &&
        typeof egg.readyAt === 'number' && Number.isSafeInteger(egg.readyAt) && egg.readyAt >= egg.createdAt
    })) throw new Error('Invalid egg inventory response')
  return data as EggInventory
}

async function mutateEgg(id: string, action: 'hatch' | 'discard'): Promise<unknown> {
  const csrfToken = await getCsrfToken()
  const response = await fetch(`/api/eggs/${encodeURIComponent(id)}/${action}`, {
    method: 'POST', headers: { 'X-CSRF-Token': csrfToken },
  })
  await requireSuccessfulResponse(response)
  return response.json() as Promise<unknown>
}

export async function hatchEgg(id: string): Promise<PlayerMonster> {
  const data = await mutateEgg(id, 'hatch')
  if (!data || typeof data !== 'object' || !('monster' in data) || !isPlayerMonster(data.monster)) {
    throw new Error('Invalid hatch response')
  }
  return { ...data.monster, type: frontendMonsterType(data.monster.type) }
}

export async function discardEgg(id: string): Promise<EggResources> {
  const data = await mutateEgg(id, 'discard')
  if (!data || typeof data !== 'object' || !('resources' in data) || !data.resources || typeof data.resources !== 'object') {
    throw new Error('Invalid discard response')
  }
  const resources = data.resources as Record<string, unknown>
  if (!['crystals', 'mushrooms', 'souls'].every((key: string): boolean =>
    typeof resources[key] === 'number' && Number.isSafeInteger(resources[key]) && (resources[key] as number) >= 0)) {
    throw new Error('Invalid discard response')
  }
  return resources as EggResources
}

export async function fuseMonsters(firstMonsterId: string, secondMonsterId: string, signal?: AbortSignal): Promise<FusionResult> {
  const csrfToken = await getCsrfToken(signal)
  signal?.throwIfAborted()
  const response = await fetch('/api/monsters/fusions', {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
    body: JSON.stringify({ firstMonsterId, secondMonsterId }),
  })
  await requireSuccessfulResponse(response)
  const data: unknown = await response.json()
  if (data && typeof data === 'object' && 'outcome' in data) {
    if (data.outcome === 'no_recipe') return { outcome: 'no_recipe' }
    if (data.outcome === 'success' && 'monster' in data && isPlayerMonster(data.monster)) {
      return { outcome: 'success', monster: { ...data.monster, type: frontendMonsterType(data.monster.type) } }
    }
  }
  throw new Error('Invalid fusion response')
}

// Monster details and recipe data
export type MonsterSpecies = {
  nameEn: string
  nameEs: string
  tier: number
  type: string
  imagePath: string
}

export type MonsterDetailData = {
  monster: PlayerMonster
  obtainedFrom: { parent1: MonsterSpecies; parent2: MonsterSpecies }[]
  canFuseInto: { result: MonsterSpecies }[]
}

function isMonsterSpecies(value: unknown): value is MonsterSpecies {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  for (const field of ['nameEn', 'nameEs', 'type', 'imagePath']) {
    if (typeof item[field] !== 'string' || item[field].length === 0) return false
  }
  if (typeof item.tier !== 'number' || !Number.isInteger(item.tier) || item.tier < 1 || item.tier > 6) return false
  return typeof item.imagePath === 'string' && item.imagePath.startsWith('/') && !item.imagePath.startsWith('//')
}

export async function getMonsterDetail(id: string, signal?: AbortSignal): Promise<MonsterDetailData> {
  const response = await fetch(`/api/monsters/${encodeURIComponent(id)}`, { method: 'GET', signal })
  await requireSuccessfulResponse(response)
  const data: unknown = await response.json()
  if (!data || typeof data !== 'object' || !('monster' in data) || !isPlayerMonster(data.monster) ||
    !('obtainedFrom' in data) || !Array.isArray(data.obtainedFrom) ||
    !data.obtainedFrom.every((recipe: unknown): boolean => {
      if (!recipe || typeof recipe !== 'object' || !('parent1' in recipe) || !('parent2' in recipe)) return false
      return isMonsterSpecies(recipe.parent1) && isMonsterSpecies(recipe.parent2)
    }) || !('canFuseInto' in data) || !Array.isArray(data.canFuseInto) ||
    !data.canFuseInto.every((recipe: unknown): boolean => {
      if (!recipe || typeof recipe !== 'object' || !('result' in recipe)) return false
      return isMonsterSpecies(recipe.result)
    })) {
    throw new Error('Invalid monster detail response')
  }
  if (data.monster.id !== id) throw new Error('Invalid monster detail response')
  const detail = data as MonsterDetailData
  return {
    monster: { ...detail.monster, type: frontendMonsterType(detail.monster.type) },
    obtainedFrom: detail.obtainedFrom.map((recipe: MonsterDetailData['obtainedFrom'][number]): MonsterDetailData['obtainedFrom'][number] => ({
      parent1: { ...recipe.parent1, type: frontendMonsterType(recipe.parent1.type) },
      parent2: { ...recipe.parent2, type: frontendMonsterType(recipe.parent2.type) },
    })),
    canFuseInto: detail.canFuseInto.map((recipe: MonsterDetailData['canFuseInto'][number]): MonsterDetailData['canFuseInto'][number] => ({
      result: { ...recipe.result, type: frontendMonsterType(recipe.result.type) },
    })),
  }
}

function isPlayerSummary(value: unknown): value is PlayerSummary {
  if (value === null || typeof value !== 'object' || !('resources' in value) || !('monsterCount' in value)) {
    return false
  }
  const resources = value.resources
  if (resources === null || typeof resources !== 'object') {
    return false
  }
  if (!('crystals' in resources) || !('mushrooms' in resources) || !('souls' in resources)) {
    return false
  }
  return [resources.crystals, resources.mushrooms, resources.souls, value.monsterCount].every(
    (amount: unknown): boolean => typeof amount === 'number' && Number.isSafeInteger(amount) && amount >= 0,
  )
}

export async function getPlayerSummary(signal?: AbortSignal): Promise<PlayerSummary> {
  const response = await fetch('/api/player/summary', { method: 'GET', signal })
  await requireSuccessfulResponse(response)
  const data: unknown = await response.json()
  if (!isPlayerSummary(data)) {
    throw new Error('Invalid player summary response')
  }
  return data
}

// Shared HTTP error handling
async function requireSuccessfulResponse(response: Response): Promise<void> {
  if (response.ok) {
    return
  }

  let code = 'UNKNOWN_ERROR'

  try {
    const data: unknown = await response.json()
    if (typeof data === 'object' && data !== null && 'error' in data) {
      const error: unknown = data.error
      if (typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string') {
        code = error.code
      }
    }
  } catch {
    // Non-JSON error responses still retain their HTTP status.
  }

  throw new ApiError(response.status, code)
}




// Authentication and session requests
export type AuthSession = {status:'anonymous'}
| {status:'pending_username'}
| {
    status: 'authenticated',
    user:{
        id:string,
       username:string
    }
  }


function isAuthSession(value: unknown): value is AuthSession {
  if (typeof value !== 'object' || value === null) {
    return false
  }

  if (!('status' in value)) {
    return false
  }

  if (value.status === 'anonymous' || value.status === 'pending_username') {
    return true
  }

  if (value.status !== 'authenticated' || !('user' in value)) {
    return false
  }

  const user = value.user

  if (typeof user !== 'object' || user === null) {
    return false
  }

  return (
    'id' in user &&
    typeof user.id === 'string' &&
    'username' in user &&
    typeof user.username === 'string'
  )
}



export async function getSession():Promise<AuthSession>{
    const response = await fetch('/api/auth/session',{
        method:'GET',
    })
        
    await requireSuccessfulResponse(response)


    const data: unknown = await response.json()
    
    if (!isAuthSession(data)){
        throw new Error(`Invalid session response for /api/auth/session`)
    }

    return data
}





function isValidCsrfToken(value:unknown): value is { csrfToken: string }{
  if(value === null || typeof value !== 'object'){
    return false
  }
  if(!('csrfToken' in value) || typeof value.csrfToken !== 'string'){
    return false
  }

  return true
}

export async function getCsrfToken(signal?: AbortSignal):Promise<string> { // GET /api/auth/csrf para obtener csrf token
  const response = await fetch('/api/auth/csrf',{
    method:'GET',
    signal,
  })
  await requireSuccessfulResponse(response)

  const data:unknown = await response.json()

  if(!isValidCsrfToken(data)){
    throw new Error(`Invalid CSRF token`)
  }

  return data.csrfToken
}
  


export async function signInWithGoogle(credential: string, signal?: AbortSignal): Promise<AuthSession> { // POST /api/auth/google usando csrfToken
  const csrfToken : string = await getCsrfToken(signal)
  signal?.throwIfAborted()

  const response = await fetch('/api/auth/google',{
    method:'POST',
    signal,
    headers:{
      'Content-Type':'application/json',
      'X-CSRF-Token':csrfToken
    },
    body:JSON.stringify({credential})
  })

  await requireSuccessfulResponse(response)

  const data:unknown= await response.json()

  if(!isAuthSession(data)){
    throw new Error(`Invalid auth session`)
  }

  return data
}






export async function completeUsername(username:string, signal?: AbortSignal):Promise<AuthSession>{ // -------------------------------- USERNAME
  const csrfToken: string = await getCsrfToken(signal)
  signal?.throwIfAborted()

  const response = await fetch('/api/auth/username',{
    method:'POST',
    signal,
    headers:{
      'Content-Type':'application/json',
      'X-CSRF-Token':csrfToken
    },
    body:JSON.stringify({username})
  })

  await requireSuccessfulResponse(response)

  const data:unknown= await response.json()

  if(!isAuthSession(data)){
    throw new Error(`Invalid auth session response`)
  }

  return data
}




export async function signOut(signal?: AbortSignal): Promise<void> { // -------------------------------- SIGN OUT
  const csrfToken: string = await getCsrfToken(signal)
  signal?.throwIfAborted()


  const response = await fetch('/api/auth/logout',{
    method:'POST',
    signal,
    headers:{
      'X-CSRF-Token':csrfToken
    }
  })

  await requireSuccessfulResponse(response)


  
}
