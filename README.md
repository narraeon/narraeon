# Narraeon

[English](README.md) | [简体中文](README.zh-CN.md)

Narraeon is a local-first workspace for open-ended role-playing with an AI host. You build a world from readable YAML and Markdown files, connect the model provider you want to use, and then play through a browser connected to a Runtime on the same machine.

The model handles the meaning of the story: it portrays characters, responds to the player's actions, reads world material when needed, and proposes durable changes. The Runtime handles the parts that should not depend on model memory: validated file operations, exact committed narrative, immutable history, recovery, and independent world forks.

## What Narraeon provides

- **File-native worlds.** Characters, locations, rules, the current situation, the opening, and world-specific instructions remain ordinary YAML and Markdown files.
- **Durable continuity.** Important changes are written back to the document that naturally owns them. Exact player and host prose is committed as narrative history.
- **Model-directed play.** The model can narrate, read additional material, and update world documents through Runtime tools in one continuous call chain.
- **Inspectable prompts.** Prompt Preview shows the real logical roles, selected material, tool definitions, provider mapping, and cache boundary without calling the model.
- **Non-destructive history.** Editing an earlier player action changes the current timeline without deleting old Authority records. Creating a fork produces a separate world that can evolve on its own.
- **Local ownership.** Worlds, configuration, credentials, prompts, history, and recovery data are stored on your machine. Model requests go only to the provider endpoint you explicitly configure.

## Requirements

- Either Docker Engine / Docker Desktop, or Node.js **24.12.0 or newer**
- A modern browser
- For AI play or setting improvement, a model endpoint and API credential compatible with one of the supported adapters:
  - OpenAI Responses API
  - OpenAI-compatible Chat Completions
  - Anthropic Messages
  - Google Interactions

Narraeon includes connection presets for several providers and also accepts a custom endpoint. A model with reliable tool-calling support is recommended.

