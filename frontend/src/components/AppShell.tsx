"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { ModeBanner } from "@/components/badges";
import { Notifications } from "@/components/Notifications";
import { BrandLink } from "@/components/BrandLink";
import { HomeIcon } from "@/components/home/HomeIcon";
import { LanguageToggle } from "@/components/LanguageToggle";
import { ThemeToggle, useTheme } from "@/components/ThemeToggle";
import { api, hasPerm } from "@/lib/api/client";
import { useMe } from "@/lib/api/hooks";
import { canOpenPage, pageAccess } from "@/lib/pageAccess";
import { PermissionNotice } from "@/components/PermissionNotice";
import { PageHeader, screenRoot } from "@/components/screenKit";
import "@/styles/fabric.css";
import styles from "./AppShell.module.css";

// Navigation follows server-side permissions (from /auth/me). Hiding a link is only UX:
// the API enforces every permission itself.
const NAV: { href: string; key: string; perm: string | string[] }[] = [
  { href: "/dashboard", key: "dashboard", perm: ["dashboard.read", "dashboard.own_shift"] },
  { href: "/lots", key: "lots", perm: "lots.read" },
  { href: "/inspect", key: "inspect", perm: "inspections.read" },
  { href: "/cutting", key: "cutting", perm: "cutting.read" },
  { href: "/verification", key: "verification", perm: "verification.read" },
  { href: "/benchmark", key: "benchmark", perm: "benchmark.read" },
  { href: "/suppliers", key: "suppliers", perm: "suppliers.scorecard" },
  { href: "/audit", key: "audit", perm: "audit.read" },
  { href: "/admin", key: "admin", perm: "users.manage" },
  { href: "/about", key: "about", perm: "inspections.read" },
];
// Restricted links stay discoverable; opening one explains the missing permission.
const OPEN_TO_ALL = new Set(["benchmark", "suppliers", "audit", "admin"]);
const NAV_ICONS: Record<string, ComponentProps<typeof HomeIcon>["name"]> = {
  dashboard: "dashboard", lots: "receiving", inspect: "inspection", cutting: "cutting",
  verification: "decision", benchmark: "quality", suppliers: "scoring", audit: "evidence",
  admin: "correction", about: "info",
};

function MenuIcon({ close = false }: { close?: boolean }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" className={styles.icon}>
    <path d={close ? "m6 6 12 12M18 6 6 18" : "M4 6h16M4 12h16M4 18h16"}/>
  </svg>;
}

