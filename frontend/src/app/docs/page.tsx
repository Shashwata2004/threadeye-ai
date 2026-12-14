"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useQuery } from "@tanstack/react-query";
import { BrandLink } from "@/components/BrandLink";
import { Document, type DocumentData } from "@/components/docs/Document";
import { LanguageToggle } from "@/components/LanguageToggle";
import { ThemeToggle, useTheme } from "@/components/ThemeToggle";
import { ApiError, readTimeoutMs } from "@/lib/api/client";
import "@/styles/fabric.css";
import "@/styles/docs.css";
export default function DocsPage() {
  const theme = useTheme();
  const t = useTranslations();
  const q = useQuery({
    queryKey: ["public-docs"],
    queryFn: async ({ signal }) => {
      const r = await fetch("/api/v1/documentation", {
        cache: "no-store",
        signal: AbortSignal.any([signal, AbortSignal.timeout(readTimeoutMs)]),
      });
      if (!r.ok) throw new ApiError(r.status, "Documentation unavailable");
      return r.json() as Promise<DocumentData>;
    },
    refetchInterval: 15000,
    retry: (attempt, error) => attempt < 1 && (!(error instanceof ApiError) || error.status >= 500),
  });
  // Never retain content after an expired schedule or an unpublished response.
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    const end = q.data?.content.ends_at;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      const remaining = end ? Date.parse(end) - Date.now() : Infinity;
      setExpired(remaining <= 0);
      if (end && remaining > 0) timer = setTimeout(check, Math.min(2147483647, remaining));
    };
    timer = setTimeout(check, 0);
    return () => clearTimeout(timer);
  }, [q.data?.content.ends_at]);
  return (
    <main className="te-linen docs-surface min-h-screen" data-theme={theme}>
      <div className="docs-topbar flex flex-wrap items-center justify-between gap-3 border-b border-slate-300 p-4">
        <BrandLink name={t("app.name")} homeLabel={t("home.start")} />
        <div className="flex gap-3">
          <LanguageToggle loggedIn={false} />
          <ThemeToggle />
        </div>
      </div>
      {q.isError || expired ? (
        <div className="mx-auto max-w-xl p-10">
          <h1 className="text-2xl font-semibold">Documentation unavailable</h1>
          <p className="mt-3">
            This page is not currently published or could not be loaded.
          </p>
          <Link href="/login" className="mt-4 inline-block underline">
            Sign in
          </Link>
        </div>
      ) : q.data ? (
        <Document data={q.data} />
      ) : (
        <p role="status" className="p-10">
          Loading documentation…
        </p>
      )}
    </main>
  );
}
