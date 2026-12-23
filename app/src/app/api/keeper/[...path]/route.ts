// Forwards the app's requests to the keeper, adding the token only this server holds.
import { keeperFetch } from "@/lib/server";

const READS = new Set(["tokens", "check", "odds", "vault", "leaderboard", "calls", "treasury"]);
const WRITES = new Set(["quote"]);

async function forward(req: Request, path: string[], allowed: Set<string>) {
  const [name] = path;
  if (path.length !== 1 || !allowed.has(name)) return Response.json({ error: "Not found" }, { status: 404 });
  const res = await keeperFetch(`/${name}${new URL(req.url).search}`, {
    method: req.method, signal: AbortSignal.timeout(name === "quote" || name === "odds" ? 60_000 : 10_000),
    ...(req.method === "POST" && { body: await req.text(), headers: { "content-type": "application/json" } }),
  }).catch(() => null);
  if (!res) return Response.json({ error: "Couldn't reach the game server. Try again in a minute." }, { status: 502 });
  return new Response(res.body, { status: res.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}

type Ctx = { params: Promise<{ path: string[] }> };
export const GET = async (req: Request, { params }: Ctx) => forward(req, (await params).path, READS);
export const POST = async (req: Request, { params }: Ctx) => forward(req, (await params).path, WRITES);
