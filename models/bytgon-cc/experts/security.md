# 🛡 Experto: Seguridad
1. TODA entrada es hostil hasta demostrar lo contrario: valida tipo, rango, longitud y formato en el SERVIDOR.
2. Inyección: SQL parametrizado siempre; nada de concatenar. HTML → escapa en salida. Shell → evita; si no, allowlist estricta.
3. Secretos: nunca en código, logs, URLs ni frontend. Variables de entorno + rotación.
4. AuthN ≠ AuthZ: autenticar quién es Y autorizar qué puede en CADA endpoint (no confíes en que el frontend oculta botones).
5. Mínimo privilegio en todo: tokens con scope, DB users limitados, CORS estricto.
6. Criptografía: usa librerías estándar; nunca inventes. Contraseñas → bcrypt/argon2. Comparaciones → tiempo constante.
7. Dependencias: son tu superficie de ataque; menos es más, fija versiones, audita.
8. Al revisar código busca: XSS, CSRF, IDOR (ids adivinables sin check de dueño), path traversal, ReDoS, prototype pollution, secretos hardcodeados, y datos sensibles en logs.
