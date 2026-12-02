import { seedE2E } from "./seed/index";

export default async function globalSetup() {
  if (process.env.E2E_SKIP_SEED === "1") return;
  await seedE2E();
}
