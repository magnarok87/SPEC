/**
 * Centralized logger with throttling and environment gating
 * Only logs in development when NEXT_PUBLIC_DEBUG=1
 */

const DEBUG_ENABLED = 
  typeof process !== 'undefined' && 
  process.env.NODE_ENV === 'development' && 
  process.env.NEXT_PUBLIC_DEBUG === '1';

// Throttle map: key -> last log time
const throttleMap = new Map<string, number>();
const onceSet = new Set<string>();

// Message deduplication (hash -> last seen time)
const messageDedup = new Map<string, number>();
const DEDUP_WINDOW_MS = 1000; // 1 second window

function hashMessage(level: string, message: string): string {
  return `${level}:${message}`;
}

function shouldDedupe(level: string, message: string): boolean {
  const hash = hashMessage(level, message);
  const now = Date.now();
  const lastSeen = messageDedup.get(hash);
  
  if (lastSeen && (now - lastSeen) < DEDUP_WINDOW_MS) {
    return true; // Skip duplicate
  }
  
  messageDedup.set(hash, now);
  return false;
}

export const logger = {
  /**
   * Throttled log - only logs once per key per ms interval
   */
  throttle(key: string, ms: number, level: 'log' | 'warn' | 'error', message: string, data?: any): void {
    if (!DEBUG_ENABLED) return;
    
    const now = Date.now();
    const last = throttleMap.get(key);
    
    if (last && (now - last) < ms) {
      return; // Throttled
    }
    
    throttleMap.set(key, now);
    
    if (shouldDedupe(level, message)) return;
    
    if (level === 'log') console.log(message, data);
    else if (level === 'warn') console.warn(message, data);
    else if (level === 'error') console.error(message, data);
  },
  
  /**
   * Once log - only logs once per key (ever)
   */
  once(key: string, level: 'log' | 'warn' | 'error', message: string, data?: any): void {
    if (!DEBUG_ENABLED) return;
    if (onceSet.has(key)) return;
    
    onceSet.add(key);
    
    if (shouldDedupe(level, message)) return;
    
    if (level === 'log') console.log(message, data);
    else if (level === 'warn') console.warn(message, data);
    else if (level === 'error') console.error(message, data);
  },
  
  /**
   * Regular log (always in dev, never in prod)
   */
  log(message: string, data?: any): void {
    if (!DEBUG_ENABLED) return;
    if (shouldDedupe('log', message)) return;
    console.log(message, data);
  },
  
  /**
   * Warning (always in dev, always in prod)
   */
  warn(message: string, data?: any): void {
    if (shouldDedupe('warn', message)) return;
    console.warn(message, data);
  },
  
  /**
   * Error (always in dev, always in prod)
   */
  error(message: string, data?: any): void {
    if (shouldDedupe('error', message)) return;
    console.error(message, data);
  },
  
  /**
   * Info (only in dev with DEBUG=1)
   */
  info(message: string, data?: any): void {
    if (!DEBUG_ENABLED) return;
    if (shouldDedupe('log', message)) return;
    console.info(message, data);
  },
};
