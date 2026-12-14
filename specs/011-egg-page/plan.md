# 011 — Plan de huevos de monstruo

**Estado:** plan aprobado por el usuario; lotes 1–3 implementados. Lote 4 pendiente. La aprobación incluye la migración y el compromiso de integridad descritos abajo, la selección uniforme y el límite de recuperación propuesto. No se autoriza importar datos en la base real sin una solicitud específica.

## 1. Enfoque y archivos

- `backend/src/database/egg-catalog.json`: conservar el archivo completado por el usuario y las cuatro imágenes existentes. No sustituir ni regenerar su contenido. Validar cuatro tiers únicos 1–4, rutas locales y seis tiempos enteros positivos por tier; mostrar errores claros antes de escribir.
- `backend/src/database/migrations.ts`: añadir una migración nueva para `egg_types`, sin editar las dos migraciones existentes ni recrear o borrar huevos. La migración es un cambio de esquema que requiere aprobación explícita.
- `backend/src/database/import-egg-catalog.ts`: importación manual de las cuatro definiciones a la base indicada. Se necesita un script distinto porque el importador de monstruos exige otro JSON y reemplaza recetas; ampliarlo para dos catálogos mezclaría operaciones independientes. Alternativa más pequeña: guardar definiciones fijas en código, descartada porque el usuario quiere editarlas e importarlas. Validar antes de escribir, actualizar las cuatro en una transacción y cerrar la conexión; no borrar huevos ni especies. Reimportar cambia la imagen compartida y tiempos para huevos futuros, pero no las fechas de instancias existentes.
- `backend/src/database/grant-test-eggs.mjs`: comando local con `--database` y `--username`, análogo al de monstruos; no habrá POST de prueba. Necesita un archivo de entrada porque es un comando ejecutable distinto; la lógica de capacidad y creación permanece en el servicio de huevos para evitar duplicarla. Rechazar producción, base/usuario ausente y catálogo incompleto. En una transacción, entregar como máximo uno por tier en orden 1–4 hasta llenar la capacidad; informar cuántos se añadieron, incluido cero. Las herramientas de prueba no son una autorización para operar sobre la base real sin indicación del usuario.
- `backend/src/routes/eggs.ts`, `controllers/eggs.ts` y `services/eggs.ts`: archivos de dominio para inventario, validación HTTP y operaciones SQL/reglas respectivamente, siguiendo las capas existentes. Son necesarios porque hoy no hay rutas ni servicio de huevos; añadir todo a monstruos mezclaría dominios. Compartir `createMonster` ya existente; no crear repositorios, pools de especies ni capas de cliente adicionales.
- `backend/src/app.ts` y `server.ts`: registrar el router con la conexión y el middleware de sesión compartidos, preservando health, CSRF, origen y apagado. Mantener rutas, controladores y servicios sin mezclar objetos HTTP con transacciones.
- `frontend/src/pages/Eggs.tsx`: página real de huevos, tarjetas y modales específicos; un archivo nuevo está justificado porque es otra página, no un componente exclusivo de Home. Usar iconos y activos reales y `MonsterInfo` para el resultado, sin inventar arte. `App.tsx` y `GameLayout.tsx` añadirán ruta/navegación y coordinarán la actualización del resumen y los estados pendientes; `api.ts` e `i18n.ts` añadirán las peticiones concretas y textos en ambos idiomas.
- La coordinación de recuperación se ampliará en el layout existente, que ya mantiene el estado de fusión durante navegación. No crear estado global: es necesario mantener bloqueada una mutación en curso y no mostrar recursos o recuentos viejos como confirmados al cambiar de página. Revisar especialmente que `recovery.summary` de Fusión, hoy retenido en el layout, no sobrescriba un resumen más reciente tras una operación de huevos; preservar la recuperación de Fusión y la protección frente a cambio de cuenta.

## 2. Esquema y migración propuestos — aprobación requerida