export function AppShell({ children }: { children: ReactNode }) {
  const t = useTranslations();
  const router = useRouter();
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const { data: me, isLoading } = useMe();
  const theme = useTheme();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const drawer = useRef<HTMLDialogElement>(null);
  const mobileToggle = useRef<HTMLButtonElement>(null);
  const desktopToggle = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 48rem)");
    function dismissOnDesktop(event: MediaQueryListEvent) {
      if (event.matches) drawer.current?.close();
    }
    desktop.addEventListener("change", dismissOnDesktop);
    return () => desktop.removeEventListener("change", dismissOnDesktop);
  }, []);

  useEffect(() => {
    if (!isLoading && me === null) router.replace("/login");
  }, [isLoading, me, router]);

  // Roles without a dashboard (e.g. Store In-charge) land on their first screen instead.
  const items = me
    ? NAV.filter(
        (n) => OPEN_TO_ALL.has(n.key) || (Array.isArray(n.perm) ? n.perm : [n.perm]).some((p) => hasPerm(me, p)),
      )
    : [];
  const landing = me?.role === "cutting_master" ? "/cutting" : items[0]?.href;
  useEffect(() => {
    if (pathname === "/dashboard" && landing && landing !== "/dashboard") router.replace(landing);
  }, [pathname, landing, router]);

  async function logout() {
    await api.POST("/api/v1/auth/logout");
    queryClient.clear();
    router.replace("/login");
  }

  if (isLoading || !me) {
    return <div className="p-8 text-slate-500">{t("common.loading")}</div>;
  }
  const access = pageAccess(pathname);
  const allowed = canOpenPage(me, pathname);
  const canSeeReceipts = hasPerm(me, "cutting.approve");
  const canSeeDeliveryDecisions = hasPerm(me, "claims.write");
  const canSeeWorkflow = hasPerm(me, "workflow.notifications.read");

  function navItems(compact = false, mobile = false) {
    return <ul className={styles.navItems}>{items.map((n) => {
      const active = pathname === n.href || (n.href !== "/dashboard" && pathname.startsWith(`${n.href}/`));
      const label = t(`nav.${n.key}`);
      return (
        <li key={n.href}>
          <Link href={n.href} aria-current={active ? "page" : undefined} aria-label={label}
            className={styles.navLink} title={compact ? label : undefined}
            prefetch={mobile ? false : undefined} onNavigate={mobile ? () => drawer.current?.close() : undefined}>
            <HomeIcon name={NAV_ICONS[n.key]} className={styles.icon} />
            <span className={styles.navLabel}>{label}</span>
          </Link>
        </li>
      );
    })}</ul>;
  }

  return (
    <div className={`te-linen min-h-screen ${styles.shell}`} data-theme={theme}>
      <ModeBanner />
      <header className={styles.header}>
        <div className={styles.leading}>
          <BrandLink name={t("app.name")} homeLabel={t("home.start")} />
          <button ref={desktopToggle} type="button" className={`${styles.menu} ${styles.desktopToggle}`}
            aria-controls="desktop-navigation" aria-expanded={!collapsed}
            aria-label={t(collapsed ? "nav.expand" : "nav.collapse")}
            onClick={() => setCollapsed(!collapsed)}>
            <MenuIcon />
          </button>
          <button ref={mobileToggle} type="button" className={`${styles.menu} ${styles.mobileToggle}`}
            aria-controls="mobile-navigation" aria-expanded={mobileOpen}
            aria-label={t("nav.open")} onClick={() => {
              drawer.current?.showModal();
              setMobileOpen(true);
            }}>
            <MenuIcon />
          </button>
        </div>
        <div className={styles.controls}>
          <span className={styles.account} data-testid="current-user">
            {me.display_name} · {t(`roles.${me.role}`)}
          </span>
          {(canSeeReceipts || canSeeDeliveryDecisions || canSeeWorkflow) && (
            <Notifications key={me.id} userId={me.id}
              cutting={canSeeReceipts} delivery={canSeeDeliveryDecisions} workflow={canSeeWorkflow} />
          )}
          <ThemeToggle />
          <LanguageToggle loggedIn />
          <button
            type="button"
            onClick={logout}
            className={styles.logout}
          >
            {t("nav.logout")}
          </button>
        </div>
      </header>
      <div className={styles.layout} data-collapsed={collapsed}>
        <nav id="desktop-navigation" aria-label="main" aria-labelledby="desktop-navigation-label" className={styles.sidebar}>
          <span id="desktop-navigation-label" className="sr-only">{t("nav.navigation")}</span>
          {navItems(collapsed)}
        </nav>
        <main className={styles.main}>{allowed ? children :
          <div className={`${screenRoot} space-y-4`}>
            <PageHeader title={t(`nav.${access?.key ?? "about"}`)} subtitle="" sample={false}/>
            <PermissionNotice/>
          </div>}
        </main>
      </div>
      <dialog id="mobile-navigation" aria-labelledby="mobile-navigation-label" ref={drawer}
        className={styles.drawer} onClose={() => {
          setMobileOpen(false);
          if (mobileToggle.current?.getClientRects().length) mobileToggle.current.focus();
          else desktopToggle.current?.focus();
        }} onClick={(event) => {
          if (event.target === event.currentTarget) drawer.current?.close();
        }}>
        <div className={styles.drawerPanel}>
          <div className={styles.drawerHeading}>
            <h2 id="mobile-navigation-label">{t("nav.navigation")}</h2>
            <button type="button" className={styles.menu} aria-label={t("nav.close")}
              onClick={() => drawer.current?.close()}>
              <MenuIcon close />
            </button>
          </div>
          <nav aria-labelledby="mobile-navigation-label">{navItems(false, true)}</nav>
        </div>
      </dialog>
    </div>
  );
}
