# Bytgon

**English** · [Español](README.es.md)

**Your personal AI agent, open source. It lives on your computer or on your server, and it is yours.**

[![Bytgon: your personal AI agent. Open. Private. Yours.](docs/readme/en/01-portada.webp)](https://bytgon.com/en/)

<sub>Screenshots from bytgon.com · click any image to open the website.</sub>

Bytgon is an agent with hands. It talks with you and it also does things on the machine where it lives: it opens a terminal, writes
and deploys websites, creates images, video, music and 3D in its studios, remembers what you tell it, runs scheduled tasks and
publishes to your social networks. Everything happens in your browser, in a panel that feels like a desktop. It hatches from a
dragon egg: the dragon is its avatar.

[![Four studios, one dragon: image, video, music and 3D](docs/readme/en/03-estudios.webp)](https://bytgon.com/en/#estudios)

<!-- licencia:resumen:inicio -->
- **Free and open source.** Apache 2.0 license. No subscriptions, no plans, no referral links inside.
<!-- licencia:resumen:fin -->
- **Yours.** It runs on your machine. Your conversations, your memory and your files are folders on your disk.
- **With the model you choose.** Connect a free Bytgon API account in one click, use your own API key, or run local models.

[![100% free. 100% yours.](docs/readme/en/08-gratis-y-tuyo.webp)](https://bytgon.com/en/#manifiesto)

> Status: first public release. The interface is available in Spanish and English (English is new, so some screens may still show
> Spanish: if you find one, please tell us). It has been tested thoroughly on Linux servers; the installers for Windows, macOS and
> Android are new and have had far less testing. If something fails, tell us.

## Try it first

[![Ask it anything: the live demo at bytgon.com](docs/readme/en/02-pidele.webp)](https://bytgon.com/en/#buscar)

The website, https://bytgon.com, has a live demo: every visitor gets a temporary Bytgon of their own, isolated from everyone
else's, with a free model already connected. Nothing to install.

## Install

[![Shall we begin? Your dragon is waiting for you](docs/readme/en/13-empezamos.webp)](https://bytgon.com/en/#huevos)

| Where | Paste this |
|---|---|
| **Linux or macOS** (your computer, no administrator needed) | `curl -fsSL https://bytgon.com/instalar.sh \| bash` |
| **Windows 10 / 11** (PowerShell, no administrator needed) | `irm https://bytgon.com/instalar.ps1 \| iex` |
| **Windows 10 / 11** (Command Prompt — cmd —, without PowerShell) | `curl -fsSL https://bytgon.com/instalar.cmd -o "%TEMP%\bytgon-instalar.cmd" && "%TEMP%\bytgon-instalar.cmd"` |
| **Your server or VPS** (as root) | `curl -fsSL https://bytgon.com/instalar.sh \| sudo bash` |
| **Android** (inside Termux, from F-Droid) | `curl -fsSL https://bytgon.com/instalar-termux.sh \| bash` |
| **iPhone / iPad** | Nothing to install: use, as an app, a Bytgon hosted on your computer or your server → [`instaladores/README.md`](instaladores/README.md#on-iphone-and-ipad) |
| **From this copy of the code** | `bash instaladores/instalar.sh` (on Windows: `instaladores\instalar.cmd`) |

[![Choose where it will live: API, Hosting or your own computer](docs/readme/en/06-donde-vive.webp)](https://bytgon.com/en/#instalar)

When it finishes, your browser opens **a link that carries your installation pass**. You type your email (and a password, if you
want one) and you are in. The model and everything else are connected later, from the panel.

- The installer speaks English or Spanish, depending on your system's language. To choose one, add `?lang=en` to the address
  (`…/instalar.sh?lang=en`) or pass `--idioma en` (`| bash -s -- --idioma en`; on Windows, `$env:BYTGON_IDIOMA = 'en'` before the
  line in PowerShell, or `--idioma en` after `bytgon-instalar.cmd"` in the Command Prompt).
- Want to look before touching anything? Add `--probar` (`| bash -s -- --probar`): it says what it would do and changes nothing.
- Another egg? `--huevo fuego` (there are four: `agua` water, `fuego` fire, `tierra` earth, `viento` wind).
- When it finishes it tells you which Bytgon it installed and the exact commands to open it, stop it and uninstall it.
- Every option, what it leaves on your machine and how to remove it: [`instaladores/README.md`](instaladores/README.md).

[![Already have a server? One line and you are done](docs/readme/en/07-servidor.webp)](https://bytgon.com/en/#vps)

### From the code (without going through bytgon.com)

This repository is all of Bytgon: you can run it without bytgon.com.

1. Get the code: clone this repository, or download it as a ZIP and unpack it. Open a terminal in that folder.
2. Start it, one of two ways:
   - **With the installer, from your copy** (recommended): `bash instaladores/instalar.sh` on Linux and macOS;
     `instaladores\instalar.cmd` on Windows. It uses the code in that folder and downloads nothing from bytgon.com. If the machine
     has no Node.js 22, it downloads the official one from nodejs.org into `~/Bytgon/node` and checks its hash. It writes a `.env`
     in your copy (port, installation pass, "this machine only"), leaves the `bytgon` command in `~/Bytgon` (on Windows,
     `%LOCALAPPDATA%\Bytgon`), starts Bytgon and opens your browser. Uninstalling removes that command and leaves your copy of the
     code as it is.
   - **By hand**, with Node.js 22 already installed: `BYTGON_HOST=127.0.0.1 node server.js`, and open
     `http://127.0.0.1:4000/setup.html` (in PowerShell: `$env:BYTGON_HOST = '127.0.0.1'; node server.js`). Nothing has to be
     installed with npm for it to start (`npm install --omit=dev` only adds the two optional video dependencies). Without
     `BYTGON_HOST=127.0.0.1` it listens on your whole network, and until you create your access whoever reaches it first can
     create it: do it right away. `PORT=4001` changes the port.

### Uninstall

On your computer Bytgon lives in one folder (`~/Bytgon`; on Windows, `%LOCALAPPDATA%\Bytgon`) and installs nothing system-wide.

| Where | How |
|---|---|
| **Windows** | Settings → Apps → **Bytgon** → Uninstall · or double-click **Uninstall Bytgon.cmd** in `%LOCALAPPDATA%\Bytgon` · or, in the Command Prompt, `"%LOCALAPPDATA%\Bytgon\bytgon.cmd" uninstall` (in PowerShell: `& "$env:LOCALAPPDATA\Bytgon\bytgon.cmd" uninstall`) |
| **macOS** | double-click **Uninstall Bytgon.command** in `~/Bytgon` · or `~/Bytgon/bytgon uninstall` |
| **Linux** and **Android** (Termux) | `~/Bytgon/bytgon uninstall` · or `sh ~/Bytgon/uninstall.sh` |

It asks before deleting anything, stops Bytgon first, and at the end it checks and tells you the truth: either nothing is left, or
exactly what could not be removed and how to finish. **Uninstalling also deletes your data** (conversations, memory, files and
keys): to keep them, answer `keep` when it asks or add `--keep-data`; they are left in a folder called `Bytgon-mis-datos-<date>` in
your home folder. In an installation in Spanish the files are called `Desinstalar Bytgon.cmd`, `Desinstalar Bytgon.command` and
`desinstalar.sh`; `uninstall` and `desinstalar` both work everywhere. A server installation (`sudo bash`) is a system service and
has no uninstaller yet.

### More than one Bytgon on the same server

The server installer sets up **one** Bytgon per machine. Each additional Bytgon lives in its own container (Docker), with its own
folder, port, data, owner and updates, without touching the first one:

```bash
curl -fsSL https://bytgon.com/instalar.sh | sudo bash -s -- --nombre shop --dominio shop.mydomain.com
```

Without `--dominio` it stays at `http://IP:port`. To list, stop or remove them: `sudo bash /opt/bytgon-shop/app/scripts/otro-bytgon.sh --lista`.
Did you set one up by hand in Docker and it gets no updates? `sudo bash scripts/otro-bytgon.sh --adoptar <container or domain>`
moves it to this layout keeping its data and its address. Details (in Spanish): [`README_VARIOS_BYTGON.md`](README_VARIOS_BYTGON.md).

### Requirements

- **Node.js 22.** On your computer you do not need to have it: the installer downloads the official build from nodejs.org into
  Bytgon's own folder, checks its hash and installs nothing system-wide. On a server it installs it for you.
- **Disk:** about 50 MB for Bytgon (the download is about 31 MB), plus Node (about 140 MB if it has to be downloaded) and two
  dependencies for video and thumbnails (ffmpeg and ffprobe: 420 MB on disk). About 610 MB in total. With `--ligero` ("light") it
  installs without those two: about 190 MB.
- **Systems:** Linux (x64 and ARM64), macOS, Windows 10/11 (x64 and ARM64; the Command Prompt route needs Windows 10 version
  1803 or later, which brings `curl` and `tar`), Android with Termux.
- Optional: `python3` (for the live terminal; not available on Windows yet), Chromium (to export video with the browser engine).
- **The machine Bytgon lives on has to be switched on for it to work.**

## Connect a model

A fresh Bytgon has no model until you connect one. Three ways, all from the panel:

1. **A free Bytgon API account, in one click.** Bytgon API (https://api.bytgon.com) is a separate service run by the Bytgon team.
   A free account includes a free text model and a few free images a day, with fair-use limits; paid models are pay-as-you-go.
   It is optional.
2. **Your own API key** from the AI provider you prefer. The *Providers* screen lists the ones Bytgon supports and tells you where
   each one hands out its keys.
3. **Local models** running on your own machine, on your server, or inside your browser.

You can mix them: choose a model per conversation, and one for each kind of work (reading images, creating them, video…).

## Private by default

- **On your computer it only listens on your own machine** (`BYTGON_HOST=127.0.0.1`): nobody on your network — a café's Wi-Fi, for
  example — even reaches its door. To get in from your phone at home: `bytgon network open`.
- **Installation pass.** Until you create your access, nobody outside can create it without the pass carried by your link. After
  that, only the people you choose get in (email, password, Google, or a QR code to pair another device).
- **Your data lives in your own files:** `history/` (conversations), `memory/` (memory and avatar), `data/` (what each studio keeps) and
  `.env` (your keys). No account is required anywhere.
- **On a server, Bytgon runs as administrator (root)** so it can manage nginx and certificates, and the agent has real hands on
  that machine: install it on a server dedicated to it.

### What leaves your machine (and how to turn it off)

Bytgon carries no analytics and no advertising. This is **everything** an installation sends on its own to the servers of the
Bytgon team ("Bytgon Cloud", `api.bytgon.com`):

| What | When | Which data |
|---|---|---|
| **Registration of the installation** | The first time someone opens the installer page or the panel | A random identifier created on your machine, the Bytgon version, the Node version, the operating system and its version, and the domain it is reached through (on a computer: `127.0.0.1` or `local`; the name of your machine is never sent) |
| **Heartbeat** | At most once a day, when the panel is used | That identifier, the version and the domain |
| **"Is there a new version?"** | Every 6 hours, with the panel open | The version you have and the identifier |
| **Sign-in code by email** | Only if you ask to sign in with a code sent to your email and you have not set up your own mail service | Your email address and the 6-digit code (so it can be sent to you) |
| **New version notice by email** | Only if there are owners with an email and you have not set up your own mail service | The owners' emails (up to 3), the version and the domain |
| **"Continue with Google"** | Only if you press that button | What Google needs to identify you and send you back to your Bytgon |

As with any internet connection, the server that receives it sees the IP address it comes from.

**To turn all of it off:** install with `--sin-nube`, or add `BYTGON_CLOUD=0` to your `.env` and restart. With that single line
Bytgon makes no call to Bytgon Cloud at all — no registration, no heartbeat, no version check. Without Bytgon Cloud there are no
new-version notices, no sign-in codes by email (unless you set up your own mail service) and no "Continue with Google"; everything
else works the same.

Besides that, **what you connect goes to whoever you chose:** what you write to the agent goes to the AI provider you set up (also
the summary the agent writes to learn from each task); publishing to a social network goes to that network; and some pages load
libraries from public sites (Google's sign-in library, from gstatic.com; three.js in the 3D Studio; the models that run in your
browser). The full list is in
[`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md).

## How it updates

When there is a new version, the panel tells you. One click (or `bytgon actualizar` on your computer) and Bytgon:

1. downloads the update and checks its hash;
2. keeps a copy of every file it is about to change;
3. puts the new files in place — it **never** touches `.env`, `history/`, `memory/` or `data/`;
4. restarts and checks that it answers; if it does not, it goes back to the previous version by itself.

You can also choose never to update: nothing expires.

## Your dragon

[![Choose your egg: water, fire, earth or wind](docs/readme/en/04-huevos.webp)](https://bytgon.com/en/#huevos)

Every Bytgon is born with an egg. There are four — water (the classic blue one), fire, earth and wind — and you choose it when
installing or, later, in **Avatar Lab**, on the eggs card. Hatch it whenever you like: it is free, it uses no paid model, and it
leaves you a dragon with its three poses. From then on it is yours: change its description, give it your
own images or let it evolve.

[![Your dragon will hatch from this egg](docs/readme/en/05-dragon.webp)](https://bytgon.com/en/#nacera)

## What is inside

| | |
|---|---|
| `server.js`, `api/`, `lib/` | The server and the agent |
| `admin.html`, `home.html`, the `*-lab.html` and `*-studio.html` pages, `assets/` | The panel, Home, the labs and the studios |
| `instaladores/` | The installers and the `bytgon` command |
| `scripts/` | The server installer and the few helper scripts an installation needs |
| `skills/`, `models/` | What the agent knows how to do out of the box, and the seeds of its own small model |
| `README_*.md`, `BYTGON_GUIA_*.md` | The guide to each piece (in Spanish) |
| `LICENSE`, `NOTICE`, `TRADEMARKS.md`, `THIRD_PARTY_LICENSES.md` | The license, the attribution, the use of the name, and third-party components |

Two things you will not find here yet: the test suites and the development tooling that the guides mention (`scripts/*-test.mjs`
and similar). Today they depend on the project's own servers and are not ready to be published.

### Optional pieces with their own terms

- **FFmpeg** is downloaded when you install (two npm packages) and runs as a separate program under its own license (GPL/LGPL
  builds). With `--ligero` it is not installed.

## License

[![Open source, for real: Apache 2.0 license](docs/readme/en/12-codigo-abierto.webp)](https://bytgon.com/en/#licencia)

<!-- licencia:licencia:inicio -->
Bytgon is released under the **Apache License 2.0** (the text that rules is the `LICENSE` file). In plain words:

- **Use it for free, also to earn money.** At home, in your company or for your clients.
- **What you create with Bytgon is yours.** Your websites, your videos, your music, your texts: use them, change them, sell them.
  The license covers Bytgon's code, not what you make with it.
- **You can sell services around it:** install Bytgon agents, host them, maintain them, train people.
- **You can change the code and redistribute it.** Keep the `LICENSE` and `NOTICE` files and say what you changed.

We only ask that, **for large projects, if you build a similar agent** based on most of Bytgon's code or by copying a large part of
Bytgon's code, you include Bytgon in the license ("based on Bytgon") and don't present as your own an agent that is a copied variant
of Bytgon without acknowledging it. If your project is big, that mention helps us even more.

And if you feel like it, tell us about it: your thanks or your testimonial are a great help.

(The name "Bytgon" and its dragon have their own page: `TRADEMARKS.md`.)
<!-- licencia:licencia:fin -->

Bytgon was made to help. We give it to you in the hope that it will be used for good.

## Contributing

Bug reports, ideas, translations and code are welcome. Start with [`CONTRIBUTING.md`](CONTRIBUTING.md) and the
[code of conduct](CODE_OF_CONDUCT.md). You can write to us in English or in Spanish.

[![Want to support Bytgon?](docs/readme/en/14-apoyar.webp)](https://bytgon.com/en/#donar)

## Security

Bytgon has real hands on the machine where it lives: treat it as you would treat someone with access to your computer. If you find
a security problem, **tell us in private** at contact@bytgon.com before publishing it — see [`SECURITY.md`](SECURITY.md).

## Who is behind it

[![Bytgon is born to help](docs/readme/en/09-nace-para-ayudar.webp)](https://bytgon.com/en/#manifiesto)

An independent project, made by a small team with no investors behind it. If you want to help: use it, talk about it, tell us
what fails and, if you feel like it, use Bytgon API or make a donation at https://bytgon.com. None of that is required: you have
the same Bytgon as everybody else.

[![What is behind Bytgon](docs/readme/en/11-lo-que-hay-detras.webp)](https://bytgon.com/en/#manifiesto)

Contact: contact@bytgon.com · https://bytgon.com

[![Thank you very much, much love and many blessings](docs/readme/en/10-gracias.webp)](https://bytgon.com/en/#manifiesto)

Thank you very much, much love and many blessings. 💛

[![bytgon.com](docs/readme/en/15-pie.webp)](https://bytgon.com/en/#pie)
