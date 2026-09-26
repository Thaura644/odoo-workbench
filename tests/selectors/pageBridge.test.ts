import { describe, expect, it } from 'vitest';
import { detectOdooVersion, isOdooPage, readOdooPageContext } from '@/content/pageBridge';

describe('pageBridge', () => {
  it('detects the Odoo version from page markers', () => {
    document.body.innerHTML = '<div data-oe-model="res.partner"></div>';
    expect(detectOdooVersion()).toBe('18');
  });

  it('supports older and current Odoo versions', () => {
    (globalThis as typeof globalThis & { odoo?: { version?: string } }).odoo = { version: '11.0' };
    expect(detectOdooVersion()).toBe('11');

    (globalThis as typeof globalThis & { odoo?: { version?: string } }).odoo = { version: '18.0' };
    expect(detectOdooVersion()).toBe('18');

    delete (globalThis as typeof globalThis & { odoo?: { version?: string } }).odoo;
  });

  it('recognizes a real Odoo page and rejects non-Odoo pages', () => {
    document.head.innerHTML = '<meta name="database" content="demo" />';
    document.body.innerHTML = '<div data-oe-model="res.partner" data-oe-id="42"></div>';
    expect(isOdooPage()).toBe(true);

    document.head.innerHTML = '';
    document.body.innerHTML = '<div>not odoo</div>';
    expect(isOdooPage()).toBe(false);
  });

  it('reads a safe page context for the extension', () => {
    document.title = 'Contacts';
    document.head.innerHTML = '<meta name="database" content="demo" /><meta name="user-name" content="Demo User" />';
    document.body.innerHTML = '<div data-oe-model="res.partner" data-oe-id="42"></div>';

    const context = readOdooPageContext();
    expect(context.database).toBe('demo');
    expect(context.model).toBe('res.partner');
    expect(context.recordId).toBe(42);
    expect(context.route).toBe('/');
  });
});
