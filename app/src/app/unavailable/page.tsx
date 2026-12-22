export const metadata = { title: "Not available" };

export default function Unavailable() {
  return (
    <main className="mx-auto max-w-[65ch] space-y-4 px-4 py-16">
      <h1 className="text-3xl font-bold">wig.fun isn&apos;t available where you are</h1>
      <p className="text-muted">Calls can&apos;t be made from your country or region. If you think this is a mistake, you may be on a VPN or network that appears to be somewhere else.</p>
    </main>
  );
}
