import type {
  AccessStore,
  ModuleConfig,
  ModuleDecision,
  Scope,
  SessionUser,
} from "./types.js";

export const DEFAULT_OWNER_ROLE = "OWNER";

/** The owner and an active heir have full access. */
export function isOwnerLike(
  user: Pick<SessionUser, "role" | "inheritedFrom">,
  config: Pick<ModuleConfig, "ownerRole">
): boolean {
  return (
    user.role === (config.ownerRole ?? DEFAULT_OWNER_ROLE) ||
    Boolean(user.inheritedFrom)
  );
}

export async function buildScope(
  user: SessionUser,
  store: AccessStore,
  config: ModuleConfig
): Promise<Scope> {
  if (isOwnerLike(user, config)) {
    return {
      isOwner: true,
      byModule: new Map(),
      projectIds: new Set(),
      orgModules: new Set(),
    };
  }

  const [grants, orgModules] = await Promise.all([
    store.listGrants(user.id),
    store.getOrgModules(user.id),
  ]);

  const byModule = new Map<string, Set<string>>();
  const projectIds = new Set<string>();
  for (const g of grants) {
    let set = byModule.get(g.moduleKey);
    if (!set) {
      set = new Set();
      byModule.set(g.moduleKey, set);
    }
    set.add(g.projectId);
    projectIds.add(g.projectId);
  }

  return {
    isOwner: false,
    byModule,
    projectIds,
    orgModules: new Set(orgModules.map(String)),
  };
}

export function isKnownModule(config: ModuleConfig, moduleKey: string): boolean {
  return (
    config.projectScoped.includes(moduleKey) ||
    config.orgLevel.includes(moduleKey)
  );
}

/**
 * Decide access to one module and the project filter to apply to its queries.
 * Order matters: org-level responsibility is checked before project grants.
 */
export function decideModuleAccess(
  scope: Scope,
  moduleKey: string,
  config: ModuleConfig
): ModuleDecision {
  if (!isKnownModule(config, moduleKey)) return { allowed: false };
  if (scope.isOwner) return { allowed: true, projectFilter: null };

  // 1. Org-level responsibility sees the whole organization.
  if (scope.orgModules.has(moduleKey)) {
    return { allowed: true, projectFilter: null };
  }

  // 2. Company-wide modules are closed without an org-level grant.
  if (!config.projectScoped.includes(moduleKey)) return { allowed: false };

  // 3. The project list shows every project with any grant.
  if (moduleKey === (config.projectsModule ?? "projects")) {
    if (scope.projectIds.size === 0) return { allowed: false };
    return { allowed: true, projectFilter: [...scope.projectIds] };
  }

  // 4. Everything else: only projects granted for this module.
  const projects = scope.byModule.get(moduleKey);
  if (!projects || projects.size === 0) return { allowed: false };
  return { allowed: true, projectFilter: [...projects] };
}

/** Column that links a module's records to a project, or null for company-wide modules. */
export function projectColumnOf(
  config: ModuleConfig,
  moduleKey: string
): string | null {
  if (moduleKey === (config.projectsModule ?? "projects")) return "id";
  if (!config.projectScoped.includes(moduleKey)) return null;
  return config.projectColumn ?? "project_id";
}
