#!/usr/bin/env node
// Guards the production database against migrations that lose data. Run by CI on every push.
//
// 1. Append-only: migrations already on the base may not be edited, renamed or deleted, and new ones must
//    sort after them. Names are NNNN_name.sql, so name order and Wrangler's numeric order agree.
// 2. Shape: each file ends its last statement with a semicolon and leaves its row in d1_migrations when
//    replayed (Wrangler appends its own INSERT to the file), and does not open or close transactions (D1
//    runs each file as one transaction).
// 3. No silent destruction: a new migration that drops, deletes, updates, replaces or renames must say why in
//    a `-- data-safety: <reason>` comment. Setting `PRAGMA foreign_keys` is refused: inside D1's transaction
//    it does nothing. DROP TABLE fires ON DELETE CASCADE even with `defer_foreign_keys`, so never rebuild a
//    table that others reference with cascading keys; the replay below catches it.
// 4. Data survives the upgrade: replay the base's migrations into an empty SQLite database with foreign keys
//    enforced, each file in one transaction exactly as Wrangler sends it, loading each migration's seed
//    (test/fixtures/seed/<migration>.sql, as it is on the base) after it. Then replay each
//    new migration and, before loading its own seed, require every table, column and row from just before it to still
//    be there. `-- data-safety-allow: <table>` or `<table>.<column>` in a new migration exempts exactly what
//    it intends to remove; everything else is still checked, which is where cascades show up.
// 5. Every seed on the branch loads cleanly (seeds may only INSERT), and every table ends up with seed
//    rows, so the check keeps working after this branch merges.
//
// Recovery: after a D1 Time Travel restore, the bad migration is no longer recorded as applied and would run
// again on the next deploy. The one accepted edit to an existing migration is replacing its whole body with
// `SELECT 1;` plus a `-- data-safety: neutralised after restore <bookmark>` comment. The replay then uses that
// no-op, as production will. See "Protecting data" in docs/architecture.md.
//
// Usage: node scripts/check-migrations.mjs [base-ref]   (default: origin/main)

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const MIGRATIONS = 'migrations';
const SEEDS = 'test/fixtures/seed';
const NAME = /^\d{4}_[a-z0-9_]+\.sql$/;
// Directive values must be on the same line as the directive ([ \t], not \s, which would cross lines).
const NEUTRALISED = /^--[ \t]*data-safety:[ \t]*neutralised after restore[ \t]+\S+/im;
const REASON = /^--[ \t]*data-safety:[ \t]*\S/m;
const ALLOW = /^--[ \t]*data-safety-allow:[ \t]*(\S.*)$/gm;

const failures = [];
const fail = (message) => failures.push(message);
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const gitFile = (path) => {
	try {
		return git('show', `${base}:${path}`);
	} catch {
		return null;
	}
};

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

/**
 * Splits SQL into code and comments. In the code, string literals become '' and quoted identifiers become
 * q_<name>, so keyword patterns never match inside strings or names. Directives are only read from comments.
 */
function scan(sql) {
	let code = '';
	let comments = '';
	for (let i = 0; i < sql.length; ) {
		const c = sql[i];
		const next = sql[i + 1];
		if (c === '-' && next === '-') {
			const end = sql.indexOf('\n', i);
			comments += `${sql.slice(i, end === -1 ? sql.length : end)}\n`;
			i = end === -1 ? sql.length : end;
		} else if (c === '/' && next === '*') {
			const end = sql.indexOf('*/', i + 2);
			i = end === -1 ? sql.length : end + 2;
			code += ' ';
		} else if (c === "'") {
			i++;
			while (i < sql.length && !(sql[i] === "'" && sql[i + 1] !== "'")) i += sql[i] === "'" ? 2 : 1;
			i++;
			code += "''";
		} else if (c === '"' || c === '`' || c === '[') {
			const close = c === '[' ? ']' : c;
			const end = sql.indexOf(close, i + 1);
			code += ` q_${sql.slice(i + 1, end === -1 ? sql.length : end).replace(/\W/g, '_')} `;
			i = end === -1 ? sql.length : end + 1;
		} else {
			code += c;
			i++;
		}
	}
	return { code, comments };
}

