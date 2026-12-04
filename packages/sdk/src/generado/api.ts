// Generado por scripts/generar.mjs desde packages/api-contract/openapi.yaml: no editar a mano.
// Regenerar con `pnpm --filter @gobernanza/sdk generar`.
export interface paths {
    "/v1/expedientes": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Listar los expedientes visibles para quien consulta
         * @description Roles permitidos - Admin y Auditor ven todos; el resto de los usuarios, aquellos en los que es parte o que creó; una cuenta de servicio, los que creó. Del más reciente al más antiguo, con paginación por cursor. Es la bandeja del frontend; el detalle se lee con GET /v1/expedientes/{expedienteId}.
         */
        get: operations["listarExpedientes"];
        put?: never;
        /**
         * Crear un expediente de arrendamiento
         * @description Roles permitidos - Admin, Arrendador, cuenta de servicio.
         */
        post: operations["crearExpediente"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/expedientes/{expedienteId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Consultar un expediente con sus partes, documentos y contrato
         * @description Roles permitidos - Partes del expediente, Admin, Auditor.
         */
        get: operations["obtenerExpediente"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/expedientes/{expedienteId}/partes": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Invitar a un arrendatario o garante al expediente
         * @description Roles permitidos - Admin, Arrendador.
         */
        post: operations["agregarParte"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/expedientes/{expedienteId}/documentos": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Subir un documento e iniciar su validación con IA
         * @description Roles permitidos - Partes del expediente, cada una con sus propios documentos. El archivo se guarda cifrado y on-chain solo llega su huella con sal (ADR 0018). Responde 202; el resultado llega por el webhook documento.validado (atestado on-chain), documento.requiere_revision o documento.rechazado. Una parte tiene a lo sumo un documento vigente por tipo (409).
         */
        post: operations["subirDocumento"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/documentos/{documentoId}/validacion": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Ver el resultado de la validación IA de un documento
         * @description Roles permitidos - Dueño del documento, Admin.
         */
        get: operations["obtenerValidacion"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/documentos/{documentoId}/archivo": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Ver el archivo original de un documento
         * @description Devuelve el archivo descifrado para verlo antes de decidir (ADR 0029). Roles permitidos - Admin, el titular
         *     del documento, el arrendador del expediente y el arrendador del inmueble mientras la postulación siga
         *     enviada o aceptada; estos dos últimos solo ven los documentos del arrendatario. El auditor no ve archivos.
         *     Cada consulta queda en la bitácora (`documento.consultado`). La respuesta no se guarda en caché.
         */
        get: operations["obtenerArchivoDocumento"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/documentos/{documentoId}/revocacion": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Revocar la atestación on-chain de un documento
         * @description Roles permitidos - Admin. Para un documento ATESTADO en el que se detecta un fraude o un error después de certificarlo. El motivo es obligatorio y queda en la bitácora; on-chain solo viaja su hash, firmado con EIP-712 (RevocacionAtestacion) por la cuenta custodiada del administrador. Responde 202; el desenlace llega por el webhook documento.revocado. Los contratos ya activos no cambian; la revocación impide usar el documento en contratos nuevos.
         */
        post: operations["revocarAtestacion"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/validaciones/{validacionId}/decision": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Resolver un caso en revisión humana
         * @description Roles permitidos - Admin. El motivo es obligatorio y queda en la bitácora. Una aprobación se firma con EIP-712 (DecisionRevision) con la cuenta custodiada del administrador y el documento pasa a atestarse on-chain de forma asíncrona.
         */
        post: operations["decidirRevision"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/expedientes/{expedienteId}/contrato": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Generar el contrato en estado Borrador
         * @description Roles permitidos - Admin, Arrendador del expediente. Requiere el expediente APROBADO. La API fija el calendario con la política vigente (un vencimiento por mes, el día `diaDePago` de cada período, con las fechas a las 00:00 UTC) y pide al oráculo registrar el arriendo on-chain con las atestaciones del arrendador y del arrendatario (ADR 0016). El contrato queda BORRADOR hasta que el oráculo lo confirma (webhook contrato.validado). Si el registro on-chain se rechaza, sigue BORRADOR con motivoRechazo y se puede generar otra vez.
         */
        post: operations["generarContrato"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/contratos/{contratoId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Consultar el contrato con su estado off-chain y on-chain
         * @description Roles permitidos - Partes, Admin, Auditor y la cuenta de servicio que creó el expediente.
         */
        get: operations["obtenerContrato"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/contratos/{contratoId}/firmas": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Registrar la firma de una parte
         * @description Roles permitidos - Arrendador, Arrendatario. Requiere el contrato VALIDADO, es decir, ya registrado on-chain con las atestaciones de ambas partes. La cuenta custodiada de la parte firma los términos con EIP-712 (LeaseSignature del LeaseManager) y el oráculo registra la firma on-chain. Con ambas firmas el contrato queda FIRMADO y se notifica con el webhook contrato.firmado.
         */
        post: operations["firmarContrato"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/contratos/{contratoId}/pagos": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Listar los pagos mensuales del contrato
         * @description Roles permitidos - Partes, Admin, Auditor y la cuenta de servicio que creó el expediente. Incluye los pagos pendientes de aprobación y los rechazados, del más antiguo al más reciente.
         */
        get: operations["listarPagos"];
        put?: never;
        /**
         * Registrar un pago mensual y evaluar mora
         * @description Roles permitidos - Arrendatario, Admin. Solo con el módulo de pagos (ADR 0030); sin él responde 409 con el problema pagos-deshabilitados. El oráculo registra el pago on-chain solo con la decisión firmada de un administrador (EIP-712 DecisionArriendo, ADR 0016). El pago que informa un arrendatario queda PENDIENTE_APROBACION y aparece en solicitudesPendientes del contrato hasta que un administrador lo decide con POST /v1/solicitudes/{solicitudId}/decision (el id de la solicitud es el del pago); el que registra un administrador pasa directo a PENDIENTE_ONCHAIN. El monto debe ser el canon completo, los períodos se registran en orden y la fecha de pago no puede ser futura. El vencimiento de cada período sale del calendario fijado al crear el contrato on-chain, y la multa por mora se calcula on-chain. Con el pago registrado se notifica el webhook pago.registrado.
         */
        post: operations["registrarPago"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/contratos/{contratoId}/activacion": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Activar el contrato aceptado por las partes
         * @description Roles permitidos - Admin. Requiere el contrato FIRMADO. El administrador confirma fuera del sistema la entrada en vigencia del contrato (con el módulo de pagos, la recepción del depósito); la confirmación se firma con EIP-712 (DecisionArriendo) con su cuenta custodiada, y el oráculo activa el arriendo on-chain y emite su token (ADR 0016). Solo con el módulo de pagos el depósito queda en custodia como token de garantía (ADR 0030). Responde 202; el desenlace llega por el webhook contrato.activo.
         */
        post: operations["activarContrato"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/contratos/{contratoId}/pagos-multa": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Registrar el pago de multas acumuladas
         * @description Roles permitidos - Arrendatario, Admin. Solo con el módulo de pagos (ADR 0030); sin él responde 409 con el problema pagos-deshabilitados. Descuenta de la deuda por mora un pago hecho fuera del sistema. Igual que un pago mensual, el oráculo lo registra on-chain solo con la decisión firmada de un administrador (ADR 0016); el que informa un arrendatario queda en solicitudesPendientes hasta esa decisión. El monto no puede superar la deuda vigente. Con el pago registrado se notifica el webhook pago.registrado.
         */
        post: operations["registrarPagoMulta"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/contratos/{contratoId}/terminacion": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Terminar el contrato
         * @description Roles permitidos - Arrendador, Arrendatario, Admin. El oráculo ejecuta la terminación on-chain solo con la decisión firmada de un administrador (ADR 0016); la que solicita una parte queda en solicitudesPendientes hasta que un administrador la decide con POST /v1/solicitudes/{solicitudId}/decision. FIN_DE_PLAZO exige que haya llegado la fecha de fin. Sin el módulo de pagos (ADR 0030) la cadena solo registra la terminación y su motivo. Con el módulo, del depósito se cobran primero el canon de los períodos vencidos e impagos según el calendario fijado on-chain y luego la deuda por multas (ADR 0026); el resto vuelve al arrendatario y lo que el depósito no cubre queda como deuda. El desenlace llega por el webhook contrato.terminado.
         */
        post: operations["terminarContrato"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/solicitudes/{solicitudId}/decision": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Aprobar o rechazar la solicitud de una parte
         * @description Roles permitidos - Admin. Resuelve un pago, un pago de multas o una terminación que solicitó una parte (solicitudesPendientes del contrato). El motivo es obligatorio y queda en la bitácora. Una aprobación se firma con EIP-712 (DecisionArriendo, ADR 0016) con la cuenta custodiada del administrador, atada a la operación, al arriendo y a sus parámetros, y el oráculo la ejecuta on-chain de forma asíncrona. Un rechazo no llega a la cadena.
         */
        post: operations["decidirSolicitud"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/inmuebles": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Navegar el catálogo de inmuebles en arriendo
         * @description Roles permitidos - cualquier usuario con sesión. El catálogo muestra los inmuebles PUBLICADO; Admin y Auditor ven todos; con propios=true, el arrendador ve los suyos en cualquier estado. Del más reciente al más antiguo, con paginación por cursor (ADR 0028).
         */
        get: operations["listarInmuebles"];
        put?: never;
        /**
         * Publicar un inmueble en arriendo
         * @description Roles permitidos - Arrendador (dueño, inmobiliaria o encargado). El inmueble queda PUBLICADO y su id es el externalPropertyId de los expedientes de sus postulaciones.
         */
        post: operations["publicarInmueble"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/inmuebles/{inmuebleId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Consultar un inmueble del catálogo
         * @description Roles permitidos - cualquier usuario con sesión si está PUBLICADO; si no, su arrendador, Admin y Auditor.
         */
        get: operations["obtenerInmueble"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/inmuebles/{inmuebleId}/estado": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Pausar o volver a publicar un inmueble
         * @description Roles permitidos - Arrendador del inmueble, Admin. Un inmueble RESERVADO (con un postulante aceptado) no cambia por esta vía (409).
         */
        post: operations["cambiarEstadoInmueble"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/inmuebles/{inmuebleId}/postulaciones": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Postular a un inmueble publicado
         * @description Roles permitidos - Arrendatario. Abre un expediente con el postulante como ARRENDATARIO; ahí sube sus documentos, que valida la IA y, si no los confirma, un administrador (ADR 0015). Una postulación viva por postulante e inmueble (409). El ingreso, el nombre y el mensaje se guardan cifrados y nunca llegan a la cadena (ADR 0005).
         */
        post: operations["postular"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/postulaciones": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Listar postulaciones con su puntaje BEMANI
         * @description Roles permitidos - el Arrendatario ve las suyas; el Arrendador, las de sus inmuebles; Admin y Auditor, todas. De la más reciente a la más antigua, con paginación por cursor.
         */
        get: operations["listarPostulaciones"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/postulaciones/{postulacionId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Consultar una postulación con el desglose de su puntaje y las sugerencias
         * @description Roles permitidos - Postulante, Arrendador del inmueble, Admin, Auditor.
         */
        get: operations["obtenerPostulacion"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/postulaciones/{postulacionId}/decision": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Aceptar o rechazar una postulación
         * @description Roles permitidos - Arrendador del inmueble, Admin. Solo se acepta con los documentos obligatorios del postulante atestados (409). Al aceptar, el arrendador entra al expediente como ARRENDADOR, el inmueble queda RESERVADO y las demás postulaciones vivas se rechazan. El puntaje es un apoyo; la decisión es humana.
         */
        post: operations["decidirPostulacion"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/postulaciones/{postulacionId}/retiro": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Retirar la postulación propia
         * @description Roles permitidos - Postulante, mientras la postulación esté ENVIADA. Su expediente queda CERRADO.
         */
        post: operations["retirarPostulacion"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/verificar/{hash}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Verificar públicamente la autenticidad de un documento
         * @description Público, sin autenticación. Recibe la huella con sal impresa en el QR del contrato, SHA-256(sal ‖ SHA-256(archivo)) (ADR 0018). De un documento que no llegó a atestarse responde valido false, sin revelar si existe.
         */
        get: operations["verificarDocumento"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/auditoria": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Consultar la bitácora de auditoría
         * @description Roles permitidos - Admin y Auditor ven toda la bitácora; el resto de los usuarios, solo sus propias acciones. `entidad` filtra por tipo (`documento`) o por entidad exacta (`documento:<uuid>`).
         */
        get: operations["listarAuditoria"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/webhooks": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Suscribir la plataforma a eventos del módulo
         * @description Solo cuentas de servicio.
         */
        post: operations["suscribirWebhook"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/oauth/token": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Emitir un token para una cuenta de servicio (client credentials)
         * @description RFC 6749, sección 4.4. Las credenciales van en `Authorization` Basic o en el cuerpo. El token dura 15 minutos y lleva los scopes de la cuenta. Es la única operación POST sin Idempotency-Key, y sus errores siguen el formato de OAuth, no RFC 9457.
         */
        post: operations["emitirTokenServicio"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/salud": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Comprobar que el servicio responde */
        get: operations["obtenerSalud"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export interface webhooks {
    eventoDominio: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Evento de dominio entregado al backend de la plataforma
         * @description Firma HMAC-SHA256 en X-Gobernanza-Signature (t=timestamp,v1=firma). Reintentos con backoff exponencial durante 24 h. Usar id como clave de idempotencia.
         */
        post: operations["recibirEventoDominio"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export interface components {
    schemas: {
        Problem: {
            /** Format: uri */
            type: string;
            title: string;
            status: number;
            detail?: string;
            instance?: string;
            /** @description Qué parte de la petición no cumple el contrato (solo en errores de validación). */
            errores?: string[];
        };
        ErrorOauth: {
            /** @enum {string} */
            error: "invalid_request" | "invalid_client" | "unsupported_grant_type" | "invalid_scope";
            error_description?: string;
        };
        /** @enum {string} */
        TipoDocumento: "CEDULA" | "CONTRATO_ARRIENDO" | "ROL_DE_PAGOS" | "CERTIFICADO_PROPIEDAD" | "PLANILLA_SERVICIOS";
        /** @enum {string} */
        RolParte: "ARRENDADOR" | "ARRENDATARIO" | "GARANTE";
        /** @enum {string} */
        EstadoExpediente: "ABIERTO" | "EN_VALIDACION" | "APROBADO" | "RECHAZADO" | "CONTRATADO" | "CERRADO";
        /** @enum {string} */
        EstadoDocumento: "RECIBIDO" | "PROCESANDO" | "APROBADO" | "REVISION_HUMANA" | "RECHAZADO" | "ATESTADO" | "REVOCADO";
        /** @enum {string} */
        EstadoContrato: "BORRADOR" | "VALIDADO" | "FIRMADO" | "ACTIVO" | "EN_MORA" | "TERMINADO";
        /** @enum {string} */
        TipoEvento: "documento.validado" | "documento.requiere_revision" | "documento.rechazado" | "documento.revocado" | "expediente.aprobado" | "contrato.validado" | "contrato.firmado" | "contrato.activo" | "pago.registrado" | "contrato.en_mora" | "contrato.terminado";
        Dinero: {
            /** @description Decimal como texto para evitar errores de coma flotante. */
            monto: string;
            /** @constant */
            moneda: "USD";
        };
        CrearExpediente: {
            /** @description Id del inmueble en la plataforma existente. */
            externalPropertyId: string;
        };
        AgregarParte: {
            /** @description Id de Supabase del usuario. */
            externalUserId: string;
            rol: components["schemas"]["RolParte"];
            /** @description Nombre que la plataforma declara para la parte. El motor IA lo compara con sus documentos; se guarda cifrado y nunca llega a la cadena (ADR 0005). */
            nombreDeclarado?: string;
            /** @description Cédula o RUC declarados, con el mismo tratamiento que nombreDeclarado. */
            identificacionDeclarada?: string;
        };
        Parte: {
            /** Format: uuid */
            id: string;
            externalUserId: string;
            rol: components["schemas"]["RolParte"];
            /** @description Cuenta custodiada de la parte (ADR 0018), receptora de sus atestaciones. Es seudónima. */
            direccion?: string;
        };
        Documento: {
            /** Format: uuid */
            id: string;
            /**
             * Format: uuid
             * @description Parte del expediente dueña del documento.
             */
            parteId?: string;
            tipo: components["schemas"]["TipoDocumento"];
            estado: components["schemas"]["EstadoDocumento"];
            /** @description SHA-256 del archivo, para verificar la integridad del almacenamiento. Nunca sale del módulo. */
            sha256: string;
            /** @description SHA-256(sal ‖ SHA-256(archivo)), lo único que llega a la cadena (ADR 0018). Es la huella del QR y de la verificación pública. */
            huella?: string;
            /** Format: date-time */
            creadoEn?: string;
            /** @description Por qué quedó RECHAZADO (motor IA, revisión humana u oráculo). */
            motivoRechazo?: string;
            atestacion?: {
                easUid: string;
                txHash: string;
                /** Format: date-time */
                atestadaEn: string;
                revocada: boolean;
            };
        };
        Hallazgo: {
            /**
             * @description Campo del documento al que se refiere el hallazgo, o `documento` si se refiere al archivo completo (por ejemplo, un indicio forense de manipulación).
             * @example cedula
             * @example nombreCompleto
             * @example canonMensual
             * @example documento
             */
            campo: string;
            /** @enum {string} */
            severidad: "INFO" | "ADVERTENCIA" | "ERROR";
            mensaje: string;
            confianza?: number;
        };
        Validacion: {
            /** Format: uuid */
            id: string;
            /** Format: uuid */
            documentoId: string;
            /** @enum {string} */
            decision: "APROBADO" | "REVISION_HUMANA" | "RECHAZADO";
            score: number;
            hallazgos: components["schemas"]["Hallazgo"][];
            /** @description Solo visible para el dueño del documento y Admin. */
            camposExtraidos?: {
                [key: string]: unknown;
            };
            modelVersion: string;
            revisionHumana?: {
                /** @enum {string} */
                decision?: "APROBADO" | "RECHAZADO";
                motivo?: string;
                adminId?: string;
            } | null;
        };
        DecisionRevision: {
            /** @enum {string} */
            decision: "APROBADO" | "RECHAZADO";
            /** @description Queda en la bitácora con su hash firmado; no debe contener datos personales. */
            motivo: string;
        };
        RevocacionAtestacion: {
            /** @description Queda en la bitácora; no debe contener datos personales. */
            motivo: string;
        };
        Expediente: {
            /** Format: uuid */
            id: string;
            externalPropertyId: string;
            estado: components["schemas"]["EstadoExpediente"];
            policyVersion?: number;
            partes: components["schemas"]["Parte"][];
            documentos: components["schemas"]["Documento"][];
            /** Format: uuid */
            contratoId?: string | null;
        };
        ResumenExpediente: {
            /** Format: uuid */
            id: string;
            externalPropertyId: string;
            estado: components["schemas"]["EstadoExpediente"];
            policyVersion: number;
            partes: components["schemas"]["Parte"][];
            /** @description Cuántos documentos tiene el expediente en cada estado; los estados sin documentos no aparecen. */
            documentos: {
                total: number;
                porEstado: {
                    [key: string]: number;
                };
            };
            /** Format: uuid */
            contratoId: string | null;
            /** Format: date-time */
            creadoEn: string;
            /** Format: date-time */
            actualizadoEn: string;
        };
        /** @enum {string} */
        MotivoTerminacion: "FIN_DE_PLAZO" | "MUTUO_ACUERDO" | "INCUMPLIMIENTO";
        GenerarContrato: {
            /** @description Mayor que cero. */
            canonMensual: components["schemas"]["Dinero"];
            deposito: components["schemas"]["Dinero"];
            /** Format: date */
            inicio: string;
            /**
             * Format: date
             * @description Posterior a inicio. Hay un período por cada mes que empieza antes de esta fecha.
             */
            fin: string;
            /** @description Día del mes en que vence cada período; el primero que cae desde el inicio del período. */
            diaDePago: number;
        };
        Contrato: {
            /** Format: uuid */
            id: string;
            /** Format: uuid */
            expedienteId: string;
            estado: components["schemas"]["EstadoContrato"];
            canonMensual: components["schemas"]["Dinero"];
            deposito: components["schemas"]["Dinero"];
            /** Format: date */
            inicio: string;
            /** Format: date */
            fin: string;
            diaDePago?: number;
            /** @description Versión de la política de gobernanza que fijó el plazo de gracia y la multa por mora. */
            politicaVersion?: number;
            /** @description Vencimiento de cada período, fijado on-chain al registrar el contrato (ADR 0016). */
            calendario?: components["schemas"]["Vencimiento"][];
            /** @description Si el módulo acepta pagos, mora y multas del contrato (ADR 0030). En false, el canon, el depósito y el calendario son términos del contrato registrados on-chain, pero no se registran pagos ni se custodia el depósito. */
            pagosHabilitados: boolean;
            /** @description Por qué el oráculo rechazó registrar el contrato on-chain (solo en BORRADOR). */
            motivoRechazo?: string;
            onChain?: {
                /** @description Dirección del LeaseManager que guarda el arriendo (ADR 0011). */
                leaseAddress?: string;
                /** @description leaseId del arriendo en el LeaseManager, que también es el id de su token ERC-721. */
                tokenId?: string;
                periodosPagados?: number;
                /** @description Multas por mora pendientes; siempre cero sin el módulo de pagos (ADR 0030). En un contrato TERMINADO, el saldo de canon impago y multas que el depósito no cubrió (ADR 0026). */
                deuda?: components["schemas"]["Dinero"];
                /** @description Transacción que registró el arriendo. */
                txHash?: string;
                /** Format: uri */
                explorerUrl?: string;
            } | null;
            /** @description Firmas de las partes ya registradas on-chain. */
            firmas?: {
                rol?: components["schemas"]["RolParte"];
                /** Format: date-time */
                firmadoEn?: string;
                txHash?: string;
            }[];
            /** @description Solicitudes de las partes que esperan la decisión de un administrador. */
            solicitudesPendientes?: components["schemas"]["SolicitudContrato"][];
        };
        Vencimiento: {
            /** @description Mes en que empieza el período. */
            periodo: string;
            /** Format: date */
            vence: string;
        };
        SolicitudContrato: {
            /**
             * Format: uuid
             * @description Id para POST /v1/solicitudes/{solicitudId}/decision; en un pago, es el id del pago.
             */
            id: string;
            /** @enum {string} */
            tipo: "PAGO" | "PAGO_MULTA" | "TERMINACION";
            /** Format: date-time */
            solicitadaEn: string;
            /** @description Solo PAGO. */
            periodo?: string;
            monto?: components["schemas"]["Dinero"];
            /** Format: date */
            fechaPago?: string;
            motivo?: components["schemas"]["MotivoTerminacion"];
        };
        DecisionSolicitud: {
            /** @enum {string} */
            decision: "APROBADO" | "RECHAZADO";
            /** @description Queda en la bitácora; on-chain solo viaja su hash firmado. No debe contener datos personales. */
            motivo: string;
        };
        Firma: {
            /** @constant */
            aceptaTerminos: true;
        };
        RegistrarPago: {
            periodo: string;
            monto: components["schemas"]["Dinero"];
            /** Format: date */
            fechaPago: string;
            /** @description Referencia del pago real realizado fuera del sistema. Queda en la bitácora y on-chain solo viaja su hash; no debe contener datos personales. */
            referenciaExterna?: string;
        };
        ConfirmacionDeposito: {
            /**
             * Format: date
             * @description Fecha en que se recibió el depósito o, sin el módulo de pagos (ADR 0030), en que el contrato entra en vigencia. No puede ser futura.
             */
            fechaRecepcion: string;
            /** @description Referencia de la transferencia, del recibo o del acta de entrega. Queda en la bitácora y on-chain solo viaja su hash; no debe contener datos personales. */
            referenciaExterna: string;
        };
        RegistrarPagoMulta: {
            monto: components["schemas"]["Dinero"];
            /** Format: date */
            fechaPago: string;
            /** @description Referencia del pago real realizado fuera del sistema. Queda en la bitácora y on-chain solo viaja su hash; no debe contener datos personales. */
            referenciaExterna?: string;
        };
        Pago: {
            /** Format: uuid */
            id: string;
            periodo: string;
            /** Format: date */
            vence?: string;
            /** Format: date */
            fechaPago?: string;
            monto: components["schemas"]["Dinero"];
            /** @description Multa por mora que el pago sumó a la deuda, calculada on-chain. */
            multa?: components["schemas"]["Dinero"];
            /** @enum {string} */
            estado: "PENDIENTE_APROBACION" | "PENDIENTE_ONCHAIN" | "REGISTRADO" | "RECHAZADO";
            txHash?: string | null;
            /** @description Rechazo del administrador o del oráculo. */
            motivoRechazo?: string;
        };
        /** @enum {string} */
        TipoInmueble: "DEPARTAMENTO" | "CASA" | "SUITE";
        /**
         * @description En calidad de qué publica el arrendador - dueño, empresa inmobiliaria o encargado del inmueble.
         * @enum {string}
         */
        CalidadArrendador: "PROPIETARIO" | "INMOBILIARIA" | "ENCARGADO";
        /** @enum {string} */
        EstadoInmueble: "PUBLICADO" | "PAUSADO" | "RESERVADO";
        /** @enum {string} */
        EstadoPostulacion: "ENVIADA" | "ACEPTADA" | "RECHAZADA" | "RETIRADA";
        PublicarInmueble: {
            calidad: components["schemas"]["CalidadArrendador"];
            /** @description Nombre comercial de la inmobiliaria o del encargado. */
            anunciante?: string;
            titulo: string;
            descripcion: string;
            tipo: components["schemas"]["TipoInmueble"];
            /** @description Torre, manzana o sector dentro de la ciudad satélite; sin datos de personas. */
            sector: string;
            ciudad: string;
            canonMensual: components["schemas"]["Dinero"];
            deposito: components["schemas"]["Dinero"];
            habitaciones: number;
            banos: number;
            areaM2: number;
            /** @description Ocupantes que admite. */
            capacidad: number;
            amoblado: boolean;
            admiteMascotas: boolean;
            /** Format: date */
            disponibleDesde: string;
        };
        Inmueble: {
            /** Format: uuid */
            id: string;
            calidad: components["schemas"]["CalidadArrendador"];
            anunciante?: string;
            titulo: string;
            descripcion: string;
            tipo: components["schemas"]["TipoInmueble"];
            sector: string;
            ciudad: string;
            canonMensual: components["schemas"]["Dinero"];
            deposito: components["schemas"]["Dinero"];
            habitaciones: number;
            banos: number;
            areaM2: number;
            capacidad: number;
            amoblado: boolean;
            admiteMascotas: boolean;
            /** Format: date */
            disponibleDesde: string;
            estado: components["schemas"]["EstadoInmueble"];
            /** Format: date-time */
            publicadoEn: string;
            /** @description Quien consulta es el arrendador que lo publicó. */
            propio: boolean;
            /** @description Solo para su arrendador, Admin y Auditor. */
            postulaciones?: {
                total: number;
                /** @description Postulaciones ENVIADA que esperan la decisión. */
                pendientes: number;
            };
            /**
             * Format: uuid
             * @description Solo para un arrendatario - su postulación viva a este inmueble.
             */
            miPostulacionId?: string | null;
        };
        CambioEstadoInmueble: {
            /** @enum {string} */
            estado: "PUBLICADO" | "PAUSADO";
        };
        Postular: {
            /** @description El motor IA lo compara con la cédula; se guarda cifrado (ADR 0005). */
            nombreDeclarado: string;
            /** @description Cédula o RUC, con el mismo tratamiento que nombreDeclarado. */
            identificacionDeclarada: string;
            /** @description Ingreso neto mensual. El puntaje lo contrasta con el rol de pagos verificado. */
            ingresoMensual: components["schemas"]["Dinero"];
            ocupantes: number;
            mascotas: boolean;
            /** Format: date */
            fechaIngreso: string;
            /** @description Presentación para el arrendador. */
            mensaje?: string;
        };
        ComponentePuntaje: {
            /** @enum {string} */
            clave: "documentos" | "capacidad" | "historial" | "confianzaIa" | "ajuste";
            puntos: number;
            maximo: number;
            detalle: string;
        };
        /** @description Puntaje explicable de 0 a 100 (ADR 0028). Es un apoyo a la decisión del arrendador; no decide solo (LOPDP, art. 20). */
        PuntajeBemani: {
            /** @example bemani-1 */
            version: string;
            total: number;
            /**
             * @description ALTO desde 75, MEDIO desde 50. Un documento rechazado o revocado lo deja en BAJO.
             * @enum {string}
             */
            nivel: "ALTO" | "MEDIO" | "BAJO";
            /**
             * @description Estado de los documentos obligatorios del postulante. REQUIERE_REVISION significa que la IA no los confirmó y espera al administrador.
             * @enum {string}
             */
            verificacion: "OBSERVADA" | "REQUIERE_REVISION" | "PENDIENTE" | "EN_CURSO" | "COMPLETA";
            /** @description Canon sobre ingreso (0,3 = 30 %). El arrendador ve esta relación y no el ingreso. */
            relacionCanonIngreso: number | null;
            componentes: components["schemas"]["ComponentePuntaje"][];
            sugerencias: {
                /** @enum {string} */
                tipo: "RIESGO" | "ACCION" | "ADVERTENCIA" | "POSITIVA";
                mensaje: string;
            }[];
        };
        Postulacion: {
            /** Format: uuid */
            id: string;
            /** Format: uuid */
            inmuebleId: string;
            inmueble: {
                titulo: string;
                sector: string;
                canonMensual: components["schemas"]["Dinero"];
            };
            /**
             * Format: uuid
             * @description Expediente donde el postulante sube sus documentos.
             */
            expedienteId: string;
            postulanteId: string;
            estado: components["schemas"]["EstadoPostulacion"];
            /** @description Solo para el postulante, el arrendador del inmueble y Admin. */
            nombrePostulante?: string;
            /** @description Solo para el postulante y Admin. */
            ingresoMensual?: components["schemas"]["Dinero"];
            mensaje?: string;
            ocupantes: number;
            mascotas: boolean;
            /** Format: date */
            fechaIngreso: string;
            /** @description Documento vigente de cada tipo que subió el postulante, sin sus campos extraídos. */
            documentos: {
                /** Format: uuid */
                id: string;
                tipo: components["schemas"]["TipoDocumento"];
                estado: components["schemas"]["EstadoDocumento"];
                scoreIa?: number;
                /** @description Un administrador lo aprobó en la revisión humana porque la IA no lo confirmó. */
                revisadoPorHumano: boolean;
            }[];
            puntaje: components["schemas"]["PuntajeBemani"];
            motivoDecision?: string;
            /** Format: date-time */
            creadaEn: string;
            /** Format: date-time */
            decididaEn?: string;
        };
        DecisionPostulacion: {
            /** @enum {string} */
            decision: "ACEPTADA" | "RECHAZADA";
            /** @description Queda en la postulación; no debe contener datos personales. */
            motivo?: string;
        };
        Verificacion: {
            valido: boolean;
            tipo?: components["schemas"]["TipoDocumento"];
            /** Format: date-time */
            atestadoEn?: string;
            easUid?: string;
            revocado?: boolean;
        };
        EventoAuditoria: {
            /** Format: uuid */
            id: string;
            actor: string;
            accion: string;
            entidad: string;
            /** Format: date-time */
            ocurridoEn: string;
            hash: string;
            prevHash?: string | null;
        };
        EventoWebhook: {
            /** Format: uuid */
            id: string;
            type: components["schemas"]["TipoEvento"];
            /** Format: date-time */
            occurredAt: string;
            data: {
                /** Format: uuid */
                expedienteId: string;
                externalPropertyId?: string;
                /** Format: uuid */
                documentoId?: string;
                /** Format: uuid */
                contratoId?: string;
            };
        };
    };
    responses: {
        /** @description Error (RFC 9457) */
        Problem: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        /** @description El API Gateway limitó las peticiones del cliente (ADR 0020). Se puede reintentar después de `Retry-After`. */
        DemasiadasPeticiones: {
            headers: {
                /** @description Segundos que el cliente debe esperar antes de reintentar. */
                "Retry-After"?: number;
                [name: string]: unknown;
            };
            content: {
                "text/plain": string;
            };
        };
    };
    parameters: {
        IdempotencyKey: string;
        ExpedienteId: string;
        DocumentoId: string;
        ContratoId: string;
        InmuebleId: string;
        PostulacionId: string;
        Cursor: string;
        Limit: number;
    };
    requestBodies: never;
    headers: never;
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    listarExpedientes: {
        parameters: {
            query?: {
                estado?: components["schemas"]["EstadoExpediente"];
                /** @description Solo los expedientes de ese inmueble de la plataforma. */
                externalPropertyId?: string;
                cursor?: components["parameters"]["Cursor"];
                limit?: components["parameters"]["Limit"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Página de expedientes */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        items: components["schemas"]["ResumenExpediente"][];
                        nextCursor: string | null;
                    };
                };
            };
            400: components["responses"]["Problem"];
            401: components["responses"]["Problem"];
            429: components["responses"]["DemasiadasPeticiones"];
        };
    };
    crearExpediente: {
        parameters: {
            query?: never;
            header: {
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CrearExpediente"];
            };
        };
        responses: {
            /** @description Expediente creado */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Expediente"];
                };
            };
            400: components["responses"]["Problem"];
            401: components["responses"]["Problem"];
            403: components["responses"]["Problem"];
            409: components["responses"]["Problem"];
            422: components["responses"]["Problem"];
            429: components["responses"]["DemasiadasPeticiones"];
        };
    };
    obtenerExpediente: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                expedienteId: components["parameters"]["ExpedienteId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Expediente */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Expediente"];
                };
            };
            401: components["responses"]["Problem"];
            403: components["responses"]["Problem"];
            404: components["responses"]["Problem"];
            429: components["responses"]["DemasiadasPeticiones"];
        };
    };
    agregarParte: {
        parameters: {
            query?: never;
            header: {
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                expedienteId: components["parameters"]["ExpedienteId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AgregarParte"];
            };
        };
        responses: {
            /** @description Parte agregada */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Parte"];
                };
            };
            400: components["responses"]["Problem"];
            401: components["responses"]["Problem"];
            403: components["responses"]["Problem"];
            404: components["responses"]["Problem"];
            409: components["responses"]["Problem"];
            422: components["responses"]["Problem"];
            429: components["responses"]["DemasiadasPeticiones"];
        };
    };
    subirDocumento: {
        parameters: {
            query?: never;
            header: {
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                expedienteId: components["parameters"]["ExpedienteId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "multipart/form-data": {
                    tipo: components["schemas"]["TipoDocumento"];
                    /** @description PDF, JPG o PNG, máximo 15 MB. */
                    archivo: string;
                };
            };
        };
        responses: {
            /** @description Documento recibido; validación en curso */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Documento"];
                };
            };
            400: components["responses"]["Problem"];
            401: components["responses"]["Problem"];
            403: components["responses"]["Problem"];
            404: components["responses"]["Problem"];
            409: components["responses"]["Problem"];
            413: components["responses"]["Problem"];
            415: components["responses"]["Problem"];
            422: components["responses"]["Problem"];
            429: components["responses"]["DemasiadasPeticiones"];
        };
    };
    obtenerValidacion: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                documentoId: components["parameters"]["DocumentoId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Resultado de validación */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Validacion"];
                };
            };
            403: components["responses"]["Problem"];
            404: components["responses"]["Problem"];
            429: components["responses"]["DemasiadasPeticiones"];
        };
    };
    obtenerArchivoDocumento: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                documentoId: components["parameters"]["DocumentoId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Archivo original, con el mismo SHA-256 registrado al subirlo */
            200: {
                headers: {
                    /** @description `inline` con un nombre de archivo sin datos personales. */
                    "Content-Disposition"?: string;
                    "Cache-Control"?: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/pdf": string;
                    "image/jpeg": string;
                    "image/png": string;
                };
            };
            403: components["responses"]["Problem"];
            404: components["responses"]["Problem"];
            429: components["responses"]["DemasiadasPeticiones"];
        };
    };
    revocarAtestacion: {
        parameters: {
            query?: never;
            header: {
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                documentoId: components["parameters"]["DocumentoId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RevocacionAtestacion"];
            };
        };
        responses: {
            /** @description Revocación en curso */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Documento"];
                };
            };
            400: components["responses"]["Problem"];
            401: components["responses"]["Problem"];
            403: components["responses"]["Problem"];
            404: components["responses"]["Problem"];
            409: components["responses"]["Problem"];
            422: components["responses"]["Problem"];
            429: components["responses"]["DemasiadasPeticiones"];
        };
    };
    decidirRevision: {
        parameters: {
            query?: never;
            header: {
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                validacionId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["DecisionRevision"];
            };
        };
        responses: {
            /** @description Decisión registrada */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Validacion"];
                };
            };
            400: components["responses"]["Problem"];
            401: components["responses"]["Problem"];
            403: components["responses"]["Problem"];
            404: components["responses"]["Problem"];
            409: components["responses"]["Problem"];
            422: components["responses"]["Problem"];
            429: components["responses"]["DemasiadasPeticiones"];
        };
    };
    generarContrato: {
        parameters: {
            query?: never;
            header: {
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                expedienteId: components["parameters"]["ExpedienteId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["GenerarContrato"];
            };
        };
        responses: {
            /** @description Contrato generado */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Contrato"];
                };
            };
            400: components["responses"]["Problem"];
            401: components["responses"]["Problem"];
            403: components["responses"]["Problem"];
            404: components["responses"]["Problem"];
            409: components["responses"]["Problem"];
            422: components["responses"]["Problem"];
            429: components["responses"]["DemasiadasPeticiones"];
        };
    };
    obtenerContrato: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                contratoId: components["parameters"]["ContratoId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Contrato */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Contrato"];
                };
            };
            401: components["responses"]["Problem"];
            403: components["responses"]["Problem"];
            404: components["responses"]["Problem"];
            429: components["responses"]["DemasiadasPeticiones"];
        };
    };
    firmarContrato: {
        parameters: {
            query?: never;
            header: {
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                contratoId: components["parameters"]["ContratoId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["Firma"];
            };
        };
        responses: {
            /** @description Firma en registro on-chain */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Contrato"];
                };
            };
            400: components["responses"]["Problem"];
            401: components["responses"]["Problem"];
            403: components["responses"]["Problem"];
            404: components["responses"]["Problem"];
            409: components["responses"]["Problem"];
            422: components["responses"]["Problem"];
            429: components["responses"]["DemasiadasPeticiones"];
        };
    };
    listarPagos: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                contratoId: components["parameters"]["ContratoId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Pagos del contrato */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        items: components["schemas"]["Pago"][];
                    };
                };
            };
            401: components["responses"]["Problem"];
            403: components["responses"]["Problem"];
            404: components["responses"]["Problem"];
            429: components["responses"]["DemasiadasPeticiones"];
        };
    };
    registrarPago: {
        parameters: {
            query?: never;
            header: {
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                contratoId: components["parameters"]["ContratoId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RegistrarPago"];
            };
        };
        responses: {
            /** @description Pago pendiente de aprobación o en registro on-chain */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Pago"];
                };
            };
            400: components["responses"]["Problem"];
            401: components["responses"]["Problem"];
            403: components["responses"]["Problem"];
            404: components["responses"]["Problem"];
            409: components["responses"]["Problem"];
            422: components["responses"]["Problem"];
            429: components["responses"]["DemasiadasPeticiones"];
        };
    };
    activarContrato: {
        parameters: {
            query?: never;
            header: {
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                contratoId: components["parameters"]["ContratoId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ConfirmacionDeposito"];
            };
        };
        responses: {
            /** @description Activación en curso */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Contrato"];
                };
            };
            400: components["responses"]["Problem"];
            401: components["responses"]["Problem"];
            403: components["responses"]["Problem"];
            404: components["responses"]["Problem"];
            409: components["responses"]["Problem"];
            422: components["responses"]["Problem"];
            429: components["responses"]["DemasiadasPeticiones"];
        };
    };
    registrarPagoMulta: {
        parameters: {
            query?: never;
            header: {
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                contratoId: components["parameters"]["ContratoId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RegistrarPagoMulta"];
            };
        };
        responses: {
            /** @description Pago de multas pendiente de aprobación o en registro on-chain */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Contrato"];
                };
            };
            400: components["responses"]["Problem"];
            401: components["responses"]["Problem"];
            403: components["responses"]["Problem"];
            404: components["responses"]["Problem"];
            409: components["responses"]["Problem"];
            422: components["responses"]["Problem"];
            429: components["responses"]["DemasiadasPeticiones"];
        };
    };
    terminarContrato: {
        parameters: {
            query?: never;
            header: {
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                contratoId: components["parameters"]["ContratoId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    motivo: components["schemas"]["MotivoTerminacion"];
                };
            };
        };
        responses: {
            /** @description Terminación pendiente de aprobación o en registro on-chain */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Contrato"];
                };
            };
            400: components["responses"]["Problem"];
            401: components["responses"]["Problem"];
            403: components["responses"]["Problem"];
            404: components["responses"]["Problem"];
            409: components["responses"]["Problem"];
            422: components["responses"]["Problem"];
            429: components["responses"]["DemasiadasPeticiones"];
        };
    };
    decidirSolicitud: {
        parameters: {
            query?: never;
            header: {
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                solicitudId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["DecisionSolicitud"];
            };
        };
        responses: {
            /** @description Decisión registrada */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Contrato"];
                };
            };
            400: components["responses"]["Problem"];
            401: components["responses"]["Problem"];
            403: components["responses"]["Problem"];
            404: components["responses"]["Problem"];
            409: components["responses"]["Problem"];
            422: components["responses"]["Problem"];
            429: components["responses"]["DemasiadasPeticiones"];
        };
    };
    listarInmuebles: {
        parameters: {
            query?: {
                /** @description Solo los inmuebles que publicó quien consulta. */
                propios?: boolean;
                tipo?: components["schemas"]["TipoInmueble"];
                /** @description Solo para Admin, Auditor y el arrendador con propios=true; el catálogo público siempre es PUBLICADO. */
                estado?: components["schemas"]["EstadoInmueble"];
                /** @description Canon mensual máximo en USD. */
                canonMaximo?: string;
                habitacionesMinimas?: number;
                cursor?: components["parameters"]["Cursor"];
                limit?: components["parameters"]["Limit"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Página del catálogo */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        items: components["schemas"]["Inmueble"][];
                        nextCursor: string | null;
                    };
                };
            };
            400: components["responses"]["Problem"];
            401: components["responses"]["Problem"];
            429: components["responses"]["DemasiadasPeticiones"];
        };
    };
    publicarInmueble: {
        parameters: {
            query?: never;
            header: {
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PublicarInmueble"];
            };
        };
        responses: {
            /** @description Inmueble publicado */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Inmueble"];
                };
            };
            400: components["responses"]["Problem"];
            401: components["responses"]["Problem"];
            403: components["responses"]["Problem"];
            409: components["responses"]["Problem"];
            422: components["responses"]["Problem"];
            429: components["responses"]["DemasiadasPeticiones"];
        };
    };
    obtenerInmueble: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                inmuebleId: components["parameters"]["InmuebleId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Inmueble */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Inmueble"];
                };
            };
            401: components["responses"]["Problem"];
            403: components["responses"]["Problem"];
            404: components["responses"]["Problem"];
            429: components["responses"]["DemasiadasPeticiones"];
        };
    };
    cambiarEstadoInmueble: {
        parameters: {
            query?: never;
            header: {
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                inmuebleId: components["parameters"]["InmuebleId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CambioEstadoInmueble"];
            };
        };
        responses: {
            /** @description Inmueble con su nuevo estado */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Inmueble"];
                };
            };
            400: components["responses"]["Problem"];
            401: components["responses"]["Problem"];
            403: components["responses"]["Problem"];
            404: components["responses"]["Problem"];
            409: components["responses"]["Problem"];
            422: components["responses"]["Problem"];
            429: components["responses"]["DemasiadasPeticiones"];
        };
    };
    postular: {
        parameters: {
            query?: never;
            header: {
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                inmuebleId: components["parameters"]["InmuebleId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["Postular"];
            };
        };
        responses: {
            /** @description Postulación enviada */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Postulacion"];
                };
            };
            400: components["responses"]["Problem"];
            401: components["responses"]["Problem"];
            403: components["responses"]["Problem"];
            404: components["responses"]["Problem"];
            409: components["responses"]["Problem"];
            422: components["responses"]["Problem"];
            429: components["responses"]["DemasiadasPeticiones"];
        };
    };
    listarPostulaciones: {
        parameters: {
            query?: {
                inmuebleId?: string;
                estado?: components["schemas"]["EstadoPostulacion"];
                cursor?: components["parameters"]["Cursor"];
                limit?: components["parameters"]["Limit"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Página de postulaciones */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        items: components["schemas"]["Postulacion"][];
                        nextCursor: string | null;
                    };
                };
            };
            400: components["responses"]["Problem"];
            401: components["responses"]["Problem"];
            403: components["responses"]["Problem"];
            429: components["responses"]["DemasiadasPeticiones"];
        };
    };
    obtenerPostulacion: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                postulacionId: components["parameters"]["PostulacionId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Postulación */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Postulacion"];
                };
            };
            401: components["responses"]["Problem"];
            403: components["responses"]["Problem"];
            404: components["responses"]["Problem"];
            429: components["responses"]["DemasiadasPeticiones"];
        };
    };
    decidirPostulacion: {
        parameters: {
            query?: never;
            header: {
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                postulacionId: components["parameters"]["PostulacionId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["DecisionPostulacion"];
            };
        };
        responses: {
            /** @description Postulación decidida */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Postulacion"];
                };
            };
            400: components["responses"]["Problem"];
            401: components["responses"]["Problem"];
            403: components["responses"]["Problem"];
            404: components["responses"]["Problem"];
            409: components["responses"]["Problem"];
            422: components["responses"]["Problem"];
            429: components["responses"]["DemasiadasPeticiones"];
        };
    };
    retirarPostulacion: {
        parameters: {
            query?: never;
            header: {
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                postulacionId: components["parameters"]["PostulacionId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Postulación retirada */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Postulacion"];
                };
            };
            401: components["responses"]["Problem"];
            403: components["responses"]["Problem"];
            404: components["responses"]["Problem"];
            409: components["responses"]["Problem"];
            422: components["responses"]["Problem"];
            429: components["responses"]["DemasiadasPeticiones"];
        };
    };
    verificarDocumento: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                hash: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Resultado de verificación */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Verificacion"];
                };
            };
            400: components["responses"]["Problem"];
            429: components["responses"]["DemasiadasPeticiones"];
        };
    };
    listarAuditoria: {
        parameters: {
            query?: {
                entidad?: string;
                cursor?: components["parameters"]["Cursor"];
                limit?: components["parameters"]["Limit"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Página de eventos de auditoría */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        items: components["schemas"]["EventoAuditoria"][];
                        nextCursor?: string | null;
                    };
                };
            };
            400: components["responses"]["Problem"];
            403: components["responses"]["Problem"];
            429: components["responses"]["DemasiadasPeticiones"];
        };
    };
    suscribirWebhook: {
        parameters: {
            query?: never;
            header: {
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /** Format: uri */
                    url: string;
                    eventos: components["schemas"]["TipoEvento"][];
                };
            };
        };
        responses: {
            /** @description Suscripción creada; el secreto HMAC se entrega una sola vez */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        /** Format: uuid */
                        id: string;
                        secret: string;
                    };
                };
            };
            400: components["responses"]["Problem"];
            401: components["responses"]["Problem"];
            403: components["responses"]["Problem"];
            409: components["responses"]["Problem"];
            422: components["responses"]["Problem"];
            429: components["responses"]["DemasiadasPeticiones"];
        };
    };
    emitirTokenServicio: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/x-www-form-urlencoded": {
                    /** @constant */
                    grant_type: "client_credentials";
                    client_id?: string;
                    client_secret?: string;
                    /** @description Scopes separados por espacios; por defecto, todos los de la cuenta. */
                    scope?: string;
                };
            };
        };
        responses: {
            /** @description Token emitido */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        access_token: string;
                        /** @constant */
                        token_type: "Bearer";
                        expires_in: number;
                        scope: string;
                    };
                };
            };
            /** @description Solicitud inválida (unsupported_grant_type, invalid_scope) */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorOauth"];
                };
            };
            /** @description Credenciales de cliente inválidas (invalid_client) */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorOauth"];
                };
            };
            429: components["responses"]["DemasiadasPeticiones"];
        };
    };
    obtenerSalud: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Servicio en marcha */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        /** @constant */
                        estado: "ok";
                    };
                };
            };
            429: components["responses"]["DemasiadasPeticiones"];
        };
    };
    recibirEventoDominio: {
        parameters: {
            query?: never;
            header: {
                "X-Gobernanza-Signature": string;
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["EventoWebhook"];
            };
        };
        responses: {
            /** @description Evento aceptado */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Firma inválida */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
}
