# Installing Bytgon

**English** · [Español](LEEME.md)

Bytgon installs the same way on a server and on your computer: it is the same package. What changes is **who starts it and who
can reach its door**.

| Where | One line | What it leaves |
|---|---|---|
| **Linux and macOS** (your user, no administrator) | `curl -fsSL https://bytgon.com/instalar.sh \| bash` | `~/Bytgon` |
| **Windows 10 and 11** (PowerShell, no administrator) | `irm https://bytgon.com/instalar.ps1 \| iex` | `%LOCALAPPDATA%\Bytgon` |
| **Windows 10 and 11** (Command Prompt — cmd —, without PowerShell) | `curl -fsSL https://bytgon.com/instalar.cmd -o "%TEMP%\bytgon-instalar.cmd" && "%TEMP%\bytgon-instalar.cmd"` | the same |
| **Server or VPS** (root) | `curl -fsSL https://bytgon.com/instalar.sh \| sudo bash` | `/opt/bytgon`, a service, nginx, HTTPS |
| **Android** (Termux, from F-Droid) | `curl -fsSL https://bytgon.com/instalar-termux.sh \| bash` | `~/Bytgon` inside Termux |
| **iPhone and iPad** | nothing to install: you use a hosted one | see below |
| **From a copy of the code** | `bash instaladores/instalar.sh` (on Windows: `instaladores\instalar.cmd`) | uses that folder |

All of them check the hash (SHA-256) of what they download, can be run again as many times as needed, and **never overwrite your
data or your `.env`**. With `--probar` (on Windows: `$env:BYTGON_PROBAR = '1'` in PowerShell, or `--probar` after
`bytgon-instalar.cmd"` in the Command Prompt) they look at your machine and say what they would do, without changing anything.
The first thing they say is **which Bytgon they are going to install** (its version); the last, **how to open it, stop it and
uninstall it**, with the exact command for your machine.

**Where each thing is downloaded from.** Bytgon (the package), from `bytgon.com` (`/api/semilla`). Node.js, only if your machine
has no valid one, from `nodejs.org` (with its hash). The two optional video dependencies, from the npm registry (`ffmpeg-static`
downloads its binary from GitHub; with `--ligero` none of that is downloaded). On Termux, Node and the tools come from Termux's
repositories.

**Language.** The installers speak English or Spanish. They follow, in this order: `--idioma en|es` (in PowerShell,
`$env:BYTGON_IDIOMA`), `?lang=en|es` in the address you paste (`…/instalar.sh?lang=en`), and the language of your system. The
choice is saved as `BYTGON_LANG` in the `.env` of the installation, and Bytgon's interface starts in that language.

## On your computer

```
~/Bytgon/                         (on Windows: %LOCALAPPDATA%\Bytgon\)
  app/        Bytgon and YOUR data: conversations, memory, files and your .env
  node/       portable Node.js 22, the official build from nodejs.org (only if your machine had no valid one)
  bytgon      the command (bytgon.cmd on Windows)
  uninstall.sh · "Uninstall Bytgon.command" (macOS) · "Uninstall Bytgon.cmd" (Windows)     to remove it: see "Uninstall"
  HOW-TO-UNINSTALL.txt   the same, in writing       (in an installation in Spanish: "Desinstalar Bytgon…", desinstalar.sh, COMO-DESINSTALAR.txt)
```

- **Node.** If your machine already has Node 22 or later with npm, that one is used. Otherwise the official binary is downloaded
  from `nodejs.org/dist/latest-v22.x/`, checked against its `SHASUMS256.txt` and left in `node/`. Nothing is installed system-wide.
- **Dependencies.** `npm install --omit=dev` downloads two packages for video and thumbnails (ffmpeg and ffprobe): about 150 MB of
  download and 420 MB on disk. With `--ligero` they are skipped (Bytgon works; there will be no video export or thumbnails until
  you add them).
- **Your `.env`** is born with a few lines: `PORT`, `SETUP_TOKEN` (your installation pass), `BYTGON_HUEVO` (your egg),
  `BYTGON_LANG` and `BYTGON_HOST=127.0.0.1`.
