import styles from "./home.module.css";

export function ScenePlaceholder({ caption, description }: { caption: string; description: string }) {
  return (
    <figure className={styles.scene}>
      <svg viewBox="0 0 800 456" role="img" aria-label={description} className={styles.sceneArt}>
        <defs>
          <linearGradient id="loom-metal" x2="0" y2="1" gradientUnits="objectBoundingBox">
            <stop stopColor="#bac7c9" />
            <stop offset=".46" stopColor="#758a92" />
            <stop offset="1" stopColor="#293f4f" />
          </linearGradient>
          <linearGradient id="loom-fabric" x2=".8" y2="1" gradientUnits="objectBoundingBox">
            <stop stopColor="#239691" />
            <stop offset=".48" stopColor="#0e686c" />
            <stop offset="1" stopColor="#0b3c53" />
          </linearGradient>
          <linearGradient id="loom-beam" x2="0" y2="1" gradientUnits="objectBoundingBox">
            <stop stopColor="#6df6dc" stopOpacity=".68" />
            <stop offset="1" stopColor="#6df6dc" stopOpacity=".06" />
          </linearGradient>
          <pattern id="loom-weave" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(23)">
            <path d="M0 1h8M1 0v8" stroke="#dbfff3" strokeOpacity=".24" strokeWidth=".7" />
            <path d="M0 5h8M5 0v8" stroke="#082d39" strokeOpacity=".34" strokeWidth=".8" />
          </pattern>
        </defs>
        <g fill="none" stroke="currentColor" strokeOpacity=".14" strokeWidth="2">
          <path d="M36 85 173 7h580M99 113 271 19h471M505 85l82-47h185M37 159v196m41-209v204m91-243v205M748 86v257m-50-242v253" />
          <path d="M30 341h740m-718 14h716m-715 15h650" strokeOpacity=".2" />
          <circle cx="718" cy="186" r="42" />
          <circle cx="718" cy="186" r="22" />
          <circle cx="664" cy="234" r="33" />
          <circle cx="664" cy="234" r="14" />
        </g>
        <ellipse cx="429" cy="411" rx="342" ry="29" fill="#152d3b" opacity=".18" />
        <path d="M123 315h36l-4 95h-34zM594 361h32l-4 63h-30zM703 315h25l-12 72h-25z" fill="url(#loom-metal)" stroke="#2b4250" strokeWidth="3" />
        <path d="M136 354 598 410l119-53M142 384l449 39" fill="none" stroke="#485f64" strokeWidth="9" />
        <path d="m107 286 438-31 211 47-146 81-503-63z" fill="url(#loom-metal)" stroke="#233e4a" strokeWidth="3" strokeLinejoin="round" />
        <path d="m107 286 503 57 146-41m-146 41v40" fill="none" stroke="#c3d3cd" strokeWidth="3" />

        <path d="M647 238V114L498 51l-164 32" fill="none" stroke="#263d4a" strokeWidth="22" strokeLinejoin="round" />
        <path d="M647 235V114L498 51l-164 32" fill="none" stroke="url(#loom-metal)" strokeWidth="13" strokeLinejoin="round" />
        <path d="M331 88 474 59l44 20-147 38-40-18Z" fill="#466471" stroke="#263d4a" strokeWidth="2" />
        <path d="m342 90 50 16 126-27v44l-126 32-50-19z" fill="#162f42" stroke="#a1b4b5" strokeWidth="2" />
        <path d="M391 106v49m12-37 82-22" fill="none" stroke="#759196" strokeWidth="2" />
        <circle cx="486" cy="113" r="4.5" fill="#71f9d7" />
        <path d="M423 142v15c1 14 61 14 62-1v-26" fill="#183445" stroke="#3a6270" strokeWidth="3" />

        <path d="M160 223l405-39c45-3 67 24 55 56l-23 21-402 51Z" fill="url(#loom-fabric)" stroke="#274b51" strokeWidth="3" />
        <path d="M160 223l405-39c45-3 67 24 55 56l-23 21-402 51Z" fill="url(#loom-weave)" />
        <ellipse cx="173" cy="269" rx="48" ry="46" transform="rotate(-16 173 269)" fill="#d7c7a9" stroke="#354f58" strokeWidth="3" />
        <ellipse cx="173" cy="269" rx="37" ry="35" transform="rotate(-16 173 269)" fill="none" stroke="#746e62" strokeWidth="2" />
        <ellipse cx="173" cy="269" rx="27" ry="25" fill="none" stroke="#a2977d" strokeWidth="2" />
        <ellipse cx="173" cy="269" rx="12" ry="10" fill="#364f60" />
        <path d="m125 270 49-3" stroke="#58717a" strokeWidth="11" strokeLinecap="round" />
        <path d="M202 237q42-8 77 12l430 58q28 5 17 24l-54 52q-11 9-45 5l-348-51q-31-4-51-27l-34-43q-11-14 8-30Z" fill="url(#loom-fabric)" stroke="#0a5961" strokeWidth="3" />
        <path d="M202 237q42-8 77 12l430 58q28 5 17 24l-54 52q-11 9-45 5l-348-51q-31-4-51-27l-34-43q-11-14 8-30Z" fill="url(#loom-weave)" />
        <path d="M217 243q32-3 62 12l427 58m-477-11q16 21 43 27l374 54" fill="none" stroke="#a9e2ce" strokeWidth="2" strokeDasharray="3 4" opacity=".66" />

        <path d="m428 159-89 120 204 41-61-168Z" fill="url(#loom-beam)" />
        <ellipse cx="455" cy="154" rx="28" ry="9" fill="#9bffe8" stroke="#39d3bb" strokeWidth="3" />
        <path d="m313 264 230 32 50 44-235-34Z" fill="#79efdb" fillOpacity=".12" stroke="#81f5dd" strokeWidth="2" />
        <path d="m349 269 48 44m36-29 49 42m-134-35 219 31" fill="none" stroke="#a7fff1" strokeOpacity=".54" />
        <g fill="#fdc1a0" stroke="#ff9d7d" strokeLinejoin="round">
          <path d="m375 283 42 6 14 17-41-6zM494 305l39 6 16 18-39-7z" fillOpacity=".16" strokeWidth="2" />
          <path d="m389 291 8 2 4-2 10 7-11-2-5 2zm121 21 10 4 2-3 8 7-15-1z" stroke="none" />
        </g>
        <path d="M130 285q-3 25 18 30" fill="none" stroke="#d2b992" strokeWidth="3" />
        <path d="m125 316 17-10 18 8 4 40-36 4z" fill="#e4d5b6" stroke="#705c45" strokeWidth="2" />
        <path d="M133 321h8v8h-8zm13-1h9v8h-9zm-12 14h8v8h-8zm13-1h3v4h-3zm5 5h4v5h-4z" fill="#30434b" />
      </svg>
      <figcaption>{caption}</figcaption>
    </figure>
  );
}
