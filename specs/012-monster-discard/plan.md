# 012 — Plan para liberar monstruos

**Estado:** plan aprobado; lote 1 implementado y lote 2 pendiente.

## 1. Enfoque y archivos

### Backend

- Crear `backend/src/game/monsters.ts` para la función solicitada que recibe un tipo y devuelve `crystals`, `mushrooms` o `souls`, o indica que no está definido. Contendrá únicamente la asignación aprobada, incluido `feather` como equivalente de `feathers`. No contendrá combate ni lógica de expediciones todavía.
- La alternativa más pequeña sería dejar la función en `services/monsters.ts`, pero ese archivo mezcla ya operaciones de colección, SQL y fusión; la correspondencia tipo–recurso es una regla de dominio que el usuario quiere compartir con expediciones. El directorio `game/`, elegido por el usuario, agrupa reglas de juego independientes de HTTP y SQLite; el archivo específico permite reutilizarlas sin depender del servicio de monstruos. No crear archivos vacíos, clases ni abstracciones adicionales para usos futuros.
- Ampliar `backend/src/services/monsters.ts` con la liberación transaccional: obtener tipo y tier del ejemplar propio, calcular la recompensa, eliminar el ejemplar y abonar el recurso. No incorporar lógica de combate ni modificar el catálogo o su importador.
- Ampliar `backend/src/routes/monsters.ts` y `controllers/monsters.ts` con la ruta, validación y respuestas, reutilizando sesión, origen, CSRF y errores existentes. No cambiar el contrato de detalle o fusión.
- Actualizar `backend/README.md` con el contrato y `database.md` con la asignación implementada, sin presentar como terminadas las futuras reglas de expedición.

### Frontend

- Extender `frontend/src/components/MonsterInfo.tsx` de forma mínima para aceptar un botón de liberación opcional, suministrado solo desde el detalle de Home. El componente también se usa para resultados de fusión y huevos: esas pantallas no deben mostrar el botón. Conservar los cambios de estilo actuales del usuario.
- Ampliar `frontend/src/components/home/MonsterDetail.tsx` y `pages/Home.tsx` para situar la papelera en la esquina superior derecha, confirmar y mostrar el resultado con los textos aprobados. Reutilizar el icono y tomar como referencia el modal de huevos que el usuario modificó; no sobrescribir sus estilos. Funcionar tanto en el panel de escritorio como en el diálogo de detalle móvil, incluyendo foco, Escape y cierre del diálogo correspondiente tras liberar.
- `Home` conserva intencionadamente el detalle anterior mientras carga otro. El botón solo actuará sobre un detalle confirmado cuyo ID coincida con la selección actual; durante el cambio o una carga pendiente permanecerá deshabilitado. La confirmación guardará el ID y la identidad del ejemplar elegido, y no cambiará de objetivo si cambia la selección.
- Ampliar las peticiones en `frontend/src/api.ts` y los textos en `frontend/src/i18n.ts`; validar la respuesta y conservar ambas traducciones.
- Coordinar mutación, resultado y recuperación en el `GameLayout.tsx` existente para que navegar no pierda una operación en curso. Reutilizar los mecanismos actuales cuando sea posible, sin crear un estado global ni un nuevo framework. Evitar que las instantáneas retenidas por Fusión o Huevos sobrescriban el resumen o la colección actualizados tras liberar. Mantener los bloqueos actuales entre mutaciones, el aislamiento por cuenta y la recuperación de operaciones existentes.

## 2. Contrato HTTP propuesto

**Contrato aprobado:**

| Método y ruta | Entrada | Éxito |
| --- | --- | --- |
| `POST /api/monsters/:id/release` | UUID del ejemplar en la ruta; sin cuerpo. Jugador obtenido de la sesión. | `200 { "resource": "souls", "amount": 8 }`, ejemplo; el recurso y la cantidad son los realmente concedidos. |

El endpoint nuevo no cambia rutas existentes. Todas las respuestas usan `no-store` y el formato habitual `{ "error": { "code", "message" } }`. Errores propuestos: `400 INVALID_INPUT` para ID inválido, `401` para sesión inválida, `403` para origen/CSRF, `404 NOT_FOUND` idéntico para ejemplar ausente o ajeno, `503 TYPE_RESOURCE_UNAVAILABLE` para tipo desconocido y `500 INTERNAL_ERROR` seguro para errores inesperados o de integridad. Los códigos de autenticación concretos se reutilizan del middleware actual.

## 3. Reglas y recuperación

