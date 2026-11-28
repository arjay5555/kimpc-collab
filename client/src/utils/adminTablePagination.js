import { useState } from "react";

export const ADMIN_PAGE_SIZE = 20;

export function useAdminTablePage(items, resetKey = "") {
  const [state, setState] = useState({ page: 1, resetKey });
  const totalPages = Math.max(1, Math.ceil(items.length / ADMIN_PAGE_SIZE));
  const page = state.resetKey === resetKey ? Math.min(state.page, totalPages) : 1;
  if (state.resetKey !== resetKey || state.page !== page) {
    setState({ page, resetKey });
  }

  const start = (page - 1) * ADMIN_PAGE_SIZE;
  return {
    rows: items.slice(start, start + ADMIN_PAGE_SIZE),
    page,
    total: items.length,
    onPageChange: (nextPage) => setState({ page: nextPage, resetKey }),
  };
}
