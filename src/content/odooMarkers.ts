/**
 * Odoo backend web client markers visible from the content-script world.
 * Asset URLs alone are not enough: /web/login and website pages load them too.
 * Odoo ≥9 (incl. custom backend themes) and the Odoo ≤8 `openerp` client.
 */
export const ODOO_WEB_CLIENT_SELECTOR =
  '.o_web_client, .o_action_manager, .o_main_navbar, .o_home_menu, body.openerp, .openerp_webclient_container';

/** Backend routes: "/web…" (all versions) and "/odoo…" (Odoo ≥17). */
export function isOdooBackendPath(pathname: string): boolean {
  return /^\/(web|odoo)(\/|$)/.test(pathname);
}
