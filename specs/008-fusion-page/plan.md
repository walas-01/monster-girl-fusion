# 008 — Plan de la página de fusión

**Estado:** lotes 1–4 implementados. La spec 010 sustituye las decisiones históricas sobre variación y estadísticas base de la herramienta de prueba. El usuario acepta el límite de recuperación del apartado 4. Las comprobaciones pendientes de 006 y 007 siguen separadas.

## 1. Enfoque y archivos

Se ampliará el dominio existente de monstruos y se añadirá una página real de Fusión, sin implementar huevos ni migrar el endpoint existente de colección.

### Backend

- `backend/src/routes/monsters.ts`, `controllers/monsters.ts` y `services/monsters.ts`: nuevo endpoint de fusión, validación HTTP, consultas y transacción del dominio.
- `backend/src/session-middleware.ts` y `routes/auth.ts`: compartir las comprobaciones actuales de origen, caducidad y CSRF para la nueva escritura. Hoy la protección está definida dentro de `routes/auth.ts` y no puede reutilizarse desde monstruos; mover solo esa validación común al archivo de middleware existente evita copiarla o crear otra capa. Conservar exactamente el comportamiento y las respuestas actuales de autenticación y ejecutar sus regresiones. La validación de los dos campos del cuerpo permanece en el dominio de monstruos; compartir únicamente lo que realmente se necesita.
- La creación reutilizable del ejemplar será una función en `services/monsters.ts`: recibe la especie y el dueño, genera ID, estadísticas y fecha, e inserta el ejemplar usando la conexión prestada. No abre conexión ni confirma una transacción propia: el servicio de fusión la llama **dentro** de su transacción y una futura incubación podrá hacer lo mismo. Un archivo adicional no se justifica mientras la lógica siga siendo manejable en el dominio existente.
- La spec 010 actualiza el comando de prueba `grant-test-monsters.mjs` para utilizar la misma creación y variación que fusión. La futura incubación deberá llamar a la creación compartida al implementarse.

### Frontend

- `frontend/src/pages/Fusion.tsx`: página real, selección, solicitud, estados y modal. Nuevo archivo porque es una página distinta; la alternativa de incorporarla a Home mezclaría dos pantallas y flujos independientes.
- `frontend/src/App.tsx` y `GameLayout.tsx`: añadir ruta autenticada `/fusion`, activar la navegación y conservar barra superior compartida. Adaptar la actualización del resumen/contador tras la fusión mediante la coordinación más pequeña entre el layout y su página hija; no añadir estado global. Tener en cuenta que `App.tsx` vuelve a comprobar sesión al cambiar de ubicación y puede desmontar el layout.
- `frontend/src/components/MonsterInfo.tsx`: extraer del detalle existente la presentación compartida de imagen, nombre, tier, tipo y estadísticas para usarla en detalles y modal. Un componente separado está justificado por la reutilización solicitada; mantener cálculos de presentación, `MonsterImage` y estilos existentes.
- `frontend/src/components/ListSection.tsx`: componente solicitado para cabecera y contenido, con texto, icono opcional, ordenación opcional y borde/fondo opcionales del contenido. Recibe controles y contenido reales de cada página; no contiene la colección ni reglas de selección. Reutilizar en Home, secciones de recetas de detalles y Fusión sin crear una capa de configuración extra.
- `frontend/src/api.ts` e `i18n.ts`: petición concreta y validación de respuesta, con textos en inglés/español. Añadir o ampliar pruebas existentes, sin introducir dependencias salvo aprobación posterior.

## 2. Contrato propuesto y seguridad

Nueva consulta de escritura, sin cambiar los contratos existentes:

```http
POST /api/monsters/fusions
Content-Type: application/json
X-CSRF-Token: <token de sesión>

{ "firstMonsterId": "uuid", "secondMonsterId": "uuid" }
```

El frontend obtiene el token mediante el flujo ya existente y envía ambos IDs, nunca el ID del dueño. La ruta aplica sesión, origen exacto permitido, CSRF y límite de cuerpo como en autenticación; valida un objeto con exactamente ambos IDs válidos y distintos antes de ejecutar la operación. Mantener errores seguros y `Cache-Control: no-store`, incluyendo errores de parseo, autenticación y autorización. El middleware compartido debe seguir rechazando solicitudes antes de modificar datos y no cambiar los contratos de login existentes.

Respuesta propuesta para un resultado confirmado:

