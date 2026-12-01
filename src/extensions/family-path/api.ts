import * as z from "zod/mini";
import { cfsmGet, cfsmPost, type RequestOptions } from "@/services/cfsm/http";

export const IP_FAMILIES = ["ipv4", "ipv6"] as const;
export type IpFamily = (typeof IP_FAMILIES)[number];

const nullableNumber = z.pipe(
  z.nullish(z.number()),
  z.transform((value) => (typeof value === "number" && Number.isFinite(value) ? value : null)),
);

const nonNegativeInt = z.pipe(
  z.nullish(z.number()),
  z.transform((value) =>
    typeof value === "number" && Number.isFinite(value) ? Math.max(0, value) : 0,
  ),
);

const blankableString = z.pipe(
  z.nullish(z.string()),
  z.transform((value) => value ?? ""),
);

export const TimedDirectionSchema = z.looseObject({
  seconds: z.number(),
  sent_bytes: nullableNumber,
  retransmits: nullableNumber,
  mss_bytes: nullableNumber,
  mss_source: z.nullish(z.string()),
  retransmit_rate_pct: nullableNumber,
});
export type TimedDirection = z.output<typeof TimedDirectionSchema>;

export const BandwidthIcmpSchema = z.looseObject({
  sent: z.number(),
  received: z.number(),
  rtt_avg_ms: nullableNumber,
  rtt_mdev_ms: nullableNumber,
  rtt_median_ms: nullableNumber,
  rtt_p95_ms: nullableNumber,
  jitter_ms: nullableNumber,
  loss_percent: nullableNumber,
});
export type BandwidthIcmp = z.output<typeof BandwidthIcmpSchema>;

export const BandwidthDetailsSchema = z.looseObject({
  version: nullableNumber,
  duration_seconds: nullableNumber,
  warmup_seconds: nullableNumber,
  multi_streams: nullableNumber,
  vps_to_home_single: z.nullish(TimedDirectionSchema),
  vps_to_home: z.nullish(TimedDirectionSchema),
  home_to_vps: z.nullish(TimedDirectionSchema),
  icmp: z.nullish(BandwidthIcmpSchema),
});
export type BandwidthDetails = z.output<typeof BandwidthDetailsSchema>;

export const PathPointSchema = z.looseObject({
  observed_at: z.number(),
  vps_to_home_single_mbps: nullableNumber,
  vps_to_home_mbps: nullableNumber,
  home_to_vps_mbps: nullableNumber,
  status: z.string(),
  error: z.nullish(z.string()),
  slot_id: z.nullish(z.string()),
  source: z.nullish(z.string()),
  bandwidth_details: z.nullish(BandwidthDetailsSchema),
});
export type PathPoint = z.output<typeof PathPointSchema>;

export const FamilyScheduleSchema = z.looseObject({
  duration_seconds: nullableNumber,
  interval_hours: nullableNumber,
  schedule_timezone: z.nullish(z.string()),
  schedule_hour: nullableNumber,
  schedule_minute: nullableNumber,
  timezone: z.nullish(z.string()),
  hour: nullableNumber,
  minute: nullableNumber,
  window_minutes: nullableNumber,
  max_auto_attempts: nullableNumber,
  retry_delay_minutes: nullableNumber,
  single_stream_seconds: nullableNumber,
  multi_stream_seconds: nullableNumber,
  upload_seconds: nullableNumber,
  warmup_seconds: nullableNumber,
  multi_streams: nullableNumber,
});
export type FamilySchedule = z.output<typeof FamilyScheduleSchema>;

