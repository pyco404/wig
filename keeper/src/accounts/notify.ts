import webpush from "web-push";
import { retryFetch } from "../http";
import type { AccountStore } from "./store";

export type Notice = { title: string; body: string; path: string };

/** The browsers' own push services. A subscription names its own URL, so anything else could aim our server at it. */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/, /\.push\.apple\.com$/, /\.notify\.windows\.com$/];
export function isPushEndpoint(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && !u.port && PUSH_HOSTS.some((h) => h.test(u.hostname));
  } catch {
    return false;
  }
}

export type NotifierOptions = { site: string; contact: string; emailKey: string | null; emailFrom: string | null };

export class Notifier {
  readonly pushKey: string;
  constructor(private store: AccountStore, private opts: NotifierOptions) {
    const keys = JSON.parse(store.setting("vapid", () => JSON.stringify(webpush.generateVAPIDKeys()))) as { publicKey: string; privateKey: string };
    webpush.setVapidDetails(opts.contact, keys.publicKey, keys.privateKey);
    this.pushKey = keys.publicKey;
  }
  get canEmail() {
    return !!(this.opts.emailKey && this.opts.emailFrom);
  }

  async send(wallet: string, n: Notice): Promise<void> {
    const url = `${this.opts.site}${n.path}`;
    const pushes = this.store.pushFor(wallet).map(async ({ endpoint, subscription }) => {
      await webpush.sendNotification(JSON.parse(subscription), JSON.stringify({ title: n.title, body: n.body, url: n.path }), { TTL: 86400, timeout: 10_000 })
        .catch((e: { statusCode?: number; message: string }) => {
          // The browser dropped this subscription.
          if (e.statusCode === 404 || e.statusCode === 410) this.store.dropPush(endpoint);
          else console.log(`${new Date().toISOString()} FAILED push: ${e.message}`);
        });
    });
    const email = this.store.email(wallet);
    const mail = email?.confirmed
      ? this.email(email.address, n.title, `${n.body}\n\n${url}\n\nStop these emails: ${this.opts.site}/api/accounts/email/stop?token=${email.token}`)
      : Promise.resolve();
    await Promise.all([...pushes, mail.catch((e) => console.log(`${new Date().toISOString()} FAILED email: ${(e as Error).message}`))]);
  }

  confirmEmail = (to: string, token: string) =>
    this.email(to, "Confirm your email for wig.fun", `Get an email when your rounds end? Confirm here:\n\n${this.opts.site}/api/accounts/email/confirm?token=${token}\n\nIf you didn't ask for this, ignore it and you won't hear from us.`);

  /** Through Resend's API. */
  private async email(to: string, subject: string, text: string) {
    if (!this.canEmail) return;
    const res = await retryFetch("https://api.resend.com/emails", {
      method: "POST", headers: { authorization: `Bearer ${this.opts.emailKey}`, "content-type": "application/json" },
      body: JSON.stringify({ from: this.opts.emailFrom, to: [to], subject, text }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  }
}
