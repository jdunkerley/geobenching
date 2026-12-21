#!/usr/bin/env node
// Guards the production database against migrations that lose data. Run by CI on every push.
//
// 1. Append-only: migrations already on the base may not be edited, renamed or deleted, and new ones must
//    sort after them. Names are NNNN_name.sql, so name order and Wrangler's numeric order agree.
// 2. Shape: each file must end its last statement with a semicolon (Wrangler appends its own INSERT to the
//    file) and must not open or close transactions (D1 runs each file as one transaction).
// 3. No silent destruction: a new migration that drops, deletes, overwrites or renames must say why in a
//    `-- data-safety: <reason>` comment. `PRAGMA foreign_keys = OFF` is refused outright: inside D1's
//    transaction it does nothing. Note that DROP TABLE fires ON DELETE CASCADE even with
//    `defer_foreign_keys`, so never rebuild a table that others reference with cascading keys; the replay
//    below catches it.
// 4. Data survives the upgrade: replay the base's migrations into an empty SQLite database with foreign keys
//    enforced, each file wrapped in one transaction exactly as Wrangler sends it, loading each migration's
//    seed (test/fixtures/seed/<migration>.sql) after it. Snapshot every row, replay the new migrations and
//    their seeds the same way, then require every table, column and snapshot row to still be there.
//    `-- data-safety-allow: <table>` or `<table>.<column>` in a new migration exempts what it intends to
//    remove; everything else is still checked, which is where cascades show up.
// 5. Every table ends up with seed rows, so the next migration's check protects it too.
//
// Recovery: after a D1 Time Travel restore, the bad migration is no longer recorded as applied and would
// run again on the next deploy. Replace its body with a no-op and add `-- data-safety: neutralised after
// restore <bookmark>`; that is the only edit to an existing migration this check accepts.
//
// Usage: node scripts/check-migrations.mjs [base-ref]   (default: origin/main)

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const MIGRATIONS = 'migrations';
const SEEDS = 'test/fixtures/seed';
const NAME = /^\d{4}_[a-z0-9_]+\.sql$/;
const NEUTRALISED = /^\s*--\s*data-safety:\s*neutralised after restore\b/im;
const REASON = /^\s*--\s*data-safety:\s*\S/m;
const ALLOW = /^\s*--\s*data-safety-allow:\s*(.+)$/gm;

const failures = [];
const fail = (message) => failures.push(message);
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

// A push event's "before" can be all zeros (new branch); fall back to the default base then.
const requested = process.argv[2];
const baseRef = requested && !/^0+$/.test(requested) ? requested : 'origin/main';
const base = git('merge-base', baseRef, 'HEAD').trim();

const listSql = (names) => names.filter((f) => f.endsWith('.sql')).sort();
const baseFiles = listSql(git('ls-tree', '--name-only', `${base}:${MIGRATIONS}`).split('\n'));
const headFiles = listSql(readdirSync(MIGRATIONS));
const newFiles = headFiles.filter((f) => !baseFiles.includes(f));
const read = (file) => readFileSync(`${MIGRATIONS}/${file}`, 'utf8');
console.log(`Base ${baseRef} at ${base.slice(0, 7)}: ${baseFiles.length} migrations. New: ${newFiles.join(', ') || 'none'}.`);

/** Removes comments and string literals, and unquotes identifiers, so patterns see only SQL keywords and names. */
function code(sql) {
	let out = '';
	for (let i = 0; i < sql.length; ) {
		const c = sql[i];
		const next = sql[i + 1];
		if (c === '-' && next === '-') {
			while (i < sql.length && sql[i] !== '\n') i++;
		} else if (c === '/' && next === '*') {
			const end = sql.indexOf('*/', i + 2);
			i = end === -1 ? sql.length : end + 2;
			out += ' ';
		} else if (c === "'") {
			i++;
			while (i < sql.length && !(sql[i] === "'" && sql[i + 1] !== "'")) i += sql[i] === "'" ? 2 : 1;
			i++;
			out += "''";
		} else if (c === '"' || c === '`' || c === '[') {
			const close = c === '[' ? ']' : c;
			const end = sql.indexOf(close, i + 1);
			out += ` ${sql.slice(i + 1, end === -1 ? sql.length : end).replace(/\W/g, '_')} `;
			i = end === -1 ? sql.length : end + 1;
		} else {
			out += c;
			i++;
		}
	}
	return out;
}

