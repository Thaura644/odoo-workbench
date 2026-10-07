export type PageProbe = {
  isOdoo: boolean;
  version?: string;
  db?: string;
  debug?: string;
  isAdmin?: boolean;
  model?: string;
  recordId?: number;
  viewType?: string;
  actionId?: number;
  actionName?: string;
  actionXmlId?: string;
};

/**
 * Runs in the page's MAIN world via chrome.scripting.executeScript, so it must
 * be self-contained (no imports/closures) and return plain JSON. Reads only
 * non-secret web-client state: version, db name, current action/model/record.
 */
export function probeOdooPage(): PageProbe {
  type Ctrl = {
    props?: { resModel?: string; resId?: number; type?: string };
    action?: { id?: number; name?: string; res_model?: string; xml_id?: string; res_id?: number };
    view?: { type?: string };
    getLocalState?: () => { resId?: number };
  };
  type SessionInfo = { server_version?: string; db?: string; is_admin?: boolean; is_system?: boolean };
  type OdooGlobal = {
    debug?: string;
    info?: { server_version?: string; db?: string };
    __session_info__?: SessionInfo;
    session_info?: SessionInfo;
    __WOWL_DEBUG__?: { root?: { env?: { services?: { action?: { currentController?: Ctrl } } } } };
  };
  const w = window as unknown as { odoo?: OdooGlobal; openerp?: OdooGlobal };
  // Odoo ≥9 exposes `odoo`, Odoo ≤8 `openerp`. Some deployments (proxies,
  // minified custom bundles) hide the global, so the web client's DOM counts too.
  const odoo = w.odoo ?? w.openerp;
  const domMarker = document.querySelector('.o_web_client, .o_action_manager, .o_main_navbar, .o_home_menu, body.openerp, .openerp_webclient_container');
  if (!odoo && !domMarker) return { isOdoo: false };
  // Odoo ≥16 `__session_info__`, Odoo ≤15 `session_info`, Odoo ≥17 also `info`.
  const info: SessionInfo = odoo?.__session_info__ ?? odoo?.session_info ?? {};
  const probe: PageProbe = {
    isOdoo: true,
    version: info.server_version ?? odoo?.info?.server_version,
    db: info.db ?? odoo?.info?.db ?? document.querySelector('meta[name="database"]')?.getAttribute('content') ?? undefined,
    debug: odoo?.debug || undefined,
    isAdmin: Boolean(info.is_admin || info.is_system)
  };

  try {
    const ctrl = odoo?.__WOWL_DEBUG__?.root?.env?.services?.action?.currentController;
    if (ctrl) {
      probe.model = ctrl.props?.resModel ?? ctrl.action?.res_model;
      probe.viewType = ctrl.props?.type ?? ctrl.view?.type;
      probe.actionId = typeof ctrl.action?.id === 'number' ? ctrl.action.id : undefined;
      probe.actionName = ctrl.action?.name;
      probe.actionXmlId = ctrl.action?.xml_id;
      let resId: number | undefined;
      try {
        resId = ctrl.getLocalState?.()?.resId;
      } catch {
        /* older versions */
      }
      resId ??= ctrl.props?.resId ?? ctrl.action?.res_id;
      if (typeof resId === 'number' && resId > 0) probe.recordId = resId;
    }
  } catch {
    /* web client internals differ; fall back to the URL below */
  }

  // URL fallbacks: Odoo ≤17 "#id=5&model=x", Odoo 18 "/odoo/<path>/<id>".
  const hash = new URLSearchParams(location.hash.replace(/^#/, ''));
  probe.model ??= hash.get('model') ?? undefined;
  if (!probe.recordId) {
    const fromHash = Number(hash.get('id'));
    const fromPath = Number(location.pathname.match(/^\/odoo\/.+\/(\d+)\/?$/)?.[1]);
    const id = fromHash > 0 ? fromHash : fromPath > 0 ? fromPath : undefined;
    if (id) probe.recordId = id;
  }
  return probe;
}
