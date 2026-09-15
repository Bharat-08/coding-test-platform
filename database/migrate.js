import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { closePool, query } from "../backend/src/db.js";

const migrationUrl = new URL("./migrations/001_initial.sql", import.meta.url);

export async function migrate() {
  const sql = await readFile(migrationUrl, "utf8");
  await query(sql);
}

const isCli = process.argv[1] === fileURLToPath(import.meta.url);

if (isCli) {
  migrate()
    .then(() => console.log("Database migration completed"))
    .finally(() => closePool());
}

