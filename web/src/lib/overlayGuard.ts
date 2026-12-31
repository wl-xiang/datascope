/**
 * Radix 多浮层（Dialog 内嵌 Select/Dropdown/Popover）快速交替关闭时，DismissableLayer 内部维护的
 * layersWithOutsidePointerEventsDisabled 集合清理存在顺序竞态，可能导致弹窗已全部关闭，
 * 但 document.body.style.pointerEvents 仍残留 'none'（全页面按钮点不动、假死），或滚动锁 overflow 残留。
 *
 * 该守护只监听 body 直属 Portal 节点增删与 body 自身 style 变化（开销极小），
 * 在无可见打开弹窗/浮层的前提下自动复位残留状态，不影响弹窗正常打开时的防穿透与滚动锁。
 */
let guardTimer: number | null = null

function hasVisibleOpenLayer(): boolean {
  const list = document.querySelectorAll(
    '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="menu"][data-state="open"], [role="listbox"][data-state="open"], [data-popup-suggest="true"]',
  )
  for (let i = 0; i < list.length; i++) {
    const el = list[i] as HTMLElement
    if (el.getAttribute('data-state') !== 'closed' && el.getClientRects().length > 0) return true
  }
  return false
}

function needsOverlayCheck(): boolean {
  if (!document.body) return false
  if (document.body.style.pointerEvents === 'none') return true
  if (document.body.style.overflow === 'hidden' || document.body.getAttribute('data-scroll-locked')) return true
  if (document.documentElement.hasAttribute('data-scroll-locked')) return true
  return false
}

function runOverlayCheck() {
  guardTimer = null
  if (!document.body || hasVisibleOpenLayer()) return
  if (document.body.style.pointerEvents === 'none') document.body.style.pointerEvents = ''
  if (document.body.style.overflow === 'hidden') document.body.style.overflow = ''
  if (document.body.hasAttribute('data-scroll-locked')) document.body.removeAttribute('data-scroll-locked')
  if (document.documentElement.hasAttribute('data-scroll-locked')) document.documentElement.removeAttribute('data-scroll-locked')
}

export function scheduleOverlayGuardCheck() {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !needsOverlayCheck()) return
  if (guardTimer !== null) window.clearTimeout(guardTimer)
  guardTimer = window.setTimeout(runOverlayCheck, 60)
}

export function installOverlayInteractionGuard() {
  if (typeof window === 'undefined' || typeof document === 'undefined' || typeof MutationObserver === 'undefined') return
  const observer = new MutationObserver(scheduleOverlayGuardCheck)
  observer.observe(document.body, { attributes: true, attributeFilter: ['style'], childList: true, subtree: false })
  document.addEventListener('pointerdown', scheduleOverlayGuardCheck, true)
}
