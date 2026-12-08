import { describe, expect, it } from "vitest";
import {
  activateDueHeirs,
  designateHeir,
  isOwnerInactive,
  makeUser,
  MemoryStore,
  recordActivity,
  syncInheritance,
  buildScope,
  decideModuleAccess,
  type HeirEvent,
  type User,
} from "../src/index.js";
import { NOW, config, daysAgo } from "./fixtures.js";

function org(owner: Partial<User> = {}): MemoryStore {
  return new MemoryStore()
    .addUser(makeUser({ id: "owner", role: "OWNER", lastActivityAt: daysAgo(1), ...owner }))
    .addUser(makeUser({ id: "deputy", role: "MANAGER" }))
    .addUser(makeUser({ id: "clerk", role: "STAFF" }))
    .addUser(makeUser({ id: "gone", role: "STAFF", deletedAt: daysAgo(3) }))
    .addUser(makeUser({ id: "frozen", role: "STAFF", status: "FROZEN" }))
    .addUser(makeUser({ id: "outsider", role: "STAFF", organizationId: "org2" }));
}

describe("isOwnerInactive", () => {
  it.each([
    ["no recorded activity", null, true],
    ["1 day ago", daysAgo(1), false],
    ["29 days ago", daysAgo(29), false],
    ["exactly 30 days ago", daysAgo(30), false],
    ["30 days and 1 second ago", new Date(daysAgo(30).getTime() - 1000), true],
    ["90 days ago", daysAgo(90), true],
  ])("%s", (_name, last, expected) => {
    expect(isOwnerInactive({ lastActivityAt: last }, NOW)).toBe(expected);
  });

  it("uses a custom threshold", () => {
    expect(isOwnerInactive({ lastActivityAt: daysAgo(10) }, NOW, { inactivityDays: 7 })).toBe(true);
    expect(isOwnerInactive({ lastActivityAt: daysAgo(10) }, NOW, { inactivityDays: 14 })).toBe(false);
  });
});

describe("designateHeir", () => {
  const rows = [
    { name: "valid candidate", by: "owner", heir: "deputy", expected: { ok: true, heirId: "deputy" } },
    { name: "clear the heir", by: "owner", heir: null, expected: { ok: true, heirId: null } },
    { name: "non-owner cannot designate", by: "deputy", heir: "clerk", expected: { ok: false, error: "not-owner" } },
    { name: "unknown requester", by: "nobody", heir: "clerk", expected: { ok: false, error: "not-owner" } },
    { name: "owner as own heir", by: "owner", heir: "owner", expected: { ok: false, error: "self" } },
    { name: "unknown candidate", by: "owner", heir: "nobody", expected: { ok: false, error: "invalid-candidate" } },
    { name: "deleted candidate", by: "owner", heir: "gone", expected: { ok: false, error: "invalid-candidate" } },
    { name: "frozen candidate", by: "owner", heir: "frozen", expected: { ok: false, error: "invalid-candidate" } },
    { name: "candidate from another organization", by: "owner", heir: "outsider", expected: { ok: false, error: "invalid-candidate" } },
  ];

  it.each(rows)("$name", async ({ by, heir, expected }) => {
    const store = org();
    expect(await designateHeir({ store, ownerId: by, heirId: heir, now: NOW })).toEqual(expected);
  });

  it("stores the heir and counts as owner activity", async () => {
    const store = org({ lastActivityAt: daysAgo(40) });
    await designateHeir({ store, ownerId: "owner", heirId: "deputy", now: NOW });
    const owner = await store.getUser("owner");
    expect(owner?.heirId).toBe("deputy");
    expect(owner?.lastActivityAt).toEqual(NOW);
  });

  it("changes nothing when rejected", async () => {
    const store = org({ lastActivityAt: daysAgo(40) });
    await designateHeir({ store, ownerId: "owner", heirId: "gone", now: NOW });
    const owner = await store.getUser("owner");
    expect(owner?.heirId).toBeNull();
    expect(owner?.lastActivityAt).toEqual(daysAgo(40));
  });

  it("replaces a pending heir", async () => {
    const store = org({ heirId: "deputy" });
    const res = await designateHeir({ store, ownerId: "owner", heirId: "clerk", now: NOW });
    expect(res).toEqual({ ok: true, heirId: "clerk" });
  });

  it("cannot change or remove the heir after succession is active", async () => {
    const store = org({ heirId: "deputy", lastActivityAt: daysAgo(40) });
    const deputy = (await store.getUser("deputy")) as User;
    await syncInheritance({ store, user: deputy, now: NOW });
    expect(await designateHeir({ store, ownerId: "owner", heirId: "clerk", now: NOW })).toEqual({ ok: false, error: "locked" });
    expect(await designateHeir({ store, ownerId: "owner", heirId: null, now: NOW })).toEqual({ ok: false, error: "locked" });
  });

  it("emits designated and removed events", async () => {
    const events: HeirEvent[] = [];
    const options = { onEvent: (e: HeirEvent) => void events.push(e) };
    const store = org();
    await designateHeir({ store, ownerId: "owner", heirId: "deputy", now: NOW, options });
    await designateHeir({ store, ownerId: "owner", heirId: "clerk", now: NOW, options });
    await designateHeir({ store, ownerId: "owner", heirId: null, now: NOW, options });
    expect(events).toEqual([
      { type: "designated", ownerId: "owner", heirId: "deputy" },
      { type: "removed", ownerId: "owner", heirId: "deputy" },
      { type: "designated", ownerId: "owner", heirId: "clerk" },
      { type: "removed", ownerId: "owner", heirId: "clerk" },
    ]);
  });
});

