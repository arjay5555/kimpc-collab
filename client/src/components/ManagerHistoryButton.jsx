export default function ManagerHistoryButton({ active, onClick, subject }) {
  const label = active ? "Return to list" : `${subject} history`;
  return (
    <button type="button" className="wz-manager-history-button" aria-pressed={active}
      aria-label={label} title={label} onClick={onClick}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M3 12a9 9 0 1 1 2.6 6.4M3 12V5m0 7h7m2-5v5l4 2" />
      </svg>
    </button>
  );
}