Nueva tabla `egg_types`, sin modificar las columnas existentes de `eggs`:

| Campo | Tipo y restricción propuesta |
| --- | --- |
| `tier` | Entero, clave primaria, de 1 a 4. |
| `image_path` | Texto no vacío, ruta local, máximo 255 caracteres, igual al criterio de rutas del catálogo de monstruos. |
| `minutes_0` … `minutes_5` | Seis enteros positivos en minutos para los niveles de velocidad 0–5, con límites que permitan convertir a milisegundos y sumar al instante de adquisición sin superar los enteros seguros. |

Seis columnas mantienen las cuatro filas fáciles de inspeccionar y evitan otra tabla para 24 tiempos; el importador convierte el arreglo del JSON en esas columnas. La migración crea la tabla vacía sin insertar contenido inventado y conserva `eggs` tal como está. Las migraciones no leen JSON ni dependen de la máquina.

**Integridad y huevos preexistentes:** `eggs.tier` ya limita el tier a 1–4, pero hoy no tiene clave foránea hacia `egg_types`. Se propone **no reconstruir ni borrar `eggs` solo para añadirla**: el importador conserva los cuatro tipos, las nuevas escrituras verifican que el tipo existe en la misma transacción y las lecturas fallan claramente si falta una definición, sin ocultar ni eliminar huevos. Entre migración e importación, los tipos pueden faltar; las funciones de huevos deben informar catálogo no disponible y no crear ni consumir huevos. Esta alternativa no protege frente a modificaciones SQL manuales externas; reconstruir la tabla y exigir clave foránea daría una garantía adicional, pero requeriría decidir cómo migrar huevos existentes antes de que el catálogo esté cargado. Aprobar explícitamente este compromiso o elegir la alternativa antes de implementar.

Copiar `created_at` y `ready_at` existentes sin recalcular; una duración ya fijada no cambia con mejoras o importaciones posteriores. Antes de migrar cualquier base real, detener el backend, realizar y verificar una copia de seguridad; probar actualización y rollback sobre SQLite desechable que incluya huevos previos. No importar ni migrar la base del usuario por ejecutar las pruebas.

## 3. API propuesta — aprobación requerida

Todas las peticiones usan `/api`, sesión autenticada y dueño obtenido de ella. Las escrituras reutilizan origen permitido, CSRF, expiración y errores seguros actuales; respuestas `no-store`. No aceptar un ID de dueño suministrado por el cliente.

| Método | Ruta | Respuesta de éxito propuesta |
| --- | --- | --- |
| GET | `/api/eggs` | `{ "eggs": [{ "id", "tier", "imagePath", "createdAt", "readyAt" }], "capacity", "serverTime" }` |
| POST | `/api/eggs/:id/hatch` | `{ "monster": { ... } }`, con el ejemplar persistido y el mismo formato de monstruo ya usado por Fusión. |
| POST | `/api/eggs/:id/discard` | `{ "resources": { "crystals", "mushrooms", "souls" } }`, cantidades realmente otorgadas. |

El GET aporta un instante del servidor para calcular solo la presentación del tiempo y progreso; `createdAt` y `readyAt` fijados en el servidor evitan que una actualización de catálogo cambie la barra de un huevo existente. Al volver al primer plano se actualiza el reloj visual; el servidor siempre verifica el instante real en mutaciones. Usar UUID válidos, mensajes genéricos de no encontrado para instancia ausente o ajena, y no filtrar datos de otra cuenta.

Errores implementados: `400 INVALID_INPUT`; `401` sesión inválida; `403` origen/CSRF; `404 NOT_FOUND` para huevo ausente o ajeno; `409 EGG_NOT_READY` o `MONSTER_CAPACITY_FULL`; `503 CATALOG_UNAVAILABLE` o `NO_ELIGIBLE_SPECIES`; `500 INTERNAL_ERROR` seguro para fallos inesperados o integridad. Se conserva el formato `{ error: { code, message } }` y no se cambia `/api/player/summary` ni los contratos existentes.

