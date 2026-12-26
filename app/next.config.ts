import type { NextConfig } from "next";
import path from "node:path";

const config: NextConfig = {
  transpilePackages: ["@wig/client"],
  // The dev indicator only ever shows under `next dev`; off there too, so screenshots match the live site.
  devIndicators: false,
  turbopack: { root: path.join(__dirname, "..") },
  // $WIG's token metadata: pump.fun, wallets and explorers read it from anywhere, browsers included.
  headers: async () => [
    {
      source: "/token/:path*",
      headers: [
        { key: "Access-Control-Allow-Origin", value: "*" },
        { key: "Cache-Control", value: "public, max-age=300" },
      ],
    },
  ],
};
export default config;
