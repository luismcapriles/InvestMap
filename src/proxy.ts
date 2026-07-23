import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";

// Invitation-only app: /sign-in is the only route anyone can reach signed
// out. Everything else — every page and every /api route — requires a
// session. There is deliberately no /sign-up route in this app, so it can
// never be used to self-register (see README's Phase 8 notes).
const isPublicRoute = createRouteMatcher(["/sign-in(.*)"]);
const isApiRoute = createRouteMatcher(["/api(.*)"]);

export default clerkMiddleware(async (auth, req) => {
  if (isPublicRoute(req)) return;

  const { userId } = await auth();
  if (userId) return;

  // API routes get an explicit, verifiable 401 rather than a redirect —
  // a fetch() from the browser (or curl) follows redirects silently, which
  // would make an unauthenticated API call look like it "succeeded" with a
  // 200 (the sign-in page's HTML) instead of visibly failing.
  if (isApiRoute(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  await auth.protect();
});

export const config = {
  matcher: [
    // Everything except Next.js internals and static files.
    "/((?!_next|.*\\..*).*)",
    // Always run for API routes too, even if they'd otherwise look like a
    // static file.
    "/(api|trpc)(.*)",
  ],
};
