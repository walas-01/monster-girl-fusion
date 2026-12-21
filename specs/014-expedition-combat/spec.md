# 014 — Expedición y combate sin recompensas

**Estado:** implementación y verificaciones automatizadas completadas dentro de los límites del plan. El asistente no ha ejecutado la migración sobre una base real ni verificado el despliegue; la vista y las recompensas siguen fuera de alcance.

## Objetivo

Preparar un sistema de expediciones del lado del servidor: validar el equipo y la dificultad, simular encuentros contra enemigos de esa dificultad, aplicar cansancio a los monstruos participantes y devolver el resultado con un registro detallado. La vista y las recompensas se definirán en una spec posterior.

## Alcance propuesto

- La petición lleva una lista ordenada de IDs de monstruos y la dificultad. El servidor obtiene la identidad del jugador de la sesión; no acepta al dueño, estadísticas, enemigos ni resultados suministrados por el cliente como autoridad.
- Comprobar sesión, entrada, propiedad de cada ejemplar, cansancio, dificultad desbloqueada y tamaño de equipo permitido. Rechazar IDs repetidos y no iniciar la expedición si falla alguna comprobación.
- Consultar el catálogo de enemigos de la dificultad elegida. Cada encuentro crea sus participantes enemigos en memoria; una misma especie puede utilizarse más de una vez. No hay tabla de instancias de enemigos. Si no existen especies para esa dificultad, responder con un mensaje claro sin iniciar la expedición ni aplicar cansancio.
- Ejecutar la expedición y producir un registro ordenado y suficiente para representar sus encuentros y acciones. Los detalles del formato y las reglas se concretarán antes de aprobar el plan.
- Aplicar cansancio a todos los monstruos utilizados, incluidos los supervivientes, inmediatamente al terminar la expedición: 5 minutos multiplicados por el tier de cada uno. La expedición no cambia sus estadísticas ni HP persistidos.
- Devolver un resultado y un log de los encuentros y acciones. No calcular ni otorgar recompensas en esta spec.
- Pruebas con datos y SQLite desechables, sin utilizar o modificar la base real.

## Estado del proyecto

- `player_progress.highest_expedition_difficulty` guarda la dificultad más alta desbloqueada, del 1 al 4. No se ha encontrado todavía un campo o una regla implementada para desbloquear tamaños de equipo.
- `monsters.tired_until` guarda el momento absoluto hasta el cual está cansado un ejemplar. Las tablas actuales guardan sus estadísticas propias; no existe HP de combate persistente.
- `enemy_species.difficulty` identifica la dificultad en la que puede aparecer una especie enemiga. Sus definiciones se mantienen con el catálogo JSON de la spec 013.
- `project.md` recoge una dirección previa para expediciones y combate, pero varios parámetros figuran allí como pendientes. No se convierten automáticamente en reglas aprobadas para esta spec.

## Límites e integridad

- No conceder recursos ni huevos, no actualizar desbloqueos y no crear una vista de expediciones en esta función.
- Las comprobaciones de propiedad y cansancio deben seguir siendo válidas al confirmar la operación; solicitudes simultáneas no pueden enviar el mismo ejemplar a dos expediciones como si estuviera disponible.
- Un fallo de validación, ausencia de enemigos elegibles o fallo al simular o guardar no debe dejar cansancio aplicado parcialmente ni modificar otros datos. El plan concretará la transacción y la política de ejecución segura.
- Si un stage supera las 50 rondas, se cancela toda la expedición como corte técnico: no se presenta como victoria o derrota normal ni se aplica cansancio parcial. Concretar en el plan la respuesta de error y las comprobaciones de rollback.
- El usuario acepta que, si se pierde la respuesta después de completar la expedición, las chicas queden cansadas y el log se pierda. Sin almacenamiento persistente de resultados, no se debe reenviar automáticamente una expedición incierta ni prometer recuperación exacta.
- Cambios de esquema, como añadir almacenamiento para el desbloqueo del tamaño de equipo o para resultados persistentes, requieren diseño y aprobación explícitos por separado.

## Reglas acordadas hasta ahora

### Equipo y expedición

