import type {
  BandwidthDetails,
  FamilyPath,
  FamilySchedule,
  IpFamily,
  LatencyHistoryPoint,
  PathPoint,
} from "./api";

const SCHEDULE: FamilySchedule = {
  duration_seconds: 15,
  interval_hours: 24,
  schedule_timezone: "Asia/Shanghai",
  schedule_hour: 21,
  schedule_minute: 0,
  timezone: null,
  hour: null,
  minute: null,
  window_minutes: 120,
  max_auto_attempts: 3,
  retry_delay_minutes: 15,
  single_stream_seconds: 6,
  multi_stream_seconds: 10,
  upload_seconds: 5,
  warmup_seconds: 2,
  multi_streams: 4,
};

function makeV2Details(
  singleRate: number | null,
  multiRate: number | null,
  upRate: number | null,
  icmpRtt = 21.2,
  icmpLost = 0,
): BandwidthDetails {
  return {
    version: 2,
    duration_seconds: null,
    warmup_seconds: 2,
    multi_streams: 4,
    vps_to_home_single: {
      seconds: 6,
      sent_bytes: 184_800_000,
      retransmits: singleRate == null ? null : Math.round(singleRate * 128),
      mss_bytes: singleRate == null ? null : 1448,
      mss_source: singleRate == null ? null : "control_tcp_mss_default",
      retransmit_rate_pct: singleRate,
    },
    vps_to_home: {
      seconds: 10,
      sent_bytes: 855_600_000,
      retransmits: multiRate == null ? 310 : Math.round(multiRate * 590),
      mss_bytes: multiRate == null ? null : 1448,
      mss_source: multiRate == null ? null : "control_tcp_mss_default",
      retransmit_rate_pct: multiRate,
    },
    home_to_vps: {
      seconds: 5,
      sent_bytes: 47_750_000,
      retransmits: upRate == null ? 42 : Math.round(upRate * 33),
      mss_bytes: upRate == null ? null : 1448,
      mss_source: upRate == null ? null : "control_tcp_mss_default",
      retransmit_rate_pct: upRate,
    },
    icmp: {
      sent: 20,
      received: Math.max(0, 20 - icmpLost),
      rtt_avg_ms: icmpRtt + 0.3,
      rtt_mdev_ms: 0.6,
      rtt_median_ms: icmpRtt,
      rtt_p95_ms: icmpRtt + 1.8,
      jitter_ms: 0.5,
      loss_percent: (Math.max(0, icmpLost) * 100) / 20,
    },
  };
}

function makeLegacyDetails(downRetrans: number, upRetrans: number, icmpRtt = 42.1): BandwidthDetails {
  return {
    version: null,
    duration_seconds: 15,
    warmup_seconds: 2,
    multi_streams: null,
    vps_to_home_single: null,
    vps_to_home: {
      seconds: 15,
      sent_bytes: null,
      retransmits: downRetrans,
      mss_bytes: null,
      mss_source: null,
      retransmit_rate_pct: null,
    },
    home_to_vps: {
      seconds: 15,
      sent_bytes: null,
      retransmits: upRetrans,
      mss_bytes: null,
      mss_source: null,
      retransmit_rate_pct: null,
    },
    icmp: {
      sent: 30,
      received: 30,
      rtt_avg_ms: icmpRtt,
      rtt_mdev_ms: 1.1,
      rtt_median_ms: null,
      rtt_p95_ms: null,
      jitter_ms: null,
      loss_percent: null,
    },
  };
}

const activeMockState = new Map<string, { status: "queued" | "testing"; startedAt: number }>();

