# 007 — Plan de detalles del monstruo

**Estado:** lotes 1 y 2 implementados; lote 3 implementado con verificaciones pendientes indicadas abajo. La función 006 conserva sus comprobaciones abiertas.

## 1. Enfoque y archivos

Usar el dominio de monstruos para el nuevo detalle y mantener la selección en Home. El backend comprueba que el ejemplar pertenece a la sesión y entrega sus datos y recetas; el frontend presenta la respuesta sin calcular ni ejecutar fusiones.

- `backend/src/routes/monsters.ts`, `controllers/monsters.ts` y `services/monsters.ts`: archivos del dominio solicitados para la consulta protegida. `app.ts` y `server.ts` montan el router. La lista existente permanece en `player`, sin cambiar su contrato ni mover código en este lote.
- `frontend/src/pages/Home.tsx`: convertir cada item en un control accesible y administrar selección y distribución. Conservar sus cambios y estilos existentes, adaptando únicamente lo necesario para el panel.
- `frontend/src/components/home/MonsterDetail.tsx`: sección de detalles solicitada, exclusiva de Home. Es necesario porque agrupa tres secciones y sus estados; dejar todo en Home aumentaría considerablemente ese archivo.
- `frontend/src/components/MonsterCard.tsx`: representación reutilizable solicitada para imagen, nombre, tier y tipo; reutilizar `TypeTag` y `TierTag` cuando corresponda. Las tarjetas ocultas muestran datos genéricos, sin inventar atributos. No agregar una capa adicional de componentes ni convertirlas en controles.
- `frontend/src/api.ts` e `i18n.ts`: petición y validación concretas y textos en ambos idiomas. Ampliar las pruebas existentes de backend y frontend; sin dependencias nuevas.

La alternativa de enviar todas las recetas al navegador sería más pequeña en apariencia, pero revelaría el segundo padre en la respuesta y contradice la spec. El filtrado se hace en el backend. Esta ocultación no impide que el jugador deduzca recetas a partir de las secciones de obtención, como se acordó.

## 2. Consulta y contrato propuesto

Agregar `GET /api/monsters/:id` sin cambiar los contratos existentes. Primero buscar el ejemplar por `id` **y** usuario de sesión; solo si pertenece al usuario, buscar recetas por su especie. Un ejemplar inexistente o ajeno devuelve el mismo `404` genérico, sin exponer su existencia. Sesión no válida: `401`; fallos internos: respuesta segura existente. Todas las respuestas privadas usan `no-store`.

Respuesta propuesta, con nombres orientativos:

```json
{
  "monster": {
    "id": "instance-id", "speciesId": "species-id",
    "nameEn": "Name", "nameEs": "Nombre", "tier": 1, "type": "fur",
    "imagePath": "/monsters/example.png", "maxHp": 40, "atk": 12, "spd": 8, "aim": 5
  },
  "obtainedFrom": [
    {
      "parent1": { "nameEn": "First", "nameEs": "Primero", "tier": 1, "type": "fur", "imagePath": "/monsters/first.png" },
      "parent2": { "nameEn": "Second", "nameEs": "Segundo", "tier": 1, "type": "slime", "imagePath": "/monsters/second.png" }
    }
  ],
  "canFuseInto": [
    { "result": { "nameEn": "Result", "nameEs": "Resultado", "tier": 2, "type": "scales", "imagePath": "/monsters/result.png" } }
  ]
}
```

El ejemplar seleccionado hace de resultado en obtención y de primer padre en fusiones; el frontend reutiliza sus datos para esas tarjetas. Cada entrada de `canFuseInto` contiene solo información del resultado: no incluir segundo padre ni ID de receta que lo codifique, incluso en campos auxiliares. Conservar entradas repetidas para recetas distintas con el mismo resultado. Las dos posiciones de padre se consideran al consultar. Usar un orden estable en el servidor sin enviar campos ocultos; arrays vacíos representan ausencia de recetas, no un fallo.

