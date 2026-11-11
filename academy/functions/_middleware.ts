// Cloudflare Pages Functions middleware: runs before every request, static
// files included, so nothing on the site is served without a valid session.
// The logic lives in auth/handler.ts (unit-tested in tests/unit/auth.test.ts).
import { handle, type AuthEnv } from "../auth/handler";
import { D1Store, type D1Like } from "../auth/store";

interface Env extends AuthEnv {
  DB: D1Like;
}

export const onRequest = (context: { request: Request; env: Env; next: () => Promise<Response> }) =>
  handle(context.request, context.env, new D1Store(context.env.DB), () => context.next());
