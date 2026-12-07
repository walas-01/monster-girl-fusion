# 007 — Detalles del monstruo

**Estado:** especificación aprobada; plan pendiente de aprobación. La función 006 sigue teniendo comprobaciones abiertas en su plan; esta especificación no las marca como terminadas.

## Objetivo

Consultar los detalles de un ejemplar de la colección desde Home, ver sus estadísticas y explorar las recetas relacionadas con su especie. La referencia visual es `references/details_page.png`; se adapta a las diferencias entre móvil y escritorio indicadas abajo.

## Alcance y comportamiento

### Selección y distribución

- Al activar el item de un monstruo propio en Home, mostrar los detalles de ese ejemplar. Debe poder activarse con tacto y teclado.
- En móvil, los detalles ocupan toda la pantalla, cubren la barra superior y la navegación inferior, y entran deslizándose desde la derecha. Un botón superior permite volver a Home. Respetar la preferencia de movimiento reducido.
- En escritorio, Home muestra la lista a la izquierda y un panel de detalles a la derecha; antes de elegir un monstruo muestra la imagen predeterminada y mensajes que invitan a seleccionar uno en las distintas secciones. Seleccionar otro actualiza el panel.
- La transición entre tamaños de pantalla debe conservar una selección válida y permitir volver a la lista. El punto de corte entre móvil y escritorio es 768 px.

### Información del ejemplar

- La primera sección muestra la imagen del monstruo, espejada horizontalmente, y su información: nombre localizado, tier, tipo y estadísticas propias HP, ATK, SPD y AIM. El espejado se aplica a la imagen principal de detalles, no implica modificar los archivos de imagen.
- Las barras usan como máximos visuales HP **175**, ATK **40**, SPD **18** y AIM **10**. Si una estadística supera su máximo, la barra no debe desbordarse; HP, ATK y SPD siguen mostrando su valor real, mientras AIM muestra la probabilidad indicada abajo. Estos máximos no modifican datos ni reglas del juego.
- Mostrar HP, ATK, SPD y AIM con esas abreviaturas en ambos idiomas; en detalles cada fila presenta icono y abreviatura, barra y valor/máximo. Para AIM, la barra usa la estadística guardada con máximo visual 10, pero el texto muestra la probabilidad de acierto calculada como en Home: `redondear(66 + mín(AIM, 10) × 2,9)`%, seguida del máximo de 95 %. No mostrar el valor como `5/10`.

### Formas de obtención

- Una segunda sección muestra las recetas de `monster_recipes` cuyo resultado es la especie seleccionada. Cada fila representa los dos padres y el resultado, como en la referencia. Deben aparecer todas las parejas disponibles, no solo una.
- Si no hay recetas, mostrar un estado vacío localizado sin afirmar que la especie sea imposible de obtener por otros medios. No inventar métodos de obtención que todavía no existan.

### Fusiones posibles

- Una tercera sección muestra las recetas que usan la especie seleccionada como cualquiera de los dos padres, junto con el resultado correspondiente.
- El otro padre se presenta como desconocido, usando `frontend/public/monsters/default.png` y textos localizados. No revelar su nombre, tipo, tier, imagen ni identificador en el contenido presentado al jugador; tampoco devolver esa identidad al cliente en los datos de esta sección.
- Mantener una fila por receta, incluso cuando varias tengan el mismo resultado. Si no hay recetas, mostrar un estado vacío localizado.
- El jugador puede deducir el otro padre al consultar las recetas completas de obtención de otras especies: esta posibilidad es intencionada.

### Componentes solicitados

- Crear el componente de detalles `MonsterDetail` en `frontend/src/components/home/`.
- Crear en `frontend/src/components/` un componente reutilizable de presentación de monstruo que muestre únicamente imagen, nombre, tier y tipo/elemento; usarlo donde corresponda en los detalles, incluidos los datos ocultos con su presentación de desconocido. Las tarjetas de recetas son solo informativas y no abren más detalles.

### Datos, seguridad y estados

- Los detalles de un ejemplar deben estar limitados al propietario autenticado; el backend determina la identidad desde la sesión. Los datos de recetas proceden de la base de datos, no de reglas calculadas en el navegador.
- Las respuestas privadas no deben almacenarse en caché compartida. Durante una nueva selección se conserva el último detalle ya mostrado de la misma cuenta hasta recibir el nuevo; ignorar respuestas obsoletas y no mostrar detalles de otra cuenta. Distinguir carga inicial, error con reintento y listas realmente vacías; gestionar sesión caducada.
- Nombres y textos se presentan en inglés y español según el idioma elegido. La interfaz debe ser usable con teclado y lector de pantalla, con foco visible y estadísticas identificables sin depender solo de colores o iconos.

## Fuera de alcance

- Ejecutar fusiones, consumir monstruos, crear ejemplares o implementar descubrimiento persistente de recetas.
- Agregar fuentes de obtención no representadas por recetas, como expediciones o huevos.
- Cambiar el esquema de datos, modificar infraestructura de producción o asumir aprobaciones de contratos de API existentes.

## Criterios de aceptación

- [ ] Un ejemplar propio puede abrirse desde Home; en móvil los detalles ocupan la pantalla, cubren ambas barras, entran desde la derecha y permiten volver; en escritorio el panel derecho muestra el estado inicial sin selección y no aparece el botón de volver.
- [ ] Se muestran imagen principal espejada, datos localizados y estadísticas propias con los máximos visuales acordados, sin desbordamiento.
- [ ] Se muestran todas las recetas para obtener la especie y las recetas que la utilizan, con el segundo padre oculto en estas últimas, sin filtrar su identidad en la respuesta correspondiente.
- [ ] Se utiliza el componente reutilizable solicitado y la imagen predeterminada para el padre oculto.
- [ ] Estados vacíos, carga, error, sesión y respuestas antiguas se manejan correctamente; otra cuenta no puede consultar el ejemplar ajeno.
- [ ] Se comprueban idiomas, teclado, accesibilidad, movimiento reducido y disposición móvil/escritorio; se documentan los límites de las pruebas.

## Decisiones aprobadas

- Punto de corte de 768 px; el botón de volver aparece solo en móvil. Las tarjetas de recetas son informativas.
- El jugador puede deducir recetas y se conserva una fila por pareja, aunque se repita el resultado.
