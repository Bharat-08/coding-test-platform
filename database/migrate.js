import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { closePool, query } from "../backend/src/db.js";

const migrationDirectory = fileURLToPath(new URL("./migrations/", import.meta.url));

export async function migrate() {
  const filenames = (await readdir(migrationDirectory))
    .filter((filename) => filename.endsWith(".sql"))
    .sort();

  for (const filename of filenames) {
    const sql = await readFile(path.join(migrationDirectory, filename), "utf8");
    await query(sql);
  }
}

const isCli = process.argv[1] === fileURLToPath(import.meta.url);

if (isCli) {
  migrate()
    .then(() => console.log("Database migration completed"))
    .finally(() => closePool());
}
