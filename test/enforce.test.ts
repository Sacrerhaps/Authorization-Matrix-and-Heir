import { describe, expect, it } from "vitest";
import { enforce, statusFor, type SessionUser } from "../src/index.js";
import { config, seed } from "./fixtures.js";

const store = seed();

function s(id: string, role: string, extra: Partial<SessionUser> = {}): SessionUser {
  return { id, organizationId: "org1", role, ...extra };
}

describe("enforce", () => {
  type Row = {
    name: string;
    session: SessionUser | null | undefined;
    module?: string;
    roles?: string[];
    expected: "allowed" | "unauthenticated" | "no-organization" | "role" | "module";
  };

  const rows: Row[] = [
    { name: "no session", session: null, expected: "unauthenticated" },
    { name: "undefined session", session: undefined, module: "tasks", expected: "unauthenticated" },
    { name: "session without organization", session: s("manager", "MANAGER", { organizationId: "" }), expected: "no-organization" },
    { name: "no module, no roles", session: s("clerk", "STAFF"), expected: "allowed" },
    { name: "empty roles list means any user", session: s("clerk", "STAFF"), roles: [], expected: "allowed" },
    { name: "role matches", session: s("manager", "MANAGER"), roles: ["MANAGER"], expected: "allowed" },
    { name: "role does not match", session: s("clerk", "STAFF"), roles: ["MANAGER"], expected: "role" },
    { name: "additional role matches", session: s("clerk", "STAFF", { additionalRoles: ["MANAGER"] }), roles: ["MANAGER"], expected: "allowed" },
    { name: "owner bypasses role list", session: s("owner", "OWNER"), roles: ["MANAGER"], expected: "allowed" },
    { name: "heir bypasses role list", session: s("clerk", "STAFF", { inheritedFrom: "owner" }), roles: ["MANAGER"], expected: "allowed" },
    { name: "module granted", session: s("manager", "MANAGER"), module: "tasks", expected: "allowed" },
    { name: "module not granted", session: s("manager", "MANAGER"), module: "payments", expected: "module" },
    { name: "role passes, module fails", session: s("manager", "MANAGER"), module: "payments", roles: ["MANAGER"], expected: "module" },
    { name: "role fails before module", session: s("clerk", "STAFF"), module: "documents", roles: ["MANAGER"], expected: "role" },
    { name: "owner on any module", session: s("owner", "OWNER"), module: "payroll", expected: "allowed" },
    { name: "heir on org-level module", session: s("auditor", "STAFF", { inheritedFrom: "owner" }), module: "payroll", expected: "allowed" },
    { name: "unknown module", session: s("owner", "OWNER"), module: "ghost", expected: "module" },
  ];

  it.each(rows)("$name", async ({ session, module, roles, expected }) => {
    const d = await enforce({ session, store, config, module, roles });
    if (expected === "allowed") {
      expect(d.allowed).toBe(true);
    } else {
      expect(d).toEqual({ allowed: false, reason: expected });
    }
  });

  it("returns the project filter with the decision", async () => {
    const d = await enforce({ session: s("manager", "MANAGER"), store, config, module: "tasks" });
    expect(d.allowed && d.projectFilter?.slice().sort()).toEqual(["p1", "p2"]);
  });

  it("returns a null filter for owners", async () => {
    const d = await enforce({ session: s("owner", "OWNER"), store, config, module: "tasks" });
    expect(d.allowed && d.projectFilter).toBeNull();
  });
});

describe("statusFor", () => {
  it.each([
    ["unauthenticated", 401],
    ["no-organization", 403],
    ["role", 403],
    ["module", 403],
  ] as const)("%s", (reason, status) => {
    expect(statusFor(reason)).toBe(status);
  });
});