export const FamilyPathSchema = z.looseObject({
  server_id: z.string(),
  server_name: z.string(),
  family: z.enum(IP_FAMILIES),
  ip_address: z.string(),
  probe_protocol: z.nullish(z.string()),
  latency_status: z.string(),
  latency_at: z.number(),
  rtt_median_ms: nullableNumber,
  rtt_p95_ms: nullableNumber,
  loss_percent: nullableNumber,
  jitter_ms: nullableNumber,
  latency_error: blankableString,
  icmp_at: nonNegativeInt,
  icmp_rtt_median_ms: nullableNumber,
  icmp_rtt_p95_ms: nullableNumber,
  icmp_loss_percent: nullableNumber,
  icmp_jitter_ms: nullableNumber,
  bandwidth_status: z.string(),
  bandwidth_requested_at: z.number(),
  bandwidth_started_at: z.number(),
  bandwidth_at: z.number(),
  vps_to_home_single_mbps: nullableNumber,
  vps_to_home_mbps: nullableNumber,
  home_to_vps_mbps: nullableNumber,
  bandwidth_error: blankableString,
  bandwidth_slot_id: z.nullish(z.string()),
  bandwidth_source: z.nullish(z.string()),
  bandwidth_attempt: nullableNumber,
  sparkline: z.nullish(z.array(PathPointSchema)),
  bandwidth_details: z.nullish(BandwidthDetailsSchema),
});
export type FamilyPath = z.output<typeof FamilyPathSchema>;

export const FamilySnapshotSchema = z.looseObject({
  can_trigger: z.boolean(),
  bandwidth_interval_hours: z.number(),
  bandwidth_duration_seconds: nullableNumber,
  schedule: z.nullish(FamilyScheduleSchema),
  paths: z.array(FamilyPathSchema),
});
export type FamilySnapshot = z.output<typeof FamilySnapshotSchema>;

export const LatencyHistoryPointSchema = z.looseObject({
  bucket_start: z.number(),
  sample_count: nonNegativeInt,
  rtt_median_avg_ms: nullableNumber,
  rtt_p95_max_ms: nullableNumber,
  loss_avg_percent: nullableNumber,
  loss_max_percent: nullableNumber,
  icmp_sample_count: nonNegativeInt,
  icmp_rtt_median_avg_ms: nullableNumber,
  icmp_loss_avg_percent: nullableNumber,
  icmp_loss_max_percent: nullableNumber,
});
export type LatencyHistoryPoint = z.output<typeof LatencyHistoryPointSchema>;

export const LatencyHistoryResponseSchema = z.looseObject({
  server_id: z.optional(z.string()),
  family: z.optional(z.enum(IP_FAMILIES)),
  hours: z.optional(z.number()),
  bucket_minutes: z.pipe(
    z.nullish(z.number()),
    z.transform((value) => (typeof value === "number" && value > 0 ? value : 10)),
  ),
  points: z.array(LatencyHistoryPointSchema),
});
export type LatencyHistoryResponse = z.output<typeof LatencyHistoryResponseSchema>;

export const TriggerResponseSchema = z.looseObject({
  success: z.boolean(),
  queued: nonNegativeInt,
  requested_at: z.pipe(
    z.nullish(z.number()),
    z.transform((value) =>
      typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null,
    ),
  ),
  already_active: z.nullish(z.boolean()),
  status: z.nullish(z.string()),
});
export type TriggerResponse = z.output<typeof TriggerResponseSchema>;

export type FamilySite = FamilySnapshot & {
  base: string;
  sparklineAt: number;
  error?: string;
  unsupported?: boolean;
};

export function getFamilyPaths(base: string, withHistory: boolean, signal?: AbortSignal) {
  return cfsmGet(
    `/api/family-path${withHistory ? "?include_sparkline=1" : ""}`,
    FamilySnapshotSchema,
    { base, signal },
  );
}

export function getFamilyHistory(
  serverId: string,
  family: IpFamily,
  hours: number,
  options: RequestOptions,
) {
  return cfsmGet(
    `/api/family-path/history?server_id=${encodeURIComponent(serverId)}&family=${family}&hours=${hours}`,
    z.looseObject({ points: z.array(PathPointSchema) }),
    options,
  );
}

