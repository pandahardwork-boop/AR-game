interface BrandMarkProps {
  compact?: boolean;
}

export function BrandMark({ compact = false }: BrandMarkProps) {
  return (
    <div className="inline-flex items-center gap-3 select-none">
      <svg
        viewBox="0 0 48 48"
        className={compact ? 'w-8 h-8 shrink-0' : 'w-12 h-12 shrink-0'}
        aria-hidden="true"
      >
        <rect
          x="3"
          y="3"
          width="42"
          height="42"
          rx="10"
          fill="#121821"
          stroke="#38BDF8"
          strokeWidth="2"
        />
        {/* Crosshair bracket */}
        <path
          d="M15 11H11V15M33 11H37V15M15 37H11V33M33 37H37V33"
          stroke="#E2E8F0"
          strokeWidth="2.4"
          strokeLinecap="square"
          fill="none"
        />
        {/* Stylized blaster core diamond */}
        <path
          d="M24 14L33 24L24 34L15 24Z"
          fill="#EA6A24"
          fillOpacity="0.18"
          stroke="#EA6A24"
          strokeWidth="2.2"
        />
        <circle cx="24" cy="24" r="3.6" fill="#38BDF8" />
      </svg>
      <div className="flex flex-col leading-none">
        <span
          className={
            compact
              ? 'font-display font-bold tracking-[0.12em] text-lg text-white whitespace-nowrap'
              : 'font-display font-bold tracking-[0.12em] text-3xl sm:text-5xl text-white whitespace-nowrap'
          }
        >
          ROOM <span className="text-[#EA6A24]">RAIDERS</span>
        </span>
        {!compact && (
          <span className="font-mono text-xs tracking-[0.28em] text-[#7DD3FC] mt-1">
            AUGMENTED REALITY LASER TAG
          </span>
        )}
      </div>
    </div>
  );
}
