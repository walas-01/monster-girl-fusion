# 013 — Plan del catálogo de enemigos

**Estado:** plan aprobado e implementado. El ejemplo es provisional y no se ha importado en la base real.

## 1. Enfoque y archivos

- `backend/src/database/enemy-catalog.json`: nuevo catálogo editable por el usuario, con la misma forma general y nombres de campos que el JSON de monstruos. Incluir un único ejemplo claramente provisional, sin presentarlo como enemigo definitivo ni importarlo automáticamente. El archivo es necesario porque el usuario quiere mantener enemigos y monstruos por separado; usar `monster-catalog.json` mezclaría dos catálogos independientes y sus distintas políticas de eliminación.
- `backend/src/database/import-enemy-catalog.ts`: comando manual que valida y sincroniza el JSON con `enemy_species`. Se necesita una entrada separada porque el importador de monstruos también sustituye recetas y conserva especies omitidas; adaptarlo para enemigos mezclaría operaciones con efectos distintos. La alternativa más pequeña de introducir enemigos mediante SQL manual no cumple la edición e importación solicitadas. Sin capas, carpetas ni dependencias nuevas.
- `backend/tests/catalog.test.ts`: ampliar las pruebas de importadores existentes usando sus bases y archivos JSON desechables. No añadir una infraestructura de pruebas nueva.
- `backend/README.md`: documentar formato, comando, riesgos de reemplazo, copia de seguridad e importación manual. Aclarar que las rutas de imagen se guardan pero no se comprueba que exista el archivo, como en los importadores actuales.
- `specs/013-enemy-catalog/` y `MEMORY.md`: registrar aprobación y resultados reales. No cambiar frontend, rutas HTTP ni archivos de infraestructura.

## 2. Formato JSON propuesto

Cada enemigo sigue los campos del JSON de monstruos, salvo que no necesita `recipes`:

```json
{
  "enemies": [
    {
      "id": "example_enemy",
      "name_en": "Example Enemy",
      "name_es": "Enemigo de ejemplo",
      "tier": 1,
      "type": "normal",
      "aspect": null,
      "base_hp": 40,
      "base_atk": 5,
      "base_spd": 3,
      "base_aim": 2,
      "image_path": "enemies/example.png"
    }
  ]
}
```

Los valores y la ruta son **solo ejemplos**: no se crea arte ni se garantiza que la imagen exista. El usuario los sustituirá o ampliará. El JSON usa `tier`, como el de monstruos; el importador guarda ese valor en la columna existente `enemy_species.difficulty`. No hay una columna adicional `tier` ni una migración.

## 3. Importación y seguridad

- El comando exigirá seleccionar una base existente, el JSON y una confirmación explícita de reemplazo, por ejemplo `--database`, `--catalog` y `--replace-enemies`. La bandera recuerda que los enemigos omitidos **se eliminan**; no implica autorización para ejecutarlo sobre la base real durante la implementación.
- Validar todo el documento antes de escribir: objeto con lista `enemies` no vacía, IDs únicos, textos requeridos, tier entero 1–4, tipo no vacío, aspecto `null` o texto no vacío, HP positivo y ATK/SPD/AIM no negativos dentro de los límites seguros actuales. Aplicar el mismo criterio de rutas locales que el importador de monstruos. El tipo se valida como texto, no contra una lista nueva de reglas de combate.
- En una única transacción de escritura, añadir o actualizar por ID y eliminar las definiciones existentes que no estén en el JSON. Un fallo en cualquier inserción, actualización o eliminación revierte todo; no se ejecuta ningún `DELETE` sobre otras tablas. Cerrar siempre la conexión.
- Si una futura tabla referencia enemigos mediante una restricción de base de datos, un borrado bloqueado debe fallar y revertir la transacción, no desactivar la integridad ni borrar registros relacionados. La función no crea esa tabla ni anticipa su diseño.
- Reimportar el mismo JSON debe conservar el mismo catálogo. La eliminación de enemigos omitidos es deliberada y distinta de la política del importador de monstruos. Antes de usar una base con datos a conservar, detener el servidor y hacer una copia de seguridad verificada; revisar la ruta seleccionada y el contenido del JSON antes de confirmar.

## 4. Lote y pruebas

- [x] **Lote único — JSON e importador:** creados el ejemplo y el comando. Pruebas en SQLite desechable verifican adición, actualización, eliminación de omitidos, reimportación, equivalencia de tier con `difficulty` y preservación de otras tablas; versiones fuente y compilada comprobadas.
- [x] Probados catálogo vacío, IDs duplicados, campos y tipos inválidos, límites, rutas, confirmación ausente y base inexistente. Fallos de escritura, borrado ignorado y clave foránea bloqueada revierten la transacción. El ejemplo se importó solo en SQLite desechable, nunca en la base real.
- [x] Build y typecheck correctos; suite backend con **398 pruebas correctas y 2 omitidas en Windows**. No se arrancó el backend contra la base real. Linux ARM64 no verificado.

## 5. Esquema y despliegue

- **Esquema:** se reutiliza `enemy_species`, ya creada por las migraciones existentes. Sin migración ni tabla de instancias; no modificar migraciones anteriores. Una base no migrada debe prepararse mediante el procedimiento existente, no mediante el importador.
- **Variables y secretos:** sin variables o credenciales nuevas. El comando recibe explícitamente las rutas de base y catálogo.
- **Persistencia:** los enemigos se guardan en la SQLite persistente existente; el JSON es una entrada administrativa versionable. El ejemplo y el JSON no se copian automáticamente a `dist`; la ruta debe indicarse explícitamente.
- **Puertos y servicios:** ninguno nuevo; sin endpoint HTTP. Se mantiene `/api` y el backend independiente.
- **Build y arranque:** compilar antes de usar la versión en `dist`; ni arranque ni migraciones importan el catálogo. Sin dependencias nuevas.
- **Linux ARM64:** no se añaden dependencias nativas; la compatibilidad en destino de SQLite existente sigue sin verificarse aquí.
- **Proxy, HTTPS y cookies:** sin cambios en configuración, confianza o autenticación.
- **Proxy de desarrollo:** sin cambios en Vite ni en el proxy `/api`.
- **Docker y producción:** sin cambios de Docker, Compose, Caddy o cloud. La importación en producción o en la base habitual requiere una petición explícita posterior, con backup y ruta revisada.

## 6. Aprobación

El usuario aprobó la spec y el plan, incluidos `tier` en el JSON, la bandera de reemplazo y el ejemplo provisional.
