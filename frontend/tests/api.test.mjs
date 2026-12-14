import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError, completeUsername, discardEgg, fuseMonsters, getCsrfToken, getMonsterDetail, getPlayerEggs, getPlayerMonsters, getPlayerSummary, getSession, hatchEgg, releaseMonster, signInWithGoogle, signOut } from '../src/api.ts'

function mockFetch(context, responses) {
  const requests = []
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, options })
    const response = responses.shift()
    assert.ok(response, 'Unexpected fetch call')
    if (response instanceof Error) throw response
    return response
  })
  return requests
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

test('release sends CSRF and validates the resource and amount', async (context) => {
  const requests = mockFetch(context, [jsonResponse({ csrfToken: 'token' }), jsonResponse({ resource: 'souls', amount: 8 }), jsonResponse({ csrfToken: 'token' }), jsonResponse({ resource: 'unknown', amount: 8 })])
  assert.deepEqual(await releaseMonster('id'), { resource: 'souls', amount: 8 })
  assert.equal(requests[1].url, '/api/monsters/id/release')
  assert.equal(requests[1].options.headers['X-CSRF-Token'], 'token')
  assert.equal(requests[1].options.body, undefined)
  await assert.rejects(releaseMonster('id'), /Invalid release response/)
})

test('egg API validates inventory and sends protected mutations without a body', async (context) => {
  const inventory = { eggs: [{ id: 'egg', tier: 1, imagePath: '/eggs/1.png', createdAt: 1, readyAt: 2 }], capacity: 4, serverTime: 1 }
  const monster = { id: 'new', speciesId: 'species', nameEn: 'Name', nameEs: 'Nombre', tier: 1, type: 'feather', imagePath: '/test.png', maxHp: 10, atk: 1, spd: 1, aim: 1 }
  const resources = { crystals: 1, mushrooms: 2, souls: 3 }
  const requests = mockFetch(context, [jsonResponse(inventory), jsonResponse({ csrfToken: 'token' }), jsonResponse({ monster }), jsonResponse({ csrfToken: 'token' }), jsonResponse({ resources })])
  assert.deepEqual(await getPlayerEggs(), inventory)
  assert.equal((await hatchEgg('egg')).type, 'wings')
  assert.deepEqual(await discardEgg('egg'), resources)
  assert.equal(requests[2].url, '/api/eggs/egg/hatch')
  assert.equal(requests[2].options.headers['X-CSRF-Token'], 'token')
  assert.equal(requests[2].options.body, undefined)
  assert.equal(requests[4].url, '/api/eggs/egg/discard')
})

test('egg API rejects invalid data and preserves mutation errors', async (context) => {
  const requests = mockFetch(context, [jsonResponse({ eggs: [], capacity: -1, serverTime: 1 }), jsonResponse({ csrfToken: 'token' }), jsonResponse({ error: { code: 'EGG_NOT_READY' } }, 409), jsonResponse({ csrfToken: 'token' }), jsonResponse({ resources: { crystals: -1, mushrooms: 0, souls: 0 } })])
  await assert.rejects(getPlayerEggs(), /Invalid egg inventory/)
  await assert.rejects(hatchEgg('egg'), error => error instanceof ApiError && error.status === 409 && error.code === 'EGG_NOT_READY')
  await assert.rejects(discardEgg('egg'), /Invalid discard response/)
  assert.equal(requests.length, 5)
})

test('fusion sends instance IDs and CSRF token and validates the outcome', async (context) => {
  const monster = { id: 'new', speciesId: 'species', nameEn: 'Name', nameEs: 'Nombre', tier: 1, type: 'slime', imagePath: '/icons/test.png', maxHp: 10, atk: 1, spd: 1, aim: 12 }
  const requests = mockFetch(context, [jsonResponse({ csrfToken: 'token' }), jsonResponse({ outcome: 'success', monster }), jsonResponse({ csrfToken: 'token' }), jsonResponse({ outcome: 'no_recipe' }), jsonResponse({ csrfToken: 'token' }), jsonResponse({ outcome: 'success', monster: {} })])
  assert.deepEqual(await fuseMonsters('first', 'second'), { outcome: 'success', monster })
  assert.equal(requests[1].url, '/api/monsters/fusions')
  assert.equal(requests[1].options.headers['X-CSRF-Token'], 'token')
  assert.deepEqual(JSON.parse(requests[1].options.body), { firstMonsterId: 'first', secondMonsterId: 'second' })
  assert.deepEqual(await fuseMonsters('first', 'second'), { outcome: 'no_recipe' })
  await assert.rejects(fuseMonsters('first', 'second'), /Invalid fusion response/)
})

