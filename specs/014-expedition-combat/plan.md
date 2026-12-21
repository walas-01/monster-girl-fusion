# 014 — Plan de expedición y combate

**Estado:** propuesta pendiente de aprobación. Las casillas son tareas de implementación y verificación, no trabajo ya realizado. Se implementará por lotes revisables; no se inicia la aplicación ni se ejecuta una migración sobre una base real con este documento.

## Enfoque y alcance

El servidor valida la solicitud, simula en memoria hasta 30 stages y devuelve un log; únicamente persiste el cansancio tras una victoria o derrota. No hay vista, recompensas, desbloqueos, historial persistente ni cambio de HP o estadísticas guardadas. Las reglas aprobadas están en `spec.md`.

Se proponen `routes/expeditions.ts`, `controllers/expeditions.ts` y `services/expeditions.ts`: son el nuevo dominio y siguen la separación existente de HTTP y negocio. La alternativa de añadir expediciones a monstruos o jugadores mezclaría dominios. La simulación y sus aspectos irían en `backend/src/game/`, separadas del servicio de base de datos para poder probarlas con datos y azar controlados; mantenerlas juntas si su tamaño sigue siendo legible. Un JSON de divisores es necesario por la edición solicitada; no se añade un sistema genérico de configuración. Los nombres exactos de archivos de combate se decidirán al implementar, sin crear capas vacías.

## Datos y migración propuesta

- Añadir una migración nueva, sin alterar las ya aplicadas: `player_progress.max_party_size` entero no nulo, valor inicial 3 y restricción entre 1 y 3. Actualizar a 4 `highest_expedition_difficulty` en las filas existentes; las cuentas nuevas se insertan explícitamente con 3 y 4 en `services/auth.ts`. El valor definitivo de inicio y los desbloqueos se definirán después.
- Esto sobrescribe temporalmente el progreso de dificultad existente; no modifica sesiones, monstruos ni otros datos. El usuario aceptó estos valores y el cambio de esquema; la migración concreta se revisa con este plan. Probar base vacía, actualizada y fallo con rollback en bases desechables.
- El servidor ejecuta migraciones al arrancar: **no arrancarlo apuntando a una base real durante las pruebas**. Antes de usar una base con datos, confirmar ruta, detener el servicio y realizar una copia consistente siguiendo `backend/README.md`; acordar con el usuario su ejecución y recuperación. No asumir que la base está vacía ni abrirla para comprobarlo.

## Contrato HTTP propuesto

`POST /api/expeditions` con sesión autenticada y las protecciones de origen y CSRF ya usadas en las mutaciones. Ejemplo de cuerpo: `{"monsterIds":["id-1","id-2"],"difficulty":2}`. Los IDs son instancias ordenadas, únicas y propias; dificultad entera 1–4 y desbloqueada. Rechazar cuerpo inválido, equipo vacío o superior al límite, IDs repetidos, ajenos o inexistentes y participantes cansados. No aceptar estadísticas ni identidad del cliente como autoridad.

Propuesta de errores JSON con el formato existente `error.code` y `error.message`: 400 entrada inválida, 401 sesión ausente, 403 protección de petición fallida, 409 equipo no disponible o dificultad bloqueada, 422 `NO_ENEMIES` si el catálogo de la dificultad está vacío y 500 `EXPEDITION_ROUND_LIMIT` si se necesitaría iniciar la ronda 51. Errores internos genéricos no exponen SQL ni datos privados. Los códigos concretos son propuesta de este plan, no contratos ya implementados.

### Respuesta y eventos propuestos

Respuesta 200 con `difficulty`, `stagesReached`, `victory`, `party`, `stages` y `fatigue`. `party` identifica cada instancia, especie, formación, tier, tipo, aspecto y estadísticas iniciales; `fatigue` incluye ID y `tiredUntil` para cada participante. Cada stage contiene número, formación inicial de ambos bandos con HP y cargas actuales, enemigos con identificador **único por aparición**, especie, tipo, aspecto y estadísticas, resultado y eventos ordenados por ronda. Así especies repetidas siguen siendo distinguibles.

