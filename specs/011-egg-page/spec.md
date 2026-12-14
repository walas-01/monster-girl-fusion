# 011 — Huevos de monstruo

**Estado:** especificación y plan aprobados; lote 1 implementado. Los lotes 2–4 están pendientes.

## Objetivo

Definir cuatro tipos de huevo editables por el administrador, permitir su obtención de prueba y ofrecer una página donde el jugador consulte, eclosione o destruya sus huevos. Las reglas, tiempos, capacidades, recompensas y resultados son responsabilidad del servidor.

Referencias: `references/eggs_page.png` para la interfaz y `references/tier_hatching_time.png` para los tiempos. Adaptar las tarjetas de imagen, tier, tiempo restante, progreso, eclosión y eliminación a la aplicación actual, conservando su barra y navegación compartidas. La referencia visual no añade mecánicas por sí sola.

## Catálogo y datos

- El administrador proporciona las cuatro definiciones, incluidas imágenes y duraciones por nivel, mediante un JSON y una importación manual comparable a la del catálogo de monstruos. No inventar arte final.
- Cada huevo es una instancia perteneciente a un jugador, con tier, fecha de adquisición y momento en que termina su incubación. Su imagen corresponde al tipo, no a una imagen individual distinta por instancia.
- Al obtener un huevo se determina su duración según tier y nivel de velocidad de incubación. Las mejoras posteriores no alteran el momento de finalización de huevos ya obtenidos. Para niveles mayores que 5 se utiliza la columna del nivel 5 sin modificar el nivel almacenado.
- Reimportar definiciones no debe borrar inventario ni alterar silenciosamente los tiempos ya guardados. Debe acordarse qué sucede con las imágenes y definiciones compartidas ya en uso.
- Las tablas actuales incluyen `eggs` con ID, propietario, tier, creación y tiempo listo; `player_progress` contiene niveles de capacidad e incubación. No existen actualmente una tabla real de tipos de huevo ni fórmulas implementadas para esos niveles. Los nombres de otras tablas y flujos antiguos que aparecen como históricos en `project.md` no deben tratarse como implementados.
- El usuario acepta una tabla `egg_types` para las cuatro definiciones editables y mantener `eggs` para las instancias. El plan debe presentar el esquema y la migración concretos para aprobación antes de implementarlos. No se propone una tabla de pools: la elegibilidad se deduce de las reglas siguientes.
- Al actualizar la imagen de una definición, los huevos de ese tipo muestran la nueva imagen. Sus fechas de creación y finalización permanecen intactas. No se elimina un tipo usado por huevos existentes.

## Obtención de prueba y capacidad

- Un comando local, como el de entrega de monstruos de prueba, recibe el nombre de usuario y la base seleccionada; no se crea un endpoint HTTP de entrega de prueba.
- La herramienta de prueba no debe estar disponible en producción y debe comprobar que existen la base, el usuario y los cuatro tipos de huevo.
- Comprobar la capacidad de huevos en el servidor. Si no hay espacio para los cuatro, entregar los que quepan empezando por el tier más bajo; informar cuántos se entregaron. Si no cabe ninguno, informar de que la capacidad está llena sin crear huevos.
- Capacidad inicial de **8 monstruos**, más **5 espacios por nivel** de capacidad de monstruos; capacidad inicial de **4 huevos**, más **3 espacios por nivel** de capacidad de huevos. La herramienta existente de entrega de monstruos de prueba ignora la capacidad máxima; esto no exime al comando de prueba de huevos ni a la eclosión de sus respectivas comprobaciones. La spec no crea todavía la pantalla o compra de mejoras ni la obtención por expedición.

## Consulta y visualización

- Una consulta autenticada devuelve únicamente los huevos propios, su tipo y los datos necesarios para representar su incubación y capacidad. No muestra huevos de otra cuenta.
- La página Mis Huevos muestra imagen, tier, tiempo restante y barra de progreso. El tiempo transcurre visualmente en el navegador, también tras refrescar la página; la decisión de si está listo corresponde siempre al servidor.
- La eclosión se habilita visualmente al llegar al tiempo mostrado; una discrepancia de reloj, sesión o estado se resuelve mediante la respuesta del servidor y una actualización de datos.
- Presentar estados de carga, vacío y error; diseño adaptable a móvil y escritorio, textos en inglés y español, y controles utilizables con teclado.

## Eclosión

