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
