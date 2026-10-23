#!/usr/bin/env node
// Versionado del módulo (ADR 0013): CHANGELOG.md en formato Keep a Changelog y versión en package.json.
//
//   node scripts/version.mjs preparar <x.y.z> [--fecha AAAA-MM-DD]   mueve [Sin publicar] a una versión nueva
//   node scripts/version.mjs notas <x.y.z>                           imprime las notas de esa versión
//   node scripts/version.mjs verificar                               valida el CHANGELOG contra package.json
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SIN_PUBLICAR = "Sin publicar";
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const ENCABEZADO = /^## \[([^\]]+)\](?: - (\d{4}-\d{2}-\d{2}))?\s*$/;
const ENLACE = /^\[([^\]]+)\]: (\S+)\s*$/;

export class ErrorDeVersion extends Error {}

function encabezados(lineas) {
  return lineas.flatMap((linea, i) => {
    const m = ENCABEZADO.exec(linea);
    return m ? [{ i, version: m[1], fecha: m[2] }] : [];
  });
}

/** Índice de la línea donde termina la sección que empieza en `inicio` (siguiente versión o bloque de enlaces). */
function finDeSeccion(lineas, inicio) {
  for (let i = inicio + 1; i < lineas.length; i++) {
    if (lineas[i].startsWith("## ") || ENLACE.test(lineas[i])) return i;
  }
  return lineas.length;
}

/** Cuerpo de la sección de `version`, sin el encabezado. */
export function seccion(changelog, version) {
  const lineas = changelog.split("\n");
  const encabezado = encabezados(lineas).find((e) => e.version === version);
  if (!encabezado) throw new ErrorDeVersion(`El CHANGELOG no tiene la sección [${version}]`);
  return lineas
    .slice(encabezado.i + 1, finDeSeccion(lineas, encabezado.i))
    .join("\n")
    .trim();
}

/** Convierte [Sin publicar] en la versión `version` con fecha `fecha` y actualiza los enlaces de comparación. */
export function preparar(changelog, version, fecha) {
  if (!SEMVER.test(version)) throw new ErrorDeVersion(`"${version}" no es una versión SemVer (x.y.z)`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) throw new ErrorDeVersion(`"${fecha}" no es una fecha AAAA-MM-DD`);

  const lineas = changelog.split("\n");
  const secciones = encabezados(lineas);
  if (secciones.some((e) => e.version === version)) throw new ErrorDeVersion(`La versión ${version} ya existe`);
  const pendiente = secciones.find((e) => e.version === SIN_PUBLICAR);
  if (!pendiente) throw new ErrorDeVersion(`El CHANGELOG no tiene la sección [${SIN_PUBLICAR}]`);
  if (seccion(changelog, SIN_PUBLICAR) === "") {
    throw new ErrorDeVersion(`[${SIN_PUBLICAR}] está vacía: no hay cambios que publicar`);
  }

  const enlace = lineas.findIndex((l) => l.startsWith(`[${SIN_PUBLICAR}]: `));
  if (enlace === -1) throw new ErrorDeVersion(`Falta el enlace [${SIN_PUBLICAR}] al final del CHANGELOG`);
  const url = ENLACE.exec(lineas[enlace])[2];
  const comparacion = /^(.+)\/compare\/(v\S+)\.\.\.HEAD$/.exec(url);
  const repo = comparacion ? comparacion[1] : url.replace(/\/commits\/HEAD$/, "");
  const anterior = comparacion?.[2];

  lineas.splice(
    enlace,
    1,
    `[${SIN_PUBLICAR}]: ${repo}/compare/v${version}...HEAD`,
    `[${version}]: ${anterior ? `${repo}/compare/${anterior}...v${version}` : `${repo}/releases/tag/v${version}`}`,
  );
  lineas.splice(pendiente.i + 1, 0, "", `## [${version}] - ${fecha}`);
  return lineas.join("\n");
}

/** Errores del CHANGELOG respecto de la versión declarada en package.json; vacío si está bien. */
export function verificar(changelog, version) {
  const errores = [];
  const lineas = changelog.split("\n");
  const secciones = encabezados(lineas);
  const enlaces = new Set(lineas.flatMap((l) => ENLACE.exec(l)?.[1] ?? []));

  if (secciones[0]?.version !== SIN_PUBLICAR) errores.push(`La primera sección debe ser [${SIN_PUBLICAR}]`);
  for (const { version: v, fecha } of secciones) {
    if (v === SIN_PUBLICAR) continue;
    if (!SEMVER.test(v)) errores.push(`[${v}] no es una versión SemVer`);
    if (!fecha) errores.push(`[${v}] no tiene fecha`);
  }
  for (const { version: v } of secciones) {
    if (!enlaces.has(v)) errores.push(`Falta el enlace de comparación de [${v}]`);
  }
  const actual = secciones.find((e) => e.version === version);
  if (!actual) errores.push(`package.json declara ${version}, pero el CHANGELOG no tiene la sección [${version}]`);
  else if (seccion(changelog, version) === "") errores.push(`La sección [${version}] está vacía`);
  return errores;
}

function main([comando, ...args]) {
  const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
  const rutaChangelog = join(raiz, "CHANGELOG.md");
  const rutaPaquete = join(raiz, "package.json");
  const changelog = readFileSync(rutaChangelog, "utf8");
  const paquete = JSON.parse(readFileSync(rutaPaquete, "utf8"));

  switch (comando) {
    case "preparar": {
      const [version] = args;
      const i = args.indexOf("--fecha");
      const fecha = i === -1 ? new Date().toISOString().slice(0, 10) : args[i + 1];
      writeFileSync(rutaChangelog, preparar(changelog, version, fecha));
      paquete.version = version;
      writeFileSync(rutaPaquete, `${JSON.stringify(paquete, null, 2)}\n`);
      console.log(`Versión ${version} preparada en CHANGELOG.md y package.json`);
      return;
    }
    case "notas":
      console.log(seccion(changelog, args[0]));
      return;
    case "verificar": {
      const errores = verificar(changelog, paquete.version);
      if (errores.length) throw new ErrorDeVersion(errores.join("\n"));
      console.log(`CHANGELOG coherente con la versión ${paquete.version}`);
      return;
    }
    default:
      throw new ErrorDeVersion("Uso: version.mjs preparar <x.y.z> [--fecha AAAA-MM-DD] | notas <x.y.z> | verificar");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof ErrorDeVersion)) throw error;
    console.error(error.message);
    process.exit(1);
  }
}
