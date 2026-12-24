import type { NextConfig } from "next";
import path from "node:path";

const config: NextConfig = {
  transpilePackages: ["@wig/client"],
  // The dev indicator only ever shows under `next dev`; off there too, so screenshots match the live site.
  devIndicators: false,
  turbopack: { root: path.join(__dirname, "..") },
};
export default config;
