// The boot-time database role check (GUARDRAILS §2.6): the app must connect as a role that RLS
// applies to.
import pg from 'pg';
import { describe, expect, inject, it } from 'vitest';
import { databaseRoleViolations, pingDatabase } from '../src/boot.js';
import { useTestDatabase } from '../src/testing/index.js';

const testDb = useTestDatabase();

async function asAdmin<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const url = new URL(inject('platformDb').adminUrl);
  url.pathname = `/${testDb.name}`;
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

describe('databaseRoleViolations()', () => {
  it('accepts app_user', async () => {
    expect(await databaseRoleViolations(testDb.pool('app_user'))).toEqual([]);
    await expect(pingDatabase(testDb.pool('app_user'))).resolves.toBeUndefined();
  });

  it('refuses app_owner, which owns the schema (and every table in it)', async () => {
    const violations = await databaseRoleViolations(testDb.pool('app_owner'));
    expect(violations).toContain('the database role owns the public schema');
  });

  it('refuses a role that owns a table in public', async () => {
    const owner = testDb.pool('app_owner');
    await owner.query('create table boot_probe (id int)');
    try {
      expect(await databaseRoleViolations(owner)).toContain(
        'the database role owns tables (or other relations)',
      );
    } finally {
      await owner.query('drop table boot_probe');
    }
  });

  it('refuses app_owner as the database owner, not only as the schema owner', async () => {
    expect(await databaseRoleViolations(testDb.pool('app_owner'))).toContain(
      'the database role owns the database',
    );
  });

  it('refuses a superuser login disguised as app_user (SET ROLE, or options=-c role=...)', async () => {
    const viaSetRole = await asAdmin(async (c) => {
      await c.query('set role app_user');
      return databaseRoleViolations(c);
    });
    expect(viaSetRole).toContain(
      'the connection switched role after login: connect as the app role itself',
    );
    const url = new URL(inject('platformDb').adminUrl);
    url.pathname = `/${testDb.name}`;
    url.searchParams.set('options', '-c role=app_user');
    const client = new pg.Client({ connectionString: url.toString() });
    await client.connect();
    try {
      const { rows } = await client.query<{ u: string }>('select current_user as u');
      expect(rows[0]?.u).toBe('app_user'); // the disguise works at the database level
      expect(await databaseRoleViolations(client)).toContain(
        'the connection switched role after login: connect as the app role itself',
      );
    } finally {
      await client.end();
    }
  });

  it('refuses a superuser', async () => {
    const violations = await asAdmin((c) => databaseRoleViolations(c));
    expect(violations).toContain('the database role is (or can become) a superuser');
  });

  it('refuses a role that is a member of an owner (it could SET ROLE)', async () => {
    const role = `pt_member_${String(Date.now())}`;
    await asAdmin(async (c) => {
      await c.query(`create role ${role} login in role app_owner`);
    });
    try {
      const url = new URL(inject('platformDb').adminUrl);
      url.username = role;
      url.password = '';
      url.pathname = `/${testDb.name}`;
      const client = new pg.Client({ connectionString: url.toString() });
      await client.connect();
      try {
        expect(await databaseRoleViolations(client)).toContain(
          'the database role owns the public schema',
        );
      } finally {
        await client.end();
      }
    } finally {
      await asAdmin((c) => c.query(`drop role ${role}`));
    }
  });

  it('refuses a role with BYPASSRLS', async () => {
    const role = `pt_bypass_${String(Date.now())}`;
    await asAdmin(async (c) => {
      await c.query(`create role ${role} login bypassrls`);
      await c.query(`grant connect on database "${testDb.name}" to ${role}`);
    });
    try {
      const url = new URL(inject('platformDb').adminUrl);
      url.username = role;
      url.password = '';
      url.pathname = `/${testDb.name}`;
      const client = new pg.Client({ connectionString: url.toString() });
      await client.connect();
      try {
        expect(await databaseRoleViolations(client)).toEqual([
          'the database role can bypass row-level security',
        ]);
      } finally {
        await client.end();
      }
    } finally {
      await asAdmin(async (c) => {
        await c.query(`revoke connect on database "${testDb.name}" from ${role}`);
        await c.query(`drop role ${role}`);
      });
    }
  });

  /** Creates login role `name` (with `extra` SQL run after it), runs fn connected as it, drops it. */
  async function asNewRole(
    name: string,
    setup: string[],
    fn: (client: pg.Client) => Promise<void>,
    teardown: string[] = [],
  ): Promise<void> {
    await asAdmin(async (c) => {
      for (const statement of setup) await c.query(statement);
      await c.query(`grant connect on database "${testDb.name}" to ${name}`);
    });
    try {
      const url = new URL(inject('platformDb').adminUrl);
      url.username = name;
      url.password = '';
      url.pathname = `/${testDb.name}`;
      const client = new pg.Client({ connectionString: url.toString() });
      await client.connect();
      try {
        await fn(client);
      } finally {
        await client.end();
      }
    } finally {
      await asAdmin(async (c) => {
        for (const statement of teardown) await c.query(statement);
        await c.query(`revoke connect on database "${testDb.name}" from ${name}`);
        await c.query(`drop role ${name}`);
      });
    }
  }

  it('refuses a role that is a member of a BYPASSRLS role', async () => {
    const stamp = String(Date.now());
    const parent = `pt_bypass_parent_${stamp}`;
    const child = `pt_bypass_child_${stamp}`;
    await asNewRole(
      child,
      [`create role ${parent} nologin bypassrls`, `create role ${child} login in role ${parent}`],
      async (client) => {
        expect(await databaseRoleViolations(client)).toEqual([
          'the database role can bypass row-level security',
        ]);
      },
      [`revoke ${parent} from ${child}`, `drop role ${parent}`],
    );
  });

  it('refuses a role that is a member of a superuser role', async () => {
    const stamp = String(Date.now());
    const parent = `pt_su_parent_${stamp}`;
    const child = `pt_su_child_${stamp}`;
    await asNewRole(
      child,
      [`create role ${parent} nologin superuser`, `create role ${child} login in role ${parent}`],
      async (client) => {
        expect(await databaseRoleViolations(client)).toContain(
          'the database role is (or can become) a superuser',
        );
      },
      [`revoke ${parent} from ${child}`, `drop role ${parent}`],
    );
  });

  it('refuses a role that owns a schema or a table outside public', async () => {
    const owner = testDb.pool('app_owner');
    await asAdmin((c) => c.query('create schema boot_side authorization app_owner'));
    try {
      expect(await databaseRoleViolations(owner)).toContain(
        'the database role owns a schema other than the system ones',
      );
    } finally {
      await asAdmin((c) => c.query('drop schema boot_side cascade'));
    }
  });

  it.each(['pg_execute_server_program', 'pg_read_server_files', 'pg_write_server_files'])(
    'refuses a role that is a member of %s (it reads data past RLS)',
    async (builtin) => {
      const role = `pt_files_${String(Date.now())}`;
      await asNewRole(
        role,
        [`create role ${role} login`, `grant ${builtin} to ${role}`],
        async (client) => {
          expect(await databaseRoleViolations(client)).toContain(
            'the database role can reach server files or programs',
          );
        },
        [`revoke ${builtin} from ${role}`],
      );
    },
  );

  it('refuses a role with REPLICATION (it can copy the whole database)', async () => {
    const role = `pt_repl_${String(Date.now())}`;
    await asNewRole(role, [`create role ${role} login replication`], async (client) => {
      expect(await databaseRoleViolations(client)).toContain(
        'the database role can replicate the database',
      );
    });
  });

  it('refuses a role that owns a type (an enum can be altered under the tables)', async () => {
    const role = `pt_type_${String(Date.now())}`;
    await asNewRole(
      role,
      [
        `create role ${role} login`,
        `create type public.pt_owned_type as enum ('a')`,
        `alter type public.pt_owned_type owner to ${role}`,
      ],
      async (client) => {
        expect(await databaseRoleViolations(client)).toContain('the database role owns types');
      },
      ['drop type public.pt_owned_type'],
    );
  });

  it('refuses a member of pg_write_all_data or pg_read_all_data', async () => {
    for (const group of ['pg_write_all_data', 'pg_read_all_data']) {
      const role = `pt_all_${group.slice(3, 7)}_${String(Date.now())}`;
      await asNewRole(role, [`create role ${role} login in role ${group}`], async (client) => {
        expect(await databaseRoleViolations(client), group).toContain(
          'the database role can read or write all data',
        );
      });
    }
  });

  it('refuses a business role that is a member of the sign-in role (it could read every account)', async () => {
    const role = `pt_auth_${String(Date.now())}`;
    await asNewRole(role, [`create role ${role} login in role app_auth`], async (client) => {
      expect(await databaseRoleViolations(client)).toContain(
        'the database role is a member of the sign-in role',
      );
    });
  });

  it('refuses a role that owns a function (dropping it can drop a guard trigger)', async () => {
    const role = `pt_fn_${String(Date.now())}`;
    await asNewRole(
      role,
      [
        `create role ${role} login`,
        `create function public.pt_owned_fn() returns int language sql as 'select 1'`,
        `alter function public.pt_owned_fn() owner to ${role}`,
      ],
      async (client) => {
        expect(await databaseRoleViolations(client)).toContain('the database role owns functions');
      },
      ['drop function public.pt_owned_fn()'],
    );
  });
});
