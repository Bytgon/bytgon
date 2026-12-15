# Las direcciones de tu Bytgon

Un Bytgon en un servidor recibe todo lo que llegue a su IP, se pida con el nombre que se pida. Desde la versión 272 **solo enseña
sus páginas y solo deja entrar por los nombres que conoce**. A cualquier otro nombre que alguien haga apuntar a tu servidor le
contesta con una página que dice que esa dirección no está dada de alta.

## Qué nombres conoce

- **Aquellos por los que entras tú.** Cuando llegas con tu pase (el aparato ya tiene acceso), el nombre por el que llegas queda
  apuntado. Sin plazo y sin hacer nada.
- **Los que añades a mano**: Pase de casa → Direcciones, o la consola.
- **Los de tu servidor**: los dominios asignados en el Instalador (Dominio y HTTPS), los nombres que tu nginx atiende con nombre
  propio, los que tienen certificado de Let's Encrypt, los sitios de tu Blog y de tu Analytics, y lo que digan `BYTGON_PUBLIC_URL`
  y `BYTGON_DIRECCIONES` (lista separada por comas; `*.midominio.com` vale por todos sus subdominios).

De cada nombre conocido valen también sus subdominios, y si se conoce `www.midominio.com` también `midominio.com`.

**Se atiende siempre**, sin dar nada de alta: la IP del servidor, `localhost`, los nombres de tu propia red (sin punto, `.local`,
`.lan`, `.internal`…) y las peticiones sin nombre.

## Qué se le niega a un nombre desconocido

Las páginas (todo lo que no es `/api/` ni `/assets/`) y las dos rutas por las que se entra (`/api/owner`, `/api/entrar`). El resto
de la API y los recursos siguen respondiendo: los usan tu blog, tu analítica y otras webs tuyas, que llegan con su propio nombre.

## Cuándo empieza a exigirlo

Siete días después de la primera vez que te ve entrar con tu pase, tras instalar o actualizar. Hasta entonces atiende cualquier
nombre, como antes, y va apuntando por cuáles entras. Si nunca te ve, no cierra.

En **Pase de casa → Direcciones** ves en qué punto está, qué conoce y qué otros nombres han llegado; puedes cerrar ya («Atender
ya solo estas») o volver a abrir el plazo unos días («Volver a aprender unos días»).

## Estrenar un dominio

1. Apunta su DNS a tu servidor.
2. Dalo de alta, por el camino que prefieras:
   - **Instalador → Dominio y HTTPS → Añadir** (en un servidor es lo mejor: además le pone su certificado);
   - **Pase de casa → Direcciones → Añadir una dirección**;
   - en el servidor, desde la carpeta de tu Bytgon: `node scripts/direcciones.mjs --anadir midominio.com`.
3. Entra por él.

Si entras por un dominio sin darlo de alta verás la página «Esta dirección no está dada de alta aquí». No has perdido nada: entra
por tu dirección de siempre, o por la IP del servidor, y añádelo.

## Desde la consola

```bash
node scripts/direcciones.mjs                     # qué conoce, qué ha llegado y desde cuándo lo exige
node scripts/direcciones.mjs --anadir midominio.com
node scripts/direcciones.mjs --quitar midominio.com
node scripts/direcciones.mjs --cerrar            # exigirlo ya
node scripts/direcciones.mjs --aprender 3        # atender cualquier nombre tres días (de 1 a 30; sin número, 7)
```

No hace falta reiniciar: el Bytgon en marcha lee el cambio en un par de segundos. En un Bytgon que vive en un contenedor:
`docker exec bytgon-<nombre> node scripts/direcciones.mjs …`

## Apagarlo

`BYTGON_DIRECCIONES_OFF=1` en el `.env` de la instalación y reiniciar: vuelve a atender cualquier nombre que apunte al servidor.

## Dónde se guarda

En `.bytgon-sync/direcciones.json`, dentro de la instalación. Es de cada casa: no viaja en semillas ni en actualizaciones.
