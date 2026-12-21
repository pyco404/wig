"use client";
import { useSession } from "@/lib/session";

/** For signed-out visitors. Shows nothing once signed in. */
export function SignInButton({ className = "" }: { className?: string }) {
  const { publicKey, busy, embedded, openSignIn } = useSession();
  if (publicKey) return null;
  if (embedded?.loggedIn && embedded.error) {
    return <button onClick={embedded.retry} title={embedded.error} className={`btn border border-line bg-panel text-sm hover:border-muted ${className}`}>Retry wallet setup</button>;
  }
  return (
    <button onClick={openSignIn} disabled={busy} className={`btn bg-accent font-semibold text-bg hover:bg-accent/90 ${className}`}>
      {busy ? "Signing in…" : "Sign in"}
    </button>
  );
}