function buildBandwidthHistory(serverId: string, family: IpFamily, now: number): PathPoint[] {
  const day = 86_400_000;
  const anchor = now - 2 * 3_600_000;
  const isHighLoss = serverId === "tokyo-edge-01" && family === "ipv6";
  const isLegacyOnly = serverId === "fra-build-03" && family === "ipv6";
  const baseSingle = isHighLoss ? 31.4 : serverId === "hk-api-02" ? 312.5 : 246.8;
  const baseMulti = isHighLoss ? 198.2 : serverId === "hk-api-02" ? 790.2 : 684.5;
  const baseUp = isHighLoss ? 68.1 : 76.4;

  const points: PathPoint[] = [];
  for (let d = 7; d >= 0; d -= 1) {
    const observedAt = anchor - d * day;
    const wave = Math.sin(d * 0.9) * 0.08;
    // Older days (d >= 5) simulate historical legacy v1 records in D1 without single-stream or version=2
    if (d >= 5 || isLegacyOnly) {
      points.push({
        observed_at: observedAt,
        vps_to_home_single_mbps: null,
        vps_to_home_mbps: Number((baseMulti * (0.94 + wave)).toFixed(2)),
        home_to_vps_mbps: Number((baseUp * (0.97 - wave * 0.4)).toFixed(2)),
        status: "ok",
        error: null,
        slot_id: null,
        source: null,
        bandwidth_details: makeLegacyDetails(isHighLoss ? 640 : 28, 19, isHighLoss ? 43.2 : 21.4),
      });
      continue;
    }

    if (d === 3 && isHighLoss) {
      points.push({
        observed_at: observedAt,
        vps_to_home_single_mbps: null,
        vps_to_home_mbps: null,
        home_to_vps_mbps: null,
        status: "error",
        error: "iperf3 single-stream reverse window timed out after 45s",
        slot_id: "2026-11-28T21:00+08:00",
        source: "auto",
        bandwidth_details: null,
      });
      continue;
    }

    points.push({
      observed_at: observedAt,
      vps_to_home_single_mbps: Number((baseSingle * (1 + wave)).toFixed(2)),
      vps_to_home_mbps: Number((baseMulti * (1 + wave * 0.6)).toFixed(2)),
      home_to_vps_mbps: Number((baseUp * (1 - wave * 0.3)).toFixed(2)),
      status: "ok",
      error: null,
      slot_id: `slot-${d}`,
      source: d === 0 ? "manual" : "auto",
      bandwidth_details: makeV2Details(
        serverId === "fra-build-03" ? null : isHighLoss ? 4.85 : 0.12,
        serverId === "fra-build-03" ? null : isHighLoss ? 6.4 : 0.58,
        serverId === "fra-build-03" ? null : isHighLoss ? 1.9 : 1.14,
        isHighLoss ? 41.5 : 21.2,
        isHighLoss ? 1 : 0,
      ),
    });
  }
  return points;
}

function buildLatencyHistory(
  serverId: string,
  family: IpFamily,
  hours: number,
  now: number,
): { bucketMinutes: number; points: LatencyHistoryPoint[] } {
  const bucketMinutes = hours >= 168 ? 60 : 10;
  const stepMs = bucketMinutes * 60_000;
  const count = Math.floor((hours * 60) / bucketMinutes);
  const alignedEnd = Math.floor(now / stepMs) * stepMs;
  const points: LatencyHistoryPoint[] = [];

  for (let i = count - 1; i >= 0; i -= 1) {
    const bucketStart = alignedEnd - i * stepMs;
    // Simulate a brief 2-bucket collector maintenance gap around 65% of the window
    if (i === Math.floor(count * 0.65) || i === Math.floor(count * 0.65) + 1) {
      continue;
    }

    const phase = i / 9;

    // Scenario A: hk-api-02 has 100% UDP blackout in the recent 12 buckets while ICMP remains reachable!
    if (serverId === "hk-api-02" && i < 12) {
      points.push({
        bucket_start: bucketStart,
        sample_count: bucketMinutes,
        rtt_median_avg_ms: null,
        rtt_p95_max_ms: null,
        loss_avg_percent: 100,
        loss_max_percent: 100,
        icmp_sample_count: Math.max(1, Math.floor(bucketMinutes / 5)),
        icmp_rtt_median_avg_ms: Number((19.4 + Math.sin(phase) * 0.8).toFixed(1)),
        icmp_loss_avg_percent: 0,
        icmp_loss_max_percent: 0,
      });
      continue;
    }

    // Scenario B: tokyo-edge-01 ipv6 shows UDP/ICMP ~25ms route split + evening congestion + 100% blackout spike!
    if (serverId === "tokyo-edge-01" && family === "ipv6") {
      if (i === 18 || i === 19) {
        points.push({
          bucket_start: bucketStart,
          sample_count: bucketMinutes,
          rtt_median_avg_ms: null,
          rtt_p95_max_ms: null,
          loss_avg_percent: 100,
          loss_max_percent: 100,
          icmp_sample_count: Math.max(1, Math.floor(bucketMinutes / 5)),
          icmp_rtt_median_avg_ms: 44.2,
          icmp_loss_avg_percent: 15,
          icmp_loss_max_percent: 25,
        });
        continue;
      }
      const evening = i % 36 < 10;
      const udpP50 = Number((64 + Math.sin(phase) * 9 + (evening ? 14 : 0)).toFixed(1));
      const udpP95 = Number((udpP50 + 26 + (evening ? 22 : 6)).toFixed(1));
      const lossAvg = evening ? 22.5 : i % 7 === 0 ? 4.5 : 0;
      const lossMax = evening ? 45 : i % 7 === 0 ? 20 : 0;
      points.push({
        bucket_start: bucketStart,
        sample_count: bucketMinutes,
        rtt_median_avg_ms: udpP50,
        rtt_p95_max_ms: udpP95,
        loss_avg_percent: lossAvg,
        loss_max_percent: lossMax,
        icmp_sample_count: Math.max(1, Math.floor(bucketMinutes / 5)),
        icmp_rtt_median_avg_ms: Number((41.2 + Math.sin(phase) * 2.1).toFixed(1)),
        icmp_loss_avg_percent: evening ? 5 : 0,
        icmp_loss_max_percent: evening ? 10 : 0,
      });
      continue;
    }

    // Default healthy / mild loss profile
    const baseRtt = serverId === "fra-build-03" ? 162 : serverId === "hk-api-02" ? 20.5 : 21.8;
    const baseIcmp = serverId === "fra-build-03" ? 140.2 : baseRtt - 0.6;
    const spike = i % 29 === 4;
    const udpP50 = Number((baseRtt + Math.sin(phase) * 2.4 + (spike ? 8 : 0)).toFixed(1));
    points.push({
      bucket_start: bucketStart,
      sample_count: bucketMinutes,
      rtt_median_avg_ms: udpP50,
      rtt_p95_max_ms: Number((udpP50 + (spike ? 19.5 : 3.2)).toFixed(1)),
      loss_avg_percent: spike ? 3.5 : 0,
      loss_max_percent: spike ? 15 : 0,
      icmp_sample_count: Math.max(1, Math.floor(bucketMinutes / 5)),
      icmp_rtt_median_avg_ms: Number((baseIcmp + Math.sin(phase) * 1.4).toFixed(1)),
      icmp_loss_avg_percent: 0,
      icmp_loss_max_percent: 0,
    });
  }

  return { bucketMinutes, points };
}