// 1. Append-only, with the one recovery exception.
const neutralised = new Map();
for (const line of git('diff', '--name-status', '--no-renames', base, '--', MIGRATIONS).split('\n')) {
	if (!line.trim()) continue;
	const [status, path] = line.split('\t');
	const file = path.slice(MIGRATIONS.length + 1);
	if (status === 'A') continue;
	if (status === 'M') {
		const sql = read(file);
		const { code, comments } = scan(sql);
		if (NEUTRALISED.test(comments) && /^\s*(SELECT\s+1\s*;\s*)+$/i.test(code)) {
			console.log(`${file}: accepted as neutralised after a restore; replaying the no-op.`);
			neutralised.set(file, sql);
			continue;
		}
		if (NEUTRALISED.test(comments)) {
			fail(`${path}: a neutralised migration must contain only "SELECT 1;" and the marker comment.`);
			continue;
		}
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
	[/\bUPDATE\b[^;]*?\bSET\b/i, 'UPDATE'],
	[/\bREPLACE\s+INTO\b|\bOR\s+REPLACE\b/i, 'REPLACE']
];
// Trigger bodies hold their own BEGIN ... END and semicolons; set them aside before looking at statements.
const TRIGGER_BODY = /\bCREATE\s+(TEMP\w*\s+)?TRIGGER\b[\s\S]*?\bBEGIN\b[\s\S]*?;\s*END\b/gi;
for (const file of newFiles) {
	const { code, comments } = scan(read(file));
	if (!/;\s*$/.test(code)) fail(`${file}: end the last statement with ";". Wrangler appends its own INSERT to the file.`);
	const statements = code.replace(TRIGGER_BODY, ' ').split(';');
	if (statements.some((s) => /^\s*(BEGIN|COMMIT|END|ROLLBACK|SAVEPOINT|RELEASE)\b/i.test(s))) {
		fail(`${file}: do not manage transactions; D1 runs each migration file as one transaction.`);
	}
	if (/\bPRAGMA\s+(\w+\s*\.\s*)?(q_)?foreign_keys\s*[=(]/i.test(code)) {
		fail(
			`${file}: do not set PRAGMA foreign_keys; it does nothing inside D1's transaction. Dropping a table that others reference with ON DELETE CASCADE deletes their rows even with defer_foreign_keys, so do not rebuild such a table; add columns instead.`
		);
	}
	if (!REASON.test(comments)) {
		// Foreign key actions (ON UPDATE CASCADE, ON DELETE SET NULL, ...) are declarations, not statements.
		const actions = code.replace(/\bON\s+(UPDATE|DELETE)\s+(SET\s+NULL|SET\s+DEFAULT|CASCADE|RESTRICT|NO\s+ACTION)\b/gi, ' ');
		for (const [pattern, label] of DESTRUCTIVE) {
			if (pattern.test(actions))
				fail(`${file}: contains ${label}. If intended, explain why existing data is safe in a "-- data-safety: <reason>" comment.`);
		}
	}
}

// 4 and 5. Replay.
let db;
function freshDb() {
	db = new DatabaseSync(':memory:');
	db.exec(
		'PRAGMA foreign_keys = ON; CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP);'
	);
}

/** Runs one migration as Wrangler sends it (file + ledger INSERT) inside one transaction, as D1 does. */
function apply(file, sql) {
	const query = `${sql}\nINSERT INTO d1_migrations (name)\nvalues ('${file.replace(/'/g, "''")}');`;
	try {
		db.exec('BEGIN');
		db.exec(query);
		db.exec('COMMIT');
	} catch (error) {
		if (db.isTransaction) db.exec('ROLLBACK');
		fail(`${file}: ${error.message}`);
		return false;
	}
	// An unclosed comment or quote at the end of the file swallows the ledger INSERT: D1 would never record
	// the migration and would run it again on every deploy.
	if (!db.prepare('SELECT 1 FROM d1_migrations WHERE name = ?').get(file)) {
		fail(`${file}: Wrangler's ledger INSERT did not run after it. Check for an unclosed comment or quote at the end.`);
		return false;
	}
	return true;
}

/** Loads a seed file. Seeds may only insert rows, so they cannot shrink what later checks protect. */
function seed(file, sql) {
	if (sql === null) return true;
	const statements = scan(sql)
		.code.split(';')
		.filter((s) => s.trim());
	if (statements.some((s) => !/^\s*INSERT\s+INTO\b/i.test(s) || /\bDO\s+UPDATE\b/i.test(s))) {
		fail(`${SEEDS}/${file}: seed files may only contain plain INSERT INTO statements (no upserts or OR REPLACE).`);
		return false;
	}
	try {
		db.exec(sql);
		return true;
	} catch (error) {
		fail(`${SEEDS}/${file}: ${error.message}`);
		return false;
	}
}
const workingSeed = (file) => (existsSync(`${SEEDS}/${file}`) ? readFileSync(`${SEEDS}/${file}`, 'utf8') : null);
const isNoop = (sql) => /^\s*(SELECT\s+1\s*;\s*)+$/i.test(scan(sql).code);

const quote = (name) => `"${name.replaceAll('"', '""')}"`;
const tables = () =>
	db
		.prepare(
			"SELECT name FROM sqlite_master WHERE type = 'table' AND substr(name, 1, 7) <> 'sqlite_' AND substr(name, 1, 4) <> '_cf_' AND name <> 'd1_migrations' ORDER BY name"
		)
		.all()
		.map((r) => r.name);
const columnsOf = (table) =>
	db
		.prepare(`PRAGMA table_xinfo(${quote(table)})`)
		.all()
		.map((c) => c.name);
const rowsOf = (table) => db.prepare(`SELECT * FROM ${quote(table)}`).all();
const snapshot = () => new Map(tables().map((t) => [t, rowsOf(t)]));

/** Requires every snapshot table, column and row to still exist, apart from what the migration allows. */
function verify(before, allowed, after) {
	const present = new Set(tables());
	for (const [table, rows] of before) {
		if (allowed.has(table)) continue;
		if (!present.has(table)) {
			fail(`After ${after}: table ${table} no longer exists. If intended, add "-- data-safety-allow: ${table}".`);
			continue;
		}
		const kept = new Set(columnsOf(table));
		const original = Object.keys(rows[0] ?? {});
		for (const c of original) {
			if (!kept.has(c) && !allowed.has(`${table}.${c}`)) {
				fail(`After ${after}: table ${table} lost column ${c}. If intended, add "-- data-safety-allow: ${table}.${c}".`);
			}
		}
		const cols = original.filter((c) => kept.has(c) && !allowed.has(`${table}.${c}`));
		const where = cols.map((c) => `${quote(c)} IS ?`).join(' AND ') || '1';
		for (const row of rows) {
			const found = db.prepare(`SELECT 1 FROM ${quote(table)} WHERE ${where} LIMIT 1`).get(...cols.map((c) => row[c]));
			if (!found) fail(`After ${after}: table ${table}: a seeded row changed or disappeared: ${JSON.stringify(row)}`);
		}
	}
	try {
		const integrity = db.prepare('PRAGMA integrity_check').all();
		if (integrity[0]?.integrity_check !== 'ok') fail(`After ${after}: integrity_check: ${JSON.stringify(integrity)}`);
		const orphans = db.prepare('PRAGMA foreign_key_check').all();
		if (orphans.length) fail(`After ${after}: foreign_key_check found rows pointing at nothing: ${JSON.stringify(orphans)}`);
	} catch (error) {
		// For example "foreign key mismatch": a referenced table lost the key its children point at.
		fail(`After ${after}: schema check failed: ${error.message}`);
	}
}

// Pass A: does existing data survive? The base's migrations (or the no-op replacing a neutralised one, as
// production will run it) are replayed with the base's seeds, so a pull request cannot remove the rows that
// would show its own data loss. A seed the base does not have yet comes from this branch. Then each new
// migration runs against a snapshot taken just before it, with only its own allowances, and is checked
// before its seed loads, so neither another migration nor seed rows can hide what it removed.
freshDb();
let ok = true;
for (const file of baseFiles) {
	const sql = neutralised.get(file) ?? git('show', `${base}:${MIGRATIONS}/${file}`);
	ok = apply(file, sql) && (isNoop(sql) || seed(file, gitFile(`${SEEDS}/${file}`) ?? workingSeed(file)));
	if (!ok) break;
}
if (ok) {
	for (const file of newFiles) {
		const before = snapshot();
		const allowed = new Set();
		for (const [, list] of scan(read(file)).comments.matchAll(ALLOW)) {
			for (const item of list.split(/[\s,]+/)) if (item) allowed.add(item);
		}
		if (!apply(file, read(file))) break;
		verify(before, allowed, file);
		if (!seed(file, workingSeed(file))) break;
	}
	if (newFiles.length === 0) verify(snapshot(), new Set(), 'the base migrations');
}

// Pass B: will main still check cleanly after this merges? Replay every migration and seed exactly as this
// branch has them, so a broken seed, or a seed left behind by a neutralised migration, fails here rather
// than in every later pull request. Every table must end with seed rows, so the next check protects it.
freshDb();
ok = true;
for (const file of headFiles) {
	const sql = read(file);
	if (isNoop(sql)) {
		if (workingSeed(file) !== null) fail(`${SEEDS}/${file}: ${file} is a no-op, so remove its seed (move rows to an earlier seed).`);
		ok = apply(file, sql);
	} else {
		ok = apply(file, sql) && seed(file, workingSeed(file));
	}
	if (!ok) break;
}
if (ok) {
	for (const table of tables()) {
		if (db.prepare(`SELECT COUNT(*) AS n FROM ${quote(table)}`).get().n === 0) {
			fail(`Table ${table} has no seed rows. Add ${SEEDS}/<the migration that creates it>.sql in this pull request.`);
		}
	}
}

const unique = [...new Set(failures)];
if (unique.length) {
	console.error(`\nMigration safety check failed:\n${unique.map((f) => `  - ${f}`).join('\n')}`);
	process.exit(1);
}
console.log('Migration safety check passed: migrations are append-only and every seeded row survives.');
