const paths = {
  dashboard: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  cutting: "m9 9 12 12M9 15 21 3M9 9a3.5 3.5 0 1 1-5-5 3.5 3.5 0 0 1 5 5Zm0 6a3.5 3.5 0 1 0-5 5 3.5 3.5 0 0 0 5-5Z",
  info: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 11v6m0-10h.01",
  receiving: "M2 5h13v12H2z M15 9h4l3 4v4h-7 M15 13h7 M8 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm12 0a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z",
  registration: "M3 5v14m3-14v9m3-9v9m3-9v14m3-14v9m3-9v9m3-9v14m-15 0h3m6 0h3",
  qr: "M3 3h6v6H3z M15 3h6v6h-6z M3 15h6v6H3z M15 15h3v3h3v3h-6v-3m6-6v3m-9-3v3m0 6v-3m-9-6h3m3 0h3m0-9v3m-6 0h.01m12 0h.01m-12 12h.01",
  inspection: "M3 7h4l2-3h6l2 3h4v13H3z M15.5 13.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0Z",
  correction: "M12.5 20H3v-2a5 5 0 0 1 5-5h3a5 5 0 0 1 2 .42M13 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0Zm2.1 10.9 1.8 1.8 4.1-4.4",
  scoring: "m2.5 8 9.5-5 9.5 5-9.5 5-9.5-5Zm0 4 9.5 5 9.5-5m-19 4 9.5 5 9.5-5",
  decision: "M12 2.7 20 6v5.3c0 4.7-3 8-8 10-5-2-8-5.3-8-10V6l8-3.3Zm-3 9.5 2 2 4-4",
  evidence: "M13 3H5v18h14V9l-6-6Zm0 0v6h6M8 12h8m-8 4h8",
  consistency: "M21 12a9 9 0 1 1-9-9m5 9a5 5 0 1 1-5-5m0 5 7-7m-3 0h3V2",
  workflow: "M4 4h5v5H4z M15 10h5v5h-5z M4 16h5v5H4z M9 6.5h4v6h2m0 0h-2v6H9",
  quality: "M3 21h18M6 17v-4m4 4V9m4 8v-6m4 6V5M5 8l5-4 4 2 5-4",
  arrow: "M3 12h17m-6-6 6 6-6 6",
} as const;

export function HomeIcon({ name, className }: { name: keyof typeof paths; className?: string }) {
  return (
    <svg aria-hidden="true" className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  );
}
