import { afterEach, describe, expect, it } from 'vitest';
import { describeClick, describeFill, readBreadcrumb, resolveTarget } from '@/modules/demo/semanticSteps';
import { DemoService } from '@/modules/demo/demoService';

const FORM = `
  <nav class="o_main_navbar"><span class="o_menu_brand">Sales</span>
    <div class="o_menu_sections">
      <div class="dropdown"><button class="dropdown-toggle">Orders</button>
        <a class="dropdown-item" data-menu-xmlid="sale.menu_sale_quotations">Quotations</a></div>
    </div></nav>
  <div class="o_control_panel"><ol class="breadcrumb"><li class="breadcrumb-item"><a>Quotations</a></li><li class="breadcrumb-item active">S00042</li></ol>
    <button class="o_form_button_create">New</button></div>
  <div class="o_form_view">
    <div class="o_form_statusbar"><div class="o_statusbar_buttons"><button name="action_confirm" type="object"><span>Confirm</span></button></div></div>
    <div class="o_wrap_field"><label class="o_form_label" for="partner_id_0">Customer</label>
      <div name="partner_id" class="o_field_widget o_field_many2one"><input id="partner_id_0" type="text">
        <ul><li class="o-autocomplete--dropdown-item"><a>Azure Interior</a></li></ul></div></div>
    <div class="o_wrap_field"><label class="o_form_label" for="client_order_ref_0">Customer Reference</label>
      <div name="client_order_ref" class="o_field_widget o_field_char"><input id="client_order_ref_0" type="text"></div></div>
    <div class="o_notebook"><a class="nav-link" role="tab">Order Lines</a></div>
  </div>`;

describe('semantic step capture', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('describes menus, buttons, fields, dropdown picks and tabs in plain language', () => {
    document.body.innerHTML = FORM;
    expect(describeClick(document.querySelector('[data-menu-xmlid]')!)).toMatchObject({ kind: 'menu', title: 'Open Sales › Orders › Quotations', target: { menuXmlId: 'sale.menu_sale_quotations' } });
    expect(describeClick(document.querySelector('button[name] span')!)).toMatchObject({ kind: 'button', title: 'Click “Confirm”', target: { button: 'action_confirm', area: 'statusbar' } });
    expect(describeClick(document.querySelector('.o_form_button_create')!)).toMatchObject({ title: 'Click “New”', target: { hook: 'o_form_button_create' } });
    expect(describeClick(document.querySelector('.o-autocomplete--dropdown-item a')!)).toMatchObject({ kind: 'fill', title: 'Set Customer to “Azure Interior”', target: { field: 'partner_id' } });
    expect(describeClick(document.querySelector('.nav-link')!)).toMatchObject({ title: 'Open the “Order Lines” tab' });
    // Clicking into an input is not a step (the change is).
    expect(describeClick(document.querySelector('#client_order_ref_0')!)).toBeUndefined();

    const input = document.querySelector<HTMLInputElement>('#client_order_ref_0')!;
    input.value = 'PO-778';
    expect(describeFill(input)).toMatchObject({ kind: 'fill', title: 'Set Customer Reference to “PO-778”', value: 'PO-778', target: { field: 'client_order_ref' } });
    expect(readBreadcrumb()).toBe('Quotations › S00042');
  });

  it('resolves recorded steps back to live elements', () => {
    document.body.innerHTML = FORM;
    expect(resolveTarget({ kind: 'button', target: { button: 'action_confirm' } })?.getAttribute('name')).toBe('action_confirm');
    expect(resolveTarget({ kind: 'fill', target: { field: 'client_order_ref' } })?.id).toBe('client_order_ref_0');
    expect(resolveTarget({ kind: 'menu', target: { menuXmlId: 'sale.menu_sale_quotations' } })?.textContent).toBe('Quotations');
    expect(resolveTarget({ kind: 'click', target: { text: 'Order Lines', area: 'tabs' } })?.classList.contains('nav-link')).toBe(true);
    expect(resolveTarget({ kind: 'button', target: { button: 'missing' } })).toBeUndefined();
  });
});

describe('recording merges noise into meaningful steps', () => {
  it('folds navigation into the action and keeps the last field value', async () => {
    const store = new Map<string, unknown>();
    const service = new DemoService({ read: async (key, fallback) => (store.get(key) as never) ?? fallback, write: async (key, value) => void store.set(key, value) });
    await service.startRecording('Quote', {});
    const t = 1_000_000;
    await service.captureStep({ kind: 'menu', title: 'Open Sales › Quotations' }, t);
    await service.captureStep({ kind: 'navigate', title: 'Go to Quotations', url: '/odoo/sales' }, t + 800);
    await service.captureStep({ kind: 'fill', title: 'Set Ref to “P”', value: 'P', target: { field: 'ref' } }, t + 5000);
    await service.captureStep({ kind: 'fill', title: 'Set Ref to “PO-1”', value: 'PO-1', target: { field: 'ref' } }, t + 6000);
    await service.captureStep({ kind: 'button', title: 'Click “Confirm”' }, t + 9000);
    await service.captureStep({ kind: 'button', title: 'Click “Confirm”' }, t + 9200);
    // Slow screen change 5s after the click still belongs to it.
    await service.captureStep({ kind: 'navigate', title: 'Go to S00001', url: '/odoo/sales/1' }, t + 14000);
    const scenario = await service.stopRecording();
    expect(scenario!.steps.map((step) => step.title)).toEqual(['Open Sales › Quotations', 'Set Ref to “PO-1”', 'Click “Confirm”']);
    expect(scenario!.steps[0].url).toBe('/odoo/sales');
    expect(scenario!.steps[2].url).toBe('/odoo/sales/1');
  });
});
