# 006 — Plan de catálogo y colección de monstruos

**Estado:** plan aprobado. A petición del usuario, los scripts, `database.ts` y `migrations.ts` se sitúan en `backend/src/database/`; se conserva el JSON existente.

## 1. Enfoque

Trabajar en cuatro lotes: importación del catálogo, entrega manual de prueba, consulta autenticada y lista en Home. Los scripts no se ejecutan desde la API, al arrancar el servidor ni durante las migraciones. La vista de detalles, la entrega real de iniciales y las funciones de combate/fusión siguen fuera de alcance.

El JSON editable actual es `backend/src/database/monster-catalog.json`; se conserva como trabajo del usuario y no se sobrescriben sus datos de ejemplo o sus cambios. Su ubicación bajo `src` no significa que TypeScript copie el JSON al compilar: el importador recibirá explícitamente la ruta al archivo también en una instalación compilada.

## 2. Importación de especies y recetas

### Comando y archivos

Crear `backend/src/database/import-catalog.ts` como script autónomo: leerá y validará el JSON, abrirá SQLite, aplicará los cambios y cerrará la conexión. Se propone un único archivo porque no existe hoy una lógica compartida de catálogo y no necesitamos una capa nueva de servicios ni un archivo por validación. Se compilará con el backend para que pueda ejecutarse sin transportar el código fuente; no se monta ninguna ruta HTTP.

El comando recibirá **rutas explícitas** de base de datos existente y JSON, además de una confirmación explícita de que se reemplazarán todas las recetas. Ejemplo de interfaz propuesta, con nombres de opciones todavía sujetos a revisión durante la implementación:

```text
node dist/database/import-catalog.js --database <ruta> --catalog <ruta> --replace-recipes
```

No cargará `.env`, no elegirá la base predeterminada y no creará una base ausente. Reutilizará la apertura y configuración SQLite existentes, sin ejecutar migraciones: la base elegida debe haber sido inicializada previamente por el flujo normal. Requerir una base existente y la confirmación evita crear o vaciar por error una base por una ruta equivocada; aun así, quien ejecuta el comando debe revisar la ruta y mantener una copia de seguridad. No se añaden comprobaciones de enlaces o rutas reales que el proyecto no usa actualmente.

### Validación y escritura

- Leer y validar el JSON completo antes de modificar filas: objetos, campos y tipos necesarios, rangos compatibles con el esquema, nombres no vacíos, rutas de imagen locales portables, IDs únicos, recetas y referencias. No agregar dependencias de validación.
- Propuesta: los padres de cada receta deben estar definidos en **el mismo JSON**. Así el archivo completo se puede revisar antes de importar, aunque una especie omitida permanezca en SQLite. Distinguir esto de conservar esas especies: no se eliminan, pero sus recetas solo existirán si aparecen en el archivo.
- Rechazar `monsters: []` para evitar que un archivo vacío borre todas las recetas por accidente. Un catálogo no vacío con todas sus listas `recipes` vacías sí representa explícitamente cero recetas y, con `--replace-recipes`, las reemplaza por cero.
- Tratar `(A, B)` y `(B, A)` como la misma pareja; rechazar padres iguales, parejas repetidas y conflictos entre resultados. Guardar la pareja en el orden requerido por SQLite, sin depender del idioma o del orden de presentación.
- Tras validar, ejecutar una única transacción de escritura: insertar o actualizar especies por ID, conservar especies ausentes, sustituir el conjunto de recetas y confirmar. Un error revierte especies y recetas juntos; no usar `REPLACE` que borre y recree especies referenciadas. No tocar usuarios, progreso, sesiones ni instancias.
- Los cambios de nombres, tipo e imagen se leen desde la especie al consultar la lista; las estadísticas base nuevas no alteran estadísticas ya guardadas en instancias. Los cambios de recetas pueden afectar futuras reglas de elegibilidad de huevos: informar ese efecto y no implementar todavía esas reglas.
- Informar éxito o fallo con mensajes claros en inglés, sin imprimir información privada; devolver código de salida distinto de cero si falla. Cerrar la conexión en éxito y error.

## 3. Entrega manual de ejemplares de prueba

Crear `backend/src/database/grant-test-monsters.mjs`, junto al JSON y fuera de las capas HTTP: es una herramienta deliberadamente separada y no se incluye en la salida compilada de producción. La alternativa de un endpoint aumentaría la superficie de autorización y no se necesita. El script puede reutilizar las utilidades compiladas de apertura de base, por lo que requiere ejecutar antes el build del backend.

