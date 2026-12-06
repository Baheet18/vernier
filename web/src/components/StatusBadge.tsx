import type { PoolPhase } from "@/lib/pools";

const SHORT_LABELS: Record<PoolPhase, string> = {
  open: "Open",
  locked: "Locked",
  settling: "Settling",
  awaiting_refund: "Missed window",
  refund_ready: "Refund open",
  settled_scoring: "Scoring",
  settled: "Settled",
  refund_open: "Refund open",
};

const PHASE_STYLES: Record<PoolPhase, string> = {
  open: "bg-accent-light text-accent",
  locked: "bg-tint text-muted",
  settling: "bg-accent-light text-accent-dark",
  awaiting_refund: "bg-warm-light text-amber-800",
  refund_ready: "bg-warm-light text-amber-900",
  settled_scoring: "bg-sky-50 text-sky-700",
  settled: "bg-tint text-ink/80",
  refund_open: "bg-warm-light text-amber-900",
};

export function StatusBadge({ phase }: { phase: PoolPhase }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${PHASE_STYLES[phase]}`}
    >
      {phase === "open" && (
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
      )}
      {SHORT_LABELS[phase]}
    </span>
  );
}
