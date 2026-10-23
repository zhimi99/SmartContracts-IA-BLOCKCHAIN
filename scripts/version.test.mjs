import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { desalineados, ErrorDeVersion, PAQUETES_PUBLICADOS, preparar, seccion, verificar } from "./version.mjs";

const REPO = "https://github.com/org/repo";

const changelog = (pendiente) => `# Registro de cambios

## [Sin publicar]
${pendiente}
## [0.2.0] - 2026-10-23

### Añadido

- Red Besu.

## [0.1.0] - 2026-10-22

### Añadido

- Arquitectura.

[Sin publicar]: ${REPO}/compare/v0.2.0...HEAD
[0.2.0]: ${REPO}/compare/v0.1.0...v0.2.0
[0.1.0]: ${REPO}/releases/tag/v0.1.0
`;

const CON_CAMBIOS = changelog("\n### Corregido\n\n- Un error.\n");
const SIN_CAMBIOS = changelog("");

describe("seccion", () => {
  it("devuelve el cuerpo de una versión sin el encabezado", () => {
    assert.equal(seccion(CON_CAMBIOS, "0.2.0"), "### Añadido\n\n- Red Besu.");
  });

  it("la última sección termina antes del bloque de enlaces", () => {
    assert.equal(seccion(CON_CAMBIOS, "0.1.0"), "### Añadido\n\n- Arquitectura.");
  });

  it("falla si la versión no existe", () => {
    assert.throws(() => seccion(CON_CAMBIOS, "9.9.9"), ErrorDeVersion);
  });
});

describe("preparar", () => {
  const resultado = preparar(CON_CAMBIOS, "0.2.1", "2026-11-01");

  it("mueve los cambios pendientes a la nueva versión y deja [Sin publicar] vacía", () => {
    assert.equal(seccion(resultado, "0.2.1"), "### Corregido\n\n- Un error.");
    assert.equal(seccion(resultado, "Sin publicar"), "");
    assert.match(resultado, /^## \[0\.2\.1\] - 2026-11-01$/m);
  });

  it("actualiza los enlaces de comparación", () => {
    assert.match(resultado, new RegExp(`^\\[Sin publicar\\]: ${REPO}/compare/v0\\.2\\.1\\.\\.\\.HEAD$`, "m"));
    assert.match(resultado, new RegExp(`^\\[0\\.2\\.1\\]: ${REPO}/compare/v0\\.2\\.0\\.\\.\\.v0\\.2\\.1$`, "m"));
  });

  it("deja un CHANGELOG válido para la nueva versión", () => {
    assert.deepEqual(verificar(resultado, "0.2.1"), []);
  });

  it("enlaza la primera versión a su release", () => {
    const inicial = `## [Sin publicar]\n\n- Algo.\n\n[Sin publicar]: ${REPO}/commits/HEAD\n`;
    assert.match(preparar(inicial, "0.1.0", "2026-10-22"), new RegExp(`^\\[0\\.1\\.0\\]: ${REPO}/releases/tag/v0\\.1\\.0$`, "m"));
  });

  it("rechaza publicar sin cambios, versiones repetidas o mal formadas", () => {
    assert.throws(() => preparar(SIN_CAMBIOS, "0.2.1", "2026-11-01"), /vacía/);
    assert.throws(() => preparar(CON_CAMBIOS, "0.2.0", "2026-11-01"), /ya existe/);
    assert.throws(() => preparar(CON_CAMBIOS, "v0.3", "2026-11-01"), /SemVer/);
    assert.throws(() => preparar(CON_CAMBIOS, "0.3.0", "01/11/2026"), /fecha/);
  });
});

describe("verificar", () => {
  it("acepta un CHANGELOG coherente con package.json", () => {
    assert.deepEqual(verificar(SIN_CAMBIOS, "0.2.0"), []);
  });

  it("detecta una versión de package.json sin sección", () => {
    assert.match(verificar(SIN_CAMBIOS, "0.3.0").join("\n"), /no tiene la sección \[0\.3\.0\]/);
  });

  it("detecta enlaces y fechas faltantes", () => {
    const roto = SIN_CAMBIOS.replace(" - 2026-10-22", "").replace(/^\[0\.2\.0\]:.*\n/m, "");
    const errores = verificar(roto, "0.2.0").join("\n");
    assert.match(errores, /\[0\.1\.0\] no tiene fecha/);
    assert.match(errores, /Falta el enlace de comparación de \[0\.2\.0\]/);
  });

  it("el CHANGELOG del repositorio es coherente con package.json", () => {
    const raiz = new URL("../", import.meta.url);
    const { version } = JSON.parse(readFileSync(new URL("package.json", raiz), "utf8"));
    assert.deepEqual(verificar(readFileSync(new URL("CHANGELOG.md", raiz), "utf8"), version), []);
  });
});

describe("desalineados", () => {
  it("detecta paquetes publicados con otra versión que el módulo", () => {
    const paquetes = {
      "packages/sdk/package.json": { version: "0.6.0" },
      "packages/otro/package.json": { version: "0.7.0" },
    };
    assert.deepEqual(desalineados("0.7.0", paquetes), [
      "packages/sdk/package.json declara 0.6.0, pero el módulo está en 0.7.0",
    ]);
  });

  it("los paquetes publicados del repositorio llevan la versión del módulo", () => {
    const raiz = new URL("../", import.meta.url);
    const leer = (ruta) => JSON.parse(readFileSync(new URL(ruta, raiz), "utf8"));
    const paquetes = Object.fromEntries(PAQUETES_PUBLICADOS.map((ruta) => [ruta, leer(ruta)]));
    assert.deepEqual(desalineados(leer("package.json").version, paquetes), []);
  });
});
