"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { ThreadEyeMark } from "@/components/FabricArt";
import styles from "./BrandLink.module.css";

export function BrandLink({ name, homeLabel, className, markClassName, children, atHome = false }: {
  name: string;
  homeLabel: string;
  className?: string;
  markClassName?: string;
  children?: ReactNode;
  atHome?: boolean;
}) {
  return (
    <Link href="/" prefetch={false} aria-label={`${name} · ${homeLabel}`}
      className={className ?? styles.brand} onNavigate={atHome ? (event) => {
        event.preventDefault();
        if (window.location.hash) window.history.replaceState(null, "", "/");
        window.scrollTo({ top: 0, behavior: "instant" });
      } : undefined}>
      <ThreadEyeMark className={markClassName ?? styles.mark} />
      <span>{name}</span>
      {children}
    </Link>
  );
}