La autorización de esta nueva consulta no modifica la lista ni permite solicitar detalles por ID de especie. No cambiar esquema ni ejecutar migraciones. Verificar qué middleware actual aplica `no-store` también a 404 y errores; ajustar solo si la garantía no se cumple.

## 3. Presentación y estado

- Mantener ID seleccionado en Home y consultar detalles al seleccionar; cancelar e ignorar respuestas anteriores al cambiar de selección, cuenta o desmontar. A petición del usuario, mientras carga otra selección se conserva el último detalle ya mostrado de la misma cuenta; una respuesta obsoleta no puede reemplazar la selección actual ni mostrarse entre cuentas. Si falla la nueva consulta se muestra el error correspondiente. Ante `401`, reconciliar sesión como en Home; un fallo de red no confirma cierre de sesión. Para `404`, ofrecer un estado claro y actualización de la selección sin fingir datos.
- En escritorio desde **768 px**, lista a la izquierda y panel derecho siempre reservado; antes de seleccionar muestra imagen predeterminada y mensajes para seleccionar un monstruo, sin botón volver. En móvil, selección abre una vista a pantalla completa por encima de ambas barras, con entrada desde la derecha, scroll propio, áreas seguras y botón volver. Al volver, restaurar el foco al item si sigue disponible. Controlar foco e impedir interacción/lectura del contenido cubierto mientras esté abierta; restaurar el comportamiento al cerrar o cambiar de tamaño. Reducir o eliminar animación con preferencia de movimiento reducido.
- Preservar selección al cruzar el punto de corte. Ajustar el contenedor compartido solo si hace falta; no cambiar la navegación de otras páginas. No añadir una ruta o historial nuevos salvo que se acuerde, porque basta estado local para la función solicitada.
- Imagen principal espejada, sin espejar iconos ni otras tarjetas. Barras con valores visuales acotados a HP 175, ATK 40, SPD 18 y AIM 10; AIM muestra únicamente la probabilidad existente. Mantener etiquetas comprensibles para lector de pantalla y mostrar valores reales de HP/ATK/SPD aunque excedan la barra.
- Filas de recetas informativas, con `default.png` y texto desconocido para el segundo padre oculto. Mostrar nombres según idioma y estados de carga, error/reintento y ausencia de recetas traducidos. No sustituir silenciosamente imágenes visibles fallidas por datos inventados.

## 4. Lotes y pruebas

