// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLanguage } from "@/i18n";
import { ApiRequestError } from "@/services/api";
import {
  FamilySnapshotSchema,
  formatMbps,
  formatRetransmitRate,
  formatScheduleWindow,
  icmpDivergenceMs,
  LatencyHistoryResponseSchema,
  lossSeverity,
  pathChartPoints,
  TriggerResponseSchema,
  type FamilyPath,
  type FamilySite,
} from "../api";
import { familyEn, familyEs, familyZh, ft } from "../i18n";
import { FamilyPathProvider, useFamilyPaths } from "../FamilyPathProvider";
import {
  availableFamilies,
  bandwidthOld,
  buildBandwidthTooltip,
  FamilyPathSummary,
  latencyText,
} from "../FamilyPathSummary";
import { buildLatencyChartData } from "../FamilyLatencyChart";
import { FamilyPathPanel } from "../FamilyPathPanel";
import { handleFamilyPathMockRequest } from "../mock";

const mocks = vi.hoisted(() => ({
  getPaths: vi.fn(),
  getHistory: vi.fn(),
  getLatencyHistory: vi.fn(),
  trigger: vi.fn(),
  bases: vi.fn(),
  owner: vi.fn(),
}));

vi.mock("../api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api")>()),
  getFamilyPaths: mocks.getPaths,
  getFamilyHistory: mocks.getHistory,
  getFamilyLatencyHistory: mocks.getLatencyHistory,
  triggerFamilyTest: mocks.trigger,
}));

// Keep uPlot lightweight in jsdom while still verifying options/labels/queries.
vi.mock("uplot-react", () => ({
  default: ({ options }: { options: { series?: Array<{ label?: string }> } }) =>
    createElement(
      "div",
      {
        "data-testid": "uplot-mock",
        "data-series": (options.series ?? [])
          .map((s) => s.label)
          .filter(Boolean)
          .join("|"),
      },
      "chart",
    ),
}));

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ data: { logged_in: true } }) }));
vi.mock("@/hooks/useNode", () => ({
  useNodeMeta: () => ({ name: "Node A", ipv4: "192.0.2.1", ipv6: "2001:db8::1" }),
}));
vi.mock("@/services/cfsm/config", () => ({ getApiBases: mocks.bases }));
vi.mock("@/services/api", () => ({
  getServerApiBase: mocks.owner,
  ApiRequestError: class ApiRequestError extends Error {
    constructor(
      message: string,
      public status: number,
    ) {
      super(message);
    }
  },
}));

const now = Date.now();
const basePath: FamilyPath = {
  server_id: "a",
  server_name: "Node A",
  family: "ipv4",
  ip_address: "192.0.2.1",
  probe_protocol: "udp-echo",
  latency_status: "ok",
  latency_at: now,
  rtt_median_ms: 22,
  rtt_p95_ms: 25,
  loss_percent: 0,
  jitter_ms: 1.1,
  latency_error: "",
  icmp_at: now - 60_000,
  icmp_rtt_median_ms: 21.2,
  icmp_rtt_p95_ms: 22.8,
  icmp_loss_percent: 0,
  icmp_jitter_ms: 0.5,
  bandwidth_status: "ok",
  bandwidth_at: now,
  bandwidth_requested_at: 0,
  bandwidth_started_at: 0,
  vps_to_home_single_mbps: 246.8,
  vps_to_home_mbps: 684.5,
  home_to_vps_mbps: 76.4,
  bandwidth_error: "",
  bandwidth_slot_id: "2026-12-01T21:00+08:00",
  bandwidth_source: "auto",
  bandwidth_attempt: 1,
  sparkline: [],
  bandwidth_details: {
    version: 2,
    duration_seconds: null,
    warmup_seconds: 2,
    multi_streams: 4,
    vps_to_home_single: {
      seconds: 6,
      sent_bytes: 185_000_000,
      retransmits: 14,
      mss_bytes: 1448,
      mss_source: "control_tcp_mss_default",
      retransmit_rate_pct: 0.11,
    },
    vps_to_home: {
      seconds: 10,
      sent_bytes: 855_000_000,
      retransmits: 390,
      mss_bytes: 1448,
      mss_source: "control_tcp_mss_default",
      retransmit_rate_pct: 0.66,
    },
    home_to_vps: {
      seconds: 5,
      sent_bytes: 47_000_000,
      retransmits: 40,
      mss_bytes: null,
      mss_source: null,
      retransmit_rate_pct: null,
    },
    icmp: {
      sent: 20,
      received: 20,
      rtt_avg_ms: 21.4,
      rtt_mdev_ms: 0.5,
      rtt_median_ms: 21.2,
      rtt_p95_ms: 22.6,
      jitter_ms: 0.4,
      loss_percent: 0,
    },
  },
};

