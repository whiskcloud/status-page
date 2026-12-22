//purity:shell
import { execFileSync } from "node:child_process";
import { cp, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { manifestFor, ownFiles, parseTarget, shippedFiles } from "./target.mjs";

const parsed = parseTarget(process.env.WHISK_DEMO_APP ?? "");
if (!parsed.ok) {
  console.error(parsed.error);
  process.exit(1);
}
const { org, app } = parsed;

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });

const files = shippedFiles(git("ls-files", "-z", "--cached", "--others", "--exclude-standard"));
const tmp = await mkdtemp(join(tmpdir(), "whisk-demo-"));
const dir = join(tmp, app);
try {
  execFileSync("whisk", ["clone", `${org}/${app}`, dir], { stdio: ["ignore", "ignore", "inherit"] });
  const old = ownFiles(await readdir(dir));
  await Promise.all(old.map((f) => rm(join(dir, f), { recursive: true, force: true })));
  for (const f of files) {
    const exists = await stat(join(root, f)).then(() => true, () => false);
    if (exists) await cp(join(root, f), join(dir, f), { recursive: true });
  }
  const manifest = await readFile(join(root, "demo/whisk.yaml"), "utf8");
  await writeFile(join(dir, "whisk.yaml"), manifestFor(manifest, app));
  const rev = git("rev-parse", "--short", "HEAD").trim();
  console.log(`Deploying ${org}/${app} from ${rev} with demo/whisk.yaml`);
  execFileSync("whisk", ["deploy", "--org", org, "--app", app, "-m", `Live demo from ${rev}`, ...process.argv.slice(2)], { cwd: dir, stdio: "inherit" });
} catch (e) {
  process.exitCode = e.status ?? 1;
} finally {
  await rm(tmp, { recursive: true, force: true });
}
