# Authorization Matrix & Heir

[![tests](https://github.com/Sacrerhaps/Authorization-Matrix-and-Heir/actions/workflows/tests.yml/badge.svg)](https://github.com/Sacrerhaps/Authorization-Matrix-and-Heir/actions/workflows/tests.yml)

A small TypeScript library for per-project, per-module permissions, plus a succession rule: if the owner stops showing up, a named heir takes over. It has no dependency on a database or a web framework.

## Why it exists

An earlier prototype checked roles inside each page and route. The checks were copied from file to file and drifted apart. This library replaces them with one function, `enforce`, that every route calls.

The model came from a company app where the owner sees everything, project managers see their own projects, and a few people are responsible for something company-wide, such as payroll or stock. The owner was also the single point of failure, so the app got a heir: one named person who gets the owner's access after 30 days of owner inactivity.

## Install and use

Not on npm yet. Copy `src/` or install from git.

```ts
import { enforce, statusFor } from "authorization-matrix-heir";

const config = {
  projectScoped: ["projects", "tasks", "documents"],
  orgLevel: ["payroll", "inventory"],
};

const decision = await enforce({
  session,          // { id, organizationId, role, additionalRoles?, inheritedFrom? } or null
  store,            // { listGrants(userId), getOrgModules(userId) }
  config,
  module: "tasks",
});

if (!decision.allowed) return respond(statusFor(decision.reason));
// Restrict every query to these projects. null means no restriction.
const where = decision.projectFilter ? { project_id: { in: decision.projectFilter } } : {};
```

`examples/handler.ts` wraps this for any framework. `examples/prisma-adapter.ts` implements the store on a Prisma client. `MemoryStore` in `src/memory.ts` is for tests.

Development:

```
npm install
npm test
```

## The model

Two kinds of module:

- Project-scoped modules hold records that belong to a project (tasks, documents, payments). A user gets a grant per project and module.
- Org-level modules hold company-wide data (payroll, inventory). They have no project. Nobody but the owner can open them unless the user is marked responsible for that module across the organization.

Who gets what:

1. The owner and an active heir get everything. No grants are read.
2. Anyone else is checked in this order. Org-level responsibility for the module is checked first, and if present the user sees all projects. Otherwise, a company-wide module is closed. Otherwise the user needs grants on that module, and sees only those projects.
3. A module that is not listed in the config is closed for everyone, owner included.

The order in step 2 handles one user being responsible for a module company-wide while another manages it for a single site. The first sees every site, the second sees only theirs.

Example. Grants and responsibilities:

| User | Role | Grants (project, module) | Org-level |
| --- | --- | --- | --- |
| ada | OWNER | none | none |
| ben | MANAGER | (p1, projects), (p1, tasks), (p2, tasks) | payroll |
| cem | STAFF | (p1, documents) | none |

Result, by module:

| Module | ada | ben | cem |
| --- | --- | --- | --- |
| tasks | all projects | p1, p2 | closed |
| documents | all projects | closed | p1 |
| projects | all projects | p1, p2 | p1 |
| payroll | allowed | allowed, no filter | closed |
| inventory | allowed | closed | closed |

## API

`enforce({ session, store, config, module?, roles? })` returns `{ allowed: true, scope, projectFilter }` or `{ allowed: false, reason }`. It runs four checks in order.

1. No session: `unauthenticated`.
2. Session without `organizationId`: `no-organization`.
3. If `roles` is given and the user holds none of them: `role`. Owner and active heir skip this check. The user's `role` and `additionalRoles` both count.
4. If `module` is given and the module decision is closed: `module`.

`statusFor(reason)` gives 401 for `unauthenticated` and 403 for the rest.

Lower-level pieces, if you need them: `buildScope`, `decideModuleAccess`, `isOwnerLike`, `projectColumnOf`.

The config also takes `ownerRole` (default `"OWNER"`), `projectsModule` (default `"projects"`) and `projectColumn` (default `"project_id"`). The projects module lists projects. A user sees every project they hold any grant in, whatever the module.

Tenant isolation is only partly the library's job. It refuses sessions without an organization. Your queries must still filter by `session.organizationId`.

## Heir rules

One heir per owner. The owner's `heirId` points at the heir.

Designating, with `designateHeir`:

- Only a user with the owner role can do it. An active heir cannot.
- The heir must be another user, in the same organization, with status `ACTIVE` and not deleted.
- Passing `null` clears the heir.
- Changing or clearing is refused once the heir has taken over, until the owner returns. The earlier prototype had this rule.
- A change counts as owner activity.

Activation, with `syncInheritance` or `activateDueHeirs`:

- The owner is inactive when the last recorded activity is older than 30 days. The threshold is `inactivityDays`. An owner with no recorded activity counts as inactive.
- Only an owner with status `ACTIVE` who is not deleted can trigger it.
- When it triggers, the heir's `inheritedFrom` is set to the owner's id and `heirActivatedAt` to the current time. From then on `isOwnerLike` is true for the heir, and the heir has the owner's access.
- `syncInheritance` runs per user at sign-in. It needs no scheduler. `activateDueHeirs` is a sweep over all owners for apps that want a scheduled job instead. The prototype used a sweep, the later version used sign-in.

Ending:

- When the owner signs in, `syncInheritance` clears `inheritedFrom` on everyone who inherited from that owner.
- When the heir signs in and the owner is active again, or the designation was removed, the inheritance ends.

What the heir inherits is access, not identity. The heir keeps their own user, role and grants. While the succession is active, `inheritedFrom` makes `enforce` treat them as the owner.

You decide when activity is recorded. Call `recordActivity` for the owner on sign-in or on requests. The library reads `lastActivityAt` and never writes it except in `designateHeir`.

Events go to `options.onEvent`: `designated`, `removed`, `activated`, `deactivated`.

## Limits

- It does not authenticate. You supply the session.
- It does not write grants or org-level responsibilities. It only reads them.
- The session carries `inheritedFrom`, so an activation is picked up at the next sign-in or token refresh. A long-lived token can lag behind the database. Re-run `syncInheritance` when you refresh sessions.
- The inactivity rule is a time threshold only. There is no notice to the owner before the heir takes over. Send one yourself from the `activated` event.
- The heir gets the owner's full access with no scoping. If you need a narrower inheritance, this is not the right rule.
- One heir per owner. There is no chain of heirs.
- `projectFilter` is a list of ids. Applying it to every query is up to you. A route that forgets the filter leaks data, and nothing here will notice.
- Module and role names are plain strings. Typos are not caught beyond the unknown-module check.

## License

MIT.
