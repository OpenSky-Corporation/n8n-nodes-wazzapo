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
	displayName: 'Номер WhatsApp Name or ID',
	name: 'phoneNumberId',
	type: 'options',
	typeOptions: { loadOptionsMethod: 'getPhoneNumbers' },
	required: true,
	default: '',
	description:
		'С какого номера отправить: phone_number_id из GET /phone-numbers. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
	displayOptions: { show: { resource: ['message'], operation: operations } },
});

const properties: INodeProperties[] = [
	{
		displayName: 'Раздел',
		name: 'resource',
		type: 'options',
		noDataExpression: true,
		options: [
			{ name: 'Сообщение', value: 'message' },
			{ name: 'Контакт', value: 'contact' },
			{ name: 'Сделка', value: 'deal' },
		],
		default: 'message',
	},

	// ─── Сообщение ──────────────────────────────────────────────────────
	{
		displayName: 'Действие',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['message'] } },
		options: [
			{
				name: 'Отправить текст',
				value: 'sendText',
				action: 'Отправить текст',
				description: 'Обычный текст: только в окне 24 часа после сообщения клиента',
			},
			{
				name: 'Отправить шаблон',
				value: 'sendTemplate',
				action: 'Отправить шаблон',
				description: 'Одобренный Meta шаблон: можно в любое время, первым',
			},
		],
		default: 'sendText',
	},
	phoneNumberField(['sendText', 'sendTemplate']),
	{
		displayName: 'Кому',
		name: 'to',
		type: 'string',
		required: true,
		default: '',
		placeholder: '77071234567',
		description: 'Номер клиента с кодом страны, плюс и пробелы можно; 8 в начале казахстанского номера заменим на 7',
		displayOptions: { show: { resource: ['message'] } },
	},
	{
		displayName: 'Текст',
		name: 'text',
		type: 'string',
		typeOptions: { rows: 4 },
		required: true,
		default: '',
		description: 'До 4096 знаков; *жирный*, _курсив_',
		displayOptions: { show: { resource: ['message'], operation: ['sendText'] } },
	},
	{
		displayName: 'Превью ссылки',
		name: 'previewUrl',
		type: 'boolean',
		default: false,
		description: 'Whether to show a preview of the first link in the text',
		displayOptions: { show: { resource: ['message'], operation: ['sendText'] } },
	},
	{
		displayName: 'Шаблон Name or ID',
		name: 'template',
		type: 'options',
		typeOptions: { loadOptionsMethod: 'getTemplates', loadOptionsDependsOn: ['phoneNumberId'] },
		required: true,
		default: '',
		description:
			'Одобренный шаблон номера. Вручную: имя|язык, например zapis_napominanie|ru. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
		displayOptions: { show: { resource: ['message'], operation: ['sendTemplate'] } },
	},
	{
		displayName: 'Переменные текста',
		name: 'bodyParameters',
		type: 'fixedCollection',
		typeOptions: { multipleValues: true, sortable: true },
		default: {},
		placeholder: 'Добавить переменную',
		description: 'Значения {{1}}, {{2}}… основного текста по порядку',
		displayOptions: { show: { resource: ['message'], operation: ['sendTemplate'] } },
		options: [
			{
				name: 'parameter',
				displayName: 'Переменная',
				values: [{ displayName: 'Значение', name: 'text', type: 'string', default: '' }],
			},
		],
	},
	{
		displayName: 'Компоненты (JSON)',
		name: 'componentsJson',
		type: 'json',
		default: '',
		description:
			'Для сложных шаблонов (шапка с файлом, кнопки): массив components как в POST /messages/send. Если заполнено, заменяет «Переменные текста».',
		displayOptions: { show: { resource: ['message'], operation: ['sendTemplate'] } },
	},

	// ─── Контакт ────────────────────────────────────────────────────────
	{
		displayName: 'Действие',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['contact'] } },
		options: [
			{
				name: 'Создать или обновить',
				value: 'upsert',
				action: 'Создать или обновить контакт',
				description: 'Создаёт контакт; если номер уже есть, обновляет его',
			},
			{
				name: 'Найти по телефону',
				value: 'find',
				action: 'Найти контакт по телефону',
			},
		],
		default: 'upsert',
	},
	{
		displayName: 'Телефон',
		name: 'phone',
		type: 'string',
		required: true,
		default: '',
		placeholder: '77071234567',
		displayOptions: { show: { resource: ['contact'] } },
	},
	{
		displayName: 'Дополнительно',
		name: 'contactFields',
		type: 'collection',
		placeholder: 'Добавить поле',
		default: {},
		displayOptions: { show: { resource: ['contact'], operation: ['upsert'] } },
		options: [
			{ displayName: 'Имя', name: 'name', type: 'string', default: '' },
			{ displayName: 'Почта', name: 'email', type: 'string', placeholder: 'name@email.com', default: '' },
			{
				displayName: 'Ваш ID (external_id)',
				name: 'external_id',
				type: 'string',
				default: '',
				description: 'ID клиента в вашей CRM, например 1c-00042',
			},
			{
				displayName: 'Метки',
				name: 'tags',
				type: 'string',
				default: '',
				description: 'Через запятую. При обновлении заменяют старые метки целиком',
			},
			{
				displayName: 'Свои поля (JSON)',
				name: 'custom_fields',
				type: 'json',
				default: '{}',
				description: 'Ключ: переменная поля из «Поля контакта», например {"city": "Алматы"}',
			},
		],
	},
	{
		displayName: 'Не найден: пустой результат',
		name: 'emptyWhenMissing',
		type: 'boolean',
		default: true,
		description:
			'Whether to return an item with found=false instead of failing when no contact has this phone',
		displayOptions: { show: { resource: ['contact'], operation: ['find'] } },
	},

	// ─── Сделка ─────────────────────────────────────────────────────────
	{
		displayName: 'Действие',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['deal'] } },
		options: [
			{ name: 'Создать', value: 'create', action: 'Создать сделку' },
			{ name: 'Перенести на этап', value: 'move', action: 'Перенести сделку на этап' },
		],
		default: 'create',
	},
	{
		displayName: 'Воронка Name or ID',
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
		displayName: 'ID сделки',
		name: 'dealId',
		type: 'string',
		required: true,
		default: '',
		description: 'Поле id из ответа «Создать сделку» или из события deal.*',
		displayOptions: { show: { resource: ['deal'], operation: ['move'] } },
	},
	{
		displayName: 'Воронка этапа Name or ID',
		name: 'pipelineId',
		type: 'options',
		typeOptions: { loadOptionsMethod: 'getPipelines' },
		default: '',
		description:
			'Только чтобы выбрать этап из списка; перенос в другую воронку API пока не поддерживает. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
		displayOptions: { show: { resource: ['deal'], operation: ['move'] } },
	},
	{
		displayName: 'Этап Name or ID',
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
		displayName: 'Причина отказа',
		name: 'lostReason',
		type: 'string',
		default: '',
		description: 'Только для этапа «Отказ» (is_lost), до 500 знаков',
		displayOptions: { show: { resource: ['deal'], operation: ['move'] } },
	},
	{
		displayName: 'Телефон клиента',
		name: 'contactPhone',
		type: 'string',
		default: '',
		placeholder: '77071234567',
		description: 'Найдём контакт по номеру или создадим. Или заполните «ID контакта» ниже',
		displayOptions: { show: { resource: ['deal'], operation: ['create'] } },
	},
	{
		displayName: 'Дополнительно',
		name: 'dealFields',
		type: 'collection',
		placeholder: 'Добавить поле',
		default: {},
		displayOptions: { show: { resource: ['deal'], operation: ['create'] } },
		options: [
			{ displayName: 'Название', name: 'title', type: 'string', default: '' },
			{ displayName: 'Имя клиента', name: 'contact_name', type: 'string', default: '' },
			{
				displayName: 'ID контакта',
				name: 'contact_id',
				type: 'string',
				default: '',
				description: 'Существующий контакт вместо телефона',
			},
			{
				displayName: 'Этап Name or ID',
				name: 'stage_id',
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getStages', loadOptionsDependsOn: ['pipelineId'] },
				default: '',
				description:
					'Не выбран: первый этап воронки. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
			},
			{
				displayName: 'Сумма, ₸',
				name: 'amount_kzt',
				type: 'number',
				typeOptions: { numberPrecision: 2 },
				default: 0,
				description: 'В тенге; в API уйдёт в тиынах (×100)',
			},
			{
				displayName: 'Ответственный Name or ID',
				name: 'responsible_user_id',
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getTeam' },
				default: '',
				description:
					'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
			},
			{
				displayName: 'Ваш ID (external_id)',
				name: 'external_id',
				type: 'string',
				default: '',
				description: 'ID заявки в вашей системе: повтор с тем же ID вернёт ту же сделку, а не дубль',
			},
			{
				displayName: 'Свои поля (JSON)',
				name: 'custom_fields',
				type: 'json',
				default: '{}',
				description: 'Ключ: id поля из GET /pipelines (custom_fields[].id)',
			},
		],
	},
];

