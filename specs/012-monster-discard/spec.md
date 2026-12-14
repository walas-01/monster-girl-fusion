# 012 — Descartar monstruos

**Estado:** especificación aprobada por el usuario. El plan requiere aprobación antes de implementar; no se autoriza ningún cambio de esquema.

## Objetivo

Permitir que el jugador descarte una chica monstruo de su colección y reciba el recurso correspondiente a su tipo. El servidor determina la recompensa y es la autoridad sobre la operación.

## Alcance

- Añadir una acción para liberar un ejemplar propio, con confirmación previa y un resultado que muestre la cantidad realmente recibida. La interfaz usará «Liberar» en español y «Release» en inglés, no «Descartar».
- Situar el botón de liberación en la esquina superior derecha de la tarjeta de información del monstruo en Home. No añadir esa acción a las tarjetas de resultado de fusión o eclosión.
- Tomar como referencia los cambios actuales del usuario en el botón de papelera y el modal de descarte de huevos, conservando su diseño y los recursos gráficos existentes.
- Añadir un endpoint protegido para descartar el ejemplar seleccionado. Su dirección y contrato concretos se definirán en el plan antes de implementar.
- Incorporar una función reutilizable en el backend que determine el tipo de recurso correspondiente a un tipo de monstruo. Se pretende reutilizarla en futuras expediciones, sin implementar ahora combate ni recompensas de expedición.
- Tras completar la operación, actualizar colección, detalle, contador y recursos afectados. Ofrecer estados de carga y error, textos en inglés y español y controles utilizables con teclado.
- Evitar acciones duplicadas. Si se pierde la respuesta, no reenviar automáticamente ni afirmar un resultado: recuperar las lecturas afectadas y permitir reintentarlas si fallan, con el mismo límite temporal aceptado para huevos y fusión.

## Datos existentes

- `monster_species.type` guarda el identificador de tipo de la especie; `users` guarda los saldos de `crystals`, `mushrooms` y `souls`.
- El esquema y los servicios actuales no contienen una asignación implementada de tipo a recurso. `database.md` la identifica como regla pendiente, no como tabla existente.
- El JSON de catálogo actual usa `slime`, `scales`, `fur`, `normal`, `feathers`, `quills` y `synthetic`. En el frontend se presenta `feather`/`feathers` como `wings`; la asignación del backend debe basarse en los identificadores reales y resolver explícitamente los casos no reconocidos.
- No se propone crear una tabla ni modificar la base de datos para esta relación. La función y su ubicación concreta se justificarán en el plan; cualquier cambio de esquema requiere aprobación aparte.

## Seguridad e integridad

- Solo se puede descartar un ejemplar perteneciente al jugador autenticado. Un ejemplar ajeno o inexistente no debe revelar información de otra cuenta.
- La eliminación del ejemplar y el abono de la recompensa deben ser una sola operación atómica; ante un error no debe quedar solo una de las dos acciones aplicada.
- Una petición repetida o concurrente sobre el mismo ejemplar no puede conceder la recompensa más de una vez. Los recursos deben permanecer dentro de los límites seguros existentes.
- Reutilizar las protecciones actuales de sesión, origen, CSRF y respuestas seguras. No confiar en un propietario ni en una recompensa enviados por el navegador.

## Fuera de alcance

- Expediciones, combate y sus reglas de recompensa.
- Cambios de infraestructura o uso de la base real para pruebas.
- Nuevos sistemas de catálogo o migraciones no acordadas.

## Reglas acordadas

| Tipo en el backend | Recurso |
| --- | --- |
| `normal` | Almas (`souls`) |
| `feathers` | Cristales (`crystals`) |
| `scales` | Cristales (`crystals`) |
| `synthetic` | Cristales (`crystals`) |
| `fur` | Almas (`souls`) |
| `slime` | Hongos (`mushrooms`) |
| `quills` | Hongos (`mushrooms`) |

- La cantidad es `5 × tier`, con una variación entera de −2 a +2. Por ejemplo, para tier 2 los resultados posibles son 8, 9, 10, 11 y 12.
- Los cinco valores posibles de la variación tienen la misma probabilidad.
- El backend trata `feather` como equivalente de `feathers` para esta asignación: ambos corresponden a cristales.
- Se puede liberar cualquier ejemplar propio, incluso si está cansado o es el último de la colección.
- Si el tipo no tiene asignación, informar de un error seguro sin consumir el monstruo ni conceder recursos.

## Modal de liberación

- **Confirmación:** título «Let the monster girl go?» / «¿Dejar ir a la chica monstruo?» y texto más pequeño «Releasing this monster will give you resources based on her type and cannot be undone.» / «Al liberarla recibirás recursos según su tipo. Esta acción no se puede deshacer.». Incluir botones para cancelar y liberar.
- **Resultado exitoso:** título «Monster girl released!» / «¡Chica monstruo liberada!» y texto «Your monster girl will miss you! But she left you these resources:» / «¡Tu chica monstruo te echará de menos! Pero te ha dejado estos recursos:». Mostrar el recurso y la cantidad realmente recibidos, junto con un botón para cerrar.
- Usar las traducciones de la aplicación y adaptar la presentación al modal de huevos que ha modificado el usuario. El mensaje de éxito solo se muestra cuando el servidor confirma la operación.

## Criterios de aceptación

- [ ] La relación tipo–recurso y la fórmula acordadas se aplican, incluida la distribución uniforme y el caso `feather`.
- [ ] El jugador confirma el descarte y ve únicamente la recompensa concedida por el servidor.
- [ ] Propiedad, sesión y protección de escritura se comprueban; fallos y concurrencia no producen pérdida sin recompensa ni pagos duplicados.
- [ ] Colección, detalle, contador y recursos se recuperan correctamente, incluidos errores y respuestas perdidas.
- [ ] Interfaz probada en inglés/español, móvil/escritorio y con teclado; backend probado con SQLite desechable, sin tocar la base real.