## 4. Reglas, atomicidad y recuperación

- Capacidades: monstruos `8 + 5 × nivel`, huevos `4 + 3 × nivel`. Validar que el cálculo sea un entero seguro; valores no representables causan error sin escritura. Los niveles existentes son no negativos. La entrega de monstruos de prueba sigue ignorando su capacidad, pero la eclosión la comprueba incluso si el jugador ya la supera.
- Tiempos: cuatro definiciones con seis valores del JSON; niveles superiores a 5 usan el valor del nivel 5. Calcular `ready_at` una vez al crear la instancia, en milisegundos de servidor y con comprobación de límites. La lista devuelve las fechas persistidas, no recalcula la duración.
- Elegibilidad en eclosión: tier numérico igual y ningún registro de receta con esa especie como resultado. Seleccionar uniformemente entre las especies elegibles en el momento de eclosionar. Sin candidatas, devolver error sin consumir. El resultado cambia si después se modifica el catálogo o las recetas; no se fija una especie al crear el huevo.
- Eclosionar: en una transacción de escritura inmediata, comprobar propiedad, tiempo del servidor, capacidad y candidatas; elegir especie, eliminar exactamente una instancia propia y crear el monstruo mediante `createMonster`. Ante cualquier error se revierte todo. El tiempo del servidor usado para validar se toma dentro de la transacción.
- Destruir: en otra transacción inmediata, comprobar propiedad, comparar `ready_at` con un único instante del servidor, sortear independientemente un entero uniforme 0–3 para cada recurso, multiplicar por tier y duplicar si está listo. Sumar a los recursos sin exceder los límites de la base y eliminar exactamente el huevo; ante fallo revertir tanto recompensas como eliminación.
- Evitar dobles acciones mientras una operación está en curso; solicitudes concurrentes sobre un mismo huevo no pueden crear dos monstruos ni abonar dos recompensas. Los errores concluyentes no se presentan como éxito.
- **Respuesta perdida: límite aceptado en el plan.** No reenviar eclosión ni destrucción; indicar resultado incierto y recargar huevos, resumen y, para eclosión, colección. Si falla una lectura, no mostrarla como confirmada y permitir reintentar solo lecturas; conservar el bloqueo pertinente hasta recuperarlas. Como en Fusión, una lectura inmediata podría terminar antes de que la petición perdida llegue o confirme: no garantiza el resultado ni permite reconstruir el monstruo o la recompensa. Una garantía fuerte exigiría diseñar un registro persistente de operaciones, migración adicional y aprobación separada; no está incluida. No afirmar recuperación definitiva.

## 5. Lotes y pruebas

