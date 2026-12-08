import type { HeirStore, InheritancePatch } from "./heir.js";
import type { AccessStore, Grant, User } from "./types.js";

/** In-memory store for tests and examples. Not meant for production. */
export class MemoryStore implements AccessStore, HeirStore {
  users = new Map<string, User>();
  grants = new Map<string, Grant[]>();
  orgModules = new Map<string, string[]>();

  addUser(user: User): this {
    this.users.set(user.id, { ...user });
    return this;
  }

  grant(userId: string, projectId: string, moduleKey: string): this {
    const list = this.grants.get(userId) ?? [];
    list.push({ projectId, moduleKey });
    this.grants.set(userId, list);
    return this;
  }

  setOrgModules(userId: string, modules: string[]): this {
    this.orgModules.set(userId, modules);
    return this;
  }

  async listGrants(userId: string): Promise<Grant[]> {
    return this.grants.get(userId) ?? [];
  }

  async getOrgModules(userId: string): Promise<string[]> {
    return this.orgModules.get(userId) ?? [];
  }

  async getUser(id: string): Promise<User | null> {
    const u = this.users.get(id);
    return u ? { ...u } : null;
  }

  async findUsersNaming(organizationId: string, heirId: string): Promise<User[]> {
    return [...this.users.values()]
      .filter((u) => u.organizationId === organizationId && u.heirId === heirId)
      .map((u) => ({ ...u }));
  }

  async listUsersWithHeir(): Promise<User[]> {
    return [...this.users.values()].filter((u) => u.heirId).map((u) => ({ ...u }));
  }

  async updateUser(id: string, patch: InheritancePatch): Promise<void> {
    const u = this.users.get(id);
    if (u) Object.assign(u, patch);
  }

  async clearInheritance(organizationId: string, ownerId: string): Promise<number> {
    let n = 0;
    for (const u of this.users.values()) {
      if (u.organizationId === organizationId && u.inheritedFrom === ownerId) {
        u.inheritedFrom = null;
        u.heirActivatedAt = null;
        n++;
      }
    }
    return n;
  }
}

/** Build a user with defaults. */
export function makeUser(partial: Partial<User> & Pick<User, "id">): User {
  return {
    organizationId: "org1",
    role: "STAFF",
    status: "ACTIVE",
    deletedAt: null,
    heirId: null,
    inheritedFrom: null,
    heirActivatedAt: null,
    lastActivityAt: null,
    ...partial,
  };
}
