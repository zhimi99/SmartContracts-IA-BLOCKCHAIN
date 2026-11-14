# ADR 0029: Ver el archivo original de un documento para verificarlo

- Estado: Aceptada
- Fecha: 2026-11-14
- Relacionada con: la [ADR 0005](0005-datos-personales-fuera-de-la-cadena.md) (datos personales), la [ADR 0015](0015-revision-humana-y-revocacion.md) (revisión humana firmada), la [ADR 0018](0018-custodia-cifrado-y-huella.md) (cifrado por expediente) y la [ADR 0028](0028-catalogo-postulaciones-y-puntaje-bemani.md) (catálogo y postulaciones)

## Contexto

Hasta la 0.17.0, quien verificaba un documento solo veía lo que la IA había extraído (campos, hallazgos y score), nunca el archivo:

- **El administrador** resolvía la revisión humana sin poder mirar la cédula o el rol de pagos que la IA no confirmó. La verificación manual quedaba a ciegas.
- **El dueño del inmueble** veía el puntaje BEMANI de cada postulante, pero no los documentos en que se apoya.

El archivo se guarda cifrado con la clave del expediente (ADR 0018) y ninguna operación de la API lo devolvía.

## Decisión

1. **Nueva operación `GET /v1/documentos/{documentoId}/archivo`.**
   - La API descifra el archivo y comprueba que su SHA-256 sea el registrado al subirlo. Si no coincide, responde con un error de servidor y no entrega nada.
   - Lo devuelve con su tipo (`application/pdf`, `image/jpeg` o `image/png`), con `Content-Disposition: inline` y un nombre de archivo sin datos personales, con `Cache-Control: no-store, private` y con `X-Content-Type-Options: nosniff`.
2. **Quién lo ve.** La regla está en el dominio (`autorizarVerArchivo`) y es más estrecha que la de lectura del expediente:

   | Quién | Qué ve | Motivo en la bitácora |
   | --- | --- | --- |
   | Administrador | Todos los documentos | `ADMINISTRADOR` |
   | La parte que lo subió | Sus propios documentos | `TITULAR` |
   | Arrendador del expediente | Los documentos de su arrendatario | `ARRENDADOR_EXPEDIENTE` |
   | Dueño, inmobiliaria o encargado del inmueble | Los documentos de quien postula, mientras la postulación siga enviada o aceptada | `ARRENDADOR_INMUEBLE` |
   | Auditor, cuentas de servicio y el resto | Nada; el auditor ve la huella y la bitácora | — |

   Si el arrendador rechaza la postulación o el postulante la retira, el dueño pierde el acceso.
3. **Cada consulta queda en la bitácora encadenada** como `documento.consultado`, con quién consultó y por qué motivo. Ver datos personales en claro también es un tratamiento del que hay que rendir cuentas (LOPDP, principio de responsabilidad proactiva).
4. **Solo el administrador decide.** El dueño ve los documentos para formarse criterio, pero la aprobación o el rechazo de lo que la IA no confirmó sigue siendo la decisión firmada del administrador (ADR 0015). Así se separan funciones: quien elige al arrendatario no certifica sus propios documentos, y la atestación on-chain tiene un único verificador.
5. **Visor en el módulo React.**
   - El botón «Ver documento» aparece en el expediente, en el detalle de la postulación y dentro del diálogo «Resolver revisión humana». Ahí el administrador ve el archivo junto a su decisión.
   - El archivo llega con el token de quien consulta y se muestra desde una URL `blob:` local, que se libera al cerrar. La caché de consultas no lo conserva (`gcTime: 0`).
   - Los PDF se dibujan con pdf.js en lienzos, con su «worker» en el hilo principal. Así funciona igual en Chrome para Android, donde no hay visor de PDF, sin un archivo aparte para el worker y con la CSP de la consola. Si pdf.js no logra dibujar el PDF, se usa el visor del navegador.
   - La CSP de la consola publicada admite `blob:` en `img-src`, `frame-src` y `object-src`, y solo para estas URL locales.
6. **Modo simulado.**
   - El simulador guarda en el navegador los archivos que sube el visitante (hasta 1,5 MB cada uno, aparte del estado).
   - Para los documentos sembrados genera un espécimen PDF con los datos sintéticos que «extrajo» la IA y la marca «ESPÉCIMEN».
   - Aplica la misma regla de acceso que la API.

## Alternativas descartadas

- **URL firmada al almacenamiento (Supabase Storage).** El archivo está cifrado con la clave del expediente, así que el almacenamiento no puede servirlo en claro. Además, una URL firmada funciona para cualquiera que la tenga mientras no vence y no deja rastro de quién la abrió.
- **Que el auditor vea los archivos.** Su función es comprobar la trazabilidad, y para eso bastan la huella, la atestación y la bitácora (principio de minimización).
- **Que el dueño apruebe los documentos de sus postulantes.** Tiene interés directo en la decisión y su firma no es la del verificador que atesta on-chain. Si el negocio lo pide, sería una ADR nueva con una firma y un esquema de atestación propios para el dueño.
- **Mostrar el PDF solo con el visor del navegador.** No existe en Chrome para Android, que es como muchos arrendadores usan BEMANI.

## Consecuencias

- La verificación manual deja de hacerse a ciegas, y el arrendador decide con los documentos a la vista.
- Cada apertura de un archivo agrega un evento a la bitácora.
- La consola suma pdf.js (unos 500 kB comprimidos), que se descarga solo la primera vez que se abre un PDF.
- El SDK expone la operación `obtenerArchivoDocumento`. Una plataforma anfitriona puede usar el visor del módulo o mostrar el archivo a su manera.
