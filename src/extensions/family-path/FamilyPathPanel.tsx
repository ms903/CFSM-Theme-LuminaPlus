import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import UplotReact from "uplot-react";
import type uPlot from "uplot";
import { LoaderCircle, RefreshCw } from "lucide-react";
import { useNodeMeta } from "@/hooks/useNode";
import { usePreferences } from "@/hooks/usePreferences";
import { useMetricColorsVersion } from "@/hooks/useMetricColors";
import { safeCanvasColor } from "@/components/node/CanvasStrip";
import { InstancePanel } from "@/components/instance/InstancePanel";
import { ChartTooltip } from "@/components/instance/ChartParts";
import {
  buildChartTooltipHooks,
  createTimeAxisFormatter,
  getAxisColors,
  SPARSE_SERIES_POINTS,
  useResponsiveChartSize,
  type ChartTooltipState,
} from "@/components/instance/chartShared";
import {
  formatBytesCompact,
  formatMbps,
  formatRetransmitRate,
  formatScheduleWindow,
  getFamilyHistory,
  HOME_BANDWIDTH_SERIES,
  ICMP_FRESHNESS_MAX_SKEW_MS,
  icmpDivergenceMs,
  isPathActive,
  pathChartPoints,
  pathKey,
  probeProtocolLabel,
  type BandwidthDetails,
  type FamilyPath,
  type IpFamily,
  type PathPoint,
  type TimedDirection,
} from "./api";
import { ft, useFamilyI18n } from "./i18n";
import { useServerPaths } from "./FamilyPathProvider";
import {
  availableFamilies,
  bandwidthOld,
  FamilyLossPill,
  familyLabel,
  FamilyTestButton,
  fullTime,
  relativeTime,
  taskLabel,
} from "./FamilyPathSummary";
import { FamilyLatencyChart } from "./FamilyLatencyChart";

const EMPTY: PathPoint[] = [];
type BandwidthSeriesField = (typeof HOME_BANDWIDTH_SERIES)[number]["field"];

export function directionQualityTooltip(dir: TimedDirection | null | undefined): string | undefined {
  if (!dir) return undefined;
  const retrans = dir.retransmits != null ? dir.retransmits.toLocaleString() : "—";
  const bytes = formatBytesCompact(dir.sent_bytes);
  const mss =
    dir.mss_bytes != null
      ? `${dir.mss_bytes} B${dir.mss_source ? ` (${dir.mss_source})` : ""}`
      : "—";
  return ft("family.retransmitDetailTip", { retrans, bytes, mss });
}

export function formatIcmpSnapshot(details: BandwidthDetails | null | undefined): string {
  const icmp = details?.icmp;
  if (!icmp || !(icmp.sent > 0)) return "—";
  const lost = Math.max(0, icmp.sent - icmp.received);
  const lossPct = ((lost * 100) / icmp.sent).toFixed(1);
  const rtt = icmp.rtt_median_ms ?? icmp.rtt_avg_ms;
  return `${lossPct}% (${lost}/${icmp.sent})${rtt != null ? ` · ${rtt.toFixed(1)} ms` : ""}`;
}

export function formatRecordRetransmits(details: BandwidthDetails | null | undefined): string {
  if (!details) return "—";
  const s = details.vps_to_home_single?.retransmit_rate_pct;
  const m = details.vps_to_home?.retransmit_rate_pct;
  const u = details.home_to_vps?.retransmit_rate_pct;
  if (details.version === 2 || s != null || m != null || u != null) {
    return `${ft("family.singleShort")} ${formatRetransmitRate(s)} · ${ft("family.multiShort")} ${formatRetransmitRate(m)} · ↑ ${formatRetransmitRate(u)}`;
  }
  const downRaw = details.vps_to_home?.retransmits;
  const upRaw = details.home_to_vps?.retransmits;
  if (downRaw != null || upRaw != null) {
    return `—（↓ ${downRaw?.toLocaleString() ?? "—"} · ↑ ${upRaw?.toLocaleString() ?? "—"}）`;
  }
  return "—";
}

