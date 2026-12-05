import { describe, expect, it } from 'vitest';
import { runBackHandler, screenBackButton } from '../src/lib/back';

describe('Android Back', () => {
  it('reports nothing open when no sheet registered a handler', () => {
    expect(runBackHandler()).toBe(false);
  });
  it('finds no screen Back control without a document root', () => {
    const root = { querySelector: () => null } as unknown as ParentNode;
    expect(screenBackButton(root)).toBeNull();
  });
});
