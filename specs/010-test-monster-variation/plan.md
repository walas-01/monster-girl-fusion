# 010 — Plan de variación de estadísticas

**Estado:** implementado a petición explícita del usuario.

## Enfoque

- Ajustar el rango de HP, ATK y SPD en `backend/src/services/monsters.ts`; conservar AIM, los sorteos independientes y la comprobación de enteros seguros.
- Reutilizar `createMonster` compilado desde `backend/src/database/grant-test-monsters.mjs`, dentro de su transacción existente. No se añade otro archivo ni se copia la regla: la función existente ya crea y valida el ejemplar.
- Actualizar las pruebas de fusión y entrega, la documentación vigente y las referencias a la regla anterior. Sin cambios de frontend, datos guardados, esquema ni contrato de API.

## Comprobaciones

- [x] Pruebas deterministas de extremos, bases pequeñas, AIM cero, independencia y rollback; pruebas del comando real con aleatoriedad controlada y SQLite desechable.
- [x] Comprobar que el comando sigue rechazando producción, usuario inexistente y catálogo vacío, y que una falla revierte todos los ejemplares de la entrega.
- [x] Build y typecheck del backend; suite backend y documentación actualizada. No se ejecutó la entrega en una base real.

## Despliegue

Sin variables, secretos, servicios, puertos, dependencias, cambios de almacenamiento, esquema o infraestructura. El comando de prueba sigue utilizando `dist/`, por lo que hay que compilar el backend antes de ejecutarlo. No se verificó Linux ARM64 ni un despliegue detrás de proxy; no se cambian HTTPS, cookies ni el proxy de desarrollo.