- [x] **Lote 1 — Migración y catálogo:** migración 3 crea `egg_types` vacía sin modificar `eggs`; importador independiente valida y actualiza los cuatro tipos en una transacción. Pruebas de importación fuente/compilada, JSON inválido, rutas, reimportación, rollback y migración desde versión 2 con huevos y fechas existentes; también se importó el JSON del usuario en una SQLite desechable y coincidieron todos los campos. Build/typecheck y 364 pruebas backend correctas, con 2 omisiones POSIX en Windows. No se migró ni importó la base real; Linux ARM64 no se verificó. La comprobación de catálogo ausente por las futuras operaciones de huevos queda para los lotes 2–3.
- [x] **Lote 2 — Servicio y comando:** implementados `services/eggs.ts` y el comando local de prueba. Pruebas con SQLite desechable y reloj/aleatoriedad controlados: capacidades, todos los niveles de velocidad, propiedad, límites, ausencia de catálogo/candidatas, recompensas, rollback, entrega parcial y validaciones del comando. Dos procesos con conexiones SQLite separadas comprobaron concurrencia para eclosión y descarte sobre el mismo huevo. Build/typecheck backend correctos; suite 379 pruebas correctas y 2 omitidas por Windows. No se ejecutó el comando ni se migró la base real; no se verificó ARM64. API y frontend siguen pendientes.
- [x] **Lote 3 — API:** rutas autenticadas con origen/CSRF, no-store, validación y errores HTTP; sin endpoint de concesión de prueba. Pruebas HTTP con cuentas y SQLite desechables cubren propiedad, sesiones, catálogo, capacidad, eclosión, descarte, rollback y concurrencia en un servidor con conexión compartida; proxy HTTPS simulado y registro en el arranque. Build/typecheck correctos; suite backend: 387 correctas y 2 omitidas en Windows. No se tocó la base real; HTTPS desplegado y ARM64 no verificados.
- [ ] **Lote 4 — Página e integración:** ruta `pages/Eggs.tsx`, navegación, contador/capacidad, tarjetas, temporizador y progreso, modales, foco, estados y recuperación aprobada. Probar las lecturas y mutaciones durante navegación, recargas fallidas y cambios de cuenta; comprobar que el resumen actualizado no quede tapado por el estado de Fusión. Pruebas con datos simulados y navegador/backend/SQLite desechable; verificar ambos idiomas, teclado, móvil/escritorio y referencia, y documentar límites de accesibilidad física.

  Implementación frontend realizada, con tarjeta como función separada en `Eggs.tsx`. Build/typecheck/lint y 61 pruebas frontend correctas. Navegador con API simulada: eclosión, descarte, respuesta perdida sin reenvío, lectura fallida y reintento tras navegar, resumen posterior a Fusión, inglés/español y cierre con Escape y foco. Vista móvil comparada con la referencia: dos columnas en 390 px, iconos y arte reales de la aplicación, no la ilustración de referencia. Pendiente verificar navegador con backend y SQLite desechable, cambio de cuenta durante una petición, navegación durante una mutación en curso, revisión completa de teclado y accesibilidad física. No se ha tocado la base real.

Cada lote se revisa por separado. Actualizar spec/plan y `MEMORY.md` con las comprobaciones reales; no marcar como verificado lo que no se haya probado. Al finalizar, recordar revisar los cambios y considerar un commit, sin crearlo automáticamente.

## 6. Despliegue y datos

- **Variables y secretos:** sin variables, credenciales ni secretos nuevos previstos. El comando local requiere las mismas precauciones que el de monstruos y rechaza producción; `NODE_ENV` mal configurado no convierte una base real en base de prueba.
- **Persistencia:** definiciones y huevos en SQLite persistente existente; JSON y script de importación son entradas administrativas. Mantener acceso a imágenes estáticas mediante rutas locales. La tabla adicional requiere aprobación y backup antes de migrar una base real.
- **Servicios y puertos:** sin servicios ni puertos nuevos; API relativa `/api`, backend separado y proxy de desarrollo actual sin cambios.
- **Build y arranque:** compilar backend antes de usar scripts que importen `dist/`; migración reproducible al arrancar, importación explícita posterior, sin carga automática ni datos inventados. Mantener health y apagado ordenado.
- **Linux ARM64:** sin dependencias nativas nuevas; SQLite existente sigue pendiente de verificación real en ARM64. Indicar si solo se verificó Windows.
- **Proxy, HTTPS y cookies:** reutilizar configuración y middleware actuales, sin ampliar la confianza del proxy. Las pruebas locales no certifican HTTPS desplegado.
- **Docker y producción:** no modificar Dockerfiles, Compose, Caddy ni recursos cloud. Documentar las instrucciones administrativas necesarias y sus límites sin ejecutar cambios en infraestructura.

## 7. Aprobaciones

El usuario aprobó el plan, incluidos la selección uniforme, el esquema propuesto sin clave foránea nueva y el límite de recuperación. Importar el JSON en una base real o tocar infraestructura requiere una solicitud o aprobación específica en ese momento.
