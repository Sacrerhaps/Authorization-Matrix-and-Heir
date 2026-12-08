import { describe, expect, it } from "vitest";
import type { SessionUser } from "../src/index.js";
import { createWrapper } from "../examples/handler.js";
import { config, seed } from "./fixtures.js";

interface Req {
  user: SessionUser | null;
}
interface Res {
  status: number;
  body: unknown;
}

const wrap = createWrapper<Req, Res>({
  getSession: async (req) => req.user,
  store: seed(),
  config,
  fail: (status, message) => ({ status, body: { error: message } }),
});

const ok = wrap(async (_req, ctx) => ({ status: 200, body: ctx.projectFilter }), { module: "tasks" });
const managersOnly = wrap(async () => ({ status: 200, body: "ok" }), { roles: ["MANAGER"] });

const user = (id: string, role: string): Req => ({ user: { id, role, organizationId: "org1" } });

describe("example handler wrapper", () => {
  it.each([
    ["signed out", { user: null }, ok, 401],
    ["manager with a grant", user("manager", "MANAGER"), ok, 200],
    ["clerk without a grant", user("clerk", "STAFF"), ok, 403],
    ["owner", user("owner", "OWNER"), ok, 200],
    ["role route, manager", user("manager", "MANAGER"), managersOnly, 200],
    ["role route, clerk", user("clerk", "STAFF"), managersOnly, 403],
  ] as const)("%s", async (_name, req, handler, status) => {
    expect((await handler(req)).status).toBe(status);
  });

  it("passes the project filter to the handler", async () => {
    const res = await ok(user("manager", "MANAGER"));
    expect((res.body as string[]).slice().sort()).toEqual(["p1", "p2"]);
  });
});
