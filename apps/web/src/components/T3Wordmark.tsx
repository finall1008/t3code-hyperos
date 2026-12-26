import type { SVGProps } from "react";

export function T3Wordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="0 0 28 24" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path
        d="M3.5 5.5L11.5 12L3.5 18.5"
        stroke="currentColor"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect x="13" y="16" width="9.5" height="3.2" rx="1.6" fill="currentColor" />
      <circle cx="23" cy="6" r="2.7" className="fill-brand-accent" />
    </svg>
  );
}