Cada evento registra ronda, tipo, actor y objetivo mediante esos identificadores; según corresponda, acierto, daño, curación, aspecto y estado posterior de las entidades afectadas (`hp`, `maxHp`, cargas y si están derrotadas). Registrar explícitamente orden de ronda, fallo, golpe, contraataque, curación, aplicación/consumo de parálisis y derrota. No registrar activaciones que no ocurrieron; el orden debe permitir reconstruir cada transición sin calcular resultados aleatorios. El estado inicial y final de cada stage permite continuar la reproducción, también cuando no haya acción por parálisis. El formato detallado y el contrato quedan sujetos a la aprobación de este plan.

## Simulación y decisiones técnicas propuestas

- Generar las especies uniformemente con reemplazo; escalar estadísticas y sortear aspectos como indica la spec. Conservar formación separada del orden por SPD. Tratar `feather` como `feathers` **solo para la ventaja de combate**, sin modificar catálogos ni datos.
- Al comienzo de cada ronda comprobar primero derrota del equipo y luego victoria del stage; después ordenar los vivos. Si nadie queda como objetivo durante la ronda, omitir acciones sin objetivo y resolver el resultado en la siguiente comprobación. Tras la ronda 50 comprobar primero el resultado: si aún hay ambos equipos vivos, cancelar antes de la ronda 51.
- Resolver daño, registrar estado y derrota, probar `hazardous` incluso si su portador cayó, registrar su daño sin encadenar efectos; si el atacante sobrevive, resolver su aspecto posterior. Propuesta para revisión: `venomous` no añade cargas a un objetivo ya derrotado; `big` puede buscar otro objetivo vivo tras derrotar al original; `vampiric` puede curar tras un golpe letal. Si no hay objetivo válido no se genera evento de aspecto inexistente.
- Divisores en JSON: `hazardous: 20`, `healer: 20`, `aggressive: 30`, `venomous: 25`, `big: 30`, `vampiric: 25`, `motherly: 3`. Los seis primeros son divisores de probabilidad; `motherly` es el divisor de su futura fórmula de huevos, no una probabilidad. Requerir valores numéricos finitos positivos; limitar `AIM / divisor` a 100 %. Los efectos de `gatherer` y `motherly` no se calculan ni otorgan recompensas.
- Inyectar una función aleatoria sencilla en la simulación para pruebas reproducibles; en ejecución normal usar el azar habitual del proyecto. No añadir dependencia ni semilla persistente. Comprobar que el JSON se encuentra tanto desde código fuente como compilado y que se incluye en los artefactos.
- La presentación actual de AIM del frontend llega a 95 % en 13, pero combate llegará en 10. Esta spec no autoriza modificar la interfaz: documentar la discrepancia y solicitar un ajuste separado antes de presentar el combate al jugador.

## Atomicidad y concurrencia

Usar una transacción de escritura inmediata sobre la conexión existente: bajo el bloqueo volver a leer progreso, propiedad, cansancio y catálogo; validar, simular y escribir el cansancio de todos con un único instante de finalización, confirmando solo tras terminar correctamente. Una segunda solicitud solapada del mismo ejemplar debe esperar o fallar de forma segura y, tras adquirir el bloqueo, encontrarlo cansado; nunca completar dos veces. Comprobar el número de filas actualizadas y revertir ante cualquier fallo, incluyendo límite de rondas. No depender solo de comprobaciones anteriores al bloqueo ni de un bloqueo en memoria.

La simulación sin esperas de red dentro de la transacción simplifica la coherencia, pero mantiene el bloqueo y ocupa el proceso durante el combate. Medir con el peor caso permitido, documentar duración/tamaño del log y verificar que otras peticiones recuperan servicio; si resulta inaceptable, detenerse y consultar antes de diseñar otro mecanismo. Una respuesta perdida después del commit deja cansancio y log irrecuperable, como se acordó; no reintentar automáticamente.

## Lote 1 — Progreso y validaciones

- [x] Añadir migración nueva de `max_party_size` y actualización temporal de dificultad, sin tocar historial de migraciones ni sesiones.
- [x] Ajustar el alta de cuentas para insertar 3 y 4; conservar todos los demás valores de registro.
- [x] Preparar en el servicio la lectura de progreso y selección ordenada de ejemplares propios, sin endpoint ni aplicación de cansancio todavía.
- [x] Validar tamaño, IDs únicos, propiedad, disponibilidad y dificultad; mantener errores comprensibles sin filtrar información de otras cuentas.
- [x] Probar migración en bases desechables vacías y con cuentas, restricciones, rollback, conservación de sesiones y registro nuevo. Probar cada validación y sus fronteras, incluidos cansancio justo en el instante actual y ausencia de progreso.

