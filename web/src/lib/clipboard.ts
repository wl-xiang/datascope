/**
 * 剪贴板写入工具。
 *
 * 浏览器 Clipboard API 仅在安全上下文（HTTPS 或 localhost）可用，
 * DataScope 常见于内网 http://ip:9100 部署，因此这里提供 execCommand 兜底，
 * 避免"点了复制按钮没反应"。
 */

function legacyCopy(text: string): boolean {
  if (typeof document === 'undefined') return false
  const ta = document.createElement('textarea')
  ta.value = text
  ta.setAttribute('readonly', '')
  ta.style.position = 'fixed'
  ta.style.top = '0'
  ta.style.left = '-9999px'
  ta.style.opacity = '0'
  document.body.appendChild(ta)
  ta.focus()
  ta.select()
  ta.setSelectionRange(0, ta.value.length)
  let ok = false
  try {
    ok = document.execCommand('copy')
  } catch {
    ok = false
  }
  document.body.removeChild(ta)
  return ok
}

/** 写入剪贴板，返回是否成功。调用方需在用户手势（click）回调中直接调用。 */
export async function copyText(text: string): Promise<boolean> {
  if (typeof document === 'undefined') return false
  const clip = typeof navigator !== 'undefined' ? navigator.clipboard : undefined
  if (clip && typeof clip.writeText === 'function' && window.isSecureContext) {
    try {
      // writeText 必须同步调用以保留用户手势激活状态，故先取 Promise 再 await
      const p = clip.writeText(text)
      await p
      return true
    } catch {
      // 权限被拒或不支持时回退到 execCommand
    }
  }
  return legacyCopy(text)
}
