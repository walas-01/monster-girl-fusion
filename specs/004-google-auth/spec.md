# 004 — Acceso con Google y elección inicial de username

**Actualización (2026-11-30):** la UI técnica y la navegación ya están conectadas. El usuario confirmó manualmente el acceso real con Google, la elección de username, logout, acceso posterior y recargas. El lote 4 está completado dentro de los límites de instalación e integración controlada documentados en plan.md. La revisión del lote 3 sigue abierta: falta un aviso específico de caducidad y completar las pruebas indicadas en el plan. Los párrafos de estado inmediatamente siguientes describen etapas anteriores.

**Estado:** alcance aprobado; lotes 1–2 completos dentro de los límites de verificación de plan.md. Existen los cinco endpoints /api/auth (session/csrf/google/username/logout), verificación oficial Google, identidad pendiente persistente y creación atómica de cuenta/progreso con los valores aprobados. Pruebas de seguridad, caducidad, concurrencia, recuperación, errores y reinicios de procesos fuente/compilado completadas; todavía no hay UI. Suite actual: 328 correctas/dos omisiones POSIX/cero fallos (330 casos); tipos/build correctos. JWT RSA locales/certificados/transporte controlados verifican rechazo, caché y aborto real por timeout de cinco segundos sin reintentos, no una cuenta o red real de Google. Sin migraciones ni cambios de datos reales/.env/infraestructura. Lotes 3–4 pendientes; HTTPS desplegado, Linux ARM64 y Google real no verificados.

**Ampliación de navegación aprobada:** el usuario solicitó el primer paso del plan actualizado. React Router y el esqueleto provisional de `/login` y `/` ya están instalados; todavía no hay selección por sesión ni interfaz de autenticación conectada. El trabajo en `api.ts`, `google.ts` y traducciones se conserva y no completa el lote 3. La auditoría completa informa 11 avisos altos de dependencias de desarrollo existentes; producción sin dependencias de desarrollo: cero avisos al comprobar.

## Objetivo

Permitir identificarse con Google, elegir un username permanente en el primer acceso y recuperar después la misma cuenta mediante una sesión persistente. Incluir una interfaz técnica mínima en inglés y español para completar y comprobar el flujo, sin diseñar todavía las pantallas del juego.

La autenticación establece quién es el jugador. No concede monstruos, huevos, recursos, mejoras ni acceso a funciones de juego aún inexistentes.

## Estado de partida observado

- Las funciones 001–003 están completas. Backend Express/TypeScript con health/errores JSON, SQLite, dos migraciones y arranque/cierre propio. Frontend React/Vite/TypeScript/Tailwind, traducciones tipadas, selector de idioma y preferencia en localStorage.
- Existen users, player_progress y sessions, pero todavía no hay login, adaptador de sesiones, endpoints de cuenta ni integración Google. Las notas antiguas de project.md no son implementación ni aprobación de sus contratos/versiones.
- users.username es obligatorio y único sin distinguir mayúsculas ASCII: la cuenta debe crearse después de elegirlo, no insertarse primero con NULL o un nombre provisional.
- Los recursos y tres niveles de mejora aceptan cero. highest_expedition_difficulty representa la mayor dificultad **desbloqueada** y solo acepta 1–4; 0 no está permitido. starters_granted_at admite NULL para indicar entrega inicial no realizada.
- La sesión y la identidad pendiente deben sobrevivir al reinicio del backend; no se admite guardar estado esencial solo en memoria. Se reutilizará la base existente, sin una base adicional para autenticación.

## Flujo visible

1. Al abrir la aplicación se consulta el estado de la sesión. Mientras se desconoce, se muestra una comprobación localizada; un error de red no se interpreta como cierre de sesión.
2. Sin sesión válida aparece la opción de acceder con el botón oficial de Google y el selector de idioma. No se pide contraseña ni se crea un formulario que imite el acceso de Google.
3. Después de verificar Google:
   - Una identidad ya registrada recupera su cuenta, sin pedir otro username ni reinicializar sus datos.
   - Una identidad nueva pasa a una pantalla/formulario mínimo de elección de username. Haber verificado Google no equivale a tener una cuenta del juego completa.
