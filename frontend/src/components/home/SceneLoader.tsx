"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import styles from "./home.module.css";

type SceneStatus = "loading" | "ready" | "unavailable";

const InspectionCanvas = dynamic(() => import("./TextileInspectionScene").catch(() => ({
  default: function UnavailableScene({ onStatus }: { onStatus: (status: SceneStatus) => void }) {
    useEffect(() => { onStatus("unavailable"); }, [onStatus]);
    return null;
  },
})), { ssr: false });

const motionQuery = "(prefers-reduced-motion: reduce)";
function subscribeMotion(callback: () => void) {
  const query = window.matchMedia(motionQuery);
  query.addEventListener("change", callback);
  return () => query.removeEventListener("change", callback);
}

function AnimatedLayer({ pauseLabel, resumeLabel }: { pauseLabel: string; resumeLabel: string }) {
  const [status, setStatus] = useState<SceneStatus>("loading");
  const [paused, setPaused] = useState(false);
  return (
    <>
      <div className={styles.sceneLayer} data-scene-layer={status}>
        {status !== "unavailable" && <InspectionCanvas paused={paused} onStatus={setStatus} />}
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

export function SceneLoader({ caption, pauseLabel, resumeLabel, children }: {
  caption: string;
  pauseLabel: string;
  resumeLabel: string;
  children: ReactNode;
}) {
  const figure = useRef<HTMLElement>(null);
  const [entered, setEntered] = useState(false);
  const reducedMotion = useSyncExternalStore(subscribeMotion, () => window.matchMedia(motionQuery).matches, () => true);

  useEffect(() => {
    if (!figure.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      setEntered(true);
      observer.disconnect();
    });
    observer.observe(figure.current);
    return () => observer.disconnect();
  }, []);

  return (
    <figure className={styles.scene} ref={figure}>
      {children}
      {entered && !reducedMotion && <AnimatedLayer pauseLabel={pauseLabel} resumeLabel={resumeLabel} />}
      <figcaption>{caption}</figcaption>
    </figure>
  );
}
