# Third-party notices · Bytgon

Bytgon is written by its team, but it stands on pieces made by others. This is the single list of what **travels inside** Bytgon,
what is **downloaded when you install it**, and what is **loaded from outside when certain features are used** — each with its
license and where that license was checked. If you redistribute Bytgon, keep this file, `LICENSE`, `NOTICE` and the license
texts that travel next to each library.

> **En español, en corto.** Esta es la lista única de piezas de terceros: lo que viaja dentro de Bytgon (librerías de
> `assets/vendor/` y `lib/vendor/`, iconos, tipografías, el modelo de quitar fondos), lo que se descarga al instalar (Node.js,
> FFmpeg) y lo que se carga de fuera al usar ciertas funciones. Todo lo que viaja dentro tiene licencia permisiva (MIT, ISC,
> Apache-2.0, OFL-1.1 o dominio público) y se puede usar con fines comerciales. Si redistribuyes Bytgon, conserva este archivo, `LICENSE`, `NOTICE` y los textos de licencia que acompañan a cada
> librería.

Last reviewed: 7 December 2026.

## 1 · Libraries that travel inside (`assets/vendor/`, `lib/vendor/`, `assets/firebase/`)

The full license text of each one travels next to it (`assets/vendor/LICENSE-*`, `assets/vendor/*/LICENSE.txt`) or in section 6.