function formatDurationFooter(details: BandwidthDetails | null | undefined): string | null {
  if (!details) return null;
  const warmup = details.warmup_seconds ?? 2;
  if (details.version === 2 || details.vps_to_home_single) {
    return ft("family.durationV2", {
      single: (details.vps_to_home_single?.seconds ?? 6).toFixed(0),
      streams: details.multi_streams ?? 4,
      multi: (details.vps_to_home?.seconds ?? 10).toFixed(0),
      up: (details.home_to_vps?.seconds ?? 5).toFixed(0),
      warmup,
    });
  }
  if (details.vps_to_home && details.home_to_vps) {
    return ft("family.durationLegacy", {
      down: details.vps_to_home.seconds.toFixed(1),
      up: details.home_to_vps.seconds.toFixed(1),
      warmup,
    });
  }
  if (details.duration_seconds != null) {
    return `${details.duration_seconds}s`;
  }
  return null;
}

function formatDetailP50(path: FamilyPath | undefined): string {
  if (!path || path.latency_status === "waiting" || !path.latency_at) return ft("family.waiting");
  if (path.rtt_median_ms != null) return `${path.rtt_median_ms.toFixed(1)} ms`;
  if (path.latency_status !== "ok" || (path.loss_percent != null && path.loss_percent >= 100)) {
    return ft("family.unreachable");
  }
  return "—";
}