```json
{ "outcome": "success", "monster": { "id": "uuid", "speciesId": "species", "nameEn": "Name", "nameEs": "Nombre", "tier": 1, "type": "fur", "imagePath": "/monsters/example.png", "maxHp": 40, "atk": 12, "spd": 8, "aim": 5 } }
```

Para pareja válida de ejemplares propios pero sin receta: `200` con `{ "outcome": "no_recipe" }`, sin escrituras. Propuesta de errores: `400` para entrada incorrecta o misma especie; `401` para sesión no válida; `403` para origen/CSRF; `404` genérico para ejemplar ausente o ajeno; `500` seguro para fallo inesperado. El detalle exacto de error no debe revelar datos de otros jugadores. La respuesta de éxito contiene los datos persistidos, no valores calculados por el navegador.

## 3. Transacción y creación

En una transacción de escritura SQLite inmediata:

1. Buscar los dos ejemplares mediante sus IDs y el usuario de sesión; rechazar si falta alguno o tienen la misma especie.
2. Buscar la pareja de especies en cualquier orden, respetando el orden binario usado al guardar recetas. Si no existe, terminar sin modificaciones.
3. Generar independientemente HP, ATK y SPD entre los enteros de ±10 % de su base, y AIM entre los enteros no negativos de ±1 de su base, conforme a la spec 010 que sustituye las reglas anteriores. Si una base extrema excede los límites, fallar sin guardar cambios. Crear UUID, fecha actual y cansancio `0`.
4. Eliminar ambos ejemplares por ID y dueño y crear el resultado en la misma transacción; comprobar que ambas eliminaciones afecten exactamente una fila. La secuencia exacta puede ajustarse dentro de la transacción sin alterar la atomicidad.
5. Leer los datos finales y confirmar. Ante cualquier fallo se revierte todo. No modificar recursos, especies, recetas ni marcas de iniciales.

Las pruebas controlarán los valores aleatorios en el servicio para comprobar límites y redondeo sin pruebas probabilísticas frágiles. Probar concurrencia y repetición de los mismos padres: tras un éxito, la segunda petición no puede consumirlos ni producir otro resultado. La unicidad proviene de comprobar y consumir instancias concretas dentro de la transacción, no de una garantía general de idempotencia para operaciones distintas.

## 4. Interfaz y recuperación

- Selección: mantener dos posiciones por ID de instancia y un indicador de qué posición reemplazar a continuación. Tocar la instancia seleccionada la deselecciona; otro ejemplar de la misma especie no se selecciona. Al rellenar una posición vacía, llenarla antes de reemplazar otra; cuando ambas estén llenas, continuar la alternancia desde la siguiente posición de reemplazo. Cubrir estas secuencias y la ordenación con pruebas.
- Botón y tarjeta se iluminan solo con dos selecciones. Durante la mutación se bloquea una segunda solicitud y el cambio de selección. Los estados vacío, carga y error no inventan monstruos. Los usuarios cansados no se bloquean.
- En éxito, mostrar modal con `MonsterInfo` y limpiar selección. En ausencia de receta, mostrar modal de mensaje y conservarla. La apertura, foco, cierre con Volver y retorno del foco se prueban con teclado y tamaños móviles/escritorio. No añadir filtro ni estrellas.
- Tras éxito, volver a consultar colección y resumen; mantener bloqueada una nueva fusión hasta que ambas lecturas se completen. Si una falla, mostrar error y permitir reintentar **solo las lecturas**. No mostrar datos viejos como confirmados.
- Si el servidor devuelve una respuesta concluyente de validación o `no_recipe`, tratarla según su resultado. Si se pierde la respuesta, llega un error de servidor o una respuesta de éxito inválida, mostrar resultado incierto, limpiar selección y recuperar colección/resumen sin reenviar la mutación. Si una recarga falla, mantener bloqueada la fusión y ofrecer reintento de las lecturas.

**Límite importante de respuesta perdida:** una lectura posterior no demuestra de forma absoluta que una petición perdida haya terminado: podría llegar o completarse después de la lectura. La transacción impide consumir dos veces los mismos ejemplares, pero sin registro persistente de operación no permite reconstruir con certeza el resultado concreto ni garantizar que la primera recarga sea posterior al commit. Para una garantía fuerte haría falta diseñar y aprobar un mecanismo persistente de identificación/consulta de operaciones, con cambio de esquema; no está incluido ni se implementará sin aprobación. Este plan propone la recuperación sencilla anterior y documentar el límite, no afirmar confirmación que no existe.