- El backend usa la asignación aprobada en `spec.md`. `feather` y `feathers` dan cristales; un tipo desconocido falla antes de eliminar o abonar. No se valida ni modifica retroactivamente el catálogo, que actualmente acepta tipos como texto.
- Cantidad: `5 × tier` más un entero uniforme entre −2 y +2, ambos incluidos. El tier de especie ya está limitado a 1–6. Comprobar que el saldo resultante sea un entero seguro y no exceda el límite de SQLite de la aplicación.
- En una transacción de escritura, verificar propiedad y leer el tipo y tier actuales de la especie; determinar recurso y recompensa; eliminar exactamente un ejemplar propio y actualizar el saldo. Verificar ambas escrituras; si una falla, revertir todo. No comprobar cansancio ni cantidad restante en la colección, tal como aprobó el usuario.
- En éxito confirmado, mostrar el recurso y cantidad devueltos; recargar colección y resumen y cerrar o limpiar el detalle del ejemplar eliminado. No presentar como confirmados datos antiguos mientras se recupera. Si el ejemplar ya no existe, informar y recargar los datos pertinentes.
- Si la respuesta se pierde o es inválida, mostrar incertidumbre, nunca repetir el POST automáticamente y recargar colección y resumen; permitir reintentar solo lecturas y mantener bloqueadas las acciones pertinentes hasta que terminen. Una lectura inmediata podría adelantarse a una petición perdida: no demuestra el resultado ni permite reconstruir exactamente la recompensa. No se añade un registro persistente de operaciones ni se promete recuperación definitiva.
- Comprobar que cambiar de cuenta, navegar durante la petición o iniciar simultáneamente otra operación no permita aplicar a la cuenta equivocada resultados obsoletos o desbloquear acciones antes de la recuperación.

## 4. Lotes y pruebas

- [x] **Lote 1 — Backend y contrato:** función de tipos, servicio transaccional, endpoint y documentación implementados. SQLite desechable: tipos y alias, desconocido, variación controlada, tiers, propietario/ajeno, ID inválido, sesión/origen/CSRF, `no-store`, último ejemplar/cansancio, límites, rollback y repetición/concurrencia HTTP. Build y typecheck correctos; suite backend: 393 correctas y 2 omitidas en Windows. La concurrencia HTTP usa un servidor con conexión compartida; no certifica múltiples procesos. No se usó la base real ni se modificó frontend.
- [ ] **Lote 2 — Interfaz e integración:** papelera en detalle, confirmación y resultado, traducciones, bloqueos y recuperación entre páginas. Probar móvil/escritorio, teclado y foco, cambio de selección durante la carga, éxito, cancelación, error, tipo desconocido, respuesta perdida, fallo/reintento de lecturas, navegación y cambio de cuenta. Verificar que resultados retenidos de Fusión/Huevos no restauren datos viejos. Usar respuestas simuladas y navegador/backend/SQLite desechable; no modificar los datos reales. Documentar qué verificaciones visuales y de accesibilidad física queden pendientes.

  Interfaz implementada; navegador con API simulada comprobó confirmación en inglés/español y éxito en móvil, Escape y cambio de selección con lectura demorada en escritorio, respuesta perdida con fallo/reintento de lectura, navegación durante POST y respuesta antigua tras cambiar de cuenta. Nueva prueba de API frontend correcta. La suite frontend tiene 61 correctas y una fallida; build/typecheck/lint y la prueba de lint fallan por `duplicate` sin usar preexistente en `Fusion.tsx`, que no se modificó. Pendientes de verificación: navegador con backend y SQLite desechable, interacción con instantáneas previas de Fusión/Huevos y accesibilidad física. El lote permanece abierto hasta completar la revisión.

Cada lote se revisará por separado. Ejecutar build/typecheck y pruebas pertinentes, registrar límites reales y actualizar `MEMORY.md`. El problema de la variable `duplicate` sin usar en `frontend/src/pages/Fusion.tsx` fue observado anteriormente; comprobar si sigue presente e informar, sin corregir trabajo ajeno como parte de esta función.

## 5. Esquema y despliegue

- **Esquema y persistencia:** sin migración ni tabla nueva. La liberación modifica deliberadamente solo el ejemplar y el saldo del jugador que la solicita; las pruebas no usan almacenamiento real. Los datos y sesiones siguen en SQLite persistente.
- **Variables y secretos:** no se añaden; conservar configuración existente y no incluir credenciales en pruebas o commits.
- **Puertos y servicios:** sin cambios; peticiones relativas `/api` y backend independiente.
- **Build y arranque:** sin dependencias nuevas ni pasos de arranque o importación adicionales. Las pruebas compilarán según las convenciones existentes.
- **Linux ARM64:** no se añaden módulos nativos; la compatibilidad de SQLite existente en ARM64 sigue sin verificarse en destino.
- **Proxy, HTTPS y cookies:** se reutilizan las protecciones actuales sin ampliar confianza; una simulación local no certifica HTTPS desplegado.
- **Proxy de desarrollo:** no requiere cambios de Vite; se mantiene el proxy `/api`.
- **Docker y producción:** sin modificaciones de Docker, Compose, Caddy ni cloud. No se ejecutarán migraciones, herramientas de prueba ni operaciones de liberación contra la base real.

## 6. Aprobación

La spec y el plan están aprobados, incluidos el endpoint y el límite de recuperación.
