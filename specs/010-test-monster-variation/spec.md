# 010 — Variación de estadísticas en monstruos de prueba

**Estado:** implementado a petición del usuario.

## Objetivo

Aplicar la misma variación de estadísticas a los nuevos monstruos obtenidos mediante fusión y a los entregados por la herramienta de pruebas. Esta función sustituye la regla de variación de la spec 009.

## Reglas propuestas

- HP, ATK y SPD varían independientemente entre el 90 % y el 110 % de la base. Como en la spec 009, se elige uniformemente entre los enteros incluidos en el intervalo: por ejemplo, base 10 permite 9, 10 u 11; base 3 solo permite 3.
- AIM se elige independientemente entre los valores enteros no negativos de base menos uno a base más uno. Con base 2 puede ser 1, 2 o 3; con base 0 puede ser 0 o 1.
- La misma regla se aplica a los ejemplares creados mediante fusión y a cada ejemplar nuevo entregado con la herramienta de pruebas.
- Los monstruos existentes conservan sus estadísticas. Esta función no elimina ni vuelve a generar colecciones.
- Se mantienen la integridad transaccional, la protección que impide usar la herramienta de pruebas en producción y los límites de números admitidos.
- No se cambia el esquema, el contrato de API ni la presentación del frontend.

## Criterios de aceptación

- [x] Fusión y entrega de prueba generan HP, ATK y SPD en el intervalo acordado y AIM en el intervalo de ±1.
- [x] Las pruebas cubren extremos, bases pequeñas, AIM cero y selección independiente con aleatoriedad controlada.
- [x] La entrega de prueba conserva sus validaciones y revierte la operación completa si falla la creación de un ejemplar.
- [x] Los monstruos existentes no cambian. Las pruebas usan almacenamiento desechable.
- [x] La documentación vigente deja de indicar que la herramienta entrega estadísticas base o que la variación es del 20 %.
