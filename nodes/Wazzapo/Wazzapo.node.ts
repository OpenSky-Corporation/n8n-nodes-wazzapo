import type {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeProperties,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import {
	asNodeError,
	detailOf,
	digits,
	errorOf,
	findContactByPhone,
	getPhoneNumbers,
	getPipelines,
	getStages,
	getTeam,
	getTemplates,
	httpStatusOf,
	rawRequest,
	recipient,
	toNodeError,
	wazzapoApiRequest,
} from './GenericFunctions';

const phoneNumberField = (operations: string[]): INodeProperties => ({
	displayName: 'WhatsApp Number Name or ID',
	name: 'phoneNumberId',
	type: 'options',
	typeOptions: { loadOptionsMethod: 'getPhoneNumbers' },
	required: true,
	default: '',
	description:
		'The number to send from (phone_number_id from GET /phone-numbers). Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
	displayOptions: { show: { resource: ['message'], operation: operations } },
});

const properties: INodeProperties[] = [
	{
		displayName: 'Resource',
		name: 'resource',
		type: 'options',
		noDataExpression: true,
		options: [
			{ name: 'Contact', value: 'contact' },
			{ name: 'Deal', value: 'deal' },
			{ name: 'Message', value: 'message' },
		],
		default: 'message',
	},

	// ─── Message ────────────────────────────────────────────────────────
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['message'] } },
		options: [
			{
				name: 'Send Template',
				value: 'sendTemplate',
				action: 'Send a template message',
				description: 'Send a template approved by Meta; allowed at any time, including the first message',
			},
			{
				name: 'Send Text',
				value: 'sendText',
				action: 'Send a text message',
				description: 'Send plain text; allowed only within 24 hours after the customer last wrote to you',
			},
		],
		default: 'sendText',
	},
	phoneNumberField(['sendText', 'sendTemplate']),
	{
		displayName: 'To',
		name: 'to',
		type: 'string',
		required: true,
		default: '',
		placeholder: '77071234567',
		description:
			'Customer phone number with country code. Plus signs and spaces are allowed; a leading 8 in a Kazakhstan number is replaced with 7.',
		displayOptions: { show: { resource: ['message'] } },
	},
	{
		displayName: 'Text',
		name: 'text',
		type: 'string',
		typeOptions: { rows: 4 },
		required: true,
		default: '',
		description: 'Up to 4096 characters. WhatsApp formatting such as *bold* and _italic_ is supported.',
		displayOptions: { show: { resource: ['message'], operation: ['sendText'] } },
	},
	{
		displayName: 'Link Preview',
		name: 'previewUrl',
		type: 'boolean',
		default: false,
		description: 'Whether to show a preview of the first link in the text',
		displayOptions: { show: { resource: ['message'], operation: ['sendText'] } },
	},
	{
		displayName: 'Template Name or ID',
		name: 'template',
		type: 'options',
		typeOptions: { loadOptionsMethod: 'getTemplates', loadOptionsDependsOn: ['phoneNumberId'] },
		required: true,
		default: '',
		description:
			'An approved template of the selected number. To enter it manually, use name|language, for example order_update|en. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
		displayOptions: { show: { resource: ['message'], operation: ['sendTemplate'] } },
	},
	{
		displayName: 'Body Variables',
		name: 'bodyParameters',
		type: 'fixedCollection',
		typeOptions: { multipleValues: true, sortable: true },
		default: {},
		placeholder: 'Add Variable',
		description: 'Values for {{1}}, {{2}}, … in the template body, in order',
		displayOptions: { show: { resource: ['message'], operation: ['sendTemplate'] } },
		options: [
			{
				name: 'parameter',
				displayName: 'Variable',
				values: [{ displayName: 'Value', name: 'text', type: 'string', default: '' }],
			},
		],
	},
	{
		displayName: 'Components (JSON)',
		name: 'componentsJson',
		type: 'json',
		default: '',
		description:
			'For complex templates (media header, buttons): the components array as in POST /messages/send. When set, it replaces Body Variables.',
		displayOptions: { show: { resource: ['message'], operation: ['sendTemplate'] } },
	},

	// ─── Contact ────────────────────────────────────────────────────────
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['contact'] } },
		options: [
			{
				name: 'Create or Update',
				value: 'upsert',
				action: 'Create or update a contact',
				description: 'Create a new record, or update the current one if it already exists (upsert)',
			},
			{
				name: 'Find by Phone',
				value: 'find',
				action: 'Find a contact by phone',
			},
		],
		default: 'upsert',
	},
	{
		displayName: 'Phone',
		name: 'phone',
		type: 'string',
		required: true,
		default: '',
		placeholder: '77071234567',
		displayOptions: { show: { resource: ['contact'] } },
	},
	{
		displayName: 'Additional Fields',
		name: 'contactFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show: { resource: ['contact'], operation: ['upsert'] } },
		options: [
			{
				displayName: 'Custom Fields (JSON)',
				name: 'custom_fields',
				type: 'json',
				default: '{}',
				description: 'Keys are field variables from Contact Fields in Wazzapo, for example {"city": "Almaty"}',
			},
			{ displayName: 'Email', name: 'email', type: 'string', placeholder: 'name@email.com', default: '' },
			{
				displayName: 'External ID',
				name: 'external_id',
				type: 'string',
				default: '',
				description: 'The customer ID in your own system',
			},
			{ displayName: 'Name', name: 'name', type: 'string', default: '' },
			{
				displayName: 'Tags',
				name: 'tags',
				type: 'string',
				default: '',
				description: 'Comma-separated. On update they replace all existing tags.',
			},
		],
	},
	{
		displayName: 'Return Empty Result When Not Found',
		name: 'emptyWhenMissing',
		type: 'boolean',
		default: true,
		description:
			'Whether to return an item with found=false instead of failing when no contact has this phone',
		displayOptions: { show: { resource: ['contact'], operation: ['find'] } },
	},

	// ─── Deal ───────────────────────────────────────────────────────────
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['deal'] } },
		options: [
			{ name: 'Create', value: 'create', action: 'Create a deal' },
			{ name: 'Move to Stage', value: 'move', action: 'Move a deal to a stage' },
		],
		default: 'create',
	},
	{
		displayName: 'Pipeline Name or ID',
		name: 'pipelineId',
		type: 'options',
		typeOptions: { loadOptionsMethod: 'getPipelines' },
		required: true,
		default: '',
		description:
			'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
		displayOptions: { show: { resource: ['deal'], operation: ['create'] } },
	},
	{
		displayName: 'Deal ID',
		name: 'dealId',
		type: 'string',
		required: true,
		default: '',
		description: 'The ID from the Create a Deal output or from a deal.* trigger event',
		displayOptions: { show: { resource: ['deal'], operation: ['move'] } },
	},
	{
		displayName: 'Pipeline Name or ID',
		name: 'pipelineId',
		type: 'options',
		typeOptions: { loadOptionsMethod: 'getPipelines' },
		default: '',
		description:
			'Only used to list its stages; moving a deal to another pipeline is not supported by the API yet. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
		displayOptions: { show: { resource: ['deal'], operation: ['move'] } },
	},
	{
		displayName: 'Stage Name or ID',
		name: 'stageId',
		type: 'options',
		typeOptions: { loadOptionsMethod: 'getStages', loadOptionsDependsOn: ['pipelineId'] },
		required: true,
		default: '',
		description:
			'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
		displayOptions: { show: { resource: ['deal'], operation: ['move'] } },
	},
	{
		displayName: 'Lost Reason',
		name: 'lostReason',
		type: 'string',
		default: '',
		description: 'Only for a lost stage (is_lost), up to 500 characters',
		displayOptions: { show: { resource: ['deal'], operation: ['move'] } },
	},
	{
		displayName: 'Customer Phone',
		name: 'contactPhone',
		type: 'string',
		default: '',
		placeholder: '77071234567',
		description:
			'The contact is found by this number or created. Alternatively, set Contact ID in Additional Fields.',
		displayOptions: { show: { resource: ['deal'], operation: ['create'] } },
	},
	{
		displayName: 'Additional Fields',
		name: 'dealFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show: { resource: ['deal'], operation: ['create'] } },
		options: [
			{
				displayName: 'Amount (KZT)',
				name: 'amount_kzt',
				type: 'number',
				typeOptions: { numberPrecision: 2 },
				default: 0,
				description: 'In Kazakhstani tenge; sent to the API in tiyn (×100)',
			},
			{
				displayName: 'Contact ID',
				name: 'contact_id',
				type: 'string',
				default: '',
				description: 'An existing contact to use instead of Customer Phone',
			},
			{ displayName: 'Contact Name', name: 'contact_name', type: 'string', default: '' },
			{
				displayName: 'Custom Fields (JSON)',
				name: 'custom_fields',
				type: 'json',
				default: '{}',
				description: 'Keys are custom field IDs of the pipeline, as returned by GET /pipelines',
			},
			{
				displayName: 'External ID',
				name: 'external_id',
				type: 'string',
				default: '',
				description:
					'The request ID in your own system. A repeated call with the same ID returns the same deal instead of a duplicate.',
			},
			{
				displayName: 'Responsible User Name or ID',
				name: 'responsible_user_id',
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getTeam' },
				default: '',
				description:
					'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
			},
			{
				displayName: 'Stage Name or ID',
				name: 'stage_id',
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getStages', loadOptionsDependsOn: ['pipelineId'] },
				default: '',
				description:
					'Defaults to the first stage of the pipeline. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
			},
			{ displayName: 'Title', name: 'title', type: 'string', default: '' },
		],
	},
];

