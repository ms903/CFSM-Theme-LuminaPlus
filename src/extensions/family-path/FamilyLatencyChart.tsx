import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useQuery } from "@tanstack/react-query";
import UplotReact from "uplot-react";
import type uPlot from "uplot";
import { LoaderCircle, RefreshCw } from "lucide-react";
import { usePreferences } from "@/hooks/usePreferences";
import { ChartTooltip } from "@/components/instance/ChartParts";
import {
  buildChartTooltipHooks,
  chartAlpha,
  createTimeAxisFormatter,
  getAxisColors,
  SPARSE_SERIES_POINTS,
  toChartSeconds,
  useResponsiveChartSize,
  type ChartTooltipState,
} from "@/components/instance/chartShared";
import { resolveLossCellSpans } from "@/utils/pingMetrics";
import {
  formatLossPercent,
  getFamilyLatencyHistory,
  lossCanvasColor,
  type IpFamily,
  type LatencyHistoryPoint,
} from "./api";
import { ft, useFamilyI18n } from "./i18n";

const Y_AXIS_SIZE = 60;
const CHART_PADDING_LEFT = 2;
const CHART_PADDING_RIGHT = 14;
const STRIP_ROW_HEIGHT = 8;

export interface PreparedLatencyBucket {
  time: number;
  sampleCount: number;
  udpP50: number | null;
  udpP95Peak: number | null;
  udpLossAvg: number | null;
  udpLossMax: number | null;
  icmpSampleCount: number;
  icmpP50: number | null;
  icmpLossAvg: number | null;
  icmpLossMax: number | null;
}

export function buildLatencyChartData(
  rawPoints: LatencyHistoryPoint[],
  bucketMinutes = 10,
): {
  buckets: PreparedLatencyBucket[];
  aligned: uPlot.AlignedData;
  hasSamples: boolean;
  hasIcmp: boolean;
} {
  const stepSec = Math.max(60, bucketMinutes * 60);
  const sorted = rawPoints
    .map((point) => ({
      point,
      time: toChartSeconds(point.bucket_start),
    }))
    .filter(({ time }) => time > 0)
    .sort((a, b) => a.time - b.time);

  const buckets: PreparedLatencyBucket[] = [];
  for (const { point, time } of sorted) {
    const prev = buckets.at(-1);
    if (prev && time - prev.time > stepSec * 2.2) {
      buckets.push({
        time: prev.time + stepSec,
        sampleCount: 0,
        udpP50: null,
        udpP95Peak: null,
        udpLossAvg: null,
        udpLossMax: null,
        icmpSampleCount: 0,
        icmpP50: null,
        icmpLossAvg: null,
        icmpLossMax: null,
      });
    }
    const hasUdpSample =
      point.sample_count > 0 ||
      point.loss_avg_percent != null ||
      point.loss_max_percent != null ||
      point.rtt_median_avg_ms != null;
    const hasIcmpSample =
      point.icmp_sample_count > 0 ||
      point.icmp_loss_avg_percent != null ||
      point.icmp_rtt_median_avg_ms != null;

    buckets.push({
      time,
      sampleCount: point.sample_count,
      udpP50: point.rtt_median_avg_ms,
      udpP95Peak: point.rtt_p95_max_ms,
      udpLossAvg: hasUdpSample ? (point.loss_avg_percent ?? point.loss_max_percent ?? null) : null,
      udpLossMax: hasUdpSample ? (point.loss_max_percent ?? point.loss_avg_percent ?? null) : null,
      icmpSampleCount: point.icmp_sample_count,
      icmpP50: point.icmp_rtt_median_avg_ms,
      icmpLossAvg: hasIcmpSample
        ? (point.icmp_loss_avg_percent ?? point.icmp_loss_max_percent ?? null)
        : null,
      icmpLossMax: hasIcmpSample
        ? (point.icmp_loss_max_percent ?? point.icmp_loss_avg_percent ?? null)
        : null,
    });
  }

  const aligned: uPlot.AlignedData = [
    buckets.map((b) => b.time),
    buckets.map((b) => b.udpP50),
    buckets.map((b) => b.udpP95Peak),
    buckets.map((b) => b.icmpP50),
  ];

  const hasSamples = buckets.some(
    (b) =>
      b.sampleCount > 0 ||
      b.udpLossAvg != null ||
      b.udpP50 != null ||
      b.icmpSampleCount > 0 ||
      b.icmpP50 != null,
  );
  const hasIcmp = buckets.some(
    (b) => b.icmpSampleCount > 0 || b.icmpP50 != null || b.icmpLossAvg != null,
  );

  return { buckets, aligned, hasSamples, hasIcmp };
}