| Library | Version | Used in | License |
|---|---|---|---|
| xterm.js (+ fit, search, unicode11 and web-links addons) | 5.5.0 | Terminal | MIT |
| qrcode-generator (Kazuhiko Arase) | 1.4.4 | Pairing with a QR code | MIT |
| Fabric.js | 7.4.0 | Image Studio (canvas) | MIT |
| Paper.js | 0.17.0 (browser) and a copy for the server (`lib/vendor/paper`) | Image Studio (vectors) | MIT |
| opentype.js | 2.0.0 | Text to outlines | MIT |
| jsPDF | 4.2.1 | PDF export | MIT |
| svg2pdf.js | 2.9.0 | PDF export | MIT |
| culori | 4.0.2 | Colour | MIT |
| idb-keyval | 6.3.0 | Local storage in the browser | Apache-2.0 |
| ImageTracer.js | 1.2.6 | Vectorising | Unlicense (public domain) |
| vtracer (WebAssembly build) | — | Vectorising | MIT |
| Transformers.js (includes ONNX Runtime Web) | 4.3.2 | Background removal in the browser | Apache-2.0 (ONNX Runtime Web: MIT) |
| Tone.js | 15.1.22 | Music Studio | MIT |
| @tonejs/midi | 2.0.28 | Music Studio | MIT |
| tonal | 6.5.1 | Music Studio (harmony) | MIT |
| smplr | 1.1.0 | Music Studio (sampled instruments; the samples are fetched from their authors' servers when used) | MIT |
| Signalsmith Stretch | 1.3.2 | Music Studio (time-stretch and pitch) | MIT |
| Firebase JavaScript SDK (compat: app and auth) | 10.13.2 | "Continue with Google" on installations that use their own Firebase project | Apache-2.0 |

## 2 · Icons, logos, fonts and models that travel

| Piece | What it is | License |
|---|---|---|
| **Lucide** | The geometry of the interface's line icons (`assets/bytgon-icons.svg`). The Bytgon dragon icon is the project's own work | ISC (portions MIT, from Feather) — text in section 6 |
| **LobeHub Icons** (`@lobehub/icons-static-svg` 1.95.1) | Logos of AI providers and model families (`assets/bytgon-brands.svg`) | The package is MIT (text in section 6). **Each logo is a trademark of its owner** and is used only to identify that provider |
| Logos of social networks and services (inside `assets/bytgon-icons.svg`) | To identify each network in "Redes" and "Conectores" | Trademarks of their owners; nominative use |
| **Fonts** — the Video Studio set (`assets/fonts/*.ttf`, `fonts/`) and the 70 Image Studio families from Google Fonts (`assets/fonts/<family>/`, `assets/fonts-ot/`; list in `assets/fonts/catalog.json`) | Titles, subtitles and text in designs | SIL Open Font License 1.1, except three families that Google Fonts publishes under the Apache License 2.0: Permanent Marker, Luckiest Guy and Yellowtail (Roboto, Roboto Mono and Open Sans, once Apache-licensed, are under the OFL in the copies that travel). Both texts travel in `assets/fonts/` (`OFL.txt`, `LICENSE-APACHE-2.0.txt`); each font file carries its own copyright notice in its metadata. Sources: github.com/google/fonts (its `apache/` folder, checked on 7 December 2026) and the metadata of each file |
| **MODNet** (quantized ONNX model, 6.3 MB, `assets/models/modnet/`) | Removes the background of an image without leaving the browser | **Apache-2.0.** The file is, byte for byte, `onnx/model_quantized.onnx` from huggingface.co/Xenova/modnet (sha256 `92e49898c3e05a6d7a944fc67a8cb87c4aad754ffb6ebd949528c7d1105fee3a`; model card license: apache-2.0), a conversion of MODNet by Zhanghan Ke et al. (github.com/ZHKKKe/MODNet, whose README states that "the code, models, and demos in this repository […] are released under the Apache License 2.0") |
| The Bytgon name, logo, dragon and eggs | The project's own artwork | Not covered by the code license: see `TRADEMARKS.md` |

## 3 · What is downloaded when you install (does not travel in this package)

| Piece | What for | License | Notes |
|---|---|---|---|
| **Node.js** 22 | The runtime. The installer downloads the official build from nodejs.org if your machine has no valid one | MIT (plus those of its components: V8, OpenSSL, ICU…; see Node's own `LICENSE`) | On Termux the `nodejs-lts` package is used |
| **ffmpeg-static** 5.x (npm) | Brings an **FFmpeg** binary for video, audio and thumbnails | The package: GPL-3.0-or-later. The FFmpeg binary it downloads is built with GPL components | Installed by `npm install`; Bytgon runs it as a separate program (it is not linked with Bytgon's code). Not installed with `--ligero`; a system `ffmpeg` works too |
| **ffprobe-static** 3.x (npm) | Brings **ffprobe** binaries (reading the properties of a video or an image) | The package: MIT. The binaries are FFmpeg builds (LGPL/GPL depending on the build) | About 335 MB because it carries the binaries of every system. No binary for Linux ARM64 or Android: the system one is used there |
| Dependencies of those two packages (`https-proxy-agent`, `progress`, `env-paths`, `@derhuerst/http-basic`…) | Downloading the FFmpeg binary | MIT | Used only during installation |

## 4 · Optional pieces that are NOT included

| Piece | Status | Its terms |
|---|---|---|
| whisper.cpp and its models | Only if you install local speech-to-text | MIT |
| Ollama and its models | Only if you install local models | MIT (Ollama); each model has its own license |
| Chromium | Used, if it is installed on your system, to export video with the browser engine and by the Browser Lab | BSD and others |

## 5 · What is loaded from outside when certain features are used (does not travel)

| What | When | From | License |
|---|---|---|---|
| Firebase JavaScript SDK | When some pages open (if it does not arrive, the bundled copy is used) | gstatic.com (Google) | Apache-2.0 |
| three.js 0.160 | When the 3D Studio opens | cdn.jsdelivr.net | MIT |
| html2canvas 1.4 | In the panel, when capturing the screen | cdnjs.cloudflare.com | MIT |
| CodeMirror 5 and EasyMDE | In the classic Brain (notes editor) | cdnjs.cloudflare.com | MIT |
| Country-by-IP table (`@ip-location-db`) | Bytgon Analytics, if geography is turned on | cdn.jsdelivr.net | CC0 ("geo-whois-asn-country" table) |
| WebLLM (MLC) and wllama | If you turn on a model that runs inside your browser | esm.run, unpkg.com, cdn.jsdelivr.net | Apache-2.0 and MIT. **Each model has its own license** |
| MediaPipe pose models | Motion capture in the 3D Studio | storage.googleapis.com | Apache-2.0 |

Bytgon also connects — **only if you set it up** — to AI providers, social networks, GitHub, Vercel, Composio, a mail service and
others. Each has its own terms of use and its own trademarks. Bytgon is not affiliated with any of them, except Bytgon API, which
is run by the same team.

## 6 · License texts that do not travel next to their piece

### Lucide (ISC)

```
ISC License

Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as part of Feather (MIT).
All other copyright (c) for Lucide are held by Lucide Contributors 2022.

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

### LobeHub Icons (MIT)

```
MIT License

Copyright (c) 2023 LobeHub

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the
"Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to
the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

### MODNet (Apache-2.0)

Copyright the MODNet authors (Zhanghan Ke, Jiayu Sun, Kaican Li, Qiong Yan, Rynson W.H. Lau). Licensed under the Apache License,
Version 2.0; a copy of that license travels in `assets/fonts/LICENSE-APACHE-2.0.txt` and is available at
https://www.apache.org/licenses/LICENSE-2.0. The model file is distributed unmodified from huggingface.co/Xenova/modnet.

## 7 · Found a mistake in this list?

If something is missing, should not be here, or a license is wrong, write to contact@bytgon.com: we will fix it.
