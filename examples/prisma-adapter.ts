/**
 * Adapter for a Prisma client with these models (field names are examples):
 *
 *   model User {
 *     id String @id
 *     organization_id String
 *     role String
 *     status String
 *     deleted_at DateTime?
 *     heir_id String?
 *     inherited_from String?
 *     heir_activated_at DateTime?
 *     last_activity_at DateTime?
 *     org_modules Json @default("[]")
 *   }
 *
 *   model UserPermission {
 *     id String @id @default(cuid())
 *     user_id String
 *     project_id String
 *     module_key String
 *     @@unique([user_id, project_id, module_key])
 *   }
 *
 * The client is typed structurally so this file compiles without Prisma
 * installed. Pass your real `PrismaClient`.
 */
import type {
  AccessStore,
  Grant,
  HeirStore,
  InheritancePatch,
  User,
} from "../src/index.js";

interface UserRow {
  id: string;
  organization_id: string;
  role: string;
  status: string;
  deleted_at: Date | null;
  heir_id: string | null;
  inherited_from: string | null;
  heir_activated_at: Date | null;
  last_activity_at: Date | null;
  org_modules?: unknown;
}

interface PrismaLike {
  user: {
    findUnique(args: { where: { id: string } }): Promise<UserRow | null>;
    findMany(args: { where: Record<string, unknown> }): Promise<UserRow[]>;
    update(args: { where: { id: string }; data: Record<string, unknown> }): Promise<unknown>;
    updateMany(args: {
      where: Record<string, unknown>;
      data: Record<string, unknown>;
    }): Promise<{ count: number }>;
  };
  userPermission: {
    findMany(args: {
      where: { user_id: string };
      select: { project_id: true; module_key: true };
    }): Promise<{ project_id: string; module_key: string }[]>;
  };
}

function toUser(r: UserRow): User {
  return {
    id: r.id,
    organizationId: r.organization_id,
    role: r.role,
    status: r.status,
    deletedAt: r.deleted_at,
    heirId: r.heir_id,
    inheritedFrom: r.inherited_from,
    heirActivatedAt: r.heir_activated_at,
    lastActivityAt: r.last_activity_at,
  };
}

const COLUMNS: Record<keyof InheritancePatch, string> = {
  heirId: "heir_id",
  inheritedFrom: "inherited_from",
  heirActivatedAt: "heir_activated_at",
  lastActivityAt: "last_activity_at",
};

export function prismaStore(db: PrismaLike): AccessStore & HeirStore {
  return {
    async listGrants(userId): Promise<Grant[]> {
      const rows = await db.userPermission.findMany({
        where: { user_id: userId },
        select: { project_id: true, module_key: true },
      });
      return rows.map((r) => ({ projectId: r.project_id, moduleKey: r.module_key }));
    },

    async getOrgModules(userId) {
      const row = await db.user.findUnique({ where: { id: userId } });
      return Array.isArray(row?.org_modules) ? row.org_modules.map(String) : [];
    },

    async getUser(id) {
      const row = await db.user.findUnique({ where: { id } });
      return row ? toUser(row) : null;
    },

    async findUsersNaming(organizationId, heirId) {
      const rows = await db.user.findMany({
        where: { organization_id: organizationId, heir_id: heirId },
      });
      return rows.map(toUser);
    },

    async listUsersWithHeir() {
      const rows = await db.user.findMany({ where: { heir_id: { not: null } } });
      return rows.map(toUser);
    },

    async updateUser(id, patch) {
      const data: Record<string, unknown> = {};
      for (const key of Object.keys(patch) as (keyof InheritancePatch)[]) {
        data[COLUMNS[key]] = patch[key];
      }
      await db.user.update({ where: { id }, data });
    },

    async clearInheritance(organizationId, ownerId) {
      const res = await db.user.updateMany({
        where: { organization_id: organizationId, inherited_from: ownerId },
        data: { inherited_from: null, heir_activated_at: null },
      });
      return res.count;
    },
  };
}
