// Lexical bindings only. Both CommonJS entry points stay behind pure
// initializers so esbuild can remove their module graph in URL-free apps.
function hasURL() {
  return (
    typeof globalThis === 'object' &&
    typeof globalThis.URL === 'function' &&
    typeof globalThis.URLSearchParams === 'function'
  )
}
export const URL = /* @__PURE__ */ (() =>
  hasURL() ? globalThis.URL : require('core-js-pure/web/url.js'))()
export const URLSearchParams = /* @__PURE__ */ (() =>
  hasURL() ? globalThis.URLSearchParams : require('core-js-pure/web/url-search-params.js'))()
