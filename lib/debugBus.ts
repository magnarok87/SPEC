type Level = "log" | "warn" | "error";

export type DebugEntry = {
  id: number;
  ts: number;
  level: Level;
  message: string;
  data?: any;
};

type Listener = (e: DebugEntry) => void;

let listeners: Listener[] = [];
let counter = 0;

export const debugBus = {
  emit(level: Level, message: string, data?: any) {
    const entry: DebugEntry = {
      id: ++counter,
      ts: Date.now(),
      level,
      message,
      data,
    };
    listeners.forEach((l) => l(entry));
  },

  log(msg: string, data?: any) {
    this.emit("log", msg, data);
  },
  warn(msg: string, data?: any) {
    this.emit("warn", msg, data);
  },
  error(msg: string, data?: any) {
    this.emit("error", msg, data);
  },

  subscribe(fn: Listener) {
    listeners.push(fn);
    return () => {
      listeners = listeners.filter((l) => l !== fn);
    };
  },
};
