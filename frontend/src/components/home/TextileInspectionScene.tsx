"use client";

import { useEffect, useEffectEvent, useRef } from "react";
import * as THREE from "three";
import { useTheme } from "@/components/ThemeToggle";
import { buildScene } from "./scene/buildScene";
import styles from "./home.module.css";

type SceneStatus = "loading" | "ready" | "unavailable";

export default function TextileInspectionScene({ paused, onStatus }: {
  paused: boolean;
  onStatus: (status: SceneStatus) => void;
}) {
  const surface = useRef<HTMLDivElement>(null);
  const controller = useRef<{ refresh: () => void } | null>(null);
  const theme = useTheme();
  const isPaused = useEffectEvent(() => paused);
  const getTheme = useEffectEvent(() => theme);
  const updateStatus = useEffectEvent(onStatus);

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
    let visible = false;
    let stopped = false;
    let previous: number | undefined;
    let elapsed = 0;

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

    function unavailable() {
      dispose();
      updateStatus("unavailable");
    }

    function onContextLost(event: Event) {
      event.preventDefault();
      unavailable();
    }

    function draw() {
      if (!renderer || !model || stopped) return;
      try {
        model.animate(elapsed);
        renderer.render(model.scene, model.camera);
        if (!ready && renderer.info.render.calls > 0) {
          ready = true;
          updateStatus("ready");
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
      if (previous !== undefined) elapsed += (now - previous) / 1000;
      previous = now;
      draw();
      if (playing()) frame = window.requestAnimationFrame(tick);
    }

    function refresh() {
      if (stopped) return;
      model?.setTheme(getTheme());
      if (!playing()) {
        stopFrame();
        // Repaint paused frames when the user changes the theme or window size.
        if (visible && !document.hidden) draw();
      } else if (frame === undefined) {
        frame = window.requestAnimationFrame(tick);
      }
    }

    function fit() {
      if (!renderer || !model || !holder || stopped) return;
      const { width, height } = holder.getBoundingClientRect();
      if (width <= 0 || height <= 0) return;
      const mobile = window.matchMedia("(max-width: 767px), (pointer: coarse)").matches;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, mobile ? 1 : 1.5));
      renderer.setSize(Math.round(width), Math.round(height), false);
      model.camera.aspect = width / height;
      model.camera.updateProjectionMatrix();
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

      model = buildScene(renderer);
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
