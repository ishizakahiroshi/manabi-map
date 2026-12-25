import { useEffect, type RefObject } from 'react'

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * Trap Tab focus inside an open overlay (sidebar, sheet, dialog).
 * WCAG 2.1 — keyboard users should not tab into obscured background content.
 */
export function useFocusTrap(
  containerRef: RefObject<HTMLElement | null>,
  active: boolean,
): void {
  useEffect(() => {
    if (!active) return
    const container = containerRef.current
    if (!container) return

    const nodes = () =>
      Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => !el.hasAttribute('disabled') && el.tabIndex !== -1,
      )

    const focusFirst = () => {
      const list = nodes()
      const preferred = list.find((el) => el.classList.contains('sheet-close')) ?? list[0]
      preferred?.focus()
    }

    // Defer so React finishes rendering focusable children
    const raf = requestAnimationFrame(focusFirst)

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return
      const list = nodes()
      if (list.length === 0) return
      const first = list[0]
      const last = list[list.length - 1]
      if (e.shiftKey) {
        const active = document.activeElement
        // 先頭より前（Tab では止まらない見出しなど、tabindex=-1 の要素）に移っているときも、前へは外しか残っていない
        const beforeFirst =
          active != null && (first.compareDocumentPosition(active) & Node.DOCUMENT_POSITION_PRECEDING) !== 0
        if (active === first || beforeFirst || !container.contains(active)) {
          e.preventDefault()
          last.focus()
        }
      } else if (document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }

    container.addEventListener('keydown', onKeyDown)
    return () => {
      cancelAnimationFrame(raf)
      container.removeEventListener('keydown', onKeyDown)
    }
  }, [active, containerRef])
}