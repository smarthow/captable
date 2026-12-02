import { allScenarios } from "../fixtures/scenarios";
import { seedE2E } from "./index";

seedE2E()
  .then((seeded) => {
    const skipped = allScenarios.length - seeded.length;
    console.log(
      `Seeded ${seeded.length} E2E scenario(s)${
        skipped ? `, ${skipped} already present` : ""
      }`,
    );
  })
  .catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
