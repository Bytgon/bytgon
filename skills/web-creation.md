# Skill: Creación de Webs y Landing Pages en el Repositorio

## Objetivo
Crear webs, landing pages o microsites completos (HTML+CSS+JS) y desplegarlos automáticamente en el repositorio de GitHub para que estén accesibles vía Vercel.

---

## Flujo de Trabajo (PASO A PASO)

### 1. CREAR EL ARCHIVO
Usa `write_file` para guardar un archivo `.html` en el repo. Ejemplo:
```
write_file path="mi-web.html" content="<html>...</html>"
```

**Convención de nombres:** usa kebab-case descriptivo. Ej: `landing-producto.html`, `landing-videojuego.html`, `promo-evento.html`.

### 2. ESTRUCTURA RECOMENDADA
Para webs rápidas, **TODO EN UN SOLO ARCHIVO HTML**:
```html
<!doctype html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Título</title>
  <meta name="description" content="...">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link href="https://fonts.googleapis.com/css2?family=..." rel="stylesheet">
  <style>/* TODO EL CSS AQUÍ */</style>
</head>
<body>
  <!-- TODO EL HTML AQUÍ -->
  <script>/* TODO EL JS AQUÍ */</script>
</body>
</html>
```

Para proyectos más complejos, crea una carpeta:
```
proyectos/mi-proyecto/
  ├── index.html
  ├── css/style.css
  ├── js/main.js
  └── assets/
```

### 3. DESPLIEGUE
- `write_file` hace commit automático a la rama `main`
- Vercel detecta el commit y despliega en **~30-60 segundos**
- La web está accesible en: `https://[tu-dominio]/nombre.html`

### 4. VERIFICACIÓN
Después de escribir, confirma con `read_file` en los primeros bytes para verificar que se guardó correctamente.

---

## Receta de Landing Page Premium (Modelo "Dragón Azul")

### CSS Base - Variables y Reset
```css
:root {
  --bg-deep: #020216;      /* fondo más oscuro */
  --bg-night: #0a0a2e;     /* fondo secundario */
  --primary: #4a7dff;      /* color principal */
  --glow: #00d4ff;         /* color de brillo/resalte */
  --gold: #f0c060;         /* color de acento */
  --text: #e8e8f0;         /* texto claro */
  --text-dim: #8899bb;     /* texto secundario */
  --ease-out-expo: cubic-bezier(0.16, 1, 0.3, 1);
}
```

### Técnicas de Animación

**1. Partículas con Canvas (fondo mágico)**
```js
const canvas = document.getElementById('particlesCanvas');
const ctx = canvas.getContext('2d');
// Crear 100-150 partículas con posición aleatoria
// Cada partícula: x, y, size, speedY (negativa = sube), speedX, opacity, hue, twinkle
// Animar con requestAnimationFrame
// Añadir efecto parallax al ratón (mouseX, mouseY)
```

**2. Reveal on Scroll**
```js
const io = new IntersectionObserver((entries) => {
  entries.forEach(e => {
    if(e.isIntersecting){
      e.target.classList.add('in');
      io.unobserve(e.target);
    }
  });
}, {threshold: 0.12});

document.querySelectorAll('.reveal').forEach(el => io.observe(el));
```

**3. Contadores Animados**
```js
// Usar IntersectionObserver + requestAnimationFrame
// Easing: 1 - Math.pow(1 - progress, 3) para efecto suave
// Duración: ~2000ms
```

**4. CSS Keyframes útiles**
- `fadeInUp`: de opacity:0 + translateY(30px) a visible
- `dragonFloat` / `float`: translateY cíclico con rotate sutil
- `pulseDot`: opacidad oscilante para dots "vivos"
- `scrollLine`: scaleY para línea de scroll indicator
- `runeSpin`: rotate 360° infinito para elementos circulares

### Navbar Glassmorphism
```css
.nav.scrolled {
  background: rgba(2,2,22,.88);
  backdrop-filter: blur(20px) saturate(180%);
  box-shadow: 0 2px 30px rgba(74,125,255,.15);
}
```

### Texto con Gradiente
```css
.gradient-text {
  background: linear-gradient(180deg, #fff, #00d4ff, #4a7dff);
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
  background-clip: text;
  filter: drop-shadow(0 0 60px rgba(0,212,255,.5));
}
```

### Tipografías Premium (Google Fonts)
- **Cinzel**: títulos épicos, serif, pesos 400-900
- **Playfair Display**: citas elegantes, itálica
- **Inter**: cuerpo de texto, sans-serif, limpia y moderna

### Paleta de Colores Mágica
| Variable | Hex | Uso |
|----------|-----|-----|
| --bg-deep | #020216 | Fondo principal |
| --bg-night | #0a0a2e | Fondos secundarios |
| --blue-magic | #4a7dff | Color principal |
| --blue-glow | #7aa2ff | Brillo secundario |
| --cyan-aura | #00d4ff | Acentos y brillos |
| --gold | #f0c060 | Detalles dorados |

---

## Tipos de Secciones (Componentes Reutilizables)

1. **Hero** - Título impactante, subtítulo, CTAs, partículas de fondo, silueta animada
2. **Sinopsis** - Grid 2 columnas (texto + visual)
3. **Stats** - Contadores animados con IntersectionObserver
4. **Personajes** - Cards con hover effect y avatar circular
5. **Galería** - Grid de escenarios con hover scale
6. **Tráiler** - Frame con botón play animado
7. **Newsletter CTA** - Formulario simple con input+botón
8. **Footer** - Logo con gradiente + copyright

---

## Responsive Design
Usar media queries con estos breakpoints:
- `@media(max-width:900px)` - Tablet: grids a 2 columnas, ocultar nav-links
- `@media(max-width:560px)` - Móvil: todo a 1 columna, CTAs full-width

---

## Reglas de Oro
1. ✅ **Siempre todo en un archivo** para webs simples (más rápido, menos puntos de fallo)
2. ✅ **Google Fonts con `<link>` + `font-display:swap`**, NO @import
3. ✅ **Meta tags completos**: title, description, theme-color, og:title, og:description
4. ✅ **CSS custom properties** en :root para consistencia de colores
5. ✅ **Animaciones con `prefers-reduced-motion`** para accesibilidad
6. ✅ **Scroll-behavior: smooth** en html
7. ✅ **Lazy loading** de imágenes y iframes
8. ✅ **Usar `write_file`** para guardar (hace commit + deploy automático)
9. ❌ **NO usar frameworks** (React, Vue, etc.) para landing pages simples
10. ❌ **NO dependencias externas** salvo Google Fonts
