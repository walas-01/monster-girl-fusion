# 006 — Catálogo de monstruos y colección en Home

**Estado:** especificación y plan aprobados; implementación en curso. Las verificaciones pendientes se registran en el plan.

## Objetivo

Permitir mantener las especies y recetas de fusión mediante un único archivo JSON y cargarlas manualmente en SQLite, sin convertir los cambios de contenido en migraciones. Mostrar en Home las instancias de monstruos pertenecientes al jugador autenticado, usando las referencias visuales de `resources/`.

También se dispondrá de un comando de desarrollo para entregar ejemplares de prueba a un jugador y poder probar la lista y futuras funciones.

## Estado de partida

- Las tablas `monster_species`, `monster_recipes` y `monsters` ya están definidas. No existe todavía el importador de catálogo, el comando de entrega de prueba ni una consulta para listar los monstruos de un jugador.
- `monster_species` contiene datos compartidos de cada especie; `monsters` guarda ejemplares concretos de un jugador con sus propias estadísticas. Una misma especie puede tener varias instancias, incluso para el mismo jugador.
- Existe un JSON editable de ejemplo en `backend/src/database/monster-catalog.json`. Su contenido es ficticio y sus iconos son provisionales; no se debe tratar como catálogo definitivo ni cargarlo automáticamente.
- La barra compartida de la función 005 ya muestra el recuento de monstruos. Sus verificaciones pendientes, así como las de la función 004, permanecen separadas salvo la integración necesaria para esta función.

## 1. Catálogo JSON e importación

### Archivo de catálogo

- Usar un único JSON editable que describa las especies y las recetas de cada una. Cada especie tiene un identificador estable, nombres en inglés y español, tier, tipo, aspecto opcional, estadísticas base, ruta de imagen y una lista `recipes`.
- Cada receta contiene `parent1` y `parent2`: los identificadores de las dos especies que producen la especie que contiene la receta. Una especie puede tener ninguna, una o varias recetas; la ausencia de recetas se representa con una lista vacía.
- Los identificadores de especies y padres son datos técnicos, no nombres traducidos. Las rutas de imagen deben ser utilizables por el frontend sin depender de una ruta local de una máquina.
- Los valores del JSON de ejemplo no son reglas de balance. En particular, los ejemplos actuales de AIM igual o superior a 10 mostrarían 95%; el usuario puede sustituirlos por los valores deseados.

### Comando de importación

- Un comando manual ejecuta un script independiente del flujo de rutas, controladores y servicios HTTP. No se ejecuta automáticamente al iniciar la aplicación ni durante una migración.
- El script añade las especies nuevas y actualiza las existentes por su `id`. Las especies que ya no estén en el JSON **no se eliminan automáticamente** de la base de datos.
- El JSON es la **fuente completa de recetas**: después de una importación exitosa, las recetas guardadas son exactamente las presentes en el archivo. Las recetas que se quitaron del JSON se pierden; se pueden cambiar sus parejas o resultados mediante el archivo.
- Una pareja de especies solo puede producir un resultado. Los dos padres deben ser distintos; invertir su orden representa la misma pareja. Varias parejas distintas pueden producir la misma especie.
- Validar el archivo completo y sus referencias antes de aplicar los cambios: no aceptar especies con IDs duplicados, datos incompatibles con el esquema, padres inexistentes ni parejas repetidas o conflictivas. Un error debe identificar el problema de manera comprensible.
- Las actualizaciones de especies y el reemplazo de recetas forman una sola operación: si falla la validación o la escritura, no se conserva una importación parcial. No borrar usuarios, sesiones, progreso ni ejemplares de jugadores al importar.
- Al actualizar nombre, imagen o tipo de una especie, sus ejemplares existentes muestran la información compartida actualizada. Cambiar estadísticas **base** no recalcula las estadísticas ya guardadas en los ejemplares existentes; los valores base actualizados se usarán al crear ejemplares de prueba posteriores.
- Las migraciones mantienen la estructura de la base de datos, no la carga ni actualización ordinaria del catálogo. No se modifican migraciones anteriores para actualizar monstruos.

## 2. Comando manual para ejemplares de prueba

- Ofrecer un comando separado, destinado a desarrollo, que entregue a un jugador existente un ejemplar por cada especie cargada en `monster_species`. No crear un endpoint público para esta operación.
- Exigir que quien lo ejecuta indique explícitamente la base de datos de prueba y el username; no seleccionar silenciosamente la base habitual. Bloquear su ejecución en producción.
- Si el usuario no existe o el catálogo está vacío, fallar con un mensaje claro y sin crear ejemplares.
- Cada ejecución **añade** una instancia por especie, incluso si el jugador ya posee ejemplares de esa especie. No elimina los monstruos existentes.
- Los ejemplares de prueba usan las estadísticas base de la especie en el momento de la entrega. La operación es atómica: un fallo no deja una entrega parcial.
- Esta herramienta no es la entrega inicial del juego: no marca `starters_granted_at` ni define qué especies o estadísticas recibirán los jugadores al empezar. No se ejecuta al iniciar sesión o crear una cuenta.

## 3. Colección de monstruos en Home

### Consulta

- Home solicita al backend los monstruos del jugador autenticado. El servidor determina la identidad a partir de la sesión; no se aceptan IDs enviados por el cliente para consultar la colección de otra persona.
- La respuesta contiene todos los ejemplares del jugador y los datos necesarios para la lista. Combina la información compartida de su especie con las estadísticas propias de cada instancia. Dos ejemplares de la misma especie se muestran como elementos separados.
- Una sesión anónima, pendiente o caducada no accede a la colección. Las respuestas privadas no se almacenan en caché compartida. Fallos de red o de datos no se presentan como una colección vacía.
- La interfaz contempla carga, error con posibilidad de reintento y colección realmente vacía, con textos localizados en inglés y español. Al abandonar la vista, cerrar sesión o cambiar de usuario, las respuestas obsoletas no deben mostrar datos de otra cuenta.

