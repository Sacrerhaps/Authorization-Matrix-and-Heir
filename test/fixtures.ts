import { makeUser, MemoryStore, type ModuleConfig } from "../src/index.js";

export const config: ModuleConfig = {
  projectScoped: ["projects", "tasks", "documents", "payments", "timesheets"],
  orgLevel: ["employees", "payroll", "inventory"],
};

export const NOW = new Date("2026-06-30T12:00:00Z");

export function daysAgo(n: number, from: Date = NOW): Date {
  return new Date(from.getTime() - n * 24 * 60 * 60 * 1000);
}

/** One organization: an owner, a manager, a clerk, an auditor with no grants. */
export function seed(): MemoryStore {
  const s = new MemoryStore();
  s.addUser(makeUser({ id: "owner", role: "OWNER", lastActivityAt: daysAgo(1) }));
  s.addUser(makeUser({ id: "manager", role: "MANAGER" }));
  s.addUser(makeUser({ id: "clerk", role: "STAFF" }));
  s.addUser(makeUser({ id: "auditor", role: "STAFF" }));
  s.grant("manager", "p1", "projects");
  s.grant("manager", "p1", "tasks");
  s.grant("manager", "p2", "tasks");
  s.grant("clerk", "p1", "documents");
  return s;
}