let root: Root;
let container: HTMLDivElement;
let client: QueryClient;
let context: ReturnType<typeof useFamilyPaths>;

function Observer() {
  context = useFamilyPaths();
  return null;
}

async function flush() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15);
  });
}

async function mountCards() {
  await act(async () =>
    root.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(
          MemoryRouter,
          null,
          createElement(
            FamilyPathProvider,
            null,
            createElement(Observer),
            createElement(FamilyPathSummary, { id: "a" }),
            createElement(FamilyPathSummary, { id: "a", density: "compact" }),
          ),
        ),
      ),
    ),
  );
  await flush();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  setLanguage("zh");
  Object.defineProperty(document, "hidden", { configurable: true, value: false });
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 300_000 } } });
  mocks.getPaths.mockReset().mockResolvedValue({
    can_trigger: true,
    bandwidth_interval_hours: 24,
    bandwidth_duration_seconds: null,
    schedule: {
      duration_seconds: 15,
      interval_hours: 24,
      schedule_timezone: "Asia/Shanghai",
      schedule_hour: 21,
      schedule_minute: 0,
      window_minutes: 120,
      max_auto_attempts: 3,
      retry_delay_minutes: 15,
      single_stream_seconds: 6,
      multi_stream_seconds: 10,
      upload_seconds: 5,
      warmup_seconds: 2,
      multi_streams: 4,
    },
    paths: [{ ...basePath }],
  });
  mocks.getHistory.mockReset().mockResolvedValue({ points: [] });
  mocks.getLatencyHistory.mockReset().mockResolvedValue({
    server_id: "a",
    family: "ipv4",
    hours: 24,
    bucket_minutes: 10,
    points: [],
  });
  mocks.trigger.mockReset();
  mocks.bases.mockReset().mockReturnValue(["https://a.test"]);
  mocks.owner.mockReset().mockReturnValue("https://a.test");
});

afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  container.remove();
  setLanguage("zh");
  vi.useRealTimers();
});

