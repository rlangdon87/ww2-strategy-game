// Modern unit icons, drawn in a 24x24 box, white on the side's colour.
export const UNIT_ICONS: Record<string, string> = {
  armor: `<rect x="3" y="12" width="18" height="6" rx="3" fill="none" stroke="currentColor" stroke-width="1.8"/>
    <rect x="7" y="8" width="8" height="4" rx="1.2" fill="currentColor"/>
    <line x1="15" y1="9.5" x2="21.5" y2="8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
    <circle cx="7" cy="15" r="1.2" fill="currentColor"/><circle cx="12" cy="15" r="1.2" fill="currentColor"/><circle cx="17" cy="15" r="1.2" fill="currentColor"/>`,
  motorized: `<rect x="2.5" y="8" width="12" height="8" rx="1.5" fill="currentColor"/>
    <path d="M14.5 10.5h3.5l3 3V16h-6.5z" fill="currentColor"/>
    <circle cx="7" cy="17.5" r="2" fill="currentColor" stroke="var(--chip)" stroke-width="1"/>
    <circle cx="17.5" cy="17.5" r="2" fill="currentColor" stroke="var(--chip)" stroke-width="1"/>`,
  infantry: `<path d="M5 14a7 6 0 0 1 14 0z" fill="currentColor"/>
    <rect x="3.5" y="14" width="17" height="2" rx="1" fill="currentColor"/>
    <path d="M8 18l8-0" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>`,
  fortress: `<path d="M4 19V9h3v2.5h2.5V9h5V11.5H17V9h3v10z" fill="currentColor"/>
    <rect x="10.5" y="14" width="3" height="5" rx="1.5" fill="var(--chip)"/>`,
  airborne: `<path d="M3.5 11a8.5 7 0 0 1 17 0z" fill="currentColor"/>
    <path d="M4 11l8 8 8-8M8.5 11l3.5 8 3.5-8" fill="none" stroke="currentColor" stroke-width="1.3"/>
    <circle cx="12" cy="19.5" r="1.6" fill="currentColor"/>`,
  hq: `<path d="M6 21V3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
    <path d="M7 4h11l-2.5 4 2.5 4H7z" fill="currentColor"/>`,
};