function DualGradeLossRow({
  label,
  times,
  avgLoss,
  maxLoss,
  xRange,
  width,
  gutter,
  isDark,
}: {
  label: string;
  times: number[];
  avgLoss: Array<number | null>;
  maxLoss: Array<number | null>;
  xRange: [number, number];
  width: number;
  gutter: number;
  isDark: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || width <= 0 || times.length === 0) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(width * dpr));
    canvas.height = Math.round(STRIP_ROW_HEIGHT * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, STRIP_ROW_HEIGHT);

    ctx.beginPath();
    if (typeof ctx.roundRect === "function") {
      ctx.roundRect(0, 0, width, STRIP_ROW_HEIGHT, STRIP_ROW_HEIGHT / 2);
    } else {
      ctx.rect(0, 0, width, STRIP_ROW_HEIGHT);
    }
    ctx.clip();

    ctx.fillStyle = isDark ? "rgba(255, 255, 255, 0.07)" : "rgba(24, 24, 27, 0.07)";
    ctx.fillRect(0, 0, width, STRIP_ROW_HEIGHT);

    const [t0, t1] = xRange;
    const span = t1 - t0;
    if (!(span > 0)) return;
    const toX = (time: number) => ((time - t0) / span) * width;

    const spans = resolveLossCellSpans(times, avgLoss);
    for (let index = 0; index < times.length; index += 1) {
      const mean = avgLoss[index];
      const peak = maxLoss[index] ?? mean;
      const cellSpan = spans[index];
      if (mean == null || !cellSpan) continue;
      const left = Math.max(0, toX(cellSpan[0]));
      const right = Math.min(width, toX(cellSpan[1]));
      const barWidth = Math.max(1.5, right - left);
      if (right <= 0 || left >= width) continue;

      ctx.fillStyle = lossCanvasColor(mean, isDark);
      ctx.fillRect(left, 0, barWidth, STRIP_ROW_HEIGHT);

      if (peak != null && peak > mean + 0.2) {
        ctx.fillStyle = lossCanvasColor(peak, isDark);
        ctx.fillRect(left, 0, barWidth, 2.5);
      }
    }
  }, [avgLoss, isDark, maxLoss, times, width, xRange]);

  const measured = avgLoss.filter((v): v is number => v != null);
  const summary =
    measured.length > 0
      ? `${(measured.reduce((sum, v) => sum + v, 0) / measured.length).toFixed(1)}%`
      : ft("family.tooltipNoSample");

  return (
    <div className="ping-loss-row family-loss-strip-row">
      <span className="ping-loss-label family-loss-strip-label" style={{ width: gutter }}>
        {label}
      </span>
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={`${label}: ${summary}`}
        style={{ width, height: STRIP_ROW_HEIGHT }}
      />
    </div>
  );
}

type SeriesKey = "udpP50" | "udpP95Peak" | "icmpP50";

