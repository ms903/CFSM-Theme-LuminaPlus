import { Link } from "react-router-dom";
import { LoaderCircle } from "lucide-react";
import { useNodeMeta } from "@/hooks/useNode";
import {
  formatLossPercent,
  formatMbps,
  formatRetransmitRate,
  IP_FAMILIES,
  isPathActive,
  lossSeverity,
  pathChartPoints,
  pathKey,
  probeProtocolLabel,
  type BandwidthDetails,
  type FamilyPath,
  type IpFamily,
  type PathPoint,
} from "./api";
import { ft, getFamilyLocale, useFamilyI18n } from "./i18n";
import { useServerPaths } from "./FamilyPathProvider";
import "./family-path.css";

export function relativeTime(timestamp: number, now: number): string {
  if (!timestamp) return ft("family.waiting");
  const minutes = Math.max(0, Math.floor((now - timestamp) / 60_000));
  if (minutes < 1) return ft("family.justNow");
  if (minutes < 60) return ft("family.minutesAgo", { n: minutes });
  if (minutes < 1440) return ft("family.hoursAgo", { n: Math.floor(minutes / 60) });
  return ft("family.daysAgo", { n: Math.floor(minutes / 1440) });
}

export const fullTime = (timestamp: number): string =>
  timestamp ? new Date(timestamp).toLocaleString(getFamilyLocale()) : ft("family.waiting");

export const familyLabel = (family: IpFamily): "IPv4" | "IPv6" =>
  family === "ipv4" ? "IPv4" : "IPv6";

export function availableFamilies(
  paths: FamilyPath[],
  meta?: { ipv4: string; ipv6: string } | null,
): IpFamily[] {
  return IP_FAMILIES.filter(
    (family) => paths.some((path) => path.family === family) || Boolean(meta?.[family]),
  );
}

/**
 * Formats primary latency text while guaranteeing 100% UDP packet loss is never hidden as "—".
 */
export function latencyText(path?: FamilyPath): string {
  if (!path) return ft("family.waiting");
  if (path.loss_percent != null && path.loss_percent >= 100) {
    return ft("family.fullLoss");
  }
  if (path.latency_status === "waiting" || !path.latency_at) {
    return ft("family.waiting");
  }
  if (path.latency_status !== "ok") {
    if (path.rtt_median_ms == null && path.loss_percent != null && path.loss_percent > 0) {
      return ft("family.lossBadge", { value: formatLossPercent(path.loss_percent) });
    }
    return ft("family.unreachable");
  }
  if (path.rtt_median_ms == null) {
    if (path.loss_percent != null && path.loss_percent > 0) {
      return ft("family.lossBadge", { value: formatLossPercent(path.loss_percent) });
    }
    return ft("family.waiting");
  }
  return `${path.rtt_median_ms.toFixed(0)} ms`;
}

export function bandwidthOld(path: FamilyPath, now: number, interval = 24): boolean {
  const safeHours = interval > 0 ? interval : 24;
  return (
    path.bandwidth_status === "error" ||
    (path.bandwidth_at > 0 && now - path.bandwidth_at > safeHours * 3_600_000 * 2)
  );
}

export function taskLabel(path: FamilyPath | undefined, now: number): string {
  if (path?.bandwidth_status === "queued") return ft("family.queued");
  if (path?.bandwidth_status === "testing") {
    return ft("family.testing", {
      n: Math.max(0, Math.floor((now - path.bandwidth_started_at) / 1000)),
    });
  }
  if (path?.bandwidth_status === "error") return ft("family.failed");
  if (path?.bandwidth_status === "ok") return ft("family.complete");
  return ft("family.waiting");
}

function summarizeRetransmitTooltip(details: BandwidthDetails | null | undefined): string | null {
  if (!details) return null;
  const singleRate = details.vps_to_home_single?.retransmit_rate_pct;
  const multiRate = details.vps_to_home?.retransmit_rate_pct;
  const upRate = details.home_to_vps?.retransmit_rate_pct;
  if (singleRate != null || multiRate != null || upRate != null) {
    return `${ft("family.estRetransmitShort")}: ${ft("family.singleShort")} ${formatRetransmitRate(singleRate)} · ${ft("family.multiShort")} ${formatRetransmitRate(multiRate)} · ↑ ${formatRetransmitRate(upRate)}`;
  }
  if (details.vps_to_home?.retransmits != null || details.home_to_vps?.retransmits != null) {
    return ft("family.retransmitLegacy", {
      down: details.vps_to_home?.retransmits?.toLocaleString() ?? "—",
      up: details.home_to_vps?.retransmits?.toLocaleString() ?? "—",
    });
  }
  return null;
}

