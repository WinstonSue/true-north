/** Authenticated deterministic on-demand media for native capture qualification. */
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)
const cookie = 'dsh-video-fixture=authorized'
const formats = new Set(['direct', 'ts', 'fmp4'])

function player(format) {
  const source = format === 'direct' ? 'src="/media/direct.mp4"' : ''
  return `<!doctype html><meta charset="utf-8"><title>Library video fixture</title>
<video id="video" muted autoplay controls ${source}></video>
${format === 'ts' ? '<script src="/mux.js"></script>' : ''}
<script>
  const video = document.querySelector('video');
  async function begin() {
    const format = ${JSON.stringify(format)};
    if (format === 'direct') { await video.play(); return; }
    const prefix = '/media/' + format + '/';
    const manifest = await (await fetch(prefix + 'index.m3u8')).text();
    const first = manifest.split('\\n').find(line => line.startsWith('part'));
    const media = new MediaSource();
    video.src = URL.createObjectURL(media);
    await new Promise(resolve => media.addEventListener('sourceopen', resolve, { once: true }));
    const buffer = media.addSourceBuffer('video/mp4; codecs="avc1.64000a,mp4a.40.2"');
    const append = bytes => new Promise((resolve, reject) => {
      buffer.addEventListener('updateend', resolve, { once: true });
      buffer.addEventListener('error', reject, { once: true });
      buffer.appendBuffer(bytes);
    });
    const get = async file => new Uint8Array(await (await fetch(prefix + file)).arrayBuffer());
    if (format === 'fmp4') {
      await append(await get('init.mp4'));
      await append(await get(first));
    } else {
      const transmuxer = new muxjs.mp4.Transmuxer({ remux: true });
      const pieces = [];
      transmuxer.on('data', fragment => { pieces.push(fragment); });
      transmuxer.push(await get(first));
      transmuxer.flush();
      for (const { initSegment, data } of pieces) {
        await append(initSegment);
        await append(data);
      }
    }
    media.duration = 5;
    await video.play();
  }
  begin().catch(error => { document.body.dataset.error = String(error); });
</script>`
}

/**
 * Listen on an OS-assigned loopback port. Playback initially requests one HLS segment.
 * @param {{holdTail?: boolean}} [options] - When set, hold remaining HLS fragments until the test releases them.
 * @returns {Promise<{url: string, requests: Array<{path: string, authorized: boolean, range?: string}>, close: () => void}>}
 */
export async function createVideoFixtureServer({ holdTail = false } = {}) {
  const requests = []
  const tail = Promise.withResolvers()
  if (!holdTail) tail.resolve()
  const server = createServer(async (request, response) => {
    try {
      const path = new URL(request.url, 'http://127.0.0.1').pathname
      const format = path.slice('/play/'.length)
      if (path.startsWith('/play/') && formats.has(format)) {
        response.writeHead(200, { 'content-type': 'text/html', 'set-cookie': `${cookie}; Path=/; HttpOnly; SameSite=Lax` })
        response.end(player(format))
        return
      }
      if (path === '/done') {
        response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>Playback left</title>')
        return
      }
      if (path === '/release') {
        tail.resolve()
        response.writeHead(204).end()
        return
      }
      if (path === '/mux.js') {
        const mux = await readFile(require.resolve('mux.js/dist/mux.js'))
        response.writeHead(200, { 'content-type': 'text/javascript' }).end(mux)
        return
      }
      if (!/^\/media\/(?:direct\.mp4|(?:fmp4|ts)\/(?:init\.mp4|index\.m3u8|part[0-4]\.(?:m4s|mpegts)))$/u.test(path)) {
        response.writeHead(404).end()
        return
      }
      const authorized = request.headers.cookie?.split('; ').includes(cookie) === true
      requests.push({ path, authorized, ...(request.headers.range ? { range: request.headers.range } : {}) })
      if (!authorized) { response.writeHead(403).end(); return }
      if (/\/part[1-4]\./u.test(path)) await tail.promise
      const bytes = await readFile(new URL(`.${path.slice('/media'.length)}`, import.meta.url))
      const mediaType = path.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl'
        : path.endsWith('.mpegts') ? 'video/mp2t' : 'video/mp4'
      const range = /^bytes=(\d+)-(\d*)$/u.exec(request.headers.range ?? '')
      if (range) {
        const first = Number(range[1]), last = range[2] ? Number(range[2]) : bytes.length - 1
        if (first > last || last >= bytes.length) {
          response.writeHead(416, { 'content-range': `bytes */${bytes.length}` }).end()
          return
        }
        const slice = bytes.subarray(first, last + 1)
        response.writeHead(206, { 'content-type': mediaType, 'content-length': slice.length,
          'content-range': `bytes ${first}-${last}/${bytes.length}`, 'accept-ranges': 'bytes' }).end(slice)
      } else {
        response.writeHead(200, { 'content-type': mediaType, 'content-length': bytes.length,
          'accept-ranges': 'bytes', 'cache-control': 'no-store' }).end(bytes)
      }
    } catch (_error) {
      response.writeHead(500).end()
    }
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  if (typeof address !== 'object' || address === null) throw new Error('Media fixture did not bind')
  return {
    url: `http://127.0.0.1:${address.port}`,
    requests,
    close: () => { tail.resolve(); server.closeAllConnections(); server.close() },
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const server = await createVideoFixtureServer({ holdTail: process.argv.includes('--hold-tail') })
  process.stdout.write(`${server.url}\n`)
}