export function FamilyLatencyChart({
  id,
  family,
  base,
  visible,
  now,
}: {
  id: string;
  family: IpFamily;
  base: string;
  visible: boolean;
  now: number;
}) {
  useFamilyI18n();
  const { resolvedAppearance } = usePreferences();
  const isDark = resolvedAppearance === "dark";
  const { w, h, ref } = useResponsiveChartSize("wide");
  const [hours, setHours] = useState<24 | 168>(24);
  const [hidden, setHidden] = useState<Set<SeriesKey>>(new Set());
  const [cursorLeft, setCursorLeft] = useState<number | null>(null);
  const [tooltip, setTooltip] = useState<ChartTooltipState>({
    show: false,
    left: 0,
    top: 0,
    time: "",
    rows: [],
  });

  // Strict D1 Free quota protection: 5m staleTime, no window-focus refetch, no polling.
  const query = useQuery({
    queryKey: ["family-latency-history", base, id, family, hours],
    queryFn: ({ signal }) => getFamilyLatencyHistory(id, family, hours, { base, signal }),
    enabled: visible,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    refetchInterval: false,
  });

  const bucketMinutes = query.data?.bucket_minutes ?? (hours === 24 ? 10 : 60);
  const bundle = useMemo(
    () => buildLatencyChartData(query.data?.points ?? [], bucketMinutes),
    [query.data?.points, bucketMinutes],
  );

  const alignedRef = useRef<uPlot.AlignedData>(bundle.aligned);
  alignedRef.current = bundle.aligned;
  const bucketsRef = useRef<PreparedLatencyBucket[]>(bundle.buckets);
  bucketsRef.current = bundle.buckets;

  const endSec = useMemo(() => {
    const lastBucket = bundle.buckets.at(-1)?.time;
    const anchorMs = query.dataUpdatedAt || now;
    return Math.max(lastBucket ?? 0, Math.floor(anchorMs / 1000));
  }, [bundle.buckets, query.dataUpdatedAt, now]);

  const xRange = useMemo<[number, number]>(
    () => [endSec - hours * 3600, endSec],
    [endSec, hours],
  );

  const seriesPalette = useMemo(
    () => ({
      udpP50: isDark ? "#539bf5" : "#2f6fed",
      udpP95Peak: isDark ? "#fbbf24" : "#d97706",
      icmpP50: isDark ? "#b083f0" : "#7c3aed",
    }),
    [isDark],
  );

  const yRange = useMemo<[number, number]>(() => {
    let max = 0;
    for (const bucket of bundle.buckets) {
      if (!hidden.has("udpP50") && bucket.udpP50 != null && bucket.udpP50 > max) {
        max = bucket.udpP50;
      }
      if (!hidden.has("udpP95Peak") && bucket.udpP95Peak != null && bucket.udpP95Peak > max) {
        max = bucket.udpP95Peak;
      }
      if (!hidden.has("icmpP50") && bucket.icmpP50 != null && bucket.icmpP50 > max) {
        max = bucket.icmpP50;
      }
    }
    if (max <= 0) return [0, 100];
    return [0, Math.ceil(max * 1.15 + 4)];
  }, [bundle.buckets, hidden]);

  const options = useMemo<uPlot.Options>(() => {
    const axis = getAxisColors(isDark);
    const hooks = buildChartTooltipHooks({
      dataRef: alignedRef,
      rangeHours: hours,
      estimatedWidth: 248,
      setTooltip,
      buildRows: (idx) => {
        const b = bucketsRef.current[idx];
        if (!b) return [];
        const rows: ChartTooltipState["rows"] = [];
        const fullUdpLoss = b.udpLossAvg != null && b.udpLossAvg >= 100;

        if (!hidden.has("udpP50")) {
          rows.push({
            label: ft("family.seriesUdpP50"),
            color: seriesPalette.udpP50,
            value:
              b.udpP50 != null
                ? `${b.udpP50.toFixed(1)} ms`
                : fullUdpLoss
                  ? ft("family.tooltipNoReply")
                  : "—",
          });
        }
        if (!hidden.has("udpP95Peak")) {
          rows.push({
            label: ft("family.seriesMinuteP95Peak"),
            color: seriesPalette.udpP95Peak,
            value: b.udpP95Peak != null ? `${b.udpP95Peak.toFixed(1)} ms` : "—",
          });
        }
        if (b.udpLossAvg != null) {
          const avgTxt = formatLossPercent(b.udpLossAvg);
          const maxTxt = b.udpLossMax != null ? formatLossPercent(b.udpLossMax) : avgTxt;
          rows.push({
            label: ft("family.tooltipUdpLoss"),
            color: lossCanvasColor(b.udpLossMax ?? b.udpLossAvg, isDark),
            value:
              b.udpLossMax != null && b.udpLossMax > b.udpLossAvg + 0.2
                ? ft("family.tooltipLossPair", { avg: avgTxt, max: maxTxt })
                : avgTxt,
          });
        }
        if (!hidden.has("icmpP50") && (b.icmpSampleCount > 0 || b.icmpP50 != null || b.icmpLossAvg != null)) {
          const icmpLossTxt =
            b.icmpLossAvg != null && b.icmpLossAvg > 0
              ? ` · ${formatLossPercent(b.icmpLossAvg)}`
              : b.icmpLossAvg === 0
                ? " · 0%"
                : "";
          rows.push({
            label: ft("family.seriesIcmpP50"),
            color: seriesPalette.icmpP50,
            value:
              b.icmpP50 != null
                ? `${b.icmpP50.toFixed(1)} ms${icmpLossTxt}`
                : b.icmpLossAvg != null && b.icmpLossAvg >= 100
                  ? ft("family.tooltipNoReply")
                  : ft("family.tooltipNoSample"),
          });
        }
        return rows;
      },
    });

    return {
      width: w,
      height: Math.min(h, 260),
      padding: [10, CHART_PADDING_RIGHT, 8, CHART_PADDING_LEFT],
      legend: { show: false },
      select: { show: false, left: 0, top: 0, width: 0, height: 0 },
      cursor: { drag: { x: false, y: false }, points: { size: 5 } },
      scales: {
        x: { time: true, auto: false, range: () => xRange },
        y: { auto: false, range: yRange },
      },
      axes: [
        {
          stroke: axis.text,
          grid: { stroke: axis.grid, width: 1 },
          ticks: { stroke: axis.grid },
          size: 32,
          values: createTimeAxisFormatter(hours),
          space: 76,
        },
        {
          stroke: axis.text,
          grid: { stroke: axis.grid, width: 1 },
          ticks: { stroke: axis.grid },
          size: Y_AXIS_SIZE,
          values: (_self, splits) =>
            splits.map((value) => (value === 0 ? "" : `${Math.round(value)} ms`)),
        },
      ],
      series: [
        { label: "time" },
        {
          label: ft("family.seriesUdpP50"),
          stroke: seriesPalette.udpP50,
          fill: chartAlpha(seriesPalette.udpP50, isDark ? 0.1 : 0.06),
          width: 1.8,
          spanGaps: false,
          show: !hidden.has("udpP50"),
          points: SPARSE_SERIES_POINTS,
        },
        {
          label: ft("family.seriesMinuteP95Peak"),
          stroke: seriesPalette.udpP95Peak,
          width: 1.35,
          dash: [3, 3],
          spanGaps: false,
          show: !hidden.has("udpP95Peak"),
          points: SPARSE_SERIES_POINTS,
        },
        {
          label: ft("family.seriesIcmpP50"),
          stroke: seriesPalette.icmpP50,
          width: 1.6,
          dash: [6, 4],
          spanGaps: true,
          show: !hidden.has("icmpP50"),
          points: { ...SPARSE_SERIES_POINTS, size: 4 },
        },
      ],
      hooks: {
        init: [
          (u) => {
            u.root.setAttribute("role", "img");
            u.root.setAttribute("aria-label", ft("family.latencyChartTitle"));
          },
          hooks.onInit,
        ],
        destroy: [hooks.onDestroy],
        setCursor: [
          hooks.onSetCursor,
          (u) => {
            const left = u.cursor.left;
            const inside = left != null && left >= 0 && u.cursor.idx != null;
            setCursorLeft(inside ? Math.round(left) : null);
          },
        ],
      },
    };
  }, [h, hidden, hours, isDark, seriesPalette, w, xRange, yRange]);

  const toggleSeries = (key: SeriesKey) => {
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const gutter = Y_AXIS_SIZE + CHART_PADDING_LEFT;
  const trackWidth = Math.max(0, w - gutter - CHART_PADDING_RIGHT);
  const times = bundle.aligned[0] as number[];
  const udpAvgLoss = useMemo(() => bundle.buckets.map((b) => b.udpLossAvg), [bundle.buckets]);
  const udpMaxLoss = useMemo(() => bundle.buckets.map((b) => b.udpLossMax), [bundle.buckets]);
  const icmpAvgLoss = useMemo(() => bundle.buckets.map((b) => b.icmpLossAvg), [bundle.buckets]);
  const icmpMaxLoss = useMemo(() => bundle.buckets.map((b) => b.icmpLossMax), [bundle.buckets]);

  const errorStatus =
    query.error instanceof Error && "status" in query.error
      ? (query.error as { status?: number }).status
      : undefined;
  const unsupported = errorStatus === 404;
  const unauthorized = errorStatus === 401;

  if (unsupported) return null;

  const seriesItems: Array<{ key: SeriesKey; label: string; color: string; dashed?: boolean }> = [
    { key: "udpP50", label: ft("family.seriesUdpP50"), color: seriesPalette.udpP50 },
    {
      key: "udpP95Peak",
      label: ft("family.seriesMinuteP95Peak"),
      color: seriesPalette.udpP95Peak,
      dashed: true,
    },
    ...(bundle.hasIcmp
      ? [
          {
            key: "icmpP50" as const,
            label: ft("family.seriesIcmpP50"),
            color: seriesPalette.icmpP50,
            dashed: true,
          },
        ]
      : []),
  ];

  return (
    <section className="family-subchart" aria-label={ft("family.latencyChartTitle")}>
      <div className="family-subchart-head">
        <div className="family-subchart-title">
          <h3>{ft("family.latencyChartTitle")}</h3>
          <span>{ft("family.latencyChartSub", { bucket: bucketMinutes })}</span>
        </div>
        <div className="family-subchart-actions">
          <div className="instance-segmented" aria-label={ft("family.latencyChartTitle")}>
            {([24, 168] as const).map((n) => (
              <button
                key={n}
                type="button"
                aria-pressed={hours === n}
                data-active={hours === n}
                onClick={() => setHours(n)}
              >
                {n === 24 ? ft("family.hours", { n: 24 }) : ft("family.days", { n: 7 })}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="instance-toggle-button"
            onClick={() => void query.refetch()}
            disabled={query.isFetching}
            aria-busy={query.isFetching}
          >
            <RefreshCw size={13} className={query.isFetching ? "family-spin" : undefined} aria-hidden />
            {ft(query.isFetching ? "family.refreshing" : "family.refresh")}
          </button>
        </div>
      </div>

      {query.isError ? (
        <div className="family-history-notice" role={unauthorized ? "status" : "alert"}>
          <span>{ft(unauthorized ? "family.latencyAuthRequired" : "family.latencyError")}</span>
          {unauthorized && hours !== 24 ? (
            <button
              type="button"
              className="control-button family-test"
              onClick={() => setHours(24)}
            >
              {ft("family.backTo24h")}
            </button>
          ) : (
            <button
              type="button"
              className="control-button family-test"
              onClick={() => void query.refetch()}
            >
              <RefreshCw size={13} aria-hidden />
              {ft("family.retry")}
            </button>
          )}
        </div>
      ) : query.isPending ? (
        <div className="family-history-notice">
          <LoaderCircle size={16} className="family-spin" aria-hidden />
          <span>{ft("family.loading")}</span>
        </div>
      ) : !bundle.hasSamples ? (
        <div ref={ref} className="family-history-notice">
          {ft("family.latencyEmpty")}
        </div>
      ) : (
        <>
          <div className="family-series-bar">
            <div className="instance-ping-tasks">
              {seriesItems.map((item) => {
                const active = !hidden.has(item.key);
                return (
                  <button
                    key={item.key}
                    type="button"
                    className="instance-ping-task family-series-pill"
                    data-visible={active ? "true" : "false"}
                    aria-pressed={active}
                    onClick={() => toggleSeries(item.key)}
                    style={{ borderColor: active ? item.color : "var(--border-subtle)" }}
                  >
                    <span
                      className={`family-series-swatch${item.dashed ? " is-dashed" : ""}`}
                      style={{ "--swatch-color": item.color } as CSSProperties}
                      aria-hidden
                    />
                    <span className="instance-ping-task-name">{item.label}</span>
                  </button>
                );
              })}
            </div>
            <span className="family-strip-caption">{ft("family.lossStripLegend")}</span>
          </div>

          {trackWidth > 0 && times.length > 0 && (
            <div className="ping-loss-strip family-loss-strip" style={{ width: w }}>
              {cursorLeft != null && cursorLeft <= trackWidth && (
                <div
                  className="ping-loss-cursor"
                  style={{ left: gutter + cursorLeft }}
                  aria-hidden
                />
              )}
              <DualGradeLossRow
                label={ft("family.stripUdpLoss")}
                times={times}
                avgLoss={udpAvgLoss}
                maxLoss={udpMaxLoss}
                xRange={xRange}
                width={trackWidth}
                gutter={gutter}
                isDark={isDark}
              />
              {bundle.hasIcmp && (
                <DualGradeLossRow
                  label={ft("family.stripIcmpLoss")}
                  times={times}
                  avgLoss={icmpAvgLoss}
                  maxLoss={icmpMaxLoss}
                  xRange={xRange}
                  width={trackWidth}
                  gutter={gutter}
                  isDark={isDark}
                />
              )}
            </div>
          )}

          <div ref={ref} className="family-chart instance-uplot-wrap is-large">
            <UplotReact key={`${id}:${family}:${hours}:${isDark ? "d" : "l"}`} options={options} data={bundle.aligned} />
            <ChartTooltip tooltip={tooltip} />
          </div>
        </>
      )}
    </section>
  );
}
