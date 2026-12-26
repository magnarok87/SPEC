"use client";

import React, { useEffect, useRef, useState } from "react";

const PRESENT_FPS = 60;
const streamActive = true; // Syphon: when stream=1 we always use setInterval so present isn't throttled

/**
 * Canvas Only Page – thin clone for Syphon. Zero UI, minimal CPU: receive frame, blit.
 * Keep-alive (AudioContext + Web Locks) reduces browser background throttling so output doesn't freeze.
 */
export default function CanvasOnlyPage() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [streamMode, setStreamMode] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setStreamMode(params.get("stream") === "1");
  }, []);

  useEffect(() => {
    if (!streamMode || !canvasRef.current) return;

    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;

    // Crisp 1:1 and when browser scales; high quality only when downscaling
    ctx.imageSmoothingEnabled = false;

    let lastFrameCanvas: HTMLCanvasElement | null = null;
    let intervalId = 0;
    let framesReceivedInPeriod = 0;
    let debugIntervalId = 0;

    // --- Keep-alive: reduce background throttling ---
    let audioContext: AudioContext | null = null;
    let silentOscillator: OscillatorNode | null = null;
    const resumeAudio = () => {
      if (audioContext?.state === "suspended") {
        audioContext.resume().catch(() => {});
      }
    };
    try {
      const AC = typeof window !== "undefined" ? window.AudioContext : null;
      if (AC) {
        audioContext = new AC();
        const gain = audioContext.createGain();
        gain.gain.value = 0;
        gain.connect(audioContext.destination);
        silentOscillator = audioContext.createOscillator();
        silentOscillator.frequency.value = 0;
        silentOscillator.connect(gain);
        silentOscillator.start(0);
        if (audioContext.state === "suspended") {
          window.addEventListener("focus", resumeAudio, { once: true });
          window.addEventListener("click", resumeAudio, { once: true });
          audioContext.resume().catch(() => {});
        }
      }
    } catch {
      // no AudioContext
    }

    let releaseLock: () => void = () => {};
    if (typeof navigator !== "undefined" && navigator.locks?.request) {
      const held = new Promise<void>((resolve) => { releaseLock = resolve; });
      navigator.locks.request("canvas-only-keepalive", () => held).catch(() => {});
    }

    // Worker-driven present: worker thread is often throttled less than main in background
    let worker: Worker | null = null;
    let workerUrl = "";
    const workerCode = `setInterval(() => postMessage('tick'), ${Math.round(1000 / PRESENT_FPS)});`;
    try {
      const blob = new Blob([workerCode], { type: "application/javascript" });
      workerUrl = URL.createObjectURL(blob);
      worker = new Worker(workerUrl);
      worker.onmessage = () => present();
      worker.onerror = () => {
        worker?.terminate();
        worker = null;
        startIntervalPresent();
      };
    } catch {
      worker = null;
    }

    // Fallback when the worker is unavailable (running both would draw every frame twice)
    const startIntervalPresent = () => {
      if (!intervalId) intervalId = window.setInterval(present, 1000 / PRESENT_FPS);
    };

    const present = () => {
      if (!lastFrameCanvas || !ctx) return;
      const c = canvasRef.current;
      if (!c || c.width !== lastFrameCanvas.width || c.height !== lastFrameCanvas.height) return;
      ctx.drawImage(lastFrameCanvas, 0, 0);
    };

    const logScheduler = (resetFrames = false) => {
      if (process.env.NODE_ENV !== "production") {
        const hidden = typeof document !== "undefined" ? document.hidden : false;
        const focus = typeof document !== "undefined" ? document.hasFocus() : false;
        console.log("[canvas-only] scheduler = interval, hidden=" + hidden + ", focus=" + focus + ", framesReceived/s=" + framesReceivedInPeriod);
        if (resetFrames) framesReceivedInPeriod = 0;
      }
    };

    const onVisibilityChange = () => { logScheduler(false); };
    const onFocus = () => { logScheduler(false); resumeAudio(); };
    const onBlur = () => { logScheduler(false); };

    const onMessage = (event: MessageEvent) => {
      if (event.data?.type !== "canvas-frame" || !event.data?.bitmap) return;
      if (event.origin !== window.location.origin) return;
      framesReceivedInPeriod++;
      const bitmap = event.data.bitmap as ImageBitmap;
      const w = bitmap.width;
      const h = bitmap.height;
      if (w <= 0 || h <= 0) {
        bitmap.close();
        return;
      }
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      if (!lastFrameCanvas) lastFrameCanvas = document.createElement("canvas");
      // Setting the size reallocates the canvas, so only do it on change
      if (lastFrameCanvas.width !== w || lastFrameCanvas.height !== h) {
        lastFrameCanvas.width = w;
        lastFrameCanvas.height = h;
      }
      const offCtx = lastFrameCanvas.getContext("2d", { alpha: false });
      // Zero-lag: draw new frame to screen first, then update buffer for interval fallback
      ctx.drawImage(bitmap, 0, 0);
      if (offCtx) offCtx.drawImage(bitmap, 0, 0);
      bitmap.close();
    };

    window.addEventListener("message", onMessage);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibilityChange);
      window.addEventListener("focus", onFocus);
      window.addEventListener("blur", onBlur);
      if (process.env.NODE_ENV !== "production") {
        debugIntervalId = window.setInterval(() => logScheduler(true), 1000);
      }
    }

    if (streamActive) {
      if (!worker) startIntervalPresent();
      if (process.env.NODE_ENV !== "production") {
        console.log("[canvas-only] scheduler = interval (stream active), hidden=" + (typeof document !== "undefined" ? document.hidden : false) + ", focus=" + (typeof document !== "undefined" ? document.hasFocus() : false));
      }
    }

    return () => {
      if (worker) {
        worker.terminate();
        worker = null;
      }
      try {
        silentOscillator?.stop();
      } catch {}
      audioContext?.close().catch(() => {});
      window.removeEventListener("click", resumeAudio);
      releaseLock();
      if (workerUrl) URL.revokeObjectURL(workerUrl);
      window.removeEventListener("message", onMessage);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityChange);
        window.removeEventListener("focus", onFocus);
        window.removeEventListener("blur", onBlur);
        if (debugIntervalId) clearInterval(debugIntervalId);
      }
      if (intervalId) clearInterval(intervalId);
    };
  }, [streamMode]);

  if (!streamMode) {
    return (
      <div
        style={{
          width: "100vw",
          height: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#000",
          color: "#888",
          fontFamily: "monospace",
          fontSize: 14,
        }}
      >
        Open from main window via Canvas Only button
      </div>
    );
  }

  return (
    <canvas
      ref={canvasRef}
      style={{
        display: "block",
        width: "100vw",
        height: "100vh",
        margin: 0,
        padding: 0,
        background: "#000",
        objectFit: "contain",
        objectPosition: "center",
      }}
      width={1}
      height={1}
    />
  );
}
