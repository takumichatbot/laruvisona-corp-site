/** リンクの矢印（会社のトップと同じ線） */
export function Arrow({ diagonal = false }: { diagonal?: boolean }) {
  return (
    <svg width="23" height="23" viewBox="0 0 24 24" fill="none" aria-hidden="true" className={diagonal ? 'lv-arrow-diagonal' : ''}>
      <path d="M4 12h15M12 5l7 7-7 7" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}
