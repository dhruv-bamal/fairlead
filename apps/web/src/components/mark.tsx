/** A line running true through a ring: what a fairlead does on a ship. */
export const Mark = ({ size = 20 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden className="text-accent">
    <circle cx="16" cy="16" r="7.5" />
    <path d="M2 24C10 24 12 16 16 16s6-8 14-8" />
  </svg>
);
