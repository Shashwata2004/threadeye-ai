import { inspectionPhases, type InspectionPhase } from "./scene/timeline";
import styles from "./home.module.css";

export type SceneCopy = {
  stages: Record<InspectionPhase, { title: string; detail: string; progress: string }>;
  summary: string;
  outcomes: { pass: string; borderline: string; fail: string };
  scanSteps: readonly string[];
};

const icons = {
  feed: "M3 8h13a4 4 0 0 1 0 8H7m9-8a4 4 0 1 1 0 8m-1-4h2M3 16v4h10",
  scan: "M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4M3 12h18m-12 4h6M9 8h6",
  defect: "M4 4h16v16H4z M12 8v5m0 3h.01",
  review: "M9 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM2 20v-2a4 4 0 0 1 4-4h6m2 3 2 2 5-5",
  score: "m3 8 9-5 9 5-9 5-9-5Zm0 4 9 5 9-5M3 16l9 5 9-5",
  decision: "M5 4h14v16H5z M8 8h8m-8 4h8m-8 4h4",
} satisfies Record<InspectionPhase, string>;

function StoryIcon({ phase }: { phase: InspectionPhase }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
      <path d={icons[phase]} />
    </svg>
  );
}

function OutcomeList({ outcomes }: { outcomes: SceneCopy["outcomes"] }) {
  return (
    <ul className={styles.sceneOutcomes}>
      <li data-outcome="pass"><span aria-hidden="true">✓</span>{outcomes.pass}</li>
      <li data-outcome="borderline"><span aria-hidden="true">!</span>{outcomes.borderline}</li>
      <li data-outcome="fail"><span aria-hidden="true">×</span>{outcomes.fail}</li>
    </ul>
  );
}

const cards = ["scan", "decision", "review", "score"] as const;

export function ScenePanels({ copy, phase }: { copy: SceneCopy; phase: InspectionPhase }) {
  return (
    <div className={styles.scenePanels} aria-hidden="true">
      {/* The 7:4 camera framing fixes the lens and tag positions in this viewBox. */}
      <svg className={styles.sceneConnectors} viewBox="0 0 700 400" preserveAspectRatio="none" fill="none">
        {phase === "scan" && <path d="M149 90H304l38 22 31-16" />}
        {phase === "decision" && <ellipse cx="173" cy="242" rx="15" ry="22" />}
      </svg>
      {cards.map(card => (
        <div
          key={card}
          className={styles.sceneCard}
          data-story-card={card}
          data-active={phase === card || (card === "scan" && phase === "defect")}
        >
          <p><StoryIcon phase={card} />{copy.stages[card].title}</p>
          {card === "scan" && <ul className={styles.sceneScanSteps}>
            {copy.scanSteps.map(step => <li key={step}>{step}</li>)}
          </ul>}
          {card === "decision" && <OutcomeList outcomes={copy.outcomes} />}
        </div>
      ))}
    </div>
  );
}

export function SceneStoryStrip({ copy, phase }: { copy: SceneCopy; phase: InspectionPhase | null }) {
  return (
    <div className={styles.sceneStory} data-story-phase={phase ?? "static"}>
      <p className={styles.sceneAccessibleSummary}>{copy.summary}</p>
      <div className={styles.sceneStageStack} aria-hidden="true">
        {inspectionPhases.map(stage => {
          const { title, detail, progress } = copy.stages[stage];
          return (
            <div className={styles.sceneStage} key={stage} data-visible={phase === stage}>
              <div className={styles.sceneStageTitle}>
                <StoryIcon phase={stage} />
                <p>{title}</p>
                <span className={styles.sceneProgressLabel}>{progress}</span>
              </div>
              <p>{detail}</p>
              {stage === "decision" && <OutcomeList outcomes={copy.outcomes} />}
            </div>
          );
        })}
        <p className={styles.sceneStage} data-visible={phase === null}>{copy.summary}</p>
      </div>
      <ol className={styles.sceneProgress} aria-hidden="true">
        {inspectionPhases.map(stage => <li key={stage} data-current={phase === stage} />)}
      </ol>
    </div>
  );
}
