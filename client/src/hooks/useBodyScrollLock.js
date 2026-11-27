import { useEffect } from "react";

// Shared counter so stacked modals (e.g. View Details + receipt preview) don't
// release the lock while another modal is still open.
let lockCount = 0;
let savedStyles = null;

function lock() {
  if (typeof document === "undefined") return;
  if (lockCount === 0) {
    const { body, documentElement } = document;
    const scrollbarWidth = window.innerWidth - documentElement.clientWidth;
    savedStyles = {
      bodyOverflow: body.style.overflow,
      bodyPaddingRight: body.style.paddingRight,
      htmlOverflow: documentElement.style.overflow,
    };
    body.style.overflow = "hidden";
    documentElement.style.overflow = "hidden";
    // Prevent layout shift when the scrollbar disappears
    if (scrollbarWidth > 0) {
      const current = parseFloat(window.getComputedStyle(body).paddingRight) || 0;
      body.style.paddingRight = `${current + scrollbarWidth}px`;
    }
    body.classList.add("kimpc-scroll-locked");
  }
  lockCount += 1;
}

function unlock() {
  if (typeof document === "undefined" || lockCount === 0) return;
  lockCount -= 1;
  if (lockCount === 0) {
    const { body, documentElement } = document;
    if (savedStyles) {
      body.style.overflow = savedStyles.bodyOverflow;
      body.style.paddingRight = savedStyles.bodyPaddingRight;
      documentElement.style.overflow = savedStyles.htmlOverflow;
    }
    savedStyles = null;
    body.classList.remove("kimpc-scroll-locked");
  }
}

/**
 * Locks background page scrolling while `active` is true.
 * Usage: useBodyScrollLock(isModalOpen);
 */
export default function useBodyScrollLock(active = true) {
  useEffect(() => {
    if (!active) return undefined;
    lock();
    return unlock;
  }, [active]);
}

export { useBodyScrollLock, lock as lockBodyScroll, unlock as unlockBodyScroll };
