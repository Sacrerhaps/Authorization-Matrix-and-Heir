import { DEFAULT_OWNER_ROLE } from "./scope.js";
import type { User } from "./types.js";

export const DEFAULT_INACTIVITY_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export type InheritancePatch = Partial<
  Pick<User, "heirId" | "inheritedFrom" | "heirActivatedAt" | "lastActivityAt">
>;

/** What the heir functions need from your database. */
export interface HeirStore {
  getUser(id: string): Promise<User | null>;
  /** Users in the organization whose `heirId` is the given id. */
  findUsersNaming(organizationId: string, heirId: string): Promise<User[]>;
  /** Every user that has `heirId` set, across organizations. */
  listUsersWithHeir(): Promise<User[]>;
  updateUser(id: string, patch: InheritancePatch): Promise<void>;
  /**
   * Clear `inheritedFrom` and `heirActivatedAt` on every user inheriting from
   * the owner. Return how many users were changed.
   */
  clearInheritance(organizationId: string, ownerId: string): Promise<number>;
}

export type HeirEvent =
  | { type: "designated"; ownerId: string; heirId: string }
  | { type: "removed"; ownerId: string; heirId: string }
  | { type: "activated"; ownerId: string; heirId: string; at: Date }
  | { type: "deactivated"; ownerId: string; at: Date };

export interface HeirOptions {
  /** Role name of the owner. Default "OWNER". */
  ownerRole?: string;
  /** Days without activity before the heir takes over. Default 30. */
  inactivityDays?: number;
  onEvent?: (event: HeirEvent) => void | Promise<void>;
}

export type DesignateError =
  | "not-owner"
  | "self"
  | "invalid-candidate"
  | "locked";

export type DesignateResult =
  | { ok: true; heirId: string | null }
  | { ok: false; error: DesignateError };

function ownerRole(o: HeirOptions): string {
  return o.ownerRole ?? DEFAULT_OWNER_ROLE;
}

function isLiveOwner(user: User, o: HeirOptions): boolean {
  return (
    user.role === ownerRole(o) && user.status === "ACTIVE" && user.deletedAt === null
  );
}

/**
 * An owner is inactive when the last activity is older than the threshold.
 * An owner with no recorded activity counts as inactive.
 */
export function isOwnerInactive(
  owner: Pick<User, "lastActivityAt">,
  now: Date,
  options: HeirOptions = {}
): boolean {
  if (!owner.lastActivityAt) return true;
  const days = options.inactivityDays ?? DEFAULT_INACTIVITY_DAYS;
  return owner.lastActivityAt.getTime() < now.getTime() - days * DAY_MS;
}

/** Record that the owner used the system. Call it from your login or request path. */
export async function recordActivity(
  store: HeirStore,
  userId: string,
  now: Date
): Promise<void> {
  await store.updateUser(userId, { lastActivityAt: now });
}

/**
 * Set or clear the owner's heir. Pass `heirId` null to clear.
 *
 * Only the owner role may do this. The heir must be another active user of the
 * same organization who is not deleted. Once the heir has taken over, the
 * designation cannot be changed or removed until the owner returns.
 * A change counts as owner activity.
 */
export async function designateHeir(args: {
  store: HeirStore;
  ownerId: string;
  heirId: string | null;
  now: Date;
  options?: HeirOptions;
}): Promise<DesignateResult> {
  const { store, ownerId, heirId, now } = args;
  const options = args.options ?? {};

  const owner = await store.getUser(ownerId);
  if (!owner || owner.role !== ownerRole(options)) {
    return { ok: false, error: "not-owner" };
  }

  if (owner.heirId) {
    const current = await store.getUser(owner.heirId);
    if (current && current.inheritedFrom === owner.id) {
      return { ok: false, error: "locked" };
    }
  }

  if (heirId !== null) {
    if (heirId === owner.id) return { ok: false, error: "self" };
    const candidate = await store.getUser(heirId);
    if (
      !candidate ||
      candidate.organizationId !== owner.organizationId ||
      candidate.deletedAt !== null ||
      candidate.status !== "ACTIVE"
    ) {
      return { ok: false, error: "invalid-candidate" };
    }
  }

  const previous = owner.heirId;
  await store.updateUser(owner.id, { heirId, lastActivityAt: now });

  if (options.onEvent) {
    if (previous && previous !== heirId) {
      await options.onEvent({ type: "removed", ownerId: owner.id, heirId: previous });
    }
    if (heirId && heirId !== previous) {
      await options.onEvent({ type: "designated", ownerId: owner.id, heirId });
    }
  }
  return { ok: true, heirId };
}

/**
 * Evaluate succession for one user. Call it when the user signs in and use the
 * returned value as `inheritedFrom` in the session.
 *
 * Owner: signing in ends every succession in progress for this owner.
 * Anyone else: if an active owner in the same organization named this user as
 * heir and has been inactive past the threshold, the user inherits from that
 * owner. If that is no longer true, the inheritance ends.
 */
export async function syncInheritance(args: {
  store: HeirStore;
  user: User;
  now: Date;
  options?: HeirOptions;
}): Promise<string | null> {
  const { store, user, now } = args;
  const options = args.options ?? {};

  if (user.role === ownerRole(options)) {
    const cleared = await store.clearInheritance(user.organizationId, user.id);
    if (cleared > 0 && options.onEvent) {
      await options.onEvent({ type: "deactivated", ownerId: user.id, at: now });
    }
    return null;
  }

  const naming = await store.findUsersNaming(user.organizationId, user.id);
  const owner = naming.find(
    (o) => isLiveOwner(o, options) && isOwnerInactive(o, now, options)
  );

  if (owner) {
    if (user.inheritedFrom !== owner.id) {
      await store.updateUser(user.id, {
        inheritedFrom: owner.id,
        heirActivatedAt: now,
      });
      if (options.onEvent) {
        await options.onEvent({
          type: "activated",
          ownerId: owner.id,
          heirId: user.id,
          at: now,
        });
      }
    }
    return owner.id;
  }

  if (user.inheritedFrom) {
    await store.updateUser(user.id, { inheritedFrom: null, heirActivatedAt: null });
    return null;
  }
  return user.inheritedFrom;
}

/**
 * Scheduled sweep for apps that do not want to wait for the heir to sign in.
 * Activates every heir whose owner is inactive. Returns the activated pairs.
 */
export async function activateDueHeirs(args: {
  store: HeirStore;
  now: Date;
  options?: HeirOptions;
}): Promise<{ ownerId: string; heirId: string }[]> {
  const { store, now } = args;
  const options = args.options ?? {};
  const activated: { ownerId: string; heirId: string }[] = [];

  for (const owner of await store.listUsersWithHeir()) {
    if (!owner.heirId) continue;
    if (!isLiveOwner(owner, options) || !isOwnerInactive(owner, now, options)) continue;
    const heir = await store.getUser(owner.heirId);
    if (!heir || heir.inheritedFrom === owner.id) continue;

    await store.updateUser(heir.id, { inheritedFrom: owner.id, heirActivatedAt: now });
    activated.push({ ownerId: owner.id, heirId: heir.id });
    if (options.onEvent) {
      await options.onEvent({ type: "activated", ownerId: owner.id, heirId: heir.id, at: now });
    }
  }
  return activated;
}
