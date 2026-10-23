import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

const dir = new URL('../events/internos/', import.meta.url).pathname;
const ajv = new Ajv2020({ allErrors: true });
addFormats(ajv);

const validadores = Object.fromEntries(
  readdirSync(dir)
    .filter((f) => f.endsWith('.schema.json'))
    .map((f) => [f.replace('.schema.json', ''), ajv.compile(JSON.parse(readFileSync(join(dir, f), 'utf8')))]),
);
const leer = (archivo) => JSON.parse(readFileSync(join(dir, 'ejemplos', archivo), 'utf8'));

// Cada ejemplo se llama <mensaje>[.<variante>].json y se valida contra <mensaje>.schema.json.
for (const archivo of readdirSync(join(dir, 'ejemplos')).filter((f) => f.endsWith('.json'))) {
  test(`el ejemplo interno ${archivo} cumple su esquema`, () => {
    const mensaje = Object.keys(validadores).find((m) => archivo === `${m}.json` || archivo.startsWith(`${m}.`));
    assert.ok(mensaje, `no hay esquema para ${archivo}`);
    const validar = validadores[mensaje];
    assert.ok(validar(leer(archivo)), JSON.stringify(validar.errors));
  });
}

test('el oráculo no acepta resultados con decisiones o campos desconocidos', () => {
  const validar = validadores['oraculo.atestar-documento'];
  const base = leer('oraculo.atestar-documento.json');
  assert.equal(validar({ ...base, resultado: { ...base.resultado, decision: 4 } }), false);
  assert.equal(validar({ ...base, resultado: { ...base.resultado, score: 0.95 } }), false);
  assert.equal(validar({ ...base, extra: true }), false);
  const { firma, ...sinFirma } = base;
  assert.equal(validar(sinFirma), false);
});

test('un resultado atestado lleva la prueba on-chain y uno rechazado lleva el motivo', () => {
  const validar = validadores['oraculo.resultado-atestacion'];
  const atestado = leer('oraculo.resultado-atestacion.json');
  const rechazado = leer('oraculo.resultado-atestacion.rechazado.json');
  const { easUid, ...sinUid } = atestado;
  assert.equal(validar(sinUid), false);
  assert.equal(validar({ ...atestado, motivo: 'FIRMA_INVALIDA' }), false);
  assert.equal(validar({ ...rechazado, easUid: atestado.easUid }), false);
  assert.equal(validar({ ...rechazado, motivo: 'OTRO' }), false);
  assert.equal(validar({ ...atestado, campoNuevo: 1 }), false);
});

test('un resultado en revisión humana exige la decisión del administrador y solo él la admite', () => {
  const validar = validadores['oraculo.atestar-documento'];
  const revision = leer('oraculo.atestar-documento.revision.json');
  const aprobado = leer('oraculo.atestar-documento.json');
  const { decisionAdministrador, ...sinDecision } = revision;
  assert.equal(validar(sinDecision), false);
  assert.equal(validar({ ...aprobado, decisionAdministrador }), false);
  assert.equal(validar({ ...revision, decisionAdministrador: { ...decisionAdministrador, decision: 2 } }), false);
  const { motivoHash, ...sinMotivo } = decisionAdministrador;
  assert.equal(validar({ ...revision, decisionAdministrador: sinMotivo }), false);
});

test('una revocación lleva la firma del administrador y nada más', () => {
  const validar = validadores['oraculo.revocar-atestacion'];
  const revocacion = leer('oraculo.revocar-atestacion.json');
  const { firma, ...sinFirma } = revocacion;
  assert.equal(validar(sinFirma), false);
  assert.equal(validar({ ...revocacion, receptor: revocacion.firmante }), false);
  assert.equal(validar({ ...revocacion, decididoEn: -1 }), false);
});

test('una revocación lleva su transacción y quién la firmó', () => {
  const validar = validadores['oraculo.resultado-atestacion'];
  const revocado = leer('oraculo.resultado-atestacion.revocado.json');
  const revisado = leer('oraculo.resultado-atestacion.revisado.json');
  const rechazada = leer('oraculo.resultado-atestacion.revocacion-rechazada.json');
  const { revocador, ...sinRevocador } = revocado;
  assert.equal(validar(sinRevocador), false);
  assert.equal(validar({ ...revocado, motivo: 'FIRMA_INVALIDA' }), false);
  assert.equal(validar({ ...revisado, revocador }), false);
  assert.equal(validar({ ...rechazada, revocador }), false);
  assert.equal(validar({ ...leer('oraculo.resultado-atestacion.rechazado.json'), revisor: revisado.revisor }), false);
});