4. Se presenta el formato permitido y un campo etiquetado para el username. Los errores de validación, nombre ocupado y sesión de registro caducada son comprensibles y localizados.
5. Al confirmar un username disponible se crean cuenta y progreso juntos, con los valores iniciales acordados, y se establece la sesión de la cuenta. Un fallo no deja una cuenta sin progreso ni una fila de usuario incompleta.
6. La vista de sesión iniciada muestra una confirmación mínima con el username y un control para salir; no es un dashboard ni una colección. No es necesario mostrar email, foto de Google, saldos ni inventario.
7. Al salir se invalida la sesión propia de la aplicación y se vuelve al acceso. No se promete cerrar la sesión global de Google ni revocar permisos de otros servicios.

Cancelar Google no crea cuentas. La elección pendiente puede abandonarse mediante salida/cancelación; su vencimiento obliga a volver a identificarse. Una recarga o un reinicio del backend conserva el paso pendiente mientras siga vigente. La UI no muestra un formulario de username durante el acceso de una cuenta que ya lo eligió.

## Alcance

### Identidad Google y seguridad de acceso

- Google es el único proveedor en esta función, mediante Google Identity Services. Se propone acceso explícito con botón y callback/popup; sin One Tap, autoselección ni acceso a Drive/Gmail u otras APIs.
- El backend verifica firma, emisor, audiencia y vencimiento del ID token, exige identidad válida y email verificado y usa sub como vínculo estable. Email, nombre o un ID enviado libremente por el navegador no autorizan una cuenta ni permiten vincular cuentas diferentes.
- La identidad pendiente de username se deriva exclusivamente de una verificación Google válida y se conserva de forma limitada en el servidor. El navegador no puede sustituirla por otra al enviar un username. No es necesario conservar el ID token bruto una vez verificado.
- Se protegen login, confirmación de username y logout contra CSRF, incluido login CSRF, y se valida el origen permitido. El plan concretará el mecanismo según el flujo elegido; no basta con asumir que CORS o SameSite resuelven todos estos casos.
- Se renueva el identificador de sesión al pasar a un contexto autenticado para prevenir fijación de sesión. No se reutiliza un estado pendiente como autorización completa ni se comparten identidades entre sesiones.
- Respuestas de autenticación no cacheables; no devolver ni registrar tokens, secretos, datos de sesión o errores internos de Google. Los fallos de verificación/almacenamiento deben rechazar el acceso, no permitirlo por defecto.

### Username y creación de cuenta

- Se adopta la política ya documentada: quitar espacios de los extremos; 3–20 caracteres ASCII entre letras, números y guion bajo, con al menos una letra o número. No se traduce el username.
- Unicidad sin distinguir mayúsculas/minúsculas; conservar la escritura elegida al guardarlo. Si otro jugador lo toma durante la confirmación, devolver nombre ocupado y mantener la posibilidad de elegir otro mientras la identidad pendiente sea válida.
- Username permanente: no se puede modificar mediante un nuevo login o la repetición del formulario. No se obtiene automáticamente del perfil Google.
- La confirmación crea exactamente una cuenta por sub y una fila de progreso relacionada, de forma atómica. Concurrencia/repetición no duplica cuentas, reinicia recursos ni cambia un username ya confirmado. Si la misma identidad completó el registro en otra pestaña, recuperar la cuenta existente en lugar de sobrescribirla.
- No añadir una ruta pública de búsqueda de cuentas, un comprobador de disponibilidad en cada pulsación ni un sistema genérico de perfiles. La confirmación del formulario es suficiente para comprobar disponibilidad.

### Valores iniciales

