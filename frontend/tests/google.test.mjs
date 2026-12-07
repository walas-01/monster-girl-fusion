import assert from 'node:assert/strict'
import test from 'node:test'

// Separate module instances keep the shared loader promise isolated between tests.
let moduleNumber = 0

function installGlobal(context, name, value) {
  const original = Object.getOwnPropertyDescriptor(globalThis, name)
  Object.defineProperty(globalThis, name, { configurable: true, value })
  context.after(() => {
    if (original) {
      Object.defineProperty(globalThis, name, original)
    } else {
      delete globalThis[name]
    }
  })
}

async function googleModule() {
  moduleNumber += 1
  return import(`../src/google.ts?test=${moduleNumber}`)
}

function installDocument(context) {
  const scripts = []
  const document = {
    createElement(tag) {
      assert.equal(tag, 'script')
      const script = new EventTarget()
      script.remove = () => { script.removed = true }
      return script
    },
    head: {
      appendChild(script) {
        scripts.push(script)
      },
    },
  }
  installGlobal(context, 'document', document)
  return scripts
}

test('concurrent SDK loads share one script and resolve only after load', async (context) => {
  const scripts = installDocument(context)
  const { loadGoogleScript } = await googleModule()
  const first = loadGoogleScript()
  const second = loadGoogleScript()
  assert.equal(first, second)
  assert.equal(scripts.length, 1)
  assert.equal(scripts[0].src, 'https://accounts.google.com/gsi/client')
  assert.equal(scripts[0].async, true)
  scripts[0].dispatchEvent(new Event('load'))
  await first
  assert.equal(loadGoogleScript(), first)
  assert.equal(scripts.length, 1)
})

test('failed SDK load removes its script and allows a later retry', async (context) => {
  const scripts = installDocument(context)
  const { loadGoogleScript } = await googleModule()
  const first = loadGoogleScript()
  scripts[0].dispatchEvent(new Event('error'))
  await assert.rejects(first, /Failed to load/)
  assert.equal(scripts[0].removed, true)
  const retry = loadGoogleScript()
  assert.notEqual(retry, first)
  assert.equal(scripts.length, 2)
  scripts[1].dispatchEvent(new Event('load'))
  await retry
})

test('official SDK receives popup configuration, localized button and forwards only credential', async (context) => {
  let configuration
  let button
  const sdk = {
    accounts: {
      id: {
        initialize(options) { configuration = options },
        renderButton(parent, options) { button = { parent, options } },
      },
    },
  }
  installGlobal(context, 'window', { google: sdk })
  const { renderGoogleButton } = await googleModule()
  let clears = 0
  const container = { replaceChildren() { clears += 1 } }
  const credentials = []
  renderGoogleButton(container, 'test-client', 'es', credential => credentials.push(credential))
  assert.equal(clears, 1)
  assert.equal(configuration.client_id, 'test-client')
  assert.equal(configuration.auto_select, false)
  assert.equal(configuration.ux_mode, 'popup')
  assert.deepEqual(button, {
    parent: container,
    options: { type: 'standard', theme: 'filled_black', size: 'large', locale: 'es' },
  })
  configuration.callback({ credential: 'test-token', select_by: 'btn' })
  assert.deepEqual(credentials, ['test-token'])
})

test('rendering without a loaded SDK fails clearly', async (context) => {
  installGlobal(context, 'window', {})
  const { renderGoogleButton } = await googleModule()
  assert.throws(() => renderGoogleButton({}, 'test-client', 'en', () => {}), /not available/)
})
