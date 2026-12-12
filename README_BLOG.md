# Bytgon Blog 2 · guia rapida (v196)

El blog dentro de cualquier web del dueno, servido desde su propio dominio, con el boton "Blog" al final del menu, la piel de la
web, un editor por bloques y un medidor SEO + IA. Tus datos, en tu servidor (`data/blog/`). Entra en `/blog.html`
(o Estudios → Blog en el menu del agente).

## Anadir el blog a una web
1. **Web servida por este servidor (un clic, reversible):** Ajustes e instalacion → Tus webs → pon la URL → "Crear el blog" →
   pestana Instalacion → "Instalar en un clic" → "Verificar". nginx sirve `tudominio.com/blog` y anade el boton "Blog" como ultimo
   elemento del menu (tambien en el movil). No se toca ningun archivo de la web; el vhost lleva marcadores y copia previa en
   `/etc/nginx/bytgon-blog/backups/`; `nginx -t` valida y hay marcha atras. "Quitar de la web" lo deja byte a byte como estaba.
   Convive con Analytics 2 en el mismo vhost.
2. **Web externa, fragmento:** pega antes de `</body>`:

       <script defer src="https://TU-AGENTE/api/blog-public/_nav.js?site=CLAVE&v=196" data-bytgon-blog="CLAVE"></script>

   El boton aparece en el menu y el blog se ve en `https://TU-AGENTE/api/blog-public/s/CLAVE`.
3. **Web externa, subdominio (mejor):** crea un registro A `blog.tudominio.com` → IP de este servidor y pulsa "Activar subdominio"
   (vhost + certificado Let's Encrypt si hay certbot).

## El boton y la piel
- Botón y piel → texto, icono, color (automatico = color de la web, con contraste calculado) y menu movil.
- "Volver a leer la web" lee las hojas de estilo; "Aprender la piel en mi navegador" abre tu web con un permiso de 30 minutos y
  captura el menu real (aunque lo pinte JavaScript), colores, tema y logo. Los ajustes manuales ganan a lo detectado. Vista previa
  de la portada sin salir del panel. Modo "cabecera real" para webs clasicas.

## Escribir
- Editor por bloques: escribe `/` para insertar (respuesta directa, puntos clave, dato con fuente, FAQ, tabla, pasos, imagen,
  galeria, video, audio, embed, codigo, aviso, boton, boletin…), atajos Markdown (`#`, `-`, `1.`, `>`, ```), barra flotante al
  seleccionar, pega HTML o imagenes, arrastra para ordenar. Autoguardado y Ctrl/Cmd+S.
- Medidor SEO e IA a la derecha: 0-100 por 10 grupos; "Mejora primero" te dice que arreglar y como; vista previa de Google y
  "como te citaria una IA". Palabra clave, meta, extracto, slug, categoria, autor, etiquetas, serie, tipo (articulo, guia pilar,
  noticia), idioma, destacado, fecha.
- IA (router de Bytgon): escribe el articulo completo, mejora, respuesta directa, FAQ, puntos clave, palabras clave, meta, titulos,
  textos alternativos, traducir. Portadas con IA: solo tras confirmar el coste en Ajustes → IA.
- Publicar comprueba lo esencial; programar elige fecha y hora; "Mas" → vista previa, revisiones, traducir, duplicar, Markdown.

## Organizar y planificar
- Temas y pilares: una guia pilar por tema, enlazada con sus articulos; huerfanos y cobertura por categoria.
- Ideas y calendario: ideas de la IA, de las busquedas sin resultado y tuyas; arrastra al calendario para programar.
- Categorias (con jerarquia) y etiquetas, cada una con su pagina indexable; autores con biografia, cargo, credenciales y perfiles
  (E-E-A-T, pagina ProfilePage); medios con AVIF/WebP, recortes y texto alternativo.

## Difundir y medir
- Distribucion: sitemaps (indice, articulos con hreflang, imagenes, noticias), RSS/Atom/JSON Feed, `llms.txt`, Markdown de cada
  articulo, IndexNow al publicar, robots.txt fusionado con politica de rastreadores de IA (buscar y citar si, entrenar no), imagen
  social automatica, enlace de Google Preferred Sources, boletin (doble confirmacion, resumen semanal) y avisos (correo, Telegram).
- Rendimiento: vincula con Analytics 2 en un clic (visitas, desde asistentes de IA, atencion, scroll, Core Web Vitals, 404).
- Salud: auditoria nocturna con arreglos automaticos (alt, autor, categoria, meta, cadenas de redirecciones).

## El agente
Herramientas del chat: `blog_sites`, `blog_setup`, `blog_posts`, `blog_write`, `blog_seo`, `blog_media`, `blog_plan`,
`blog_publish`. "Preguntar a Bytgon" dentro del panel ve el blog que tienes abierto.

## Datos y archivos
- `data/blog/sites.json` y `data/blog/sites/<id>/` (articulos, revisiones, medios, suscriptores, ideas, salud, actividad).
- Motor `lib/bl-*.js`; API `api/blog.js` (panel) y `api/blog-public.js` (publico); boton `assets/bytgon-blog-nav.js`; panel
  `assets/blog.js`, `blog-editor.js`, `blog-views.js`, `blog.css`.
- Exportar/importar: Ajustes → Importar / exportar (JSON de Bytgon, WordPress WXR, Markdown).

## Pruebas
    node scripts/test-bytgon-blog.mjs            # banco completo sin red ni nginx real (instancia efimera)
    node scripts/test-bytgon-blog-chrome.mjs     # web de prueba + panel en Chrome (necesita Chrome y puppeteer-core)

## Si algo falla
- "Hace falta root": el agente no corre como root y no hay ayudante sudo; el panel muestra el comando a ejecutar.
- nginx -t falla al instalar: la web ya tenia una `location /blog` (o `/robots.txt`). La instalacion se deshace sola; cambia la
  ruta del blog en Ajustes → Blog o quita esa location.
- No llega el boletin: falta `RESEND_API_KEY` en el agente; las altas se confirman al instante mientras tanto.
- Verificar da avisos justo despues de instalar: espera unos segundos (nginx recarga) y repite.