// 1. Append-only, with the one recovery exception.
for (const line of git('diff', '--name-status', '--no-renames', base, '--', MIGRATIONS).split('\n')) {
	if (!line.trim()) continue;
	const [status, path] = line.split('\t');
	const file = path.slice(MIGRATIONS.length + 1);
	if (status === 'A') continue;
	if (status === 'M' && NEUTRALISED.test(read(file))) {
		console.log(`${file}: accepted as neutralised after a restore.`);
		continue;
	}
	fail(`${path}: migrations already on ${baseRef} must not change (status ${status}). Add a new migration instead.`);
}
const lastBase = baseFiles.at(-1) ?? '';
for (const file of newFiles) {
	if (!NAME.test(file)) fail(`${file}: name migrations NNNN_lowercase_name.sql so name order matches Wrangler's.`);
	if (file <= lastBase) fail(`${file}: new migrations must sort after ${lastBase}, the last one on ${baseRef}.`);
}

// 2 and 3. Shape and destructive statements.
const DESTRUCTIVE = [
	[/\bDROP\s+(TABLE|INDEX|VIEW|TRIGGER)\b/i, 'DROP'],
	[/\bALTER\s+TABLE\b[^;]*?\bDROP\b/i, 'ALTER TABLE ... DROP'],
	[/\bALTER\s+TABLE\b[^;]*?\bRENAME\b/i, 'ALTER TABLE ... RENAME'],
	[/\bDELETE\s+FROM\b/i, 'DELETE'],
	[/\bUPDATE\s+(OR\s+\w+\s+)?[\w.]+\s+SET\b/i, 'UPDATE'],
	[/\bDO\s+UPDATE\b/i, 'upsert DO UPDATE'],
	[/\bREPLACE\s+INTO\b|\bOR\s+REPLACE\b/i, 'REPLACE']
];
for (const file of newFiles) {
	const sql = read(file);
	const body = code(sql);
	if (!/;\s*$/.test(body)) fail(`${file}: end the last statement with ";". Wrangler appends its own INSERT to the file.`);
	if (/\b(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE)\b/i.test(body.replace(/\bCREATE\s+TRIGGER\b[\s\S]*?\bEND\b/gi, ''))) {
		fail(`${file}: do not manage transactions; D1 runs each migration file as one transaction.`);
	}
	if (/\bPRAGMA\s+foreign_keys\s*=\s*(OFF|0|FALSE|NO)\b/i.test(body)) {
		fail(
			`${file}: PRAGMA foreign_keys = OFF does nothing inside D1's transaction. Dropping a table that others reference with ON DELETE CASCADE deletes their rows even with defer_foreign_keys, so do not rebuild such a table; add columns instead.`
		);
	}
	if (!REASON.test(sql)) {
		for (const [pattern, label] of DESTRUCTIVE) {
			if (pattern.test(body))
				fail(`${file}: contains ${label}. If intended, explain why existing data is safe in a "-- data-safety: <reason>" comment.`);
		}
	}
}

// 4. Replay.
const db = new DatabaseSync(':memory:');
db.exec(
	'PRAGMA foreign_keys = ON; CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP);'
);

