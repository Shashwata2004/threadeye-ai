import { getTranslations } from "next-intl/server";
import { HomeIcon } from "./HomeIcon";
import styles from "./home.module.css";

const values = [
  ["impactConsistency", "consistency"],
  ["impactDecisions", "decision"],
  ["impactOrganization", "scoring"],
] as const;

export async function ImpactSection() {
  const t = await getTranslations("home");

  return (
    <section id="impact" className={styles.impact} aria-labelledby="impact-title">
      <h2 id="impact-title">{t("impactTitle")}</h2>
      <ul role="list">
        {values.map(([value, icon]) => (
          <li key={value}><HomeIcon name={icon} />{t(value)}</li>
        ))}
      </ul>
    </section>
  );
}
