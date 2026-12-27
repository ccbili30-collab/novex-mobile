"""Package the official Android and desktop downloads from a clean, tested checkout."""
import argparse
import os
import re
import shutil
from hashlib import sha256
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile

root = Path(__file__).resolve().parents[1]
web = root / "chat-web"
dist = web / "dist"
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("output", nargs="?", type=Path, default=root / "dist")
parser.add_argument("--web-only", action="store_true", help="Local testing only, unsuitable for a public release")
args = parser.parse_args()
output = args.output.resolve()
output.mkdir(parents=True, exist_ok=True)


def run(*args):
    return subprocess.check_output(args, cwd=root)


def version(package):
    return json.loads((root / package / "package.json").read_text(encoding="utf-8"))["version"]


v = version("chat-web")
if v != version("novex-card-mcp"):
    raise SystemExit("Check release versions before packaging")
if run("git", "status", "--porcelain", "--untracked-files=no"):
    raise SystemExit("Package a clean commit")
if (web / ".env.local").exists() or any(web.glob(".env.production*")) or (web / ".env").exists():
    raise SystemExit("Build in a fresh clone with no local environment overrides")

tracked = set(run("git", "ls-files", "-z").decode("utf-8").split("\0")) - {""}
manifest = json.loads((dist / ".vite/manifest.json").read_text(encoding="utf-8"))


def built_files(*pages):
    names, seen = set(pages), set()

    def visit(key):
        if key in seen:
            return
        seen.add(key)
        item = manifest[key]
        names.add(item["file"])
        names.update(item.get("css", []))
        names.update(item.get("assets", []))
        for dep in item.get("imports", []) + item.get("dynamicImports", []):
            visit(dep)

    for page in pages:
        visit(page)
    if "index.html" in pages:
        names.update(p[len("chat-web/public/"):] for p in tracked if p.startswith("chat-web/public/"))
    return {"chat-web/dist/" + name for name in names}


artifacts = []


def android_package():
    # The public certificate fingerprint is shared by existing Android installations.
    # A new key would require uninstalling the old app and losing its private storage.
    certificate = "6d49df00bf26cd87f48c3ea574982c46e9df3d349992244dad2ca1cdae39b349"
    apk = root / "Novex.apk"
    if not apk.is_file() or apk.is_symlink():
        raise SystemExit("Missing signed Novex.apk. Run bash android-host/build-apk.sh --release")
    tools = Path(os.environ["ANDROID_HOME"]) / "build-tools/35.0.0"
    verified = run(tools / "apksigner", "verify", "--print-certs", apk).decode()
    if re.findall(r"Signer #\d+ certificate SHA-256 digest: ([0-9a-f]+)", verified) != [certificate]:
        raise SystemExit("Signing certificate does not match the original Novex app")
    badging = run(tools / "aapt2", "dump", "badging", apk).decode()
    settings = (root / "android-host/app/build.gradle.kts").read_text()
    code = re.search(r"versionCode\s*=\s*(\d+)", settings).group(1)
    identity = f"package: name='com.noven.novex' versionCode='{code}' versionName='{v}'"
    if identity not in badging or "application-debuggable" in badging:
        raise SystemExit("Wrong Android package, version or build type")
    with ZipFile(apk) as package:
        for name in built_files("index.html"):
            asset = "assets/web/" + name[len("chat-web/dist/"):]
            if package.read(asset) != (root / name).read_bytes():
                raise SystemExit(f"Android content differs from the tested build: {asset}")
    target = output / apk.name
    shutil.copyfile(apk, target)
    artifacts.append(target)


if not args.web_only:
    android_package()
elif (output / "Novex.apk").exists():
    raise SystemExit("Use a clean output directory for web-only tests")


def archive(name, files, prefix=""):
    target = output / (name + ".zip")
    with ZipFile(target, "w", ZIP_DEFLATED, compresslevel=9) as z:
        for file in sorted(files):
            source = root / file
            if not source.resolve().is_relative_to(root) or source.is_symlink() or not source.is_file():
                raise ValueError(file)
            if source.name.startswith(".env") and source.name != ".env.example":
                raise ValueError(file)
            if source.suffix in {".apk", ".idsig", ".p12", ".key", ".pem", ".keystore", ".jks", ".map"}:
                raise ValueError(file)
            rel = file[len(prefix):]
            if name.startswith("Novex-card-lab-") and rel == "docs/lab.md":
                rel = "README.md"
            z.write(source, name + "/" + rel)
    with ZipFile(target) as z:
        if z.testzip() is not None:
            raise ValueError("Invalid download")
    print(target.name, len(files), "files")
    artifacts.append(target)


mcp = {file for file in tracked if file.startswith("novex-card-mcp/")}
common = {"LICENSE", "NOTICE", "start.mjs", "Start.cmd", "Start.command", "chat-web/package.json",
          "chat-web/src/utils/zipAssets.ts", "docs/lab.md"}
common.update(file for file in tracked if file.startswith((
    "server/", "android-host/app/src/main/assets/stage/", "android-host/app/src/main/assets/licenses/")))
archive("novex-card-mcp-" + v, mcp, "novex-card-mcp/")
archive("Novex-card-lab-" + v, common | mcp | built_files("lab.html"))
archive("Novex-local-" + v, tracked | built_files("index.html", "lab.html"))

with TemporaryDirectory() as tmp:
    sample = run("node", "novex-card-mcp/example.mjs", str(Path(tmp) / "harbour")).decode().strip()
    target = output / "harbour.novex.zip"
    target.write_bytes(Path(sample).read_bytes())
    artifacts.append(target)

checksums = "".join(f"{sha256(p.read_bytes()).hexdigest()}  {p.name}\n" for p in artifacts)
(output / "SHA256SUMS.txt").write_text(checksums, encoding="utf-8")
print(checksums, end="")
