# 005 — Home y resumen del jugador

**Estado:** especificación y plan aprobados. Lotes 1 y 3 implementados dentro de los límites del plan; lote 2 pendiente de las verificaciones restantes indicadas allí.

## Objetivo

Sustituir la Home técnica actual por la estructura visual principal del juego, tomando como referencia las imágenes de `references/`. Mostrar siempre, durante la navegación autenticada, la identidad del jugador, sus recursos reales y la cantidad de monstruos que posee. Permitir acceder al selector de idioma y cerrar sesión desde un modal de usuario.

Esta función prepara la presentación común de las vistas del juego; todavía no implementa la colección ni otras funciones jugables.

## Referencias visuales

- `references/homePage_1.png`: disposición de la barra superior, el espacio central y la navegación inferior.
- `references/homePage_2.png`: modal de usuario y oscurecimiento del contenido situado detrás.

Las imágenes son referencias de estilo y disposición, no de datos reales: no se usarán sus nombres, recursos ni cantidades como datos del jugador. Usar los iconos existentes del proyecto cuando correspondan. Mantener la estética oscura con acentos morados y una interfaz adaptable a móvil y escritorio.

## Comportamiento visible

### Home y barras

- Al entrar con una cuenta completa, se muestra la Home en `/`.
- La barra superior muestra el icono de usuario, el username confirmado, la cantidad real de monstruos y los recursos: cristales, hongos y almas.
- La barra superior permanece visible durante la navegación por las vistas autenticadas del juego, también al desplazarse por su contenido. La pantalla de acceso y elección inicial de username no es una vista autenticada del juego.
- La futura visualización de una expedición es una excepción: no muestra la barra superior. Su presentación y navegación se concretarán cuando se implemente esa pantalla.
- La barra inferior muestra Home, huevos, fusión y expediciones, con Home identificada como vista activa. Las tres funciones aún inexistentes aparecen deshabilitadas; no abren rutas ni páginas vacías.
- El espacio central de Home queda vacío por ahora: no se muestra mensaje de bienvenida, lista de monstruos ni contenido ficticio.
- Se muestra la cantidad real de monstruos, sin capacidad máxima: la regla para calcularla todavía no está definida.

### Modal de usuario

- Al pulsar el icono de usuario de la barra superior se abre un modal como el de la segunda referencia, con el icono, el username, la selección de idioma y la opción de cerrar sesión.
- El fondo queda oscurecido mientras el modal está abierto. Un control visible permite cerrarlo sin cerrar sesión.
- El cambio de idioma actualiza los textos propios de la aplicación y mantiene la preferencia según el comportamiento existente. La pantalla de acceso conserva una forma de cambiar de idioma.
- Cerrar sesión reutiliza el comportamiento existente: se consulta el estado real de la sesión después de la operación y no se repite automáticamente ante una respuesta ambigua. Una vez confirmada la salida, se vuelve al acceso y se dejan de mostrar datos del jugador.
- El modal y sus controles son utilizables con teclado, tienen nombres accesibles y foco visible; al cerrarlo, el foco vuelve al control que lo abrió.

## Datos y actualización

- El backend es la autoridad para los recursos y el recuento. La interfaz no inventa cifras ni calcula saldos autoritativos.
- Después de confirmar una sesión de cuenta completa, la aplicación obtiene un resumen autenticado del jugador. La identidad utilizada para consultar los datos procede de la sesión del servidor, no de un identificador elegido por el navegador.
- La barra común conserva y presenta ese resumen mientras el jugador navega entre vistas autenticadas. La consulta puede repetirse para actualizarlo sin tener que iniciar sesión otra vez.
- Las futuras operaciones que modifiquen recursos o monstruos deberán provocar una nueva consulta del resumen al finalizar, incluida la reconciliación cuando el resultado de una operación sea ambiguo. Implementar expediciones, compras, desbloqueos o sus conexiones queda fuera de esta función.
- Mientras el resumen no está disponible se muestra un estado de carga comprensible, no ceros ficticios. Si falla su obtención, se informa del error y se ofrece reintentar; los datos anteriores, si se conservan, no deben presentarse como valores confirmados actuales.
- Al cerrar sesión o cambiar de cuenta se descartan los datos del jugador anterior y se ignoran respuestas obsoletas. Una sesión ausente, pendiente o caducada no puede obtener el resumen privado.
- La consulta solo devuelve los datos necesarios para esta presentación y no cambia recursos ni progresión. Sus respuestas no deben almacenarse en caché compartida.
- Las cuentas nuevas siguen comenzando con cero cristales, hongos y almas. La carga de la Home o un nuevo login **no reinicia** los valores existentes.

## Alcance y exclusiones

Incluye la estructura visual de Home, las barras comunes, el modal, la consulta autenticada de recursos y recuento, los estados de carga y error, localización en inglés y español y pruebas apropiadas.

Quedan fuera:

- Cargar o administrar el catálogo de especies.
- Entregar monstruos iniciales, crear ejemplares o mostrar la lista de monstruos del jugador; se abordarán en una especificación posterior.
- Calcular o mostrar capacidad máxima de monstruos.
- Implementar expediciones, huevos, fusión, compras, desbloqueos u otras vistas de juego.
- Mostrar datos de ejemplo como si fueran datos reales, crear páginas vacías o modificar infraestructura de producción.
- Completar los pendientes de interfaz y caducidad del lote 3 de la función 004, que se dejan para una revisión futura.

El esquema actual contiene los recursos en `users` y los ejemplares en `monsters`; para el alcance acordado no se prevé una migración. Si el diseño revelara un cambio de esquema o un contrato incompatible, deberá explicarse y aprobarse por separado.

## Criterios de aceptación

- [ ] Una cuenta autenticada ve Home con las barras y el modal conforme a las referencias, adaptados a móvil y escritorio; no aparecen saludo ni lista de monstruos.
- [ ] La barra superior presenta el username y los recursos y recuento obtenidos del servidor; no muestra una capacidad máxima ficticia.
- [ ] La barra superior permanece visible durante el desplazamiento y la navegación entre vistas autenticadas existentes; la navegación futura está visible pero deshabilitada.
- [ ] Abrir y cerrar el modal, cambiar idioma y cerrar sesión funcionan con ratón, tacto y teclado. Se conserva el comportamiento seguro de reconciliación de logout.
- [ ] La consulta autenticada devuelve solo el resumen del usuario de la sesión; una sesión anónima, pendiente, caducada o perteneciente a otra cuenta no permite leer datos ajenos.
- [ ] Las cuentas nuevas presentan sus valores reales iniciales; las cuentas existentes conservan sus recursos. El recuento refleja los ejemplares realmente asociados al jugador.
- [ ] La aplicación puede volver a consultar el resumen y actualizar la barra; carga, error, reintento, respuestas tardías y cambio o cierre de sesión no muestran datos inventados o de otra cuenta.
- [ ] Las traducciones propias existen en inglés y español; los controles y estados de carga/error son accesibles y la interfaz no presenta desbordamiento horizontal en móvil.
- [ ] Las pruebas cubren autorización, aislamiento entre jugadores, valores y recuento, actualización, carga y errores. Se declaran los límites de verificación reales.

## Decisiones pendientes

- Revisar las verificaciones pendientes del lote 2 según el plan aprobado.
