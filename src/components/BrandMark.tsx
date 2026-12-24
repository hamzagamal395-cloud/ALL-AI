interface BrandMarkProps {
  size?: number;
  className?: string;
}

export function BrandMark({ size = 28, className = '' }: BrandMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect width="32" height="32" rx="8" fill="#141021" stroke="#362A56" strokeWidth="1" />
      <path
        d="M16 6L25 11.2V20.8L16 26L7 20.8V11.2L16 6Z"
        stroke="#A78BFA"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path d="M16 6V16M16 16L25 20.8M16 16L7 20.8" stroke="#7C3AED" strokeWidth="1.4" />
      <circle cx="16" cy="16" r="2.2" fill="#EDE9FE" />
    </svg>
  );
}
