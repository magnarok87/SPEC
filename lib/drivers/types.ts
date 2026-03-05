/**
 * Data Drivers Debug Panel — snapshot types (JSON-serializable).
 * All snapshots extend DriverSnapshotBase for consistent status + error + meta.
 */

export type DriverName =
  | "btc"
  | "gold"
  | "wiki"
  | "gdelt"
  | "usgs"
  | "noaa"
  | "swpc"
  | "cybermap";

/** Canonical status: connecting (trying), ok (healthy), error (failed or disabled). */
export type DriverStatus = "connecting" | "ok" | "error";

export interface DriverError {
  code?: string | number;
  message: string;
}

export interface DriverMeta {
  upstream?: string;
  httpStatus?: number;
  cached?: boolean;
}

/** Shared base for all driver snapshots. */
export interface DriverSnapshotBase {
  status: DriverStatus;
  lastUpdateMs: number | null;
  error?: DriverError;
  meta?: DriverMeta;
}

export interface BTCSnapshot extends DriverSnapshotBase {
  name: "btc";
  connected?: boolean;
  lastPrice: number | null;
  tradesPerSec: number;
  /** EWMA of trade rate (tps), for display */
  tradesPerSecEWMA: number;
  volProxy: number;
  /** EWMA of |log(p/pPrev)|, for influence */
  volAbsEWMA: number;
  /** EWMA of signed log return (log p/pPrev), alpha ~0.2 */
  signedRetEwma: number;
  /** Short debug line for "Last: …" (e.g. "trade: 43123.2 @ 10:41:12"). */
  lastDescriptor?: string;
}

export interface GoldSnapshot extends DriverSnapshotBase {
  name: "gold";
  connected?: boolean;
  lastPrice: number | null;
  tradesPerSec: number;
  tradesPerSecEWMA: number;
  volProxy: number;
  volAbsEWMA: number;
  /** EWMA of signed log return; slower alpha than BTC (macro tempo) */
  signedRetEwma: number;
  lastDescriptor?: string;
}

export interface WikiSnapshot extends DriverSnapshotBase {
  name: "wiki";
  connected?: boolean;
  eventsPerSec: number;
  /** EWMA of events/sec, for influence ratio */
  eventsPerSecEWMA: number;
  lastTitle: string | null;
  lastWiki: string | null;
  anonCountPerMin: number;
  lastDescriptor?: string;
}

export interface GDELTSnapshot extends DriverSnapshotBase {
  name: "gdelt";
  lastHeadline: string | null;
  lastSource?: string;
  docsCountWindow: number;
  flowFast: number;
  flowSlow: number;
  newPerPoll: number;
  lastDescriptor?: string;
}

export interface USGSSnapshot extends DriverSnapshotBase {
  name: "usgs";
  lastMag: number | null;
  lastPlace: string | null;
  lastTime: string | null;
  countLastHour: number;
}

export interface NOAASnapshot extends DriverSnapshotBase {
  name: "noaa";
  activeCount: number;
  lastEventType: string | null;
  lastArea: string | null;
}

export interface SWPCSnapshot extends DriverSnapshotBase {
  name: "swpc";
  kpIndex: number | null;
}

/** Flight traffic atmospheric stress (ADS-B derived). Replaces METAR/wind. */
export interface AtmosphereSnapshot extends DriverSnapshotBase {
  name: "atmosphere";
  /** EWMA of raw stress from API (before calibration). */
  stressRaw: number;
  aircraftCount: number;
  lastDescriptor?: string;
}

/** Kaspersky Cybermap: high-freq global cyberthreat pressure (flow/s + variance). */
export interface CybermapSnapshot extends DriverSnapshotBase {
  name: "cybermap";
  /** Flow (detections per second), rate of change of raw count. */
  flowPerSecond: number;
  /** Rolling variance of flow (pressure). */
  flowVariance: number;
  /** Last raw count from API (for reset handling). */
  rawCount: number;
  lastDescriptor?: string;
}

/** Aggregated nature signal from USGS + NOAA + SWPC (energy, turbulence, lastEvent). */
export interface NatureEventSnapshot {
  status: DriverStatus;
  lastUpdateMs: number | null;
  energy: number;
  turbulence: number;
  lastEventText: string | null;
  lastTriggerMs: number | null;
  meta?: { quakeCountLastHour?: number; nwsActiveCount?: number; kpIndex?: number | null };
  error?: DriverError;
  lastDescriptor?: string;
}

export type DriverSnapshot =
  | BTCSnapshot
  | GoldSnapshot
  | WikiSnapshot
  | GDELTSnapshot
  | USGSSnapshot
  | NOAASnapshot
  | SWPCSnapshot
  | AtmosphereSnapshot
  | CybermapSnapshot;

export interface AllSnapshots {
  btc: BTCSnapshot;
  gold: GoldSnapshot;
  wiki: WikiSnapshot;
  gdelt: GDELTSnapshot;
  usgs: USGSSnapshot;
  noaa: NOAASnapshot;
  swpc: SWPCSnapshot;
  atmosphere: AtmosphereSnapshot;
  cybermap: CybermapSnapshot;
  /** Primary aggregated nature signal (raw usgs/noaa/swpc kept for debug). */
  nature: NatureEventSnapshot;
}
