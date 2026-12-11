"use client";

import { useEffect, useRef, useState } from "react";
import { ScenePanels, SceneStoryStrip, type SceneCopy } from "./SceneStatusOverlay";
import type { InspectionPhase } from "./scene/timeline";
import styles from "./home.module.css";

type InspectionCanvas = typeof import("./TextileInspectionScene").default;
type SceneModule = Promise<InspectionCanvas | null>;
type SceneStatus = "loading" | "ready" | "unavailable" | "context-lost";

let sceneModule: SceneModule | undefined;

function loadScene(): SceneModule {
  return sceneModule ??= (async () => {
    performance.mark("threadeye:scene-import-start");
    try {
      const { default: Canvas } = await import("./TextileInspectionScene");
      performance.mark("threadeye:scene-import-end");
      return Canvas;
    } catch {
      // A later navigation may try again if the browser could not fetch the chunk.
      sceneModule = undefined;
      return null;
    }
  })();
}

function AnimatedLayer({ module, status, onStatus, onPhase, pauseLabel, resumeLabel }: {
  module: SceneModule;
  status: SceneStatus;
  onStatus: (status: SceneStatus) => void;
  onPhase: (phase: InspectionPhase) => void;
  pauseLabel: string;
  resumeLabel: string;
}) {
  const [Canvas, setCanvas] = useState<InspectionCanvas | null>(null);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    let active = true;
    void module.then(Component => {
      if (!active) return;
      if (Component) setCanvas(() => Component);
      else onStatus("unavailable");
    });
    return () => { active = false; };
  }, [module, onStatus]);

  return (
    <>
      <div className={styles.sceneLayer} data-scene-layer={status}>
        {Canvas && (status === "loading" || status === "ready") && (
          <Canvas paused={paused} onStatus={onStatus} onPhase={onPhase} />
        )}
      </div>
      {status === "ready" && (
        <button
          type="button"
          className={styles.sceneToggle}
          onClick={() => setPaused(value => !value)}
          aria-label={paused ? resumeLabel : pauseLabel}
        >
          <svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14" fill="currentColor">
            <path d={paused ? "M5 2.5v11l8-5.5z" : "M4 3h3v10H4zM9 3h3v10H9z"} />
          </svg>
          {paused ? resumeLabel : pauseLabel}
        </button>
      )}
    </>
  );
}

export function SceneLoader({ caption, description, pauseLabel, resumeLabel, story }: {
  caption: string;
  description: string;
  pauseLabel: string;
  resumeLabel: string;
  story: SceneCopy;
}) {
  const figure = useRef<HTMLElement>(null);
  const [module, setModule] = useState<SceneModule | null>(null);
  const [status, setStatus] = useState<SceneStatus>("loading");
  const [phase, setPhase] = useState<InspectionPhase>("feed");
  const live = module !== null && status === "ready";

  useEffect(() => {
    const element = figure.current;
    if (!element) return;
    performance.mark("threadeye:hero-hydrated");

    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let observer: IntersectionObserver | undefined;
    const start = () => {
      observer?.disconnect();
      if (!motion.matches) setModule(loadScene());
    };
    const prepare = () => {
      observer?.disconnect();
      if (motion.matches) {
        setModule(null);
        setStatus("loading");
        setPhase("feed");
        return;
      }
      const { top, bottom } = element.getBoundingClientRect();
      if (top < window.innerHeight && bottom > 0) {
        start();
        return;
      }
      observer = new IntersectionObserver(([entry]) => {
        if (entry.isIntersecting) start();
      });
      observer.observe(element);
    };

    prepare();
    motion.addEventListener("change", prepare);
    return () => {
      observer?.disconnect();
      motion.removeEventListener("change", prepare);
    };
  }, []);

  return (
    <div className={styles.scenePresentation}>
      <figure className={styles.scene} ref={figure}>
        <div className={styles.scenePoster} data-scene-poster role="img" aria-label={description} />
        {live && <ScenePanels copy={story} phase={phase} />}
        {module && (
          <AnimatedLayer
            module={module} status={status} onStatus={setStatus} onPhase={setPhase}
            pauseLabel={pauseLabel} resumeLabel={resumeLabel}
          />
        )}
        <figcaption>{caption}</figcaption>
      </figure>
      <SceneStoryStrip copy={story} phase={live ? phase : null} />
    </div>
  );
}