- **Private by default.** With `BYTGON_HOST=127.0.0.1` Bytgon only listens on your own machine: nobody on your network reaches its
  door (and Windows does not ask about the firewall). To get in from your phone at home: `bytgon network open`. To go back:
  `bytgon network close`.
- **Your installation pass.** The link that opens at the end (`…/setup.html?token=…`) carries a pass: until you create your
  access, nobody outside can create it without it. Once you create it, the pass stops working.
- **Starting by itself.** Linux: a systemd unit of your user. macOS: a LaunchAgent. Windows: a file in the Startup folder.
  Android: Termux:Boot. Remove it with `bytgon autostart no` (or never add it, with `--sin-arranque-automatico`).

### Options

They go after `bash -s --` (for example `curl -fsSL https://bytgon.com/instalar.sh | bash -s -- --huevo fuego --ligero`); on Windows
they are variables: `$env:BYTGON_HUEVO = 'fuego'` before the line, or parameters if you save the file (`-Huevo fuego -Ligero`).
In the Command Prompt they are written as on Linux, after `bytgon-instalar.cmd"` (`… && "%TEMP%\bytgon-instalar.cmd" --huevo fuego
--ligero`), or as variables (`set BYTGON_HUEVO=fuego`).

| Option | Windows | What it does |
|---|---|---|
| `--idioma en\|es` | `BYTGON_IDIOMA` · `-Idioma` | The language of the installer and of the interface. |
| `--huevo agua\|fuego\|tierra\|viento` | `BYTGON_HUEVO` · `-Huevo` | Your dragon's egg: water, fire, earth or wind. If you copy the line from the Bytgon website it already carries your choice (`…/instalar.sh?huevo=fuego`); what you say here wins. |
| `--probar` | `BYTGON_PROBAR=1` · `-Probar` | Looks at your machine and says what it would do. Changes nothing. |
| `--ligero` | `-Ligero` | Without the video dependencies (ffmpeg and ffprobe): 420 MB less. |
| `--puerto 4000` · `--dir ~/Bytgon` | `BYTGON_PUERTO` · `BYTGON_DIR` | Another port (if it is taken, the next free one is used) or another folder. |
| `--red` | `-Red` | Reachable from other devices on your network from the start. |
| `--sin-nube` | `-SinNube` | Leaves `BYTGON_CLOUD=0`: no registration, no heartbeat and no version check (see the README). |
| `--sin-arranque-automatico` · `--sin-abrir` | `-SinArranque` · `-SinAbrir` | Do not start it at login · do not open the browser at the end. |
| `--node-portable` | `-NodePortable` | Download the official Node even if your machine already has one. |
| `--reparar` | `-Reparar` | Puts the code of the package back. Does not touch your data or your `.env`. |

### The command

```
bytgon status                 is it running? where, with which Node, listening only here or on your network
bytgon start | stop | restart
bytgon open                   starts it if needed and opens your browser
bytgon link                   shows your installation link again (or the address, if you already have access)
bytgon log [lines]            the last things the server said
bytgon update                 asks whether there is a new version, applies it (with a backup) and restarts
bytgon network open | close   reachable from other devices on your network, or not
bytgon autostart yes | no     start at login, or not
bytgon uninstall              removes everything (asks first). With --keep-data it keeps your data in ~/Bytgon-mis-datos-…
bytgon help                   every command, and how to uninstall
```

The command is called by its path: `~/Bytgon/bytgon` on Linux, macOS and Android (mind the capital letters; on Linux, if
`~/.local/bin` is in your PATH, plain `bytgon` works too) and `"%LOCALAPPDATA%\Bytgon\bytgon.cmd"` on Windows (in PowerShell, with
`&` in front: `& "$env:LOCALAPPDATA\Bytgon\bytgon.cmd" status`). The installer writes yours when it finishes.

