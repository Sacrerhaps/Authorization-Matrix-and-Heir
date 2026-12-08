import { buildScope, decideModuleAccess, isOwnerLike } from "./scope.js";
import type {
  AccessStore,
  Decision,
  DenyReason,
  ModuleConfig,
  SessionUser,
} from "./types.js";

export interface EnforceInput {
  /** Null or undefined when nobody is signed in. */
  session: SessionUser | null | undefined;
  store: AccessStore;
  config: ModuleConfig;
  /** Module the route belongs to. Leave out for routes with no module. */
  module?: string;
  /** Roles allowed on this route. Empty or missing means any signed-in user. */
  roles?: string[];
}

/**
 * The one check every route goes through.
 *
 * 1. A session must exist.
 * 2. The session must carry an organization (tenant).
 * 3. If `roles` is given, the user needs one of them. Owner and active heir pass.
 * 4. If `module` is given, the module decision must allow it.
 */
export async function enforce(input: EnforceInput): Promise<Decision> {
  const { session, store, config, module, roles } = input;

  if (!session) return deny("unauthenticated");
  if (!session.organizationId) return deny("no-organization");

  const ownerLike = isOwnerLike(session, config);

  if (roles && roles.length > 0 && !ownerLike) {
    const held = [session.role, ...(session.additionalRoles ?? [])];
    if (!roles.some((r) => held.includes(r))) return deny("role");
  }

  const scope = await buildScope(session, store, config);

  if (module !== undefined) {
    const decision = decideModuleAccess(scope, module, config);
    if (!decision.allowed) return deny("module");
    return { allowed: true, scope, projectFilter: decision.projectFilter };
  }

  return { allowed: true, scope, projectFilter: null };
}

function deny(reason: DenyReason): Decision {
  return { allowed: false, reason };
}

/** HTTP status for a denial. */
export function statusFor(reason: DenyReason): 401 | 403 {
  return reason === "unauthenticated" ? 401 : 403;
}
