# 009 — Plan de variación de estadísticas

**Estado:** aprobado e implementado. Los máximos visuales indicados en la revisión original fueron sustituidos posteriormente por HP 400, ATK 64, SPD 38 y AIM 13; la presentación vigente se describe en la spec 007.

## Enfoque

- Ajustar la creación compartida en `backend/src/services/monsters.ts`: para HP, ATK y SPD elegir un entero uniformemente entre `ceil(base × 0,8)` y `floor(base × 1,2)`; para AIM elegir entre `max(0, base − 1)` y `base + 1`. Mantener sorteos independientes y comprobaciones de integridad y desbordamiento.
- Ampliar `backend/tests/player.test.ts` con aleatoriedad controlada, límites incluidos, valores pequeños, AIM cero y rollback. Verificar la fusión real mediante las pruebas HTTP existentes con SQLite desechable.
- Revisar `frontend/src/pages/Home.tsx` y `frontend/src/components/MonsterInfo.tsx`, usados también en el resultado de fusión. Con el catálogo actual, los máximos base son HP 94, ATK 26, SPD 7 y AIM 7, de modo que los resultados nuevos caben en las barras actuales. AIM sigue limitado visualmente a 10; las barras de HP/ATK/SPD saturan si catálogos futuros superan sus máximos. No cambiar la UI salvo que la verificación revele un problema que requiera acordarlo.
- Actualizar `project.md` y la spec 008 para distinguir la regla vigente de su comportamiento histórico; actualizar `MEMORY.md` al terminar. No modificar `grant-test-monsters.mjs` ni datos existentes.

## Lotes y comprobaciones

- [x] Implementados los sorteos y pruebas deterministas de extremos, valores pequeños, AIM cero, independencia, preservación de instancia anterior y rollback por desbordamiento. Backend build/typecheck correctos; 351 pruebas correctas y 2 omitidas en Windows.
- [x] Revisada la presentación en navegador con respuestas simuladas de extremos del catálogo actual: lista, detalle y modal de fusión muestran los valores esperados; sin cambios frontend. Frontend build/typecheck/lint y 59 pruebas correctos. La comprobación visual no usa dispositivo físico ni pruebas persistentes de interfaz; AIM sigue limitado visualmente a 10 y las barras se saturan por encima de sus máximos.

## Despliegue y riesgos

- Variables, secretos, puertos, servicios, almacenamiento, proxy de desarrollo, HTTPS y cookies: sin cambios.
- Sin cambios de esquema, migraciones, datos previos, infraestructura Docker/producción ni dependencias; el backend mantiene la misma compilación y arranque.
- Linux ARM64 no se verifica en este cambio; no se incorporan módulos nativos. Se conservan las comprobaciones de enteros seguros y transacciones existentes.
- La aleatoriedad para bases extremas debe fallar sin guardar cambios si algún resultado no es representable. Las pruebas usan bases y sesiones desechables, no datos reales.
