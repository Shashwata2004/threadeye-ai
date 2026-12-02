import { getTranslations } from "next-intl/server";
import { HomeIcon } from "./HomeIcon";
import styles from "./home.module.css";

const features = [
  ["inspection", "inspectionDetail", "inspection"],
  ["human", "humanDetail", "correction"],
  ["scoring", "scoringDetail", "scoring"],
  ["qr", "qrDetail", "qr"],
] as const;

export async function FeaturesSection() {
  const t = await getTranslations("home");

  return (
    <section id="features" className={styles.features} aria-labelledby="features-title">
      <h2 className={styles.sectionHeading} id="features-title">{t("featuresTitle")}</h2>
      <ul role="list">
        {features.map(([title, detail, icon]) => (
          <li key={title}>
            <span className={styles.featureIcon}><HomeIcon name={icon} /></span>
            <div>
              <h3>{t(title)}</h3>
              <p>{t(detail)}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
