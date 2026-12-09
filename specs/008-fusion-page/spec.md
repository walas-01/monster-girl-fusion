# 008 — Página de fusión

**Estado:** especificación aprobada; plan pendiente de aprobación. Las comprobaciones pendientes de las funciones 006 y 007 permanecen abiertas.

## Objetivo

Permitir al jugador seleccionar dos monstruos de especies distintas y fusionarlos para obtener un nuevo ejemplar cuando exista una receta. La selección se hace desde una nueva página de fusión accesible desde la navegación inferior. Referencias: `references/fusion_page.png` y `references/fusion_page_modal.png`.

## Página y selección

- La navegación inferior permite entrar en Fusión y volver a Home. La página mantiene visibles la barra superior compartida con recursos y usuario y la navegación inferior. Huevos queda fuera de esta función.
- La primera tarjeta muestra los dos ejemplares seleccionados. Cada posición sin seleccionar usa `frontend/public/monsters/default.png` mediante el componente de imagen de monstruos. La tarjeta y el botón **Fuse / Fusionar** se iluminan con el color principal únicamente cuando hay dos ejemplares seleccionados; el botón no permite solicitar una fusión incompleta.
- Debajo se muestra la colección real del jugador para seleccionar monstruos. Al tocar o activar un item con teclado se selecciona y se resalta de forma reconocible, sin depender solo del color.
- Hay dos posiciones de selección. Una vez llenas, seleccionar un tercer ejemplar elegible reemplaza el primero; seleccionar un cuarto reemplaza el segundo, y así sucesivamente, alternando la posición reemplazada. La selección se refiere a instancias concretas.
- No se permite seleccionar dos veces la misma instancia ni mantener seleccionados dos ejemplares de la misma especie. El servidor aplica las mismas restricciones, independientemente de la interfaz.
- Al tocar un ejemplar ya seleccionado se deselecciona. Si se intenta seleccionar otro ejemplar de una especie ya seleccionada, se rechaza esa selección sin sustituir el existente.
- La lista permite ordenar por tier ascendente, tier descendente y tipo, igual que Home. La referencia incluye también filtro y estrellas, pero no se solicitan como funcionalidad ni reglas en esta spec; no inventarlos.
- Carga, lista vacía y errores se distinguen y ofrecen mensajes localizados; un error no se interpreta como colección vacía. La disposición debe ser usable en móvil y escritorio, con scroll, teclado y foco visible apropiados.

## Ejecución de la fusión

- Al pulsar **Fusionar**, se envían los IDs de los dos ejemplares al backend. El usuario se determina a partir de la sesión autenticada, no de una identidad enviada por el cliente.
- El backend valida que ambos IDs correspondan a ejemplares distintos que siguen perteneciendo al jugador, que sus especies sean distintas y que exista una receta para la pareja. El orden de los padres no altera la receta.
- Si existe una receta válida, se crea una instancia del resultado para ese jugador y se eliminan definitivamente las dos instancias utilizadas. Estas operaciones deben ser atómicas: un fallo no deja monstruos consumidos sin resultado ni un resultado sin consumir ambos padres.
- Si no existe una receta, no se elimina ni se crea ningún monstruo; se muestra el mensaje correspondiente en el modal. Los ejemplares cansados pueden fusionarse, conforme a `project.md`.
- La autoridad sobre el resultado, sus estadísticas y los cambios de colección es el backend. La regla original de esta función fue sustituida por la spec 009: HP, ATK y SPD se eligen uniformemente entre los enteros dentro de ±20 % de su base; AIM, entre los enteros no negativos dentro de ±1. Los sorteos son independientes.
- La creación de ejemplares con esta regla debe ser reutilizable dentro del dominio de monstruos: no debe quedar acoplada exclusivamente a la fusión, porque la futura incubación de huevos también creará monstruos. La incubación no se implementa en esta función.
- Evitar que pulsaciones repetidas o peticiones concurrentes consuman o creen ejemplares más de una vez. Durante la solicitud no se permite volver a enviarla ni cambiar la selección. Si se pierde la respuesta, no afirmar que falló ni reintentar automáticamente una operación que podría haber tenido éxito; permitir recuperar el estado real de la colección e informar al jugador.
- Una sesión inválida, un ejemplar ya consumido o ajeno y un fallo de almacenamiento se gestionan sin exponer datos privados ni presentarse como «receta inexistente». Un fallo no debe dejar cambios parciales.

