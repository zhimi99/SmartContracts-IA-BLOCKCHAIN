# ADR 0004: Autenticación con JWT de Supabase Auth

- Estado: Aceptada (confirmado el 2026-10-22: la plataforma existente usa Supabase Auth)
- Fecha: 2026-10-22

## Contexto

Los usuarios ya inician sesión en la plataforma existente. Un segundo proveedor de identidad (Keycloak) añadiría infraestructura y otro login.

## Decisión

La API valida el JWT de Supabase Auth mediante JWKS. El rol de gobernanza llega como claim `gobernanza_role`. Las llamadas servidor a servidor usan credenciales propias del módulo. Todo se encapsula en `AuthPort`.

## Consecuencias

- Inicio de sesión único para el usuario.
- Si la plataforma usa autenticación propia, se reemplaza solo el adaptador de `AuthPort`.
