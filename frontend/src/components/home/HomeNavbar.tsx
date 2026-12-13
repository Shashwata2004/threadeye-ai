import { getTranslations } from "next-intl/server";
import { BrandLink } from "@/components/BrandLink";
import { LanguageToggle } from "@/components/LanguageToggle";
import { ThemeToggle } from "@/components/ThemeToggle";
import styles from "./home.module.css";

export async function HomeNavbar() {
  const t = await getTranslations("home");
  const brand = await getTranslations("app");

  return (
    <header className={styles.header}>
      <div className={styles.headerInner}>
        <BrandLink atHome name={brand("name")} homeLabel={t("start")}
          className={styles.brand} markClassName={styles.mark}>
          <span className={styles.tagline}>{brand("tagline")}</span>
        </BrandLink>
        <nav aria-label={t("navigation")} className={styles.nav}>
          <a className={styles.navHome} href="#home">{t("start")}</a>
          <a href="#workflow">{t("workflow")}</a>
          <a href="#features">{t("features")}</a>
          <a href="#impact">{t("impact")}</a>
        </nav>
        <div className={styles.toggles}>
          <ThemeToggle />
          <LanguageToggle loggedIn={false} />
        </div>
      </div>
    </header>
  );
}
