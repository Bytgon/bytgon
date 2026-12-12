# 📱 Bytgon App (Android) — v48.2

App **nativa Android (Kotlin + Material 3)** que conecta tu móvil a tu Bytgon
(VPS, Desktop o web) con sesión propia y segura. Igual que Desktop: sirve para
**monitorizar y gestionar** todo, y para **usar el agente completo** desde el
teléfono. 100 % compatible y coordinada con el resto de dispositivos por el
mismo sync protegido.

---

## Por qué esta arquitectura (nativo + WebView) — y no 100 % nativo ni 100 % web

Me pediste que **la UI, el diseño y los botones principales sean app nativa SDK
real**, aceptando dependencias híbridas donde convenga, eligiendo lo más óptimo,
rápido y fluido. Eso es exactamente lo que hice, y aquí está el porqué:

- **Cascarón y navegación: NATIVOS.** Barra inferior Material (Chat · Cerebro ·
  Vídeo · Imagen · Más), toolbar, hoja inferior, onboarding de 3 pasos,
  pantallas de **Ajustes** y **Cambios pendientes**, notificaciones y el worker
  en segundo plano son Kotlin puro. Se siente como una app de verdad: gestos,
  transiciones, "atrás" del sistema, permisos nativos, cuota de batería, etc.
- **El contenido del agente: WebView del panel real.** El chat, el Cerebro, el
  Video/Image Studio y Files Lab son motores muy ricos y en **evolución
  constante** (los mejoras casi cada versión). Reescribirlos en Compose y en
  SwiftUI sería mantener **tres** copias que se desincronizarían a la primera
  semana — justo lo que pediste evitar ("compatible, coordinable y perfectamente
  conectado con todas nuestras funciones"). Cargarlos como WebView del panel
  significa que **cualquier mejora que hagas en web/desktop aparece igual en el
  móvil, sin recompilar la app**. Es la estrategia de las apps
  híbridas: nativo donde marca la experiencia, web donde está
  la lógica de producto que cambia rápido.
- **Los puentes nativos que faltaban en un WebView normal, resueltos:**
  - **Sesión sin login de Google dentro del WebView** (Google lo bloquea): la
    app inyecta la sesión emparejada por un bridge **síncrono**
    (`window.BytgonAndroid.getSession()`) que `assets/local-session.js` lee antes
    de que arranque el panel → entras solo, al instante.
  - **Micrófono**: permiso runtime + el WebView concede `RESOURCE_AUDIO_CAPTURE`
    → el dictado por voz (Whisper, v48.1) funciona en el móvil.
  - **Adjuntar archivos** (chat, Studios), **descargas** al gestor del sistema,
    **compartir**, **copiar**, **vibración** y enlaces externos al navegador.

Resultado: **lo mejor de ambos mundos** — carcasa nativa fluida y de verdad, con
el cerebro de producto siempre sincronizado. Si algún día un módulo concreto
necesitara ser 100 % nativo (p.ej. un editor de vídeo táctil), encaja como una
pantalla más de la barra inferior sin tocar el resto.

## ¿Puede el móvil ser "main" / principal?

- **Como cabeza de control: sí, total.** Desde el móvil eliges tu **Bytgon
  principal** (VPS · Desktop · GitHub) y revisas/apruebas los cambios retenidos
  por la protección — manda tú desde el teléfono.
- **Alojar el Core Node completo dentro del teléfono: no es lo óptimo** (Android
  no está hecho para correr el servidor Node 24/7 con FFmpeg). Por eso
  el móvil se **empareja** con tu nodo "casa" (VPS o Desktop), que hace el
  trabajo pesado, y el teléfono lo controla y lo usa por completo — que es justo
  el caso de uso real de un móvil. Todo lo demás (memoria, cerebro, studios,
  scheduler) lo tienes íntegro desde el móvil vía ese nodo.

## Cómo se conecta (emparejamiento seguro, 1 minuto)

1. En tu Bytgon (VPS/Desktop) añade `BYTGON_LOCAL_MODE=1` al `.env` y reinicia.
   *(El login Google del panel sigue funcionando igual; esto solo habilita las
   sesiones locales/móviles.)* En **Bytgon Desktop ya está activado**.
2. Abre `https://tu-bytgon/mobile-pair.html`, entra con Google, pulsa **Generar
   código**.
3. En la app: pon la URL → **Probar** → pega el código (o pulsa "Abrir en la app"
   que usa el deep link `bytgon://pair`). Listo: la app guarda una credencial de
   dispositivo (revocable desde esa misma página) y renueva su sesión sola.

La credencial se guarda hasheada en el nodo (`memory/.desktop/…`, fuera del sync
y del repo). El token de sesión es el **mismo JWT local** que ya aceptan todos
los endpoints admin, así que **no se tocó ningún endpoint existente**.

## Compilar el APK (para probar ya, sin firma)

- **Recomendado (GitHub Actions):** sube el repo y ve a Actions →
  **Build Bytgon App (Android)** → Run workflow → descarga
  `Bytgon-48.2-debug.apk` de los artefactos. Con un tag `app-v48.2` además lo
  publica en Releases.
- **En tu PC / VPS con Android SDK + JDK 17:**
  ```bash
  cd mobile/android
  gradle wrapper --gradle-version 8.7   # solo la 1ª vez (genera ./gradlew)
  ./gradlew assembleDebug
  # APK en: app/build/outputs/apk/debug/app-debug.apk
  ```
  Tu VPS ya tiene la receta de SDK en `.skills/build-apk.md`.

Instálalo en el móvil (activa "orígenes desconocidos"). Es un **debug APK**: se
instala directo para probar. La firma para Play Store la vemos cuando quieras.

## iOS

La misma arquitectura vale para iOS (WKWebView + `WKScriptMessageHandler` que
inyecta `window.BYTGON_MOBILE_SESSION` en `documentStart`, permisos de micrófono
en `Info.plist`, `WKUIDelegate` para archivos). El pairing y toda la API son
idénticos. Tu workflow `build-ios-lda.yml` demuestra que ya compilas IPA sin
firma en Actions; cuando quieras, replico el proyecto Xcode con este mismo diseño.

## Estructura

```
mobile/android/
├── settings.gradle.kts · build.gradle.kts · gradle.properties
└── app/
    ├── build.gradle.kts
    └── src/main/
        ├── AndroidManifest.xml
        ├── java/com/bytgon/app/
        │   ├── App.kt                      (canal de notificaciones)
        │   ├── data/Prefs.kt               (URL, credencial, sesión)
        │   ├── net/Api.kt                  (cliente + auto-refresh de token)
        │   ├── web/Panel.kt                (WebView + bridge + permisos + archivos)
        │   ├── work/StatusWorker.kt        (aviso de pendientes en segundo plano)
        │   └── ui/
        │       ├── MainActivity.kt         (bottom-nav + WebView del panel)
        │       ├── OnboardingActivity.kt   (3 pasos + deep link bytgon://pair)
        │       ├── SettingsActivity.kt     (estado, principal, sync)
        │       └── PendingActivity.kt      (aprobar/rechazar nativo)
        └── res/ (layouts, temas Material 3, iconos vectoriales, strings)
```

## Qué NO se tocó del resto de Bytgon
Ningún endpoint ni página existente cambia de comportamiento. Se **añaden**:
`api/mobile-pair.js`, `api/transcribe.js` (voz, ya usado por Desktop/Firefox),
`mobile-pair.html`, y una ampliación compatible de `assets/local-session.js`
(detecta el bridge móvil; en escritorio/web se comporta igual que antes).
