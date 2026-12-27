#!/usr/bin/env bash
set -euo pipefail

host_dir="$(cd "$(dirname "$0")" && pwd -P)"
project_dir="$(dirname "$host_dir")"
web_dir="$project_dir/chat-web"
asset_dir="$host_dir/app/src/main/assets/web"
export JAVA_HOME="${JAVA_HOME:-$HOME/Library/Java/temurin-17/Contents/Home}"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
export PATH="$JAVA_HOME/bin:$PATH"
gradle_bin="${GRADLE:-$(command -v gradle || echo "$HOME/.novex-tools/gradle-8.10.2/bin/gradle")}"
build_tools="$ANDROID_HOME/build-tools/35.0.0"
output=Novex-debug.apk
if [[ "${1:-}" == "--release" ]]; then
    shift
    output=Novex.apk
    : "${NOVEX_KEYSTORE:?Set a local keystore path}" "${NOVEX_KEY_ALIAS:?Set the signing key alias}"
    : "${NOVEX_STORE_PASS:?Missing store password}" "${NOVEX_KEY_PASS:?Missing key password}"
    test -f "$NOVEX_KEYSTORE"
    # Keep signing credentials out of dependency installers and build subprocesses.
    export -n NOVEX_STORE_PASS NOVEX_KEY_PASS
fi

# 机械门禁：强制校验 Android versionName 与 chat-web/package.json version 完全一致，杜绝“装了新包仍显示旧版本号/死循环提示更新”。
apk_ver="$(sed -nE 's/^[[:space:]]*versionName[[:space:]]*=[[:space:]]*"([^"]+)".*/\1/p' "$host_dir/app/build.gradle.kts" | head -n1)"
web_ver="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["version"])' "$web_dir/package.json")"
if [[ -z "$apk_ver" || "$apk_ver" != "$web_ver" ]]; then
    printf '版本号不一致，拒绝打包：build.gradle.kts=%s vs chat-web/package.json=%s\n' "$apk_ver" "$web_ver" >&2
    exit 1
fi

scratch="$(mktemp -d "${TMPDIR:-/tmp}/novex-build.XXXXXX")"
staged_apk=""
cleanup() {
    rm -rf "$scratch"
    if [[ -n "$staged_apk" ]]; then rm -f "$staged_apk"; fi
}
trap cleanup EXIT

# 在独立副本中构建，避免依赖工具向前端目录写入缓存或产物。
mkdir -p "$scratch/chat-web" "$scratch/novex-card-mcp/src"
cp "$project_dir"/novex-card-mcp/src/card-format.{mjs,d.mts} "$scratch/novex-card-mcp/src/"
rsync -a --safe-links --exclude '.env*' --exclude '/dist/' --exclude '/.git/' --exclude '.DS_Store' \
    "$web_dir/" "$scratch/chat-web/"
(
    cd "$scratch/chat-web"
    if [[ ! -x node_modules/.bin/vite ]] || ! cmp -s pnpm-lock.yaml node_modules/.pnpm/lock.yaml; then
        CI=true pnpm install --frozen-lockfile
    fi
    # 复制后工作区绝对路径会变化。已比对锁文件，无需因路径变化重装依赖。
    pnpm_config_verify_deps_before_run=false NO_UPDATE_NOTIFIER=1 pnpm run build
)
test -s "$scratch/chat-web/dist/index.html"
mkdir -p "$asset_dir"
rm -f "$scratch/chat-web/dist/.vite/manifest.json"
rmdir "$scratch/chat-web/dist/.vite" 2>/dev/null || true
rsync -a --delete "$scratch/chat-web/dist/" "$asset_dir/"
python3 "$host_dir/tools/web-notices.py" "$scratch/chat-web" "$host_dir/app/src/main/assets/licenses/web.txt"

if [[ "$output" == "Novex.apk" ]]; then
    "$gradle_bin" --project-dir "$host_dir" --console=plain :app:assembleRelease "$@"
    unsigned="$host_dir/app/build/outputs/apk/release/app-release-unsigned.apk"
    apk="$scratch/Novex.apk"
    NOVEX_STORE_PASS="$NOVEX_STORE_PASS" NOVEX_KEY_PASS="$NOVEX_KEY_PASS" \
        "$build_tools/apksigner" sign --ks "$NOVEX_KEYSTORE" --ks-key-alias "$NOVEX_KEY_ALIAS" \
            --ks-pass env:NOVEX_STORE_PASS --key-pass env:NOVEX_KEY_PASS --out "$apk" "$unsigned"
    "$build_tools/aapt2" dump badging "$apk" > "$scratch/badging.txt"
    grep -Fq "package: name='com.noven.novex'" "$scratch/badging.txt"
    grep -Fq "versionName='$apk_ver'" "$scratch/badging.txt"
    if grep -q '^application-debuggable' "$scratch/badging.txt"; then
        echo '拒绝分发调试安装包。' >&2
        exit 1
    fi
else
    "$gradle_bin" --project-dir "$host_dir" --console=plain :app:assembleDebug "$@"
    apk="$host_dir/app/build/outputs/apk/debug/app-debug.apk"
fi
"$build_tools/apksigner" verify --verbose "$apk"
"$build_tools/zipalign" -c -P 16 4 "$apk"
unzip -Z1 "$apk" > "$scratch/entries.txt"
grep -Fxq 'assets/stage/bridge.js' "$scratch/entries.txt"
grep -Fxq 'assets/stage/policy.txt' "$scratch/entries.txt"
grep -Fxq 'assets/web/index.html' "$scratch/entries.txt"
for notice in web.txt native.txt Apache-2.0.txt; do
    grep -Fxq "assets/licenses/$notice" "$scratch/entries.txt"
done
unzip -q "$apk" 'assets/web/*' -d "$scratch/packaged"
diff -qr "$asset_dir" "$scratch/packaged/assets/web"
"$build_tools/aapt2" dump resources "$apk" > "$scratch/resources.txt"
# Release builds may shorten resource paths. Resolve icon entries through the resource table.
awk '/^[[:space:]]*resource / { icon = ($NF == "mipmap/ic_launcher") }
     icon && $2 == "(file)" && $3 ~ /\.png$/ { print $3 }' "$scratch/resources.txt" > "$scratch/icons.txt"
test -s "$scratch/icons.txt"
while IFS= read -r icon; do
    grep -Fxq "$icon" "$scratch/entries.txt"
done < "$scratch/icons.txt"

staged_apk="$(mktemp "$project_dir/.$output.XXXXXX")"
cp "$apk" "$staged_apk"
chmod 644 "$staged_apk"
mv -f "$staged_apk" "$project_dir/$output"
printf '已生成并验证签名、网页入口及启动图标：%s\n' "$project_dir/$output"