| Campo | Valor de una cuenta nueva | Estado |
| --- | --- | --- |
| users.crystals | 0 | Solicitado; compatible con el esquema. |
| users.mushrooms | 0 | Solicitado; compatible con el esquema. |
| users.souls | 0 | Solicitado; compatible con el esquema. |
| player_progress.monster_capacity_level | 0 | Solicitado; nivel sin mejoras, no significa capacidad de cero monstruos. |
| player_progress.egg_capacity_level | 0 | Solicitado; nivel sin mejoras, capacidad base futura. |
| player_progress.incubation_speed_level | 0 | Solicitado; nivel sin mejoras, duración base futura. |
| player_progress.highest_expedition_difficulty | 1 (Easy) | Aprobado; conserva el esquema actual. No implica una victoria. |
| player_progress.starters_granted_at | NULL | No se han entregado iniciales; no usar 0 como fecha ficticia. |

IDs, identidad, username, email verificado y fecha real de creación se guardan con sus valores correspondientes; «progreso en cero» no significa sustituirlos por cero. No se crean monstruos/huevos ni se marca entrega de iniciales. Login y recuperación de sesión nunca vuelven a aplicar los valores iniciales a una cuenta existente.

### Sesiones persistentes y estado actual

- Mantener sesiones propias de la aplicación mediante cookies opacas HttpOnly y almacenamiento persistente en la tabla sessions existente; no guardar ID tokens, sesión, perfil o recursos en localStorage, sessionStorage o URLs. localStorage sigue limitado a la preferencia de idioma ya aprobada.
- Cookies con SameSite y alcance apropiados, Secure bajo HTTPS/producción, sin confiar indiscriminadamente en cabeceras de proxy. El plan debe mantener desarrollo local viable sin debilitar producción ni crear infraestructura.
- Separar los estados: sin acceso válido, identidad verificada pendiente de username y cuenta completa. Solo la última autoriza futuras operaciones de jugador.
- Consultar el estado actual devuelve únicamente lo necesario para la UI. La sesión no es una copia autoritativa del perfil/recursos: verificar la cuenta actual antes de autorizar operaciones.
- Vencimiento finito y explícito aprobado: sesión autenticada de siete días de duración absoluta, identidad pendiente y contexto anónimo de seguridad de hasta quince minutos. Consultar la sesión no extiende su vida. El plan concreta configuración y verificación de los plazos.
- Logout invalida el registro servidor y limpia la cookie; una sesión caducada/inexistente o una cuenta que ya no existe no puede autorizar. La limpieza de sesiones no debe cerrar la conexión compartida ni impedir el cierre ordenado del backend.

### UI mínima y localización

- Estados visibles: comprobación de sesión, acceso Google, username pendiente, confirmación en curso, cuenta iniciada, cierre y errores recuperables. Evitar dobles envíos; ignorar callbacks/respuestas obsoletos tras salida o cambio de intento.
- Ante una respuesta perdida de creación/login/logout, consultar el estado real antes de ofrecer repetir una mutación; no reintentar automáticamente acciones que podrían haber tenido éxito. Conservar un username escrito ante error recuperable, pero limpiar identidad/datos de un flujo abandonado cuando corresponda.
- Todos los textos propios, etiquetas, instrucciones y errores usan claves con traducciones en inglés y español. Conservar selección de idioma, prioridad de localStorage/navegador/inglés, documento lang/título y funcionamiento con almacenamiento bloqueado. Cambiar idioma no reinicia una operación ni descarta el username escrito.
- El botón Google usa las opciones oficiales de localización sin imitar su apariencia manualmente. Los diálogos externos de Google pueden seguir preferencias propias; no se promete traducir interfaces fuera del control de la aplicación.
- Mobile-first a 360 px y escritorio, etiquetas asociadas, teclado/foco visible, mensajes de error accesibles y botones deshabilitados durante su operación. Mantener React/TSX/Tailwind y las convenciones de atributos y tipos explícitos del usuario.
- Mantener la solución pequeña: ampliar estado/componentes/traducciones existentes y añadir solo separaciones necesarias. React Router está aprobado para las rutas indicadas; no se añade por defecto un store, framework de autenticación ni biblioteca visual.

