import { getTranslations } from "next-intl/server";
import { ThreadEyeMark } from "@/components/FabricArt";
import { HomeIcon } from "./HomeIcon";
import styles from "./home.module.css";

const principles = [
  ["assistance", "inspection"],
  ["human", "correction"],
  ["traceability", "qr"],
  ["decision", "quality"],
] as const;

export async function HomeFooter() {
  const t = await getTranslations("home.footer");
  const brand = await getTranslations("app");

  return (
    <footer className={styles.footer}>
      <div className={styles.footerInner}>
        <div className={styles.footerIntro}>
          <a className={styles.footerBrand} href="#home">
            <ThreadEyeMark />
            {brand("name")}
          </a>
          <p>{t("description")}</p>
        </div>
        <ul className={styles.footerPrinciples} role="list">
          {principles.map(([principle, icon]) => (
            <li key={principle}><HomeIcon name={icon} />{t(principle)}</li>
          ))}
        </ul>
      </div>
    </footer>
  );
}
