type IconName =
  | "checks"
  | "intake"
  | "patients"
  | "appointments"
  | "audit"
  | "team"
  | "clinics"
  | "refresh"
  | "logout"
  | "today"
  | "sidebar"
  | "settings";

// Decorative icons complement existing accessible button names.
const paths: Record<IconName, string> = {
  intake: "M9 3h6v4H9z M9 5H5v16h14V5h-4 M12 10v7 M8.5 13.5h7",
  checks: "M9 5H5v16h14V5h-4 M9 3h6v4H9z M8 14l3 3 5-6",
  patients:
    "M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M20 21v-2a4 4 0 0 0-3-4",
  appointments: "M4 6h16v15H4z M8 3v6 M16 3v6 M4 11h16 M8 15h2 M14 15h2",
  audit: "M6 3h12v18H6z M9 8h6 M9 12h6 M9 16h4",
  team: "M15 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M17 9v6 M14 12h6",
  clinics: "M4 21V7l8-4 8 4v14 M2 21h20 M9 21v-5h6v5 M9 10h6 M12 7v6",
  refresh: "M20 8a8 8 0 1 0 0 8 M20 3v5h-5",
  today: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  sidebar: "M3 4h18v16H3z M9 4v16",
  settings: "M4 7h16 M4 12h16 M4 17h16 M8 5v4 M16 10v4 M10 15v4",
  logout: "M10 4H4v16h6 M9 12h12 M17 8l4 4-4 4",
};

export function NavigationIcon({ name }: { name: IconName }) {
  return (
    <svg
      className="navigation-icon"
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={paths[name]} />
    </svg>
  );
}