### Navegación SPA aprobada

- Incorporar React Router para navegar entre dos vistas reales: `/login` (acceso y elección de username) y `/` (home técnica de sesión iniciada). La implementación se concretará en el plan.
- Sin sesión, dirigir al acceso. Una identidad pendiente permanece en la vista de username, también al recargar. Una cuenta completa llega a la home técnica, que muestra como mínimo el username y la opción de salir; no es todavía la pantalla final del juego.
- Al visitar o recargar una dirección, comprobar la sesión antes de decidir qué mostrar. Mientras no se conozca, mostrar un estado de comprobación; ante un fallo de red, mostrar error con opción de reintentar, **sin asumir logout ni mostrar la home como autorizada**. El backend sigue siendo la autoridad y las rutas de React no son una barrera de seguridad.
- Una persona autenticada que abra `/login` vuelve a la home. Al salir correctamente vuelve al acceso. Conservar el idioma y no descartar el username escrito solo por cambiarlo; mantener las protecciones contra respuestas o callbacks obsoletos y resultados ambiguos ya aprobadas.
- Las direcciones desconocidas mostrarán una respuesta de navegación comprensible y localizada, con una forma de volver a una vista válida. Usar navegación del navegador (atrás/adelante) sin exponer información de cuenta a un contexto no autenticado.
- Huevos, fusiones y expediciones son vistas futuras: **no crear rutas, pantallas vacías ni navegación de juego** para ellas en esta ampliación. Tampoco se añade inventario ni lógica de juego a la home técnica.
- La recarga directa de rutas debe funcionar en desarrollo. El plan evaluará el fallback de navegación para la arquitectura prevista y distinguirá qué queda sin verificar en producción; no se modificará Docker, Compose, Caddy ni cloud sin aprobación independiente. `/api` seguirá dirigido al backend y no debe convertirse en HTML de la SPA.

## Referencia visual y límites de diseño

Se aprobó una **UI técnica mínima** que sustituye el mensaje provisional por los estados de acceso/username/sesión, conservando la base oscura y los acentos actuales. No es una composición final de login, ilustración, menú o navegación del juego. No requiere un mockup final para este alcance; si se quiere una pantalla final, acordar primero referencias visuales y ampliar el diseño explícitamente. No generar imágenes ni crear una carpeta de referencias vacía.

## Configuración, datos y compatibilidad

- Configurar cliente web de Google y orígenes autorizados para el entorno. Solo el client ID puede ser público; no pedir al usuario pegar credenciales en la conversación ni guardar secretos en Git. Documentar qué configuración requiere realizar el propietario.
- Mantener frontend/backend separados, peticiones relativas /api y proxy de desarrollo existente. No introducir permisos de Google ajenos a identificación, un proveedor cloud de autenticación adicional ni una segunda base SQLite.
- El plan propondrá versiones verificadas de las dependencias necesarias, contratos HTTP y variables exactas; no reutilizar versiones, endpoints o adaptadores de notas históricas como si estuvieran aprobados.
- Conservar migraciones 1 y 2 sin cambios: la dificultad inicial 1 está aprobada y no requiere una migración. No cambiar esquema ni reglas de desbloqueo/capacidades reales por esta función.
- Documentar compatibilidad y límites de Linux ARM64, sesiones/cookies detrás de HTTPS y proxy de confianza limitada, persistencia y cierre. No modificar Docker/Compose/Caddy/cloud ni la .env real sin autorización separada.

## Exclusiones

