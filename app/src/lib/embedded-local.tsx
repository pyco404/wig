"use client";
// Localnet only: stands in for Privy so the sign-in, deposit and withdraw screens can be tested offline.
// Any email and any code works, and the key is lost when the page reloads.
import { Keypair, Transaction } from "@solana/web3.js";
import { useEffect, useMemo, useState } from "react";
import type { EmbeddedProps } from "./session";

export default function EmbeddedLocal({ onChange }: EmbeddedProps) {
  const [email, setEmail] = useState<string | null>(null);
  const [key, setKey] = useState<Keypair | null>(null);
  const actions = useMemo(() => ({
    retry: () => {},
    sendCode: async (to: string) => setEmail(to),
    loginWithCode: async () => setKey(Keypair.generate()),
    loginWith: async () => { throw new Error("X and Google need a Privy app. Use email on localnet."); },
    logout: async () => setKey(null),
  }), []);
  useEffect(() => {
    onChange({
      ready: true, loggedIn: !!key, address: key?.publicKey.toBase58() ?? null, label: key && email, error: null, exportKey: null, ...actions,
      sign: async (bytes) => {
        const tx = Transaction.from(bytes);
        tx.partialSign(key!);
        return tx.serialize();
      },
    });
  }, [onChange, email, key, actions]);
  return null;
}