Comprobaciones del lote: build y typecheck correctos; migración, registro y seis pruebas del servicio aprobadas con almacenamiento desechable. La suite completa tuvo 406 aprobadas, dos omitidas en Windows y un fallo ajeno al lote: la prueba del catálogo espera el antiguo enemigo de ejemplo en vez del catálogo actual del usuario. No se ejecutó la migración en una base real.

## Lote 2 — Generación de stages

- [x] Crear estructuras en memoria para participantes, formación, HP, cargas e identificadores únicos de enemigos.
- [x] Consultar especies de la dificultad y rechazar claramente un catálogo vacío antes de simular.
- [x] Implementar cantidad por stage, selección uniforme con repetición, escalado y sorteo independiente de aspecto.
- [x] Preparar registros iniciales completos para ambos equipos sin escribir estadísticas de combate en SQLite.
- [x] Probar stages 1, 2, 3, 4, 5 y 30; límites de escalado, dificultad, especies repetidas, ausencia de aspecto y resultados controlados del azar. Usar exclusivamente datos de prueba.

Comprobaciones del lote: 16 pruebas de expediciones, build y typecheck correctos. La suite completa tuvo 416 aprobadas, dos omitidas en Windows y el fallo ya conocido de la prueba del catálogo que espera el enemigo de ejemplo antiguo. Sin base real ni integración HTTP.

## Lote 3 — Combate básico y log

- [x] Implementar inicio de ronda, prioridad de derrota, orden por SPD y desempates entre bandos y por formación.
- [x] Implementar selección de objetivos vivos con 50/35/15, 70/30 y 100; acierto de AIM y ventaja de tipo, incluidos `normal` y alias `feather`.
- [x] Aplicar daño temporal y omitir entidades derrotadas; generar eventos ordenados y estados suficientes para reconstruir la ronda.
- [x] Implementar fin de stage y corte técnico de 50 rondas sin inventar victoria ni derrota.
- [x] Probar empates, objetivos muertos, límites de AIM, todos los enlaces del ciclo, errores y fronteras de selección; verificar que la ronda 50 puede terminar normalmente y que la 51 no se inicia.
- [x] Reconstruir HP y derrotas desde los eventos en pruebas y comparar con el estado final, sin aspectos por ahora.

Comprobaciones del lote: 27 pruebas de expediciones, build y typecheck correctos. El corte devuelve `round_limit` sin victoria ni derrota; la cancelación de toda la expedición y la ausencia de cansancio se integrarán y probarán en el lote 5. No se implementaron aspectos ni endpoint. No se repitió la suite completa; sigue pendiente el fallo conocido de la prueba del catálogo antiguo.

## Lote 4 — Aspectos de combate

- [x] Incorporar el JSON editable de divisores y su carga desde fuente y compilado; probar divisores inválidos y el límite de 100 %. `backend/aspect-config.json` se distribuye en la raíz del backend junto a `dist/`, no se copia mediante la compilación. La simulación carga los divisores; aún falta integrar la expedición completa y el endpoint.
- [x] Implementar `hazardous` y `healer`, incluidas espinas de portador derrotado, ventaja, curación elegible y redondeo.
- [x] Implementar `aggressive` y `big`, sin reactivación y permitiendo contraataque de la víctima; controlar objetivos vivos y selección uniforme de alternativas.
- [x] Implementar `venomous` y `vampiric`, cargas acumulables y consumo, curación máxima y redondeo; conservar cargas y HP al cambiar de stage.
- [x] Registrar aspectos, transiciones y derrotas en el orden acordado; no aplicar bonos de `gatherer` ni `motherly`.
  El registro de ronda usa `round_start`, `attack`, `aspect`, `paralysis_skip` y `defeat`. Los ataques adicionales llevan su aspecto; los efectos y acciones saltadas incluyen el estado posterior correspondiente. El formato HTTP completo y el estado final del stage se integrarán en el lote 5.
- [x] Probar activación y fallo de cada aspecto con azar controlado, acciones omitidas, efectos letales simultáneos, atacante derrotado por `hazardous`, ausencia de encadenamiento, objetivos inexistentes y estado reconstruido desde el log.

