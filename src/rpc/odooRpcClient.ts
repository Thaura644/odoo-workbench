export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export type RpcFault = {
  code?: number;
  message?: string;
  data?: { name?: string; debug?: string };
};

export class OdooRpcError extends Error {
  constructor(public readonly fault: RpcFault) {
    super(fault.message ?? 'Odoo RPC failed');
    this.name = 'OdooRpcError';
  }
}

/** Raised when the Odoo session expired or the user lacks access (401/403/redirect). */
export class OdooSessionExpiredError extends OdooRpcError {
  constructor() {
    super({ code: 401, message: 'SESSION_REQUIRED: Odoo session expired or access denied' });
    this.name = 'OdooSessionExpiredError';
  }
}

export type CallKwArgs = { args?: Json[]; kwargs?: Record<string, Json> };

export class OdooRpcClient {
  constructor(
    private readonly origin: string,
    private readonly fetcher: typeof fetch = fetch
  ) {}

  private async request<T>(path: string, params: Record<string, Json>): Promise<T> {
    let response: Response;
    try {
      response = await this.fetcher(new URL(path, this.origin), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', method: 'call', params, id: crypto.randomUUID() })
      });
    } catch (error) {
      // Network-level failure with credentials usually means session/CORS trouble.
      throw new OdooSessionExpiredError();
    }

    if (response.status === 401 || response.status === 403) throw new OdooSessionExpiredError();
    if (response.redirected || response.url.includes('/web/login')) throw new OdooSessionExpiredError();
    if (!response.ok) throw new OdooRpcError({ code: response.status, message: `HTTP ${response.status}` });

    const body = (await response.json()) as { result?: T; error?: RpcFault };
    if (body.error) throw new OdooRpcError(body.error);
    if (!('result' in body)) throw new OdooRpcError({ message: 'Malformed JSON-RPC response' });
    return body.result as T;
  }

  sessionInfo() {
    return this.request<{ uid: number; db: string; server_version: string; user_companies?: Json }>('/web/session/get_session_info', {});
  }

  callKw<T>(model: string, method: string, args: Json[] = [], kwargs: Record<string, Json> = {}) {
    return this.request<T>(`/web/dataset/call_kw/${encodeURIComponent(model)}/${encodeURIComponent(method)}`, {
      model,
      method,
      args,
      kwargs
    });
  }

  searchRead(model: string, domain: Json[] = [], fields: string[] = [], limit = 80) {
    return this.callKw<Array<Record<string, Json>>>(model, 'search_read', [domain], { fields, limit });
  }

  search(model: string, domain: Json[] = [], limit = 80) {
    return this.callKw<number[]>(model, 'search', [domain], { limit });
  }

  read(model: string, ids: number[], fields: string[] = []) {
    return this.callKw<Array<Record<string, Json>>>(model, 'read', [ids], { fields });
  }

  create(model: string, values: Record<string, Json>) {
    return this.callKw<number>(model, 'create', [values]);
  }

  inspectFields(model: string) {
    return this.searchRead('ir.model.fields', [['model', '=', model]], ['name', 'field_description', 'ttype', 'relation', 'required', 'readonly', 'selection'], 500);
  }

  /**
   * Write with a mandatory read-back: after writing, the record is re-read and
   * every written field must match, otherwise the write is reported as failed.
   * ACL failures surface as OdooRpcError — Odoo permissions stay authoritative.
   */
  async writeWithReadBack(model: string, ids: number[], values: Record<string, Json>): Promise<{ ok: boolean; readBack?: Array<Record<string, Json>>; reason?: string }> {
    await this.write(model, ids, values);
    const fields = Object.keys(values);
    const readBack = await this.read(model, ids, fields);
    for (const record of readBack) {
      for (const field of fields) {
        const expected = values[field];
        const actual = record[field];
        const normalize = (value: Json | undefined) => (Array.isArray(value) ? value[0] : value);
        if (JSON.stringify(normalize(expected)) !== JSON.stringify(normalize(actual))) {
          return { ok: false, readBack, reason: `Read-back mismatch on '${field}': expected write did not persist` };
        }
      }
    }
    return { ok: true, readBack };
  }

  write(model: string, ids: number[], values: Record<string, Json>) {
    return this.callKw<boolean>(model, 'write', [ids, values]);
  }
}