export function FamilyPathPanel({ id }: { id: string }) {
  useFamilyI18n();
  const { paths, site, now, visible, errors, notices, pending } = useServerPaths(id);
  const meta = useNodeMeta(id);
  const [search, setSearch] = useSearchParams();
  const families = availableFamilies(paths, meta);
  const requested = search.get("family") as IpFamily;
  const family = families.includes(requested) ? requested : (families[0] ?? "ipv4");
  const [hours, setHours] = useState<24 | 168 | 720>(168);

  const path = paths.find((p) => p.family === family);
  const resultKey =
    path && !isPathActive(path)
      ? `${path.bandwidth_status}:${path.bandwidth_at}:${path.bandwidth_started_at}`
      : "active";

  const panelEnabled =
    visible &&
    Boolean(
      site &&
        !site.unsupported &&
        families.length &&
        meta?.name.trim().toLowerCase() !== "home server",
    );

  const history = useQuery({
    queryKey: ["family-history", site?.base, id, family, hours, resultKey],
    queryFn: ({ signal }) => getFamilyHistory(id, family, hours, { base: site?.base, signal }),
    enabled: panelEnabled,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
  });

  const deepLink = search.get("section") === "home-path";
  const hasSite = Boolean(site);
  useEffect(() => {
    if (!deepLink || !hasSite || !families.length) return;
    const frame = requestAnimationFrame(() =>
      document.getElementById("home-path")?.scrollIntoView?.({ block: "start" }),
    );
    return () => cancelAnimationFrame(frame);
  }, [deepLink, id, hasSite, families.length]);

  if (
    !site ||
    site.unsupported ||
    !families.length ||
    meta?.name.trim().toLowerCase() === "home server"
  ) {
    return null;
  }

  const actionKey = pathKey(site.base, id, family);
  const actionError = errors[actionKey];
  const actionNotice = notices[actionKey];
  const submitting = pending.has(actionKey);
  const old = path && bandwidthOld(path, now, site.bandwidth_interval_hours);
  const latencyOld = Boolean(path && path.latency_at > 0 && now - path.latency_at > 3 * 60_000);
  const icmpOld = Boolean(
    path && path.icmp_at > 0 && now - path.icmp_at > ICMP_FRESHNESS_MAX_SKEW_MS,
  );
  const icmpFreshAgainstUdp = Boolean(
    path &&
      path.icmp_at > 0 &&
      path.latency_at > 0 &&
      Math.abs(path.latency_at - path.icmp_at) <= ICMP_FRESHNESS_MAX_SKEW_MS,
  );
  const points = history.data?.points ?? EMPTY;
  const scheduleWindow = formatScheduleWindow(site.schedule);
  const isV2Site = Boolean(
    site.schedule ||
      paths.some(
        (p) =>
          p.probe_protocol === "udp-echo" ||
          p.vps_to_home_single_mbps != null ||
          p.bandwidth_details?.version === 2,
      ),
  );
  const protoLabel = probeProtocolLabel(path?.probe_protocol);
  const divergence = icmpDivergenceMs(path);
  const details = path?.bandwidth_details;
  const durationNote = formatDurationFooter(details);

  const selectFamily = (next: IpFamily) =>
    setSearch(
      (prev) => {
        const copy = new URLSearchParams(prev);
        copy.set("family", next);
        copy.set("section", "home-path");
        return copy;
      },
      { replace: true },
    );

  return (
    <InstancePanel
      id="home-path"
      title={ft("family.panel")}
      className="family-panel"
      description={
        isV2Site
          ? ft("family.panelDescV2", { window: scheduleWindow })
          : ft("family.panelDescLegacy", { h: site.bandwidth_interval_hours })
      }
      aside={
        <div className="family-panel-controls">
          <div className="instance-segmented" aria-label={ft("family.title")}>
            {families.map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={family === f}
                data-active={family === f}
                onClick={() => selectFamily(f)}
              >
                {familyLabel(f)}
              </button>
            ))}
          </div>
          <FamilyTestButton id={id} family={family} full />
        </div>
      }
    >
      <div className="family-detail-status" aria-live="polite">
        <span className={path?.bandwidth_status === "error" ? "family-error" : ""}>
          {(submitting || (path && isPathActive(path))) && (
            <LoaderCircle size={14} className="family-spin" aria-hidden />
          )}
          {submitting ? ft("family.submitting") : taskLabel(path, now)}
          {actionNotice && <em className="family-status-pill">{actionNotice}</em>}
        </span>
        <span className="family-address">
          <span className="family-proto-chip" data-proto={path?.probe_protocol ?? "quic"}>
            {protoLabel}
          </span>
          <span>
            {familyLabel(family)}
            {path?.ip_address ? ` · ${path.ip_address}` : ""}
          </span>
        </span>
      </div>

      {(site.error || actionError) && (
        <p className="family-error" role="alert">
          {actionError || ft("family.dataError")}
        </p>
      )}

      {/* Overview 4-Card Bento Grid */}
      <div className="family-overview-grid">
        {/* Group 1: Live UDP Probe */}
        <article className="family-overview-card">
          <header className="family-overview-head">
            <span className="family-overview-title">{ft("family.groupUdp")}</span>
            <span className="family-proto-chip" data-proto={path?.probe_protocol ?? "quic"}>
              {protoLabel}
            </span>
          </header>
          <div className="family-kpi-row is-four">
            <div className={`family-kpi${latencyOld ? " family-warning" : ""}`}>
              <span>{ft("family.p50Rtt")}</span>
              <strong>{formatDetailP50(path)}</strong>
            </div>
            <div className="family-kpi">
              <span>{ft("family.p95Rtt")}</span>
              <strong>
                {path?.rtt_p95_ms != null ? `${path.rtt_p95_ms.toFixed(1)} ms` : "—"}
              </strong>
            </div>
            <div className="family-kpi">
              <span>{ft("family.loss")}</span>
              <strong>
                {path?.loss_percent != null ? (
                  <FamilyLossPill loss={path.loss_percent} />
                ) : (
                  "—"
                )}
              </strong>
            </div>
            <div className="family-kpi">
              <span>{ft("family.jitter")}</span>
              <strong>{path?.jitter_ms != null ? `${path.jitter_ms.toFixed(1)} ms` : "—"}</strong>
            </div>
          </div>
          <footer className="family-overview-foot" title={fullTime(path?.latency_at ?? 0)}>
            <span>
              {ft("family.latencyUpdated")} · {relativeTime(path?.latency_at ?? 0, now)}
              {latencyOld ? ` · ${ft("family.stale")}` : ""}
            </span>
            {path?.latency_error && <span className="family-error">{path.latency_error}</span>}
          </footer>
        </article>

        {/* Group 2: 5-Minute ICMP Baseline */}
        <article className="family-overview-card">
          <header className="family-overview-head">
            <span className="family-overview-title">{ft("family.groupIcmp")}</span>
            <span
              className={`family-overview-meta${icmpOld ? " family-warning" : ""}`}
              title={fullTime(path?.icmp_at ?? 0)}
            >
              {path?.icmp_at
                ? `${relativeTime(path.icmp_at, now)}${icmpOld ? ` · ${ft("family.stale")}` : ""}`
                : ft("family.icmpPending")}
            </span>
          </header>
          <div className="family-kpi-row is-two">
            <div className="family-kpi">
              <span>{ft("family.icmpP50")}</span>
              <strong>
                {path?.icmp_rtt_median_ms != null
                  ? `${path.icmp_rtt_median_ms.toFixed(1)} ms`
                  : "—"}
              </strong>
              {path?.icmp_rtt_p95_ms != null && (
                <small>p95 {path.icmp_rtt_p95_ms.toFixed(1)} ms</small>
              )}
            </div>
            <div className="family-kpi">
              <span>{ft("family.icmpLossShort")}</span>
              <strong>
                {path?.icmp_loss_percent != null ? (
                  <FamilyLossPill loss={path.icmp_loss_percent} />
                ) : (
                  "—"
                )}
              </strong>
            </div>
          </div>
          <footer className="family-overview-foot">
            {divergence != null ? (
              <span
                className={`family-divergence ${
                  Math.abs(divergence) >= 15 ? "is-split" : "is-aligned"
                }`}
              >
                {ft(
                  Math.abs(divergence) >= 15 ? "family.icmpSplitWarn" : "family.icmpAligned",
                  {
                    delta: `${divergence >= 0 ? "+" : ""}${divergence.toFixed(1)}`,
                  },
                )}
              </span>
            ) : icmpFreshAgainstUdp &&
              path?.loss_percent != null &&
              path.loss_percent >= 100 &&
              path.icmp_rtt_median_ms != null ? (
              <span className="family-divergence is-split">
                UDP {ft("family.fullLoss")} · ICMP {path.icmp_rtt_median_ms.toFixed(1)} ms
              </span>
            ) : (
              <span>{ft("family.icmpUpdated")}</span>
            )}
          </footer>
        </article>

        {/* Group 3: Bandwidth (Single-Stream / Multi-Stream / Upload) */}
        <article className="family-overview-card">
          <header className="family-overview-head">
            <span className="family-overview-title">{ft("family.groupBandwidth")}</span>
            <span className="family-window-badge">
              {ft("family.scheduleBadge", { window: scheduleWindow })}
            </span>
          </header>
          <div className="family-kpi-row is-three">
            <div className="family-kpi family-single">
              <span>↓ {ft("family.downSingle")}</span>
              <strong>
                {formatMbps(path?.vps_to_home_single_mbps)} <small>Mbps</small>
              </strong>
            </div>
            <div className="family-kpi family-down">
              <span>
                ↓ {ft("family.downMulti")}
                {details?.multi_streams ? ` (${details.multi_streams}P)` : ""}
              </span>
              <strong>
                {formatMbps(path?.vps_to_home_mbps)} <small>Mbps</small>
              </strong>
            </div>
            <div className="family-kpi family-up">
              <span>↑ {ft("family.up")}</span>
              <strong>
                {formatMbps(path?.home_to_vps_mbps)} <small>Mbps</small>
              </strong>
              <small className="family-uplink-note">{ft("family.uplinkCapHint")}</small>
            </div>
          </div>
          <footer className="family-overview-foot" title={fullTime(path?.bandwidth_at ?? 0)}>
            <span>
              {ft(old ? "family.lastSuccess" : "family.bandwidthUpdated")} ·{" "}
              {relativeTime(path?.bandwidth_at ?? 0, now)}
            </span>
            {path?.bandwidth_status === "error" && path.bandwidth_error && (
              <span className="family-error">{path.bandwidth_error}</span>
            )}
          </footer>
        </article>

        {/* Group 4: Test Quality & Honest Estimated Retransmit Rate */}
        <article className="family-overview-card">
          <header className="family-overview-head">
            <span className="family-overview-title">{ft("family.estRetransmitTitle")}</span>
          </header>
          <div className="family-kpi-row is-four">
            <div
              className="family-kpi"
              title={directionQualityTooltip(details?.vps_to_home_single)}
            >
              <span>↓ {ft("family.downSingleShort")}</span>
              <strong>{formatRetransmitRate(details?.vps_to_home_single?.retransmit_rate_pct)}</strong>
              {details?.vps_to_home_single?.retransmits != null && (
                <small>{details.vps_to_home_single.retransmits.toLocaleString()} seg</small>
              )}
            </div>
            <div className="family-kpi" title={directionQualityTooltip(details?.vps_to_home)}>
              <span>↓ {ft("family.downMultiShort")}</span>
              <strong>{formatRetransmitRate(details?.vps_to_home?.retransmit_rate_pct)}</strong>
              {details?.vps_to_home?.retransmits != null && (
                <small>{details.vps_to_home.retransmits.toLocaleString()} seg</small>
              )}
            </div>
            <div className="family-kpi" title={directionQualityTooltip(details?.home_to_vps)}>
              <span>↑ {ft("family.up")}</span>
              <strong>{formatRetransmitRate(details?.home_to_vps?.retransmit_rate_pct)}</strong>
              {details?.home_to_vps?.retransmits != null && (
                <small>{details.home_to_vps.retransmits.toLocaleString()} seg</small>
              )}
            </div>
            <div className="family-kpi">
              <span>{ft("family.preTestIcmp")}</span>
              <strong className="is-compact">{formatIcmpSnapshot(details)}</strong>
            </div>
          </div>
          <footer className="family-overview-foot">
            <span>{durationNote ?? ft("family.groupQuality")}</span>
          </footer>
        </article>
      </div>

      {/* 24h / 7d Latency & Packet Loss History Chart */}
      <FamilyLatencyChart
        id={id}
        family={family}
        base={site.base}
        visible={panelEnabled}
        now={now}
      />

      {/* Daily Bandwidth Trend Chart */}
      <section className="family-subchart" aria-label={ft("family.bandwidthChartTitle")}>
        <div className="family-subchart-head">
          <div className="family-subchart-title">
            <h3>{ft("family.bandwidthChartTitle")}</h3>
            <span>Mbps · {ft("family.scheduleBadge", { window: scheduleWindow })}</span>
          </div>
          <div className="family-subchart-actions">
            <div className="instance-segmented" aria-label={ft("family.records")}>
              {([24, 168, 720] as const).map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-pressed={hours === n}
                  data-active={hours === n}
                  onClick={() => setHours(n)}
                >
                  {n === 24 ? ft("family.hours", { n: 24 }) : ft("family.days", { n: n / 24 })}
                </button>
              ))}
            </div>
          </div>
        </div>

        {history.isError ? (
          <div className="family-history-notice" role="alert">
            <span>{ft("family.historyError")}</span>
            <button
              type="button"
              className="control-button family-test"
              onClick={() => void history.refetch()}
            >
              <RefreshCw size={13} aria-hidden />
              {ft("family.retry")}
            </button>
          </div>
        ) : history.isPending ? (
          <div className="family-history-notice">
            <LoaderCircle size={16} className="family-spin" aria-hidden />
            <span>{ft("family.loading")}</span>
          </div>
        ) : (
          <BandwidthChart
            key={`${id}:${family}:${hours}`}
            points={points}
            hours={hours}
            intervalHours={site.bandwidth_interval_hours}
            end={history.dataUpdatedAt || now}
          />
        )}
      </section>

      {/* Recent Test Records Table (v2 + Legacy v1 Compatible) */}
      <details className="family-records">
        <summary>
          {ft("family.records")} <span>{points.length}</span>
        </summary>
        <div className="family-records-scroll">
          <table>
            <thead>
              <tr>
                <th>{ft("family.time")}</th>
                <th>{ft("family.result")}</th>
                <th>↓ {ft("family.downSingleShort")} · Mbps</th>
                <th>↓ {ft("family.downMultiShort")} · Mbps</th>
                <th>↑ {ft("family.up")} · Mbps</th>
                <th>{ft("family.estRetransmitShort")}</th>
                <th>{ft("family.icmpLossShort")}</th>
                <th>{ft("family.reason")}</th>
              </tr>
            </thead>
            <tbody>
              {[...points]
                .sort((a, b) => b.observed_at - a.observed_at)
                .slice(0, 30)
                .map((point) => {
                  const rowDetails = point.bandwidth_details;
                  const rowTip = [
                    directionQualityTooltip(rowDetails?.vps_to_home_single),
                    directionQualityTooltip(rowDetails?.vps_to_home),
                    directionQualityTooltip(rowDetails?.home_to_vps),
                  ]
                    .filter(Boolean)
                    .join("\n");
                  const sourceBadge =
                    point.source === "manual"
                      ? ft("family.sourceManual")
                      : point.source === "auto"
                        ? ft("family.sourceAuto")
                        : null;
                  return (
                    <tr key={`${point.observed_at}-${point.slot_id ?? ""}`}>
                      <td>
                        <span>{fullTime(point.observed_at)}</span>
                        {sourceBadge && <em className="family-source-tag">{sourceBadge}</em>}
                      </td>
                      <td className={point.status === "ok" ? "" : "family-error"}>
                        {ft(point.status === "ok" ? "family.complete" : "family.failed")}
                      </td>
                      <td>
                        {point.status === "ok" && point.vps_to_home_single_mbps != null
                          ? point.vps_to_home_single_mbps.toFixed(2)
                          : "—"}
                      </td>
                      <td>
                        {point.status === "ok" && point.vps_to_home_mbps != null
                          ? point.vps_to_home_mbps.toFixed(2)
                          : "—"}
                      </td>
                      <td>
                        {point.status === "ok" && point.home_to_vps_mbps != null
                          ? point.home_to_vps_mbps.toFixed(2)
                          : "—"}
                      </td>
                      <td title={rowTip || undefined}>{formatRecordRetransmits(rowDetails)}</td>
                      <td>{formatIcmpSnapshot(rowDetails)}</td>
                      <td>{point.error || formatDurationFooter(rowDetails) || "—"}</td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>
        {!points.length && <p className="family-history-notice">{ft("family.noHistory")}</p>}
      </details>
    </InstancePanel>
  );
}

function BandwidthChart({
  points,
  hours,
  intervalHours,
  end,
}: {
  points: PathPoint[];
  hours: number;
  intervalHours: number;
  end: number;
}) {
  useFamilyI18n();
  const { resolvedAppearance } = usePreferences();
  const isDark = resolvedAppearance === "dark";
  const colorVersion = useMetricColorsVersion();
  const { w, h, ref } = useResponsiveChartSize("wide");
  const [hidden, setHidden] = useState<Set<BandwidthSeriesField>>(new Set());

  const chartPoints = useMemo(
    () => pathChartPoints(points, intervalHours),
    [points, intervalHours],
  );
  const data = useMemo<uPlot.AlignedData>(
    () => [
      chartPoints.map((p) => p.observed_at / 1000),
      ...HOME_BANDWIDTH_SERIES.map(({ field }) => chartPoints.map((p) => p[field])),
    ],
    [chartPoints],
  );
  const dataRef = useRef(data);
  dataRef.current = data;

  const [tooltip, setTooltip] = useState<ChartTooltipState>({
    show: false,
    left: 0,
    top: 0,
    time: "",
    rows: [],
  });

  const colors = useMemo(() => {
    void colorVersion;
    return [
      isDark ? "#38bdf8" : "#0284c7",
      safeCanvasColor("var(--traffic-down)"),
      safeCanvasColor("var(--traffic-up)"),
    ];
  }, [colorVersion, isDark]);

  const options = useMemo<uPlot.Options>(() => {
    const axis = getAxisColors(isDark);
    const hooks = buildChartTooltipHooks({
      dataRef,
      rangeHours: hours,
      estimatedWidth: 248,
      setTooltip,
      buildRows: (idx) =>
        HOME_BANDWIDTH_SERIES.map((series, n) => ({
          series,
          color: colors[n]!,
          raw: dataRef.current[n + 1]?.[idx],
        }))
          .filter(({ series }) => !hidden.has(series.field))
          .map(({ series, color, raw }) => ({
            label: `${series.arrow} ${ft(series.labelKey)}`,
            color,
            value:
              raw == null || !Number.isFinite(raw)
                ? ft("family.gap")
                : `${raw.toFixed(2)} Mbps`,
          })),
    });

    return {
      width: w,
      height: Math.min(h, 250),
      padding: [12, 14, 0, 2],
      legend: { show: false },
      select: { show: false, left: 0, top: 0, width: 0, height: 0 },
      cursor: { drag: { x: false, y: false }, points: { size: 5 } },
      scales: {
        x: { time: true, auto: false, range: () => [end / 1000 - hours * 3600, end / 1000] },
        y: { auto: true, range: (_u, _min, max) => [0, Math.max(1, (max || 1) * 1.12)] },
      },
      axes: [
        {
          stroke: axis.text,
          grid: { stroke: axis.grid, width: 1 },
          ticks: { stroke: axis.grid },
          values: createTimeAxisFormatter(hours),
          incrs:
            hours >= 168 ? [86400, 172800, 345600, 604800, 1209600, 2592000] : undefined,
          space: 80,
          size: 32,
        },
        {
          stroke: axis.text,
          grid: { stroke: axis.grid, width: 1 },
          ticks: { stroke: axis.grid },
          size: 60,
        },
      ],
      series: [
        {},
        ...HOME_BANDWIDTH_SERIES.map((series, n) => ({
          label: `${series.arrow} ${ft(series.labelKey)}`,
          stroke: colors[n]!,
          width: series.field === "vps_to_home_single_mbps" ? 1.75 : 1.5,
          dash: series.field === "vps_to_home_single_mbps" ? undefined : undefined,
          spanGaps: false,
          show: !hidden.has(series.field),
          points: { ...SPARSE_SERIES_POINTS, size: 4 },
        })),
      ],
      hooks: {
        init: [hooks.onInit],
        destroy: [hooks.onDestroy],
        setCursor: [hooks.onSetCursor],
      },
    };
  }, [w, h, isDark, colors, hidden, hours, end]);

  const toggleSeries = (field: BandwidthSeriesField) => {
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(field)) next.delete(field);
      else next.add(field);
      return next;
    });
  };

  const successful = points.some(
    (p) =>
      p.status === "ok" &&
      (p.vps_to_home_single_mbps != null ||
        p.vps_to_home_mbps != null ||
        p.home_to_vps_mbps != null),
  );

  return (
    <div className="family-history">
      <div className="family-series-bar">
        <div className="instance-ping-tasks">
          {HOME_BANDWIDTH_SERIES.map((series, n) => {
            const active = !hidden.has(series.field);
            const color = colors[n]!;
            return (
              <button
                key={series.field}
                type="button"
                className="instance-ping-task family-series-pill"
                data-visible={active ? "true" : "false"}
                aria-pressed={active}
                onClick={() => toggleSeries(series.field)}
                style={{ borderColor: active ? color : "var(--border-subtle)" }}
              >
                <span
                  className="family-series-swatch"
                  style={{ "--swatch-color": color } as CSSProperties}
                  aria-hidden
                />
                <span className="instance-ping-task-name">
                  {series.arrow} {ft(series.labelKey)}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div ref={ref} className="family-chart instance-uplot-wrap is-large">
        {successful ? (
          <>
            <UplotReact options={options} data={data} />
            <ChartTooltip tooltip={tooltip} />
          </>
        ) : (
          <p className="family-history-notice">
            {ft(points.length ? "family.noSuccess" : "family.noHistory")}
          </p>
        )}
      </div>
    </div>
  );
}
