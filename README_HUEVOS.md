# Elige tu huevo

Un Bytgon recién instalado no tiene avatar: enseña **un huevo**. Hay cuatro, uno por elemento, y vienen con Bytgon
(`assets/avatar/huevos/`):

| Huevo | De él nace |
|---|---|
| **Agua** · el azul de Bytgon | un dragón azul cobalto con motas de oro y el vientre amarillo dorado |
| **Fuego** · con una llama en la cola | un dragón naranja y bonachón, sin cuernos, con una llamita en la cabeza y otra en la cola |
| **Tierra** · bosque y naturaleza | un dragón verde musgo con cuernos de madera y hojas |
| **Viento** · huracán de cristal | un dragón de cristal con corrientes de viento dentro |

## Cómo se elige

- **Al instalar:** `--huevo fuego` (o el que elijas en la web de Bytgon antes de copiar la línea de instalación). El instalador lo
  apunta en tu `.env` como `BYTGON_HUEVO`. Sin nada, es el de agua.
- **Después:** en **Avatar Lab → «Elige tu huevo»**. Tocar un huevo lo elige: es el que se ve en tu panel y en tu Inicio mientras no
  tengas avatar. Lo que elijas ahí manda sobre el `.env`.

## Eclosionar

Cuando quieras, pulsa **«Eclosionar este huevo · gratis»**. Las tres poses de ese dragón (en calma, pensando y durmiendo) pasan a ser
tu avatar, versión 1.

- **No cuesta nada.** No se pinta con ningún modelo, no se llama a ningún servicio y nada sale de tu equipo: las imágenes ya están en
  tu instalación.
- La descripción del dragón se escribe en tu ficha **sin darla por buena**: el laboratorio te pregunta «¿es correcto?» y la cambias
  cuando quieras. Si ya habías escrito cómo es tu avatar, no se toca.
- A partir de ahí es tuyo: ponle tus propias imágenes o vídeos en «Poses», cámbiale la descripción en «Identidad» o hazlo evolucionar
  en «Evolución» (eso sí usa un pintor, y te dice el precio antes).

## Cambiar de huevo cuando quieras

¿Te equivocaste de huevo? ¿Tu dragón es el de una versión anterior de Bytgon y quieres el de ahora? En **Avatar Lab → «Mi avatar» →
tarjeta «Huevo» → «Cambiar de huevo»** (o en el menú **«⋯» → «Cambiar de huevo»**) vuelves a ver los cuatro huevos y eliges uno:
otro, o **el mismo otra vez** para que salga con las imágenes que trae tu Bytgon hoy.

- Antes de hacer nada te cuenta qué va a pasar, y no hace nada hasta que aceptas.
- Se crea una **versión nueva** de tu avatar con las tres poses de ese dragón, y pasa a ser la actual. **La de ahora no se borra**:
  sigue en «Evolución → Línea evolutiva» y vuelves a ella con «Volver a esta». Los vídeos que tuvieras en las poses se quedan en su versión.
- **Es gratis**: no se pinta nada ni sale nada de tu equipo.
- **Tu ficha no se pisa.** Si la descripción la escribiste tú, se queda como está y la del huevo te espera en «Identidad», como
  propuesta (la aceptas solo si quieres). Si era la de un huevo de fábrica tal cual —nadie la había tocado— pasa a ser la del huevo
  nuevo, otra vez sin darla por buena. Con la ficha bloqueada («que el agente solo proponga»), todo queda como propuesta.
- Con una evolución en vista previa (o pintándose) no se puede: adóptala o descártala antes.
- Si tu panel sigue en un modo de imagen del laboratorio clásico (tus fotos, o «sin arte»), las imágenes del dragón nuevo quedan
  fijadas en su versión para que se vean; tus fotos y tu modo no se tocan.

## Quien ya tiene avatar

No cambia nada si no lo pides: no ve la tarjeta «Elige tu huevo», su avatar sigue siendo el suyo y eclosionar contesta que ya tiene
avatar (no se puede pisar). Lo único nuevo es la entrada «Cambiar de huevo», que no hace nada hasta que la usas.

## En inglés

Con la interfaz en inglés, la tarjeta «Elige tu huevo» sale en inglés y la descripción que se escribe en tu ficha al eclosionar
también. El nombre de cada huevo, su resumen y su ficha vienen en los dos idiomas en `huevos.json` (bloque `en` de cada huevo); las
imágenes son las mismas. Si cambias de idioma después, la ficha que ya se escribió no se toca: es tuya y la editas en «Identidad».

## Para quien toca el código

| Pieza | Qué hace |
|---|---|
| `assets/avatar/huevos/huevos.json` | El catálogo: nombre, título y lema de cada huevo, la ficha (descripción, paleta, rasgos) y sus colores; y los mismos textos en inglés en el bloque `en` de cada huevo. |
| `assets/avatar/huevos/<id>/{huevo,base,thinking,sleeping}.webp` | Las imágenes (768 px, con transparencia). |
| `lib/hv-huevos.js` | `catalogo(lang)`, `elegido()`, `elegir(id)`, `estado(lang)`, `eclosionar({ id, lang })`, `cambiar({ id, lang, confirm })` (v260: versión nueva con avatar ya puesto). El identificador es siempre uno de la lista fija; `lang` es `es` (si no se dice) o `en`. |
| `api/huevo.js` | `GET` = estado · `POST { action: "elegir" \| "eclosionar", id }` · `POST { action: "cambiar", id, confirm: true }` (sin `confirm`, 409 con el plan y sin cambiar nada). Sesión del dueño; cambios solo por POST con JSON. Idioma: `lang` (`es` \| `en`) en la dirección o en el cuerpo; si no viene, el de la interfaz de quien llama. |
| `api/asset.js` | «El huevo de la casa»: la dirección de siempre (`…/memory/avatars/bytgon_sphere.png`) entrega el huevo elegido cuando la instalación no tiene un huevo propio en su disco (cabecera `X-Bytgon-Huevo`). |
| `assets/avatar/huevos.js` | La tarjeta «Elige tu huevo» (sin avatar) y «Cambiar de huevo» (con avatar: tarjeta «Huevo» y diálogo; `window.BytgonHuevos.cambiar()`). |
| `scripts/hv-test.mjs` · `scripts/hv-test-chrome.mjs` | Los bancos (biblioteca, API y la tarjeta en Chrome). Aún no viajan en la semilla pública. |

Para añadir un huevo: su carpeta con las cuatro imágenes, su entrada en `huevos.json` (con su bloque `en`) y su identificador en `HUEVOS` (`lib/hv-huevos.js`).
Un huevo al que le falte una imagen no se ofrece.
