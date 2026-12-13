import { registerCycleWorker } from "@/server/cycle-worker";
import { pool } from "@/server/db";
import { reapStaleTasks, runEvaluationWorker } from "@/server/queue";

async function main() {
  await reapStaleTasks().catch((error: unknown) => {
    console.warn("Initial stale task reap skipped:", error instanceof Error ? error.name : "UnknownError");
  });
  const boss = await runEvaluationWorker();
  await registerCycleWorker(boss);
  const reaper = setInterval(() => {
    void reapStaleTasks().catch((error: unknown) => {
      console.warn("Periodic stale task reap failed:", error instanceof Error ? error.name : "UnknownError");
    });
  }, 120_000);
  reaper.unref();
  console.log("Evaluation worker is ready.");

  const stop = async () => {
    clearInterval(reaper);
    try {
      await boss.stop({ graceful: true, timeout: 25_000 });
    } finally {
      await pool.end();
    }
  };
  await new Promise<void>((resolve, reject) => {
    const shutdown = () => {
      process.removeListener("SIGINT", shutdown);
      process.removeListener("SIGTERM", shutdown);
      stop().then(resolve, reject);
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
  });
}

main().catch((error: unknown) => {
  console.error("Evaluation worker could not start:", error instanceof Error ? error.name : "Unknown error");
  process.exitCode = 1;
});
