"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useRouter, useServerInsertedHTML } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { ModeBanner } from "@/components/badges";
import { BrandLink } from "@/components/BrandLink";
import { ThreadEyeMark } from "@/components/FabricArt";
import { LanguageToggle, setLocaleCookie } from "@/components/LanguageToggle";
import { LoginRobot } from "@/components/LoginRobot";
import { THEME_STORAGE_KEY, ThemeToggle, useTheme, type Theme } from "@/components/ThemeToggle";
import { api } from "@/lib/api/client";
import "@/styles/fabric.css";
import styles from "./login.module.css";

const loginRootId = "threadeye-login";

// Next inserts this script into the initial HTML stream, outside the hydrated login tree.
const loginThemeBootstrap = `(() => {
  try {
    if (localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)}) !== "dark") return;
  } catch {
    return;
  }
  const applyTheme = () => {
    const root = document.getElementById(${JSON.stringify(loginRootId)});
    if (!root) return false;
    root.dataset.theme = "dark";
    return true;
  };
  if (applyTheme()) return;
  const observer = new MutationObserver(() => {
    if (applyTheme()) observer.disconnect();
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
})();`;

function getLoginServerTheme(): Theme {
  // During hydration, match the login root the browser has already painted.
  return typeof document !== "undefined" && document.getElementById(loginRootId)?.dataset.theme === "dark"
    ? "dark"
    : "light";
}

export default function LoginPage() {
  const t = useTranslations();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const theme = useTheme(getLoginServerTheme);
  const insertedTheme = useRef(false);

  useServerInsertedHTML(() => {
    if (insertedTheme.current) return null;
    insertedTheme.current = true;
    return <script id="threadeye-login-theme-bootstrap" dangerouslySetInnerHTML={{ __html: loginThemeBootstrap }} />;
  });

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { data, response } = await api.POST("/api/v1/auth/login", { body: { username, password } });
      if (data) {
        setLocaleCookie(data.locale);
        queryClient.setQueryData(["me"], data);
        router.replace("/dashboard");
        router.refresh();
        return;
      }
      setError(t(response.status === 429 ? "login.locked" : "login.invalid"));
    } catch {
      setError(t("login.error"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div id={loginRootId} className={`te-linen relative min-h-screen overflow-hidden ${styles.page}`} data-theme={theme}>
      <ModeBanner />
      <header className={styles.header}>
        <BrandLink name={t("app.name")} homeLabel={t("home.start")} />
        <div className="ml-auto flex gap-2">
          <ThemeToggle />
          <LanguageToggle loggedIn={false} />
        </div>
      </header>
      <main className="relative z-[1] mx-auto mt-8 w-full max-w-sm px-4 pb-8">
        <div className="flex items-center gap-2">
          <ThreadEyeMark className="h-9 w-9 shrink-0 text-(--te-ink)" />
          <h1 className="te-serif text-3xl font-bold text-(--te-ink)">{t("app.name")}</h1>
        </div>
        {/* The motto, set like a label sewn on: serif italic over a stitched line. */}
        <p className="te-serif te-motto te-stitch-underline mt-2 inline-block pb-1 text-lg italic text-(--te-ink-soft)">
          {t("app.tagline")}
        </p>
        {/* An AI robot holds up the login board. */}
        <LoginRobot>
        <form onSubmit={submit} className="te-rope">
        <div className="te-rope-inner space-y-4 p-6">
          <h2 className="te-serif text-xl font-semibold text-(--te-ink)">{t("login.title")}</h2>
          <label className="block">
            <span className="text-sm text-(--te-ink-soft)">{t("login.username")}</span>
            <input
              name="username"
              autoComplete="username"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="mt-1 w-full rounded-md border border-(--te-line) bg-white px-3 py-2 focus:border-brand-teal focus:outline-none"
            />
          </label>
          <div>
            <label htmlFor="login-password" className="text-sm text-(--te-ink-soft)">{t("login.password")}</label>
            <div className="relative mt-1">
              <input
                id="login-password"
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-md border border-(--te-line) bg-white py-2 pr-12 pl-3 focus:border-brand-teal focus:outline-none"
              />
              <button
                type="button"
                aria-label={t(showPassword ? "login.hidePassword" : "login.showPassword")}
                aria-controls="login-password"
                onClick={() => setShowPassword((shown) => !shown)}
                className="absolute inset-y-1 right-1 grid w-9 place-items-center rounded text-slate-600 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-brand-teal"
              >
                <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12Z" />
                  <circle cx="12" cy="12" r="2.5" />
                  {showPassword && <path d="m4 4 16 16" />}
                </svg>
              </button>
            </div>
          </div>
          {error && (
            <p role="alert" className={`text-sm text-red-700 ${styles.validationMessage}`}>
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-md bg-brand-navy px-4 py-2 font-semibold text-white shadow-md shadow-(--te-shadow)/20 hover:opacity-90 disabled:opacity-60"
          >
            {busy ? t("login.submitting") : t("login.submit")}
          </button>
        </div>
        </form>
        </LoginRobot>
        <p className={`mt-4 text-xs ${styles.demoHint}`}>{t("login.demoHint")}</p>
      </main>
    </div>
  );
}
