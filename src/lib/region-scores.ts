import { bodyRegions, type RegionCheck, type RegionStatus } from "./contracts";

const statusScore: Record<Exclude<RegionStatus, "hidden">, number> = { aligned: 5, mild: 3.5, marked: 2 };

/** 由逐区检查汇总的分区评分：遮挡的部位不计分，全部遮挡时显示待现场确认 */
export function regionScores(checks: RegionCheck[]) {
  return bodyRegions.map((region) => {
    const seen = checks.filter((check) => check.region === region && check.status !== "hidden");
    const hidden = checks.some((check) => check.region === region && check.status === "hidden");
    const score = seen.length
      ? Math.round(seen.reduce((sum, check) => sum + statusScore[check.status as keyof typeof statusScore], 0) / seen.length * 10) / 10
      : null;
    const worst = seen.find((check) => check.status === "marked") ?? seen.find((check) => check.status === "mild") ?? seen[0];
    return { region, score, note: worst?.text ?? (hidden ? "照片遮挡，首课现场确认" : "本次未检查") };
  });
}
