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
  // Lets the dev server be reached from other devices on your local network
  // (e.g. testing on a phone) via the "Network:" URL `next dev` prints.
  // If that IP changes (e.g. after reconnecting Wi-Fi), update it here.
  allowedDevOrigins: ["169.254.123.50"],
};

export default nextConfig;
