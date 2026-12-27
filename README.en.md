# Novex Mobile

[中文说明](README.md) · [Download 0.3.52](https://github.com/ccbili30-collab/novex-mobile/releases/tag/v0.3.52)

Create characters, build a world, design illustrated pages and play through a story. The mobile app runs on Android or in a browser on your own computer. The separate card lab supports mock conversations without a model account.

## Pick a download

| Download | Contents |
| --- | --- |
| [Latest Android APK](https://github.com/ccbili30-collab/novex-mobile/releases/latest/download/Novex.apk) | Android 8 or later. Install directly on your phone without a computer. |
| [Local edition](https://github.com/ccbili30-collab/novex-mobile/releases/download/v0.3.52/Novex-local-0.3.52.zip) | Prebuilt mobile web app, card lab, MCP tools, tests and source |
| [Standalone lab](https://github.com/ccbili30-collab/novex-mobile/releases/download/v0.3.52/Novex-card-lab-0.3.52.zip) | Prebuilt browser lab with tools and templates |
| [Card MCP](https://github.com/ccbili30-collab/novex-mobile/releases/download/v0.3.52/novex-card-mcp-0.3.52.zip) | Standalone Model Context Protocol server, templates, documentation and tests |
| [Harbour sample](https://github.com/ccbili30-collab/novex-mobile/releases/download/v0.3.52/harbour.novex.zip) | A card to import as-is. Keep this one zipped. |

On Android open **Me → About → Check Updates → Update In-App** and confirm the system prompt. If asked, allow installs from Novex and return. Older builds may require tapping Update again. If discovery fails, [download 0.3.52 directly](https://github.com/ccbili30-collab/novex-mobile/releases/download/v0.3.52/Novex.apk) in your phone browser. Back up first and install over the original app. Do not uninstall it.

For computers install [Node.js 24](https://nodejs.org/), extract the local edition or lab, and run `node start.mjs` inside the extracted folder. On Windows or macOS you can also open `Start.cmd` or `Start.command`. The prebuilt editions require no dependency install.

Open [the app](http://127.0.0.1:5174) or [the lab](http://127.0.0.1:5175) in a current Chrome or Edge browser. The lab download serves only the second address. Use `node start.mjs --lab-only` to do the same with the full edition. Keep the terminal open and stop with `Ctrl+C`.

The servers listen on loopback only. Do not publish these ports. To change them, set `NOVEX_PORT` for the app and `NOVEX_LAB_PORT` for the lab. Set `NOVEX_LAB_URL` in the MCP client to match a custom lab address.

## First conversation

Visit Me and open the searchable in-app guide. To receive a real reply, add a provider under model and network settings, choose the protocol, enter your provider address, key and model, then select it as the default. Use HTTPS for remote providers. The local relay can also reach a loopback HTTP provider. Selected services can receive your conversation and incur charges, including fallback services.

- A per-turn reminder applies to the current story. Open the story menu, select session settings and find the reminder below writing style in the model section. Enter “End each reply with the date and location.” Go back and send two messages. Clear the field to stop. Set a card’s opening rules to apply a reminder to future stories.
- Cross-chat memory is **off by default**. In Me, add a note and enable sharing. Optional keywords match your current message. Blank keywords include the note on every eligible turn. Only explicitly saved notes are shared, up to 12 entries of 400 characters. Interactive stage stories are excluded. Turning this off keeps notes on this device. Restoring a backup turns sharing off.
- Stories, cards and settings are stored in your browser profile for the current address and port. Keep original card archives and the local `~/.novex-data/bundles` folder. A backup may contain plaintext credentials and messages. It excludes cross-chat notes and multi-file resources. Reimporting a bundle creates a new card and does not automatically reconnect old progress.
- The proactive contact feature currently saves preferences and offers manual test messages. It does not schedule automatic wake-ups.

## Make and test a card

In the MCP folder, run `node test/mcp.test.mjs` and `node example.mjs`. The second command creates a card in an empty `harbour` directory. Drop the resulting archive into the lab. The lab interface is in Chinese. The first button loads a sample, and the right-hand panel sends a mock reply. Try rotation, keyboard insets, dark mode and reload. The lab does not call live image, voice or chat providers.

![Browser lab with mock chat and runtime errors](docs/images/card-lab.png)

For an MCP client, configure `node` with the absolute path to `novex-card-mcp/src/server.mjs` as its argument. The server uses standard input/output and requires Node.js 20 or newer. Its four tools are `novex_card_init`, `novex_card_validate`, `novex_card_pack` and `novex_card_preview`. Keep the lab open for live previews. See the [configuration example](novex-card-mcp/README.md) and [bridge types](novex-card-mcp/docs/novex-stage.d.ts). Import trusted cards only. In the app they can read the current story and request actions using configured services.

## Source and tests

Install Git, Node.js 24 and pnpm 11. First startup installs locked dependencies and builds the web app. After changing the source, use `node start.mjs --build`.

```sh
git clone https://github.com/ccbili30-collab/novex-mobile.git
cd novex-mobile
node start.mjs
```

```sh
pnpm --dir chat-web install --frozen-lockfile
pnpm --dir chat-web run verify
node --test tests/server.test.mjs
node novex-card-mcp/test/mcp.test.mjs
npm install --no-save --package-lock=false playwright-core
node tests/browser.mjs
```

The last two commands are optional and require Chrome. The integration test uses a temporary browser profile and a local mock provider.

To build a debug APK, use Bash, JDK 17, Gradle 8.10.2, Android SDK platform 35 and build tools 35.0.0, Python 3, rsync and unzip. Set `JAVA_HOME` and `ANDROID_HOME`. Put Gradle on the path or point `GRADLE` at its executable. Run `bash android-host/build-apk.sh`. The resulting `Novex-debug.apk` uses a local debug key. Distribution requires your own release signing setup.

For a signed non-debug build, provide `NOVEX_KEYSTORE`, `NOVEX_KEY_ALIAS`, `NOVEX_STORE_PASS` and `NOVEX_KEY_PASS` locally and run `bash android-host/build-apk.sh --release`. Never commit signing secrets. In a clean verified checkout, `python3 scripts/package-release.py` requires the official signing certificate and checks the version and embedded web assets. Keep `Novex.apk` as the public asset name. Mirror the same file on the legacy release site and update its `mobile.json` after verifying the download. Use `--web-only` only for local packaging tests.

[Apache License 2.0](LICENSE) · [Notice](NOTICE) · [Web dependencies](android-host/app/src/main/assets/licenses/web.txt) · [Android dependencies](docs/android-libraries.txt)
