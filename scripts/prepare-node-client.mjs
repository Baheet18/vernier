#!/usr/bin/env node
// The current @pythnetwork/pyth-solana-receiver 0.17 package does not load under
// plain Node. Two ESM specifiers omit a file extension, and jito-ts pulls an old
// web3.js that needs rpc-websockets 7.5.1's dist/lib/client.js path. This script
// repairs a local node_modules install. It does not change published packages.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function patch(path, from, to) {
  if (!existsSync(path)) return;
  const text = readFileSync(path, "utf8");
  if (!text.includes(from)) return;
  writeFileSync(path, text.replaceAll(from, to));
  console.log(`patched ${path}`);
}

patch(
  join(root, "node_modules/@pythnetwork/solana-utils/dist/esm/jito.mjs"),
  'jito-ts/dist/sdk/block-engine/types"',
  'jito-ts/dist/sdk/block-engine/types.js"',
);
patch(
  join(root, "node_modules/@pythnetwork/pyth-solana-receiver/dist/esm/vaa.mjs"),
  '@coral-xyz/anchor/dist/cjs/utils/bytes"',
  '@coral-xyz/anchor/dist/cjs/utils/bytes/index.js"',
);

const nested = join(root, "node_modules/jito-ts/node_modules/rpc-websockets/package.json");
let needsRpc = true;
if (existsSync(nested)) {
  const version = JSON.parse(readFileSync(nested, "utf8")).version;
  needsRpc = version !== "7.5.1";
}
if (needsRpc && existsSync(join(root, "node_modules/jito-ts"))) {
  const packed = execFileSync("npm", ["pack", "rpc-websockets@7.5.1"], {
    cwd: "/tmp",
    encoding: "utf8",
  })
    .trim()
    .split("\n")
    .pop();
  const dest = join(root, "node_modules/jito-ts/node_modules");
  mkdirSync(dest, { recursive: true });
  rmSync(join(dest, "rpc-websockets"), { recursive: true, force: true });
  execFileSync("tar", ["-xzf", join("/tmp", packed), "-C", dest]);
  execFileSync("mv", [join(dest, "package"), join(dest, "rpc-websockets")]);
  console.log("installed rpc-websockets 7.5.1 for jito-ts");
}
