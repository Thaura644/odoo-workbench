import { OdooRpcClient, type Json } from '@/rpc/odooRpcClient';

export interface FieldSummary {
  name: string;
  field_description?: string;
  type?: string;
  required?: boolean;
  readonly?: boolean;
}

export interface InspectionContext {
  database?: string;
  model?: string;
  recordId?: number;
  route?: string;
  version?: string;
  fields: FieldSummary[];
}

export class DevInspector {
  constructor(private readonly client: OdooRpcClient) {}

  async inspectModel(model: string, route?: string, recordId?: number): Promise<InspectionContext> {
    const fields = await this.client.inspectFields(model); 
    return {
      database: undefined,
      model,
      recordId,
      route,
      version: '18',
      fields: fields.slice(0, 25).map((field) => ({
        name: String((field as Record<string, Json>).name ?? ''),
        field_description: String((field as Record<string, Json>).field_description ?? ''),
        type: String((field as Record<string, Json>).ttype ?? ''),
        required: Boolean((field as Record<string, Json>).required),
        readonly: Boolean((field as Record<string, Json>).readonly)
      }))
    };
  }
}
