/**
 * Aggregator: start/stop all drivers, enable/disable per driver, getAllSnapshots().
 */
import type { AllSnapshots, DriverName } from "./types";
import { BTCDriver } from "./BTCDriver";
import { GoldDriver } from "./GoldDriver";
import { WikiDriver } from "./WikiDriver";
import { GDELTDriver } from "./GDELTDriver";
import { USGSDriver } from "./USGSDriver";
import { NOAADriver } from "./NOAADriver";
import { SWPCDriver } from "./SWPCDriver";
import { AtmosphereDriver } from "./AtmosphereDriver";
import { CybermapDriver } from "./CybermapDriver";
import { NatureEventDriver } from "./NatureEventDriver";

const DRIVER_MAP = {
  btc: BTCDriver,
  gold: GoldDriver,
  wiki: WikiDriver,
  gdelt: GDELTDriver,
  usgs: USGSDriver,
  noaa: NOAADriver,
  swpc: SWPCDriver,
  cybermap: CybermapDriver,
} as const;

const DRIVERS = Object.values(DRIVER_MAP);

function start() {
  for (const d of DRIVERS) d.start();
  AtmosphereDriver.start();
  CybermapDriver.start();
  NatureEventDriver.start();
}

function stop() {
  NatureEventDriver.stop();
  CybermapDriver.stop();
  AtmosphereDriver.stop();
  for (const d of DRIVERS) d.stop();
}

function setDriverEnabled(name: DriverName, on: boolean) {
  const d = DRIVER_MAP[name];
  if (d) on ? d.enable() : d.disable();
}

function getDriverEnabled(name: DriverName): boolean {
  const d = DRIVER_MAP[name];
  return d ? d.isEnabled() : false;
}

function getAllSnapshots(): AllSnapshots {
  return {
    btc: BTCDriver.getSnapshot(),
    gold: GoldDriver.getSnapshot(),
    wiki: WikiDriver.getSnapshot(),
    gdelt: GDELTDriver.getSnapshot(),
    usgs: USGSDriver.getSnapshot(),
    noaa: NOAADriver.getSnapshot(),
    swpc: SWPCDriver.getSnapshot(),
    atmosphere: AtmosphereDriver.getSnapshot(),
    cybermap: CybermapDriver.getSnapshot(),
    nature: NatureEventDriver.getSnapshot(),
  };
}

export const DataDrivers = {
  start,
  stop,
  setDriverEnabled,
  getDriverEnabled,
  getAllSnapshots,
  /** Dev-only: simulate nature event for testing decay. */
  simulateNatureEvent: NatureEventDriver.simulateEvent,
};
