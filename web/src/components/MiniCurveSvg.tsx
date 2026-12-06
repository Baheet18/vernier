"use client";

import { useMemo } from "react";
import type { EntryAccount } from "@sdk/client.ts";
import { price1e8ToUsd } from "@sdk/math.ts";

interface MiniCurveSvgProps {
  entries: EntryAccount[];
  liveMarkUsd: number | null;
  settledPriceUsd: number | null;
  sigmaBps: number;
  compact?: boolean;
}

/**
 * Renders a smooth, borderless Gaussian-smoothed density curve of pool entries
 * alongside the amber live price line or black Pyth oracle print line.
 */
export function MiniCurveSvg({
  entries,
  liveMarkUsd,
  settledPriceUsd,
  sigmaBps,
  compact = false,
}: MiniCurveSvgProps) {
  const height = compact ? 52 : 92;
  const width = 480;

  const geometry = useMemo(() => {
    const prices = entries.map((e) => ({
      price: Number(price1e8ToUsd(e.targetPrice)),
      weight: Math.max(1, Number(e.stake) / 1_000_000),
    }));

    const anchor =
      settledPriceUsd ??
      (prices.length > 0
        ? prices.reduce((s, p) => s + p.price * p.weight, 0) /
          prices.reduce((s, p) => s + p.weight, 0)
        : liveMarkUsd ?? 68);

    const sigmaFrac = Math.max(0.015, sigmaBps / 10_000);
    const baseSpread = Math.max(anchor * sigmaFrac * 2.4, 2);

    const allVals = [
      ...prices.map((p) => p.price),
      ...(liveMarkUsd ? [liveMarkUsd] : []),
      ...(settledPriceUsd ? [settledPriceUsd] : []),
    ];
    const rawMin = allVals.length > 0 ? Math.min(...allVals) : anchor - baseSpread;
    const rawMax = allVals.length > 0 ? Math.max(...allVals) : anchor + baseSpread;
    const minX = Math.min(rawMin - baseSpread * 0.45, anchor - baseSpread);
    const maxX = Math.max(rawMax + baseSpread * 0.45, anchor + baseSpread);
    const span = Math.max(1, maxX - minX);

    const toX = (val: number) => 12 + ((val - minX) / span) * (width - 24);

    // Kernel density curve
    const bw = Math.max(anchor * sigmaFrac * 0.55, span * 0.11);
    const kernels =
      prices.length > 0 ? prices : [{ price: anchor, weight: 1 }];
    const samples = 56;
    const pts: Array<{ x: number; y: number }> = [];
    let maxDensity = 0;
    const rawDensities: number[] = [];

    for (let i = 0; i <= samples; i += 1) {
      const px = minX + (i / samples) * span;
      let d = 0;
      for (const k of kernels) {
        const z = (px - k.price) / bw;
        d += k.weight * Math.exp(-0.5 * z * z);
      }
      rawDensities.push(d);
      if (d > maxDensity) maxDensity = d;
    }

    const baseY = height - 8;
    const peakH = height - 22;
    let peakX = toX(anchor);
    let peakY = baseY - peakH * 0.8;
    let bestD = -1;

    for (let i = 0; i <= samples; i += 1) {
      const x = 12 + (i / samples) * (width - 24);
      const norm = maxDensity > 0 ? rawDensities[i]! / maxDensity : 0;
      const y = baseY - norm * peakH;
      pts.push({ x, y });
      if (rawDensities[i]! > bestD) {
        bestD = rawDensities[i]!;
        peakX = x;
        peakY = y;
      }
    }

    const linePath = pts
      .map((p, idx) => `${idx === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
      .join(" ");
    const areaPath = `${linePath} L ${(width - 12).toFixed(1)} ${baseY + 4} L 12 ${baseY + 4} Z`;

    return {
      linePath,
      areaPath,
      baseY,
      peakX,
      peakY,
      liveX: liveMarkUsd ? Math.max(14, Math.min(width - 14, toX(liveMarkUsd))) : null,
      settledX: settledPriceUsd
        ? Math.max(14, Math.min(width - 14, toX(settledPriceUsd)))
        : null,
      hasEntries: prices.length > 0,
    };
  }, [entries, liveMarkUsd, settledPriceUsd, sigmaBps, height]);

  const isSettled = settledPriceUsd !== null;
  const strokeColor = !geometry.hasEntries
    ? "#CBD5E1"
    : isSettled
      ? "#6B7280"
      : "#059669";
  const gradId = `mini-grad-${isSettled ? "s" : geometry.hasEntries ? "a" : "e"}-${sigmaBps}-${entries.length}`;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="w-full"
      style={{ height }}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop
            offset="0%"
            stopColor={strokeColor}
            stopOpacity={geometry.hasEntries ? (isSettled ? 0.16 : 0.22) : 0.08}
          />
          <stop offset="100%" stopColor={strokeColor} stopOpacity="0.01" />
        </linearGradient>
      </defs>

      <path d={geometry.areaPath} fill={`url(#${gradId})`} />
      <path
        d={geometry.linePath}
        fill="none"
        stroke={strokeColor}
        strokeWidth={compact ? 1.8 : 2}
        strokeDasharray={geometry.hasEntries ? undefined : "5 5"}
      />

      {!isSettled && geometry.liveX !== null && (
        <line
          x1={geometry.liveX}
          y1={8}
          x2={geometry.liveX}
          y2={geometry.baseY + 4}
          stroke="#D97706"
          strokeWidth="1.5"
          strokeDasharray="4 3"
        />
      )}

      {!isSettled && geometry.hasEntries && (
        <>
          <line
            x1={geometry.peakX}
            y1={geometry.peakY}
            x2={geometry.peakX}
            y2={geometry.baseY + 4}
            stroke="#059669"
            strokeWidth="1.4"
            strokeOpacity="0.65"
          />
          <circle
            cx={geometry.peakX}
            cy={geometry.peakY}
            r={compact ? 3.5 : 4.5}
            fill="#FFFFFF"
            stroke="#059669"
            strokeWidth="2.2"
          />
        </>
      )}

      {isSettled && geometry.settledX !== null && (
        <>
          <line
            x1={geometry.settledX}
            y1={6}
            x2={geometry.settledX}
            y2={geometry.baseY + 4}
            stroke="#0A0B0D"
            strokeWidth="2"
          />
          <circle cx={geometry.settledX} cy={18} r="4" fill="#0A0B0D" />
        </>
      )}
    </svg>
  );
}
