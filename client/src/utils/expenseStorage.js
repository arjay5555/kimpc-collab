export const EXPENSE_STORAGE_KEY = "kimpc_manager_expenses";

export function readStoredExpenses({ includeVoided = false } = {}) {
  try {
    const saved = localStorage.getItem(EXPENSE_STORAGE_KEY);
    const expenses = saved ? JSON.parse(saved) : [];
    return Array.isArray(expenses) ? expenses.filter((item) => item && (includeVoided || !item.voidedAt)) : null;
  } catch {
    return null;
  }
}