- Expedición y combate se mantienen en una sola spec, con varios lotes comprensibles sin fragmentación excesiva.
- El usuario aprueba añadir `max_party_size` a `player_progress`, con máximo 3. El inicio previsto del juego será 1, pero por ahora las cuentas nuevas comienzan con 3 para probar el combate. `highest_expedition_difficulty` ya existe y las cuentas nuevas comenzarán temporalmente con 4 para acceder a todas las dificultades. El mecanismo de desbloqueo queda para otra spec. El plan debe describir la migración concreta, los valores de las cuentas existentes, las consecuencias sobre su progreso y el procedimiento de copia de seguridad antes de implementarla o usar una base real.
- Una expedición contiene hasta 30 stages consecutivos. Las chicas pasan al siguiente al derrotar a todos los enemigos, conservando su HP de combate y sus cargas pendientes de parálisis; termina cuando todas quedan sin HP o al completar el stage 30. Completar los 30 stages sin que caiga todo el equipo es victoria.
- Cada stage crea en memoria enemigos de la dificultad elegida. La cantidad es `min(3, ceil(stage / 2))`: 1 en stages 1–2, 2 en 3–4 y 3 desde el 5.
- Cada estadística de cada enemigo es `floor(statBase + stage × (statBase × 0.1))`. Al incorporar cada enemigo al equipo, tiene independientemente 1/3 de probabilidad de disponer del aspecto de su definición, si existe. La dificultad determina qué especies enemigas se usan, sin otro multiplicador por ahora.
- Cada enemigo se elige uniformemente entre las especies de la dificultad seleccionada; pueden repetirse especies en el mismo equipo.

### Rondas y ataques

- Al comienzo de cada **ronda**, comprobar los equipos y recalcular el orden de actuación según SPD descendente. Si no quedan chicas vivas se pierde la expedición; si no quedan enemigos vivos se gana el stage. Comprobar primero la derrota de las chicas: `hazardous` puede derrotar a la última atacante aun cuando el último enemigo también haya caído. En empates entre bandos actúan primero las chicas; dentro del mismo equipo prevalece el orden de su formación. Los aspectos no modifican SPD. Una entidad derrotada antes de su turno no actúa.
- El orden de actuación es distinto de la formación que determina los objetivos. El jugador envía el orden de sus chicas; el orden del equipo enemigo es aleatorio. Se eligen objetivos vivos con 50 % / 35 % / 15 % si quedan tres, 70 % / 30 % si quedan dos y 100 % si queda uno, siguiendo el orden de los integrantes vivos.
- El acierto depende solo del AIM del atacante, con interpolación lineal: AIM 0 es 70 %, AIM 10 es 95 % y valores superiores permanecen en 95 %. La interfaz actual representa AIM 13 como 95 %; debe acordarse el ajuste de esa presentación para no contradecir la regla de combate.
- Un acierto resta el ATK del atacante al HP de combate del objetivo, sin defensa ni variación de daño, aplicando la ventaja de tipo cuando corresponda. Un fallo no causa daño. Resolver los efectos de la acción, incluidos los de `hazardous`, antes de determinar el resultado del stage; no realizar ataques contra objetivos derrotados.
- Ventajas de tipo: `synthetic → quills → fur → scales → slime → feathers → synthetic`. Una flecha significa que el tipo atacante causa el doble de daño al objetivo indicado. `normal` no tiene ventaja ni debilidad. Concretar en el plan cómo tratar el alias existente `feather` de forma coherente con `feathers`.
- Los aspectos pueden actuar al atacar, reemplazar el ataque si se activan o afectar al final de la expedición. La lógica de sus efectos vivirá en un archivo separado; se contempla un JSON editable para sus valores, cuyo contenido y alcance aún deben concretarse. Se usarán los identificadores existentes `aggressive` y `hazardous`.
- Si un stage supera 50 rondas, se cancela toda la expedición como corte técnico. El HP mínimo interno puede elegirse por claridad de implementación siempre que el comportamiento observable de derrota sea equivalente.

### Aspectos de combate acordados