function parseJson(ctx: IExecuteFunctions, value: unknown, field: string, i: number): any {
	if (value === undefined || value === null || value === '') return undefined;
	if (typeof value === 'object') return value;
	try {
		return JSON.parse(String(value));
	} catch {
		throw new NodeOperationError(ctx.getNode(), `${field}: invalid JSON`, { itemIndex: i });
	}
}

function tagsOf(value: unknown): string[] | undefined {
	if (value === undefined || value === '') return undefined;
	return String(value)
		.split(',')
		.map((t) => t.trim())
		.filter(Boolean);
}

export class Wazzapo implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Wazzapo',
		name: 'wazzapo',
		icon: { light: 'file:wazzapo.svg', dark: 'file:wazzapo.dark.svg' },
		group: ['output'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Send WhatsApp messages and templates, manage contacts and deals in Wazzapo CRM',
		defaults: { name: 'Wazzapo' },
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'wazzapoApi', required: true }],
		usableAsTool: true,
		properties,
	};

	methods = {
		loadOptions: { getPhoneNumbers, getPipelines, getStages, getTemplates, getTeam },
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const out: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;
				let result: IDataObject;

				if (resource === 'message') {
					const base = {
						phone_number_id: this.getNodeParameter('phoneNumberId', i) as string,
						to: recipient(this.getNodeParameter('to', i) as string),
					};
					let body: IDataObject;
					if (operation === 'sendText') {
						body = {
							...base,
							type: 'text',
							text: {
								body: this.getNodeParameter('text', i) as string,
								preview_url: this.getNodeParameter('previewUrl', i, false) as boolean,
							},
						};
					} else {
						const [name, language] = String(this.getNodeParameter('template', i)).split('|');
						if (!name || !language) {
							throw new NodeOperationError(
								this.getNode(),
								'Template: choose one from the list or enter name|language, for example order_update|en',
								{ itemIndex: i },
							);
						}
						let components = parseJson(this, this.getNodeParameter('componentsJson', i, ''), 'Components (JSON)', i);
						if (components === undefined) {
							const params = ((this.getNodeParameter('bodyParameters', i, {}) as IDataObject)
								.parameter || []) as IDataObject[];
							components = params.length
								? [{ type: 'body', parameters: params.map((p) => ({ type: 'text', text: String(p.text ?? '') })) }]
								: [];
						}
						body = {
							...base,
							type: 'template',
							template: { name, language: { code: language }, components },
						};
					}
					result = await wazzapoApiRequest.call(this, 'POST', '/messages/send', body);
				} else if (resource === 'contact') {
					const phone = digits(this.getNodeParameter('phone', i) as string);
					if (operation === 'find') {
						const found = await findContactByPhone.call(this, phone);
						if (!found && !this.getNodeParameter('emptyWhenMissing', i, true)) {
							throw new NodeOperationError(this.getNode(), `No contact with phone ${phone}`, {
								itemIndex: i,
							});
						}
						result = found ? { found: true, ...found } : { found: false, phone };
					} else {
						const f = this.getNodeParameter('contactFields', i, {}) as IDataObject;
						const fields: IDataObject = {};
						for (const key of ['name', 'email', 'external_id']) {
							if (f[key] !== undefined && f[key] !== '') fields[key] = f[key];
						}
						const tags = tagsOf(f.tags);
						if (tags) fields.tags = tags;
						const custom = parseJson(this, f.custom_fields, 'Custom Fields (JSON)', i);
						if (custom && Object.keys(custom).length) fields.custom_fields = custom;
						try {
							result = await rawRequest.call(this, 'POST', '/contacts', { phone, ...fields });
							result = { created: true, ...result };
						} catch (error) {
							const err = errorOf(error);
							const id = detailOf(err, 'contact_id');
							if (httpStatusOf(error) !== 409 || err.code !== 'contact_exists' || !id) {
								throw toNodeError(this, error);
							}
							result = Object.keys(fields).length
								? await wazzapoApiRequest.call(this, 'PATCH', `/contacts/${id}`, fields)
								: await wazzapoApiRequest.call(this, 'GET', `/contacts/${id}`);
							result = { created: false, ...result };
						}
					}
				} else {
					if (operation === 'create') {
						const f = this.getNodeParameter('dealFields', i, {}) as IDataObject;
						const body: IDataObject = { pipeline_id: this.getNodeParameter('pipelineId', i) as string };
						const phone = digits(this.getNodeParameter('contactPhone', i, '') as string);
						if (f.contact_id) body.contact_id = f.contact_id;
						else if (phone) body.contact = { phone, ...(f.contact_name ? { name: f.contact_name } : {}) };
						else {
							throw new NodeOperationError(this.getNode(), 'Set Customer Phone or Contact ID', {
								itemIndex: i,
							});
						}
						for (const key of ['title', 'stage_id', 'responsible_user_id', 'external_id']) {
							if (f[key] !== undefined && f[key] !== '') body[key] = f[key];
						}
						if (f.amount_kzt) {
							body.amount = Math.round(Number(f.amount_kzt) * 100);
							body.currency = 'KZT';
						}
						const custom = parseJson(this, f.custom_fields, 'Custom Fields (JSON)', i);
						if (custom && Object.keys(custom).length) body.custom_fields = custom;
						try {
							result = await rawRequest.call(this, 'POST', '/deals', body);
							result = { created: true, ...result };
						} catch (error) {
							// repeated external_id: the API answers 409 deal_exists, return that deal
							const err = errorOf(error);
							const id = detailOf(err, 'deal_id');
							if (httpStatusOf(error) !== 409 || err.code !== 'deal_exists' || !id) {
								throw toNodeError(this, error);
							}
							result = await wazzapoApiRequest.call(this, 'GET', `/deals/${encodeURIComponent(id)}`);
							result = { created: false, ...result };
						}
					} else {
						const dealId = this.getNodeParameter('dealId', i) as string;
						const body: IDataObject = { stage_id: this.getNodeParameter('stageId', i) as string };
						const lostReason = this.getNodeParameter('lostReason', i, '') as string;
						if (lostReason) body.lost_reason = lostReason;
						result = await wazzapoApiRequest.call(this, 'POST', `/deals/${encodeURIComponent(dealId)}/move`, body);
					}
				}
				out.push({ json: result, pairedItem: { item: i } });
			} catch (error) {
				if (this.continueOnFail()) {
					out.push({ json: { error: (error as Error).message }, pairedItem: { item: i } });
					continue;
				}
				throw asNodeError(this, error, i);
			}
		}
		return [out];
	}
}
