/**
 * A framework-neutral handler wrapper. Adapt `Req` and `Res` to your framework
 * (Next.js route handlers, Express, Fastify, a Lambda event). Every route is
 * wrapped with this; no route checks roles on its own.
 */
import {
  enforce,
  statusFor,
  type AccessStore,
  type ModuleConfig,
  type Scope,
  type SessionUser,
} from "../src/index.js";

export interface AppContext {
  user: SessionUser;
  scope: Scope;
  /** Null means no filter: the caller sees every project. */
  projectFilter: string[] | null;
}

export interface WrapperDeps<Req, Res> {
  /** Resolve the signed-in user from the request. Null when signed out. */
  getSession(req: Req): Promise<SessionUser | null>;
  store: AccessStore;
  config: ModuleConfig;
  /** Build an error response. */
  fail(status: number, message: string): Res;
}

export interface RouteOptions {
  module?: string;
  roles?: string[];
}

const MESSAGES = {
  unauthenticated: "Sign in required",
  "no-organization": "No organization on this session",
  role: "Not allowed",
  module: "Not allowed",
} as const;

export function createWrapper<Req, Res>(deps: WrapperDeps<Req, Res>) {
  return function wrap(
    handler: (req: Req, ctx: AppContext) => Promise<Res>,
    options: RouteOptions = {}
  ) {
    return async (req: Req): Promise<Res> => {
      const session = await deps.getSession(req);
      const decision = await enforce({
        session,
        store: deps.store,
        config: deps.config,
        module: options.module,
        roles: options.roles,
      });
      if (!decision.allowed) {
        return deps.fail(statusFor(decision.reason), MESSAGES[decision.reason]);
      }
      return handler(req, {
        user: session as SessionUser,
        scope: decision.scope,
        projectFilter: decision.projectFilter,
      });
    };
  };
}
