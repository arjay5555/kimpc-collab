import React from "react";
import { ADMIN_PAGE_SIZE } from "../utils/adminTablePagination";

export default function AdminTablePagination({ label, page, total, onPageChange }) {
  if (total <= ADMIN_PAGE_SIZE) return null;
  const pages = Math.ceil(total / ADMIN_PAGE_SIZE);
  const start = (page - 1) * ADMIN_PAGE_SIZE + 1;
  const end = Math.min(page * ADMIN_PAGE_SIZE, total);

  return (
    <nav className="wz-admin-pagination" aria-label={`${label} pagination`}>
      <span aria-live="polite">{start}–{end} of {total} · Page {page} of {pages}</span>
      <div>
        <button type="button" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>Previous</button>
        <button type="button" disabled={page >= pages} onClick={() => onPageChange(page + 1)}>Next</button>
      </div>
    </nav>
  );
}