## Modal y actualización de la colección

- Tras una fusión exitosa, mostrar un modal con mensaje localizado de éxito y los datos reales del ejemplar obtenido: imagen, nombre, tier, tipo y estadísticas, como la primera sección de detalles. Usar el mismo componente de presentación en ambos lugares; las recetas no forman parte de la información mostrada en el modal.
- Si no hay receta, mostrar en el modal un mensaje localizado en lugar de los datos de resultado. El modal se cierra con **Volver** y debe permitir uso con teclado, mantener el foco dentro y devolverlo a un control adecuado al cerrar.
- Tras una operación exitosa, la colección y el contador de monstruos deben reflejar los dos ejemplares consumidos y el nuevo resultado. Si falla una recarga, mostrar un error y permitir recuperación sin presentar una colección desactualizada como confirmada. No modificar los recursos por la fusión, salvo decisión posterior explícita.
- Tras una fusión exitosa se limpian ambas selecciones. Si no hay receta, se conservan para que el jugador pueda cambiar una. Ante un resultado incierto por pérdida de respuesta se informa al jugador y se recargan la colección y el contador antes de permitir otra fusión, sin repetir la petición automáticamente.

## Componentes reutilizables solicitados

- Extraer la presentación de la imagen, nombre, tier, tipo y estadísticas que ya existe en detalles de monstruo para reutilizarla allí y en el modal de éxito. Conservar la presentación y los cálculos visuales acordados para la función 007, incluido AIM como porcentaje.
- Crear un componente reutilizable para la cabecera y contenido de una sección de lista, como **Select Monsters / Seleccionar monstruos**. Debe aceptar texto, un icono opcional, indicar si se muestra la opción de ordenación y si el contenido inferior lleva borde y fondo.
- Usar el componente también en Home y en las secciones de recetas de detalles, además de la nueva página. El borde y fondo pertenecen al área indicada para cada uso: la lista de Home no los añade; la sección de recetas sí. Los controles de ordenación solo se muestran cuando correspondan y deben funcionar; no crear filtros ni controles decorativos sin comportamiento.
- La ubicación exacta y la distribución de responsabilidades entre estos componentes se concretan en el plan, respetando las convenciones del proyecto y sin cambiar estilos ajenos innecesariamente.

## Fuera de alcance

- Implementar huevos, incubación, expediciones, PvP o mecánicas sociales.
- Filtro de monstruos, estrellas o capacidad máxima inventada a partir de la referencia.
- Cambios de infraestructura de producción o cambios de esquema sin aprobación específica.

## Criterios de aceptación

- [ ] Se puede entrar a Fusión desde la navegación y volver a Home; barra superior y navegación permanecen disponibles.
- [ ] Las posiciones vacías usan la imagen predeterminada; solo dos selecciones distintas y de especies diferentes habilitan e iluminan la fusión.
- [ ] La selección sucesiva reemplaza alternativamente las dos posiciones y no permite la misma instancia ni dos ejemplares de la misma especie.
- [ ] El backend valida sesión, propiedad y receta; una receta válida consume exactamente dos ejemplares y crea exactamente uno de forma atómica. Una pareja sin receta no modifica la colección. La creación usa las variaciones de la spec 009 mediante lógica reutilizable para futuras fuentes de monstruos.
- [ ] El modal muestra el resultado real con presentación compartida, o el mensaje de ausencia de receta; **Volver** lo cierra y la colección y el contador se actualizan tras el éxito.
- [ ] Los casos de error, concurrencia y respuesta perdida no provocan consumo duplicado ni se presentan como un éxito o fallo confirmado sin evidencia.
- [ ] El componente reutilizable de sección se usa en Fusión, Home y detalles con las opciones de icono, orden y borde/fondo correspondientes.
- [ ] Se comprueban inglés/español, teclado, móvil y escritorio; las pruebas de backend usan datos desechables y documentan sus límites.

## Decisiones acordadas

- La creación compartida para futuras fuentes como huevos utiliza la variación actualizada por la spec 009.
- Un ejemplar seleccionado puede deseleccionarse; se rechaza seleccionar otro de la misma especie. Tras éxito se limpia la selección; si no hay receta se conserva.
- Se usan las mismas tres opciones de ordenación que en Home.
- Ante una respuesta perdida se comunica la incertidumbre y se recuperan colección y contador antes de permitir otra operación, sin reintento automático.
