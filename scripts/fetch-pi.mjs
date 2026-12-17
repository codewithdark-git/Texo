#!/usr/bin/env node
// Downloads Pi, the agent engine Texo runs its AI tasks on
// (https://github.com/earendil-works/pi, MIT), and the one package its
// bundle needs, checks both against pinned SHA-512 sums, and puts the files
// Texo uses in src-tauri/binaries/pi/.
//
// Runs before `tauri dev` and `tauri build`; it does nothing when the right
// version is already in place.

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PI = {
  version: "1.10.0",
  url: "https://registry.npmjs.org/@earendil-works/pi-coding-agent/-/pi-coding-agent-1.10.0.tgz",
  sha512: "9300XHCA+1ZeRH8QeDhA2JVKhDhRAtyUZ5/goIzDMy0dfmNH+K4/wtLZczrSy10KyULW3c2a6E8XLmHqr6rArg==",
};
const JITI = {
  version: "2.7.0",
  url: "https://registry.npmjs.org/jiti/-/jiti-2.7.0.tgz",
  sha512: "AC/7JofJvZGrrneWNaEnJeOLUx+JlGt7tNa0wZiRPT4MY1wmfKjt2+6O2p2uz2+skll8OZZmJMNqeke7kKbNgQ==",
};
const TRIES = 5;

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const target = join(root, "src-tauri", "binaries", "pi");
const stamp = join(target, "texo-version.txt");
const wanted = `pi ${PI.version}, jiti ${JITI.version}\n`;

if (existsSync(stamp) && readFileSync(stamp, "utf8") === wanted) process.exit(0);

async function download({ url, sha512 }) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      const data = Buffer.from(await res.arrayBuffer());
      const got = createHash("sha512").update(data).digest("base64");
      if (got !== sha512) throw new Error(`checksum mismatch\n  expected ${sha512}\n  got      ${got}`);
      return data;
    } catch (e) {
      console.error(`fetch-pi: ${url}: ${e.message}`);
      if (i === TRIES) process.exit(1);
      await new Promise((r) => setTimeout(r, 2000 * i));
    }
  }
}

const work = mkdtempSync(join(tmpdir(), "texo-pi-"));
try {
  // On Windows the system's bsdtar: a GNU tar from Git would read "C:" in
  // the path as a remote host name.
  const tar = process.platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
  for (const [name, pkg] of Object.entries({ pi: PI, jiti: JITI })) {
    console.log(`fetch-pi: downloading ${name} ${pkg.version}…`);
    const dir = join(work, name);
    mkdirSync(dir);
    writeFileSync(`${dir}.tgz`, await download(pkg));
    execFileSync(tar, ["-xf", `${dir}.tgz`, "-C", dir], { stdio: "inherit" });
  }
  rmSync(target, { recursive: true, force: true });
  mkdirSync(join(target, "dist"), { recursive: true });
  mkdirSync(join(target, "node_modules"));
  cpSync(join(work, "pi", "package", "dist", "bundle"), join(target, "dist", "bundle"), { recursive: true });
  cpSync(join(work, "pi", "package", "package.json"), join(target, "package.json"));
  cpSync(join(work, "jiti", "package"), join(target, "node_modules", "jiti"), { recursive: true });
  writeFileSync(stamp, wanted);
  console.log(`fetch-pi: ready at ${target}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
