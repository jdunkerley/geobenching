#!/usr/bin/env node
// Guards the production database against migrations that lose data. Run by CI on every push.
//
// 1. Append-only: migrations already on the base branch may not be edited, renamed or deleted, and new
//    ones must sort after them (D1 applies files in name order and records each name once).
// 2. No silent destruction: a new migration that drops, deletes, overwrites or renames must say why in a
//    `-- data-safety: <reason>` comment. The upgrade check below still runs on it.
// 3. Data survives the upgrade: apply the base branch's migrations to an empty SQLite database with foreign
//    keys enforced (as D1 does, so a table rebuild that cascades deletes is caught), load the base branch's
//    seed data, apply the new migrations, then require every table and every row to still be there.
//
// Usage: node scripts/check-migrations.mjs [base-ref]   (default: origin/main)

import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const MIGRATIONS = 'migrations';
const SEED = 'test/fixtures/seed.sql';
const baseRef = process.argv[2] ?? 'origin/main';

const failures = [];
const fail = (message) => failures.push(message);
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

const mergeBase = git('merge-base', baseRef, 'HEAD').trim();
const baseFiles = git('ls-tree', '--name-only', `${mergeBase}:${MIGRATIONS}`)
	.split('\n')
	.filter((f) => f.endsWith('.sql'))
	.sort();
const headFiles = readdirSync(MIGRATIONS)
	.filter((f) => f.endsWith('.sql'))
	.sort();
const newFiles = headFiles.filter((f) => !baseFiles.includes(f));
console.log(`Base ${baseRef} at ${mergeBase.slice(0, 7)}: ${baseFiles.length} migrations. New: ${newFiles.join(', ') || 'none'}.`);

// 1. Append-only.
for (const line of git('diff', '--name-status', '--no-renames', mergeBase, '--', MIGRATIONS).split('\n')) {
	if (!line.trim()) continue;
	const [status, file] = line.split('\t');
	if (status !== 'A') fail(`${file}: migrations already on ${baseRef} must not change (status ${status}). Add a new migration instead.`);
}
const lastBase = baseFiles.at(-1) ?? '';
for (const file of newFiles) {
	if (file <= lastBase) fail(`${file}: new migrations must sort after ${lastBase}, the last one on ${baseRef}.`);
}

// 2. Destructive statements need a stated reason.
const DESTRUCTIVE = [
	[/\bDROP\s+(TABLE|COLUMN|INDEX|VIEW|TRIGGER)\b/i, 'DROP'],
	[/\bALTER\s+TABLE\b[\s\S]*?\bDROP\b/i, 'ALTER TABLE ... DROP'],
	[/\bALTER\s+TABLE\b[\s\S]*?\bRENAME\b/i, 'ALTER TABLE ... RENAME'],
	[/\bDELETE\s+FROM\b/i, 'DELETE'],
	[/\bUPDATE\s+\w+\s+SET\b/i, 'UPDATE'],
	[/\b(INSERT\s+OR\s+REPLACE|REPLACE\s+INTO)\b/i, 'REPLACE'],
	[/\bPRAGMA\s+foreign_keys\s*=\s*(OFF|0)\b/i, 'PRAGMA foreign_keys = OFF']
];
const stripComments = (sql) => sql.replace(/--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
for (const file of newFiles) {
	const sql = readFileSync(`${MIGRATIONS}/${file}`, 'utf8');
	const reason = /^\s*--\s*data-safety:\s*\S/m.test(sql);
	for (const [pattern, label] of DESTRUCTIVE) {
		if (pattern.test(stripComments(sql)) && !reason) {
			fail(`${file}: contains ${label}. If this is intended, explain why existing data is safe in a "-- data-safety: <reason>" comment.`);
		}
	}
}

// 3. Data survives the upgrade.
const db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys = ON;');
const run = (label, sql) => {
	try {
		db.exec(sql);
	} catch (error) {
		fail(`${label}: ${error.message}`);
		return false;
	}
	return true;
};

const userTables = () =>
	db
		.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name")
		.all()
		.map((r) => r.name);
const quote = (name) => `"${name.replaceAll('"', '""')}"`;
const columnsOf = (table) =>
	db
		.prepare(`PRAGMA table_info(${quote(table)})`)
		.all()
		.map((c) => c.name);
const rowsOf = (table) => db.prepare(`SELECT * FROM ${quote(table)}`).all();

let ok = true;
for (const file of baseFiles) ok &&= run(`${file} (from ${baseRef})`, git('show', `${mergeBase}:${MIGRATIONS}/${file}`));

// The seed must match the base schema. A branch that has just added the seed file falls back to its own copy.
let seed;
try {
	seed = git('show', `${mergeBase}:${SEED}`);
} catch {
	seed = readFileSync(SEED, 'utf8');
}
if (ok) ok = run(`${SEED} on the ${baseRef} schema`, seed);

if (ok) {
	const before = new Map(userTables().map((t) => [t, rowsOf(t)]));
	for (const [table, rows] of before) {
		if (rows.length === 0) fail(`${SEED}: table ${table} has no seed rows, so its data is not protected. Add some.`);
	}

	for (const file of newFiles) ok &&= run(file, readFileSync(`${MIGRATIONS}/${file}`, 'utf8'));

	if (ok) {
		const after = new Set(userTables());
		for (const [table, rows] of before) {
			if (!after.has(table)) {
				fail(`Table ${table} no longer exists after the new migrations.`);
				continue;
			}
			const kept = new Set(columnsOf(table));
			const lost = Object.keys(rows[0] ?? {}).filter((c) => !kept.has(c));
			if (lost.length) fail(`Table ${table} lost columns: ${lost.join(', ')}.`);
			const count = db.prepare(`SELECT COUNT(*) AS n FROM ${quote(table)}`).get().n;
			if (count < rows.length) fail(`Table ${table} had ${rows.length} rows and now has ${count}.`);
			// Every original row must still exist with the same values in every column that is still there.
			for (const row of rows) {
				const cols = Object.keys(row).filter((c) => kept.has(c));
				const where = cols.map((c) => `${quote(c)} IS ?`).join(' AND ');
				const found = db.prepare(`SELECT 1 FROM ${quote(table)} WHERE ${where} LIMIT 1`).get(...cols.map((c) => row[c]));
				if (!found) fail(`Table ${table}: a seeded row changed or disappeared: ${JSON.stringify(row)}`);
			}
		}
		const integrity = db.prepare('PRAGMA integrity_check').all();
		if (integrity[0]?.integrity_check !== 'ok') fail(`integrity_check: ${JSON.stringify(integrity)}`);
		const orphans = db.prepare('PRAGMA foreign_key_check').all();
		if (orphans.length) fail(`foreign_key_check found rows pointing at nothing: ${JSON.stringify(orphans)}`);
	}
}

if (failures.length) {
	console.error(`\nMigration safety check failed:\n${failures.map((f) => `  - ${f}`).join('\n')}`);
	process.exit(1);
}
console.log('Migration safety check passed: migrations are append-only and every seeded row survives.');
