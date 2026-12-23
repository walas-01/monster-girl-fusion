# 015 — Plan de recompensas y cansancio

**Estado:** lotes 1–3 completados dentro de los límites verificados. No autoriza operaciones sobre la base real.

## Enfoque

Ampliar la expedición existente sin cambiar la simulación de combate ni el formato de sus snapshots o eventos. `startExpedition` ya valida y simula dentro de una transacción inmediata: tras un resultado normal calculará las recompensas, guardará recursos y huevos y actualizará el cansancio antes de confirmar. Una cancelación técnica seguirá sin cambios persistentes.

- `backend/src/services/expeditions.ts`: calcular aportaciones desde el equipo original, la dificultad y las stages del resultado; guardar recursos y coordinar los huevos y el cansancio dentro de la transacción existente. Reutilizar `getMonsterResource`; un tipo sin recurso debe producir un error y rollback, no conceder una recompensa incompleta. Contar stages vencidas según sus resultados, también en la victoria de la stage 30.
- `backend/src/services/eggs.ts`: reutilizar la capacidad y los tiempos de incubación existentes. La concesión de huevos de expedición necesita recibir usuario, tier, cantidad y momento dentro de la transacción de expedición; extraer solo la lógica compartida necesaria con la concesión de prueba, sin crear otra capa ni cambiar su comportamiento.
- `backend/expedition-rewards-config.json`: nuevo archivo pedido para el balance, con `resourceMultiplier: 2` y `stagesPerEgg: 3`. El JSON de aspectos no sirve para esos dos valores de expedición; mantenerlos separados evita mezclar configuraciones. Leerlo de forma similar a la configuración existente, desde fuente y compilado. Para conservar cantidades enteras y evitar división por cero, proponer ambos valores como enteros positivos seguros; una configuración inválida debe causar un error claro sin confirmar la expedición. El valor `motherly` existente no participa en las recompensas.
- Ajustar la fecha de cansancio a partir del mismo instante de finalización: multiplicar por 1,5 cuando el aspecto no sea `null`, conservando los 30 segundos adicionales del tier 1. Verificar cantidades y saldos dentro de los límites enteros seguros antes de guardar, como en las operaciones existentes.

No se propone un nuevo servicio ni archivo de lógica: los cálculos y la coordinación pertenecen a expediciones; la capacidad y creación de huevos ya pertenecen a huevos. Una extracción pequeña dentro de este último evita duplicar reglas reales de incubación. La alternativa de duplicarlas en expediciones es más corta inicialmente, pero obligaría a mantener dos implementaciones de la misma regla.

## API y datos

- **Contrato propuesto:** añadir a la respuesta exitosa de `POST /api/expeditions` un campo `rewards` con `resources: { crystals, mushrooms, souls }` y `eggs: { tier, obtained, received, lost }`. `obtained` incluye los extras de `motherly` antes del límite; `lost` es la diferencia por capacidad. Mantener los demás campos y respuestas de error existentes. Las cantidades son las concedidas por esta expedición, no los saldos totales.
- El controlador devuelve el resultado del servicio. No se encontró un consumidor de `/api/expeditions` en `frontend/`; existen pruebas HTTP y las instrucciones manuales de `backend/README.md`, que se actualizarán. El campo es una ampliación propuesta del contrato, no una eliminación o renombrado; revisar cualquier otro consumidor conocido antes de implementar y pedir aprobación separada si fuera necesario un cambio incompatible.
- Se prevé utilizar `users`, `player_progress`, `eggs` y `egg_types` existentes, sin migración ni cambios de esquema. Si la implementación revelara que alguno es necesario, detenerse y pedir aprobación con su impacto antes de modificarlo.
- La capacidad se consulta y aplica dentro de la misma transacción que las inserciones. Un fallo al actualizar recursos o cansancio, al crear huevos o al comprobar límites debe revertir todo. Si falta el catálogo necesario para crear huevos, no confirmar recompensas parciales.
- Tras un commit cuya respuesta se pierda, recursos, huevos y cansancio permanecen guardados; el log no se recupera. No añadir reintentos automáticos ni persistencia de resultados.

## Lotes y comprobaciones

- [x] **Cálculos y configuración:** implementar lectura del JSON y reglas de recursos y huevos. Probar dificultad, tipos, varios aportes, `gatherer`, stages vencidas frente a alcanzadas, victoria en la 30, cero huevos, varias `motherly` y valores de configuración modificados o inválidos.

  Lote 1 verificado: 64 pruebas de expediciones aprobadas, build y typecheck correctos; configuración leída desde fuente y compilado. Los cálculos aún no se llaman desde el endpoint ni guardan datos. La suite completa queda pendiente del cierre.
- [x] **Guardado y cansancio:** integrar los cálculos en la transacción, reutilizar capacidad e incubación y ampliar la respuesta. Probar capacidad libre, parcial y llena; todos los tiers y la mejora de incubación; cansancio con y sin aspecto, incluidos derrotados; comparación de respuesta con datos guardados. Forzar fallos de escritura, valores fuera de rango y cancelación técnica para verificar rollback; comprobar solicitudes simultáneas con almacenamiento desechable.

  Lote 2: 131 pruebas de expediciones, huevos y jugador/HTTP aprobadas; build y typecheck correctos. Las pruebas incluyen fallos ABORT/IGNORE de recursos, inserción del segundo huevo y cansancio, catálogo ausente, saldos fuera de rango y concurrencia entre equipos iguales y distintos. La pérdida de respuesta se simuló tras el commit; red real y despliegue no verificados. Suite completa pendiente del cierre.
- [x] **Cierre:** actualizar pruebas HTTP y documentación del contrato, configuración y pérdida de respuesta; ejecutar pruebas pertinentes, suite backend, build y typecheck. Revisar diferencias y actualizar `project.md`, esta spec y `MEMORY.md` con lo efectivamente verificado. No usar ni migrar la base real.

  Cierre verificado: suite completa del backend con 488 pruebas aprobadas, dos omitidas en Windows y ningún fallo; build y typecheck correctos. La prueba de respuesta perdida comprueba desde una segunda conexión recursos, huevos y cansancio confirmados después de cerrar el socket con un interceptor de prueba. No se usaron bases reales ni Postman; pérdida real de red, HTTPS/proxy desplegados, carga y Linux ARM64 siguen sin verificar.

## Despliegue y riesgos

- El nuevo JSON deberá acompañar a `dist/` en la raíz del backend, igual que la configuración de aspectos; verificar lectura desde fuente y compilado y documentar cómo ajustar sus valores. No introduce variables, secretos, puertos ni servicios nuevos.
- Recursos, huevos y cansancio usan almacenamiento persistente existente. No se prevé migración, dependencia nueva ni cambio en el arranque; un fallo de configuración no debe dejar escrituras parciales.
- Sin cambios previstos en proxy de desarrollo, HTTPS, cookies, confianza del proxy, Docker, Caddy o infraestructura. No modificar infraestructura de producción sin aprobación explícita.
- No se prevé una dependencia nativa nueva; compilación y ejecución en Linux ARM64, proxy/HTTPS real y comportamiento bajo carga siguen sin verificar. La simulación sigue siendo síncrona y la transacción incluye su ejecución.

## Aprobación pendiente

Plan aprobado, incluidos el formato propuesto de respuesta y los enteros positivos del JSON. Cualquier cambio posterior de esquema o contrato incompatible requiere aprobación adicional.
