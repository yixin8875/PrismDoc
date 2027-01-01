interface PrismDocLogoProps {
  className?: string;
}

/**
 * PrismDoc monochrome minimal mark:
 * Deep charcoal squircle + pure white viewfinder corner brackets + clean white document sheet.
 */
export function PrismDocLogo({ className = 'w-6 h-6' }: PrismDocLogoProps) {
  return (
    <svg
      viewBox="0 0 512 512"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="PrismDoc"
    >
      <defs>
        <linearGradient id="pd-mono-bg" x1="32" y1="24" x2="480" y2="488" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#22252C" />
          <stop offset="100%" stopColor="#111317" />
        </linearGradient>
      </defs>
      <rect x="24" y="24" width="464" height="464" rx="108" fill="url(#pd-mono-bg)" />
      <g
        stroke="#FFFFFF"
        strokeOpacity="0.92"
        strokeWidth="26"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M124 188 V142 C124 132 132 124 142 124 H188" />
        <path d="M324 124 H370 C380 124 388 132 388 142 V188" />
        <path d="M388 324 V370 C388 380 380 388 370 388 H324" />
        <path d="M188 388 H142 C132 388 124 380 124 370 V324" />
      </g>
      <rect x="176" y="156" width="160" height="200" rx="22" fill="#FFFFFF" />
      <rect x="206" y="198" width="100" height="24" rx="12" fill="#181A20" />
      <rect x="206" y="244" width="100" height="16" rx="8" fill="#181A20" fillOpacity="0.28" />
      <rect x="206" y="276" width="68" height="16" rx="8" fill="#181A20" fillOpacity="0.28" />
    </svg>
  );
}
