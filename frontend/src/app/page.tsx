import { getTranslations } from "next-intl/server";
import { HeroSection } from "@/components/home/HeroSection";
import { HomeNavbar } from "@/components/home/HomeNavbar";
import { HomeTheme } from "@/components/home/HomeTheme";
import styles from "@/components/home/home.module.css";

const workflow = ["receiving", "registration", "qr", "inspection", "correction", "scoring", "decision", "evidence"] as const;
const features = [
  ["inspection", "inspectionDetail"],
  ["human", "humanDetail"],
  ["scoring", "scoringDetail"],
  ["qr", "qrDetail"],
] as const;

export default async function HomePage() {
  const t = await getTranslations("home");

  return (
    <HomeTheme>
      <a className={styles.skip} href="#main-content">{t("skip")}</a>
      <HomeNavbar />
      <main className={styles.main} id="main-content" tabIndex={-1}>
        <HeroSection />
        <section id="workflow" className={styles.workflow} aria-labelledby="workflow-title">
          <h2 id="workflow-title">{t("workflowTitle")}</h2>
          <ol>
            {workflow.map((step, index) => (
              <li key={step}><span aria-hidden="true">{t("stepNumber", { number: index + 1 })}</span>{t(step)}</li>
            ))}
          </ol>
        </section>
        <section id="features" className={styles.features} aria-labelledby="features-title">
          <h2 id="features-title">{t("featuresTitle")}</h2>
          <ul>
            {features.map(([title, detail]) => (
              <li key={title}>
                <h3>{t(title)}</h3>
                <p>{t(detail)}</p>
              </li>
            ))}
          </ul>
        </section>
        <section id="impact" className={styles.impact} aria-labelledby="impact-title">
          <h2 id="impact-title">{t("impactTitle")}</h2>
          <ul>
            <li>{t("impactConsistency")}</li>
            <li>{t("impactDecisions")}</li>
            <li>{t("impactEvidence")}</li>
          </ul>
        </section>
      </main>
    </HomeTheme>
  );
}