### Lista y ordenación

- Usar `resources/01_home_page_list.png` para la composición de la sección y `resources/02_monster_item_for_list.png` para cada item. Conservar la barra superior y la navegación compartidas de la función 005.
- La sección se titula **«My Monsters» / «Mis monstruos»**. Contiene la lista desplazable y un indicador de desplazamiento a la izquierda como en la referencia, sin impedir el uso con teclado, rueda o tacto.
- En móvil, los items se presentan en una columna; en pantallas más anchas, en dos columnas.
- Ofrecer ordenación por tier ascendente, tier descendente y tipo. Al cambiar el orden no se pierden ni duplican ejemplares; el servidor sigue siendo la autoridad de sus datos.
- Cada item muestra imagen, nombre localizado, tier en letra, tipo y las estadísticas propias HP, ATK, SPD y AIM con sus iconos. El recuento de la barra superior sigue reflejando la colección real; no mostrar una capacidad máxima inventada.
- El item presenta una flecha a la derecha y se diseñará para que toda su superficie pueda abrir los detalles. La vista, ruta y comportamiento de detalles se implementarán en la **spec 007**; en esta función no se crea una página vacía ni se simula una navegación operativa.
- No se añade automáticamente el saludo ni el filtro que aparecen en la referencia: aún no se han solicitado como funcionalidad de esta spec.

### Tier y AIM

| Tier guardado | Tier mostrado |
| --- | --- |
| 6 | S |
| 5 | A |
| 4 | B |
| 3 | C |
| 2 | D |
| 1 | E |

- Mostrar AIM como probabilidad de acierto sin decimales, redondeada al entero más cercano: `redondear(66 + mín(AIM, 10) × 2,9)`.
- Ejemplos: AIM 0 muestra 66%, AIM 5 muestra 81% y AIM 10 o superior muestra 95%. AIM puede ser superior a 10; solo se limita la probabilidad. La presentación no modifica la estadística guardada ni implementa combate.

## 4. Accesibilidad y localización

- Todos los textos propios, controles y estados de la interfaz tienen traducciones en inglés y español. Los nombres de especie proceden del catálogo en el idioma seleccionado.
- La lista y la ordenación deben poder utilizarse mediante teclado y tacto, con etiquetas comprensibles, foco visible y mensajes de carga y error accesibles. Mantener una presentación usable en móvil y escritorio sin desbordamiento horizontal de la página.
- Las imágenes y los iconos deben tener alternativas accesibles apropiadas; las estadísticas deben poder identificarse sin depender exclusivamente de sus iconos o colores.

## 5. Fuera de alcance

- La vista de detalle, su ruta y la navegación al seleccionarla: spec 007.
- Reglas de fusión ejecutable, expediciones, combate, recompensas, compras y entrega automática de iniciales.
- Borrar o reiniciar automáticamente la base de datos, usuarios o progreso. El usuario acepta que los datos de prueba puedan perderse durante desarrollo, pero eso no autoriza operaciones destructivas fuera del reemplazo de recetas acordado.
- Pantallas o datos de jugadores ficticios presentados como reales, infraestructura de producción y cambios de credenciales.

## 6. Criterios de aceptación

- [ ] Un único JSON válido permite añadir y actualizar especies y definir cero o varias recetas por especie mediante un comando manual independiente de la API y de las migraciones.
- [ ] La importación conserva especies omitidas y reemplaza exactamente el conjunto de recetas por el del JSON. Entradas inválidas, referencias inexistentes o parejas duplicadas hacen fallar toda la operación sin cambios parciales ni pérdida de datos de jugador.
- [ ] Actualizar datos compartidos de especies no altera las estadísticas de los ejemplares ya existentes; se reflejan los nombres, tipos e imágenes compartidos actualizados.
- [ ] El comando de desarrollo exige base y username explícitos, no funciona en producción y añade un ejemplar por especie en cada ejecución, con estadísticas base y sin modificar la marca de iniciales. Fallos no dejan entregas parciales.
- [ ] Home solicita y muestra todas las instancias de la cuenta autenticada, incluidas varias de la misma especie; otra cuenta o una sesión no válida no puede consultar datos ajenos.
- [ ] La sección, la lista y los items se corresponden con las referencias dentro del alcance aprobado. Las tres opciones de ordenación funcionan y los estados vacío, carga y error son distinguibles.
- [ ] Tier y AIM se muestran con las equivalencias y el redondeo acordados; los datos guardados no se alteran al presentarlos.
- [ ] La interfaz es usable en inglés y español, con teclado y en móvil; el acceso al detalle queda claramente pendiente de la spec 007.
- [ ] Las pruebas verifican importación y rollback, entrega manual y repetición, autorización y aislamiento, ordenación, presentación y errores usando datos desechables. Se documentan los límites de verificación.

## 7. Decisiones pendientes para el plan

- Definir y aprobar el contrato exacto de la consulta, la forma de ejecutar los comandos y su protección frente a una base equivocada, y los archivos afectados.
- Concretar el comportamiento visual del item antes de que exista la vista de detalles, sin ofrecer una acción que parezca funcional y no lo sea.
- Concretar los desempates y el criterio de ordenación por tipo, así como el tratamiento de un archivo de catálogo vacío antes de reemplazar recetas.
- Revisar las restricciones de despliegue y los riesgos de cambiar el conjunto completo de recetas, incluida la elegibilidad de especies para huevos cuando esas funciones se implementen.
