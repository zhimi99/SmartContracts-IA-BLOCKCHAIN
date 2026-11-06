import type { EstadoContrato, EstadoDocumento, EstadoExpediente, Pago } from "@gobernanza/sdk";
import { ESTADOS_CONTRATO, ESTADOS_DOCUMENTO, ESTADOS_EXPEDIENTE, ESTADOS_PAGO } from "../formato";
import { Insignia, type Tono } from "./ui";

const TONO_EXPEDIENTE: Record<EstadoExpediente, Tono> = {
  ABIERTO: "neutro",
  EN_VALIDACION: "info",
  APROBADO: "exito",
  RECHAZADO: "peligro",
  CONTRATADO: "marca",
  CERRADO: "neutro",
};

const TONO_DOCUMENTO: Record<EstadoDocumento, Tono> = {
  RECIBIDO: "info",
  PROCESANDO: "info",
  APROBADO: "info",
  REVISION_HUMANA: "aviso",
  RECHAZADO: "peligro",
  ATESTADO: "exito",
  REVOCADO: "peligro",
};

const TONO_CONTRATO: Record<EstadoContrato, Tono> = {
  BORRADOR: "neutro",
  VALIDADO: "info",
  FIRMADO: "marca",
  ACTIVO: "exito",
  EN_MORA: "peligro",
  TERMINADO: "neutro",
};

const TONO_PAGO: Record<Pago["estado"], Tono> = {
  PENDIENTE_APROBACION: "aviso",
  PENDIENTE_ONCHAIN: "info",
  REGISTRADO: "exito",
  RECHAZADO: "peligro",
};

export function EstadoExpedienteInsignia({ estado }: { readonly estado: EstadoExpediente }) {
  return <Insignia tono={TONO_EXPEDIENTE[estado]}>{ESTADOS_EXPEDIENTE[estado]}</Insignia>;
}

export function EstadoDocumentoInsignia({ estado }: { readonly estado: EstadoDocumento }) {
  const enCurso = estado === "RECIBIDO" || estado === "PROCESANDO" || estado === "APROBADO";
  return (
    <Insignia tono={TONO_DOCUMENTO[estado]} pulso={enCurso}>
      {estado === "APROBADO" ? "Aprobado, atestando…" : ESTADOS_DOCUMENTO[estado]}
    </Insignia>
  );
}

export function EstadoContratoInsignia({
  estado,
  enCurso = false,
}: {
  readonly estado: EstadoContrato;
  readonly enCurso?: boolean;
}) {
  return (
    <Insignia tono={TONO_CONTRATO[estado]} pulso={enCurso}>
      {enCurso && estado === "BORRADOR" ? "Registrándose on-chain" : ESTADOS_CONTRATO[estado]}
    </Insignia>
  );
}

export function EstadoPagoInsignia({ estado }: { readonly estado: Pago["estado"] }) {
  return (
    <Insignia tono={TONO_PAGO[estado]} pulso={estado === "PENDIENTE_ONCHAIN"}>
      {ESTADOS_PAGO[estado]}
    </Insignia>
  );
}
