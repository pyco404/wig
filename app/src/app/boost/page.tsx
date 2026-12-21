import { redirect } from "next/navigation";

/** Boost is part of the wallet page now. */
export default function BoostPage() {
  redirect("/wallet#boost");
}
