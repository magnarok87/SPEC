"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";

type PerfHudProps = {
  renderer: THREE.WebGLRenderer | null;
  canvas: HTMLCanvasElement | null;
  getMode?: () => string | null; // Optional: get current mode (REST/ANIM)
};

export default function PerfHud({ renderer, canvas, getMode }: PerfHudProps) {
  const [visible, setVisible] = useState(false);
  const [stats, setStats] = useState({
    fps: 0,
    avgFps: 0,
    frameTime: 0,
    canvasWidth: 0,
    canvasHeight: 0,
    windowWidth: 0,
    windowHeight: 0,
    devicePixelRatio: 1,
    rendererPixelRatio: 1,
    frameCount: 0,
    renderCalls: 0,
    triangles: 0,
    points: 0,
    lines: 0,
    geometries: 0,
    textures: 0,
    programs: 0,
    memoryUsed: 0,
    memoryTotal: 0,
    longFrames: 0,
    maxDt: 0,
    mode: "N/A",
  });

  const frameCountRef = useRef(0);
  const lastTimeRef = useRef(performance.now());
  const fpsHistoryRef = useRef<number[]>([]);
  const dtHistoryRef = useRef<number[]>([]);
  const longFramesRef = useRef(0);
  const maxDtRef = useRef(0);
  const rafIdRef = useRef<number | null>(null);
  const updateIntervalRef = useRef<number | null>(null);

  // Check localStorage for perf overlay visibility
  useEffect(() => {
    const checkVisibility = () => {
      const enabled = localStorage.getItem("spec:perf") === "1" || 
                      (process.env.NODE_ENV === "development" && localStorage.getItem("spec:perf") !== "0");
      setVisible(enabled);
    };

    checkVisibility();
    // Check every second for changes
    const interval = setInterval(checkVisibility, 1000);
    return () => clearInterval(interval);
  }, []);

  // FPS tracking (runs every frame, but only updates stats periodically)
  useEffect(() => {
    if (!visible) return;

    let lastFrameTime = performance.now();
    const fpsHistory: number[] = [];
    const dtHistory: number[] = [];
    const longFrameTimestamps: number[] = []; // Timestamps of long frames
    let maxDt = 0;
    const LONG_FRAME_THRESHOLD = 33; // 33ms = ~30fps threshold
    const HISTORY_SIZE = 60; // Keep last 60 frames (~1s at 60fps)
    const LONG_FRAME_WINDOW_MS = 10000; // 10 seconds

    const measureFrame = () => {
      const now = performance.now();
      const dt = now - lastFrameTime;
      lastFrameTime = now;

      // Track FPS
      const fps = dt > 0 ? 1000 / dt : 0;
      fpsHistory.push(fps);
      if (fpsHistory.length > HISTORY_SIZE) fpsHistory.shift();

      // Track frame time
      dtHistory.push(dt);
      if (dtHistory.length > HISTORY_SIZE) dtHistory.shift();

      // Track long frames (within last 10s window)
      if (dt > LONG_FRAME_THRESHOLD) {
        longFrameTimestamps.push(now);
      }
      // Remove timestamps older than 10s
      const cutoff = now - LONG_FRAME_WINDOW_MS;
      while (longFrameTimestamps.length > 0 && longFrameTimestamps[0] < cutoff) {
        longFrameTimestamps.shift();
      }

      // Track max dt (last 10s)
      if (dt > maxDt) maxDt = dt;
      // Reset maxDt if we have enough history
      if (dtHistory.length >= 600) {
        maxDt = Math.max(...dtHistory.slice(-600));
      }

      frameCountRef.current++;
      rafIdRef.current = requestAnimationFrame(measureFrame);
    };

    rafIdRef.current = requestAnimationFrame(measureFrame);

    // Update stats display (throttled to 4-10 Hz)
    const updateStats = () => {
      if (!visible || !renderer || !canvas) return;

      // Calculate averages
      const avgFps = fpsHistory.length > 0
        ? fpsHistory.reduce((a, b) => a + b, 0) / fpsHistory.length
        : 0;
      const avgFrameTime = dtHistory.length > 0
        ? dtHistory.reduce((a, b) => a + b, 0) / dtHistory.length
        : 0;
      const instantFps = fpsHistory.length > 0 ? fpsHistory[fpsHistory.length - 1] : 0;

      // Get renderer info
      const info = renderer.info;
      const renderCalls = info.render.calls || 0;
      const triangles = info.render.triangles || 0;
      const points = info.render.points || 0;
      const lines = info.render.lines || 0;
      const geometries = info.memory.geometries || 0;
      const textures = info.memory.textures || 0;
      const programs = (info.programs as any)?.length || 0;

      // Get memory info (Chrome-only)
      const perfMemory = (performance as any).memory;
      const memoryUsed = perfMemory ? perfMemory.usedJSHeapSize / 1024 / 1024 : 0; // MB
      const memoryTotal = perfMemory ? perfMemory.totalJSHeapSize / 1024 / 1024 : 0; // MB

      // Get canvas and window dimensions
      const canvasWidth = canvas.width || 0;
      const canvasHeight = canvas.height || 0;
      const windowWidth = typeof window !== "undefined" ? window.innerWidth : 0;
      const windowHeight = typeof window !== "undefined" ? window.innerHeight : 0;
      const devicePixelRatio = typeof window !== "undefined" ? window.devicePixelRatio : 1;
      const rendererPixelRatio = renderer.getPixelRatio();

      // Get mode
      const mode = getMode ? getMode() || "N/A" : "N/A";

      setStats({
        fps: Math.round(instantFps),
        avgFps: Math.round(avgFps * 10) / 10,
        frameTime: Math.round(avgFrameTime * 100) / 100,
        canvasWidth,
        canvasHeight,
        windowWidth,
        windowHeight,
        devicePixelRatio: Math.round(devicePixelRatio * 100) / 100,
        rendererPixelRatio: Math.round(rendererPixelRatio * 100) / 100,
        frameCount: frameCountRef.current,
        renderCalls,
        triangles,
        points,
        lines,
        geometries,
        textures,
        programs,
        memoryUsed: Math.round(memoryUsed * 100) / 100,
        memoryTotal: Math.round(memoryTotal * 100) / 100,
        longFrames: longFrameTimestamps.length,
        maxDt: Math.round(maxDt * 100) / 100,
        mode,
      });
    };

    // Update stats at 8 Hz (every ~125ms)
    updateIntervalRef.current = window.setInterval(updateStats, 125);

    return () => {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
      }
      if (updateIntervalRef.current !== null) {
        clearInterval(updateIntervalRef.current);
      }
    };
  }, [visible, renderer, canvas, getMode]);

  if (!visible) return null;

  return (
    <div
      style={{
        position: "fixed",
        top: 8,
        right: 8,
        zIndex: 10000,
        background: "rgba(0, 0, 0, 0.75)",
        color: "#fff",
        fontFamily: "monospace",
        fontSize: "11px",
        lineHeight: "1.4",
        padding: "8px 12px",
        borderRadius: "4px",
        pointerEvents: "none",
        userSelect: "none",
        minWidth: "200px",
      }}
    >
      <div style={{ fontWeight: "bold", marginBottom: "4px", borderBottom: "1px solid rgba(255,255,255,0.2)", paddingBottom: "4px" }}>
        Performance
      </div>
      
      <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
        <div>FPS: {stats.fps} (avg: {stats.avgFps.toFixed(1)})</div>
        <div>Frame: {stats.frameTime.toFixed(2)}ms</div>
        
        <div style={{ marginTop: "4px", borderTop: "1px solid rgba(255,255,255,0.1)", paddingTop: "4px" }}>
          <div>Canvas: {stats.canvasWidth}×{stats.canvasHeight}</div>
          <div>Window: {stats.windowWidth}×{stats.windowHeight}</div>
          <div>DPR: {stats.devicePixelRatio}</div>
          {stats.rendererPixelRatio !== stats.devicePixelRatio && (
            <div>Renderer DPR: {stats.rendererPixelRatio}</div>
          )}
        </div>

        <div style={{ marginTop: "4px", borderTop: "1px solid rgba(255,255,255,0.1)", paddingTop: "4px" }}>
          <div>Calls: {stats.renderCalls}</div>
          <div>Triangles: {stats.triangles.toLocaleString()}</div>
          <div>Geometries: {stats.geometries}</div>
          <div>Textures: {stats.textures}</div>
          {stats.programs > 0 && <div>Programs: {stats.programs}</div>}
        </div>

        {stats.memoryTotal > 0 && (
          <div style={{ marginTop: "4px", borderTop: "1px solid rgba(255,255,255,0.1)", paddingTop: "4px" }}>
            <div>JS Heap: {stats.memoryUsed.toFixed(1)}MB / {stats.memoryTotal.toFixed(1)}MB</div>
          </div>
        )}

        <div style={{ marginTop: "4px", borderTop: "1px solid rgba(255,255,255,0.1)", paddingTop: "4px" }}>
          <div>Long frames: {stats.longFrames}</div>
          <div>Max dt: {stats.maxDt.toFixed(2)}ms</div>
          {getMode && <div>Mode: {stats.mode}</div>}
        </div>
      </div>
    </div>
  );
}