describe("syncInheritance for the heir", () => {
  const rows: { name: string; owner: Partial<User>; expected: string | null }[] = [
    { name: "owner active yesterday", owner: { heirId: "deputy", lastActivityAt: daysAgo(1) }, expected: null },
    { name: "owner inactive 31 days", owner: { heirId: "deputy", lastActivityAt: daysAgo(31) }, expected: "owner" },
    { name: "owner with no recorded activity", owner: { heirId: "deputy", lastActivityAt: null }, expected: "owner" },
    { name: "owner inactive but names someone else", owner: { heirId: "clerk", lastActivityAt: daysAgo(60) }, expected: null },
    { name: "owner inactive, no heir named", owner: { heirId: null, lastActivityAt: daysAgo(60) }, expected: null },
    { name: "owner frozen", owner: { heirId: "deputy", lastActivityAt: daysAgo(60), status: "FROZEN" }, expected: null },
    { name: "owner deleted", owner: { heirId: "deputy", lastActivityAt: daysAgo(60), deletedAt: daysAgo(2) }, expected: null },
  ];

  it.each(rows)("$name", async ({ owner, expected }) => {
    const store = org(owner);
    const deputy = (await store.getUser("deputy")) as User;
    expect(await syncInheritance({ store, user: deputy, now: NOW })).toBe(expected);
    const saved = await store.getUser("deputy");
    expect(saved?.inheritedFrom).toBe(expected);
    expect(saved?.heirActivatedAt).toEqual(expected ? NOW : null);
  });

  it("ignores an owner of another organization", async () => {
    const store = org({ heirId: "outsider", lastActivityAt: daysAgo(60) });
    const outsider = (await store.getUser("outsider")) as User;
    expect(await syncInheritance({ store, user: outsider, now: NOW })).toBeNull();
  });

  it("ends the inheritance when the owner became active", async () => {
    const store = org({ heirId: "deputy", lastActivityAt: daysAgo(1) });
    await store.updateUser("deputy", { inheritedFrom: "owner", heirActivatedAt: daysAgo(3) });
    const deputy = (await store.getUser("deputy")) as User;
    expect(await syncInheritance({ store, user: deputy, now: NOW })).toBeNull();
    expect((await store.getUser("deputy"))?.inheritedFrom).toBeNull();
    expect((await store.getUser("deputy"))?.heirActivatedAt).toBeNull();
  });

  it("ends the inheritance when the designation is gone", async () => {
    const store = org({ heirId: null, lastActivityAt: daysAgo(60) });
    await store.updateUser("deputy", { inheritedFrom: "owner" });
    const deputy = (await store.getUser("deputy")) as User;
    expect(await syncInheritance({ store, user: deputy, now: NOW })).toBeNull();
  });

  it("keeps the original activation time on later sign-ins", async () => {
    const store = org({ heirId: "deputy", lastActivityAt: daysAgo(60) });
    await syncInheritance({ store, user: (await store.getUser("deputy")) as User, now: daysAgo(5) });
    await syncInheritance({ store, user: (await store.getUser("deputy")) as User, now: NOW });
    expect((await store.getUser("deputy"))?.heirActivatedAt).toEqual(daysAgo(5));
  });

  it("emits activated once", async () => {
    const events: HeirEvent[] = [];
    const options = { onEvent: (e: HeirEvent) => void events.push(e) };
    const store = org({ heirId: "deputy", lastActivityAt: daysAgo(60) });
    await syncInheritance({ store, user: (await store.getUser("deputy")) as User, now: NOW, options });
    await syncInheritance({ store, user: (await store.getUser("deputy")) as User, now: NOW, options });
    expect(events).toEqual([{ type: "activated", ownerId: "owner", heirId: "deputy", at: NOW }]);
  });
});

