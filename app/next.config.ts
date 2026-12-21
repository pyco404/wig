import type { NextConfig } from "next";
import path from "node:path";

const config: NextConfig = {
  transpilePackages: ["@wig/client"],
  turbopack: { root: path.join(__dirname, "..") },
};
export default config;
