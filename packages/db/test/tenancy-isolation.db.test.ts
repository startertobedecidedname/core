// The isolation kit's repository matrix (P0-04 acceptance): through every tenant repository
// function, business A cannot read, list, update or delete B's rows. The functions are called
// through trackCalls(), and the last test checks that every exported repository function was really
// called by a case (or is exempt, with a reason).
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { withBusiness } from '../src/tenancy/context.js';
import * as repositories from '../src/tenancy/repositories.js';
import {
  assertMatrixCovers,
  createTestBusiness,
  createTestUser,
  describeIsolation,
  isolationCase,
  trackCalls,
  useTestDatabase,
  type Reach,
} from '../src/testing/index.js';

const testDb = useTestDatabase();
const { api, called } = trackCalls(repositories);

type Fixture = repositories.Business;
let a: Fixture;
let b: Fixture;

beforeAll(async () => {
  a = await createTestBusiness(testDb.db, { name: 'Fixture A' });
  b = await createTestBusiness(testDb.db, { name: 'Fixture B' });
});

const reach = (found: boolean): Reach => (found ? 'ok' : 'not_found');

// Fixtures and checks use the untracked repositories; only `act` calls through `api`.
const addMember = async (owner: Fixture, role: repositories.BusinessRole = 'cashier') => {
  const user = await createTestUser(testDb.authDb);
  return withBusiness(testDb.db, owner.id, (ctx) =>
    repositories.addMembership(ctx, { userId: user.id, role }),
  );
};

const readMember = (owner: Fixture, id: string) =>
  withBusiness(testDb.db, owner.id, (ctx) => repositories.getMembership(ctx, id));

const auditEntry = (): repositories.AuditEntry => ({
  actor: { type: 'system' },
  action: 'fixture.write',
  subject: { type: 'business', id: randomUUID() },
});

const writeAudit = (owner: Fixture) =>
  withBusiness(testDb.db, owner.id, (ctx) => repositories.audit(ctx, auditEntry()));

