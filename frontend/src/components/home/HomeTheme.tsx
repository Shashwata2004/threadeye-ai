"use client";

import type { ReactNode } from "react";
import { useTheme } from "@/components/ThemeToggle";
import styles from "./home.module.css";

export function HomeTheme({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return <div className={styles.home} data-theme={theme}>{children}</div>;
}
