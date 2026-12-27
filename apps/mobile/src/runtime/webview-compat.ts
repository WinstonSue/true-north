/** Android 10 WebView and older WKWebViews may lack APIs used by the shared client. */
import './url-compat.js'
import 'core-js/modules/web.url.constructor.js'
import 'core-js/modules/web.url.can-parse.js'
import 'core-js/modules/es.object.has-own.js'
import 'core-js/modules/es.array.at.js'
import 'core-js/modules/es.string.at-alternative.js'
import 'core-js/modules/es.promise.with-resolvers.js'

if (typeof AbortSignal.prototype.throwIfAborted !== 'function') {
  AbortSignal.prototype.throwIfAborted = function () {
    if (this.aborted) throw this.reason ?? new DOMException('Aborted', 'AbortError')
  }
}

if (typeof AbortSignal.any !== 'function') {
  AbortSignal.any = (signals) => {
    const controller = new AbortController()
    const sources = new Set(signals)
    const abort = (source: AbortSignal): void => {
      for (const signal of sources) signal.removeEventListener('abort', onAbort)
      controller.abort(source.reason)
    }
    function onAbort(this: AbortSignal): void {
      abort(this)
    }
    for (const signal of sources) {
      if (signal.aborted) {
        abort(signal)
        break
      }
      signal.addEventListener('abort', onAbort, { once: true })
    }
    return controller.signal
  }
}
