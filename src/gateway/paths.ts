import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
// build/gateway/paths.js -> project root
export const PROJECT_ROOT = process.env.AEE_ROOT ?? path.resolve(here, "..", "..");
export const DATA_DIR = path.join(PROJECT_ROOT, "data");
