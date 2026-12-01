import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export function openLocalStore(directory) {
  // The scripted walkthrough uses the same registry in a fresh, disposable database.
  if (directory !== ":memory:") mkdirSync(directory, { recursive: true });
  const db = new DatabaseSync(directory === ":memory:" ? directory : join(directory, "tasks.sqlite"));
  try {
    db.exec(`
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS local_registry (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        snapshot TEXT NOT NULL
      );
    `);
  } catch (error) {
    db.close();
    throw error;
  }
  const select = db.prepare("SELECT snapshot FROM local_registry WHERE id = 1");
  const save = db.prepare(`
    INSERT INTO local_registry (id, snapshot) VALUES (1, ?)
    ON CONFLICT (id) DO UPDATE SET snapshot = excluded.snapshot
  `);

  function read() {
    const row = select.get();
    return row ? JSON.parse(row.snapshot) : { draft: null, tasks: [] };
  }

  // Serialize reading, deduplicating and saving the recovered task records across CLI processes.
  function update(change) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const state = read();
      const before = JSON.stringify(state);
      const result = change(state);
      const after = JSON.stringify(state);
      if (after !== before) save.run(after);
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  return { read, update, close: () => db.close() };
}