Every command also has its Spanish name (`estado`, `iniciar`, `parar`, `reiniciar`, `abrir`, `enlace`, `registro`, `actualizar`,
`red abrir|cerrar`, `arranque si|no`, `desinstalar`), and some messages of the installer use it.

The command is `instaladores/local.mjs`: the same program on every system, written in Node, with no bash or PowerShell.

### Uninstall

| Where | How |
|---|---|
| **Windows** | Settings → Apps → **Bytgon** → Uninstall · or double-click **Uninstall Bytgon.cmd** (in `%LOCALAPPDATA%\Bytgon`) · or `"%LOCALAPPDATA%\Bytgon\bytgon.cmd" uninstall` (in PowerShell, with `&` in front) |
| **macOS** | double-click **Uninstall Bytgon.command** (in `~/Bytgon`) · or `~/Bytgon/bytgon uninstall` |
| **Linux and Android (Termux)** | `~/Bytgon/bytgon uninstall` · or `sh ~/Bytgon/uninstall.sh` |

- **It asks first** and warns that your data will be deleted: `remove` deletes everything, `keep` removes Bytgon and leaves your
  data in `~/Bytgon-mis-datos-<date>`, Enter does nothing. Without asking: `--yes`; to keep the data: `--keep-data`.
- **It stops Bytgon and checks it.** If it cannot stop it, it deletes nothing and says so. It never stops a program that is not
  the Bytgon of that folder, even if it listens on the same port.
- **It tells the truth.** At the end it looks at what is left: the folder, the autostart entry, the shortcuts, the entry in
  Windows "Apps" and whether anything still answers on its port. If something is left it shows it ("has NOT been completely
  uninstalled", what and why), exits with an error code and leaves the command in place: fix what prevents it (on Windows,
  usually a window or a terminal open inside that folder) and run the same command again.
- **What is not Bytgon's is not touched**: files of yours in that folder stay (and it says so). If Bytgon lives in YOUR copy of
  the code (installed with `bash instaladores/instalar.sh` from it), the command is removed and your folder stays as it is.
- On Windows, the last things (Node and the command itself) are deleted by a minimal step that runs from the temporary folder
  once the command has finished; it checks how things were left and says so.

### Windows: two ways

- **PowerShell** (`irm … | iex`): works with the Windows PowerShell 5.1 that ships with Windows and with PowerShell 7. It does not
  use `exit` (it will not close your window) and leaves nothing in your session except `$BYTGON_INSTALAR_OK`. If you prefer to
  save the file and run it, Windows asks you to allow it: `powershell -ExecutionPolicy Bypass -File instalar.ps1 -Huevo fuego`.
- **Command Prompt** (`curl … && …`): for machines without PowerShell or with PowerShell restricted. It uses only what ships
  with Windows 10 (version 1803 or later) and Windows 11 — `curl`, `tar` and `certutil` — and Node. Same options, same result.