function parseJson(ctx: IExecuteFunctions, value: unknown, field: string, i: number): any {
	if (value === undefined || value === null || value === '') return undefined;
	if (typeof value === 'object') return value;
	try {
		return JSON.parse(String(value));
	} catch {
		throw new NodeOperationError(ctx.getNode(), `Поле «${field}»: неверный JSON`, { itemIndex: i });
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
		icon: 'file:wazzapo.png',
		group: ['output'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'WhatsApp CRM Wazzapo: сообщения, шаблоны, контакты и сделки через API v2',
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
								'Шаблон: выберите из списка или укажите имя|язык, например zapis_napominanie|ru',
								{ itemIndex: i },
							);
						}
						let components = parseJson(this, this.getNodeParameter('componentsJson', i, ''), 'Компоненты (JSON)', i);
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
							throw new NodeOperationError(this.getNode(), `Контакт с номером ${phone} не найден`, {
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
						const custom = parseJson(this, f.custom_fields, 'Свои поля (JSON)', i);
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
							throw new NodeOperationError(this.getNode(), 'Нужен телефон клиента или ID контакта', {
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
						const custom = parseJson(this, f.custom_fields, 'Свои поля (JSON)', i);
						if (custom && Object.keys(custom).length) body.custom_fields = custom;
						try {
							result = await rawRequest.call(this, 'POST', '/deals', body);
							result = { created: true, ...result };
						} catch (error) {
							// повтор с тем же external_id: API отвечает 409 deal_exists, отдаём ту сделку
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
				throw error;
			}
		}
		return [out];
	}
}
