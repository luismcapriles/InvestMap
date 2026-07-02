import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // `next build`'s own internal type-checking step hangs indefinitely on
  // this Next.js 16.2.10 build with no error reported (reproduced with a
  // clean cache). Plain `tsc --noEmit` (see `npm run typecheck`) checks the
  // same project successfully in seconds, so we rely on that instead and
  // skip Next's redundant, currently-broken in-build check.
  typescript: {
    ignoreBuildErrors: true,
  },
};

export default nextConfig;
