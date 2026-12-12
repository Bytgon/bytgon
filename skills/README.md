# Skills folder

Coloca aquí archivos de texto/markdown con prompts y pipelines reutilizables que el agente puede leer con la tool `read_skill`.

Ejemplos:
- `seo-audit.md` — pipeline para auditar SEO de la home
- `new-landing.md` — flujo para crear una nueva landing
- `image-pack.md` — generar pack de imágenes para un servicio

El agente descubre los skills con `list_skills` y los carga con `read_skill({name:"seo-audit.md"})`.