- Both install into `%LOCALAPPDATA%\Bytgon`, without administrator rights, and leave Bytgon listed in Settings → Apps (in your
  user's registry).

## On a server

`instalar.sh`, as root, downloads the package into `/opt/bytgon`, checks its hash and hands over to the server installer
(`scripts/instalar-bytgon.sh`): Node 22, an always-on systemd service, nginx on port 80, HTTPS, firewall and, at the end, a link
with your installation pass. If there is already a Bytgon in that folder it downloads nothing: it reviews the installation and
gives you the link.

When launched from bytgon.com ("Install on my server"), the command carries a one-time identifier and the installer reports each
step to the page, which shows the entry link at the end. That link passes through bytgon.com only to be shown to you: it is kept
in memory for 15 minutes at most, it is never written to disk, and it stops working as soon as you create your access. If you do
not want it to leave your server: `--sin-avisar` (the link still appears in your terminal).

On a server Bytgon runs as root (it manages nginx and certificates) and the agent has real hands on that machine. Use a server
that is meant for it.

## On Android (Termux)

The heart works: the chat with your agent, memory, the studios in the phone's browser, scheduled tasks while Termux stays alive.
**What is missing or untested on the phone:**

- **Exporting video with the browser engine, and the Browser Lab on the server side:** there is no Chromium for Termux. Export with
  ffmpeg works (the installer adds it with `pkg install ffmpeg`).
- **Local models and local speech-to-text:** not installed here.
- **npm dependencies are not installed:** the ffmpeg and ffprobe packages have no Android binaries; Termux's own are used.
- **Bytgon's Terminal:** untested. It opens its sessions with a list of folders meant for desktop and server Linux, so it will
  probably not find Termux's programs.
- **Launch Lab:** no isolation (there is no systemd) and untested.
- **Android stops the process** when you close Termux, when it needs memory or to save battery. To avoid it: Termux's wakelock,
  turning off battery optimisation for Termux, and Termux:Boot so that it comes back when the phone starts.
- None of this has been tested on a real phone yet.

## On iPhone and iPad

**Bytgon cannot be installed on an iPhone.** Bytgon is a server (it needs Node.js and a process that keeps running) and iOS does
not allow that. What you can do — and it works well — is **use, from the iPhone, a Bytgon that lives somewhere else**, as if it
were an app:

1. **Choose where your Bytgon lives.** On your computer (it works while the computer is on and the iPhone is on the same Wi-Fi:
   install it and open it to your network with `bytgon network open`), or on your own server with a domain (always on, from anywhere,
   with HTTPS).
2. **Get in from the iPhone.** With a QR code: in your Bytgon, open the house pass and pair another device; point the iPhone's
   camera at the code and press the button (the code lasts 3 minutes and works once; there is also a short 8-character code to
   type by hand). Or with your email: open the address of your Bytgon followed by `/pase.html` in Safari.
3. **Put it on the home screen.** In Safari: **Share → Add to Home Screen**. It gets its icon and opens full screen, like an app.

Good to know: **the microphone, calls and notifications need HTTPS** (a server with its own domain has it; a Bytgon on your
computer reached over Wi-Fi does not, so you can type and use the studios but not dictate or call). If the computer sleeps, Bytgon
stops. This has been designed and tested in a simulated mobile browser, **not yet on a real iPhone**.

## For developers

- `instalar.sh`, `instalar.ps1`, `instalar.cmd` and `instalar-termux.sh` carry marks (`__BYTGON_ORIGEN__`, `__BYTGON_SEMILLA_SHA256__`…) that
  bytgon.com fills in when it serves them. In this copy they are empty and the scripts ask `/api/estado`.
- To test them against other servers: `BYTGON_ORIGEN` (where the package is downloaded from), `BYTGON_NODE_DIST` (where Node is
  downloaded from), `BYTGON_NPM_REGISTRY` (npm registry) and `BYTGON_SIN_ABRIR=1`.
- Do not run the server mode "to try it" on a machine that already has a real Bytgon: it writes the service unit and the nginx
  configuration.
- `.github/workflows/instaladores.yml` installs for real on Linux, macOS and Windows on every change to the installers. It only
  starts by itself in a public repository; in a private copy of Bytgon it runs only when you launch it by hand ("Run workflow").
  On Windows it tests both ways (PowerShell 5.1 and cmd), with the machine's Node and with the portable one, and uninstalls in
  four ways checking that nothing is left (`ci/comprobar-mando.mjs`, `ci/comprobar-desinstalado.mjs`).
- **The Windows installers can be checked without Windows**: `node instaladores/ci/comprobar-ps1.mjs` and
  `node instaladores/ci/comprobar-cmd.mjs` read them and warn about what would break on a real machine (a variable named like a
  parameter, PowerShell 7 syntax, something that is not ASCII, a `.cmd` without CRLF line endings, a label that does not exist, a
  message without its translation…). `instalar.cmd` has to be saved with CRLF line endings.
- `instalar.cmd` is two halves: cmd commands (options, Node) and, at the end, a piece of JavaScript (the lines marked
  `/*BYTGONJS*/`) that the file itself extracts with `findstr` and runs with Node: it downloads the package, checks its hash,
  unpacks it and hands over to `local.mjs`.
