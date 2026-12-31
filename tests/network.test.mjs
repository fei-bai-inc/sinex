import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { miniRuntime } from 'sinex/mini'
import { createRuntime } from 'sinex/runtime'
import { validate } from '../packages/cli/dist/config.js'

const url = 'https://example.invalid/path?q=1'
const headers = { 'Content-Type': 'application/json' }
const body = '{"title":"共同任务 🌊"}'
test('text requests validate before transport, bound UTF-8 and normalize response metadata', async () => {
  let calls = 0
  const runtime = createRuntime({
    platform: 'demo',
    supports: () => true,
    async send() {
      calls++
      return { status: 203, body, headers: { 'X-Foo': 'bar', 'Set-Cookie': 'private' } }
    },
  })
  for (const v of [
    { url: 'file:///etc' },
    { url: 'https://a@b' },
    { url: 'https://bad\\host/path' },
    { url, method: 'GET', body },
    { url, method: 'TRACE' },
    { url, headers: { x: 'line\nbreak' } },
    { url, headers: { Host: 'host' } },
    { url, headers: { 'cOntent-LeNgth': '1' } },
    { url, method: 'POST', body: '🌊'.repeat(524289) },
  ]) {
    await assert.rejects(runtime.invoke('http.request', v), { code: 'INVALID' })
  }
  assert.equal(calls, 0)
  assert.deepEqual(await runtime.invoke('http.request', { url }), {
    status: 203,
    body,
    headers: { 'x-foo': 'bar' },
  })
  assert.equal(calls, 1)
  const malformed = createRuntime({
    platform: 'bad',
    supports: () => true,
    send: async () => ({ status: 0, headers: {}, body: '' }),
  })
  await assert.rejects(malformed.invoke('http.request', { url }), { code: 'FAILED' })
  assert.throws(() => validate({ name: 'App', id: 'dev.test', nativeHttp: 'true' }), /boolean/)
})

for (const platform of ['wechat', 'douyin', 'baidu', 'kuaishou', 'alipay', 'custom'])
  test('mini HTTP dialect and cancellation · ' + platform, async () => {
    let cancelled = 0
    const plural = platform === 'alipay' || platform === 'custom'
    const runtime = miniRuntime(
      {
        request(options) {
          if (options.method === 'POST') {
            assert.equal(options.data, body)
            assert.deepEqual(options[plural ? 'headers' : 'header'], headers)
            assert.equal(options.timeout, 700)
            const reply = plural
              ? { status: 201, headers: { ETag: '1' } }
              : { statusCode: 201, header: { ETag: '1' } }
            options.success({ ...reply, data: JSON.parse(body) })
          } else {
            return {
              abort() {
                cancelled++
                options.fail('aborted')
              },
            }
          }
        },
      },
      platform,
      undefined,
      platform === 'custom' ? 'headers' : undefined,
    )
    assert.ok(runtime.supports('http.request'))
    assert.deepEqual(
      await runtime.invoke('http.request', { url, method: 'POST', headers, body }, { timeout: 700 }),
      { status: 201, headers: { etag: '1' }, body },
    )
    const ctrl = new AbortController()
    const pending = runtime.invoke('http.request', { url }, { signal: ctrl.signal })
    ctrl.abort()
    await assert.rejects(pending, { code: 'ABORTED' })
    await assert.rejects(runtime.invoke('http.request', { url }, { timeout: 5 }), { code: 'TIMEOUT' })
    assert.equal(cancelled, 2)
  })
