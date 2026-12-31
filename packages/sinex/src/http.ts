import type { Cancellation } from './runtime.js'

/** UTF-8 text transport for APIs. No DOM Request or Response classes are required. */
export interface HttpRequest {
  url: string
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH'
  headers?: Readonly<Record<string, string>>
  body?: string
}
export interface HttpResponse {
  status: number
  headers: Record<string, string>
  body: string
}

function fits(text: string) {
  const max = 2 * 1024 * 1024
  if (text.length <= max / 3) return true
  if (text.length > max) return false
  let length = 0
  for (const char of text) {
    const value = char.codePointAt(0)!
    length += value < 128 ? 1 : value < 2048 ? 2 : value < 65536 ? 3 : 4
    if (length > max) return false
  }
  return true
}
export function validRequest(params: unknown): params is HttpRequest {
  const { url, method = 'GET', body, headers = {} } = params as HttpRequest
  if (
    typeof url !== 'string' ||
    url.length > 8192 ||
    !/^https?:\/\/[^/\\?#@\s]+(?:[/?#][^\\\s]*)?$/.test(url)
  )
    return false
  if (!['GET', 'POST', 'PUT', 'DELETE', 'PATCH'].includes(method)) return false
  if (body !== undefined && (typeof body !== 'string' || method === 'GET' || !fits(body))) return false
  if (!headers || typeof headers !== 'object' || Array.isArray(headers)) return false
  const keys = Object.keys(headers)
  return (
    keys.length <= 64 &&
    keys.every((key) => {
      const value = headers[key]
      return (
        /^[!#$%&'*+.^_`|~\w-]{1,128}$/.test(key) &&
        !/^(?:connection|host|content-length|transfer-encoding|upgrade)$/i.test(key) &&
        typeof value === 'string' &&
        value.length <= 8192 &&
        !/[\x00-\x1f\x7f]/.test(value)
      )
    })
  )
}
export function response(value: unknown): HttpResponse {
  const { status, headers, body } = value as HttpResponse
  if (
    !Number.isInteger(status) ||
    status < 100 ||
    status > 599 ||
    typeof body !== 'string' ||
    !fits(body) ||
    !headers ||
    typeof headers !== 'object' ||
    Array.isArray(headers)
  )
    throw new Error('Invalid or oversized HTTP response')
  return {
    status,
    body,
    headers: Object.fromEntries(
      Object.entries(headers)
        .filter(([key]) => !/^set-cookie2?$/i.test(key))
        .map(([key, val]) => [key.toLowerCase(), String(val)]),
    ),
  }
}
export async function webRequest(params: HttpRequest, signal: Cancellation) {
  const result = await window.fetch(params.url, {
    method: params.method ?? 'GET',
    headers: params.headers,
    body: params.body,
    redirect: 'error',
    credentials: 'omit',
    signal: signal as AbortSignal,
  })
  return {
    status: result.status,
    body: await result.text(),
    headers: Object.fromEntries(result.headers.entries()),
  }
}
export interface MiniHttp {
  request?: (options: {
    url: string
    method: string
    dataType: 'text'
    data?: string
    timeout: number
    headers?: HttpRequest['headers']
    header?: HttpRequest['headers']
    success: (data: {
      status?: number
      statusCode?: number
      data: unknown
      header?: unknown
      headers?: unknown
    }) => void
    fail: (error: unknown) => void
  }) => { abort?: () => void } | void
}
export function miniRequest(
  api: MiniHttp,
  plural: boolean,
  params: HttpRequest,
  signal: Cancellation,
  timeout: number,
) {
  return new Promise((resolve, reject) => {
    let task: ReturnType<NonNullable<MiniHttp['request']>>
    function cancel() {
      reject(signal.reason)
      try {
        task?.abort?.()
      } catch {
        /* The request has already settled. */
      }
    }
    function finish() {
      signal.removeEventListener('abort', cancel)
    }
    signal.addEventListener('abort', cancel, { once: true })
    try {
      task = api.request!({
        url: params.url,
        method: params.method ?? 'GET',
        dataType: 'text',
        timeout,
        [plural ? 'headers' : 'header']: params.headers ?? {},
        ...(params.body !== undefined ? { data: params.body } : {}),
        success(res) {
          finish()
          try {
            resolve({
              status: res.statusCode ?? res.status,
              headers: res.header ?? res.headers ?? {},
              body: typeof res.data === 'string' ? res.data : (JSON.stringify(res.data) ?? ''),
            })
          } catch (error) {
            reject(error)
          }
        },
        fail(error) {
          finish()
          reject(error)
        },
      })
    } catch (error) {
      finish()
      reject(error)
    }
  })
}
