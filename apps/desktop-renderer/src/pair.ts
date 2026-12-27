/** Anonymous entry. Exchange the fragment before loading any authenticated client code. */
const en = {
  missing: 'Open a new link from Settings → Remote access on the host computer.',
  invalid: 'This link is invalid or expired. Create a new link on the host computer.',
  pending: 'Connecting to the host…',
  unavailable: 'Could not confirm access. Check the host connection and open a new link.',
}
const zh: typeof en = {
  missing: '请在主设备的「设置 → 远程访问」中生成授权链接，然后在此浏览器中打开。',
  invalid: '授权链接无效或已过期，请在主设备上生成新链接。',
  pending: '正在连接主设备…',
  unavailable: '无法确认授权结果。请检查主设备连接，再打开新的授权链接。',
}

async function pair(): Promise<void> {
  const token = location.hash.slice(1)
  const next = new URLSearchParams(location.search).get('next') === '/m/' || location.pathname === '/m/' ? '/m/' : '/'
  history.replaceState(null, '', next)
  const chinese = navigator.language.startsWith('zh')
  document.documentElement.lang = chinese ? 'zh' : 'en'
  const text = chinese ? zh : en
  const status = document.querySelector('p')
  if (!status) throw new Error('Missing enrollment status')
  if (!token) {
    status.textContent = text.missing
    return
  }
  status.textContent = text.pending
  try {
    const response = await fetch('/auth/exchange', {
      method: 'POST', body: token, redirect: 'error', cache: 'no-store', mode: 'same-origin',
    })
    if (response.status === 204) location.replace(next)
    else status.textContent = response.status >= 500 ? text.unavailable : text.invalid
  } catch (error) {
    console.error('Device enrollment failed', error)
    status.textContent = text.unavailable
  }
}
void pair()
