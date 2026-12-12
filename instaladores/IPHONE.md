# Bytgon en el iPhone y el iPad

**En un iPhone no se puede instalar Bytgon.** Bytgon es un servidor (necesita Node.js y un proceso que se quede en marcha) y iOS
no deja ejecutar eso: ni hay Node para iOS que sirva, ni el sistema permite procesos en segundo plano de ese tipo. No es una
limitación de Bytgon, y no hay truco que la salte.

Lo que sí se puede — y funciona bien — es **usar desde el iPhone un Bytgon que vive en otro sitio**, como si fuera una app.

## 1 · Elige dónde vive tu Bytgon

| Dónde | Cuándo funciona | Cómo |
|---|---|---|
| **Tu ordenador** (Windows, Mac o Linux) | Mientras el ordenador esté encendido y el iPhone en la misma wifi | Instálalo en el ordenador y ábrelo a tu red: `bytgon red abrir` |
| **Tu servidor (VPS)** con un dominio | Siempre y desde cualquier sitio, con HTTPS | `curl -fsSL https://bytgon.com/instalar.sh \| sudo bash` y apunta tu dominio |

## 2 · Entra desde el iPhone

- **Con un código QR (lo más cómodo):** en tu Bytgon, abre **Pase de casa → Emparejar otro aparato**. Sale un código QR: apúntale
  con la cámara del iPhone y pulsa «Entrar». El código vale 3 minutos y un solo uso. Si la cámara no lo lee, debajo hay un código
  corto de 8 símbolos para escribirlo en `…/pase.html` → «Tengo un código de otro aparato».
- **O con tu correo:** abre en Safari la dirección de tu Bytgon seguida de `/pase.html` y entra con un código a tu correo, con tu
  contraseña o con Google.

Con el Bytgon de tu ordenador, la dirección es la de ese ordenador en tu red (te la dice `bytgon red abrir`; se parece a
`http://192.168.1.20:4000`). Con un servidor, es tu dominio.

## 3 · Ponlo en la pantalla de inicio

En Safari: botón **Compartir** → **Añadir a pantalla de inicio**. Queda con su icono, se abre a pantalla completa y sin barras,
como una app. (En el iPad, igual.)

## Lo que conviene saber

- **El micrófono, la llamada y los avisos necesitan HTTPS.** Safari solo da micrófono a páginas seguras. Con un servidor y dominio
  propio lo tienes (Bytgon pone el certificado solo). Con el Bytgon de tu ordenador por la wifi (`http://192.168…`) puedes escribir,
  ver y usar los estudios, pero **no dictar ni llamar**.
- **Si el ordenador se duerme, Bytgon se para.** Para que trabaje mientras no estás, usa un servidor.
- **Fuera de casa** el Bytgon de tu ordenador no se ve (está detrás de tu router, y así debe ser). Para usarlo desde cualquier
  sitio: un servidor.
- Todo esto está **diseñado y probado en un navegador de móvil simulado; aún no en un iPhone de verdad**. Si algo no va, cuéntanoslo
  por el chat de soporte de bytgon.com: nos ayudas a afinarlo.
