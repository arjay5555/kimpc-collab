import { useEffect } from "react";
import { lockBodyScroll, unlockBodyScroll } from "../hooks/useBodyScrollLock";

// App-wide safety net for BUG-027: whenever any modal overlay/backdrop is in the
// DOM, lock background page scrolling. Modals that call useBodyScrollLock
// directly share the same counter, so locks never release early.
const MODAL_SELECTOR = [
  ".wz-modal-overlay",
  ".member-modal-backdrop",
  ".wz-booking-modal-overlay",
  ".wz-payrec-overlay",
  ".wz-payview-overlay",
  ".wz-addbook-overlay",
  ".wz-receipt-print-backdrop",
  ".mb-book-backdrop",
  "[role='dialog'][aria-modal='true']",
].join(",");

export default function ModalScrollLockWatcher() {
  useEffect(() => {
    if (typeof document === "undefined" || typeof MutationObserver === "undefined") return undefined;
    let locked = false;
    const sync = () => {
      const open = Boolean(document.querySelector(MODAL_SELECTOR));
      if (open && !locked) {
        lockBodyScroll();
        locked = true;
      } else if (!open && locked) {
        unlockBodyScroll();
        locked = false;
      }
    };
    const observer = new MutationObserver(sync);
    observer.observe(document.body, { childList: true, subtree: true });
    sync();
    return () => {
      observer.disconnect();
      if (locked) unlockBodyScroll();
    };
  }, []);
  return null;
}
