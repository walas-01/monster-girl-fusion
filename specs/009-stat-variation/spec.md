# 009 — Variación de estadísticas

**Estado:** implementación histórica; la spec 010 sustituye la variación del 20 % y el comportamiento de la herramienta de prueba.

## Objetivo y alcance

Al crear un ejemplar mediante la creación compartida de monstruos, generar sus estadísticas independientemente a partir de las bases de la especie. La fusión actual utiliza esta creación; la incubación futura podrá reutilizarla.

## Reglas

- HP, ATK y SPD se eligen uniformemente entre los enteros incluidos en el intervalo del 80 % al 120 % de la base. Por ejemplo, base 10 permite 8–12; base 3 solo permite 3.
- AIM se elige uniformemente entre los enteros de base menos uno a base más uno, sin valores negativos. Por ejemplo, base 3 permite 2, 3 o 4; base 0 permite 0 o 1 con igual probabilidad.
- Cada estadística se genera independientemente. Se respetan los límites de integridad de la base de datos y los enteros seguros.
- Los ejemplares existentes conservan sus valores. No se cambian el esquema ni el contrato de API.
- Se conserva la presentación actual, incluido AIM en porcentaje. Revisar que los valores del catálogo actual puedan mostrarse correctamente y documentar cualquier límite visual existente.
- La herramienta de entrega de monstruos de prueba conserva su comportamiento: utiliza las estadísticas base.

## Criterios de aceptación

- [x] Se verifican extremos, redondeo, equiprobabilidad por construcción y generación independiente para HP, ATK y SPD.
- [x] Se verifican AIM base 0, 3 y los límites de integridad.
- [x] La fusión guarda y devuelve las estadísticas generadas, sin afectar las garantías transaccionales.
- [x] Se revisa la presentación en colección, detalle y resultado de fusión; no se cambian las estadísticas existentes.
- [x] Se actualizan las decisiones vigentes que describen la regla anterior y se documentan las pruebas y sus límites.
