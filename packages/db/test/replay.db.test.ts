import { integer, pgTable } from 'drizzle-orm/pg-core';
import pg from 'pg';
import { describe, expect, inject, it } from 'vitest';
import { replayGate, replayMigrations, schemaDrift } from '../src/replay.js';
import * as schema from '../src/schema/index.js';

const { adminUrl } = inject('platformDb');

describe('migration replay (QUALITY §2 gate 5)', () => {
  it('finds no drift between the migrated database and the schema definition', async () => {
    const drift = await replayMigrations(adminUrl, (db) => schemaDrift(db));
    expect(drift).toEqual([]);
  });

  it('detects a table that the database has but the schema does not define', async () => {
    const drift = await replayMigrations(adminUrl, async (db, owner) => {
      await owner.query('create table planted_drift (id integer primary key)');
      return schemaDrift(db);
    });
    expect(drift.join('\n')).toMatch(/planted_drift/);
  });

  it('detects a column that the database has but the schema does not define', async () => {
    const plantedCols = pgTable('planted_cols', { id: integer('id').primaryKey() });
    const drift = await replayMigrations(adminUrl, async (db, owner) => {
      await owner.query('create table planted_cols (id integer primary key, extra text)');
      return schemaDrift(db, { ...schema, plantedCols });
    });
    expect(drift.join('\n')).toMatch(/extra/);
  });

  it('reports an ambiguous rename as drift instead of stopping at a prompt', async () => {
    const renamed = pgTable('planted_rename', { id: integer('id').primaryKey(), c: integer('c') });
    const drift = await replayMigrations(adminUrl, async (db, owner) => {
      await owner.query('create table planted_rename (id integer primary key, b integer)');
      return schemaDrift(db, { ...schema, renamed });
    });
    expect(drift.join('\n')).toMatch(/ambiguous change/);
  });

  it('detects a table that the schema defines but no migration creates', async () => {
    const missing = pgTable('planted_missing', { id: integer('id').primaryKey() });
    const drift = await replayMigrations(adminUrl, (db) => schemaDrift(db, { ...schema, missing }));
    expect(drift.join('\n')).toMatch(/planted_missing/);
  });

  it('drops the database and keeps the callback error when its connections do not close', async () => {
    let name = '';
    const failing = replayMigrations(
      adminUrl,
      async (_db, owner) => {
        const { rows } = await owner.query<{ name: string }>('select current_database() as name');
        name = rows[0]?.name ?? '';
        // Never given back. The forced drop then kills it: closePool must have given it an error
        // listener, or that error is uncaught.
        await owner.connect();
        throw new Error('the callback failed');
      },
      { closeTimeoutMs: 200 },
    );
    await expect(failing).rejects.toThrow('the callback failed');
    expect(name).toMatch(/^pt_replay_/);
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    try {
      const { rowCount } = await admin.query('select 1 from pg_database where datname = $1', [
        name,
      ]);
      expect(rowCount).toBe(0);
    } finally {
      await admin.end();
    }
  });

  it('makes the gate exit 1 on drift and 0 without it', async () => {
    const lines: string[] = [];
    const log = (line: string) => {
      lines.push(line);
    };
    const missing = pgTable('planted_gate', { id: integer('id').primaryKey() });
    expect(await replayGate(adminUrl, { schema: { ...schema, missing }, log })).toBe(1);
    expect(lines.join('\n')).toMatch(/planted_gate/);
    expect(await replayGate(adminUrl, { log })).toBe(0);
  });
});
