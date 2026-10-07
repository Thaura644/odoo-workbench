import { afterEach, describe, expect, it } from 'vitest';
import { describeTarget } from '@/content/fieldInspector';
import { probeOdooPage } from '@/background/pageProbe';

describe('field inspector targets', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('names form fields and their widget from a nested element', () => {
    document.body.innerHTML = '<div name="partner_id" class="o_field_widget o_field_many2one"><input id="partner_id_0"></div>';
    expect(describeTarget(document.querySelector('input'))).toEqual({ kind: 'field', name: 'partner_id', detail: 'widget: many2one' });
  });

  it('handles list headers, cells, buttons and labels', () => {
    document.body.innerHTML = `
      <table><thead><tr><th data-name="amount_total"><span>Total</span></th></tr></thead>
      <tbody><tr><td class="o_data_cell o_field_cell" name="state">Draft</td></tr></tbody></table>
      <button name="action_confirm" type="object"><span>Confirm</span></button>
      <label class="o_form_label" for="date_order_0">Order Date</label>`;
    expect(describeTarget(document.querySelector('th span'))).toMatchObject({ kind: 'column', name: 'amount_total' });
    expect(describeTarget(document.querySelector('td'))).toMatchObject({ kind: 'column', name: 'state' });
    expect(describeTarget(document.querySelector('button span'))).toEqual({ kind: 'button', name: 'action_confirm', detail: 'Python method' });
    expect(describeTarget(document.querySelector('label'))).toEqual({ kind: 'label', name: 'date_order' });
  });

  it('ignores unrelated elements', () => {
    document.body.innerHTML = '<p>hello</p>';
    expect(describeTarget(document.querySelector('p'))).toBeUndefined();
  });
});

describe('page probe', () => {
  afterEach(() => {
    delete (window as { odoo?: unknown }).odoo;
    history.replaceState(null, '', '/');
  });

  it('reports non-Odoo pages', () => {
    expect(probeOdooPage()).toEqual({ isOdoo: false });
  });

  it('reads the current controller (Odoo 17/18)', () => {
    (window as { odoo?: unknown }).odoo = {
      __session_info__: { server_version: '18.0', db: 'prod' },
      __WOWL_DEBUG__: {
        root: { env: { services: { action: { currentController: { props: { resModel: 'sale.order', resId: 12, type: 'form' }, action: { id: 7, xml_id: 'sale.action_orders' } } } } } }
      }
    };
    expect(probeOdooPage()).toMatchObject({ isOdoo: true, version: '18.0', db: 'prod', model: 'sale.order', recordId: 12, viewType: 'form', actionXmlId: 'sale.action_orders' });
  });

  it('reads Odoo ≤15 session_info and the Odoo ≤8 openerp global', () => {
    (window as { odoo?: unknown }).odoo = { session_info: { server_version: '14.0', db: 'legacy' } };
    expect(probeOdooPage()).toMatchObject({ isOdoo: true, version: '14.0', db: 'legacy' });
    delete (window as { odoo?: unknown }).odoo;
    (window as { openerp?: unknown }).openerp = {};
    expect(probeOdooPage().isOdoo).toBe(true);
    delete (window as { openerp?: unknown }).openerp;
  });

  it('detects the web client from the DOM when the global is hidden', () => {
    document.body.className = 'o_web_client';
    expect(probeOdooPage().isOdoo).toBe(true);
    document.body.className = '';
  });

  it('falls back to the URL (Odoo 16 hash, Odoo 18 path)', () => {
    (window as { odoo?: unknown }).odoo = {};
    history.replaceState(null, '', '/web#id=5&model=res.partner&view_type=form');
    expect(probeOdooPage()).toMatchObject({ model: 'res.partner', recordId: 5 });
    history.replaceState(null, '', '/odoo/action-123/42');
    expect(probeOdooPage().recordId).toBe(42);
  });
});
