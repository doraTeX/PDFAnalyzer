import { test, expect } from '@playwright/test';
import { commandTextParts } from '../app/static/command-text.js';

test('command text preserves ToUnicode and displays vertical Adobe-Japan1 candidates', () => {
  const entries = [
    {kind: 'glyph', cid: 7926, glyph: {character: 'ょ', unicode_source: 'Adobe-Japan1'}},
    {kind: 'glyph', cid: 736, glyph: {character: '→', unicode_source: 'Adobe-Japan1'}},
    {kind: 'glyph', cid: 736, text: '→', glyph: {character: '→', unicode_source: 'Adobe-Japan1'}},
  ];
  expect(commandTextParts({entries}, {vertical: true})).toEqual([
    {kind: 'font', text: 'ょ↑', source: 'Adobe-Japan1'},
    {kind: 'unicode', text: '→'},
  ]);
});