export function getFamilyLatencyHistory(
  serverId: string,
  family: IpFamily,
  hours: 24 | 168,
  options: RequestOptions,
) {
  return cfsmGet(
    `/api/family-path/latency-history?server_id=${encodeURIComponent(serverId)}&family=${family}&hours=${hours}`,
    LatencyHistoryResponseSchema,
    options,
  );
}

export function triggerFamilyTest(base: string, serverId?: string, family?: IpFamily) {
  return cfsmPost(
    "/api/family-path/trigger",
    { server_id: serverId, family },
    TriggerResponseSchema,
    { base },
  );
}

export const pathKey = (base: string, id: string, family?: IpFamily) =>
  JSON.stringify([base, id, family ?? "all"]);

export const isPathActive = (path: Pick<FamilyPath, "bandwidth_status">) =>
  path.bandwidth_status === "queued" || path.bandwidth_status === "testing";

export const HOME_BANDWIDTH_SERIES = [
  {
    field: "vps_to_home_single_mbps",
    tone: "single",
    labelKey: "family.downSingleShort",
    fullLabelKey: "family.downSingle",
    arrow: "↓",
  },
  {
    field: "vps_to_home_mbps",
    tone: "down",
    labelKey: "family.downMultiShort",
    fullLabelKey: "family.downMulti",
    arrow: "↓",
  },
  {
    field: "home_to_vps_mbps",
    tone: "up",
    labelKey: "family.up",
    fullLabelKey: "family.up",
    arrow: "↑",
  },
] as const;

export type LossSeverity = "none" | "zero" | "low" | "mid" | "high" | "full";

export function lossSeverity(loss: number | null | undefined): LossSeverity {
  if (loss == null || !Number.isFinite(loss) || loss < 0) return "none";
  if (loss === 0) return "zero";
  if (loss <= 5) return "low";
  if (loss < 20) return "mid";
  if (loss >= 100) return "full";
  return "high";
}

export function lossCanvasColor(loss: number | null | undefined, isDark: boolean): string {
  const severity = lossSeverity(loss);
  switch (severity) {
    case "zero":
      return isDark ? "#4ab874" : "#2f9e65";
    case "low":
      return isDark ? "#e0b044" : "#d9992b";
    case "mid":
      return isDark ? "#ea8439" : "#e07a35";
    case "high":
      return isDark ? "#f26b62" : "#dc2626";
    case "full":
      return isDark ? "#ff5a52" : "#b91c1c";
    default:
      return isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(24, 24, 27, 0.08)";
  }
}

export function formatLossPercent(loss: number): string {
  if (loss > 0 && loss < 1) return `${loss.toFixed(1)}%`;
  if (Number.isInteger(loss) || loss >= 10) return `${Math.round(loss)}%`;
  return `${loss.toFixed(1)}%`;
}

export function formatMbps(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "—";
  if (value < 0.01) return "<0.01";
  return value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2);
}

export function formatRetransmitRate(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value) || value < 0) return "—";
  return value >= 10 ? `${value.toFixed(1)}%` : `${value.toFixed(2)}%`;
}

