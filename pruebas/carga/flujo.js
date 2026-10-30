// Pruebas de rendimiento de la API del módulo a través del API Gateway (ADR 0020).
//
// Cada iteración es el alta de un arriendo como la hace la plataforma: el arrendador crea el expediente e invita al
// arrendatario, ambos suben su cédula, consultan el expediente y un tercero verifica una huella pública.
//
//   PERFIL=humo|carga|estres|picos|comparacion  (por omisión, humo)
//   PRUEBAS_OBJETIVO=gateway|directo            (directo: la API sin gateway, para medir su sobrecosto)
//
// Ver pruebas/README.md para ejecutar cada perfil y docs/pruebas para los resultados.
import { check, group, sleep } from "k6";
import exec from "k6/execution";
import {
  agregarParte,
  BASE,
  crearExpediente,
  ipCliente,
  OBJETIVO,
  obtenerExpediente,
  pdfSintetico,
  subirDocumento,
  tokenUsuario,
  uuid,
  verificarDocumento,
} from "../lib/comun.js";
import { salidas } from "../lib/resumen.js";

const PERFIL = __ENV.PERFIL || "humo";
const PDF = pdfSintetico(Number(__ENV.PRUEBAS_KIB_DOCUMENTO || 200));
const PAUSA_S = Number(__ENV.PRUEBAS_PAUSA_S ?? 1);

/** Objetivos de nivel de servicio (SLO) de la API a través del gateway. */
const SLO = {
  "http_req_failed{operacion:crearExpediente}": ["rate<0.01"],
  "http_req_failed{operacion:agregarParte}": ["rate<0.01"],
  "http_req_failed{operacion:subirDocumento}": ["rate<0.01"],
  "http_req_failed{operacion:obtenerExpediente}": ["rate<0.01"],
  "http_req_failed{operacion:verificarDocumento}": ["rate<0.01"],
  "http_req_duration{operacion:crearExpediente}": ["p(95)<500"],
  "http_req_duration{operacion:agregarParte}": ["p(95)<500"],
  "http_req_duration{operacion:subirDocumento}": ["p(95)<1000"],
  "http_req_duration{operacion:obtenerExpediente}": ["p(95)<300"],
  "http_req_duration{operacion:verificarDocumento}": ["p(95)<300"],
  "http_reqs{operacion:crearExpediente}": ["count>0"],
  "http_reqs{operacion:agregarParte}": ["count>0"],
  "http_reqs{operacion:subirDocumento}": ["count>0"],
  "http_reqs{operacion:obtenerExpediente}": ["count>0"],
  "http_reqs{operacion:verificarDocumento}": ["count>0"],
  http_req_failed: ["rate<0.01"],
  checks: ["rate>0.99"],
};

/** En estrés y picos se busca el punto de quiebre: los umbrales describen la degradación aceptable. */
const DEGRADACION = {
  ...SLO,
  ...Object.fromEntries(Object.keys(SLO).filter((k) => k.startsWith("http_req_failed")).map((k) => [k, ["rate<0.10"]])),
  ...Object.fromEntries(
    Object.keys(SLO)
      .filter((k) => k.startsWith("http_req_duration"))
      .map((k) => [k, ["p(95)<5000"]]),
  ),
  checks: ["rate>0.90"],
};

