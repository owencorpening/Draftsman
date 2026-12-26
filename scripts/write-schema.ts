// Writes sources/source.schema.json from the source definition format in
// src/imagelib/schema.ts. A test fails if the committed file is out of date.
//
//   npm run schema

import { writeFile } from 'node:fs/promises';

import { sourceJsonSchema } from '../src/imagelib/index.js';

await writeFile('sources/source.schema.json', JSON.stringify(sourceJsonSchema(), null, 2) + '\n');
console.log('wrote sources/source.schema.json');

const { styleJsonSchema } = await import('../src/styles.js');
await writeFile('styles/style.schema.json', JSON.stringify(styleJsonSchema(), null, 2) + '\n');
console.log('wrote styles/style.schema.json');

const { generatorJsonSchema } = await import('../src/image-generator.js');
await writeFile('generators/generator.schema.json', JSON.stringify(generatorJsonSchema(), null, 2) + '\n');
console.log('wrote generators/generator.schema.json');

const { mailboxJsonSchema } = await import('../src/mailbox.js');
await writeFile('schemas/mailbox.schema.json', JSON.stringify(mailboxJsonSchema(), null, 2) + '\n');
console.log('wrote schemas/mailbox.schema.json');
