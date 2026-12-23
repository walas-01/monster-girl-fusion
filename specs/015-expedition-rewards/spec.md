# 015 — Recompensas y cansancio de expediciones

**Estado:** implementación y cierre completados dentro de los límites del plan; suite backend, build y typecheck verificados. No se ha utilizado una base real ni verificado el despliegue.

## Objetivo y alcance

Al terminar una expedición con victoria o derrota, calcular y guardar los recursos y huevos obtenidos, aplicar la nueva regla de cansancio y devolver las recompensas junto con el resultado y el log existentes. El backend sigue siendo la autoridad sobre todos estos valores.

Se añade un pequeño JSON editable para ajustar el multiplicador base de recursos y la cantidad de stages vencidas necesaria por huevo. No se incluye una vista de expediciones ni se modifican los campos `initialParty`, `finalParty`, `initialEnemies` o `finalEnemies` del log.

## Reglas de recompensas

### Recursos

- Cada monstruo enviado aporta el recurso correspondiente a su tipo, independientemente de si sobrevivió al combate. Las aportaciones de un mismo recurso se suman.
- La aportación base de cada monstruo es `(multiplicador base × stage alcanzada) × dificultad`. El multiplicador inicial es **2** y se puede editar en el JSON.
- Se usa la última stage alcanzada, incluso si se pierde en ella. Si se vencen las 30, se usa 30.
- Si el monstruo tiene el aspecto `gatherer`, se duplica su propia aportación.
- Se conserva la relación existente entre tipos y recursos: `feather`/`feathers`, `scales` y `synthetic` aportan crystals; `slime` y `quills`, mushrooms; `normal` y `fur`, souls.

### Huevos

- Los huevos base son `floor(stages vencidas / stages necesarias por huevo)`. El valor inicial de stages necesarias es **3** y se puede editar en el JSON.
- Solo cuentan las stages vencidas: perder en la 3 supone dos vencidas y ningún huevo base; vencer la 30 supone 30 vencidas y 10 huevos base con la configuración inicial.
- Cada monstruo con `motherly` añade `floor(huevos base / 2)` huevos. Cada extra se calcula independientemente sobre los huevos base, sin incluir los extras de otros monstruos. Por ejemplo, 3 huevos base y dos `motherly` producen 5 huevos antes de aplicar la capacidad.
- Esta regla sustituye la fórmula futura de `motherly` recogida en la spec 014: no usa AIM ni el valor `motherly` de `aspect-config.json` por ahora. No se pide eliminar ese valor ni modificar los demás aspectos.
- Todos los huevos obtenidos son del tier correspondiente a la dificultad: 1 → 1, 2 → 2, 3 → 3 y 4 → 4.
- Se reciben únicamente los huevos que quepan en el almacenamiento existente; los demás se pierden. Por ejemplo, si se obtienen 3 y quedan 2 espacios, se reciben 2 y se pierde 1. Si está lleno, no se recibe ninguno. La respuesta debe permitir distinguir huevos obtenidos, recibidos y perdidos por capacidad.
- Los huevos recibidos usan las reglas existentes de incubación y la mejora del jugador al momento de obtenerlos.

## Cansancio, respuesta e integridad

- Todos los monstruos enviados quedan cansados desde el final de la expedición, hayan sobrevivido o no. Sin aspecto, el tiempo sigue siendo `5 minutos × tier`; con cualquier aspecto, aumenta un 50 %: `5 minutos × tier × 1,5`. Por ejemplo, un monstruo de tier 1 con aspecto se cansa 7 minutos y 30 segundos.
- Recursos, huevos recibidos y cansancio se guardan inmediatamente al terminar, de forma atómica: si falla el guardado, no se confirma ninguno de esos cambios. Las comprobaciones de propiedad, disponibilidad y capacidad deben mantenerse válidas ante solicitudes simultáneas.
- La respuesta de la expedición incluye las recompensas junto con el resultado, cansancio y log actuales. El plan concretará la ampliación del contrato y sus consumidores antes de implementarla.
- Si la expedición se cancela por el límite técnico de rondas, o falla la validación, simulación o guardado, no se conceden recompensas ni se aplica cansancio parcial.
- El resultado y el log siguen sin persistirse. Si la respuesta se pierde después de confirmar la operación, las recompensas y el cansancio quedan guardados, pero el log puede perderse; no se reenvía automáticamente una petición de resultado incierto.

## Criterios de aceptación

- [x] Victoria y derrota calculan los recursos por participante y dificultad; `gatherer` duplica solo la aportación de su portador.
- [x] Los huevos base cuentan stages vencidas, incluido el caso de victoria en la 30; cada `motherly` añade su extra redondeado hacia abajo sobre la misma base.
- [x] Se respeta el tier por dificultad y la capacidad, tanto llena como parcialmente disponible; la respuesta informa lo obtenido, recibido y perdido.
- [x] Los dos valores configurables afectan a sus respectivos cálculos y los huevos recibidos siguen la incubación existente.
- [x] El cansancio distingue monstruos con y sin aspecto, incluidos los derrotados, y conserva medios minutos cuando corresponda.
- [x] Recompensas y cansancio se guardan conjuntamente y se devuelven con el log; errores, cancelación técnica y concurrencia no producen cambios parciales ni duplicaciones indebidas en los casos comprobados.
- [x] Las pruebas usan datos y bases desechables; no se modifica la base real para verificarlas.

## Aprobaciones y límites

La spec requiere aprobación antes de preparar el plan. Cualquier cambio de esquema necesita explicación y aprobación explícita; cualquier cambio incompatible del contrato de API requiere identificar consumidores y obtener aprobación antes de implementarlo. La infraestructura de producción queda fuera de alcance sin aprobación explícita.