export function buildBandwidthTooltip(path?: FamilyPath): string {
  const lines = [ft("family.direction")];
  if (path) {
    if (path.vps_to_home_single_mbps != null) {
      lines.push(`↓ ${ft("family.downSingle")}: ${formatMbps(path.vps_to_home_single_mbps)} Mbps`);
      lines.push(`↓ ${ft("family.downMulti")}: ${formatMbps(path.vps_to_home_mbps)} Mbps`);
    } else {
      lines.push(`↓ ${ft("family.down")}: ${formatMbps(path.vps_to_home_mbps)} Mbps`);
    }
    lines.push(`↑ ${ft("family.up")}: ${formatMbps(path.home_to_vps_mbps)} Mbps`);
    const retrans = summarizeRetransmitTooltip(path.bandwidth_details);
    if (retrans) lines.push(retrans);
  }
  lines.push(`${ft("family.bandwidthUpdated")}: ${fullTime(path?.bandwidth_at ?? 0)}`);
  return lines.join("\n");
}

export function FamilyLossPill({
  loss,
  compact = false,
}: {
  loss: number | null | undefined;
  compact?: boolean;
}) {
  if (loss == null || !Number.isFinite(loss) || loss < 0) return null;
  const severity = lossSeverity(loss);
  const text =
    severity === "full"
      ? ft("family.fullLoss")
      : compact
        ? formatLossPercent(loss)
        : formatLossPercent(loss);
  return (
    <span className={`family-loss-pill is-loss-${severity}`} data-loss-tier={severity}>
      {text}
    </span>
  );
}

export function FamilyTestButton({
  id,
  family,
  full = false,
}: {
  id: string;
  family: IpFamily;
  full?: boolean;
}) {
  useFamilyI18n();
  const { site, paths, trigger, pending, now } = useServerPaths(id);
  const path = paths.find((p) => p.family === family);
  const submitting =
    pending.has(pathKey(site?.base ?? "", id, family)) ||
    pending.has(pathKey(site?.base ?? "", ""));
  const busy = submitting || Boolean(path && isPathActive(path));
  return (
    <button
      type="button"
      className="family-test control-button"
      disabled={!path || !site?.can_trigger || busy}
      aria-label={ft("family.testFamily", { family: familyLabel(family) })}
      aria-busy={busy}
      title={
        site?.error
          ? ft("family.dataError")
          : !site?.can_trigger
            ? ft("family.login")
            : !path
              ? ft("family.waiting")
              : undefined
      }
      onClick={() => site && void trigger(site.base, id, family)}
    >
      {busy && <LoaderCircle size={13} className="family-spin" aria-hidden />}
      {submitting
        ? ft("family.submitting")
        : busy
          ? taskLabel(path, now)
          : ft(full ? "family.testNow" : "family.test")}
    </button>
  );
}

function Sparkline({
  points,
  now,
  intervalHours,
}: {
  points: PathPoint[];
  now: number;
  intervalHours: number;
}) {
  const values = pathChartPoints(points, intervalHours).filter(
    (p) => p.observed_at >= now - 7 * 86_400_000,
  );
  const max = Math.max(
    1,
    ...values.flatMap((p) => [
      p.vps_to_home_single_mbps ?? 0,
      p.vps_to_home_mbps ?? 0,
      p.home_to_vps_mbps ?? 0,
    ]),
  );
  const x = (at: number) =>
    Math.max(0, Math.min(72, (72 * (at - now + 7 * 86_400_000)) / (7 * 86_400_000)));

  const series = [
    { key: "vps_to_home_mbps" as const, color: "var(--traffic-down)", dashed: false },
    { key: "vps_to_home_single_mbps" as const, color: "var(--family-single-color)", dashed: true },
    { key: "home_to_vps_mbps" as const, color: "var(--traffic-up)", dashed: false },
  ];

  return (
    <svg className="family-sparkline" viewBox="0 0 72 26" aria-hidden>
      {series.map(({ key, color, dashed }) => {
        let pen = false;
        const d = values
          .map((p) => {
            const v = p[key];
            if (v == null) {
              pen = false;
              return "";
            }
            const op = pen ? "L" : "M";
            pen = true;
            return `${op}${x(p.observed_at).toFixed(2)},${(24 - (v / max) * 22).toFixed(2)}`;
          })
          .filter(Boolean)
          .join(" ");
        return (
          <g key={key} style={{ color }}>
            {d && (
              <path
                d={d}
                fill="none"
                stroke="currentColor"
                strokeWidth={dashed ? "1.1" : "1.3"}
                strokeDasharray={dashed ? "2.5 2" : undefined}
                vectorEffect="non-scaling-stroke"
              />
            )}
            {values.map((p, i) =>
              p[key] != null && values[i - 1]?.[key] == null && values[i + 1]?.[key] == null ? (
                <circle
                  key={p.observed_at}
                  cx={x(p.observed_at)}
                  cy={24 - (p[key]! / max) * 22}
                  r="1.4"
                  fill="currentColor"
                />
              ) : null,
            )}
          </g>
        );
      })}
    </svg>
  );
}