- El jugador solicita eclosionar una instancia concreta. El servidor comprueba en una transacción que le pertenece, que está lista y que existe capacidad de monstruos.
- El resultado se elige entre especies del mismo tier numérico que el huevo que no sean resultado de ninguna receta de fusión. Los monstruos de tiers 5 y 6 solo se obtienen mediante fusiones, no de huevos. Se elige uniformemente entre las especies elegibles en el momento de la eclosión. Si no hay ninguna, informar del problema sin consumir el huevo.
- El servidor elimina el huevo y crea exactamente un monstruo mediante la creación compartida y sus estadísticas variables. Si ocurre un error, no queda un huevo consumido sin monstruo.
- Mostrar el monstruo obtenido y actualizar las colecciones y contadores afectados. Evitar solicitudes duplicadas; decidir explícitamente la recuperación ante una respuesta perdida, sin afirmar un resultado que el cliente no conoce.

## Destrucción

- Cada tarjeta permite solicitar la destrucción de cualquier huevo propio, esté listo o no. Mostrar un modal de confirmación antes de ejecutar la acción y, tras el éxito, otro con los recursos realmente recibidos.
- El servidor calcula la recompensa según tier y si el huevo está listo, y elimina el huevo y abona los recursos en una sola transacción. Una petición repetida no vuelve a otorgar recompensas.
- Para cada recurso (cristales, hongos y almas), se sortea de forma independiente un entero entre 0 y 3 inclusive, con igual probabilidad; se multiplica por el tier del huevo y se duplica si estaba listo. Por ejemplo, un huevo tier 3 listo puede dar 0, 6, 12 o 18 unidades de cada recurso. Si no estaba listo, el tiempo restante concreto no cambia la fórmula. El cliente no calcula una recompensa autoritativa.
- Si se pierde la respuesta, no asumir éxito ni reintentar automáticamente; definir cómo recuperar inventario y recursos y comunicar que el resultado exacto podría ser incierto.

## Fuera de alcance

- Implementar expediciones, obtención real de huevos por expedición, compra de mejoras, combate o funciones sociales.
- Crear arte final o modificar datos de jugadores existentes sin autorización.
- Implementar cambios de infraestructura de producción sin aprobación explícita.

## Criterios de aceptación

- [ ] El catálogo de cuatro tipos se importa y valida sin borrar huevos existentes; las decisiones de esquema e importación están aprobadas.
- [ ] La entrega de prueba está protegida, verifica capacidad y respeta el comportamiento acordado cuando no hay espacio.
- [ ] Mis Huevos muestra las instancias propias, el tiempo y progreso visuales, y maneja carga, vacío y error.
- [ ] Solo eclosiona un huevo propio listo si hay espacio y especies elegibles; la creación y el consumo son atómicos.
- [ ] Destruir requiere confirmación, abona exactamente lo acordado una sola vez y muestra los recursos recibidos.
- [ ] Se cubren sesión, propiedad, límites, concurrencia, temporizadores, errores y respuestas perdidas; se prueban inglés/español, teclado y diseños móvil/escritorio con datos desechables.

## Recuperación ante respuestas perdidas

Se aceptó informar de la incertidumbre y recargar los datos pertinentes sin reenviar la mutación, con el mismo límite temporal documentado para fusión: una lectura inmediata no demuestra que la petición anterior haya terminado.

### Estructura propuesta del JSON

El usuario ha completado `backend/src/database/egg-catalog.json` con las rutas de los cuatro tipos; los archivos de imagen existen. Los seis valores de `incubation_minutes` corresponden, en orden, a los niveles de velocidad 0–5. Las imágenes deben ser rutas locales bajo `frontend/public/`. El siguiente ejemplo muestra la estructura, no sustituye el contenido del archivo del usuario.

```json
{
  "eggs": [
    { "tier": 1, "image_path": "", "incubation_minutes": [1, 1, 1, 1, 1, 1] },
    { "tier": 2, "image_path": "", "incubation_minutes": [10, 5, 2, 1, 1, 1] },
    { "tier": 3, "image_path": "", "incubation_minutes": [30, 20, 5, 2, 1, 1] },
    { "tier": 4, "image_path": "", "incubation_minutes": [120, 60, 45, 20, 5, 1] }
  ]
}
```

No se proponen nombres de huevo traducidos porque la pantalla solicitada identifica cada tipo por su tier. Si se requieren nombres o descripciones, deben definirse antes de fijar el contrato.

### Tiempos de incubación de la referencia

Duración en minutos al obtener el huevo; la columna corresponde al nivel de velocidad del jugador:

| Tier | Nivel 0 | Nivel 1 | Nivel 2 | Nivel 3 | Nivel 4 | Nivel 5 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 1 | 1 | 1 | 1 | 1 | 1 |
| 2 | 10 | 5 | 2 | 1 | 1 | 1 |
| 3 | 30 | 20 | 5 | 2 | 1 | 1 |
| 4 | 120 | 60 | 45 | 20 | 5 | 1 |
