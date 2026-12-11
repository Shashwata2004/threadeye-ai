import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { SceneLoader } from "./SceneLoader";
import { inspectionPhases } from "./scene/timeline";
import type { SceneCopy } from "./SceneStatusOverlay";
import styles from "./home.module.css";

const capabilities = [
  { key: "textile", icon: "M3 20h18M6 20v-6h3v6m2 0V9h3v11m2 0V4h3v16" },
  { key: "human", icon: "m12 21 2.6-1.7A10 10 0 0 0 19 11V6l-7-3-7 3v5a10 10 0 0 0 4.4 8.3L12 21Zm-3-9 2 2 4-4" },
  { key: "trace", icon: "m3 8 9-5 9 5-9 5-9-5Zm0 4 9 5 9-5M3 16l9 5 9-5" },
] as const;

export async function HeroSection() {
  const t = await getTranslations("home");
  const brand = await getTranslations("app");
  const stages = Object.fromEntries(inspectionPhases.map((phase, index) => [
    phase,
    {
      title: t(`story.${phase}.title`),
      detail: t(`story.${phase}.detail`),
      progress: t("story.progress", { current: index + 1, total: inspectionPhases.length }),
    },
  ])) as SceneCopy["stages"];

  return (
    <section id="home" className={styles.hero} aria-labelledby="home-title">
      <div className={styles.heroIntro}>
        <div className={styles.heroTitle}>
          <h1 id="home-title">{brand("name")}</h1>
          <p>{t("subtitle")}</p>
        </div>
        <p className={styles.heroSummary}>{t("summary")}</p>
        <div className={styles.actions}>
          <a className={styles.primary} href="#workflow">{t("explore")}</a>
          <Link className={styles.secondary} href="/login" prefetch={false}>{t("login")}</Link>
        </div>
        <ul className={styles.capabilities}>
          {capabilities.map(({ key, icon }) => (
            <li key={key}>
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <path d={icon} />
              </svg>
              {t(key)}
            </li>
          ))}
        </ul>
      </div>
      <SceneLoader
        caption={t("sceneCaption")}
        description={t("sceneDescription")}
        pauseLabel={t("scenePause")}
        resumeLabel={t("sceneResume")}
        story={{
          stages,
          summary: t("story.summary"),
          outcomes: { pass: t("story.pass"), borderline: t("story.borderline"), fail: t("story.fail") },
          scanSteps: [t("story.scanFabric"), t("story.scanFindings"), t("story.scanSupport")],
        }}
      />
    </section>
  );
}