test('fusion preserves HTTP errors and never posts when CSRF fails', async (context) => {
  const requests = mockFetch(context, [jsonResponse({ error: { code: 'AUTHENTICATION_REQUIRED' } }, 401)])
  await assert.rejects(fuseMonsters('first', 'second'), error => error instanceof ApiError && error.status === 401)
  assert.equal(requests.length, 1)
})

test('fusion does not post after cancellation while obtaining CSRF', async (context) => {
  const controller = new AbortController()
  const requests = []
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, options })
    controller.abort()
    return jsonResponse({ csrfToken: 'token' })
  })
  await assert.rejects(fuseMonsters('first', 'second', controller.signal), { name: 'AbortError' })
  assert.equal(requests.length, 1)
})

test('monster list validates and returns real instances', async (context) => {
  const monster = { id: 'test', speciesId: 'species', nameEn: 'Name', nameEs: 'Nombre', tier: 1, type: 'slime', imagePath: '/icons/test.png', maxHp: 10, atk: 1, spd: 1, aim: 12 }
  const requests = mockFetch(context, [jsonResponse({ monsters: [monster] }), jsonResponse({ monsters: [] })])
  assert.deepEqual(await getPlayerMonsters(), [monster])
  assert.deepEqual(await getPlayerMonsters(), [])
  assert.equal(requests[0].url, '/api/player/monsters')
})

test('monster list rejects invalid records instead of treating them as empty', async (context) => {
  mockFetch(context, [jsonResponse({ monsters: [{ id: 'bad' }] })])
  await assert.rejects(getPlayerMonsters(), /Invalid monster list/)
})

test('backend feather types become wings in lists, details, recipes and fusion results', async (context) => {
  const monster = { id: 'test', speciesId: 'species', nameEn: 'Name', nameEs: 'Nombre', tier: 1, type: 'feathers', imagePath: '/icons/test.png', maxHp: 10, atk: 1, spd: 1, aim: 12 }
  const species = { nameEn: 'Parent', nameEs: 'Padre', tier: 1, type: 'feather', imagePath: '/icons/test.png' }
  mockFetch(context, [
    jsonResponse({ monsters: [monster] }),
    jsonResponse({ monster, obtainedFrom: [{ parent1: species, parent2: species }], canFuseInto: [{ result: species }] }),
    jsonResponse({ csrfToken: 'token' }),
    jsonResponse({ outcome: 'success', monster }),
  ])
  assert.equal((await getPlayerMonsters())[0].type, 'wings')
  const detail = await getMonsterDetail('test')
  assert.equal(detail.monster.type, 'wings')
  assert.equal(detail.obtainedFrom[0].parent1.type, 'wings')
  assert.equal(detail.obtainedFrom[0].parent2.type, 'wings')
  assert.equal(detail.canFuseInto[0].result.type, 'wings')
  const result = await fuseMonsters('first', 'second')
  assert.equal(result.outcome, 'success')
  assert.equal(result.monster.type, 'wings')
})

test('monster details validate recipes, preserve duplicates and use the selected id and abort signal', async (context) => {
  const monster = { id: 'test/id', speciesId: 'species', nameEn: 'Name', nameEs: 'Nombre', tier: 1, type: 'slime', imagePath: '/icons/test.png', maxHp: 10, atk: 1, spd: 1, aim: 12 }
  const species = { nameEn: 'Parent', nameEs: 'Padre', tier: 2, type: 'unknown', imagePath: '/icons/test.png' }
  const detail = { monster, obtainedFrom: [{ parent1: species, parent2: species }], canFuseInto: [{ result: species }, { result: species }] }
  const controller = new AbortController()
  const requests = mockFetch(context, [jsonResponse(detail), jsonResponse({ monster, obtainedFrom: [], canFuseInto: [] })])
  assert.deepEqual(await getMonsterDetail(monster.id, controller.signal), detail)
  assert.deepEqual((await getMonsterDetail(monster.id)).canFuseInto, [])
  assert.equal(requests[0].url, '/api/monsters/test%2Fid')
  assert.equal(requests[0].options.signal, controller.signal)
})

