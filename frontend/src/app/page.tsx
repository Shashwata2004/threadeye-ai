import { getTranslations } from "next-intl/server";
import { FeaturesSection } from "@/components/home/FeaturesSection";
import { HeroSection } from "@/components/home/HeroSection";
import { HomeFooter } from "@/components/home/HomeFooter";
import { HomeNavbar } from "@/components/home/HomeNavbar";
import { HomeTheme } from "@/components/home/HomeTheme";
import { ImpactSection } from "@/components/home/ImpactSection";
import { WorkflowSection } from "@/components/home/WorkflowSection";
import styles from "@/components/home/home.module.css";

export default async function HomePage() {
  const t = await getTranslations("home");

  return (
    <HomeTheme>
      <a className={styles.skip} href="#main-content">{t("skip")}</a>
      <HomeNavbar />
      <main className={styles.main} id="main-content" tabIndex={-1}>
        <HeroSection />
        <WorkflowSection />
        <FeaturesSection />
        <ImpactSection />
      </main>
      <HomeFooter />
    </HomeTheme>
  );
}
