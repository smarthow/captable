import { db } from "@/server/db";
import colors from "colors";
import inquirer from "inquirer";
colors.enable();

import type { QuestionCollection } from "inquirer";
import seedCompanies from "./companies";
import seedTeam from "./team";

if (process.env.NODE_ENV === "production") {
  console.log("❌ You cannot run this command on production".red);
  process.exit(0);
}

const seed = async () => {
  const inquiry = await inquirer.prompt({
    type: "confirm",
    name: "answer",
    message: "Are you sure you want to NUKE 🚀 and re-seed the database?",
  } as QuestionCollection);

  // const answer = true;
  const answer = inquiry.answer as boolean;

  if (answer) {
    await nuke();

    console.log("Seeding database".underline.cyan);
    return db.$transaction(async () => {
      await seedCompanies();
      await seedTeam();
    });
  } else {
    throw new Error("Seeding aborted");
  }
};

const nuke = async () => {
  console.log("🚀 Nuking database records".yellow);
  return db.$transaction(async (db) => {
    // Dev-only: lift the ledger append-only trigger for this transaction.
    await db.$executeRaw`SELECT set_config('captable.ledger_purge', 'on', true)`;
    await db.securityTransaction.deleteMany();
    await db.investment.deleteMany();
    await db.share.deleteMany();
    await db.option.deleteMany();
    await db.safe.deleteMany();
    await db.convertibleNote.deleteMany();
    await db.user.deleteMany();
    await db.member.deleteMany();
    await db.company.deleteMany();
    await db.shareClass.deleteMany();
    await db.equityPlan.deleteMany();
    await db.document.deleteMany();
    await db.bucket.deleteMany();
    await db.audit.deleteMany();
    await db.session.deleteMany();
  });
};

await seed()
  .then(async () => {
    console.log("✅ Database seeding completed".green);
    console.log(
      `💌 We have created four admin accounts for you. Please login with one of these emails:\n`
        .cyan,
      `ceo@example.com\n`.underline.yellow,
      `cto@example.com\n`.underline.yellow,
      `cfo@example.com\n`.underline.yellow,
      `lawyer@example.com\n`.underline.yellow,
    );
    await db.$disconnect();
  })
  .catch(async (error: Error) => {
    console.log(`❌ ${error.message}`.red);
    await db.$disconnect();
  });