const cases = [
  isolationCase<Fixture, Fixture>({
    name: 'getBusiness',
    prepare: (owner) => Promise.resolve(owner),
    act: async (actor, target) =>
      reach(
        (await withBusiness(testDb.db, actor.id, (ctx) => api.getBusiness(ctx, target.id))) !==
          undefined,
      ),
  }),
  isolationCase<Fixture, Fixture>({
    name: 'updateBusiness',
    prepare: async (owner) =>
      (await withBusiness(testDb.db, owner.id, (ctx) => repositories.getBusiness(ctx, owner.id))) ??
      owner,
    act: async (actor, target) =>
      reach(
        (await withBusiness(testDb.db, actor.id, (ctx) =>
          api.updateBusiness(ctx, target.id, { name: `Renamed ${randomUUID()}` }),
        )) !== undefined,
      ),
    intact: async (owner, before) => {
      const now = await withBusiness(testDb.db, owner.id, (ctx) =>
        repositories.getBusiness(ctx, owner.id),
      );
      expect(now).toEqual(before);
    },
  }),
  isolationCase<Fixture, repositories.Membership>({
    name: 'listMemberships',
    prepare: (owner) => addMember(owner),
    act: async (actor, target) =>
      reach(
        (await withBusiness(testDb.db, actor.id, (ctx) => api.listMemberships(ctx))).some(
          (m) => m.id === target.id,
        ),
      ),
  }),
  isolationCase<Fixture, repositories.Membership>({
    name: 'getMembership',
    prepare: (owner) => addMember(owner),
    act: async (actor, target) =>
      reach(
        (await withBusiness(testDb.db, actor.id, (ctx) => api.getMembership(ctx, target.id))) !==
          undefined,
      ),
  }),
  isolationCase<Fixture, { business: Fixture; members: string[] }>({
    // addMembership takes no business id: it writes under the context's business. The case checks
    // that a write by A never lands in B.
    name: 'addMembership',
    prepare: async (owner) => ({
      business: owner,
      members: (
        await withBusiness(testDb.db, owner.id, (ctx) => repositories.listMemberships(ctx))
      ).map((m) => m.id),
    }),
    act: async (actor, target) => {
      const user = await createTestUser(testDb.authDb);
      const added = await withBusiness(testDb.db, actor.id, (ctx) =>
        api.addMembership(ctx, { userId: user.id, role: 'cashier' }),
      );
      return reach(added.businessId === target.business.id);
    },
    intact: async (owner, before) => {
      const now = await withBusiness(testDb.db, owner.id, (ctx) =>
        repositories.listMemberships(ctx),
      );
      expect(now.map((m) => m.id).sort()).toEqual([...before.members].sort());
    },
  }),
  isolationCase<Fixture, repositories.Membership>({
    name: 'updateMembershipRole',
    prepare: (owner) => addMember(owner, 'cashier'),
    act: async (actor, target) =>
      reach(
        (await withBusiness(testDb.db, actor.id, (ctx) =>
          api.updateMembershipRole(ctx, target.id, 'manager'),
        )) !== undefined,
      ),
    intact: async (owner, before) => {
      expect(await readMember(owner, before.id)).toEqual(before);
    },
  }),
  isolationCase<Fixture, repositories.AuditLogEntry>({
    name: 'listAuditLog',
    prepare: (owner) => writeAudit(owner),
    act: async (actor, target) =>
      reach(
        (await withBusiness(testDb.db, actor.id, (ctx) => api.listAuditLog(ctx))).some(
          (e) => e.businessId === target.businessId && e.seq === target.seq,
        ),
      ),
  }),
  isolationCase<Fixture, { business: Fixture; seqs: number[] }>({
    // audit takes no business id: it writes under the context's business. A write by A must never
    // land in B's log.
    name: 'audit',
    prepare: async (owner) => ({
      business: owner,
      seqs: (await withBusiness(testDb.db, owner.id, (ctx) => repositories.listAuditLog(ctx))).map(
        (e) => e.seq,
      ),
    }),
    act: async (actor, target) => {
      const written = await withBusiness(testDb.db, actor.id, (ctx) =>
        api.audit(ctx, auditEntry()),
      );
      return reach(written.businessId === target.business.id);
    },
    intact: async (owner, before) => {
      const now = await withBusiness(testDb.db, owner.id, (ctx) => repositories.listAuditLog(ctx));
      expect(now.map((e) => e.seq)).toEqual(before.seqs);
    },
  }),
  isolationCase<Fixture, repositories.Membership>({
    name: 'removeMembership',
    prepare: (owner) => addMember(owner),
    act: async (actor, target) =>
      reach(await withBusiness(testDb.db, actor.id, (ctx) => api.removeMembership(ctx, target.id))),
    intact: async (owner, before) => {
      expect(await readMember(owner, before.id)).toEqual(before);
    },
  }),
];

describeIsolation('repository isolation matrix', () => ({ a, b }), cases);

describe('repository isolation matrix coverage', () => {
  // Runs after the matrix (tests in a file run in order). Every exported repository function must
  // have been called through the tracked wrapper.
  it('calls every tenant repository function, or exempts it with a reason', () => {
    assertMatrixCovers(
      Object.entries(repositories)
        .filter(([, value]) => typeof value === 'function')
        .map(([name]) => name),
      called,
      {
        createBusiness:
          'creates a new tenant under its own new id; it reaches no existing business. ' +
          'tenancy-context.db.test.ts checks that only its own context sees it, and ' +
          'tenancy-sql.db.test.ts that an insert under another id is refused.',
        verifyAuditChain:
          'takes no id: it reads only the context business chain (RLS plus an explicit filter). ' +
          'audit.db.test.ts checks its row count against that business entries alone.',
      },
    );
  });
});
