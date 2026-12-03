import { getTranslations } from "next-intl/server";
import { HomeIcon } from "./HomeIcon";
import styles from "./home.module.css";

const steps = ["receiving", "registration", "qr", "inspection", "correction", "scoring", "decision", "evidence"] as const;

export async function WorkflowSection() {
  const t = await getTranslations("home");

  return (
    <section id="workflow" className={styles.workflow} aria-labelledby="workflow-title">
      <h2 className={styles.sectionHeading} id="workflow-title">
        <HomeIcon name="workflow" />
        {t("workflowTitle")}
      </h2>
      <ol role="list">
        {steps.map((step, index) => (
          <li key={step}>
            <HomeIcon name={step} className={styles.workflowIcon} />
            <span><span className={styles.stepNumber} aria-hidden="true">{t("stepNumber", { number: index + 1 })}.</span> {t(step)}</span>
            {index < steps.length - 1 && <HomeIcon name="arrow" className={styles.workflowArrow} />}
          </li>
        ))}
      </ol>
    </section>
  );
}