export function FamilyPathSummary({
  id,
  density = "large",
}: {
  id: string;
  density?: "large" | "compact" | "mini" | "list";
}) {
  useFamilyI18n();
  const { site, paths, now, errors, notices, loading } = useServerPaths(id);
  const meta = useNodeMeta(id);

  // The collector is named Home Server by the existing backend contract; it has no self-link.
  if (!site || site.unsupported || meta?.name.trim().toLowerCase() === "home server") {
    return null;
  }
  const families = availableFamilies(paths, meta);
  if (!families.length) return null;
  const interactive = density !== "list";

  return (
    <section className={`family-summary family-summary-${density}`} aria-label={ft("family.title")}>
      <div className="family-summary-heading">
        <span>{ft("family.title")}</span>
        <span>
          {site.error
            ? ft("family.dataError")
            : density === "large"
              ? `Mbps · ${ft("family.week")}`
              : "Mbps"}
        </span>
      </div>
      {families.map((family) => {
        const path = paths.find((p) => p.family === family);
        const failed = path?.bandwidth_status === "error";
        const old = path && bandwidthOld(path, now, site.bandwidth_interval_hours);
        const active = path && isPathActive(path);
        const key = pathKey(site.base, id, family);
        const actionError = errors[key];
        const actionNotice = notices[key];
        const latencyOld = Boolean(path?.latency_at && now - path.latency_at > 3 * 60_000);
        const fullLoss = Boolean(path?.loss_percent != null && path.loss_percent >= 100);
        const hasRtt = path?.latency_status === "ok" && path.rtt_median_ms != null && !fullLoss;
        const showInlineLoss =
          !fullLoss &&
          path?.loss_percent != null &&
          (hasRtt || path.loss_percent > 0) &&
          (density === "large" || density === "compact" || path.loss_percent > 0);
        const hasSingle = path?.vps_to_home_single_mbps != null;
        const primaryDown = path?.vps_to_home_mbps ?? path?.vps_to_home_single_mbps;

        const hint =
          actionError ||
          actionNotice ||
          (active || failed
            ? taskLabel(path, now)
            : old || latencyOld || site.error
              ? ft("family.stale")
              : !path?.bandwidth_at
                ? ft("family.waiting")
                : "");

        const latencyTitle = path
          ? `${probeProtocolLabel(path.probe_protocol)} · ${fullTime(path.latency_at)}${path.latency_error ? ` · ${path.latency_error}` : ""}`
          : undefined;

        const data = (
          <>
            <span className="family-stack-label">{familyLabel(family)}</span>
            <span
              className={`family-latency${
                !fullLoss && path?.latency_status === "error" ? " family-error" : ""
              }`}
              title={latencyTitle}
            >
              {fullLoss ? (
                <FamilyLossPill loss={100} />
              ) : (
                <>
                  <span>{latencyText(path)}</span>
                  {showInlineLoss && <FamilyLossPill loss={path?.loss_percent} compact />}
                </>
              )}
            </span>
            <span className="family-speeds" title={buildBandwidthTooltip(path)}>
              <span className="family-speed-pair">
                {density === "large" && hasSingle ? (
                  <span className="family-down">
                    ↓ <em className="family-stream-tag">{ft("family.singleShort")}</em>
                    <b>{formatMbps(path?.vps_to_home_single_mbps)}</b>
                    <span className="family-stream-sep">/</span>
                    <b>{formatMbps(path?.vps_to_home_mbps)}</b>
                  </span>
                ) : (
                  <span className="family-down">
                    ↓ <b>{formatMbps(primaryDown)}</b>
                  </span>
                )}
                <span className="family-up">
                  ↑ <b>{formatMbps(path?.home_to_vps_mbps)}</b>
                </span>
              </span>
              {old && path?.bandwidth_at ? (
                <small className="family-old">{ft("family.lastSuccess")}</small>
              ) : null}
            </span>
            {density === "large" && (
              <Sparkline
                points={path?.sparkline ?? []}
                now={now}
                intervalHours={site.bandwidth_interval_hours}
              />
            )}
          </>
        );

        return (
          <div className="family-summary-row" key={family} data-family={family}>
            {interactive ? (
              <Link
                to={`/server/${encodeURIComponent(id)}?section=home-path&family=${family}`}
                className="family-summary-link"
                aria-label={ft("family.details", { family: familyLabel(family) })}
              >
                {data}
              </Link>
            ) : (
              <span className="family-summary-link">{data}</span>
            )}
            {interactive && density !== "mini" && <FamilyTestButton id={id} family={family} />}
            {hint && (
              <span
                className={`family-row-status${
                  failed || actionError ? " family-error" : actionNotice ? " family-notice" : ""
                }`}
                role={actionError ? "alert" : actionNotice ? "status" : undefined}
              >
                {actionError || hint}
                {old && path?.bandwidth_at && !actionError && !actionNotice
                  ? ` · ${relativeTime(path.bandwidth_at, now)}`
                  : ""}
              </span>
            )}
          </div>
        );
      })}
      {loading && <span className="family-row-status">{ft("family.loading")}</span>}
    </section>
  );
}
