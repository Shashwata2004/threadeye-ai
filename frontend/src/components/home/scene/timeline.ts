export const inspectionPhases = ["feed", "scan", "defect", "review", "score", "decision"] as const;
export type InspectionPhase = (typeof inspectionPhases)[number];

const phaseSeconds = 2;
export const inspectionCycleSeconds = inspectionPhases.length * phaseSeconds;
export const fabricSpeed = .43;

export function inspectionStage(elapsed: number) {
  const cycleTime = elapsed % inspectionCycleSeconds;
  return {
    phase: inspectionPhases[Math.floor(cycleTime / phaseSeconds)]!,
    timeInPhase: cycleTime % phaseSeconds,
  };
}