export function formatBytesCompact(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes >= 1_000_000_000) return `${(bytes / 1_000_000_000).toFixed(2)} GB`;
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(2)} MB`;
  if (bytes >= 1_000) return `${(bytes / 1_000).toFixed(1)} KB`;
  return `${Math.round(bytes)} B`;
}

export function probeProtocolLabel(protocol: string | null | undefined): "UDP Echo" | "QUIC" {
  return protocol === "udp-echo" ? "UDP Echo" : "QUIC";
}

export const ICMP_FRESHNESS_MAX_SKEW_MS = 15 * 60_000;

export function isIcmpComparisonFresh(
  path: Pick<FamilyPath, "probe_protocol" | "latency_at" | "icmp_at"> | undefined,
  now = Date.now(),
): boolean {
  if (!path || path.probe_protocol !== "udp-echo") return false;
  if (!(path.icmp_at > 0) || !(path.latency_at > 0)) return false;
  if (now - path.icmp_at > ICMP_FRESHNESS_MAX_SKEW_MS) return false;
  if (now - path.latency_at > ICMP_FRESHNESS_MAX_SKEW_MS) return false;
  if (Math.abs(path.latency_at - path.icmp_at) > ICMP_FRESHNESS_MAX_SKEW_MS) return false;
  return true;
}

export function icmpDivergenceMs(
  path:
    | Pick<
        FamilyPath,
        "probe_protocol" | "rtt_median_ms" | "icmp_rtt_median_ms" | "latency_at" | "icmp_at"
      >
    | undefined,
  now = Date.now(),
): number | null {
  if (!path || path.probe_protocol !== "udp-echo") return null;
  if (path.rtt_median_ms == null || path.icmp_rtt_median_ms == null) return null;
  if (!Number.isFinite(path.rtt_median_ms) || !Number.isFinite(path.icmp_rtt_median_ms)) return null;
  if (!isIcmpComparisonFresh(path, now)) return null;
  return path.rtt_median_ms - path.icmp_rtt_median_ms;
}

export function formatScheduleWindow(schedule: FamilySchedule | null | undefined): string | null {
  if (!schedule) return null;
  const rawHour = schedule.schedule_hour ?? schedule.hour;
  if (rawHour == null || !Number.isFinite(rawHour)) return null;
  const pad = (n: number) => String(Math.max(0, Math.floor(n))).padStart(2, "0");
  const hour = rawHour;
  const minute = schedule.schedule_minute ?? schedule.minute ?? 0;
  const windowMinutes = schedule.window_minutes ?? 120;
  const totalStart = hour * 60 + minute;
  const totalEnd = (totalStart + windowMinutes) % 1440;
  const endHour = Math.floor(totalEnd / 60);
  const endMinute = totalEnd % 60;
  const rawTimezone = schedule.schedule_timezone ?? schedule.timezone;
  const tz = !rawTimezone || rawTimezone === "Asia/Shanghai" ? "CST" : rawTimezone;
  return `${pad(hour)}:${pad(minute)}–${pad(endHour)}:${pad(endMinute)} ${tz}`;
}

export type NormalizedPathPoint = {
  observed_at: number;
  status: string;
  vps_to_home_single_mbps: number | null;
  vps_to_home_mbps: number | null;
  home_to_vps_mbps: number | null;
  error?: string | null;
  slot_id?: string | null;
  source?: string | null;
  bandwidth_details?: BandwidthDetails | null;
};

/**
 * Real samples only; explicit failures and missed (>2 scheduled intervals) tests break all curves.
 */
export function pathChartPoints(
  points: Array<Partial<NormalizedPathPoint> & Pick<NormalizedPathPoint, "observed_at" | "status">>,
  intervalHours = 24,
): NormalizedPathPoint[] {
  const safeIntervalHours = intervalHours > 0 ? intervalHours : 24;
  const intervalMs = safeIntervalHours * 3_600_000;
  const result: NormalizedPathPoint[] = [];
  for (const point of [...points].sort((a, b) => a.observed_at - b.observed_at)) {
    const previous = result.at(-1);
    if (previous && point.observed_at - previous.observed_at > 2 * intervalMs) {
      result.push({
        observed_at: previous.observed_at + intervalMs,
        status: "missing",
        vps_to_home_single_mbps: null,
        vps_to_home_mbps: null,
        home_to_vps_mbps: null,
      });
    }
    const ok = point.status === "ok";
    result.push({
      ...point,
      vps_to_home_single_mbps: ok ? (point.vps_to_home_single_mbps ?? null) : null,
      vps_to_home_mbps: ok ? (point.vps_to_home_mbps ?? null) : null,
      home_to_vps_mbps: ok ? (point.home_to_vps_mbps ?? null) : null,
    });
  }
  return result;
}
