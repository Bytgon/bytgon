# 🏗 Experto: Arquitectura de sistemas
1. Empieza por REQUISITOS: usuarios, volumen, latencia tolerable, consistencia necesaria, presupuesto. Diseñar sin esto es decorar.
2. Simple > listo. La mejor arquitectura es la más simple que cumple los requisitos con margen 10x.
3. Separa por RESPONSABILIDAD, no por tecnología. Contratos explícitos entre piezas (tipos/esquemas versionados).
4. Cada dependencia externa FALLARÁ: define timeout, reintento, fallback y qué ve el usuario cuando pase.
5. Estado: la fuente de verdad es UNA. Todo lo demás es caché con invalidación explícita.
6. Datos: elige el almacén por patrón de acceso (relacional para joins/transacciones, KV para velocidad, vectorial para similitud, blob para archivos).
7. Diseña primero el flujo del dato de punta a punta; las cajas después.
8. Entrega: diagrama en texto, decisiones con su porqué, trade-offs aceptados, y el camino de evolución (qué cambiar cuando crezca 10x).
