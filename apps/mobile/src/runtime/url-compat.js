/** Older Chromium treats custom scheme authorities as part of the path. */
import configure from 'core-js/configurator.js'

if (new URL('dsh-resource://host/snapshot').hostname !== 'host') {
  configure({ usePolyfill: ['URL', 'URLSearchParams'] })
}
