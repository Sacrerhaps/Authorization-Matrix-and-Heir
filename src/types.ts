/** A user as the library sees it. Map your own record onto this shape. */
export interface User {
  id: string;
  organizationId: string;
  role: string;
  /** Roles held in addition to `role`. Only used by the role check. */
  additionalRoles?: string[];
  status: string;
  deletedAt: Date | null;
  /** Set on an owner: the user named as heir. */
  heirId: string | null;
  /** Set on an heir while the succession is active: the owner it came from. */
  inheritedFrom: string | null;
  /** Set on an heir when the succession became active. */
  heirActivatedAt: Date | null;
  /** Owners only: last time the owner used the system. */
  lastActivityAt: Date | null;
}

/** The identity attached to a request by your authentication layer. */
export interface SessionUser {
  id: string;
  organizationId: string;
  role: string;
  additionalRoles?: string[];
  inheritedFrom?: string | null;
}

export interface Grant {
  projectId: string;
  moduleKey: string;
}

export interface ModuleConfig {
  /** Modules whose records belong to a project. Grants are per project and module. */
  projectScoped: string[];
  /** Modules with no project link (company-wide). Owner only, unless granted at org level. */
  orgLevel: string[];
  /** Role name of the owner. Default "OWNER". */
  ownerRole?: string;
  /**
   * The project-scoped module that lists projects themselves. A user sees every
   * project they hold a grant in, for any module. Default "projects".
   */
  projectsModule?: string;
  /** Column that links a record to its project. Default "project_id". */
  projectColumn?: string;
}

/** What `enforce` needs from your database. */
export interface AccessStore {
  listGrants(userId: string): Promise<Grant[]>;
  /** Modules on which the user is responsible company-wide. */
  getOrgModules(userId: string): Promise<string[]>;
}

export interface Scope {
  /** Owner or active heir. */
  isOwner: boolean;
  /** module key -> project ids the user may use it in. */
  byModule: Map<string, Set<string>>;
  /** Every project the user holds any grant in. */
  projectIds: Set<string>;
  /** Modules the user is responsible for across the whole organization. */
  orgModules: Set<string>;
}

export type ModuleDecision =
  | { allowed: false }
  /** `projectFilter` null means no filter: every project. */
  | { allowed: true; projectFilter: string[] | null };

export type DenyReason =
  | "unauthenticated"
  | "no-organization"
  | "role"
  | "module";

export type Decision =
  | { allowed: false; reason: DenyReason }
  | { allowed: true; scope: Scope; projectFilter: string[] | null };
