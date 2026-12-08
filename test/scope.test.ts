import { describe, expect, it } from "vitest";
import {
  buildScope,
  decideModuleAccess,
  isOwnerLike,
  projectColumnOf,
  type SessionUser,
} from "../src/index.js";
import { config, seed } from "./fixtures.js";

function session(id: string, role: string, inheritedFrom: string | null = null): SessionUser {
  return { id, organizationId: "org1", role, inheritedFrom };
}

describe("isOwnerLike", () => {
  it.each([
    ["owner role", "OWNER", null, true],
    ["manager", "MANAGER", null, false],
    ["staff with inheritance", "STAFF", "owner", true],
    ["manager with inheritance", "MANAGER", "owner", true],
    ["empty inheritance string", "STAFF", "", false],
  ])("%s", (_name, role, inheritedFrom, expected) => {
    expect(isOwnerLike({ role, inheritedFrom }, config)).toBe(expected);
  });

  it("honours a custom owner role", () => {
    expect(isOwnerLike({ role: "BOSS" }, { ...config, ownerRole: "BOSS" })).toBe(true);
    expect(isOwnerLike({ role: "OWNER" }, { ...config, ownerRole: "BOSS" })).toBe(false);
  });
});

describe("decideModuleAccess", () => {
  const store = seed();
  store.grant("clerk", "p3", "projects");
  store.setOrgModules("manager", ["payroll", "timesheets"]);
  store.setOrgModules("auditor", ["inventory"]);

  type Row = {
    name: string;
    user: SessionUser;
    module: string;
    expected: { allowed: false } | { allowed: true; projectFilter: string[] | null };
  };

  const rows: Row[] = [
    { name: "owner, project module", user: session("owner", "OWNER"), module: "tasks", expected: { allowed: true, projectFilter: null } },
    { name: "owner, org-level module", user: session("owner", "OWNER"), module: "payroll", expected: { allowed: true, projectFilter: null } },
    { name: "owner, unknown module", user: session("owner", "OWNER"), module: "nope", expected: { allowed: false } },
    { name: "heir, project module", user: session("clerk", "STAFF", "owner"), module: "payments", expected: { allowed: true, projectFilter: null } },
    { name: "heir, org-level module", user: session("auditor", "STAFF", "owner"), module: "employees", expected: { allowed: true, projectFilter: null } },
    { name: "manager, granted module", user: session("manager", "MANAGER"), module: "tasks", expected: { allowed: true, projectFilter: ["p1", "p2"] } },
    { name: "manager, module with one project", user: session("manager", "MANAGER"), module: "documents", expected: { allowed: false } },
    { name: "manager, projects list", user: session("manager", "MANAGER"), module: "projects", expected: { allowed: true, projectFilter: ["p1", "p2"] } },
    { name: "manager, module never granted", user: session("manager", "MANAGER"), module: "payments", expected: { allowed: false } },
    { name: "manager, org-level grant", user: session("manager", "MANAGER"), module: "payroll", expected: { allowed: true, projectFilter: null } },
    { name: "manager, org-level module not granted", user: session("manager", "MANAGER"), module: "employees", expected: { allowed: false } },
    { name: "clerk, document grant", user: session("clerk", "STAFF"), module: "documents", expected: { allowed: true, projectFilter: ["p1"] } },
    { name: "clerk, projects list from any grant", user: session("clerk", "STAFF"), module: "projects", expected: { allowed: true, projectFilter: ["p1", "p3"] } },
    { name: "auditor, no grants", user: session("auditor", "STAFF"), module: "tasks", expected: { allowed: false } },
    { name: "auditor, projects list with no grants", user: session("auditor", "STAFF"), module: "projects", expected: { allowed: false } },
    { name: "auditor, org-level inventory", user: session("auditor", "STAFF"), module: "inventory", expected: { allowed: true, projectFilter: null } },
    { name: "unknown module for manager", user: session("manager", "MANAGER"), module: "ghost", expected: { allowed: false } },
  ];

  it.each(rows)("$name", async ({ user, module, expected }) => {
    const scope = await buildScope(user, store, config);
    const got = decideModuleAccess(scope, module, config);
    if (got.allowed && got.projectFilter) got.projectFilter.sort();
    expect(got).toEqual(expected);
  });

  it("org-level responsibility wins over project grants", async () => {
    // timesheets is project-scoped. The manager also holds it org-wide.
    store.grant("manager", "p1", "timesheets");
    const scope = await buildScope(session("manager", "MANAGER"), store, config);
    expect(decideModuleAccess(scope, "timesheets", config)).toEqual({
      allowed: true,
      projectFilter: null,
    });
  });

  it("a user with only a project grant on the same module stays filtered", async () => {
    store.grant("clerk", "p9", "timesheets");
    const scope = await buildScope(session("clerk", "STAFF"), store, config);
    expect(decideModuleAccess(scope, "timesheets", config)).toEqual({
      allowed: true,
      projectFilter: ["p9"],
    });
  });
});

describe("buildScope", () => {
  it("returns an empty scope flagged as owner for owners", async () => {
    const scope = await buildScope(session("owner", "OWNER"), seed(), config);
    expect(scope.isOwner).toBe(true);
    expect(scope.byModule.size).toBe(0);
  });

  it("does not query the store for owners", async () => {
    const store = seed();
    store.listGrants = async () => {
      throw new Error("should not be called");
    };
    await expect(buildScope(session("owner", "OWNER"), store, config)).resolves.toBeDefined();
  });

  it("groups grants by module and collects project ids", async () => {
    const scope = await buildScope(session("manager", "MANAGER"), seed(), config);
    expect([...(scope.byModule.get("tasks") ?? [])].sort()).toEqual(["p1", "p2"]);
    expect([...scope.projectIds].sort()).toEqual(["p1", "p2"]);
  });
});

describe("projectColumnOf", () => {
  it.each([
    ["projects", "id"],
    ["tasks", "project_id"],
    ["payroll", null],
    ["ghost", null],
  ])("%s", (module, expected) => {
    expect(projectColumnOf(config, module)).toBe(expected);
  });

  it("uses a configured column", () => {
    expect(projectColumnOf({ ...config, projectColumn: "site_id" }, "tasks")).toBe("site_id");
  });
});
