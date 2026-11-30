import type {
	IDataObject,
	IExecuteFunctions,
	IHookFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	ILoadOptionsFunctions,
	INodePropertyOptions,
	IWebhookFunctions,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';

type Context = IExecuteFunctions | ILoadOptionsFunctions | IHookFunctions | IWebhookFunctions;

/** API v2 error: {"success": false, "error": {code, message, details}, "request_id"}. */
export interface WazzapoError {
	code?: string;
	message?: string;
	details?: IDataObject;
}

export function errorOf(error: unknown): WazzapoError {
	const e = error as {
		cause?: { response?: { data?: unknown; body?: unknown } };
		response?: { data?: unknown; body?: unknown };
		description?: unknown;
		context?: { data?: unknown };
	};
	const candidates = [
		e?.cause?.response?.data,
		e?.cause?.response?.body,
		e?.response?.data,
		e?.response?.body,
		e?.context?.data,
	];
	for (const raw of candidates) {
		let body = raw;
		if (typeof body === 'string') {
			try {
				body = JSON.parse(body);
			} catch {
				continue;
			}
		}
		const err = (body as { error?: WazzapoError })?.error;
		if (err && typeof err === 'object') return err;
	}
	return {};
}

export function httpStatusOf(error: unknown): number | undefined {
	const e = error as {
		httpCode?: string;
		cause?: { response?: { status?: number } };
		response?: { status?: number };
	};
	const code = e?.httpCode ?? e?.cause?.response?.status ?? e?.response?.status;
	return code === undefined ? undefined : Number(code);
}

export async function baseUrl(this: Context): Promise<string> {
	const credentials = await this.getCredentials('wazzapoApi');
	const url = String(credentials.baseUrl || 'https://wazzapo.kz').replace(/\/+$/, '');
	return `${url}/api/v2/external`;
}

/** Request to /api/v2/external with the credential key; errors are not converted (for custom handling). */
export async function rawRequest(
	this: Context,
	method: IHttpRequestMethods,
	path: string,
	body?: IDataObject,
	qs?: IDataObject,
	headers?: IDataObject,
): Promise<any> {
	const options: IHttpRequestOptions = {
		method,
		url: `${await baseUrl.call(this)}${path}`,
		json: true,
		headers: { Accept: 'application/json', ...(headers || {}) } as IDataObject,
	};
	if (body !== undefined) options.body = body;
	if (qs !== undefined) options.qs = qs;
	return this.helpers.httpRequestWithAuthentication.call(this, 'wazzapoApi', options);
}

/** Same, but an API error becomes a node error with the Wazzapo message. */
export async function wazzapoApiRequest(
	this: Context,
	method: IHttpRequestMethods,
	path: string,
	body?: IDataObject,
	qs?: IDataObject,
	headers?: IDataObject,
): Promise<any> {
	try {
		return await rawRequest.call(this, method, path, body, qs, headers);
	} catch (error) {
		throw toNodeError(this, error);
	}
}

/** Node error with the Wazzapo message and code from the response body. */
export function toNodeError(ctx: Context, error: unknown): NodeApiError {
	const err = errorOf(error);
	const status = httpStatusOf(error);
	if (error instanceof NodeApiError) {
		// n8n 2.x itself throws NodeApiError with a generic text ("Your request is invalid…"),
		// and new NodeApiError(an existing NodeApiError) returns it without our message and description
		if (err.message) error.message = err.message;
		if (err.code) error.description = `${err.message ? `${err.message}. ` : ''}Wazzapo error code: ${err.code}`;
		return error;
	}
	return new NodeApiError(ctx.getNode(), error as JsonObject, {
		message: err.message || (error as Error).message,
		description: err.code ? `Wazzapo error code: ${err.code}` : undefined,
		httpCode: status ? String(status) : undefined,
	});
}

/** Error as it is if it is already a node error, otherwise wrapped in NodeOperationError. */
export function asNodeError(
	ctx: Context,
	error: unknown,
	itemIndex?: number,
): NodeApiError | NodeOperationError {
	if (error instanceof NodeApiError || error instanceof NodeOperationError) return error;
	return new NodeOperationError(ctx.getNode(), error as Error, { itemIndex });
}

/** All pages of a {data, next_cursor, has_more} list, at most max records. */
export async function wazzapoApiRequestAll(
	this: Context,
	path: string,
	qs: IDataObject = {},
	max = 1000,
): Promise<IDataObject[]> {
	const out: IDataObject[] = [];
	let cursor: string | undefined;
	do {
		const page = await wazzapoApiRequest.call(this, 'GET', path, undefined, {
			...qs,
			limit: 200,
			...(cursor ? { cursor } : {}),
		});
		out.push(...((page?.data as IDataObject[]) || []));
		cursor = page?.has_more ? (page.next_cursor as string) : undefined;
	} while (cursor && out.length < max);
	return out.slice(0, max);
}

/** Digits only: +7 (707) 123-45-67 → 77071234567. */
export function digits(phone: string): string {
	return String(phone || '').replace(/\D+/g, '');
}

/** Recipient for /messages/send: digits, a leading 8 of a Kazakhstan number becomes 7.
 * The messages API does not do this (87071234567 would go to Meta with country code 8 and fail),
 * while numbers from forms often come as 8 707 …; same rule as the contacts API. */
export function recipient(phone: string): string {
	const d = digits(phone);
	return d.length === 11 && d.startsWith('8') ? `7${d.slice(1)}` : d;
}

/** Error details: error.details, or error.details.details in older API versions. */
export function detailOf(err: WazzapoError, key: string): string | undefined {
	const d = err.details as IDataObject | undefined;
	const v = d?.[key] ?? (d?.details as IDataObject | undefined)?.[key];
	return v === undefined || v === null || v === '' ? undefined : String(v);
}

/** Contact with exactly this number: ?search= matches partial numbers, so compare in full. */
export async function findContactByPhone(
	this: Context,
	phone: string,
): Promise<IDataObject | undefined> {
	const wanted = digits(phone);
	if (wanted.length < 3) return undefined;
	const page = await wazzapoApiRequest.call(this, 'GET', '/contacts', undefined, {
		search: wanted,
		limit: 200,
	});
	const rows = (page?.data as IDataObject[]) || [];
	return rows.find((c) => digits(String(c.phone || '')) === wanted);
}

// ─── Dropdown options ───────────────────────────────────────────────────────

export async function getPhoneNumbers(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
	const res = await wazzapoApiRequest.call(this, 'GET', '/phone-numbers', undefined, {
		channel: 'whatsapp',
	});
	return ((res?.data as IDataObject[]) || []).map((n) => ({
		name: `${n.display_phone_number || n.phone_number_id}${n.verified_name ? ` (${n.verified_name})` : ''}`,
		value: String(n.phone_number_id),
		description: `Status: ${n.status}`,
	}));
}

export async function getPipelines(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
	const rows = await wazzapoApiRequestAll.call(this, '/pipelines');
	return rows.map((p) => ({
		name: `${p.name}${p.is_default ? ' (default)' : ''}`,
		value: String(p.id),
	}));
}

export async function getStages(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
	const pipelineId = this.getCurrentNodeParameter('pipelineId') as string | undefined;
	const rows = await wazzapoApiRequestAll.call(this, '/pipelines');
	const pipelines = pipelineId ? rows.filter((p) => p.id === pipelineId) : rows;
	const options: INodePropertyOptions[] = [];
	for (const p of pipelines) {
		for (const s of (p.stages as IDataObject[]) || []) {
			options.push({
				name: pipelineId ? String(s.name) : `${p.name}: ${s.name}`,
				value: String(s.id),
			});
		}
	}
	return options;
}

export async function getTemplates(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
	const phoneNumberId = this.getCurrentNodeParameter('phoneNumberId') as string | undefined;
	if (!phoneNumberId) return [];
	const rows = await wazzapoApiRequestAll.call(this, '/templates', {
		phone_number_id: phoneNumberId,
		status: 'APPROVED',
	});
	return rows.map((t) => ({
		name: `${t.name} (${t.language})`,
		value: `${t.name}|${t.language}`,
		description: `Variables: ${t.variables_count ?? 0}, category: ${t.category}`,
	}));
}

export async function getTeam(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
	const rows = await wazzapoApiRequestAll.call(this, '/team');
	return rows
		.filter((m) => m.is_active && m.role !== 'VIEWER')
		.map((m) => ({ name: String(m.name || `User ${m.id}`), value: String(m.id) }));
}