describe("independent family-path i18n & zod/mini schemas", () => {
  it("keeps placeholders aligned across zh/en/es with zero untranslated Chinese in en/es", () => {
    const placeholders = (text: string) =>
      [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    const cjk = /[一-鿿]/;
    for (const key of Object.keys(familyZh) as Array<keyof typeof familyZh>) {
      expect(placeholders(familyEn[key]), `en ${key}`).toEqual(placeholders(familyZh[key]));
      expect(placeholders(familyEs[key]), `es ${key}`).toEqual(placeholders(familyZh[key]));
      expect(cjk.test(familyEn[key]), `en CJK ${key}`).toBe(false);
      expect(cjk.test(familyEs[key]), `es CJK ${key}`).toBe(false);
    }

    expect(ft("family.fullLoss")).toBe("100% 丢包");
    setLanguage("en");
    expect(ft("family.fullLoss")).toBe("100% loss");
    setLanguage("es");
    expect(ft("family.fullLoss")).toBe("100% pérdida");
  });

  it("parses both legacy v1 and v2 snapshot/history/latency-history/trigger payloads via zod/mini", () => {
    const legacyParsed = FamilySnapshotSchema.parse({
      can_trigger: false,
      bandwidth_interval_hours: 6,
      bandwidth_duration_seconds: 15,
      paths: [
        {
          server_id: "old-1",
          server_name: "Legacy VPS",
          family: "ipv4",
          ip_address: "198.51.100.1",
          latency_status: "ok",
          latency_at: now,
          rtt_median_ms: 35,
          rtt_p95_ms: 39,
          loss_percent: 0,
          jitter_ms: 1.5,
          latency_error: "",
          bandwidth_status: "ok",
          bandwidth_requested_at: 0,
          bandwidth_started_at: 0,
          bandwidth_at: now,
          vps_to_home_mbps: 180.2,
          home_to_vps_mbps: 52.4,
          bandwidth_error: "",
          bandwidth_details: {
            duration_seconds: 15,
            warmup_seconds: 2,
            vps_to_home: { seconds: 15, retransmits: 12 },
            home_to_vps: { seconds: 15, retransmits: 4 },
            icmp: { sent: 30, received: 30, rtt_avg_ms: 34.8, rtt_mdev_ms: 0.9 },
          },
        },
      ],
    });
    expect(legacyParsed.paths[0]?.vps_to_home_single_mbps).toBeNull();
    expect(legacyParsed.paths[0]?.icmp_at).toBe(0);

    const latencyParsed = LatencyHistoryResponseSchema.parse({
      server_id: "hk",
      family: "ipv6",
      hours: 24,
      bucket_minutes: 10,
      points: [
        {
          bucket_start: now,
          sample_count: 10,
          rtt_median_avg_ms: null,
          rtt_p95_max_ms: null,
          loss_avg_percent: 100,
          loss_max_percent: 100,
          icmp_sample_count: 2,
          icmp_rtt_median_avg_ms: 42.1,
          icmp_loss_avg_percent: 0,
          icmp_loss_max_percent: 0,
        },
      ],
    });
    expect(latencyParsed.points[0]?.loss_avg_percent).toBe(100);
    expect(latencyParsed.points[0]?.rtt_median_avg_ms).toBeNull();

    const triggerParsed = TriggerResponseSchema.parse({
      success: true,
      queued: 0,
      requested_at: now,
      already_active: true,
      status: "testing",
    });
    expect(triggerParsed.already_active).toBe(true);
    const realBackendV2Parsed = FamilySnapshotSchema.parse({
      can_trigger: true,
      bandwidth_interval_hours: 24,
      bandwidth_duration_seconds: 15,
      schedule: {
        duration_seconds: 15,
        interval_hours: 24,
        schedule_timezone: "Asia/Shanghai",
        schedule_hour: 21,
        schedule_minute: 0,
        window_minutes: 120,
        max_auto_attempts: 3,
        retry_delay_minutes: 15,
        single_stream_seconds: 6,
        multi_stream_seconds: 10,
        upload_seconds: 5,
        warmup_seconds: 2,
        multi_streams: 4,
      },
      paths: [{ ...basePath }],
    });
    expect(realBackendV2Parsed.schedule?.schedule_timezone).toBe("Asia/Shanghai");
    expect(realBackendV2Parsed.schedule?.schedule_hour).toBe(21);
    expect(formatScheduleWindow(realBackendV2Parsed.schedule)).toBe("21:00–23:00 CST");

    // Also supports optional alias fields and returns null (never fabricated 21:00) when schedule is null or empty
    const aliasSchedule = FamilySnapshotSchema.parse({
      can_trigger: false,
      bandwidth_interval_hours: 24,
      schedule: { timezone: "UTC", hour: 2, minute: 30, window_minutes: 90 },
      paths: [],
    });
    expect(formatScheduleWindow(aliasSchedule.schedule)).toBe("02:30–04:00 UTC");
    expect(formatScheduleWindow(null)).toBeNull();
    expect(
      formatScheduleWindow(
        FamilySnapshotSchema.parse({
          can_trigger: false,
          bandwidth_interval_hours: 6,
          schedule: {},
          paths: [],
        }).schedule,
      ),
    ).toBeNull();

    // BandwidthIcmpSchema parses both v1 (without jitter_ms/loss_percent) and v2 (with jitter_ms/loss_percent)
    expect(legacyParsed.paths[0]?.bandwidth_details?.icmp?.jitter_ms).toBeNull();
    expect(legacyParsed.paths[0]?.bandwidth_details?.icmp?.loss_percent).toBeNull();
    expect(realBackendV2Parsed.paths[0]?.bandwidth_details?.icmp?.jitter_ms).toBe(0.4);
    expect(realBackendV2Parsed.paths[0]?.bandwidth_details?.icmp?.loss_percent).toBe(0);
  });
});

describe("card summary, true 100% packet loss visibility, and single/multi bandwidth", () => {
  it("shares a single batch between cards, renders single/multi on large card, and keeps compact card concise", async () => {
    await mountCards();
    expect(mocks.getPaths).toHaveBeenCalledTimes(1);
    expect(mocks.getPaths.mock.calls[0]?.slice(0, 2)).toEqual(["https://a.test", true]);
    expect(container.querySelectorAll('[data-family="ipv6"]')).toHaveLength(2);
    expect(container.querySelector('[data-family="ipv6"]')?.textContent).toContain("待采集");

    const largeHeading = container.querySelector(".family-summary-large .family-summary-heading");
    expect(largeHeading?.textContent).toContain("Mbps · 近 7 天");
    const largeIpv4 = container.querySelector('.family-summary-large [data-family="ipv4"]');
    const compactIpv4 = container.querySelector('.family-summary-compact [data-family="ipv4"]');
    expect(largeIpv4?.querySelector(".family-down")?.textContent).toContain("247");
    expect(largeIpv4?.querySelector(".family-down")?.textContent).toContain("685");
    expect(compactIpv4?.querySelector(".family-down")?.textContent).toBe("↓ 685");
    expect(largeIpv4?.querySelector(".family-up")?.textContent).toContain("↑ 76.4");
    expect(largeIpv4?.querySelector(".family-speeds")?.textContent).not.toContain("Mbps");

    const tooltip = buildBandwidthTooltip(basePath);
    expect(tooltip).toContain("247 Mbps");
    expect(tooltip).toContain("685 Mbps");
    expect(tooltip).toContain("0.11%");
  });

  it("never hides 100% UDP packet loss even when latency_status is error and rtt_median_ms is null", async () => {
    mocks.getPaths.mockResolvedValue({
      can_trigger: true,
      bandwidth_interval_hours: 24,
      bandwidth_duration_seconds: null,
      schedule: null,
      paths: [
        {
          ...basePath,
          latency_status: "error",
          rtt_median_ms: null,
          rtt_p95_ms: null,
          loss_percent: 100,
          latency_error: "all udp echo probes timed out",
        },
      ],
    });
    await mountCards();

    const pills = container.querySelectorAll(".family-loss-pill.is-loss-full");
    expect(pills.length).toBeGreaterThanOrEqual(2);
    expect(pills[0]?.textContent).toBe("100% 丢包");

    expect(lossSeverity(0)).toBe("zero");
    expect(lossSeverity(5)).toBe("low");
    expect(lossSeverity(15)).toBe("mid");
    expect(lossSeverity(25)).toBe("high");
    expect(lossSeverity(100)).toBe("full");
  });

  it("polls idle data at 60s without reloading sparkline, and stops when hidden", async () => {
    await mountCards();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(mocks.getPaths).toHaveBeenCalledTimes(2);
    expect(mocks.getPaths.mock.calls[1]?.[1]).toBe(false);

    await act(async () => {
      Object.defineProperty(document, "hidden", { configurable: true, value: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_000);
    });
    expect(mocks.getPaths).toHaveBeenCalledTimes(2);
  });

  it("deduplicates pending trigger and shows gentle notice instead of error when already_active", async () => {
    await mountCards();
    mocks.trigger.mockResolvedValueOnce({
      success: true,
      queued: 0,
      requested_at: now,
      already_active: true,
      status: "testing",
    });

    await act(async () => {
      void context.trigger("https://a.test", "a", "ipv4");
      void context.trigger("https://a.test", "a", "ipv4");
    });
    await flush();

    expect(mocks.trigger).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.textContent).toContain("测速进行中");
  });

  it("keeps last successful speed after failure and handles null/missing points cleanly", () => {
    const failed = { ...basePath, bandwidth_status: "error", latency_status: "error", loss_percent: 0 };
    expect(bandwidthOld(failed, now)).toBe(true);
    expect(formatMbps(failed.vps_to_home_mbps)).toBe("685");
    expect(latencyText(failed)).toBe("超时 / 不可达");
    expect(formatRetransmitRate(null)).toBe("—");
    expect(availableFamilies([basePath], { ipv4: "192.0.2.1", ipv6: "" })).toEqual(["ipv4"]);

    const day = 86_400_000;
    const pt = (observed_at: number, status = "ok") => ({
      observed_at,
      status,
      vps_to_home_single_mbps: 100,
      vps_to_home_mbps: 300,
      home_to_vps_mbps: 50,
    });
    const series = pathChartPoints([pt(day), pt(day * 2, "error"), pt(day * 5)], 24);
    expect(series.map((p) => p.status)).toEqual(["ok", "error", "missing", "ok"]);
    expect(series[1]?.vps_to_home_single_mbps).toBeNull();
    expect(series[2]?.vps_to_home_mbps).toBeNull();
  });
});

describe("detail panel, D1-safe latency history caching, and legacy history compatibility", () => {
  it("renders UDP/ICMP split, honest retransmit rates, 100% loss buckets, and caches latency-history for 5m without polling", async () => {
    const splitPath: FamilyPath = {
      ...basePath,
      rtt_median_ms: 68.4,
      icmp_rtt_median_ms: 41.5,
      loss_percent: 25,
    };
    mocks.getPaths.mockResolvedValue({
      can_trigger: true,
      bandwidth_interval_hours: 24,
      bandwidth_duration_seconds: null,
      schedule: {
        timezone: "Asia/Shanghai",
        hour: 21,
        minute: 0,
        window_minutes: 120,
        single_stream_seconds: 6,
        multi_stream_seconds: 10,
        upload_seconds: 5,
        warmup_seconds: 2,
        multi_streams: 4,
      },
      paths: [splitPath],
    });
    mocks.getLatencyHistory.mockResolvedValue({
      server_id: "a",
      family: "ipv4",
      hours: 24,
      bucket_minutes: 10,
      points: [
        {
          bucket_start: now - 20 * 60_000,
          sample_count: 10,
          rtt_median_avg_ms: 66.2,
          rtt_p95_max_ms: 98.4,
          loss_avg_percent: 5,
          loss_max_percent: 20,
          icmp_sample_count: 2,
          icmp_rtt_median_avg_ms: 41.0,
          icmp_loss_avg_percent: 0,
          icmp_loss_max_percent: 0,
        },
        {
          bucket_start: now - 10 * 60_000,
          sample_count: 10,
          rtt_median_avg_ms: null,
          rtt_p95_max_ms: null,
          loss_avg_percent: 100,
          loss_max_percent: 100,
          icmp_sample_count: 2,
          icmp_rtt_median_avg_ms: 41.5,
          icmp_loss_avg_percent: 0,
          icmp_loss_max_percent: 0,
        },
      ],
    });
    mocks.getHistory.mockResolvedValue({
      points: [
        {
          observed_at: now - 2 * 86_400_000,
          vps_to_home_single_mbps: null,
          vps_to_home_mbps: 420.5,
          home_to_vps_mbps: 65.2,
          status: "ok",
          error: null,
          slot_id: null,
          source: null,
          bandwidth_details: {
            version: null,
            duration_seconds: 15,
            warmup_seconds: 2,
            multi_streams: null,
            vps_to_home_single: null,
            vps_to_home: { seconds: 15, sent_bytes: null, retransmits: 22, mss_bytes: null, mss_source: null, retransmit_rate_pct: null },
            home_to_vps: { seconds: 15, sent_bytes: null, retransmits: 5, mss_bytes: null, mss_source: null, retransmit_rate_pct: null },
            icmp: { sent: 30, received: 30, rtt_avg_ms: 40.2, rtt_mdev_ms: 0.8, rtt_median_ms: null, rtt_p95_ms: null, jitter_ms: null, loss_percent: null },
          },
        },
        {
          observed_at: now - 3_600_000,
          vps_to_home_single_mbps: 246.8,
          vps_to_home_mbps: 684.5,
          home_to_vps_mbps: 76.4,
          status: "ok",
          error: null,
          slot_id: "2026-12-01T21:00+08:00",
          source: "auto",
          bandwidth_details: basePath.bandwidth_details,
        },
      ],
    });

    await act(async () =>
      root.render(
        createElement(
          QueryClientProvider,
          { client },
          createElement(
            MemoryRouter,
            { initialEntries: ["/server/a?section=home-path&family=ipv4"] },
            createElement(FamilyPathProvider, null, createElement(FamilyPathPanel, { id: "a" })),
          ),
        ),
      ),
    );
    await flush();

    expect(container.textContent).toContain("UDP Echo");
    expect(container.textContent).toContain("疑似 UDP/ICMP 路径分流");
    expect(container.textContent).toContain("受家宽上行上限约束");
    expect(container.textContent).toContain("估算重传率（重传段/百个原发段）");
    expect(container.textContent).toContain("21:00–23:00 CST");
    expect(container.textContent).toContain("分钟 p95 峰值");
    // Missing MSS on upload renders honest "—" rather than fabricated rate
    expect(container.textContent).toContain("0.11%");
    expect(container.textContent).toContain("0.66%");
    // Legacy row renders cleanly alongside v2 row
    expect(container.textContent).toContain("420.50");

    // Verify D1 quota protection: advancing 3 minutes (3 snapshot polls) does NOT refetch latency-history!
    expect(mocks.getLatencyHistory).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(180_000);
    });
    expect(mocks.getPaths.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(mocks.getLatencyHistory).toHaveBeenCalledTimes(1);

    // Verify 100% loss bucket keeps udpLossAvg=100 while breaking RTT line with null
    const prepared = buildLatencyChartData(
      [
        {
          bucket_start: now - 40 * 60_000,
          sample_count: 10,
          rtt_median_avg_ms: 22,
          rtt_p95_max_ms: 25,
          loss_avg_percent: 0,
          loss_max_percent: 0,
          icmp_sample_count: 2,
          icmp_rtt_median_avg_ms: 21,
          icmp_loss_avg_percent: 0,
          icmp_loss_max_percent: 0,
        },
        {
          bucket_start: now - 10 * 60_000,
          sample_count: 10,
          rtt_median_avg_ms: null,
          rtt_p95_max_ms: null,
          loss_avg_percent: 100,
          loss_max_percent: 100,
          icmp_sample_count: 2,
          icmp_rtt_median_avg_ms: 21,
          icmp_loss_avg_percent: 0,
          icmp_loss_max_percent: 0,
        },
      ],
      10,
    );
    // 30-min gap (> 2.2 * 10m) inserts a missing sentinel bucket in between
    expect(prepared.buckets).toHaveLength(3);
    expect(prepared.buckets[1]?.udpLossAvg).toBeNull();
    expect(prepared.buckets[2]?.udpLossAvg).toBe(100);
    expect(prepared.buckets[2]?.udpP50).toBeNull();
  });

  it("serves schema-valid dev mock responses covering healthy, high-loss, 100% loss, route split, and legacy rows", async () => {
    const snapResp = handleFamilyPathMockRequest(
      new URL("https://mock.test/api/family-path?include_sparkline=1"),
    );
    expect(snapResp?.status).toBe(200);
    const snap = FamilySnapshotSchema.parse(await snapResp!.json());
    expect(snap.paths.some((p) => p.loss_percent === 100 && p.rtt_median_ms === null)).toBe(true);
    expect(
      snap.paths.some(
        (p) =>
          p.rtt_median_ms != null &&
          p.icmp_rtt_median_ms != null &&
          Math.abs(p.rtt_median_ms - p.icmp_rtt_median_ms) >= 20,
      ),
    ).toBe(true);

    const latResp = handleFamilyPathMockRequest(
      new URL(
        "https://mock.test/api/family-path/latency-history?server_id=tokyo-edge-01&family=ipv6&hours=24",
      ),
    );
    const lat = LatencyHistoryResponseSchema.parse(await latResp!.json());
    expect(lat.points.some((p) => p.loss_avg_percent === 100 && p.rtt_median_avg_ms === null)).toBe(
      true,
    );

    const trig1 = TriggerResponseSchema.parse(
      await handleFamilyPathMockRequest(new URL("https://mock.test/api/family-path/trigger"), {
        method: "POST",
        body: JSON.stringify({ server_id: "tokyo-edge-01", family: "ipv4" }),
      })!.json(),
    );
    expect(trig1.already_active).toBe(false);

    const trig2 = TriggerResponseSchema.parse(
      await handleFamilyPathMockRequest(new URL("https://mock.test/api/family-path/trigger"), {
        method: "POST",
        body: JSON.stringify({ server_id: "tokyo-edge-01", family: "ipv4" }),
      })!.json(),
    );
    expect(trig2.already_active).toBe(true);
  });

  it("guards ICMP divergence against stale samples (>15m) and guides guests back to 24h on 7d 401", async () => {
    expect(
      icmpDivergenceMs(
        {
          probe_protocol: "udp-echo",
          rtt_median_ms: 70,
          icmp_rtt_median_ms: 40,
          latency_at: now,
          icmp_at: now - 5 * 60_000,
        },
        now,
      ),
    ).toBe(30);
    expect(
      icmpDivergenceMs(
        {
          probe_protocol: "udp-echo",
          rtt_median_ms: 70,
          icmp_rtt_median_ms: 40,
          latency_at: now,
          icmp_at: now - 16 * 60_000,
        },
        now,
      ),
    ).toBeNull();
    expect(
      icmpDivergenceMs(
        {
          probe_protocol: "udp-echo",
          rtt_median_ms: 70,
          icmp_rtt_median_ms: 40,
          latency_at: now,
          icmp_at: 0,
        },
        now,
      ),
    ).toBeNull();

    const staleIcmpPath: FamilyPath = {
      ...basePath,
      rtt_median_ms: 75,
      icmp_rtt_median_ms: 35,
      latency_at: now,
      icmp_at: now - 25 * 60_000,
    };
    mocks.getPaths.mockResolvedValue({
      can_trigger: false,
      bandwidth_interval_hours: 24,
      bandwidth_duration_seconds: 15,
      schedule: {
        duration_seconds: 15,
        interval_hours: 24,
        schedule_timezone: "Asia/Shanghai",
        schedule_hour: 21,
        schedule_minute: 0,
        window_minutes: 120,
      },
      paths: [staleIcmpPath],
    });
    mocks.getLatencyHistory.mockImplementation(async (_id: string, _family: string, h: number) => {
      if (h === 168) {
        throw new (ApiRequestError as unknown as new (msg: string, status: number) => Error)(
          "Unauthorized",
          401,
        );
      }
      return {
        server_id: "a",
        family: "ipv4",
        hours: 24,
        bucket_minutes: 10,
        points: [
          {
            bucket_start: now - 10 * 60_000,
            sample_count: 10,
            rtt_median_avg_ms: 22,
            rtt_p95_max_ms: 25,
            loss_avg_percent: 0,
            loss_max_percent: 0,
            icmp_sample_count: 2,
            icmp_rtt_median_avg_ms: 21,
            icmp_loss_avg_percent: 0,
            icmp_loss_max_percent: 0,
          },
        ],
      };
    });

    await act(async () =>
      root.render(
        createElement(
          QueryClientProvider,
          { client },
          createElement(
            MemoryRouter,
            { initialEntries: ["/server/a?section=home-path&family=ipv4"] },
            createElement(FamilyPathProvider, null, createElement(FamilyPathPanel, { id: "a" })),
          ),
        ),
      ),
    );
    await flush();

    // Stale ICMP (>15m) must NOT claim UDP/ICMP route split and must show stale badge
    expect(container.textContent).not.toContain("疑似 UDP/ICMP 路径分流");
    expect(container.textContent).toContain("数据较旧");
    expect(container.querySelectorAll('[data-testid="uplot-mock"]').length).toBeGreaterThanOrEqual(
      1,
    );

    // Switch latency chart to 7d -> receives 401 -> shows auth prompt + Back to 24h button
    const sevenDayBtn = [...container.querySelectorAll('.family-subchart button')].find(
      (btn) => btn.textContent === "7 天",
    ) as HTMLButtonElement | undefined;
    expect(sevenDayBtn).toBeDefined();
    await act(async () => {
      sevenDayBtn!.click();
    });
    await flush();

    expect(container.textContent).toContain("查看 7 天延迟历史需站长登录或只读口令");
    const backBtn = [...container.querySelectorAll("button")].find(
      (btn) => btn.textContent === "切回 24 小时",
    ) as HTMLButtonElement | undefined;
    expect(backBtn).toBeDefined();

    await act(async () => {
      backBtn!.click();
    });
    await flush();
    expect(container.textContent).not.toContain("查看 7 天延迟历史需站长登录或只读口令");
  });

  it("suppresses ICMP split/comparison when both UDP and ICMP stopped 43 minutes ago, and never fabricates 21:00–23:00 CST when schedule is null", async () => {
    const fortyThreeMinAgo = now - 43 * 60_000;
    expect(
      icmpDivergenceMs(
        {
          probe_protocol: "udp-echo",
          rtt_median_ms: 75,
          icmp_rtt_median_ms: 35,
          latency_at: fortyThreeMinAgo,
          icmp_at: fortyThreeMinAgo,
        },
        now,
      ),
    ).toBeNull();

    // Case 1: Both UDP and ICMP stopped 43 minutes ago with 40ms gap + legacy schedule: null (6h interval)
    mocks.getPaths.mockResolvedValue({
      can_trigger: false,
      bandwidth_interval_hours: 6,
      bandwidth_duration_seconds: 15,
      schedule: null,
      paths: [
        {
          ...basePath,
          probe_protocol: "udp-echo",
          vps_to_home_single_mbps: null,
          rtt_median_ms: 75,
          icmp_rtt_median_ms: 35,
          latency_at: fortyThreeMinAgo,
          icmp_at: fortyThreeMinAgo,
        },
      ],
    });

    await act(async () =>
      root.render(
        createElement(
          QueryClientProvider,
          { client },
          createElement(
            MemoryRouter,
            { initialEntries: ["/server/a?section=home-path&family=ipv4"] },
            createElement(FamilyPathProvider, null, createElement(FamilyPathPanel, { id: "a" })),
          ),
        ),
      ),
    );
    await flush();

    expect(container.textContent).not.toContain("疑似 UDP/ICMP 路径分流");
    expect(container.textContent).not.toContain("21:00–23:00 CST");
    expect(container.textContent).toContain("每 6 小时自动");
    expect(container.textContent).toContain("带宽每 6 小时自动测试");

    // Case 2: Both UDP (100% loss) and ICMP stopped 43 minutes ago -> must NOT render "UDP 100% 丢包 · ICMP ..."
    client.clear();
    mocks.getPaths.mockResolvedValue({
      can_trigger: false,
      bandwidth_interval_hours: 6,
      bandwidth_duration_seconds: 15,
      schedule: null,
      paths: [
        {
          ...basePath,
          latency_status: "error",
          rtt_median_ms: null,
          loss_percent: 100,
          icmp_rtt_median_ms: 35,
          latency_at: fortyThreeMinAgo,
          icmp_at: fortyThreeMinAgo,
        },
      ],
    });

    await act(async () =>
      root.render(
        createElement(
          QueryClientProvider,
          { client },
          createElement(
            MemoryRouter,
            { initialEntries: ["/server/a?section=home-path&family=ipv4"] },
            createElement(FamilyPathProvider, null, createElement(FamilyPathPanel, { id: "a" })),
          ),
        ),
      ),
    );
    await flush();

    expect(container.textContent).not.toContain("UDP 100% 丢包 · ICMP");
  });

  it("never mislabels legacy QUIC failures/RTT gaps as UDP 100% loss or UDP/ICMP route split, while keeping udp-echo diagnostics", async () => {
    // QUIC 100% light-probe failure with fresh ICMP 0.0 ms
    mocks.getPaths.mockResolvedValue({
      can_trigger: false,
      bandwidth_interval_hours: 6,
      bandwidth_duration_seconds: 15,
      schedule: null,
      paths: [
        {
          ...basePath,
          probe_protocol: "quic",
          latency_status: "error",
          rtt_median_ms: null,
          rtt_p95_ms: null,
          loss_percent: 100,
          latency_error: "all light probes failed",
          latency_at: now - 10_000,
          icmp_at: now - 20_000,
          icmp_rtt_median_ms: 0.0,
          icmp_loss_percent: 0,
        },
      ],
    });

    await act(async () =>
      root.render(
        createElement(
          QueryClientProvider,
          { client },
          createElement(
            MemoryRouter,
            { initialEntries: ["/server/a?section=home-path&family=ipv4"] },
            createElement(FamilyPathProvider, null, createElement(FamilyPathPanel, { id: "a" })),
          ),
        ),
      ),
    );
    await flush();

    expect(container.textContent).toContain("QUIC");
    expect(container.textContent).toContain("0.0 ms");
    expect(container.textContent).not.toContain("UDP 100% 丢包");
    expect(container.textContent).not.toContain("疑似 UDP/ICMP 路径分流");

    // QUIC fresh 90ms vs ICMP 20ms -> still must NOT claim UDP/ICMP route split
    client.clear();
    mocks.getPaths.mockResolvedValue({
      can_trigger: false,
      bandwidth_interval_hours: 6,
      bandwidth_duration_seconds: 15,
      schedule: null,
      paths: [
        {
          ...basePath,
          probe_protocol: "quic",
          latency_status: "ok",
          rtt_median_ms: 90,
          loss_percent: 0,
          latency_at: now - 10_000,
          icmp_at: now - 20_000,
          icmp_rtt_median_ms: 20,
          icmp_loss_percent: 0,
        },
      ],
    });
    await act(async () =>
      root.render(
        createElement(
          QueryClientProvider,
          { client },
          createElement(
            MemoryRouter,
            { initialEntries: ["/server/a?section=home-path&family=ipv4"] },
            createElement(FamilyPathProvider, null, createElement(FamilyPathPanel, { id: "a" })),
          ),
        ),
      ),
    );
    await flush();
    expect(container.textContent).toContain("QUIC");
    expect(container.textContent).toContain("20.0 ms");
    expect(container.textContent).not.toContain("疑似 UDP/ICMP 路径分流");

    // Positive control: udp-echo 100% loss + fresh ICMP 19.4 ms DOES show UDP 100% 丢包 · ICMP 19.4 ms
    client.clear();
    mocks.getPaths.mockResolvedValue({
      can_trigger: false,
      bandwidth_interval_hours: 24,
      bandwidth_duration_seconds: 15,
      schedule: null,
      paths: [
        {
          ...basePath,
          probe_protocol: "udp-echo",
          latency_status: "error",
          rtt_median_ms: null,
          loss_percent: 100,
          latency_at: now - 10_000,
          icmp_at: now - 20_000,
          icmp_rtt_median_ms: 19.4,
          icmp_loss_percent: 0,
        },
      ],
    });
    await act(async () =>
      root.render(
        createElement(
          QueryClientProvider,
          { client },
          createElement(
            MemoryRouter,
            { initialEntries: ["/server/a?section=home-path&family=ipv4"] },
            createElement(FamilyPathProvider, null, createElement(FamilyPathPanel, { id: "a" })),
          ),
        ),
      ),
    );
    await flush();
    expect(container.textContent).toContain("UDP 100% 丢包 · ICMP 19.4 ms");
  });

  it("parses omitted requested_at as null and preserves existing bandwidth_requested_at on already_active trigger", async () => {
    const parsed = TriggerResponseSchema.parse({
      success: true,
      queued: 0,
      already_active: true,
      status: "queued",
    });
    expect(parsed.requested_at).toBeNull();

    const originalRequestedAt = 1_700_000_123_000;
    mocks.getPaths.mockResolvedValueOnce({
      can_trigger: true,
      bandwidth_interval_hours: 24,
      bandwidth_duration_seconds: 15,
      schedule: null,
      paths: [
        {
          ...basePath,
          bandwidth_status: "ok",
          bandwidth_requested_at: originalRequestedAt,
        },
      ],
    });
    await mountCards();

    // Hold post-trigger refetch open so we inspect the exact optimistic setQueryData cache write
    let resolveRefetch!: (val: unknown) => void;
    mocks.getPaths.mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolveRefetch = r;
        }),
    );
    mocks.trigger.mockResolvedValueOnce(parsed);

    await act(async () => {
      await context.trigger("https://a.test", "a", "ipv4");
    });

    const cached = client.getQueryData<FamilySite[]>(["family-paths", true]);
    expect(cached?.[0]?.paths[0]?.bandwidth_requested_at).toBe(originalRequestedAt);
    expect(cached?.[0]?.paths[0]?.bandwidth_status).toBe("queued");

    await act(async () => {
      resolveRefetch({
        can_trigger: true,
        bandwidth_interval_hours: 24,
        bandwidth_duration_seconds: 15,
        schedule: null,
        paths: [
          {
            ...basePath,
            bandwidth_status: "queued",
            bandwidth_requested_at: originalRequestedAt,
          },
        ],
      });
    });
    await flush();
  });
});
