"""Collect the installed production dependency graph and preserve its license texts."""
import json
import re
import sys
from pathlib import Path

project, output = map(lambda arg: Path(arg).resolve(), sys.argv[1:])
allowed = {"MIT", "ISC", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0", "CC0-1.0"}


def resolve(package, name):
    for parent in (package, *package.parents):
        candidate = parent / "node_modules" / name
        if (candidate / "package.json").is_file():
            return candidate.resolve()
    raise SystemExit(f"缺少网页依赖 {name}")


def metadata(directory):
    return json.loads((directory / "package.json").read_text())


pending = [resolve(project, name) for name in metadata(project)["dependencies"]]
packages = {}
while pending:
    package = pending.pop()
    if package in packages:
        continue
    manifest = metadata(package)
    label = f"{manifest['name']}@{manifest['version']} ({manifest.get('license')})"
    if manifest.get("license") not in allowed:
        raise SystemExit(f"请核对网页依赖许可证 {label}")
    licenses = sorted(p for p in package.iterdir() if re.fullmatch(
        r"(licen[sc]e|notice)(\.(md|txt))?", p.name, re.I) and p.is_file())
    if not licenses:
        raise SystemExit(f"缺少授权声明 {label}")
    packages[package] = (label, "\n".join(p.read_text() for p in licenses))
    pending.extend(resolve(package, name) for key in ("dependencies", "peerDependencies")
                   for name in manifest.get(key, {})
                   if not manifest.get("peerDependenciesMeta", {}).get(name, {}).get("optional"))
    for name in manifest.get("optionalDependencies", {}):
        try:
            pending.append(resolve(package, name))
        except SystemExit:
            pass

# Bundling can inline the preload polyfill and module interop helpers.
vite = resolve(project, "vite")
for package in (vite, resolve(vite, "rollup")):
    manifest = metadata(package)
    if manifest["license"] != "MIT":
        raise SystemExit(f"请核对构建辅助代码的许可证 {package.name}")
    license_text = next(p for p in sorted(package.iterdir())
                        if p.is_file() and p.name.lower().startswith("license")).read_text()
    packages[package] = (f"{manifest['name']}@{manifest['version']} (构建辅助代码)", license_text)

output.parent.mkdir(parents=True, exist_ok=True)
# Several packages share a copyright holder as well as identical grant text.
groups = {}
for label, body in sorted(packages.values()):
    normalized = "\n".join(line.rstrip() for line in body.strip().splitlines())
    groups.setdefault(normalized, []).append(label)
output.write_text("\n\n".join("\n".join(labels) + "\n\n" + body
                            for body, labels in groups.items()) + "\n")
print(f"已收录 {len(packages)} 项网页依赖及构建辅助代码的许可声明")