Comprobaciones del lote: 48 pruebas de expediciones, build y typecheck correctos. La suite completa tuvo 448 aprobadas, dos omitidas en Windows y el fallo conocido de la prueba del catálogo que espera el enemigo de ejemplo antiguo. La expedición completa, el endpoint y la persistencia del cansancio siguen pendientes del lote 5.

## Lote 5 — Expedición completa, HTTP y cansancio

- [x] Encadenar stages hasta victoria en el 30 o derrota, conservando estado de las chicas; devolver resumen y log coherentes.

  La simulación trabaja sobre copias en memoria y devuelve `round_limit` sin resultado normal ni log parcial si se cancela.
- [x] Integrar validación y simulación en la transacción inmediata; aplicar `5 minutos × tier` a todos desde el mismo instante de finalización.

  Pruebas de servicio con SQLite desechable: victoria y derrota, límites, fallo de simulación y rollback ante actualización abortada o ignorada.
- [x] Añadir ruta y controlador, montar el router en `app.ts` y `server.ts`, reutilizar sesión, origen, CSRF y manejo seguro de errores.

  Las pruebas HTTP utilizan SQLite desechable y sesiones exclusivas de prueba.
- [x] Probar victoria, derrota, corte técnico, catálogo vacío y cada error HTTP; comprobar que no hay cambios de HP, estadísticas, recursos, huevos ni desbloqueos.
- [x] Probar solicitudes simultáneas con el mismo ejemplar, también mediante conexiones independientes a la misma base desechable; comprobar una sola finalización o fallo seguro y ausencia de cansancio parcial.

  Se comprobaron dos peticiones HTTP en un servidor y dos procesos con conexiones SQLite independientes, incluyendo retención breve de la transacción ganadora. No se ha probado una carga sostenida ni un despliegue con múltiples réplicas.
- [x] Forzar error durante simulación y escritura, verificar rollback de todos los participantes y respuesta segura. Cubrir respuesta perdida después del commit sin reenvío ni promesa de recuperación.

  Pruebas HTTP con almacenamiento desechable: error durante la simulación, segundo cambio de cansancio abortado o ignorado y desconexión mediante interceptor exclusivo de prueba antes de enviar la respuesta. Una segunda conexión confirmó el cansancio después del commit; el cliente de prueba no recibió la respuesta ni reenvió la petición. No se verificó una pérdida real de red o proxy.
- [x] Ejecutar pruebas existentes y nuevas, typecheck y build; verificar carga del JSON compilado y documentar cómo probar el endpoint con Postman sin usar una base real en pruebas automatizadas.
- [x] Actualizar `project.md`, documentación pertinente y `MEMORY.md` con resultados reales y límites; revisar cada lote antes de marcarlo completo.

**Cierre del lote:** backend build y typecheck correctos; suite completa 472 aprobadas, dos omitidas en Windows y ningún fallo. La prueba del catálogo ahora compara el JSON editable con su importación desechable, sin cambiarlo. Se documentó Postman, pero no se ha usado para una prueba real. La carga de `aspect-config.json` desde fuente y compilado se verificó en el workspace; debe acompañar a `dist/` en la raíz del backend.

Una prueba HTTP local controlada de 30 stages con 50 rondas cada uno, sin aspectos, produjo 2 282 349 bytes de JSON en unos 354 ms; `/api/health` respondió después. La simulación y la transacción son síncronas: este valor no cubre todas las combinaciones de aspectos ni acredita capacidad bajo carga, respuesta durante el combate o rendimiento ARM64. La desconexión de respuesta se simuló con un interceptor de prueba; HTTPS desplegado, proxy real, recuperación de copias y base real siguen sin verificar.

## Despliegue y límites

No se prevén variables, secretos, puertos, servicios ni dependencias nuevos. Se conserva `DATABASE_PATH`, almacenamiento persistente, proxy de desarrollo `/api`, HTTPS/cookies y confianza de proxy existentes. El arranque aplica la nueva migración automáticamente; comprobar orden, fallo seguro y disponibilidad del JSON tanto en desarrollo como en compilado. No modificar Docker, Caddy ni recursos cloud sin aprobación explícita. Las pruebas previstas son en SQLite desechable; Linux ARM64, infraestructura real, carga de producción y restauración real permanecen sin verificar. Si el empaquetado actual no incluye el JSON necesario, proponer el ajuste mínimo y revisar su impacto antes de desplegar.
