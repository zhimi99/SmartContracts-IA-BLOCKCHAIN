# API Gateway (Traefik)

Traefik v3.7 delante de la API del módulo: TLS, límite de peticiones, cabeceras de seguridad, CORS, tamaños de cuerpo y cortacircuitos. Las decisiones están en la [ADR 0020](../../docs/adr/0020-api-gateway-y-pruebas.md) y los resultados de las pruebas, en [`docs/pruebas`](../../docs/pruebas/README.md).

```mermaid
flowchart LR
  cliente["Plataforma<br/>React + Vite / Next.js"] -- "HTTPS :8443" --> gw
  subgraph pila ["Red interna de la pila"]
    gw["Traefik<br/>TLS, límites, cabeceras, CORS,<br/>tamaños, cortacircuitos"] -- "HTTP :3000<br/>/v1/* y /salud" --> api["API (NestJS)"]
    api --> pg[("PostgreSQL")]
    api --> redis[("Redis + BullMQ")]
  end
  gw -. ":8082 métricas y ping<br/>(no publicado)" .- prom["Prometheus"]
```

## Archivos

| Archivo | Contenido |
| --- | --- |
| [`docker-compose.yml`](docker-compose.yml) | Pila completa: gateway, API, migraciones, PostgreSQL, Redis y el generador de carga k6 (perfil `pruebas`). Incluye la configuración estática de Traefik como argumentos |
| [`dinamica/api.yml`](dinamica/api.yml) | Rutas, middlewares, servicio de la API y opciones TLS. Es una plantilla que lee las variables `GATEWAY_*` |

## Uso local

Requisitos: Docker con Compose v2.

```bash
pruebas/preparar-entorno.sh                                        # secretos aleatorios en pruebas/.env.pruebas
docker compose -f infra/gateway/docker-compose.yml up -d --build --wait
curl -k https://localhost:8443/salud                               # {"estado":"ok"}
docker compose -f infra/gateway/docker-compose.yml down -v
```

El certificado es autofirmado, generado por Traefik, así que los clientes locales necesitan `-k` o `insecureSkipTLSVerify`. Las pruebas de carga y seguridad están en [`pruebas`](../../pruebas/README.md).

## Rutas

| Router | Regla | Middlewares |
| --- | --- | --- |
| `oauth` | `/v1/oauth/token` | cabeceras, límite OAuth (10 por minuto, ráfaga de 5), cuerpo de 1 MiB, cortacircuitos |
| `documentos` | `POST /v1/expedientes/{id}/documentos` | cabeceras, límite de subidas (2 por segundo, ráfaga de 10), concurrencia, cuerpo de 16 MiB, cortacircuitos |
| `publicas` | `/v1/verificar/*` y `/salud` | cabeceras, límite público (10 por segundo, ráfaga de 20), concurrencia, cuerpo de 1 MiB, cortacircuitos |
| `api` | `/v1/*` | cabeceras, límite general (50 por segundo, ráfaga de 100), concurrencia (40 por IP), cuerpo de 1 MiB, cortacircuitos |

Cualquier otra ruta responde 404 en el gateway.

## Variables

El gateway recibe solo las variables `GATEWAY_*`, nunca el `.env` de la API. Si una variable falta o está vacía, se usa el valor por omisión de `dinamica/api.yml`.

| Variable | Por omisión | Uso |
| --- | --- | --- |
| `GATEWAY_ORIGENES_CORS` | `http://localhost:5173` | Orígenes del frontend, separados por comas |
| `GATEWAY_LIMITE_PROMEDIO` / `GATEWAY_LIMITE_RAFAGA` | 50 / 100 | Límite general por IP y por segundo |
| `GATEWAY_LIMITE_PUBLICO` | 10 | Verificación pública y salud, por IP y por segundo |
| `GATEWAY_LIMITE_DOCUMENTOS` | 2 | Subidas por IP y por segundo |
| `GATEWAY_LIMITE_OAUTH_POR_MINUTO` | 10 | Emisión de tokens de servicio por IP |
| `GATEWAY_CONCURRENCIA_POR_IP` | 40 | Peticiones simultáneas por IP |
| `GATEWAY_IPS_CONFIABLES` | `127.0.0.1/32` | Balanceadores cuyas cabeceras `X-Forwarded-*` se aceptan |
| `GATEWAY_PROFUNDIDAD_IP` | 0 | 1 detrás de un balanceador de confianza: la IP del cliente sale de `X-Forwarded-For` |
| `GATEWAY_CERTIFICADO` / `GATEWAY_CLAVE_CERTIFICADO` | autofirmado | Certificado propio montado en el contenedor |
| `GATEWAY_RESOLVEDOR_TLS` | ninguno | Resolvedor ACME declarado en la configuración estática |
| `GATEWAY_SNI_ESTRICTO` | `false` | `true` en producción: rechaza los clientes sin SNI |
| `GATEWAY_REDIRECCION_HTTPS` | `websecure` | Destino de la redirección de HTTP, por ejemplo `:443` si el puerto público difiere |
| `GATEWAY_PUERTO_HTTP` / `GATEWAY_PUERTO_HTTPS` | 8080 / 8443 | Puertos publicados en el host |
| `GATEWAY_REGISTRO_ACCESOS` | `true` | Registro de accesos en JSON (sin cabeceras de autorización) |
| `PILA_ENV` | `pruebas/.env.pruebas` | Archivo de variables de la API |

## Producción

- Usar un certificado real o ACME, y `GATEWAY_SNI_ESTRICTO=true`.
- Con un balanceador de nube delante, poner sus rangos en `GATEWAY_IPS_CONFIABLES` y `GATEWAY_PROFUNDIDAD_IP=1`. Sin balanceador, dejar la profundidad en 0: de lo contrario, un cliente podría elegir su IP.
- Si el backend Next.js concentra el tráfico de todos sus usuarios en una IP, subir el límite general o darle una ruta propia en la red privada.
- Con varias réplicas del gateway, activar `rateLimit.redis` para compartir los cupos.
- Recoger las métricas de `:8082/metrics` desde la red interna.