- La probabilidad de activación «AIM en N» significa `AIM / N`, con máximo 100 %; por ejemplo, AIM 5 en 20 equivale a 25 %.
- `hazardous`: al recibir daño de un ataque exitoso, puede dañar al atacante con el ATK propio, aplicando ventaja de tipo si corresponde; activación `AIM / 20`. Puede activarse incluso si ese golpe derrota a su portador. Si se activa, su daño acierta siempre y puede derrotar al atacante. No se activa ante un fallo.
- `healer`: antes de atacar, con probabilidad `AIM / 20`, reemplaza el ataque por una curación del 20 % del HP faltante de un aliado. No puede elegirse a sí mismo ni revivir; solo puede elegir aliados vivos por debajo de su HP máximo. Si no hay ninguno, no se activa y ataca normalmente. Entre dos aliados elegibles se aplica 70 % / 30 % según su orden; con uno, 100 %. La curación se redondea hacia arriba y no supera el HP máximo.
- `aggressive`: después de un ataque exitoso, con probabilidad `AIM / 30`, realiza un segundo ataque al mismo enemigo que acierta siempre. No ataca de nuevo a una víctima ya derrotada.
- `venomous`: después de un ataque exitoso, con probabilidad `AIM / 25`, aplica una carga de parálisis. Por cada carga, la víctima pierde su siguiente turno, sin atacar ni usar aspectos, y se consume la carga. Las cargas son acumulables; no se ha definido daño de veneno adicional.
- `big`: después de un ataque exitoso, con probabilidad `AIM / 30`, ataca a otro enemigo vivo, nunca al objetivo original, y acierta siempre. Si hay dos objetivos alternativos, se elige cada uno con 50 %; si hay uno, con 100 %; si no hay ninguno, no hay ataque adicional.
- `vampiric`: después de un golpe exitoso, con probabilidad `AIM / 25`, recupera el 10 % del HP máximo. La curación se redondea hacia arriba y no supera el HP máximo.
- Cada entidad tiene como máximo un aspecto. `aggressive` y `big` no pueden reactivarse a sí mismos con su ataque adicional. Los ataques adicionales sí pueden activar `hazardous` de su víctima. `vampiric` se comprueba después de un golpe acertado, incluso si el objetivo cae, siempre que el atacante sobreviva a `hazardous`.
- El daño de `hazardous` solo daña al atacante y no activa el `hazardous` de este ni otros efectos como consecuencia de ese contraataque. Si derrota al atacante, este no activa ningún aspecto posterior a su ataque.
- El usuario quiere poder editar en un JSON los divisores de probabilidad de los aspectos y el divisor de la fórmula de `motherly`; los efectos permanecen en código. `motherly` no usa ese divisor como probabilidad de activación.

### Aspectos de recompensas posteriores

- `gatherer` duplicará el recurso que aporte ese monstruo y `motherly` aportará `ceil(huevos obtenidos × AIM / 3)` huevos. Sus bonos no se calculan ni conceden en esta spec, porque la fórmula de recompensas aún no está definida. Debe conservarse la información necesaria para que la futura spec pueda utilizarlos.

## Decisiones pendientes

1. El usuario acepta asignar temporalmente `max_party_size = 3` y `highest_expedition_difficulty = 4` a cuentas existentes y nuevas. El plan describe la migración; la compra o desbloqueo posterior queda fuera de esta spec.
2. Concretar el orden detallado de daño, espinas, derrotas y efectos posteriores.
3. Si el ataque inicial derrota al objetivo, concretar el registro de `venomous` y de las activaciones que ya no tienen un objetivo válido. `aggressive` no ataca a una víctima derrotada y `vampiric` se comprueba tras un acierto si sobrevive el atacante.

### Cansancio, resultados y seguridad

4. El cansancio comienza al terminar una expedición con victoria o derrota y dura 5 minutos × tier de cada monstruo. La cancelación técnica no aplica cansancio parcial.
5. El usuario aprueba un log con formaciones iniciales por stage y eventos ordenados de ataques, fallos, daño, HP, curaciones, contraataques, parálisis y derrotas; el resumen incluye dificultad, stages alcanzados, resultado y cansancio. El plan propone el formato concreto para una futura animación.
6. El endpoint devuelve el resultado y log en JSON para probarlo con herramientas como Postman; no se crea una vista ni una pantalla de diagnóstico.
7. El usuario acepta perder el log si la respuesta se pierde después de confirmar el cansancio; no se crea almacenamiento persistente de resultados.

### Identificadores existentes

Los JSON de monstruos y enemigos usan `aggressive` para el ataque adicional y `hazardous` para el contraataque al recibir daño. El usuario confirmó que son los identificadores correctos; no usar `aggresive` ni `thorns` como nombres de aspecto.

## Criterios de aceptación provisionales

- [ ] Las reglas de equipo, dificultad, encuentros, combate, cansancio y resultado están decididas.
- [ ] Las solicitudes inválidas o no autorizadas no producen cambios en los jugadores ni en sus monstruos.
- [ ] Los enemigos se crean en memoria a partir de la dificultad seleccionada y la simulación respeta las reglas aprobadas.
- [ ] El resultado y el registro corresponden a la simulación; no se entregan recompensas en esta spec.
- [ ] El cansancio se aplica de forma íntegra y no se alteran las estadísticas persistidas.
- [ ] Se prueban concurrencia, fallos, límites, resultados inciertos y la lógica de combate con datos controlados y almacenamiento desechable.
