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
  const w = window as unknown as {
    odoo?: {
      debug?: string;
      info?: { server_version?: string };
      __session_info__?: { server_version?: string; db?: string; is_admin?: boolean; is_system?: boolean };
      __WOWL_DEBUG__?: { root?: { env?: { services?: { action?: { currentController?: Ctrl } } } } };
    };
  };
  const odoo = w.odoo;
  if (!odoo) return { isOdoo: false };
  const info = odoo.__session_info__ ?? {};
  const probe: PageProbe = {
    isOdoo: true,
    version: info.server_version ?? odoo.info?.server_version,
    db: info.db,
    debug: odoo.debug || undefined,
    isAdmin: Boolean(info.is_admin || info.is_system)
  };

  try {
    const ctrl = odoo.__WOWL_DEBUG__?.root?.env?.services?.action?.currentController;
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