/** Runs one migration as Wrangler sends it (file + ledger INSERT) inside one transaction, as D1 does. */
function apply(file, sql) {
	const query = `${sql}\nINSERT INTO d1_migrations (name)\nvalues ('${file.replace(/'/g, "''")}');`;
	try {
		db.exec('BEGIN');
		db.exec(query);
		db.exec('COMMIT');
		return true;
	} catch (error) {
		if (db.isTransaction) db.exec('ROLLBACK');
		fail(`${file}: ${error.message}`);
		return false;
	}
}
function seed(file) {
	const path = `${SEEDS}/${file}`;
	if (!existsSync(path)) return true;
	try {
		db.exec(readFileSync(path, 'utf8'));
		return true;
	} catch (error) {
		fail(`${path}: ${error.message}`);
		return false;
	}
}

const quote = (name) => `"${name.replaceAll('"', '""')}"`;
const tables = () =>
	db
		.prepare(
			"SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations' ORDER BY name"
		)
		.all()
		.map((r) => r.name);
const columnsOf = (table) =>
	db
		.prepare(`PRAGMA table_info(${quote(table)})`)
		.all()
		.map((c) => c.name);
const rowsOf = (table) => db.prepare(`SELECT * FROM ${quote(table)}`).all();

let ok = true;
for (const file of baseFiles) ok = ok && apply(file, git('show', `${base}:${MIGRATIONS}/${file}`)) && seed(file);

if (ok) {
	const before = new Map(tables().map((t) => [t, rowsOf(t)]));
	const allowed = new Set();
	for (const file of newFiles)
		for (const [, list] of read(file).matchAll(ALLOW)) for (const item of list.split(/[\s,]+/)) if (item) allowed.add(item);

	for (const file of newFiles) ok = ok && apply(file, read(file)) && seed(file);

	if (ok) {
		const after = new Set(tables());
		for (const [table, rows] of before) {
			if (allowed.has(table)) continue;
			if (!after.has(table)) {
				fail(`Table ${table} no longer exists after the new migrations. If intended, add "-- data-safety-allow: ${table}".`);
				continue;
			}
			const kept = new Set(columnsOf(table));
			const original = Object.keys(rows[0] ?? {});
			for (const c of original) {
				if (!kept.has(c) && !allowed.has(`${table}.${c}`))
					fail(`Table ${table} lost column ${c}. If intended, add "-- data-safety-allow: ${table}.${c}".`);
			}
			const count = db.prepare(`SELECT COUNT(*) AS n FROM ${quote(table)}`).get().n;
			if (count < rows.length) fail(`Table ${table} had ${rows.length} seeded rows and now has ${count}.`);
			for (const row of rows) {
				const cols = original.filter((c) => kept.has(c) && !allowed.has(`${table}.${c}`));
				const where = cols.map((c) => `${quote(c)} IS ?`).join(' AND ');
				const found = db.prepare(`SELECT 1 FROM ${quote(table)} WHERE ${where} LIMIT 1`).get(...cols.map((c) => row[c]));
				if (!found) fail(`Table ${table}: a seeded row changed or disappeared: ${JSON.stringify(row)}`);
			}
		}
		try {
			const integrity = db.prepare('PRAGMA integrity_check').all();
			if (integrity[0]?.integrity_check !== 'ok') fail(`integrity_check: ${JSON.stringify(integrity)}`);
			const orphans = db.prepare('PRAGMA foreign_key_check').all();
			if (orphans.length) fail(`foreign_key_check found rows pointing at nothing: ${JSON.stringify(orphans)}`);
		} catch (error) {
			// For example "foreign key mismatch": a referenced table lost the key its children point at.
			fail(`Schema check failed after the new migrations: ${error.message}`);
		}

		// 5. Every table has seed rows for the next check.
		for (const table of after) {
			if (db.prepare(`SELECT COUNT(*) AS n FROM ${quote(table)}`).get().n === 0) {
				fail(`Table ${table} has no seed rows. Add ${SEEDS}/<the migration that creates it>.sql in this pull request.`);
			}
		}
	}
}

if (failures.length) {
	console.error(`\nMigration safety check failed:\n${failures.map((f) => `  - ${f}`).join('\n')}`);
	process.exit(1);
}
console.log('Migration safety check passed: migrations are append-only and every seeded row survives.');