const PERFILES = {
  // Verificación rápida en cada PR: el flujo completo funciona por el gateway y cumple los SLO.
  humo: {
    escenarios: { humo: { executor: "constant-vus", vus: 2, duration: "30s" } },
    umbrales: SLO,
  },
  // Carga esperada: 50 usuarios simultáneos con 1 s de pausa entre operaciones durante 3 minutos.
  carga: {
    escenarios: {
      carga: {
        executor: "ramping-vus",
        startVUs: 0,
        stages: [
          { duration: "1m", target: 50 },
          { duration: "3m", target: 50 },
          { duration: "30s", target: 0 },
        ],
        gracefulRampDown: "30s",
      },
    },
    umbrales: SLO,
  },
  // Estrés: escalones de 50 a 400 usuarios hasta degradar el servicio, y recuperación.
  estres: {
    escenarios: {
      estres: {
        executor: "ramping-vus",
        startVUs: 0,
        stages: [
          { duration: "1m", target: 50 },
          { duration: "1m", target: 100 },
          { duration: "1m", target: 200 },
          { duration: "1m", target: 300 },
          { duration: "1m", target: 400 },
          { duration: "1m", target: 400 },
          { duration: "1m", target: 0 },
        ],
        gracefulRampDown: "30s",
      },
    },
    umbrales: DEGRADACION,
  },
  // Picos: carga base de 10 usuarios con una subida brusca a 300 durante un minuto.
  picos: {
    escenarios: {
      picos: {
        executor: "ramping-vus",
        startVUs: 10,
        stages: [
          { duration: "1m", target: 10 },
          { duration: "10s", target: 300 },
          { duration: "1m", target: 300 },
          { duration: "10s", target: 10 },
          { duration: "1m", target: 10 },
        ],
        gracefulRampDown: "30s",
      },
    },
    umbrales: DEGRADACION,
  },
  // Sobrecosto del gateway: la misma tasa de iteraciones contra el gateway y contra la API directa.
  comparacion: {
    escenarios: {
      comparacion: {
        executor: "constant-arrival-rate",
        rate: Number(__ENV.PRUEBAS_TASA || 10),
        timeUnit: "1s",
        duration: "2m",
        preAllocatedVUs: 50,
        maxVUs: 200,
      },
    },
    umbrales: SLO,
  },
};

const perfil = PERFILES[PERFIL];
if (!perfil) throw new Error(`PERFIL desconocido: ${PERFIL}`);

export const options = {
  scenarios: perfil.escenarios,
  thresholds: perfil.umbrales,
  // Certificado autofirmado del gateway en las pruebas locales y de CI.
  insecureSkipTLSVerify: true,
  summaryTrendStats: ["avg", "min", "med", "max", "p(90)", "p(95)", "p(99)"],
  summaryTimeUnit: "ms",
  discardResponseBodies: false,
};

export default function () {
  const vu = exec.vu.idInTest;
  const ip = ipCliente(vu);
  const arrendador = tokenUsuario(uuid(), "ARRENDADOR");
  const idArrendatario = uuid();
  const arrendatario = tokenUsuario(idArrendatario, "ARRENDATARIO");

  let expedienteId;
  group("arrendador", () => {
    const creado = crearExpediente(arrendador, ip);
    check(creado, { "expediente creado (201)": (r) => r.status === 201 });
    if (creado.status !== 201) return;
    expedienteId = creado.json("id");
    pausa();
    check(agregarParte(arrendador, ip, expedienteId, idArrendatario), {
      "arrendatario invitado (201)": (r) => r.status === 201,
    });
    pausa();
    check(subirDocumento(arrendador, ip, expedienteId, PDF), {
      "cédula del arrendador recibida (202)": (r) => r.status === 202,
    });
  });
  if (!expedienteId) return;
  pausa();

  group("arrendatario", () => {
    check(subirDocumento(arrendatario, ip, expedienteId, PDF), {
      "cédula del arrendatario recibida (202)": (r) => r.status === 202,
    });
    pausa();
    check(obtenerExpediente(arrendatario, ip, expedienteId), {
      "expediente consultado (200)": (r) => r.status === 200,
    });
  });
  pausa();

  group("arrendador consulta", () => {
    check(obtenerExpediente(arrendador, ip, expedienteId), {
      "expediente con dos documentos": (r) => r.status === 200 && r.json("documentos").length === 2,
    });
  });

  group("público", () => {
    check(verificarDocumento(ip), { "huella verificada (200)": (r) => r.status === 200 });
  });
  pausa();
}

function pausa() {
  if (PAUSA_S > 0) sleep(PAUSA_S * (0.5 + Math.random()));
}

export function handleSummary(datos) {
  return salidas(`${PERFIL}-${OBJETIVO}`, `Perfil ${PERFIL} (${OBJETIVO})`, datos, {
    Destino: BASE,
    "Tamaño del documento": `${__ENV.PRUEBAS_KIB_DOCUMENTO || 200} KiB`,
  });
}
