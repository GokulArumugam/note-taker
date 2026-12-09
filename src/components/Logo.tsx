export function Logo({ className = "mark" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M6.6 18.4h10.8c1.2 0 2.1.9 2.1 2s-.9 2-2.1 2H6.6c-1.2 0-2.1-.9-2.1-2s.9-2 2.1-2Z"
        fill="currentColor"
        opacity="0.95"
      />
      <path
        d="M8.4 11.2h7.2c1.1 0 2 .8 2 1.9v2.2c0 1.1-.9 1.9-2 1.9H8.4c-1.1 0-2-.8-2-1.9v-2.2c0-1.1.9-1.9 2-1.9Z"
        fill="currentColor"
        opacity="0.78"
      />
      <path
        d="M10.5 4.8h3c.9 0 1.7.7 1.7 1.7v2.8c0 .9-.8 1.7-1.7 1.7h-3c-.9 0-1.7-.8-1.7-1.7V6.5c0-1 .8-1.7 1.7-1.7Z"
        fill="currentColor"
        opacity="0.58"
      />
      <circle cx="17.6" cy="7.2" r="0.9" fill="currentColor" opacity="0.5" />
    </svg>
  );
}
