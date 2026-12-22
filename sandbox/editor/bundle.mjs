// Bundles the composition once (at image build time). The bundle's public folder is then pointed
// at the job folder, so each render reads that job's footage and fonts without a new bundle.
import { bundle } from "@remotion/bundler";
import { mkdirSync } from "node:fs";
import path from "node:path";

const out = path.resolve(process.argv[2] ?? "build");
const publicDir = path.resolve(process.argv[3] ?? "empty-public");
mkdirSync(publicDir, { recursive: true });
await bundle({ entryPoint: path.resolve("src/index.ts"), outDir: out, publicDir, enableCaching: false });
console.log(`bundled into ${out}`);