The Google Interactions adapter supports standard and CLIProxyAPI connections, model listing or manual model IDs, and configurable reasoning effort and summaries. The CLIProxyAPI dialect also supports compatibility budgets. End-to-end testing against a live service across play, setting improvement, world revision, and follow-up requests is still pending for specific models and protocol versions. [Model provider specification](docs/specs/model-providers-and-resilience.md#14-google-interactions)

## Quick start

Run the packaged web app without installing it globally:

```bash
npx narraeon web
```

Narraeon starts on <http://127.0.0.1:4317> and opens the default browser. Keep the terminal process running while you use the app; press `Ctrl+C` to stop it.

Useful options:

```bash
npx narraeon web --port 4318
npx narraeon web --no-open
npx narraeon --help
```

By default the server listens on `127.0.0.1`. The CLI reuses a running Narraeon instance on the chosen port only when it can verify that both use the same data directory. If the port is occupied and reuse fails, choose another port with `--port`.

To open the workspace from another device on your trusted LAN, use your server's actual private address in place of `192.168.1.20` and open the same URL on your device.

```bash
NARRAEON_HOST=0.0.0.0 NARRAEON_TRUSTED_ORIGINS=http://192.168.1.20:4317 npx narraeon web --no-open
```

Alternatively, run the release image from GitHub Container Registry:

```bash
docker run --detach --name narraeon \
  --publish 127.0.0.1:4317:4317 \
  --volume narraeon-data:/var/lib/narraeon \
  ghcr.io/narraeon/narraeon:latest
```

Then open <http://127.0.0.1:4317>. The named volume preserves worlds,
configuration, credentials, logs, and recovery state across container
recreation. `NARRAEON_HOST=0.0.0.0` makes the Runtime listen on all IPv4
interfaces inside the container. Docker's `--publish` sets the host-side
binding, which is `127.0.0.1` in the example above. For direct LAN access,
replace it with `--publish 192.168.1.20:4317:4317` and add
`--env NARRAEON_TRUSTED_ORIGINS=http://192.168.1.20:4317`, substituting the
Docker host's LAN address.

Run Narraeon on loopback or a trusted private network. For private-network
access through a reverse proxy, require the proxy to authenticate visitors
before forwarding requests. Restrict access to the Runtime port so visitors
can only connect through the proxy. A proxy on the Docker host can forward to
`127.0.0.1:4317` using the mapping above.

By default, the Runtime accepts `127.0.0.1` and `localhost` on its listening
port. If you change the published port or use a reverse proxy, set the
container's `NARRAEON_TRUSTED_ORIGINS` to the comma-separated origins from the
URLs visitors open in their browsers. Include the scheme, hostname, and any
non-default port, for example `http://127.0.0.1:8080,https://narraeon.example`.
Configure the proxy to preserve the incoming `Host` and `Origin` headers for
the Runtime's request checks. Narraeon provides no built-in web authentication.

Stable releases move `latest`, prereleases move `next`, and every release also
has an exact version tag.

### Search a world's story from the terminal

```bash
npx narraeon history grep "$world_id" "the letter"
```

This read-only command uses the same data directory as `narraeon web`, including any `NARRAEON_DATA_ROOT` override. It searches committed messages on the current timeline, newest first, using case-insensitive literal matching. Each result gives a message reference, the excerpt's starting position, and the excerpt. The exit status is `0` for matches, `1` for no matches, and `2` for a usage or read error.

## Run from source

```bash
git clone https://github.com/narraeon/narraeon.git
cd narraeon
npm ci
npm run build
npm start
```

Then open <http://127.0.0.1:4317>. To run the built CLI instead of the source server:

```bash
node dist/node/cli/main.js web
```

## First-time setup

1. **Choose the interface language.** Use the language selector in the header. The choice is saved locally. It changes the interface and Runtime-owned default prompts, but it does not rewrite content or custom prompts you have already saved.
2. **Prepare a content package.** Open **Choose a story to play** or **Create from a built-in story** to browse openings by genre, from a tidal vault expedition to first contact at a deep-space relay. Select a story to preview its opening and create a world. You can also create a blank package or import a ZIP. A content package is a world template, not a live save. Its main surfaces are:

   ```text
   opening.md                 first prose the player reads
   world/                     initial characters, places, rules, and situation
   control/frame.yaml         deterministic prompt-material arrangement
   control/blocks/*.md        instructions unique to this world
   control/player-views.yaml  persistent information shown beside the story
   ```

3. **Edit or improve the setting.** Edit files directly, or connect a model to read, discuss, or change the package. Successful model edits are saved directly to the package when each complete tool response settles.
4. **Review the orchestration.** The built-in orchestration is ready to use and follows the selected language. Orchestrations hold reusable host guidance, narrative prompts, follow-up requests, and optional interface extensions. Under **Creation tools → Orchestrations**, choose **AI editing** or open **Manage orchestrations → Import SillyTavern preset**, select the prompts you want, preview the conversion, and choose **Import and organize with AI**. You can edit and preview without a model connection, and changes take effect on the next normal send after you click **Use as current orchestration**.
5. **Create a world.** Copy a usable content package into a new independent world. You can save it, reopen it, and read the opening before connecting a model. If you select a protagonist template, review it in the new world and choose **Confirm and customize** or **Skip and read opening**. Customization becomes part of the world when you review and apply it.
6. **Connect a model when you’re ready to play.** Open **Configure model** from the world. Choose a provider profile or custom endpoint, enter the API key and model ID, and set the model's context-window and maximum-output limits. For a local Chat Completions server on `localhost`, `127.0.0.0/8`, or `[::1]`, choose **No API key** to list and use its models without a key. **Send a test message** checks the current settings before you save. Your provider may charge for the message. Save and enable the connection to return to the same world with your draft. Send the action when you’re ready.

Open **World extensions → Action choices** to get suggestions after your next normal turn. Each enabled follow-up makes an extra model request per turn. **Status panel style** updates the local display immediately without calling a model. Set orchestration defaults in the workbench.

### Play using your ChatGPT plan

Choose **Continue with ChatGPT** in model settings to use your plan on your own Narraeon instance. If the Runtime runs on a computer with a desktop, complete sign-in and grant plan access in **that computer's system browser**. The browser returns to `127.0.0.1` on that computer. You can then open Narraeon from your other devices, select the account and model, and save and enable the connection. Use `NARRAEON_TRUSTED_ORIGINS` for your LAN or reverse-proxy address as described under **Quick start**. Restrict access to yourself since requests use your allowance.

**Android app.** In model settings, choose **Continue with ChatGPT** and authorize Narraeon in your phone’s system browser. When sign-in finishes, return to the app, select a model, and save the connection. If you close the browser early, return to the app and choose **Cancel sign-in** to retry.

**Headless server or Docker.** Complete the first sign-in on a computer you control and transfer that registration over SSH. Use the same Narraeon version on both machines. On your computer, start a temporary workspace in a macOS or Linux shell.

```bash
setup_dir=$(mktemp -d)
NARRAEON_CONFIG_ROOT="$setup_dir/config" NARRAEON_DATA_ROOT="$setup_dir/data" \
  npx narraeon web --port 4318
```

In that workspace, authorize just the account you want to use on the server. Once model settings shows that plan access is authorized, press `Ctrl+C` in the terminal. Stop the destination Runtime before importing. For a Node installation, run this from the same terminal, replacing `my-server` with your SSH host. Use the same server account and config/data directories as your normal Runtime.

```bash
ssh -T my-server 'npx --yes narraeon chatgpt import' < "$setup_dir"/config/chatgpt/*/chatgpt-auth-v1.json
```

For the Docker quick-start container, use the following commands instead. The import uses the stopped container's volume and exact image. For Docker on your own computer, run the quoted Docker commands directly and keep the input redirection on the import.

```bash
ssh my-server 'docker stop narraeon'
ssh -T my-server 'docker run --rm -i --volumes-from narraeon "$(docker inspect -f "{{.Image}}" narraeon)" chatgpt import' < "$setup_dir"/config/chatgpt/*/chatgpt-auth-v1.json
ssh my-server 'docker start narraeon'
```

After a successful import, remove the temporary credential file with `rm "$setup_dir"/config/chatgpt/*/chatgpt-auth-v1.json`. The server keeps its own host ID and handles future token refreshes. Start or reopen Narraeon through your usual URL, select the imported account and a model, then save and enable the connection. [OpenAI guide for self-hosted VMs](https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms)

Narraeon stores the world on your host and sends the story context needed for each turn to OpenAI. You can review usage and limits in ChatGPT settings.

Sending a test message also uses plan allowance. OpenAI's plan route does not accept a per-request output token cap. The orchestration and current world's extension settings control follow-up requests such as suggested actions. Each enabled follow-up adds a model call after the story reply and uses plan allowance. Scene illustrations require a separate connection that supports image generation. [OpenAI guide for open-source apps](https://developers.openai.com/siwc/token-sharing-open-source)

### Connect an image service

Open **Model connections → Image connections**, choose a service, enter its URL, model and credentials, and select **Save image connection**. Enter an image description and select **Generate one image**. Cloud providers may charge per generation. Narraeon saves the finished image on the device running the Runtime.

For ComfyUI, paste a workflow exported in API format and enter the prompt node ID, its text input field and the output node that saves the image. For AUTOMATIC1111, start WebUI with `--api` enabled. Use a service URL reachable from the Runtime device.

Reloading the page opens the existing job or its saved image. **Resume this image** checks the same job or retries its download. If the provider may already have accepted a request, Narraeon flags the possibility of a second charge before you start another generation. [Supported image APIs](docs/specs/model-providers-and-resilience.md#8-独立生图连接)

To bring images into play, open the background gallery in the content package editor. Upload artwork, or ask the text model to draft a description, edit it, generate an image and add it to the package. You can add several images and share them with the package ZIP.

In a world, open **Reading settings → Story background** to choose an image. **Image opacity** fades the picture across the whole screen. **Reading backdrop opacity** adjusts the surfaces behind the main navigation, world title, story and action input together. Lower it to see more of the scenery, or raise it for easier reading on a busy image. Both sliders update as you drag. You can also choose **No background**. Your browser or Android app remembers the image and both settings for each world.

### Try a narrative style

- [Download the Simplified Chinese narrative style trial](https://raw.githubusercontent.com/narraeon/narraeon/refs/heads/main/docs/orchestrations/chinese-prose-trial.orchestration.json)
- [Download the English narrative style trial](https://raw.githubusercontent.com/narraeon/narraeon/refs/heads/main/docs/orchestrations/english-prose-trial.orchestration.json)

If your browser opens the JSON, save it as `chinese-prose-trial.orchestration.json` or `english-prose-trial.orchestration.json`.

Open **Creation tools → Orchestrations → Manage orchestrations → Import orchestration** and select the file. To start the trial, click **Use as current orchestration** at the bottom of the imported copy. While a trial is active, setting improvement includes the full text of its custom style block in the **Future play reference**.

## How play works

Opening a world shows the committed story as the primary surface, with persistent player views beside it. Write what your character attempts, says, or decides, then choose how to send it:

| Action                         | What it does                                                                                                                                                   | What it does not do                                                                 |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| **New context**                | Rebuilds model context from the world's current endpoint, current prompts, selected material, and recent narrative, then appends the new player text.          | It does not clear the world, visible story, or saved call-chain history.            |
| **Append context**             | Continues the current model transcript and appends the new player text. With no existing context, it starts a new one automatically.                           | It does not recompile the world bootstrap while the current context remains active. |
| **Append with an empty input** | After a failure, retries the saved step with the world's current compatible model connection. After a complete response, continues from the current transcript. | It does not invent a hidden player instruction or commit an empty player message.   |

The response streams into the page. The model may narrate immediately, read a precise document or history item, update a world document, create a document, or combine narration and tools. Tool calls only modify an uncommitted candidate; the Runtime validates and commits accepted results. A later provider failure does not erase earlier results that were already committed.

### Continuity across contexts

Narraeon does not depend on one indefinitely growing chat. A new context is compiled from the current world, while committed narrative and important document changes remain available as durable continuity. Short-lived scene details can remain in recent narrative; facts that would cause a contradiction if forgotten belong in the relevant character, location, item, rule, or current-situation document.

The call-chain panel keeps the actual request history for inspection: player messages, model prose, Runtime tool calls and results, usage, failures, and only the reasoning content the provider really returned. Internal processing is not presented as story text.

### Edit messages, create forks, or revise the world

| Action                              | Result                                                                                                                                                                                 |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Edit a committed player message** | Rewinds the current world to just before the original message and continues from the replacement text. The earlier history is kept. The original message and all later story, model conversation, and artifacts are permanently deleted from this world. |
| **Create a fork**                   | Copies the selected Authority prefix into a new independent world. The source world is unchanged, and both worlds can continue separately.                                             |
| **World revision**                  | Open **World revision** on the world page to edit world state and controls outside the story, by hand or with AI. Review the changes, then apply them in one commit or discard the draft. [World revision specification](docs/specs/authoring-and-world-revision.md#4-世界修订工作区与跨-epoch-会话) |

## Content packages and setting improvement

A content package is editable before play. You can keep several packages, copy them, export them as ZIP files, or import packages without overwriting an existing local identity.

In setting improvement, ask the model to discuss a plan or to edit the package directly. The Runtime executes calls from each complete tool response in order and publishes all successful changes together to the current package. The conversation shows the file diffs and the results of checks such as reference validation and Prompt Preview. Creating a world gives it its own copy of the package files.

For an original story, open a blank content package and tell the setting-improvement assistant your idea. When the package is ready, you can accept its suggested title, edit it, or keep the current name. Select **Create world** to start a world with the saved package name.

If unsaved file edits pause the conversation while the file panel is closed, use **Save all changes** or **Discard unsaved changes** beside the message box. World revision offers **Save to revision** for the revision worktree. **Discard unsaved changes** clears only local file edits and keeps the saved revision and its lock.

New world documents start with a header and a unique short reference. In the file editor, select a YAML or Markdown world document to edit its title, summary, and aliases. Open `control/player-views.yaml` and choose a document and field to preview the value a player will see. Both editors also support editing the source of the same draft. [File editor specification](docs/specs/web-workspace-and-observation.md#13-世界文档与玩家视图编辑)

For a detailed Chinese authoring guide, see [docs/content-package-setting-authoring.md](docs/content-package-setting-authoring.md).

## Language behavior

English is the default interface language. Switching to Simplified Chinese updates:

- the web interface;
- Runtime-owned default host and narrative prompts;
- Runtime tool descriptions and tool-use contracts;
- the scaffold used for newly created blank content packages.

Existing content packages, worlds, imported orchestrations, copied orchestrations, and user-edited prompt files are not translated or rewritten automatically.

## Android

An experimental Android app runs the same backend inside the app process. A
foreground service starts the embedded Node runtime, and a WebView opens it on
the loopback port assigned by Android. It supports `arm64-v8a` devices only.
Build steps and the runtime layout are in [android/README.md](android/README.md).

## Local data and privacy

Narraeon uses the operating system's standard per-user application directories. To isolate an instance or choose explicit locations, set these variables before startup:

| Variable               | Purpose                                                    |
| ---------------------- | ---------------------------------------------------------- |
| `NARRAEON_DATA_ROOT`   | Content packages, worlds, Authority history, and artifacts |
| `NARRAEON_CONFIG_ROOT` | Model connections, app preferences, and orchestrations       |
| `NARRAEON_LOG_ROOT`    | Runtime logs and AI failure diagnostics                    |
| `NARRAEON_PORT`        | Local web port, default `4317`                             |

The container image maps all three storage roots under
`/var/lib/narraeon`, which is why the Docker example persists that single
directory as a volume.

By default, the browser talks only to the same-machine Runtime. Local-first does not mean that remote model inference is offline: prompts, selected world material, tool exchanges, and generated text are sent to the provider you configure. API keys are stored in the local configuration and are not returned to the browser after saving.

When a provider, response-format, Runtime-tool, or candidate-check error occurs, Narraeon creates a JSONL incident under `NARRAEON_LOG_ROOT/ai-failures`. It preserves the raw provider exchange and later recovery attempts, including reasoning or thinking actually returned by the provider. It does not invent hidden reasoning or record API keys and request headers. The files can still contain private prompts, world content, tool arguments, and provider-returned reasoning, so treat the log directory as sensitive.

Every Runtime request that fails, every play call that ends interrupted, and every failed live conversation sync is also appended to `NARRAEON_LOG_ROOT/runtime-errors/<UTC date>.jsonl` with the request type, its identifiers (world, context, event, and operation IDs), and the error message, code, stack, and cause chain. Player and world text from the request is not recorded. Include the matching line when reporting a bug.

## Upgrading worlds

**v1.0.0 is the last release that upgrades pre-1.0 local storage.** If you are coming from an older release, choose one of these paths before opening your data in a newer version.

1. Open your workspace in v1.0.0. Open each world, content package and authoring session you want to keep so its on-demand upgrade finishes. Then switch to the newer version. For worlds created with v0.2.0 or earlier, first open them once in v0.3.0–v0.6.0.
2. In the original version, export the items you need in a supported portable format, then import them into the newer version. These formats include world archives (`.narraeon-world.zip`), content package ZIPs and orchestrations (`.orchestration.json`). If your version exports an older format such as `.play-preset.json`, use v1.0.0 to import it and export a current copy.

Later releases leave unconverted local data in place and show upgrade instructions. A world archive carries the world's story and history. To retain local authoring conversations and workspace settings as well, use the first path.

## Development

Set up a local checkout with these commands.

```bash
npm ci
npm run build
```

Choose the checks that cover your change. For a change to the release rules, run `npm run test:release`. See [AGENTS.md](AGENTS.md#workflow) for the merge workflow and [RELEASING.md](RELEASING.md) for releases.

The full local test suite and package check are also available.

```bash
npm run check
npx playwright install chromium
npm run test
npm run test:package
```

`npm run test:package` creates a real npm tarball, installs it in a temporary directory outside the repository, and verifies the packaged CLI, health endpoint, home page, and repeated-start behavior.

Project contracts, architecture, and guides:

- [GLOSSARY.md](GLOSSARY.md) — domain vocabulary
- [docs/product-foundation.md](docs/product-foundation.md) — top-level V1 product and architectural constitution
- [docs/specs/](docs/specs/) — topic-level authoritative engineering, protocol, storage, and UI specs (indexed in `docs/product-foundation.md`)
- [docs/adr/](docs/adr/) — architectural decisions
- [docs/content-package-setting-authoring.md](docs/content-package-setting-authoring.md) & [docs/world-state-maintenance.md](docs/world-state-maintenance.md) — author tutorials and real-model evaluation guides (Chinese)

## License

Apache-2.0
