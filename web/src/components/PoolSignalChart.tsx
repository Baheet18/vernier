"use client";

import { useMemo, type MouseEvent } from "react";
import type { EntryAccount, PoolAccount } from "@sdk/client.ts";
import { price1e8ToUsd } from "@sdk/math.ts";
import { formatUsdNumber } from "@/lib/format";

interface PoolSignalChartProps {
  pool: PoolAccount;
  entries: EntryAccount[];
  liveMarkUsd: number | null;
  selectedTargetUsd: number | null;
  onSelectTargetUsd?: (priceUsd: number) => void;
}

export function PoolSignalChart({
  pool,
  entries,
  liveMarkUsd,
  selectedTargetUsd,
  onSelectTargetUsd,
}: PoolSignalChartProps) {
  const settledUsd =
    pool.isSettled && pool.settledPrice > 0n
      ? Number(price1e8ToUsd(pool.settledPrice))
      : null;

  const sigmaFrac = Math.max(0.015, pool.sigmaBps / 10_000);
  const exactBandFrac = (pool.exactBandBps / 10_000) * sigmaFrac;

  const chart = useMemo(() => {
    const entryPoints = entries.map((e) => ({
      price: Number(price1e8ToUsd(e.targetPrice)),
      stake: Math.max(0.01, Number(e.stake) / 1_000_000),
    }));

    const anchor =
      settledUsd ??
      liveMarkUsd ??
      (entryPoints.length > 0 ? entryPoints[0]!.price : 68);

    const spread = Math.max(anchor * sigmaFrac * 2.6, 4);
    const values = [
      ...entryPoints.map((p) => p.price),
      ...(liveMarkUsd ? [liveMarkUsd] : []),
      ...(settledUsd ? [settledUsd] : []),
      ...(selectedTargetUsd ? [selectedTargetUsd] : []),
    ];

    const rawMin = values.length > 0 ? Math.min(...values) : anchor - spread;
    const rawMax = values.length > 0 ? Math.max(...values) : anchor + spread;
    const minX = Math.max(
      0.01,
      Math.floor(Math.min(rawMin - spread * 0.28, anchor - spread * 0.85)),
    );
    const maxX = Math.ceil(
      Math.max(rawMax + spread * 0.28, anchor + spread * 0.85),
    );
    const span = Math.max(2, maxX - minX);

    const leftPad = 20;
    const rightPad = 700;
    const plotW = rightPad - leftPad;
    const toX = (val: number) =>
      leftPad + ((val - minX) / span) * plotW;

    // 16 histogram bins across the domain
    const binCount = 16;
    const binStep = span / binCount;
    const bins = Array.from({ length: binCount }, (_, idx) => ({
      lo: minX + idx * binStep,
      hi: minX + (idx + 1) * binStep,
      mid: minX + (idx + 0.5) * binStep,
      stake: 0,
    }));

    for (const p of entryPoints) {
      const idx = Math.min(
        binCount - 1,
        Math.max(0, Math.floor((p.price - minX) / binStep)),
      );
      bins[idx]!.stake += p.stake;
    }

    const maxBinStake = Math.max(1, ...bins.map((b) => b.stake));

    // Smooth Gaussian curve over entries (or subtle reference curve if empty)
    const kernels =
      entryPoints.length > 0
        ? entryPoints
        : [{ price: anchor, stake: 1 }];
    const bw = Math.max(anchor * sigmaFrac * 0.52, span * 0.12);
    const samples = 72;
    const densities: number[] = [];
    let maxD = 0;

    for (let i = 0; i <= samples; i += 1) {
      const p = minX + (i / samples) * span;
      let d = 0;
      for (const k of kernels) {
        const z = (p - k.price) / bw;
        d += k.stake * Math.exp(-0.5 * z * z);
      }
      densities.push(d);
      if (d > maxD) maxD = d;
    }

    const baseY = 208;
    const maxH = 132;
    const curvePts = densities.map((d, i) => {
      const x = leftPad + (i / samples) * plotW;
      const y = baseY - (maxD > 0 ? (d / maxD) * maxH : 0);
      return { x, y };
    });

    const linePath = curvePts
      .map((pt, i) => `${i === 0 ? "M" : "L"} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
      .join(" ");
    const areaPath = `${linePath} L ${rightPad} ${baseY + 2} L ${leftPad} ${baseY + 2} Z`;

    const ticks = Array.from({ length: 6 }, (_, i) => {
      const val = minX + (i / 5) * span;
      return {
        label: val >= 100 ? `$${Math.round(val)}` : `$${val.toFixed(val % 1 === 0 ? 0 : 1)}`,
        x: leftPad + (i / 5) * plotW,
      };
    });

    const evalCurveY = (price: number) => {
      const t = Math.max(0, Math.min(1, (price - minX) / span));
      const idx = Math.round(t * samples);
      return curvePts[idx]?.y ?? 120;
    };

    return {
      minX,
      maxX,
      span,
      leftPad,
      rightPad,
      plotW,
      toX,
      bins,
      maxBinStake,
      linePath,
      areaPath,
      baseY,
      ticks,
      evalCurveY,
      hasEntries: entryPoints.length > 0,
    };
  }, [entries, liveMarkUsd, settledUsd, selectedTargetUsd, sigmaFrac]);

  const activeFocusPrice = settledUsd ?? selectedTargetUsd;
  const exactZone = useMemo(() => {
    if (!activeFocusPrice || activeFocusPrice <= 0) return null;
    const low = activeFocusPrice * Math.exp(-exactBandFrac);
    const high = activeFocusPrice * Math.exp(exactBandFrac);
    const leftX = Math.max(chart.leftPad, chart.toX(low));
    const rightX = Math.min(chart.rightPad, chart.toX(high));
    return { low, high, leftX, rightX };
  }, [activeFocusPrice, exactBandFrac, chart]);

  const liveX =
    liveMarkUsd !== null
      ? Math.max(chart.leftPad, Math.min(chart.rightPad, chart.toX(liveMarkUsd)))
      : null;
  const targetX =
    settledUsd === null && selectedTargetUsd !== null
      ? Math.max(
          chart.leftPad,
          Math.min(chart.rightPad, chart.toX(selectedTargetUsd)),
        )
      : null;
  const settledX =
    settledUsd !== null
      ? Math.max(chart.leftPad, Math.min(chart.rightPad, chart.toX(settledUsd)))
      : null;

  function handleChartClick(e: MouseEvent<SVGSVGElement>) {
    if (!onSelectTargetUsd || settledUsd !== null || pool.refundEnabled) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * 720;
    const t = Math.max(0, Math.min(1, (relX - chart.leftPad) / chart.plotW));
    const price = chart.minX + t * chart.span;
    onSelectTargetUsd(Number(price.toFixed(2)));
  }

  return (
    <div className="border-b border-line pb-5 pt-2">
      <svg
        viewBox="0 0 720 242"
        className={`w-full select-none ${onSelectTargetUsd && !pool.isSettled && !pool.refundEnabled ? "cursor-crosshair" : ""}`}
        onClick={handleChartClick}
        role="img"
        aria-label="Pool target price distribution curve"
      >
        <defs>
          <linearGradient id="poolCrowdGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#64748B" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#64748B" stopOpacity="0.01" />
          </linearGradient>
          <linearGradient id="poolExactGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#10B981" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#10B981" stopOpacity="0.05" />
          </linearGradient>
        </defs>

        {/* Crowd histogram bars */}
        {chart.hasEntries &&
          chart.bins.map((bin, idx) => {
            if (bin.stake <= 0) return null;
            const barH = Math.max(10, (bin.stake / chart.maxBinStake) * 124);
            const barW = Math.max(12, chart.plotW / chart.bins.length - 10);
            const x = chart.toX(bin.mid) - barW / 2;
            const inExact =
              exactZone !== null &&
              bin.hi >= exactZone.low &&
              bin.lo <= exactZone.high;
            return (
              <rect
                key={`${bin.lo}-${idx}`}
                x={x}
                y={chart.baseY - barH + 2}
                width={barW}
                height={barH}
                rx="3"
                fill={inExact ? "#10B981" : "#CBD5E1"}
                fillOpacity={inExact ? 0.34 : 0.6}
              />
            );
          })}

        {/* Smooth crowd outline */}
        <path
          d={chart.areaPath}
          fill="url(#poolCrowdGrad)"
        />
        <path
          d={chart.linePath}
          fill="none"
          stroke={chart.hasEntries ? "#64748B" : "#CBD5E1"}
          strokeWidth="1.6"
          strokeOpacity={chart.hasEntries ? 0.65 : 0.8}
          strokeDasharray={chart.hasEntries ? undefined : "5 5"}
        />

        {/* Symmetrical 1.5x weight bonus band (z <= 0.25) */}
        {exactZone && (
          <>
            <rect
              x={exactZone.leftX}
              y={32}
              width={Math.max(16, exactZone.rightX - exactZone.leftX)}
              height={chart.baseY - 30}
              fill="url(#poolExactGrad)"
            />
            <text
              x={Math.max(110, Math.min(610, (exactZone.leftX + exactZone.rightX) / 2))}
              y={23}
              textAnchor="middle"
              fill="#047857"
              fontSize="11"
              fontWeight="600"
            >
              1.5x weight bonus (z &le; 0.25)
            </text>
          </>
        )}

        {/* Live mark dashed amber line */}
        {liveX !== null && liveMarkUsd !== null && (
          <>
            <line
              x1={liveX}
              y1={32}
              x2={liveX}
              y2={chart.baseY + 2}
              stroke="#D97706"
              strokeWidth="1.6"
              strokeDasharray="4 3"
            />
            <rect
              x={Math.max(20, Math.min(620, liveX > 115 ? liveX - 88 : liveX + 8))}
              y={40}
              width={80}
              height={23}
              rx="11.5"
              fill="#FEF3C7"
            />
            <text
              x={Math.max(60, Math.min(660, liveX > 115 ? liveX - 48 : liveX + 48))}
              y={55}
              textAnchor="middle"
              fill="#B45309"
              fontSize="11"
              fontWeight="600"
              className="font-mono"
            >
              Live {formatUsdNumber(liveMarkUsd)}
            </text>
          </>
        )}

        {/* User call emerald line & handle (open pools) */}
        {targetX !== null && selectedTargetUsd !== null && (
          <>
            <line
              x1={targetX}
              y1={32}
              x2={targetX}
              y2={chart.baseY + 2}
              stroke="#059669"
              strokeWidth="2.2"
            />
            <circle
              cx={targetX}
              cy={chart.evalCurveY(selectedTargetUsd)}
              r="6"
              fill="#FFFFFF"
              stroke="#059669"
              strokeWidth="2.5"
            />
            <rect
              x={Math.max(20, Math.min(586, targetX > 570 ? targetX - 122 : targetX + 10))}
              y={40}
              width={114}
              height={23}
              rx="11.5"
              fill="#059669"
            />
            <text
              x={Math.max(77, Math.min(643, targetX > 570 ? targetX - 65 : targetX + 67))}
              y={55}
              textAnchor="middle"
              fill="#FFFFFF"
              fontSize="11"
              fontWeight="600"
              className="font-mono"
            >
              Your call {formatUsdNumber(selectedTargetUsd)}
            </text>
          </>
        )}

        {/* Settled Oracle print line */}
        {settledX !== null && settledUsd !== null && (
          <>
            <line
              x1={settledX}
              y1={32}
              x2={settledX}
              y2={chart.baseY + 2}
              stroke="#0A0B0D"
              strokeWidth="2.2"
            />
            <circle cx={settledX} cy={78} r="5.5" fill="#0A0B0D" />
            <rect
              x={Math.max(20, Math.min(586, settledX > 570 ? settledX - 126 : settledX + 10))}
              y={40}
              width={118}
              height={23}
              rx="11.5"
              fill="#0A0B0D"
            />
            <text
              x={Math.max(79, Math.min(645, settledX > 570 ? settledX - 67 : settledX + 69))}
              y={55}
              textAnchor="middle"
              fill="#FFFFFF"
              fontSize="11"
              fontWeight="600"
              className="font-mono"
            >
              Oracle {formatUsdNumber(settledUsd)}
            </text>
          </>
        )}

        {/* Clean price axis */}
        <line
          x1={chart.leftPad}
          y1={chart.baseY + 2}
          x2={chart.rightPad}
          y2={chart.baseY + 2}
          stroke="#E5E7EB"
          strokeWidth="1"
        />
        {chart.ticks.map((tick, idx) => (
          <text
            key={`${tick.label}-${idx}`}
            x={tick.x}
            y={230}
            textAnchor={idx === 0 ? "start" : idx === 5 ? "end" : "middle"}
            fill="#6B7280"
            fontSize="12"
            className="font-mono"
          >
            {tick.label}
          </text>
        ))}
      </svg>

      {!chart.hasEntries && (
        <p className="mt-1 text-xs text-muted">
          No targets placed yet. Drag the slider or click anywhere on the curve
          to place the first call.
        </p>
      )}
    </div>
  );
}
