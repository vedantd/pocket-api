// One brand mark shared by the account entry and authenticated shell.
// Inline SVG avoids a separate icon library or network-loaded assets.
export function Brand() {
  return (
    <div className="brand">
      <span className="brand-mark" aria-hidden="true">
        <svg
          viewBox="0 0 24 24"
          width="22"
          height="22"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M12 3 21 7v5c0 5-4 8-9 10-5-2-9-5-9-10V7z" />
          <path d="m8 12 3 3 5-6" />
        </svg>
      </span>
      <span className="brand-name">ClearCheck</span>
    </div>
  );
}
