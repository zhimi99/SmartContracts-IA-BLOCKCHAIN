import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

const root = new URL('..', import.meta.url).pathname;
const schema = JSON.parse(readFileSync(join(root, 'events/evento-webhook.schema.json'), 'utf8'));
const ajv = new Ajv2020({ allErrors: true });
addFormats(ajv);
const validate = ajv.compile(schema);

const ejemplosDir = join(root, 'events/ejemplos');
for (const file of readdirSync(ejemplosDir).filter((f) => f.endsWith('.json'))) {
  test(`el ejemplo ${file} cumple el esquema`, () => {
    const evento = JSON.parse(readFileSync(join(ejemplosDir, file), 'utf8'));
    assert.ok(validate(evento), JSON.stringify(validate.errors));
    assert.equal(`${evento.type}.json`, file);
  });
}

test('un evento de documento sin documentoId es inválido', () => {
  const evento = {
    id: '6f1c2a4e-8b3d-4c7a-9e21-0d5b7a3f9c10',
    type: 'documento.rechazado',
    occurredAt: '2026-11-05T14:32:10Z',
    data: { expedienteId: '2b7e9d14-3a5c-4f8e-b6d2-91c0e4a7f532' },
  };
  assert.equal(validate(evento), false);
});

test('los tipos de evento coinciden con openapi.yaml', () => {
  const spec = readFileSync(join(root, 'openapi.yaml'), 'utf8');
  for (const tipo of schema.properties.type.enum) {
    assert.ok(spec.includes(`- ${tipo}\n`), `falta ${tipo} en TipoEvento de openapi.yaml`);
  }
});
