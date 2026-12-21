import { cn } from "@/lib/utils";
import styles from "./risklife-illustration.module.css";

export type RiskLifeIllustrationVariant = "join" | "impact" | "volunteer" | "admin";

const descriptions: Record<RiskLifeIllustrationVariant, { title: string; detail: string }> = {
  join: {
    title: "Join the RiskLife donor community",
    detail: "Two community members connected by a blood donation symbol.",
  },
  impact: {
    title: "Every donation makes a difference",
    detail: "A heart and heartbeat surrounded by connected donor profiles.",
  },
  volunteer: {
    title: "Volunteer request coordination",
    detail: "A checklist and connected locations represent community support.",
  },
  admin: {
    title: "RiskLife community overview",
    detail: "Donor and request nodes connect around a community heartbeat.",
  },
};

export function RiskLifeIllustration({
  variant,
  className,
}: {
  variant: RiskLifeIllustrationVariant;
  className?: string;
}) {
  const ids = `risklife-${variant}`;
  const text = descriptions[variant];

  return (
    <svg
      aria-labelledby={`${ids}-title ${ids}-description`}
      className={cn(styles.visual, className)}
      data-visual={variant}
      role="img"
      viewBox="0 0 640 480"
      xmlns="http://www.w3.org/2000/svg"
    >
      <title id={`${ids}-title`}>{text.title}</title>
      <desc id={`${ids}-description`}>{text.detail}</desc>
      <defs>
        <linearGradient id={`${ids}-panel`} x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#fff" />
          <stop offset="1" stopColor="#fff0f2" />
        </linearGradient>
        <linearGradient id={`${ids}-accent`} x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#df3156" />
          <stop offset="1" stopColor="#9f1239" />
        </linearGradient>
        <linearGradient id={`${ids}-soft`} x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#ffe8e8" />
          <stop offset="1" stopColor="#ffcbd2" />
        </linearGradient>
        <filter id={`${ids}-shadow`} x="-20%" y="-20%" width="140%" height="150%">
          <feDropShadow dx="0" dy="12" floodColor="#7f1d3b" floodOpacity=".12" stdDeviation="12" />
        </filter>
      </defs>

      <rect
        x="18"
        y="18"
        width="604"
        height="444"
        rx="42"
        fill={`url(#${ids}-panel)`}
        stroke="#f1dbe0"
        strokeWidth="2"
      />
      <circle cx="92" cy="98" r="44" fill="#ffe1e5" opacity=".75" />
      <circle cx="545" cy="370" r="65" fill="#ffe1e5" opacity=".65" />
      <path
        d="M58 353c91-55 152 39 252 8s157-74 270-14"
        fill="none"
        stroke="#f5c5ce"
        strokeDasharray="3 12"
        strokeLinecap="round"
        strokeWidth="4"
      />
      <ellipse cx="320" cy="395" rx="190" ry="17" fill="#b3183e" opacity=".08" />

      {variant === "join" && (
        <g filter={`url(#${ids}-shadow)`}>
          <rect x="126" y="106" width="388" height="250" rx="32" fill="#fff" />
          <path
            d="M182 305c5-58 36-87 75-87 40 0 70 29 75 87"
            fill="#f3b2bb"
          />
          <path
            d="M309 305c5-58 36-87 75-87 40 0 70 29 75 87"
            fill="#401426"
          />
          <circle cx="257" cy="177" r="34" fill="#e8b99f" />
          <circle cx="384" cy="177" r="34" fill="#dca88d" />
          <path d="M222 169c4-26 20-40 38-40 20 0 34 14 36 39-18-9-46-10-74 1Z" fill="#401426" />
          <path d="M350 168c3-24 18-39 37-39 20 0 34 15 36 39-22-9-50-9-73 0Z" fill="#281c22" />
          <path d="M320 177c-15 20-29 37-29 54a29 29 0 0 0 58 0c0-17-14-34-29-54Z" fill={`url(#${ids}-accent)`} />
          <path d="M312 229h16m-8-8v16" stroke="#fff" strokeLinecap="round" strokeWidth="4" />
          <path
            d="M216 327c29-20 54-22 78-8m52 0c24-14 49-12 78 8"
            fill="none"
            stroke="#b3183e"
            strokeLinecap="round"
            strokeWidth="5"
          />
          <circle cx="320" cy="343" r="8" fill="#b3183e" />
          <circle cx="225" cy="321" r="7" fill="#e8a4af" />
          <circle cx="415" cy="321" r="7" fill="#e8a4af" />
        </g>
      )}

      {variant === "impact" && (
        <g filter={`url(#${ids}-shadow)`}>
          <circle cx="320" cy="225" r="128" fill="#fff" />
          <circle cx="320" cy="225" r="112" fill={`url(#${ids}-soft)`} />
          <path
            className={styles.float}
            d="M320 313c-17-14-86-59-86-111a47 47 0 0 1 86-27 47 47 0 0 1 86 27c0 52-69 97-86 111Z"
            fill={`url(#${ids}-accent)`}
          />
          <path
            d="M190 230h63l20-28 27 61 24-45 18 20h109"
            fill="none"
            stroke="#fff"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="8"
          />
          <circle cx="151" cy="163" r="29" fill="#fff" stroke="#e9b3be" strokeWidth="3" />
          <circle cx="489" cy="288" r="29" fill="#fff" stroke="#e9b3be" strokeWidth="3" />
          <path d="M151 147c-7 10-13 17-13 25a13 13 0 0 0 26 0c0-8-6-15-13-25Z" fill="#b3183e" />
          <path d="M489 272c-7 10-13 17-13 25a13 13 0 0 0 26 0c0-8-6-15-13-25Z" fill="#b3183e" />
          <path d="M178 178 219 197m243 65 0 0" stroke="#d88c9c" strokeDasharray="4 9" strokeLinecap="round" strokeWidth="4" />
          <circle className={styles.pulse} cx="489" cy="288" r="38" fill="none" stroke="#e9b3be" strokeWidth="3" />
        </g>
      )}

      {variant === "volunteer" && (
        <g filter={`url(#${ids}-shadow)`}>
          <path
            d="M168 254c-23-50-2-97 34-118m237 4c48 19 68 64 47 112"
            fill="none"
            stroke="#e6aab6"
            strokeDasharray="5 12"
            strokeLinecap="round"
            strokeWidth="5"
          />
          <circle cx="178" cy="132" r="33" fill="#fff" stroke="#f0cbd2" strokeWidth="3" />
          <circle cx="464" cy="139" r="33" fill="#fff" stroke="#f0cbd2" strokeWidth="3" />
          <path d="M178 114c-8 12-15 20-15 29a15 15 0 0 0 30 0c0-9-7-17-15-29Z" fill="#b3183e" />
          <path d="M464 121c-8 12-15 20-15 29a15 15 0 0 0 30 0c0-9-7-17-15-29Z" fill="#b3183e" />
          <rect x="239" y="83" width="162" height="282" rx="28" fill="#fff" />
          <rect x="282" y="69" width="76" height="32" rx="16" fill={`url(#${ids}-accent)`} />
          <path d="M307 85h26m-13-13v26" stroke="#fff" strokeLinecap="round" strokeWidth="4" />
          <circle cx="275" cy="146" r="13" fill="#fce4e8" />
          <path d="m269 146 5 5 9-11" fill="none" stroke="#a51a3c" strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" />
          <path d="M301 142h68" stroke="#d5c6c9" strokeLinecap="round" strokeWidth="6" />
          <circle cx="275" cy="204" r="13" fill="#fce4e8" />
          <path d="m269 204 5 5 9-11" fill="none" stroke="#a51a3c" strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" />
          <path d="M301 200h51" stroke="#d5c6c9" strokeLinecap="round" strokeWidth="6" />
          <circle cx="275" cy="262" r="13" fill="#fce4e8" />
          <path d="m269 262 5 5 9-11" fill="none" stroke="#a51a3c" strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" />
          <path d="M301 258h62" stroke="#d5c6c9" strokeLinecap="round" strokeWidth="6" />
          <rect x="267" y="309" width="106" height="26" rx="13" fill="#fff0f2" />
          <path d="M287 322h66" stroke="#b3183e" strokeLinecap="round" strokeWidth="5" />
          <circle className={styles.pulse} cx="178" cy="132" r="43" fill="none" stroke="#e5b3bd" strokeWidth="3" />
        </g>
      )}

      {variant === "admin" && (
        <g filter={`url(#${ids}-shadow)`}>
          <path
            d="M163 291 250 210l70 48 80-112 78 65"
            fill="none"
            stroke="#e6aab6"
            strokeDasharray="5 11"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="5"
          />
          <rect x="132" y="294" width="114" height="64" rx="18" fill="#fff" />
          <rect x="263" y="294" width="114" height="64" rx="18" fill="#fff" />
          <rect x="394" y="294" width="114" height="64" rx="18" fill="#fff" />
          <circle cx="189" cy="205" r="45" fill="#fff" stroke="#f0cbd2" strokeWidth="3" />
          <circle cx="320" cy="127" r="45" fill="#fff" stroke="#f0cbd2" strokeWidth="3" />
          <circle cx="487" cy="211" r="45" fill="#fff" stroke="#f0cbd2" strokeWidth="3" />
          <path d="M189 182c-10 14-17 24-17 34a17 17 0 0 0 34 0c0-10-7-20-17-34Z" fill="#b3183e" />
          <path d="M320 104c-10 14-17 24-17 34a17 17 0 0 0 34 0c0-10-7-20-17-34Z" fill="#b3183e" />
          <path d="M487 188c-10 14-17 24-17 34a17 17 0 0 0 34 0c0-10-7-20-17-34Z" fill="#b3183e" />
          <circle cx="164" cy="325" r="11" fill="#f5ccd3" />
          <path d="M186 325h39" stroke="#b3183e" strokeLinecap="round" strokeWidth="5" />
          <circle cx="295" cy="325" r="11" fill="#f5ccd3" />
          <path d="M317 325h39" stroke="#b3183e" strokeLinecap="round" strokeWidth="5" />
          <circle cx="426" cy="325" r="11" fill="#f5ccd3" />
          <path d="M448 325h39" stroke="#b3183e" strokeLinecap="round" strokeWidth="5" />
          <circle className={styles.pulse} cx="320" cy="127" r="56" fill="none" stroke="#e5b3bd" strokeWidth="3" />
        </g>
      )}
    </svg>
  );
}
