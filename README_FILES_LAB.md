# Files Lab 2 — tu escritorio de archivos

`/files-lab.html` · desde la v218. La versión de antes sigue en `/files-lab-classic.html` (menú «⋯» → «Versión clásica»).

## Qué es

- **Tu escritorio**: al entrar ves tus ubicaciones, lo que has fijado, lo último que has abierto y tus carpetas más usadas.
  Lo fijado se mueve, se agrupa (suelta una ficha sobre otra) y admite enlaces propios. Se guarda en el servidor: es el mismo en el
  ordenador y en el teléfono.
- **Dos ubicaciones**:
  - **Mis archivos** — tu espacio privado (`data/files/home/`). Solo se abre con tu sesión; nada de ahí tiene dirección pública
    ni viaja en las semillas o en las actualizaciones.
  - **Proyecto** — la instalación de Bytgon: sus páginas, lo que generan los estudios, la memoria, el historial.
- **Explorador**: cuadrícula con miniaturas (imágenes y vídeos) o lista; ordenar por nombre, fecha, tamaño o tipo.
- **Vista previa**: imágenes (un clic las pone a tamaño real), vídeo y audio por flujo (se puede saltar sin bajarlo entero), PDF,
  texto y código. Flechas ← → para pasar de un archivo a otro; Esc cierra.
- **Editor de texto** que no pisa: si el archivo cambió en el disco mientras lo editabas (otra pestaña, el agente, la terminal),
  te lo dice y eliges. Respeta los saltos de línea de Windows (CRLF) y guarda la versión anterior (las 12 últimas de cada archivo,
  en «Información»).
- **Papelera**: tirar no borra. Cada aviso trae «Deshacer»; en la papelera se restaura o se borra para siempre.
- **Subir**: botón, arrastrando desde el ordenador (también carpetas enteras) o pegando una captura. Por trozos y reanudable.
  Si ya existe un archivo con ese nombre, el nuevo entra como «nombre (2)».
- **Buscar** por nombre (sin distinguir tildes ni mayúsculas) dentro de la ubicación.

## Cómo se usa

| Quiero… | Ratón | Teclado | Dedo |
|---|---|---|---|
| Abrir | un clic | Intro | un toque |
| Seleccionar | la casilla redonda, o Ctrl / Mayús + clic | Espacio · Ctrl+A | mantener pulsado; después, tocar más |
| Menú del elemento | clic derecho o «⋯» | — | «⋯» |
| Renombrar | menú | F2 | menú |
| Tirar | menú o barra de selección | Supr | barra de selección |
| Mover / copiar | arrastrar a una carpeta (Ctrl = copiar), o menú | Ctrl+X / Ctrl+C / Ctrl+V | menú → «Mover a…» |
| Subir un nivel | las migas de arriba | Retroceso | las migas |
| Buscar | la barra de arriba | `/` | la barra de arriba |

## Lo que protege

- **Credenciales** (`.env`, claves `.pem`/`.key`, `accounts.local.json`, `.skills/mcp_tokens`, `data/providers`, `data/social`…):
  se ven con un candado, pero Files Lab no las abre, no las descarga y no las copia.
- **Piezas de Bytgon** (`api`, `lib`, `server.js`, las páginas…): desde aquí no se mueven, no se renombran y no se tiran. Lo que está
  dentro de una carpeta del sistema pide una confirmación expresa.
- **Enlaces**: se puede leer a través de un enlace, pero no se escribe, mueve ni tira a través de uno que salga de su ubicación.
  Tirar un enlace quita el enlace, no su destino. Un enlace que lleva a algo con candado tiene candado.
- **El pase de lectura (v254)**: las imágenes, los vídeos y los audios que ves en Files Lab se piden con un pase que viaja en su
  dirección (12 horas). Ese pase solo abre MEDIOS (imagen, vídeo, audio, PDF) y lo de «Mis archivos», y nunca a través de un enlace que
  salga de su ubicación. Para **descargar** cualquier otra cosa, la página pide con tu sesión un pase de 15 minutos para ESE archivo.
  Así, si alguien viera una de esas direcciones, no podría leer tus conversaciones, tu memoria ni la llave de tu casa.
- **Lo que da el control de tu casa** también tiene candado: `memory/.desktop/` (la clave de tus sesiones y tus aparatos), las copias
  de `.bytgon-sync/`, las claves de Gestoría y del Router, las cuentas de Bytgon Base… Se miran desde la terminal.
- **Lo que podría ejecutar código** (HTML, SVG, JS…) se enseña como texto: nunca se carga como página dentro de tu panel.

## Para quien mantiene la instalación

- API: `/api/files` (`api/files.js`), motor en `lib/fl-*.js`. Subidas: el transporte de siempre, `/api/upload-stream`.
- Datos en `data/files/`: `home/` (tus archivos), `desk.json` (tu escritorio), `trash/` (tu papelera), `versions/` (versiones al
  guardar) — **no borrar**; `thumbs/` (miniaturas: caché, se puede borrar); `secret.key` (firma de los pases de lectura).
- Miniaturas con `ffmpeg` (si no está, se pinta el icono del tipo). `BYTGON_THUMB_OFF=1` las apaga.
- Banco: `bash scripts/pv-aislado.sh node scripts/fl-test.mjs [--solo=A|B|C]`.
- Lo que sigue en el clásico: subir y fusionar (merge), bajar a mi PC, árbol vivo, cleaner, historial, ramas, central ↔ GitHub,
  terminal y la raíz del servidor.
