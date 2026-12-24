import { useLocale } from "../i18n";

interface ProgressPieProps {
  done: number;
  total: number;
  size?: number;
  className?: string;
}

/**
 * Circular project progress pie: outer ring + slightly inset clockwise
 * filled sector showing completed fraction of tasks.
 */
export function ProgressPie({
  done,
  total,
  size = 14,
  className = "",
}: ProgressPieProps) {
  const { t } = useLocale();
  const safeTotal = Math.max(0, total);
  const safeDone = Math.max(0, Math.min(done, safeTotal));
  const ratio = safeTotal > 0 ? safeDone / safeTotal : 0;
  const pct = Math.round(ratio * 100);
  const label = t.completedPct(safeDone, safeTotal, pct);

  let sectorPath = "";
  if (ratio > 0 && ratio < 1) {
    const r = 5.4;
    const angle = 2 * Math.PI * ratio;
    const x = 10 + r * Math.sin(angle);
    const y = 10 - r * Math.cos(angle);
    const largeArc = ratio > 0.5 ? 1 : 0;
    sectorPath = `M 10 10 L 10 ${10 - r} A ${r} ${r} 0 ${largeArc} 1 ${x.toFixed(2)} ${y.toFixed(2)} Z`;
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      className={`progress-pie ${ratio === 1 && safeTotal > 0 ? "complete" : ""} ${className}`}
      role="img"
      aria-label={label}
    >
      <title>{label}</title>
      <circle
        cx="10"
        cy="10"
        r="7.6"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        opacity={ratio > 0 ? 0.72 : 0.42}
      />
      {ratio === 1 && safeTotal > 0 ? (
        <circle cx="10" cy="10" r="5.4" fill="currentColor" />
      ) : sectorPath ? (
        <path d={sectorPath} fill="currentColor" />
      ) : null}
    </svg>
  );
}
