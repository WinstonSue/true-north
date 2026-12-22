/** Isolated notification viewer. Notification data never enters navigation URLs. */
export const viewer = `<!doctype html><html lang="zh"><meta charset=utf-8>
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="manifest" href="/manifest.webmanifest"><title>知止 · True North</title>
<style>body{font:17px/1.55 system-ui;margin:12vh auto;padding:0 1.5rem;max-width:28rem;overflow-wrap:anywhere;color-scheme:light dark}small{color:GrayText}p{white-space:pre-wrap}input,button{font:inherit;box-sizing:border-box;width:100%;padding:.7rem;border-radius:.8rem;margin:.4rem 0;border:1px solid GrayText}button{background:#126455;color:white}</style>
<small id="meta">知止 · True North</small><h2 id="title"></h2><p id="body"></p>
<form hidden><input required inputmode="numeric" pattern="[0-9]{8}" maxlength="8" autocomplete="off"><button></button></form>
<script src="/app.js"></script></html>`

/** Pair only after a direct gesture in the installed app. */
export const viewerScript = `
const zh=navigator.language.startsWith('zh'), tr=(a,b)=>zh?a:b
const $=s=>document.querySelector(s), form=$('form'), input=$('input'), btn=$('button')
const say=message=>$('#body').textContent=message
async function init(){
  if(/^#notice-[a-f0-9-]+$/.test(location.hash)){
    form.hidden=true;$('#title').textContent=''
    const res=await caches.match('/notice/'+location.hash.slice(8))
    if(!res){say(tr('通知已不可用','Notification unavailable'));return}
    const n=await res.json()
    const names={task:'任务',todo:'待办',expense:'资产',automation:'自动化',workflow:'工作流',other:'其他',test:'知止'}
    $('#meta').textContent=(zh?names[n.source]||n.source:n.source)+' · '+new Date(n.time).toLocaleString()
    $('#title').textContent=n.title
    say(n.body)
    return
  }
  if(!navigator.standalone&&!matchMedia('(display-mode: standalone)').matches){
    say(tr('轻点分享，选择「添加到主屏幕」，然后从主屏幕打开知止。','Tap Share, select Add to Home Screen, then open True North from your Home Screen.'));return
  }
  await navigator.serviceWorker.register('/sw.js')
  const reg=await navigator.serviceWorker.ready
  const raw=await (await fetch('/key')).text()
  const key=Uint8Array.from(atob(raw.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0))
  input.placeholder=tr('电脑上的 8 位配对码','8-digit desktop code')
  input.setAttribute('aria-label',input.placeholder)
  btn.textContent=tr('允许通知并配对','Allow notifications and pair')
  form.hidden=false
  form.onsubmit=async e=>{
    e.preventDefault();btn.disabled=true
    try{
      if(await Notification.requestPermission()!=='granted')throw Error()
      const sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key})
      const r=await fetch('/pair',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:input.value,sub})})
      if(!r.ok)throw Error()
      form.hidden=true;say(tr('请在电脑端确认配对。','Confirm pairing on the desktop.'))
    }catch{say(tr('检查通知权限和配对码后重试。','Check notification permission and pairing code, then retry.'))}
    finally{btn.disabled=false}
  }
}
window.addEventListener('hashchange',()=>location.reload())
init().catch(()=>say(tr('请连接电脑所在的局域网后重试。','Reconnect to the desktop network and try again.')))
`

/** Cache the app shell, and retain only the most recently opened message. */
export const worker = `
self.addEventListener('install',e=>e.waitUntil(caches.open('shell').then(c=>c.addAll(['/','/app.js','/manifest.webmanifest'])).then(()=>self.skipWaiting())))
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()))
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url)
  if(u.origin===location.origin&&['/','/app.js','/manifest.webmanifest'].includes(u.pathname))
    e.respondWith(caches.match(u.pathname).then(r=>r||fetch(e.request)))
})
self.addEventListener('push',e=>e.waitUntil((async()=>{
  const n=e.data.json()
  await self.registration.showNotification(n.title,{body:n.body,tag:n.id,data:n})
})()))
self.addEventListener('notificationclick',e=>e.waitUntil((async()=>{
  const n=e.notification.data
  const cache=await caches.open('view')
  const path='/notice/'+n.id
  await cache.put(path,new Response(JSON.stringify(n)))
  for(const k of await cache.keys())if(new URL(k.url).pathname!==path)await cache.delete(k)
  e.notification.close()
  await self.clients.openWindow('/#notice-'+n.id)
})()))
`
