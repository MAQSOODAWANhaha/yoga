import { pool } from "@/server/db";
import { runEvaluationWorker } from "@/server/queue";

async function main() {
  const boss = await runEvaluationWorker();
  console.log("Evaluation worker is ready.");

  const stop = async () => {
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
