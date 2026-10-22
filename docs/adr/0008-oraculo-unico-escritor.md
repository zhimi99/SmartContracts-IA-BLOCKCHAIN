# ADR 0008: Oráculo como único escritor on-chain

- Estado: Aceptada
- Fecha: 2026-10-22

## Contexto

Los usuarios de BEMANI no deben gestionar billeteras ni gas. Al mismo tiempo, la tesis debe resolver el "problema del oráculo" de forma segura.

## Decisión

Solo el microservicio oráculo tiene `ORACLE_ROLE` y envía transacciones. Las partes tienen direcciones custodiadas por el módulo. El oráculo solo escribe si recibe un resultado firmado por el motor IA o una decisión firmada de un administrador. Clave en HashiCorp Vault, idempotencia y bitácora de auditoría.

## Consecuencias

- Experiencia sin fricción para usuarios.
- El oráculo es un componente crítico: requiere controles fuertes. Mejora futura: esquema multi-validador (2 de 3).