Interfaz propuesta:

```text
node src/database/grant-test-monsters.mjs --database <ruta> --username <username>
```

Exigir ambos argumentos, base ya existente y usuario presente; rechazar `NODE_ENV=production` antes de abrir almacenamiento y no leer `.env` ni usar un valor predeterminado. Esta comprobación **no prueba por sí sola** que una ruta pertenezca a una base de pruebas: documentar que quien ejecuta el comando debe verificar la ruta y no incluir la herramienta en el despliegue. No intentar identificar bases «seguras» por su nombre.

En una transacción, leer el catálogo y crear un ejemplar por cada especie, con UUID, estadísticas base actuales, fecha real y sin cansancio. Repetir el comando añade otra instancia por especie. No tocar `starters_granted_at`, recursos ni sesiones. Si no hay usuario o especies, o si alguna inserción falla, no se crea ninguna instancia; cerrar siempre SQLite. La selección por username seguirá la comparación sin distinción ASCII de la base actual.

## 4. Consulta autenticada

Ampliar los archivos existentes `backend/src/routes/player.ts`, `controllers/player.ts` y `services/player.ts` con una consulta protegida mediante la misma sesión y `requireAuthenticatedUser`. No crear otra capa ni duplicar middleware.

Contrato propuesto:

```http
GET /api/player/monsters
```

```json
{
  "monsters": [
    {
      "id": "instance-uuid",
      "speciesId": "example_slime",
      "nameEn": "Example Slime",
      "nameEs": "Slime de ejemplo",
      "tier": 1,
      "type": "slime",
      "imagePath": "/icons/mon_icon1.png",
      "maxHp": 40,
      "atk": 12,
      "spd": 8,
      "aim": 5
    }
  ]
}
```

El ejemplo ilustra el contrato, no datos que deban mostrarse a los jugadores. El backend toma el usuario exclusivamente de la sesión y une sus instancias con sus especies. Devuelve todos los ejemplares, un array vacío si realmente no tiene ninguno y solo los campos de esta pantalla; no devuelve email, tokens, datos de otros jugadores ni estadísticas base en lugar de las individuales. Respuestas `no-store`; `401` para sesión no válida y errores seguros existentes para fallos de almacenamiento. No se modifica el contrato de sesión ni el resumen existente.

Como la spec exige todos los ejemplares, no se añade paginación en este alcance. Revisar el impacto si más adelante el tamaño de colección lo exige. La validación de la respuesta del frontend distinguirá array vacío de datos inválidos o fallos de red.

## 5. Home y presentación

- `frontend/src/pages/Home.tsx` solicita la colección al entrar y gestiona carga, vacío, error y reintento. Usar estado local, abortar o ignorar resultados obsoletos y comprobar sesión ante `401` sin asumir logout por fallo de red. El layout común `frontend/src/GameLayout.tsx` mantiene barras y modal.
- En `frontend/src/api.ts`, añadir una petición concreta tipada y validación de la respuesta. Pasar a Home el idioma y la coordinación de sesión necesarios mediante las rutas existentes; no añadir Context, librería de estado ni arquitectura de cliente nueva.
- Ordenar una copia de la lista en el frontend: tier ascendente `1→6` (E→S), tier descendente `6→1` (S→E) o tipo por identificador técnico en orden alfabético. Propuesta de desempate para resultados estables: nombre localizado y finalmente ID de instancia. El idioma determina el nombre visible; no altera los valores guardados.
- Traducir los nombres mediante `nameEn`/`nameEs` y añadir claves de interfaz y etiquetas de tipos conocidas en `frontend/src/i18n.ts`. Si aparece un tipo sin traducción/icono definido, no inventar comportamiento de juego ni romper la lista: mostrar su identificador como texto y documentar el límite hasta definir el catálogo de tipos. Preservar los iconos y recursos que el usuario ya añadió.
- Mostrar tier con la equivalencia aprobada y AIM mediante `Math.round(66 + Math.min(aim, 10) * 2.9)`, solo para presentación. Probar los extremos, AIM 5, 10 y superior; no implementar la fórmula de combate.
- Cada item mostrará los datos y la flecha de la referencia, pero por ahora será **contenido no interactivo**, sin enlace o botón que prometa una navegación inexistente. En la función 007 el item completo se convertirá en el acceso a detalles. Esta es una propuesta para revisar, no una pantalla o ruta provisional.
- Usar una lista desplazable con indicador a la izquierda y soporte de rueda, tacto y teclado, sin invertir visualmente las tarjetas ni degradar el orden de lectura. Mantener barra superior y navegación visibles, revisar espacios para no tapar contenido y no crear un carrusel. No introducir filtros, saludo ni capacidad máxima.
- No ofrecer valores ficticios si falla la consulta. Si se ejecuta el comando de prueba mientras la Home está abierta, una recarga de la página vuelve a consultar colección y resumen; la actualización instantánea entre procesos sin recarga no forma parte de esta función.