## 5. Lotes y pruebas

- [x] **Lote 1 — Protección y fusión backend:** implementados endpoint, protección compartida, creación reutilizable y transacción. Pruebas HTTP con sesiones y SQLite desechables: entrada/CSRF/origen/caducidad, dos usuarios, propiedad, misma instancia/especie, pareja invertida, cansancio, ausencia de receta, aleatoriedad controlada y límites, fallos de ambos borrados e inserción con rollback, repetición y dos peticiones concurrentes. Typecheck/build correctos; suite backend 350 correctas y 2 omitidas en Windows, incluidas regresiones de autenticación y herramienta de prueba. La prueba de concurrencia usa el servidor y conexión de la fixture; no certifica múltiples procesos ni despliegue. No se usaron bases reales ni se modificó frontend.
- [x] **Lote 2 — Componentes compartidos:** extraído `MonsterInfo` y creado `ListSection`; integrados en Home y detalles respetando los estilos presentes del usuario. Build/typecheck/lint y 55 pruebas del frontend correctos. Navegador con datos simulados: estado vacío de panel y colección, ordenación, recetas, estadísticas, detalle móvil a 360 px y escritorio a 1024 px, y desplazamiento de lista larga. La comprobación visual es interactiva, no una prueba automatizada persistente; no se probaron lector de pantalla ni dispositivo táctil físico. Fusión todavía no tiene página y usará los componentes en lotes posteriores.
- [x] **Lote 3 — Página y navegación:** `pages/Fusion.tsx`, ruta autenticada, navegación, colección, selección alternante, duplicados, ordenación y dos posiciones. El botón se ilumina con dos selecciones, pero permanece desactivado con aviso de que aún no ejecuta fusiones hasta el lote 4. Build/typecheck/lint y 55 pruebas del frontend correctos. Navegador con respuestas simuladas: navegación, selección, tercer/cuarto reemplazo, deselección, rechazo de misma especie, orden, error/reintento, vacío, teclado, sesión anónima y móvil/escritorio. La revisión es interactiva, sin pruebas de interfaz persistentes; cambio de cuenta con respuestas demoradas, lector de pantalla y dispositivo táctil físico no se verificaron. No se ejecutaron fusiones ni se utilizó una base real.
- [x] **Lote 4 — Mutación, modal e integración:** POST protegido, modal, recarga de colección y resumen, errores y recuperación sin reenvío automático. Prueba real navegador/Vite/backend con sesión y SQLite desechables: éxito, datos del resultado, consumo de padres y contador. Navegador con respuestas simuladas: ausencia de receta, respuesta perdida, fallo y reintento de recarga, bloqueo durante solicitud, navegación, respuesta obsoleta tras cambio de cuenta, modal y cierre con Escape y retorno del foco. Frontend build/typecheck/lint y pruebas; backend `player.test.ts` correcto. No hay pruebas persistentes de interfaz ni se certificaron lector de pantalla o dispositivo táctil físico; la comparación visual completa con referencias sigue pendiente. Se mantiene el límite de respuesta perdida del apartado 4.

## 6. Despliegue

- **Variables y secretos:** no se añaden variables ni secretos; se reutilizan configuración de sesión, origen y CSRF existentes.
- **Almacenamiento:** escritura transaccional sobre la SQLite persistente existente; no se propone migración ni tablas nuevas. El mecanismo fuerte de seguimiento de operaciones requeriría aprobación separada.
- **Servicios y puertos:** sin servicios ni puertos nuevos; usar peticiones relativas `/api` y proxy de desarrollo actual.
- **Build y arranque:** sin dependencias nuevas ni carga automática de catálogo; verificar compilación y suites existentes. No modificar el comando de entrega de prueba ni migraciones.
- **Linux ARM64:** no se incorporan módulos nativos nuevos; la dependencia SQLite existente sigue requiriendo verificación en destino.
- **Proxy, HTTPS y cookies:** preservar proxy de confianza limitada, cookies y comprobación de origen; prueba local no certifica HTTPS desplegado.
- **Docker/producción:** sin cambios de Docker, Compose, Caddy ni cloud. No usar bases o credenciales reales en pruebas automáticas.

## 7. Aprobación

Aprobar este plan autoriza el nuevo endpoint y los cambios indicados, no cambios incompatibles en contratos existentes, migraciones, huevos ni infraestructura. El usuario ha aceptado el límite de recuperación descrito en el apartado 4.
