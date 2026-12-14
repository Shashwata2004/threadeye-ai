"use client";

import Link from "next/link";
import { ApiError } from "@/lib/api/client";
import { Button } from "./form";
import { useBi } from "./screenKit";

export function RequestError({ error, retry }: { error: unknown; retry: () => unknown }) {
  const bi = useBi();
  const status = error instanceof ApiError ? error.status : undefined;
  const message = status === 401 ? bi("Your session expired.", "আপনার সেশনের মেয়াদ শেষ হয়েছে।")
    : status === 403 ? bi("You do not have permission to view this information.", "এই তথ্য দেখার অনুমতি আপনার নেই।")
    : status === 404 ? bi("This record could not be found.", "এই রেকর্ডটি পাওয়া যায়নি।")
    : status === 422 ? bi("Check the filter values and date range.", "ফিল্টার ও তারিখের পরিসর যাচাই করুন।")
    : status ? bi("The service is temporarily unavailable.", "সেবাটি সাময়িকভাবে পাওয়া যাচ্ছে না।")
    : bi("No response. Check your connection.", "সাড়া পাওয়া যায়নি। ইন্টারনেট সংযোগ যাচাই করুন।");
  return (
    <div role="alert" data-testid="request-error" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
      <span>{message} {status && <span className="ml-1 font-mono text-xs">HTTP {status}</span>}</span>
      {status === 401 ? <Link href="/login" className="font-semibold underline">{bi("Sign in", "লগইন করুন")}</Link>
        : ![403, 404, 422].includes(status ?? 0) && <Button variant="secondary" onClick={() => void retry()}>{bi("Try again", "আবার চেষ্টা করুন")}</Button>}
    </div>
  );
}
