"use client";

import { RequestError } from "@/components/RequestError";

import { useSystemStatus } from "@/lib/api/hooks";
import { Card, CardTitle, PageHeader, screenRoot, useBi } from "@/components/screenKit";

export default function AboutPage() {
  const bi = useBi();
  const {data: status, error, refetch} = useSystemStatus();
  return <div className={`${screenRoot} space-y-4`}>
    <PageHeader title={bi("About and provenance", "পরিচিতি ও তথ্যের উৎস")} sample={false}
      subtitle={bi("Know what is simulated, which detector is running and where evidence comes from.",
        "কোন অংশ সিমুলেটেড, কোন শনাক্তকারী চলছে ও প্রমাণের উৎস জানুন।")}/>
    {error && <RequestError error={error} retry={refetch} />}
    {!status && !error && <p>{bi("Loading…", "লোড হচ্ছে…")}</p>}
    {status && <Card>
      <div data-testid="deployment-status" className="space-y-4">
        <CardTitle>{bi("System status", "সিস্টেমের অবস্থা")}</CardTitle>
        <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
          {[
            [bi("Version", "সংস্করণ"), status.version + " · " + status.profile],
            [bi("Database", "ডেটাবেস"), status.db === "ok" ? bi("Connected", "সংযুক্ত") : bi("Unavailable", "সংযোগ নেই")],
            [bi("Worker", "ওয়ার্কার"), status.worker.alive ? bi("Active", "সক্রিয়") : bi("No recent heartbeat", "সাম্প্রতিক সাড়া নেই")],
            [bi("Demo deliveries", "ডেমো চালান"), status.sample_data_present ? bi("Present", "আছে") : bi("None", "নেই")],
          ].map(([label, value]) => <div key={label} className="rounded-lg border border-slate-200 p-3">
            <dt className="text-slate-600">{label}</dt><dd className="mt-1 font-semibold">{value}</dd>
          </div>)}
        </dl>
        <p className="text-sm">{bi("Default detector", "ডিফল্ট শনাক্তকারী")} · <strong>{status.active_provider.display_name}</strong> · {status.active_provider.is_simulated ?
          bi("Answer-key simulation", "উত্তরসূচিভিত্তিক সিমুলেশন") : bi("Trained detector", "প্রশিক্ষিত মডেল")}</p>
        <p className="text-sm">{bi("A trained detector can inspect simulated footage. Each inspection records its video source and the detector used.",
          "সিমুলেটেড ভিডিওতেও প্রশিক্ষিত মডেল চলতে পারে। প্রতিটি পরীক্ষায় ভিডিওর উৎস ও ব্যবহৃত শনাক্তকারী আলাদাভাবে সংরক্ষিত থাকে।")}</p>
      </div>
    </Card>}
    <Card><CardTitle>{bi("Data and model", "ডেটা ও মডেল")}</CardTitle>
      <p>{bi("Public fabric datasets and generated distractions support training. Source images, crops and duplicates are grouped before splitting.",
        "পাবলিক কাপড়ের ডেটাসেট ও তৈরি করা অ-ত্রুটির উদাহরণ দিয়ে training করা হয়। উৎসের ছবি, crop ও duplicate একই ভাগে রাখা হয়।")}</p>
      <p>{bi("AITEX redistribution terms and some original-source licences still need confirmation before public redistribution. Detailed sources and credits are recorded in PROVENANCE.md and ml/DATASETS.md in the repository.",
        "পাবলিক বিতরণের আগে AITEX ও কিছু মূল উৎসের অনুমতি নিশ্চিত করতে হবে। বিস্তারিত উৎস ও স্বীকৃতি repository-এর PROVENANCE.md ও ml/DATASETS.md-তে আছে।")}</p>
    </Card>
    <Card><CardTitle>{bi("Limits and human control", "সীমাবদ্ধতা ও মানুষের নিয়ন্ত্রণ")}</CardTitle>
      <p>{bi("Paired human observations are required for impact claims.",
        "impact দাবির জন্য মানুষের তুলনামূলক পরীক্ষা প্রয়োজন।")}</p>
      <p>{bi("Inspector corrections can be exported for review. They do not automatically retrain or replace the installed model.",
        "ইন্সপেক্টরের সংশোধন যাচাইয়ের জন্য export করা যায়। এতে চলমান মডেল নিজে থেকে train বা বদলে যায় না।")}</p>
    </Card>
  </div>;
}