describe("syncInheritance for the owner", () => {
  it("signing in ends the succession", async () => {
    const store = org({ heirId: "deputy", lastActivityAt: daysAgo(60) });
    await syncInheritance({ store, user: (await store.getUser("deputy")) as User, now: NOW });
    expect((await store.getUser("deputy"))?.inheritedFrom).toBe("owner");

    const events: HeirEvent[] = [];
    const owner = (await store.getUser("owner")) as User;
    expect(
      await syncInheritance({ store, user: owner, now: NOW, options: { onEvent: (e) => void events.push(e) } })
    ).toBeNull();
    expect((await store.getUser("deputy"))?.inheritedFrom).toBeNull();
    expect(events).toEqual([{ type: "deactivated", ownerId: "owner", at: NOW }]);
  });

  it("emits nothing when no succession was running", async () => {
    const events: HeirEvent[] = [];
    const store = org({ heirId: "deputy" });
    await syncInheritance({ store, user: (await store.getUser("owner")) as User, now: NOW, options: { onEvent: (e) => void events.push(e) } });
    expect(events).toEqual([]);
  });

  it("recorded activity stops the next evaluation from activating", async () => {
    const store = org({ heirId: "deputy", lastActivityAt: daysAgo(60) });
    await recordActivity(store, "owner", NOW);
    expect(await syncInheritance({ store, user: (await store.getUser("deputy")) as User, now: NOW })).toBeNull();
  });
});

describe("activateDueHeirs", () => {
  it("activates heirs of inactive owners only", async () => {
    const store = org({ heirId: "deputy", lastActivityAt: daysAgo(45) });
    store.addUser(makeUser({ id: "owner2", organizationId: "org2", role: "OWNER", heirId: "outsider", lastActivityAt: daysAgo(2) }));
    const done = await activateDueHeirs({ store, now: NOW });
    expect(done).toEqual([{ ownerId: "owner", heirId: "deputy" }]);
    expect((await store.getUser("deputy"))?.inheritedFrom).toBe("owner");
    expect((await store.getUser("outsider"))?.inheritedFrom).toBeNull();
  });

  it("skips heirs that are already active and heirs that no longer exist", async () => {
    const store = org({ heirId: "deputy", lastActivityAt: daysAgo(45) });
    await activateDueHeirs({ store, now: NOW });
    expect(await activateDueHeirs({ store, now: NOW })).toEqual([]);

    const orphan = org({ heirId: "ghost", lastActivityAt: daysAgo(45) });
    expect(await activateDueHeirs({ store: orphan, now: NOW })).toEqual([]);
  });

  it("skips owners that are not active", async () => {
    const store = org({ heirId: "deputy", lastActivityAt: daysAgo(45), status: "FROZEN" });
    expect(await activateDueHeirs({ store, now: NOW })).toEqual([]);
  });
});

describe("what the heir inherits", () => {
  it("full access to every module and project while the succession is active", async () => {
    const store = org({ heirId: "deputy", lastActivityAt: daysAgo(60) });
    const inheritedFrom = await syncInheritance({ store, user: (await store.getUser("deputy")) as User, now: NOW });
    const session = { id: "deputy", organizationId: "org1", role: "MANAGER", inheritedFrom };
    const scope = await buildScope(session, store, config);
    for (const module of [...config.projectScoped, ...config.orgLevel]) {
      expect(decideModuleAccess(scope, module, config)).toEqual({ allowed: true, projectFilter: null });
    }
  });

  it("loses it again when the owner returns", async () => {
    const store = org({ heirId: "deputy", lastActivityAt: daysAgo(60) });
    await syncInheritance({ store, user: (await store.getUser("deputy")) as User, now: NOW });
    await recordActivity(store, "owner", NOW);
    await syncInheritance({ store, user: (await store.getUser("owner")) as User, now: NOW });
    const inheritedFrom = await syncInheritance({ store, user: (await store.getUser("deputy")) as User, now: NOW });
    const scope = await buildScope({ id: "deputy", organizationId: "org1", role: "MANAGER", inheritedFrom }, store, config);
    expect(decideModuleAccess(scope, "payroll", config)).toEqual({ allowed: false });
  });
});