## 6. Lotes y pruebas

- [ ] **Lote 1 — Importador:**
  - [x] Script independiente y comando documentado; carga manual del JSON del usuario en la base de prueba elegida.
  - [x] Pruebas con SQLite desechable de alta/actualización, varias recetas, pareja invertida duplicada, padre inexistente, catálogo vacío, rollback, especies omitidas, conservación de recursos y estadísticas de instancias; ejecución fuente y compilada.
  - [ ] Completar la revisión de errores y cierre de recursos para todos los casos previstos, sin ejecución automática ni migraciones.
- [ ] **Lote 2 — Ejemplares de prueba:**
  - [x] Comando independiente que exige base y username explícitos; pruebas de rechazo de producción, ruta/usuario/catálogo ausente, ejecuciones repetidas, estadísticas, rollback y conservación de iniciales y recursos.
  - [ ] Completar la revisión del cierre y los casos de error del comando; no ejecutar pruebas automáticas contra la base del usuario.
- [x] **Lote 3 — Consulta de colección:**
  - [x] Endpoint protegido y pruebas HTTP con dos usuarios, sesiones anónima/pendiente, varias instancias de la misma especie, lista vacía y respuesta `no-store`.
  - [x] Pruebas específicas de sesión caducada, fallo seguro de almacenamiento y datos compartidos actualizados conservando las estadísticas individuales. Regresiones de autenticación y resumen ejecutadas.
- [ ] **Lote 4 — Lista Home y revisión:**
  - [x] Lista conectada con ordenación, tier/AIM, estados y disposición de una o dos columnas; validación básica de respuestas en pruebas automáticas.
  - [x] Comprobaciones interactivas con respuestas simuladas de ordenación, AIM 0/5/12, vacío, error/reintento y diseño móvil/escritorio.
  - [x] El usuario informó que la lista y las imágenes parecen funcionar en su prueba manual; este resultado se registra como observación del usuario, no como prueba automática.
  - [ ] Completar la revisión de teclado, tacto, lector de pantalla, desplazamiento izquierdo, respuestas obsoletas y sesión caducada; comprobar los límites de la integración real con Vite/backend y base desechable.
  - [ ] Documentar resultados y límites finales. No implementar detalles: corresponden a la spec 007.

En cada lote significativo ejecutar typecheck, pruebas y build pertinentes; preservar comentarios, imágenes y cambios del usuario. Si se descubre que el esquema o un contrato existente debe cambiar, detenerse, explicar la migración/consumidores y solicitar aprobación específica.

Avance (2026-12-02): a petición del usuario se trasladaron `database.ts` y `migrations.ts` a `src/database/`, ajustando imports, fixtures de pruebas y resolución de la raíz del backend para fuente y compilado; el JSON se conservó. Se implementaron en esa carpeta los scripts de importación y entrega de prueba, la consulta autenticada de instancias y la lista inicial de Home. Pruebas: backend build/typecheck y 340 correctas, dos omisiones POSIX en Windows; frontend build/typecheck/lint y 51 correctas. Las pruebas de scripts usan JSON y SQLite desechables; se probaron rollback, fuente/compilado, duplicados y rechazo en producción. Navegador con API simulada verificó ordenación, AIM 0/5/12, vacío/reintento y ausencia de desbordamiento a 360/1280 px; captura móvil comparada con la referencia. Las tarjetas muestran iconos provisionales y no navegan, conforme a la spec 007 pendiente. Quedan pendientes pruebas más amplias de accesibilidad, errores/caducidad de la lista e integración real Vite/backend de la función 006 antes de marcar lotes completos. No se usó JSON ni almacenamiento reales en pruebas, ni se cambió infraestructura.

