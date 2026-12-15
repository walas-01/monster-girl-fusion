# 013 — Catálogo de enemigos

**Estado:** especificación y plan aprobados; catálogo de ejemplo e importador implementados. No se han realizado cambios de esquema ni importaciones en la base real.

## Objetivo

Disponer de un catálogo de enemigos que el administrador pueda editar en JSON e importar a la base de datos. Cada enemigo tendrá información y estadísticas similares a las de los monstruos, y su tier identificará la dificultad de expedición en la que puede aparecer.

Esta es la primera de tres funciones previstas para expediciones. Sus detalles de combate, vista de expediciones, recompensas y cansancio se definirán por separado.

## Estado de partida

- El esquema existente ya define `enemy_species`: identificador, `difficulty`, tipo, aspecto opcional, HP, ATK, SPD y AIM base, imagen y nombres en inglés y español. `difficulty` admite actualmente los valores 1–4.
- `difficulty` en esta tabla cumple la función de tier de expedición descrita por el usuario. El nombre de la columna no obliga por sí mismo a cambiar la forma de editar o mostrar el tier.
- El catálogo y el importador actuales de monstruos gestionan `monster_species` y recetas; no importan enemigos. No existe actualmente un JSON de catálogo de enemigos en `backend/src/database/`.
- El esquema descrito por las migraciones no demuestra qué datos hay en la base real. No se abrirá ni modificará esa base durante esta función sin autorización específica.

## Alcance propuesto

- Un JSON de enemigos editable por el administrador, independiente del catálogo de monstruos. Sus datos concretos los proporcionará el usuario; no inventar enemigos ni estadísticas definitivas.
- Un comando manual que permita importar las definiciones a una base seleccionada explícitamente, sin ejecutarse al arrancar el servidor ni durante migraciones.
- Cada definición incluye ID, nombres en inglés y español, tier de expedición de 1 a 4, tipo, aspecto opcional, HP, ATK, SPD y AIM base e imagen.
- Preparar una estructura JSON de ejemplo lo más parecida posible a la del catálogo de monstruos. El usuario editará sus datos; el ejemplo no se importará automáticamente ni se considerará contenido definitivo.
- Cada tier/dificultad determina en qué dificultad de expedición **puede** aparecer ese enemigo. Esta función no decide cuántos aparecen, cuándo son elegidos ni cómo se comportan en combate.
- El JSON define el catálogo completo: una importación exitosa añade o actualiza sus enemigos y elimina de `enemy_species` los que no figuren en el archivo. Es una operación destructiva sobre esas definiciones: informar claramente de su alcance antes de ejecutarla y no modificar otras tablas.
- Validar el archivo completo antes de guardar y realizar la importación de forma atómica. Un error debe ser claro y no dejar una actualización parcial.
- Proteger los demás datos: una importación de enemigos no cambia jugadores, sesiones, monstruos, recetas ni huevos.
- Documentar cómo editar e importar el catálogo. Probar con bases SQLite desechables, sin usar la base real.

## Decisiones acordadas

- Hay cuatro tiers de expedición, del 1 al 4. Los campos de la tabla existente son suficientes; no se necesita una migración para las necesidades acordadas.
- El JSON es la fuente completa del catálogo y las definiciones ausentes se eliminan al importarlo; a diferencia del importador de monstruos, no se conservan los registros omitidos.
- Los enemigos solo viven durante la expedición: no se necesita una tabla de instancias persistentes.
- Se rechaza un JSON con la lista de enemigos vacía para evitar un borrado accidental de todo el catálogo. Si alguna vez se quiere vaciar, esa operación se acordará por separado.

## Fuera de alcance

- Selección y generación de encuentros, combate, habilidades/aspectos en ejecución y simulación de expediciones.
- Vista de expediciones, selección de equipo, desbloqueo de dificultades, recompensas y cansancio.
- Crear instancias persistentes de enemigos o modificar monstruos y progreso de jugadores.
- Crear o modificar infraestructura de producción.

## Criterios de aceptación

- [x] Un JSON editable permite importar enemigos con los campos y tiers aprobados.
- [x] La importación válida añade o actualiza enemigos y elimina las definiciones omitidas.
- [x] IDs duplicados, datos inválidos y fallos de escritura no dejan cambios parciales.
- [x] La importación preserva los datos de las otras tablas comprobadas.
- [x] La documentación explica el formato, la selección de base y el procedimiento de importación.
- [x] Las pruebas usan almacenamiento desechable; los límites se documentan y cualquier futura migración requiere aprobación previa.