test('monster details reject invalid recipes, unsafe images and mismatched instances', async (context) => {
  const monster = { id: 'test', speciesId: 'species', nameEn: 'Name', nameEs: 'Nombre', tier: 1, type: 'slime', imagePath: '/icons/test.png', maxHp: 10, atk: 1, spd: 1, aim: 12 }
  const species = { nameEn: 'Parent', nameEs: 'Padre', tier: 2, type: 'fur', imagePath: '/icons/test.png' }
  const invalid = [
    { monster, obtainedFrom: [{}], canFuseInto: [] },
    { monster, obtainedFrom: [], canFuseInto: [{ result: { ...species, imagePath: '//external' } }] },
    { monster, obtainedFrom: [], canFuseInto: [{ result: { ...species, tier: 7 } }] },
    { monster: { ...monster, id: 'other' }, obtainedFrom: [], canFuseInto: [] },
  ]
  mockFetch(context, invalid.map(value => jsonResponse(value)))
  for (const value of invalid) {
    await assert.rejects(getMonsterDetail('test'), /Invalid monster detail/)
  }
})

test('monster detail preserves authentication and not-found errors', async (context) => {
  mockFetch(context, [jsonResponse({ error: { code: 'AUTHENTICATION_REQUIRED' } }, 401), jsonResponse({ error: { code: 'NOT_FOUND' } }, 404)])
  await assert.rejects(getMonsterDetail('test'), error => error instanceof ApiError && error.status === 401)
  await assert.rejects(getMonsterDetail('test'), error => error instanceof ApiError && error.status === 404)
})

test('player summary uses the relative endpoint and returns real values', async (context) => {
  const summary = { resources: { crystals: 12, mushrooms: 0, souls: 3 }, monsterCount: 4 }
  const controller = new AbortController()
  const requests = mockFetch(context, [jsonResponse(summary)])
  assert.deepEqual(await getPlayerSummary(controller.signal), summary)
  assert.equal(requests[0].url, '/api/player/summary')
  assert.equal(requests[0].options.signal, controller.signal)
})

for (const invalid of [null, {}, { resources: {}, monsterCount: 0 }, { resources: { crystals: -1, mushrooms: 0, souls: 0 }, monsterCount: 0 }, { resources: { crystals: 1.5, mushrooms: 0, souls: 0 }, monsterCount: 0 }, { resources: { crystals: 0, mushrooms: 0, souls: 0 }, monsterCount: Number.MAX_SAFE_INTEGER + 1 }]) {
  test(`rejects malformed player summary ${JSON.stringify(invalid)}`, async (context) => {
    mockFetch(context, [jsonResponse(invalid)])
    await assert.rejects(getPlayerSummary(), /Invalid player summary/)
  })
}

test('summary preserves 401 for session reconciliation', async (context) => {
  mockFetch(context, [jsonResponse({ error: { code: 'AUTHENTICATION_REQUIRED' } }, 401)])
  await assert.rejects(getPlayerSummary(), error => error instanceof ApiError && error.status === 401)
})

test('username collision exposes HTTP status and backend code without its message', async (context) => {
  const requests = mockFetch(context, [
    jsonResponse({ csrfToken: 'test-csrf' }),
    jsonResponse({ error: { code: 'USERNAME_TAKEN', message: 'private detail' } }, 409),
  ])
  await assert.rejects(completeUsername('Example'), error => {
    assert.ok(error instanceof ApiError)
    assert.equal(error.status, 409)
    assert.equal(error.code, 'USERNAME_TAKEN')
    assert.equal(error.message.includes('private detail'), false)
    return true
  })
  assert.equal(requests.length, 2)
  assert.equal(requests[1].options.headers['X-CSRF-Token'], 'test-csrf')
  assert.equal(requests[1].options.body, JSON.stringify({ username: 'Example' }))
})