function buildSnapshotPaths(includeSparkline: boolean, now: number): FamilyPath[] {
  const rawPaths: FamilyPath[] = [
    {
      server_id: "tokyo-edge-01",
      server_name: "Tokyo Edge",
      family: "ipv4",
      ip_address: "203.0.113.10",
      probe_protocol: "udp-echo",
      latency_status: "ok",
      latency_at: now - 18_000,
      rtt_median_ms: 21.8,
      rtt_p95_ms: 24.6,
      loss_percent: 0,
      jitter_ms: 0.9,
      latency_error: "",
      icmp_at: now - 90_000,
      icmp_rtt_median_ms: 21.2,
      icmp_rtt_p95_ms: 22.8,
      icmp_loss_percent: 0,
      icmp_jitter_ms: 0.5,
      bandwidth_status: "ok",
      bandwidth_requested_at: 0,
      bandwidth_started_at: now - 2 * 3_600_000 - 32_000,
      bandwidth_at: now - 2 * 3_600_000,
      vps_to_home_single_mbps: 246.8,
      vps_to_home_mbps: 684.5,
      home_to_vps_mbps: 76.4,
      bandwidth_error: "",
      bandwidth_slot_id: "2026-12-01T21:00+08:00",
      bandwidth_source: "auto",
      bandwidth_attempt: 1,
      sparkline: includeSparkline ? buildBandwidthHistory("tokyo-edge-01", "ipv4", now) : undefined,
      bandwidth_details: makeV2Details(0.12, 0.58, 1.14, 21.2, 0),
    },
    {
      server_id: "tokyo-edge-01",
      server_name: "Tokyo Edge",
      family: "ipv6",
      ip_address: "2001:db8:10::343",
      probe_protocol: "udp-echo",
      latency_status: "ok",
      latency_at: now - 18_000,
      rtt_median_ms: 68.4,
      rtt_p95_ms: 112.0,
      loss_percent: 25,
      jitter_ms: 14.2,
      latency_error: "",
      icmp_at: now - 90_000,
      icmp_rtt_median_ms: 41.5,
      icmp_rtt_p95_ms: 46.0,
      icmp_loss_percent: 5,
      icmp_jitter_ms: 2.8,
      bandwidth_status: "ok",
      bandwidth_requested_at: 0,
      bandwidth_started_at: now - 2 * 3_600_000 - 35_000,
      bandwidth_at: now - 2 * 3_600_000,
      vps_to_home_single_mbps: 31.4,
      vps_to_home_mbps: 198.2,
      home_to_vps_mbps: 68.1,
      bandwidth_error: "",
      bandwidth_slot_id: "2026-12-01T21:00+08:00",
      bandwidth_source: "auto",
      bandwidth_attempt: 1,
      sparkline: includeSparkline ? buildBandwidthHistory("tokyo-edge-01", "ipv6", now) : undefined,
      bandwidth_details: makeV2Details(4.85, 6.4, 1.9, 41.5, 1),
    },
    {
      server_id: "hk-api-02",
      server_name: "HK API",
      family: "ipv4",
      ip_address: "198.51.100.28",
      probe_protocol: "udp-echo",
      latency_status: "error",
      latency_at: now - 22_000,
      rtt_median_ms: null,
      rtt_p95_ms: null,
      loss_percent: 100,
      jitter_ms: null,
      latency_error: "all udp echo probes timed out",
      icmp_at: now - 110_000,
      icmp_rtt_median_ms: 19.4,
      icmp_rtt_p95_ms: 20.9,
      icmp_loss_percent: 0,
      icmp_jitter_ms: 0.4,
      bandwidth_status: "ok",
      bandwidth_requested_at: 0,
      bandwidth_started_at: now - 5 * 3_600_000 - 30_000,
      bandwidth_at: now - 5 * 3_600_000,
      vps_to_home_single_mbps: 312.5,
      vps_to_home_mbps: 790.2,
      home_to_vps_mbps: 78.9,
      bandwidth_error: "",
      bandwidth_slot_id: "2026-12-01T21:00+08:00",
      bandwidth_source: "auto",
      bandwidth_attempt: 1,
      sparkline: includeSparkline ? buildBandwidthHistory("hk-api-02", "ipv4", now) : undefined,
      bandwidth_details: makeV2Details(0.08, 0.41, 0.95, 19.4, 0),
    },
    {
      server_id: "fra-build-03",
      server_name: "Frankfurt Build",
      family: "ipv4",
      ip_address: "192.0.2.77",
      probe_protocol: "udp-echo",
      latency_status: "ok",
      latency_at: now - 25_000,
      rtt_median_ms: 162.4,
      rtt_p95_ms: 179.0,
      loss_percent: 5,
      jitter_ms: 4.1,
      latency_error: "",
      icmp_at: now - 120_000,
      icmp_rtt_median_ms: 140.2,
      icmp_rtt_p95_ms: 144.8,
      icmp_loss_percent: 0,
      icmp_jitter_ms: 1.3,
      bandwidth_status: "ok",
      bandwidth_requested_at: 0,
      bandwidth_started_at: now - 6 * 3_600_000 - 30_000,
      bandwidth_at: now - 6 * 3_600_000,
      vps_to_home_single_mbps: 94.2,
      vps_to_home_mbps: 412.6,
      home_to_vps_mbps: 64.5,
      bandwidth_error: "",
      bandwidth_slot_id: "2026-12-01T21:00+08:00",
      bandwidth_source: "auto",
      bandwidth_attempt: 1,
      sparkline: includeSparkline ? buildBandwidthHistory("fra-build-03", "ipv4", now) : undefined,
      bandwidth_details: makeV2Details(null, null, null, 140.2, 0),
    },
    {
      server_id: "fra-build-03",
      server_name: "Frankfurt Build",
      family: "ipv6",
      ip_address: "2001:db8:de::77",
      probe_protocol: "quic",
      latency_status: "ok",
      latency_at: now - 25_000,
      rtt_median_ms: 174.0,
      rtt_p95_ms: 196.5,
      loss_percent: 10,
      jitter_ms: 6.8,
      latency_error: "",
      icmp_at: 0,
      icmp_rtt_median_ms: null,
      icmp_rtt_p95_ms: null,
      icmp_loss_percent: null,
      icmp_jitter_ms: null,
      bandwidth_status: "ok",
      bandwidth_requested_at: 0,
      bandwidth_started_at: now - 8 * 3_600_000 - 34_000,
      bandwidth_at: now - 8 * 3_600_000,
      vps_to_home_single_mbps: null,
      vps_to_home_mbps: 326.4,
      home_to_vps_mbps: 59.8,
      bandwidth_error: "",
      bandwidth_slot_id: null,
      bandwidth_source: null,
      bandwidth_attempt: null,
      sparkline: includeSparkline ? buildBandwidthHistory("fra-build-03", "ipv6", now) : undefined,
      bandwidth_details: makeLegacyDetails(48, 15, 168.4),
    },
    {
      server_id: "sg-backup-04",
      server_name: "Singapore Backup",
      family: "ipv4",
      ip_address: "198.51.100.99",
      probe_protocol: "udp-echo",
      latency_status: "error",
      latency_at: now - 40 * 60_000,
      rtt_median_ms: null,
      rtt_p95_ms: null,
      loss_percent: 100,
      jitter_ms: null,
      latency_error: "host offline: all udp echo probes timed out",
      icmp_at: now - 40 * 60_000,
      icmp_rtt_median_ms: null,
      icmp_rtt_p95_ms: null,
      icmp_loss_percent: 100,
      icmp_jitter_ms: null,
      bandwidth_status: "error",
      bandwidth_requested_at: 0,
      bandwidth_started_at: now - 3 * 3_600_000,
      bandwidth_at: now - 27 * 3_600_000,
      vps_to_home_single_mbps: 158.0,
      vps_to_home_mbps: 510.4,
      home_to_vps_mbps: 71.2,
      bandwidth_error: "iperf3 reverse stream timed out after 45s",
      bandwidth_slot_id: "2026-12-01T21:00+08:00",
      bandwidth_source: "auto",
      bandwidth_attempt: 3,
      sparkline: includeSparkline ? buildBandwidthHistory("sg-backup-04", "ipv4", now) : undefined,
      bandwidth_details: makeV2Details(0.31, 0.88, 1.42, 54.0, 0),
    },
  ];

  return rawPaths.map((p) => {
    const key = `${p.server_id}:${p.family}`;
    const override = activeMockState.get(key);
    if (!override) return p;
    if (now - override.startedAt > 20_000) {
      activeMockState.delete(key);
      return { ...p, bandwidth_status: "ok", bandwidth_at: now };
    }
    return {
      ...p,
      bandwidth_status: override.status,
      bandwidth_started_at: override.startedAt,
      bandwidth_requested_at: override.startedAt,
    };
  });
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function handleFamilyPathMockRequest(url: URL, init?: RequestInit): Response | null {
  if (!url.pathname.startsWith("/api/family-path")) return null;
  const now = Date.now();
  const guestMode = new URLSearchParams(window.location.search).get("guest") === "1";

  if (url.pathname === "/api/family-path") {
    const withSparkline = url.searchParams.get("include_sparkline") === "1";
    return jsonResponse({
      can_trigger: !guestMode,
      bandwidth_interval_hours: 24,
      bandwidth_duration_seconds: null,
      schedule: SCHEDULE,
      paths: buildSnapshotPaths(withSparkline, now),
    });
  }

  if (url.pathname === "/api/family-path/history") {
    const serverId = url.searchParams.get("server_id") ?? "tokyo-edge-01";
    const family = (url.searchParams.get("family") === "ipv6" ? "ipv6" : "ipv4") as IpFamily;
    return jsonResponse({
      points: buildBandwidthHistory(serverId, family, now),
    });
  }

  if (url.pathname === "/api/family-path/latency-history") {
    const serverId = url.searchParams.get("server_id") ?? "tokyo-edge-01";
    const family = (url.searchParams.get("family") === "ipv6" ? "ipv6" : "ipv4") as IpFamily;
    const hours = Number(url.searchParams.get("hours")) === 168 ? 168 : 24;
    if (guestMode && hours > 24 && !window.localStorage.getItem("jwt_token")) {
      return jsonResponse({ error: "Unauthorized", code: 401 }, 401);
    }
    const { bucketMinutes, points } = buildLatencyHistory(serverId, family, hours, now);
    return jsonResponse({
      server_id: serverId,
      family,
      hours,
      bucket_minutes: bucketMinutes,
      points,
    });
  }

  if (url.pathname === "/api/family-path/trigger" && init?.method?.toUpperCase() === "POST") {
    const body = JSON.parse(String(init.body ?? "{}")) as {
      server_id?: string;
      family?: IpFamily;
    };
    const paths = buildSnapshotPaths(false, now).filter(
      (p) =>
        (!body.server_id || p.server_id === body.server_id) &&
        (!body.family || p.family === body.family),
    );
    const alreadyActive =
      paths.length > 0 &&
      paths.every((p) => activeMockState.has(`${p.server_id}:${p.family}`));
    if (alreadyActive) {
      return jsonResponse({
        success: true,
        queued: 0,
        requested_at: now,
        already_active: true,
        status: "testing",
      });
    }
    for (const p of paths) {
      activeMockState.set(`${p.server_id}:${p.family}`, { status: "testing", startedAt: now });
    }
    return jsonResponse({
      success: true,
      queued: paths.length,
      requested_at: now,
      already_active: false,
      status: "testing",
    });
  }

  return null;
}
