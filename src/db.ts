// db.ts
//
// Thin wrapper around Deno's built-in `node:sqlite` module (Deno 2.2+): the
// record of what has been downloaded, keyed by URL, used to skip downloading
// a file again and to list the library.
//
// A URL can map to many files (a playlist produces one per item), so the
// files live in their own table, DownloadFiles, rather than in a single
// column on Downloads.

import { DatabaseSync } from "node:sqlite";

export interface DownloadRecord {
  id: string;
  url: string;
  filePaths: string[];
  downloadedAt: string; // ISO-8601
}

/** One file in the library, addressed by its own id rather than its URL. */
export interface LibraryFile {
  fileId: number;
  url: string;
  /** Relative to the app root, e.g. "downloads/Some video.mp4". */
  filePath: string;
  downloadedAt: string; // ISO-8601
}

export class DatabaseService {
  #db: DatabaseSync;

  constructor(dbPath: string) {
    this.#db = new DatabaseSync(dbPath);
  }

  /** Creates the schema if it doesn't exist yet. Call once at startup. */
  initialize(): void {
    this.#db.exec(`
      CREATE TABLE IF NOT EXISTS Downloads (
        Id TEXT PRIMARY KEY,
        Url TEXT NOT NULL UNIQUE,
        DownloadedAt TEXT NOT NULL
      )
    `);
    this.#db.exec(`
      CREATE TABLE IF NOT EXISTS DownloadFiles (
        Url TEXT NOT NULL,
        Position INTEGER NOT NULL,
        FilePath TEXT NOT NULL,
        PRIMARY KEY (Url, Position),
        FOREIGN KEY (Url) REFERENCES Downloads(Url) ON DELETE CASCADE
      )
    `);

    // IsExport marks copies made with "Export as" (added later; existing rows
    // were all real downloads apart from exports made before the column,
    // which cannot be told apart and stay as downloads).
    const fileColumns = this.#db.prepare(`PRAGMA table_info(DownloadFiles)`).all() as
      { name: string }[];
    if (!fileColumns.some((c) => c.name === "IsExport")) {
      this.#db.exec(`ALTER TABLE DownloadFiles ADD COLUMN IsExport INTEGER NOT NULL DEFAULT 0`);
    }

    // Migrate a pre-existing single-file-per-URL database (older schema
    // had a FilePath column directly on Downloads) into the new table so
    // upgrading in place doesn't lose already-downloaded history.
    const columns = this.#db.prepare(`PRAGMA table_info(Downloads)`).all() as
      { name: string }[];
    if (columns.some((c) => c.name === "FilePath")) {
      this.#db.exec(`
        INSERT OR IGNORE INTO DownloadFiles (Url, Position, FilePath)
        SELECT Url, 0, FilePath FROM Downloads WHERE FilePath IS NOT NULL
      `);
      this.#db.exec(`
        CREATE TABLE Downloads_new (
          Id TEXT PRIMARY KEY,
          Url TEXT NOT NULL UNIQUE,
          DownloadedAt TEXT NOT NULL
        )
      `);
      this.#db.exec(`
        INSERT INTO Downloads_new (Id, Url, DownloadedAt)
        SELECT Id, Url, DownloadedAt FROM Downloads
      `);
      this.#db.exec(`DROP TABLE Downloads`);
      this.#db.exec(`ALTER TABLE Downloads_new RENAME TO Downloads`);
    }
  }

  /**
   * Re-keys every download under keyFor(url). Records made before URLs were
   * canonicalised are stored under the raw link; two links to the same video
   * then become one record holding both files, the moved files after the
   * canonical record's own.
   */
  rekeyUrls(keyFor: (url: string) => string): void {
    const rows = this.#db
      .prepare("SELECT Url FROM Downloads ORDER BY DownloadedAt ASC")
      .all() as { Url: string }[];

    // Renaming a Downloads.Url leaves its DownloadFiles rows briefly pointing
    // at a key that no longer exists, so the foreign-key check is suspended
    // for the duration - both tables agree again by the end of each step.
    this.#db.exec("PRAGMA foreign_keys = OFF");
    try {
      this.#rekeyRows(rows, keyFor);
    } finally {
      this.#db.exec("PRAGMA foreign_keys = ON");
    }
  }

  #rekeyRows(rows: { Url: string }[], keyFor: (url: string) => string): void {
    for (const { Url: url } of rows) {
      const key = keyFor(url);
      if (key === url) continue;

      const target = this.#db.prepare("SELECT 1 FROM Downloads WHERE Url = ?").get(key);
      if (!target) {
        this.#db.prepare("UPDATE Downloads SET Url = ? WHERE Url = ?").run(key, url);
        this.#db.prepare("UPDATE DownloadFiles SET Url = ? WHERE Url = ?").run(key, url);
        continue;
      }

      // Both exist: move this record's files to the end of the canonical one.
      const files = this.#db
        .prepare("SELECT rowid, FilePath FROM DownloadFiles WHERE Url = ? ORDER BY Position ASC")
        .all(url) as { rowid: number; FilePath: string }[];
      for (const file of files) {
        const { next } = this.#db
          .prepare("SELECT COALESCE(MAX(Position) + 1, 0) AS next FROM DownloadFiles WHERE Url = ?")
          .get(key) as { next: number };
        this.#db
          .prepare("UPDATE DownloadFiles SET Url = ?, Position = ? WHERE rowid = ?")
          .run(key, next, file.rowid);
      }
      this.#db.prepare("DELETE FROM Downloads WHERE Url = ?").run(url);
    }
  }

  /** Every file previously downloaded for this URL, in original order. */
  getDownloadByUrl(url: string): DownloadRecord | null {
    const row = this.#db
      .prepare("SELECT Id, Url, DownloadedAt FROM Downloads WHERE Url = ?")
      .get(url) as { Id: string; Url: string; DownloadedAt: string } | undefined;

    if (!row) return null;

    const fileRows = this.#db
      .prepare(
        // Exported copies are listed in the library but are not what the URL
        // downloads, so a repeat visit does not offer them as its result.
        "SELECT FilePath FROM DownloadFiles WHERE Url = ? AND IsExport = 0 ORDER BY Position ASC",
      )
      .all(url) as { FilePath: string }[];

    return {
      id: row.Id,
      url: row.Url,
      filePaths: fileRows.map((f) => f.FilePath),
      downloadedAt: row.DownloadedAt,
    };
  }

  /**
   * Records every file produced for this URL, replacing any prior list of
   * downloaded files. Exported copies made from them are kept.
   */
  addDownload(id: string, url: string, filePaths: string[]): void {
    // An upsert, not INSERT OR REPLACE: REPLACE deletes the old row first, and
    // with foreign keys on that cascades to every file under the URL,
    // exports included.
    this.#db
      .prepare(
        `INSERT INTO Downloads (Id, Url, DownloadedAt) VALUES (?, ?, ?)
         ON CONFLICT(Url) DO UPDATE SET Id = excluded.Id, DownloadedAt = excluded.DownloadedAt`,
      )
      .run(id, url, new Date().toISOString());

    this.#db.prepare("DELETE FROM DownloadFiles WHERE Url = ? AND IsExport = 0").run(url);
    // After any exports still recorded, so positions never collide.
    const { next } = this.#db
      .prepare("SELECT COALESCE(MAX(Position) + 1, 0) AS next FROM DownloadFiles WHERE Url = ?")
      .get(url) as { next: number };
    const insert = this.#db.prepare(
      "INSERT INTO DownloadFiles (Url, Position, FilePath, IsExport) VALUES (?, ?, ?, 0)",
    );
    filePaths.forEach((filePath, i) => {
      insert.run(url, next + i, filePath);
    });
  }

  /**
   * Every recorded file, newest download first, for the library list. The
   * file id is SQLite's implicit rowid on DownloadFiles - stable for the life
   * of the row, which is all the library needs to address one file.
   */
  listFiles(): LibraryFile[] {
    const rows = this.#db
      .prepare(
        `SELECT f.rowid AS FileId, f.Url, f.FilePath, d.DownloadedAt
         FROM DownloadFiles f JOIN Downloads d ON d.Url = f.Url
         ORDER BY d.DownloadedAt DESC, f.Position ASC`,
      )
      .all() as { FileId: number; Url: string; FilePath: string; DownloadedAt: string }[];

    return rows.map((r) => ({
      fileId: r.FileId,
      url: r.Url,
      filePath: r.FilePath,
      downloadedAt: r.DownloadedAt,
    }));
  }

  getFile(fileId: number): LibraryFile | null {
    const row = this.#db
      .prepare(
        `SELECT f.rowid AS FileId, f.Url, f.FilePath, d.DownloadedAt
         FROM DownloadFiles f JOIN Downloads d ON d.Url = f.Url
         WHERE f.rowid = ?`,
      )
      .get(fileId) as
        | { FileId: number; Url: string; FilePath: string; DownloadedAt: string }
        | undefined;

    if (!row) return null;
    return {
      fileId: row.FileId,
      url: row.Url,
      filePath: row.FilePath,
      downloadedAt: row.DownloadedAt,
    };
  }

  /**
   * Adds one more file under an existing URL (an exported copy), after the
   * ones already there, and returns its file id.
   */
  appendFile(url: string, filePath: string): number {
    const { next } = this.#db
      .prepare("SELECT COALESCE(MAX(Position) + 1, 0) AS next FROM DownloadFiles WHERE Url = ?")
      .get(url) as { next: number };

    const result = this.#db
      .prepare("INSERT INTO DownloadFiles (Url, Position, FilePath, IsExport) VALUES (?, ?, ?, 1)")
      .run(url, next, filePath);
    return Number(result.lastInsertRowid);
  }

  /**
   * Forgets one file. When it was the last file recorded for its URL, the URL
   * goes too, so the next request for it downloads afresh instead of warning
   * that the cached copy has disappeared.
   */
  deleteFile(fileId: number): void {
    const file = this.getFile(fileId);
    if (!file) return;

    this.#db.prepare("DELETE FROM DownloadFiles WHERE rowid = ?").run(fileId);

    const { remaining } = this.#db
      .prepare("SELECT COUNT(*) AS remaining FROM DownloadFiles WHERE Url = ?")
      .get(file.url) as { remaining: number };
    if (remaining === 0) {
      this.#db.prepare("DELETE FROM Downloads WHERE Url = ?").run(file.url);
    }
  }

  close(): void {
    this.#db.close();
  }
}
