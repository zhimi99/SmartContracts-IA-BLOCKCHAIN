"""API HTTP interna del motor IDP. Solo la consume la API del módulo dentro de la red privada."""

from __future__ import annotations

import hmac
import logging
from typing import Annotated

from fastapi import Depends, FastAPI, File, Form, HTTPException, Request, UploadFile, status
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from idp.api.esquemas import SaludDto, ValidacionDto
from idp.application.validar_documento import SolicitudValidacion, ValidarDocumento
from idp.domain.errores import DocumentoNoSoportado, ExtraccionFallida
from idp.domain.modelos import DatosDeclarados, TipoDocumento

log = logging.getLogger(__name__)

_bearer = HTTPBearer(auto_error=False)


def _problema(estado: int, titulo: str, detalle: str) -> JSONResponse:
    return JSONResponse(
        status_code=estado,
        media_type="application/problem+json",
        content={"type": "about:blank", "title": titulo, "status": estado, "detail": detalle},
    )


def crear_app(caso_uso: ValidarDocumento, token_servicio: str, max_bytes: int) -> FastAPI:
    app = FastAPI(
        title="Motor IDP - Gobernanza BEMANI",
        version="0.1.0",
        description="Validación de documentos con OCR, VLM y reglas; resultado firmado con EIP-712.",
    )

    def autenticar(credenciales: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)]) -> None:
        if credenciales is None or not hmac.compare_digest(
            credenciales.credentials.encode(), token_servicio.encode()
        ):
            raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Token de servicio inválido")

    @app.exception_handler(HTTPException)
    async def _http(_: Request, error: HTTPException) -> JSONResponse:
        return _problema(error.status_code, "Error de solicitud", str(error.detail))

    @app.exception_handler(DocumentoNoSoportado)
    async def _no_soportado(_: Request, error: DocumentoNoSoportado) -> JSONResponse:
        return _problema(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "Documento no soportado", str(error))

    @app.exception_handler(ExtraccionFallida)
    async def _extraccion(_: Request, error: ExtraccionFallida) -> JSONResponse:
        log.error("Extracción fallida: %s", error)
        return _problema(
            status.HTTP_502_BAD_GATEWAY, "Extracción fallida", "El extractor no devolvió resultado"
        )

    @app.get("/salud", response_model=SaludDto, response_model_by_alias=True)
    def salud() -> SaludDto:
        return SaludDto(estado="ok", model_version=caso_uso.model_version, firmante=caso_uso.firmante)

    @app.post(
        "/v1/validaciones",
        response_model=ValidacionDto,
        response_model_by_alias=True,
        dependencies=[Depends(autenticar)],
    )
    def validar(
        tipo: Annotated[TipoDocumento, Form()],
        archivo: Annotated[UploadFile, File()],
        nombre_declarado: Annotated[str | None, Form(alias="nombreDeclarado")] = None,
        identificacion_declarada: Annotated[str | None, Form(alias="identificacionDeclarada")] = None,
        sal: Annotated[str | None, Form(pattern=r"^0x[a-fA-F0-9]{64}$")] = None,
    ) -> ValidacionDto:
        contenido = archivo.file.read(max_bytes + 1)
        if len(contenido) > max_bytes:
            raise HTTPException(status.HTTP_413_CONTENT_TOO_LARGE, f"El archivo supera {max_bytes} bytes")
        if not contenido:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Archivo vacío")
        solicitud = SolicitudValidacion(
            tipo=tipo,
            contenido=contenido,
            media_type=archivo.content_type or "application/octet-stream",
            declarado=DatosDeclarados(
                nombre_completo=nombre_declarado, identificacion=identificacion_declarada
            ),
            sal=bytes.fromhex(sal[2:]) if sal else None,
        )
        return ValidacionDto.desde_dominio(caso_uso.ejecutar(solicitud))

    return app
