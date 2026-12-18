import { test } from 'node:test';
import assert from 'node:assert/strict';
import { languageOf } from '../src/languages.ts';

test('a file is coloured as the language its name says', () => {
  assert.equal(languageOf('src/app.ts'), 'typescript');
  assert.equal(languageOf('scripts/Run.SH'), 'bash');
  assert.equal(languageOf('Dockerfile'), 'dockerfile');
  assert.equal(languageOf('build/GNUmakefile'), 'makefile');
  assert.equal(languageOf('notes.txt'), null);
  assert.equal(languageOf('.bashrc'), null);
});

test('a name that is a property every object has is not taken for a language', () => {
  for (const name of ['constructor', 'x.constructor', 'toString', 'a.__proto__', 'hasOwnProperty']) assert.equal(languageOf(name), null, name);
});
