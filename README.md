<p align="center"><img src="public/logo.svg" width="96" alt="DevLaunch logo"></p>

# DevLaunch

Launch a local HTML file, static site or supported development project in one click. DevLaunch chooses a free loopback port, opens the preview URL, keeps track of processes it starts, and offers a small local MCP integration.

[Download the latest release](https://github.com/refonzy/devlaunch/releases/latest) · [MCP setup](#mcp-for-ai-agents)

![Illustrated DevLaunch workflow](docs-art/workflow.svg)

## Quick start

1. Download the installer for your system (macOS DMG, Windows Setup EXE, or Linux AppImage), or the portable ZIP.
2. Open DevLaunch. Choose **HTML file** to open an individual `.html` file, or **Folder** to open a project directory.
3. Click **Launch project**. DevLaunch chooses a free port, displays its local URL, and can open it in your browser.
4. Click **Stop** to stop that project. Copy the URL, view bounded local logs, or launch another project.

A directly selected HTML file keeps its neighboring CSS, JavaScript, images, fonts, GLB/glTF, media and other supported assets working with relative paths. Static folders start at `index.html`, or a built `dist`, `build`, or `public` folder. The static server supports HTTP byte ranges for assets; it has no directory listing. It rejects hidden files, obvious credential files, dependency directories and symlinks outside the selected root.

## Supported framework recipes

| Project | Launch behavior |
| --- | --- |
| HTML / static | Built-in server; no project dependencies installed or run |
| Vite / React | Existing Vite CLI, loopback host, strict free port |
| Next.js | Existing Next dev CLI with loopback host and selected port |
| Create React App | Existing react-scripts with HOST/PORT environment |
| Django | Existing Python and manage.py, no reload |
| Flask | Existing Python and app.py, no reload |
| FastAPI | Existing Python and main.py, Uvicorn, no reload |

A framework launch executes the selected project's local code and dependencies **only after explicit trust confirmation**. DevLaunch never auto-installs dependencies, runs an arbitrary shell command, or opens a network tunnel. Python frameworks require the appropriate installed packages; a local `.venv` is preferred. Node frameworks require an installed Node.js on PATH and local dependencies. Unsupported custom start scripts can be opened manually in a separate terminal. DevLaunch starts no unrelated process and stops only processes it launched. A third-party framework may itself run additional code or create network connections; use trusted projects.

## Desktop and portable mode

Native desktop packages include the dashboard runtime. Desktop offers native file/folder pickers. The portable ZIP can run the lightweight browser dashboard without installing npm dependencies (Node.js 22.12+ must already be installed):

```sh
node src/server.js
```

Open http://127.0.0.1:5185. In browser mode, paste the absolute HTML or directory path because browsers do not expose a local path through a regular file picker. To use the native folder picker, use the desktop app.

The dashboard defaults to 5185 (desktop: 5186). Each project gets a **separate** local port. Leave the dashboard running while previews are active. Ctrl+C or quitting the app stops its managed servers. Desktop and portable project lists are stored locally. Linux AppImage requires a compatible distribution with Chromium sandbox support; do not disable the sandbox. macOS DMGs are ad-hoc signed, not notarized; Windows Setup is unsigned. Review OS warnings or build from source.

### Terminal shortcut

```sh
node src/cli.js "/path/to/my page.html"
node src/cli.js "/path/to/project" --port 3000
node src/cli.js "/path/to/vite-project" --trust
```

The CLI prints the actual ready URL; Ctrl+C shuts it down. If a requested port is occupied, a free port is chosen without terminating the other process. Framework launches require `--trust`.

## MCP for AI agents

The MCP server offers three stdio tools: `projects_list`, `project_launch`, and `project_stop`. A project is invisible to MCP until the user enables it in the dashboard. Permission is local, per project, and resets on restart. The agent cannot register arbitrary paths, execute arbitrary commands, or request raw logs.

1. Start DevLaunch and register a trusted project.
2. In its details, click **Enable MCP** and approve that project.
3. In a source checkout or the portable ZIP, run `npm ci`.
4. Configure a client supporting stdio MCP. For example:

```json
{
  "mcpServers": {
    "devlaunch": {
      "command": "node",
      "args": ["/absolute/path/to/devlaunch/src/mcp.js"],
      "env": {
        "DEVLAUNCH_SESSION_FILE": "/absolute/path/to/session.json"
      }
    }
  }
}
```

Copy the session path shown in **AI / MCP** inside the dashboard. For Codex CLI, register the same stdio command using its MCP settings or CLI. The actual MCP SDK client is tested; individual AI app installations are not certified. The session file contains a private token; never publish it.

## Privacy and resource usage

Both the dashboard and built-in preview server listen only on localhost IPv4 (127.0.0.1). No account, analytics or cloud API key. The control API checks Host, Origin and per-session random bearer tokens. Project lists and bounded logs are local. Logs may contain secrets printed by your own application; DevLaunch does not send them over MCP. The resource display is an estimate of the root child process (not its entire process tree); static sessions share the dashboard's memory and have no separate CPU measurement. Localhost is not a network-access security boundary against other software on your computer; serve only trusted content.

## Development

```sh
npm ci
npm test
npm start
```

Tests cover individual HTML and folder selection, relative CSS/JS/GLB assets, range requests, hidden/private paths, symlink traversal, port conflict recovery, process stop, a real Vite dev server, access controls and actual MCP stdio calls. Next/CRA/Python detection recipes are checked but their full development servers are not certified by the initial test suite.

For desktop development: `cd desktop && npm ci && npm run prepare-app && npm start`. The release workflow builds platform packages and smoke-tests their unpacked application before publishing. A user-device installer interaction is not part of the smoke test.

MIT license. Contributions welcome.
