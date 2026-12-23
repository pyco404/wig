import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "wig.fun · Where's It Going?",
    short_name: "wig.fun",
    description: "Call where new Solana launches are going. You only lose what you put at risk.",
    start_url: "/",
    display: "standalone",
    background_color: "#0E0F12",
    theme_color: "#0E0F12",
    icons: [{ src: "/brand/wig-icon-512.png", sizes: "512x512", type: "image/png" }],
  };
}
