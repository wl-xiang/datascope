/**
 * 统一 Escape 分层关闭管理器
 *
 * 背景（真实根因）：
 * Radix DismissableLayer 为每个浮层在 document 冒泡阶段注册 keydown 监听器，用
 * `index === context.layers.size - 1` 判断自己是否最高层。但 index 是 render 闭包快照，
 * context.layers 在 useEffect 中异步增删；一次 Escape 在冒泡途中先执行的监听器关闭浮层并
 * 修改 DOM，导致后执行的监听器拿到过期 index/实时 size 错配，出现：
 *   1) 弹窗内 Select 下拉按一次 Escape 把下拉和弹窗一起关掉；
 *   2) 偶发 Escape 被残留索引吞掉，弹窗怎么也关不掉。
 *
 * 方案：
 * 在 window 捕获阶段（任何浮层尚未变动 DOM、所有冒泡监听器执行之前）统一接管 Escape：
 *   - 按实时 DOM + 实时注册的关闭句柄判断最顶层浮层（下拉菜单/候选框 > AlertDialog > Dialog/Sheet）；
 *   - 只执行最顶层那一层的官方关闭通道（Select/Dropdown 的受控 onOpenChange(false)、
 *     Dialog/Sheet 右上角 Close、AlertDialog Cancel），立即触发 React 同步提交；
 *   - 吞掉本次原生 Escape（preventDefault + stopPropagation），不再传给任何 Radix 监听器。
 */
import { scheduleOverlayGuardCheck } from './overlayGuard'

interface PopupEntry {
  id: string
  close: () => void
}

const popupStack: PopupEntry[] = []
let installed = false

/** 注册一个处于打开状态的下拉浮层（Select / DropdownMenu / SuggestInput 候选框），返回注销函数 */
export function registerOpenPopup(id: string, close: () => void): () => void {
  for (let i = popupStack.length - 1; i >= 0; i--) {
    if (popupStack[i].id === id) popupStack.splice(i, 1)
  }
  popupStack.push({ id, close })
  return () => {
    for (let i = popupStack.length - 1; i >= 0; i--) {
      if (popupStack[i].id === id) {
        popupStack.splice(i, 1)
        break
      }
    }
  }
}

function isVisible(el: Element | null): el is HTMLElement {
  if (!el) return false
  const html = el as HTMLElement
  if (html.getAttribute('data-state') === 'closed') return false
  return html.getClientRects().length > 0
}

function visiblePopupElements(): HTMLElement[] {
  const nodes = document.querySelectorAll('[role="listbox"], [role="menu"], [data-popup-suggest="true"]')
  const out: HTMLElement[] = []
  for (let i = 0; i < nodes.length; i++) {
    if (isVisible(nodes[i])) out.push(nodes[i] as HTMLElement)
  }
  return out
}

function topMost(list: NodeListOf<Element>): HTMLElement | null {
  let last: HTMLElement | null = null
  for (let i = 0; i < list.length; i++) {
    if (isVisible(list[i])) last = list[i] as HTMLElement
  }
  return last
}

function handleEscapeCapture(e: KeyboardEvent) {
  if (e.key !== 'Escape' && e.key !== 'Esc') return

  // 1) 最优先关闭最顶层打开的下拉浮层（Select 选项框 / Dropdown 菜单 / Suggest 候选框）
  const visiblePopups = visiblePopupElements()
  if (visiblePopups.length > 0) {
    // 找到 DOM 中最后一个可见浮层对应的注册 closer；若栈里还有对应 closer 则优先用 closer 官方关闭
    let entry: PopupEntry | null = null
    for (let i = popupStack.length - 1; i >= 0; i--) {
      entry = popupStack[i]
      break
    }
    e.preventDefault()
    e.stopPropagation()
    if (entry) {
      entry.close()
    }
    scheduleOverlayGuardCheck()
    return
  }

  // 2) 其次关闭最顶层 AlertDialog
  const alertEl = topMost(document.querySelectorAll('[role="alertdialog"]'))
  if (alertEl) {
    e.preventDefault()
    e.stopPropagation()
    const cancelBtn =
      (alertEl.querySelector('button.ds-alert-cancel') as HTMLButtonElement | null) ||
      (alertEl.querySelector('button.ds-alert-hidden-cancel') as HTMLButtonElement | null)
    if (cancelBtn) cancelBtn.click()
    scheduleOverlayGuardCheck()
    return
  }

  // 3) 再关闭最顶层普通 Dialog / Sheet（含侧边抽屉）
  const dialogEl = topMost(document.querySelectorAll('[role="dialog"]'))
  if (dialogEl) {
    e.preventDefault()
    e.stopPropagation()
    const closeBtn =
      (dialogEl.querySelector('[data-dialog-close]') as HTMLButtonElement | null) ||
      (dialogEl.querySelector('button') as HTMLButtonElement | null)
    if (closeBtn) closeBtn.click()
    scheduleOverlayGuardCheck()
  }
}

export function installEscapeManager() {
  if (installed || typeof window === 'undefined') return
  installed = true
  window.addEventListener('keydown', handleEscapeCapture, true)
}
