import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const webRoot = resolve(import.meta.dirname, '..');
const appSource = readFileSync(resolve(webRoot, 'src/app.tsx'), 'utf8');
const storyboard = readFileSync(
  resolve(webRoot, 'storyboard/phase6-state-storyboard.html'),
  'utf8'
);

describe('Phase 6 inert storyboard boundary', () => {
  it('is outside the production route graph and contains no executable surface', () => {
    expect(appSource).not.toContain('phase6-state-storyboard');
    expect(storyboard).not.toMatch(
      /<script|<form|<a\s|onclick|onchange|fetch\(|XMLHttpRequest|WebSocket|ethereum|\/api\//i
    );
    expect(storyboard).not.toMatch(/<button(?![^>]*\bdisabled\b)/i);
    expect(storyboard).toContain(
      'Phase 6 storyboard; appearance only; no controls operate'
    );
  });

  it('covers every action branch and critical customer state family', () => {
    for (const requiredState of [
      'Track A wrap',
      'Track A swap',
      'Track A stake',
      'Track A unwrap',
      'Track A unstake',
      'Track A claim',
      'Track B direct swap',
      'Invalidated by bound-field change',
      'Two quotes ready',
      'Uniswap quote unavailable',
      'Insufficient native balance',
      'Submission unknown',
      'Replaced',
      'Orphaned',
      'Release rollback'
    ]) {
      expect(storyboard).toContain(requiredState);
    }
  });

  it('uses the ZIP dashboard vocabulary without generic gradient or pill styling', () => {
    expect(storyboard).not.toMatch(/gradient|backdrop-filter|999px/i);
    expect(storyboard).not.toMatch(/border-left\s*:/i);
    expect(storyboard).toContain('background: #b6b6b5');
    expect(storyboard).toContain('border-radius: 24px');
  });
});
