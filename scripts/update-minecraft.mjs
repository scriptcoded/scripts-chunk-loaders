#!/usr/bin/env node
// Bumps the mod to the newest *stable* Minecraft release, if every dependency
// (Fabric Loader, Fabric API) and bumps Loom to the newest snapshot line is already available for it.
//
// Stable = flagged `stable: true` by Fabric's meta API, which excludes
// snapshots, pre-releases and release candidates.
//
// Exits 0 either way. When an update was applied it writes `version=<mc>`
// to $GITHUB_OUTPUT so the workflow knows to open a PR.

import { readFileSync, writeFileSync, appendFileSync } from "node:fs";

const PROPS = "gradle.properties";
const MOD_JSON = "src/main/resources/fabric.mod.json";

const getJson = async (url) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} -> ${res.status}`);
  return res.json();
};
const getText = async (url) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} -> ${res.status}`);
  return res.text();
};

// Compares dotted numeric versions, ignoring any "+build" suffix.
const cmp = (a, b) => {
  const pa = a.split("+")[0].split(".").map(Number);
  const pb = b.split("+")[0].split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
};

const setProp = (text, key, value) => {
  const re = new RegExp(`^(${key}\\s*=\\s*).*$`, "m");
  if (!re.test(text)) throw new Error(`${key} not found in ${PROPS}`);
  return text.replace(re, `$1${value}`);
};

const props = readFileSync(PROPS, "utf-8");
const current = props.match(/^minecraft_version\s*=\s*(.+)$/m)[1].trim();

// 1. Newest stable Minecraft release.
const games = await getJson("https://meta.fabricmc.net/v2/versions/game");
const stable = games
  .filter((g) => g.stable && /^\d+(\.\d+)*$/.test(g.version))
  .map((g) => g.version)
  .sort(cmp);
const latest = stable.at(-1);

if (cmp(latest, current) <= 0) {
  console.log(`Already on latest stable Minecraft (${current}).`);
  process.exit(0);
}
console.log(`New stable Minecraft release: ${current} -> ${latest}`);

// 2. Newest stable Fabric Loader.
const loaders = await getJson("https://meta.fabricmc.net/v2/versions/loader");
const loader = loaders.filter((l) => l.stable).map((l) => l.version).sort(cmp).at(-1);

// 3. Newest Fabric API built for that exact Minecraft version.
const xml = await getText(
  "https://maven.fabricmc.net/net/fabricmc/fabric-api/fabric-api/maven-metadata.xml",
);
const fabricApi = [...xml.matchAll(/<version>([^<]+)<\/version>/g)]
  .map((m) => m[1])
  .filter((v) => v.endsWith(`+${latest}`))
  .sort(cmp)
  .at(-1);

if (!fabricApi) {
  console.log(`Fabric API isn't available for ${latest} yet, trying again later.`);
  process.exit(0);
}

// 4. Newest Loom snapshot line (e.g. "1.20-SNAPSHOT"), which is what the
// project has been tracking.
const loomXml = await getText(
  "https://maven.fabricmc.net/net/fabricmc/fabric-loom/maven-metadata.xml",
);
const loom = [...loomXml.matchAll(/<version>(\d+\.\d+-SNAPSHOT)<\/version>/g)]
  .map((m) => m[1])
  .sort((a, b) => cmp(a.replace("-SNAPSHOT", ""), b.replace("-SNAPSHOT", "")))
  .at(-1);

// 5. Apply.
let next = setProp(props, "minecraft_version", latest);
next = setProp(next, "loader_version", loader);
if (loom) next = setProp(next, "loom_version", loom);
next = setProp(next, "fabric_api_version", fabricApi);
writeFileSync(PROPS, next);

const mod = readFileSync(MOD_JSON, "utf-8")
  .replace(/("fabricloader"\s*:\s*)"[^"]*"/, `$1">=${loader}"`)
  .replace(/("minecraft"\s*:\s*)"[^"]*"/, `$1"${latest}"`);
writeFileSync(MOD_JSON, mod);

console.log(`minecraft ${latest}, loader ${loader}, loom ${loom}, fabric-api ${fabricApi}`);
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, `version=${latest}\n`);
}