for (const response of [
  new Response('<html>private error</html>', { status: 502 }),
  jsonResponse({ error: { code: 123, message: 'private detail' } }, 500),
  jsonResponse({ unexpected: true }, 403),
]) {
  test(`malformed HTTP error keeps status ${response.status} with UNKNOWN_ERROR`, async (context) => {
    mockFetch(context, [response])
    await assert.rejects(getSession(), error => {
      assert.ok(error instanceof ApiError)
      assert.equal(error.status, response.status)
      assert.equal(error.code, 'UNKNOWN_ERROR')
      assert.equal(error.message.includes('private'), false)
      return true
    })
  })
}

test('network failure remains an error and is not interpreted as anonymous', async (context) => {
  const networkError = new TypeError('Network failure')
  mockFetch(context, [networkError])
  await assert.rejects(getSession(), error => error === networkError)
})

test('CSRF HTTP failure stops Google sign-in before the mutation', async (context) => {
  const requests = mockFetch(context, [jsonResponse({ error: { code: 'ORIGIN_REJECTED' } }, 403)])
  await assert.rejects(signInWithGoogle('private-credential'), error => {
    assert.ok(error instanceof ApiError)
    assert.equal(error.status, 403)
    assert.equal(error.code, 'ORIGIN_REJECTED')
    return true
  })
  assert.equal(requests.length, 1)
})

test('aborted Google attempt does not send the credential after CSRF returns', async (context) => {
  const controller = new AbortController()
  let calls = 0
  context.mock.method(globalThis, 'fetch', async () => {
    calls += 1
    controller.abort()
    return jsonResponse({ csrfToken: 'test-csrf' })
  })
  await assert.rejects(signInWithGoogle('test-credential', controller.signal), { name: 'AbortError' })
  assert.equal(calls, 1)
})

test('aborted username attempt does not send the mutation after CSRF returns', async (context) => {
  const controller = new AbortController()
  let calls = 0
  context.mock.method(globalThis, 'fetch', async () => {
    calls += 1
    controller.abort()
    return jsonResponse({ csrfToken: 'test-csrf' })
  })
  await assert.rejects(completeUsername('Example', controller.signal), { name: 'AbortError' })
  assert.equal(calls, 1)
})

test('successful session, CSRF and Google responses still validate and return their values', async (context) => {
  const pending = { status: 'pending_username' }
  const requests = mockFetch(context, [
    jsonResponse({ status: 'anonymous' }),
    jsonResponse({ csrfToken: 'test-csrf' }),
    jsonResponse({ csrfToken: 'next-csrf' }),
    jsonResponse(pending),
  ])
  assert.deepEqual(await getSession(), { status: 'anonymous' })
  assert.equal(await getCsrfToken(), 'test-csrf')
  assert.deepEqual(await signInWithGoogle('test-credential'), pending)
  assert.equal(requests[3].options.headers['X-CSRF-Token'], 'next-csrf')
  assert.equal(requests[3].options.body, JSON.stringify({ credential: 'test-credential' }))
})

test('invalid successful JSON remains an error', async (context) => {
  mockFetch(context, [jsonResponse({ status: 'authenticated', user: {} })])
  await assert.rejects(getSession(), /Invalid session response/)
})

test('logout accepts 204 without reading a JSON body', async (context) => {
  const requests = mockFetch(context, [jsonResponse({ csrfToken: 'test-csrf' }), new Response(null, { status: 204 })])
  assert.equal(await signOut(), undefined)
  assert.equal(requests[1].url, '/api/auth/logout')
  assert.equal(requests[1].options.headers['X-CSRF-Token'], 'test-csrf')
  assert.equal(requests[1].options.body, undefined)
})

test('aborted logout does not send the mutation after CSRF returns', async (context) => {
  const controller = new AbortController()
  let calls = 0
  context.mock.method(globalThis, 'fetch', async () => {
    calls += 1
    controller.abort()
    return jsonResponse({ csrfToken: 'test-csrf' })
  })
  await assert.rejects(signOut(controller.signal), { name: 'AbortError' })
  assert.equal(calls, 1)
})