- Login con contraseña/otros proveedores, vinculación de cuentas, edición de username, borrado de cuenta o gestión completa de perfil.
- Solicitar permisos para otros servicios Google, almacenar access/refresh tokens, One Tap o sincronización entre cuentas de la preferencia de idioma.
- Entrega de iniciales, inventario, catálogo, saldos editables, compras, mejoras, dificultades jugables, expediciones o balance de capacidades/tiempos.
- Pantallas finales, navegación del juego a huevos/fusiones/expediciones, dashboard, datos ficticios de jugadores o nuevos endpoints de juego para demostrar autorización. La navegación aprobada se limita a acceso y home técnica.
- Infraestructura de producción, bases del usuario, herramientas globales, migración de cuentas históricas o reescritura masiva de código/documentación anterior.

## Criterios de aceptación

- [ ] Especificación y plan aprobados, incluidas dificultad inicial, duraciones y cualquier migración/dependencia/contrato nuevo.
- [ ] Google inválido/caducado/de otra audiencia o sin identidad/email válidos no crea cuentas ni concede sesión de jugador; datos arbitrarios del navegador no autorizan.
- [ ] Primera identidad válida pasa a username sin crear users con NULL/nombres ficticios. Recarga/reinicio conservan el paso mientras no caduque; caducidad o cancelación no crea cuentas incompletas.
- [ ] Username valida las reglas, informa colisiones sin filtrar datos privados y se mantiene permanente. Confirmaciones concurrentes/repetidas no duplican ni sobrescriben cuentas.
- [ ] Cuenta y progreso nacen juntos con los valores iniciales aprobados; no se entregan objetos ni se marca entrega inicial. Accesos posteriores conservan todos los datos existentes.
- [ ] Sesiones sobreviven al reinicio, tienen vencimiento finito, identificadores renovados al autenticar, cookies seguras y logout efectivo. Ningún token/estado de autenticación se persiste en almacenamiento del navegador.
- [ ] Consulta de sesión distingue ausencia, onboarding y cuenta completa; fallos de red no se presentan como logout. Login/username/logout tienen protección de origen/CSRF y respuestas no cacheables.
- [ ] UI mínima funciona en ambos idiomas, conserva preferencia y texto escrito durante cambio de idioma, es usable con teclado/móvil e informa carga/error sin duplicar envíos ni aceptar respuestas obsoletas.
- [ ] Pruebas cubren éxito/fallo, reinicios, expiración, seguridad, concurrencia/atomicidad y recuperación tras respuestas ambiguas con bases temporales; limitaciones de Google real se declaran por separado.
- [ ] Tipos/lint/pruebas/build y la fundación existente siguen pasando; health conserva su contrato sin crear sesiones por petición.
- [ ] Documentación describe configuración Google, variables, cookies/persistencia, contratos y verificación/plataformas reales; no se modifican datos/.env/infraestructura sin aprobación.
- [ ] Acceso y home técnica tienen URLs navegables; recarga, atrás/adelante y direcciones desconocidas funcionan sin confundir fallo de red con logout ni mostrar una sesión no verificada. Identidad pendiente y sesión completa recuperan su vista correcta; `/api` conserva su contrato. Se documentan y prueban por separado los límites de fallback en producción.

## Decisiones aprobadas

1. **Dificultad inicial 1 = Easy desbloqueada:** recursos y niveles de mejora empiezan en cero; se conserva el esquema y el significado de mayor dificultad desbloqueada. Sin migración, victoria ni expediciones implementadas.
2. **Sesiones:** siete días absolutos para la cuenta y quince minutos para identidad pendiente/contexto anónimo. Lecturas sin prolongación automática.
3. **UI técnica mínima:** acceso, username y confirmación de cuenta en inglés/español; sin pantalla final ni gameplay. Referencias visuales finales requieren un alcance posterior.

**Siguiente paso:** retomar los pendientes del lote 3 cuando el usuario lo solicite; el lote 4 está completado dentro de sus límites documentados.
