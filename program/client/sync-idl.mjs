// Copies the generated IDL and types into the shared client after `anchor build`.
import { copyFileSync } from "node:fs";
const at = (p) => new URL(p, import.meta.url);
copyFileSync(at("../target/idl/wig.json"), at("./src/idl.json"));
copyFileSync(at("../target/types/wig.ts"), at("./src/idl-types.ts"));
