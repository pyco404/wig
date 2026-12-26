import { type NextRequest, NextResponse } from "next/server";
import { blockedList, isBlocked, locate } from "./lib/geo";

const blocked = blockedList();

/** Keeps visitors from blocked places out of the game: its pages and the API behind them. */
export function proxy(req: NextRequest) {
  if (!isBlocked(locate(req.headers), blocked)) return NextResponse.next();
  if (req.nextUrl.pathname.startsWith("/api/")) return NextResponse.json({ error: "wig.fun isn't available where you are." }, { status: 451 });
  return NextResponse.rewrite(new URL("/unavailable", req.url), { status: 451 });
}

export const config = {
  // Not the page that says so, the files it needs, or $WIG's token metadata.
  matcher: ["/((?!unavailable|_next/|favicon|icon|apple-icon|manifest|brand/|launchpads/|token/).*)"],
};
