"use client";

import { useEffect, useEffectEvent, useRef } from "react";
import { flushSync } from "react-dom";
import * as THREE from "three";
import { useTheme } from "@/components/ThemeToggle";
import { buildScene } from "./scene/buildScene";
import { inspectionStage, type InspectionPhase } from "./scene/timeline";
import styles from "./home.module.css";

type SceneStatus = "ready" | "unavailable" | "context-lost";

export default function TextileInspectionScene({ paused, onStatus, onPhase }: {
  paused: boolean;
  onStatus: (status: SceneStatus) => void;
  onPhase: (phase: InspectionPhase) => void;
}) {
  const surface = useRef<HTMLDivElement>(null);
  const controller = useRef<{ refresh: () => void } | null>(null);
  const theme = useTheme();
  const isPaused = useEffectEvent(() => paused);
  const getTheme = useEffectEvent(() => theme);
  const updateStatus = useEffectEvent(onStatus);
  const updatePhase = useEffectEvent(onPhase);

  useEffect(() => {
    const holder = surface.current;
    if (!holder) return;
    const canvas = document.createElement("canvas");
    canvas.setAttribute("aria-hidden", "true");
    holder.append(canvas);

    let renderer: THREE.WebGLRenderer | undefined;
    let model: ReturnType<typeof buildScene> | undefined;
    let resize: ResizeObserver | undefined;
    let visibility: IntersectionObserver | undefined;
    let frame: number | undefined;
    let ready = false;
    let animated = false;
    let visible = false;
    let stopped = false;
    let previous: number | undefined;
    let elapsed = 0;
    let lastPhase: InspectionPhase = "feed";

    function stopFrame() {
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      frame = previous = undefined;
    }

    function dispose() {
      stopped = true;
      stopFrame();
      resize?.disconnect();
      visibility?.disconnect();
      document.removeEventListener("visibilitychange", refresh);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      model?.dispose();
      renderer?.dispose();
      if (renderer && !renderer.getContext().isContextLost()) renderer.forceContextLoss();
      canvas.remove();
      controller.current = null;
    }

    function unavailable(status: "unavailable" | "context-lost" = "unavailable") {
      dispose();
      updateStatus(status);
    }

    function onContextLost(event: Event) {
      event.preventDefault();
      unavailable("context-lost");
    }

    function draw() {
      if (!renderer || !model || stopped) return;
      try {
        const { phase, timeInPhase } = inspectionStage(elapsed);
        model.animate(elapsed, phase, timeInPhase);
        renderer.render(model.scene, model.camera);
        if (!ready && renderer.info.render.calls > 0 && !renderer.getContext().isContextLost()) {
          ready = true;
          performance.mark("threadeye:scene-first-frame");
          // Reveal within the same animation frame as the first draw with real scene pixels.
          flushSync(() => updateStatus("ready"));
          performance.mark("threadeye:scene-revealed");
        }
        if (ready && phase !== lastPhase) {
          lastPhase = phase;
          updatePhase(phase);
        }
      } catch {
        unavailable();
      }
    }

    function playing() {
      return visible && !document.hidden && !isPaused() && !stopped;
    }

    function tick(now: number) {
      frame = undefined;
      if (!playing()) return;
      if (!ready) performance.mark("threadeye:scene-clock-start", { startTime: now });
      if (previous !== undefined) elapsed += (now - previous) / 1000;
      previous = now;
      draw();
      if (ready && !stopped && elapsed > 0 && !animated) {
        animated = true;
        performance.mark("threadeye:scene-animating");
      }
      if (playing()) frame = window.requestAnimationFrame(tick);
    }

    function refresh() {
      if (stopped) return;
      model?.setTheme(getTheme());
      if (!playing()) {
        stopFrame();
        // Repaint paused frames when the user changes the theme or window size.
        if (ready && visible && !document.hidden) draw();
      } else if (frame === undefined) {
        frame = window.requestAnimationFrame(tick);
      }
    }

    function fit() {
      if (!renderer || !model || !holder || stopped) return;
      const { top, bottom, width, height } = holder.getBoundingClientRect();
      if (width <= 0 || height <= 0) return;
      const mobile = window.matchMedia("(max-width: 767px), (pointer: coarse)").matches;
      renderer.setDrawingBufferSize(Math.round(width), Math.round(height),
        Math.min(window.devicePixelRatio || 1, mobile ? 1 : 1.5));
      model.camera.aspect = width / height;
      model.camera.updateProjectionMatrix();
      if (!visibility) visible = top < window.innerHeight && bottom > 0;
      refresh();
    }

    try {
      // Probe explicitly to avoid Three.js logging an exception when WebGL is unavailable.
      const options = { alpha: false, antialias: true };
      const context = canvas.getContext("webgl2", options) as WebGL2RenderingContext | null;
      if (!context) {
        unavailable();
        return;
      }
      renderer = new THREE.WebGLRenderer({ canvas, context, ...options });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFShadowMap;
      renderer.shadowMap.autoUpdate = false;
      renderer.shadowMap.needsUpdate = true;
      performance.mark("threadeye:scene-renderer-ready");

      model = buildScene(renderer);
      performance.mark("threadeye:scene-resources-ready");
      controller.current = { refresh };
      fit();
      canvas.addEventListener("webglcontextlost", onContextLost);
      resize = new ResizeObserver(fit);
      resize.observe(holder);
      visibility = new IntersectionObserver(([entry]) => {
        visible = entry.isIntersecting;
        refresh();
      });
      visibility.observe(holder);
      document.addEventListener("visibilitychange", refresh);
    } catch {
      unavailable();
    }

    return () => {
      if (!stopped) dispose();
    };
  }, []);

  useEffect(() => {
    controller.current?.refresh();
  }, [paused, theme]);

  return <div ref={surface} className={styles.sceneCanvas} />;
}
