import { afterEach, describe, expect, it, vi } from 'vitest';
import { dropRunDatabases } from '../src/admin.js';
import {
  adminUrlFromEnv,
  assertLocalCluster,
  DB_ROLES,
  defaultAdminUrl,
  roleUrl,
} from '../src/roles.js';

describe('admin URL and target checks', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('builds the default admin URL from PLATFORM_DB_PORT, like docker-compose.yml', () => {
    vi.stubEnv('DATABASE_ADMIN_URL', undefined);
    vi.stubEnv('PLATFORM_DB_PORT', '55432');
    expect(adminUrlFromEnv()).toBe('postgres://postgres@127.0.0.1:55432/postgres');
    expect(defaultAdminUrl()).toBe('postgres://postgres@127.0.0.1:55432/postgres');
  });

  it('uses DATABASE_ADMIN_URL as given', () => {
    vi.stubEnv('DATABASE_ADMIN_URL', 'postgres://postgres@localhost:5432/postgres');
    expect(adminUrlFromEnv()).toBe('postgres://postgres@localhost:5432/postgres');
  });

  it('refuses admin work on a default-URL server that is not the platform Compose database', () => {
    expect(() => {
      assertLocalCluster('', '127.0.0.1:5433');
    }).toThrow(/not the platform's local database/);
    expect(() => {
      assertLocalCluster('some-other-project', '127.0.0.1:5433');
    }).toThrow(/not the platform's local database/);
    expect(() => {
      assertLocalCluster('platform-local', '127.0.0.1:5433');
    }).not.toThrow();
  });

  it.each(['pt_replay_', 'pt_', 'pt_abc_', 'pt_0123456789', 'xx_0123456789_'])(
    'refuses to drop databases by the prefix %s',
    async (prefix) => {
      const client = { query: vi.fn() };
      await expect(dropRunDatabases(client as never, prefix)).rejects.toThrow(/run id/);
      expect(client.query).not.toHaveBeenCalled();
    },
  );
});

describe('roleUrl', () => {
  it('swaps the user and database of a connection URL and keeps host, port and options', () => {
    const url = roleUrl(
      'postgres://postgres@127.0.0.1:5433/postgres?sslmode=disable',
      'app_user',
      'pt_x_1',
    );
    expect(url).toBe('postgres://app_user@127.0.0.1:5433/pt_x_1?sslmode=disable');
  });

  it('drops any password from the admin URL', () => {
    const url = roleUrl('postgres://postgres:admin-only@localhost/postgres', 'app_owner', 'db1');
    expect(url).toBe('postgres://app_owner@localhost/db1');
  });

  it('refuses a database name outside [a-z0-9_]', () => {
    expect(() => roleUrl('postgres://postgres@localhost/postgres', 'app_user', 'x-y')).toThrow(
      /database name/,
    );
  });

  it('knows the five roles from ARCHITECTURE §3', () => {
    expect([...DB_ROLES].sort()).toEqual([
      'app_auth',
      'app_marketplace',
      'app_owner',
      'app_platform',
      'app_user',
    ]);
  });
});
