# Contribuir a Bytgon

[English](CONTRIBUTING.md) · **Español**

Gracias por querer ayudar. Bytgon lo hace un equipo pequeño: lo que más nos ayuda son los avisos claros y los cambios pequeños y
concretos. Puedes escribir en español o en inglés.

## Maneras de ayudar

- **Cuéntanos lo que falla.** Abre una incidencia con la plantilla de fallos. Di qué hiciste, qué esperabas, qué pasó, tu sistema
  (Linux, macOS, Windows, Android) y la versión de Bytgon (`VERSION-SEMILLA.json`). La página `/diagnostico.html` de tu propio
  Bytgon hace un informe que puedes pegar (léelo antes: quita lo que sea personal).
- **Los fallos de seguridad no van en incidencias.** Escribe a contact@bytgon.com — ver [`SECURITY.md`](SECURITY.md).
- **Propón una idea** con la plantilla de mejoras: primero el problema, después la solución que imaginas.
- **Mejora el inglés.** La interfaz se escribe en español y se traduce con diccionarios (`assets/i18n/en/*.json`). Una frase mal
  traducida o sin traducir es un arreglo muy bienvenido.
- **Envía código.** Para algo mayor que un arreglo pequeño, abre antes una incidencia: así acordamos el enfoque antes de que le
  dediques tiempo.

## Arrancarlo desde el código

```
git clone https://github.com/Bytgon/bytgon.git
cd bytgon
bash instaladores/instalar.sh --probar     # dice qué haría; sin --probar instala desde esta copia
# o, sin más, con Node.js 22:
npm install --omit=dev                     # opcional: ffmpeg y ffprobe para vídeo y miniaturas
BYTGON_HOST=127.0.0.1 node server.js       # solo en este equipo: http://127.0.0.1:4000
```

Si lo arrancas así, a mano, deja `BYTGON_HOST=127.0.0.1`: una copia arrancada de este modo no tiene pase de instalación, y quien
llegara a ella podría crear el primer acceso. (En Windows, en PowerShell: `$env:BYTGON_HOST = '127.0.0.1'; node server.js`.)

No hay paso de compilación: el servidor es Node.js a secas (módulos ES, sin framework, dos dependencias opcionales) y las páginas
son HTML, CSS y JavaScript. Lo que editas es lo que corre.

Tus datos (`.env`, `history/`, `memory/`, `data/`) quedan fuera de git: el `.gitignore` ya los cubre. No subas nunca claves,
testigos, datos personales ni archivos generados por tu instalación.

## Cómo está ordenado el código

- `server.js` — el servidor HTTP; cada archivo de `api/` es una ruta; en `lib/` están los motores.
- Una página por herramienta (`admin.html` es el panel del chat, `home.html` el Inicio, `*-lab.html`, `*-studio.html`), cada una
  con su carpeta en `assets/`.
- `assets/bytgon-manifest.js` dice qué es cada archivo (sistema, grupo opcional, dato personal). **Un archivo nuevo hay que
  clasificarlo ahí**, o no viajará en las actualizaciones.
- Los comentarios, los nombres del código nuevo y los textos de la interfaz se escriben en **español** (el idioma de origen del
  producto); el inglés llega a la interfaz por los diccionarios. La documentación para quien contribuye puede ir en inglés.

## Peticiones de cambio (pull requests)

- Un cambio por petición, con la descripción de qué hace y de cómo lo has probado (sistema, navegador, pasos).
- Respeta el estilo del archivo que tocas. No reformatees lo que no cambias.
- Di con claridad lo que no has podido probar.
- Cambios de interfaz: una captura en escritorio y en ancho de móvil (360 px), con tema de día y de noche.
- **Eres el autor de lo que envías y respondes de ello.** No añadas líneas de atribución de herramientas o asistentes
  (`Co-authored-by`, «Generated with…» y parecidas) a los commits ni a las descripciones.
- Los bancos de pruebas automáticos aún no están publicados. Hasta entonces, los pasa el equipo antes de fusionar.

## La licencia de lo que aportas

<!-- licencia:licencia:inicio -->
Bytgon tiene licencia Apache 2.0. Al enviar una contribución aceptas que se publique con esa misma licencia (apartado 5 de la
licencia: lo que entra lleva la licencia de lo que sale). No hay ningún acuerdo que firmar. Envía solo trabajo que sea tuyo o que
tengas derecho a enviar en esas condiciones, y di de dónde sale y con qué licencia cualquier cosa de un tercero.
<!-- licencia:licencia:fin -->

## Conducta

Sé amable y presupón buena fe: [`CODE_OF_CONDUCT.es.md`](CODE_OF_CONDUCT.es.md).

Gracias. 💛