- [x] **Lote 1 — Consulta protegida:** endpoint y consultas en el dominio `monsters`. Pruebas HTTP con SQLite y sesiones desechables: propiedad de dos usuarios, ausente/ajeno, anónimo/pendiente/caducado, `no-store`, errores seguros, recetas vacías y múltiples, posición de ambos padres, resultados duplicados y respuesta exacta sin el segundo padre en `canFuseInto`. Comprobadas estadísticas propias y cambios de datos compartidos. Backend build/typecheck correctos; 345 pruebas correctas y dos omitidas en Windows (señales POSIX). No se han probado frontend, HTTPS desplegado ni Linux ARM64 para esta función.
- [x] **Lote 2 — Componentes y presentación:** añadidos `MonsterCard`, `MonsterDetail`, traducciones y consulta validada; frontend build/typecheck/lint y 54 pruebas correctos. En navegador con componente aislado y datos ficticios se revisaron inglés/español, tipo desconocido, imagen predeterminada, recetas vacías y múltiples, AIM 0/5/10/15 (66/81/95/95 %), barra HP saturada y espejo de imagen. Comparación visual móvil con la referencia: se adaptaron las tarjetas a formato vertical para conservar legibilidad a 360 px, en lugar del formato horizontal de la imagen; la sección principal también se apila en móvil. No se verificó integración real ni lector de pantalla; corresponden al lote 3. Se conservaron recursos y estilos existentes del usuario.
- [ ] **Lote 3 — Integración en Home y revisión:**
  - [x] Selección, panel responsive, diálogo móvil, vuelta, transición y cancelación de consultas obsoletas implementados. Frontend build/typecheck/lint y 54 pruebas correctos.
  - [x] Navegador con datos simulados: 360, 767, 768 y 1024 px; diálogo cubre pantalla, foco inicial/restaurado, Escape, selección conservada al cambiar tamaño, respuesta antigua, error/reintento, 404, sesión anónima tras 401 y movimiento reducido. No son pruebas automatizadas persistentes.
  - [x] Navegador con Vite y backend reales, SQLite desechable y sesión creada por endpoint exclusivo de la prueba: detalles, fusión y padre oculto. No se usaron Google, archivos `.env`, catálogo ni bases del usuario.
  - [x] Ajuste posterior solicitado: estado inicial del panel con imagen predeterminada y mensajes localizados; revisión de escritorio con datos simulados, clic sin contorno y foco visible con teclado. El resaltado táctil del navegador se desactiva en botones.
  - [x] Ajuste de altura: lista y panel aprovechan el espacio entre barras y se desplazan por separado. Navegador con respuestas simuladas y listas largas comprobó límites de scroll en escritorio y móvil, además de teclado y ventana móvil baja; falta prueba en dispositivo real.
  - [x] A petición del usuario, el detalle anterior de la misma cuenta permanece visible mientras carga otra selección. Navegador con respuestas simuladas y retenidas comprobó la sustitución al terminar y el error si falla; las respuestas obsoletas y la separación entre cuentas mantienen sus protecciones. No es una prueba de interfaz persistente.
  - [x] Ajuste posterior: la imagen principal y las estadísticas se mantienen lado a lado también en móvil, con imagen y barras más compactas. Comprobación visual aislada con datos ficticios a 320, 360 y 768 px, sin desbordamiento horizontal; build/typecheck/lint y 54 pruebas del frontend correctos. Falta comprobación en dispositivo físico.
  - [x] A petición del usuario, `MonsterImage` centraliza el contorno blanco de las imágenes de monstruos, incluida la silueta desconocida; se usa en Home, tarjetas y detalles sin alterar los archivos originales. Revisión visual aislada de `angel.png` y `default.png`; build/typecheck/lint y 55 pruebas correctos. El contorno sigue la transparencia de la imagen.
  - [ ] Revisar con lector de pantalla y dispositivo táctil reales, cambio de cuenta durante consulta y desplazamiento en un recorrido completo. La prueba local no certifica producción. No marcar las comprobaciones pendientes de 006 como realizadas por defecto.

## 5. Despliegue y riesgos

- **Variables, secretos y almacenamiento:** no se agregan variables, secretos, persistencia ni cambios de esquema; solo lecturas de SQLite existente. No usar bases ni JSON reales para pruebas automáticas.
- **Puertos, servicios y proxy:** ningún servicio ni puerto nuevo; petición relativa `/api` por el proxy de desarrollo existente.
- **Compilación y arranque:** sin dependencias nuevas, migraciones ni carga automática de catálogo; ejecutar builds y pruebas existentes.
- **Linux ARM64:** no se añaden módulos nativos; la compatibilidad de SQLite en destino sigue sin verificar en este trabajo sobre Windows.
- **Proxy, HTTPS y cookies:** reutilizar sesión y confianza limitada existentes, sin cambios. La prueba local no certifica el despliegue HTTPS.
- **Docker y producción:** sin cambios a Docker, Compose, Caddy o recursos cloud. No se requiere infraestructura nueva.

## 6. Aprobación

La aprobación de este plan autoriza únicamente lo indicado en la spec y los lotes anteriores, incluida la nueva consulta propuesta; no autoriza fusiones ejecutables, migraciones, cambios incompatibles en contratos existentes ni infraestructura de producción.