El usuario informó que la lista parecía funcionar en su prueba manual. A su solicitud se adaptó la cuadrícula: una columna por debajo de 768 px y dos desde 768 px. Una prueba interactiva con respuestas simuladas confirmó una columna a 360 px, dos a 1024 px y ausencia de desbordamiento horizontal a 1024 px; build/typecheck/lint y 51 pruebas del frontend pasan. La revisión pendiente de la función no se considera completada por este ajuste.

Confirmación posterior del usuario (2026-12-02): informa que todo parece funcionar correctamente, incluidas las imágenes. Es una prueba manual comunicada por el usuario; no sustituye las comprobaciones técnicas aún abiertas arriba.

Seguimiento (2026-12-07): el usuario confirma que las vistas que probó están bien. Se añadieron pruebas HTTP con sesiones y bases desechables para caducidad, errores seguros y actualización de datos de especie sin alterar estadísticas de instancias. Backend: 343 pruebas correctas, dos omitidas en Windows, typecheck y build correctos. Frontend: build, lint y 51 pruebas correctos; se eliminó una asignación redundante en TierTag sin cambiar estilos. La lectura de ambos scripts confirma cierre en `finally` después de abrir la conexión y las pruebas existentes cubren errores y rollback, pero no se ha instrumentado el cierre en todos los fallos. Siguen pendientes las comprobaciones de accesibilidad, respuestas obsoletas e integración real de esta función; la revisión visual del usuario no las sustituye. No se usó la base ni el JSON del usuario en las pruebas.

Carga manual solicitada (2026-12-02): el usuario eligió crear una base nueva de prueba `backend/test-data/monster-catalog-test.sqlite`. Se inicializó su esquema y se importó su JSON actual: 29 especies, 24 recetas, cero usuarios y cero instancias. El importador ahora acepta rutas locales sin barra inicial y las guarda con `/`; el tipo `feathers` se traduce como `feather` en la lista. El JSON del usuario no se cambió. No se encontraron imágenes `frontend/public/monsters/` en esta revisión, así que las rutas de imagen aún no se pueden mostrar. Build del backend/frontend, lint frontend y seis pruebas de catálogo pasaron tras el ajuste. No se realizó entrega de instancias; el usuario debe registrarse primero en esta base de prueba. La base se conserva por solicitud y está ignorada por Git.

## 7. Impacto en despliegue

- **Variables y secretos:** no se añaden secretos ni variables obligatorias. Los comandos reciben rutas y argumentos explícitos; la herramienta de prueba comprueba `NODE_ENV`, con la limitación indicada arriba.
- **Almacenamiento persistente:** se usa la SQLite existente, fuera de código y builds. Sin migraciones ni otra base; importación de recetas y entrega de prueba son escrituras explícitas y transaccionales. Realizar copia de seguridad antes de operar sobre datos que deban conservarse.
- **Servicios, puertos y proxy:** sin servicios ni puertos nuevos; la nueva consulta usa `/api` relativo y el proxy de desarrollo existente. No hay endpoints de importación ni entrega.
- **Build y arranque:** el importador compilado requiere su JSON externo y ruta explícita; el script de prueba requiere build y no se incluye en `dist`. No cargar catálogo durante arranque ni ejecutar migraciones desde scripts. No se modifica configuración de producción.
- **Linux ARM64:** sin dependencias nuevas; SQLite nativo sigue siendo una limitación existente y debe instalarse/probarse en destino. Una prueba en Windows no certifica ARM64.
- **HTTPS, proxy y cookies:** conservar autorización, cookies, confianza limitada y política HTTPS existentes; la prueba local no certifica HTTPS desplegado.
- **Docker/producción:** no crear ni modificar Docker, Compose, Caddy ni recursos cloud. La distribución futura debe llevar el JSON seleccionado de forma explícita y proteger su acceso; cualquier cambio de infraestructura requiere aprobación separada.

## 8. Aprobación

Aprobar este plan autoriza los scripts, la consulta nueva y la interfaz dentro de los lotes descritos; no autoriza borrar bases, cambiar el esquema, modificar contratos existentes, cambiar infraestructura de producción ni implementar las vistas o reglas excluidas. Los detalles propuestos sobre JSON vacío, padres presentes en el archivo, ordenación, argumentos y presentación no interactiva quedan sujetos a revisión antes de aprobar.
