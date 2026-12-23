// Проверка собранных узлов без n8n: контекст и HTTP подменены заглушками.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { Wazzapo } = require('../dist/nodes/Wazzapo/Wazzapo.node.js');
const { WazzapoTrigger, signatureValid, EVENTS } = require('../dist/nodes/WazzapoTrigger/WazzapoTrigger.node.js');
const { WazzapoApi } = require('../dist/credentials/WazzapoApi.credentials.js');

const { NodeApiError } = require('n8n-workflow');

const BASE = 'https://wazzapo.kz/api/v2/external';

/** Как бросает n8n 2.x: httpRequestWithAuthentication отдаёт готовую NodeApiError с общим текстом. */
function n8nError(status, error) {
	return new NodeApiError(
		{ name: 'Wazzapo', type: 'wazzapo', typeVersion: 1, parameters: {} },
		{
			message: `Request failed with status code ${status}`,
			httpCode: String(status),
			response: { status, data: { success: false, error, request_id: 'r1' } },
		},
	);
}

function httpError(status, error) {
	const e = new Error(`Request failed with status code ${status}`);
	e.httpCode = String(status);
	e.cause = { response: { status, data: { success: false, error, request_id: 'r1' } } };
	return e;
}

/** Контекст execute: параметры узла по номеру элемента и очередь ответов API. */
function ctx(params, responses = []) {
	const calls = [];
	const queue = [...responses];
	const self = {
		calls,
		getInputData: () => [{ json: {} }],
		getNodeParameter: (name, _i, fallback) => (name in params ? params[name] : fallback),
		getCredentials: async () => ({ apiKey: 'wz_test_x', baseUrl: 'https://wazzapo.kz/' }),
		getNode: () => ({ name: 'Wazzapo', type: 'wazzapo', typeVersion: 1, parameters: {} }),
		continueOnFail: () => false,
		helpers: {
			httpRequestWithAuthentication: async (cred, options) => {
				assert.equal(cred, 'wazzapoApi');
				calls.push(options);
				const next = queue.shift();
				if (next instanceof Error) throw next;
				return next ?? {};
			},
		},
	};
	return self;
}

test('учётные данные: ключ в X-API-Key, проверка через GET /account', () => {
	const c = new WazzapoApi();
	assert.equal(c.authenticate.properties.headers['X-API-Key'], '={{$credentials.apiKey}}');
	assert.equal(c.test.request.url, '/account');
	assert.equal(c.properties.find((p) => p.name === 'baseUrl').default, 'https://wazzapo.kz');
});

test('отправить текст: POST /messages/send с type=text и номером цифрами', async () => {
	const c = ctx(
		{ resource: 'message', operation: 'sendText', phoneNumberId: '1037', to: '+7 (707) 123-45-67', text: 'Привет', previewUrl: false },
		[{ message_id: 'wamid.1', status: 'accepted' }],
	);
	const [[item]] = await new Wazzapo().execute.call(c);
	assert.equal(item.json.message_id, 'wamid.1');
	assert.equal(c.calls[0].url, `${BASE}/messages/send`);
	assert.deepEqual(c.calls[0].body, {
		phone_number_id: '1037',
		to: '77071234567',
		type: 'text',
		text: { body: 'Привет', preview_url: false },
	});
});

test('отправить шаблон: имя|язык и переменные текста в components', async () => {
	const c = ctx(
		{
			resource: 'message', operation: 'sendTemplate', phoneNumberId: '1037', to: '77071234567',
			template: 'zapis_napominanie|ru', componentsJson: '',
			bodyParameters: { parameter: [{ text: 'Айгуль' }, { text: '15:00' }] },
		},
		[{ message_id: 'wamid.2' }],
	);
	await new Wazzapo().execute.call(c);
	assert.deepEqual(c.calls[0].body.template, {
		name: 'zapis_napominanie',
		language: { code: 'ru' },
		components: [{ type: 'body', parameters: [{ type: 'text', text: 'Айгуль' }, { type: 'text', text: '15:00' }] }],
	});
});

test('контакт: номер уже есть (409 contact_exists), обновляем его PATCH', async () => {
	const c = ctx(
		{ resource: 'contact', operation: 'upsert', phone: '77071234567', contactFields: { name: 'Айгуль', tags: 'vip, опт' } },
		[httpError(409, { code: 'contact_exists', message: 'Контакт с таким номером уже есть', details: { contact_id: 'c1' } }), { id: 'c1', name: 'Айгуль' }],
	);
	const [[item]] = await new Wazzapo().execute.call(c);
	assert.equal(c.calls[0].method, 'POST');
	assert.equal(c.calls[1].method, 'PATCH');
	assert.equal(c.calls[1].url, `${BASE}/contacts/c1`);
	assert.deepEqual(c.calls[1].body, { name: 'Айгуль', tags: ['vip', 'опт'] });
	assert.equal(item.json.created, false);
});

test('контакт: другая ошибка API становится ошибкой узла с текстом Wazzapo', async () => {
	const c = ctx(
		{ resource: 'contact', operation: 'upsert', phone: '77071234567', contactFields: {} },
		[httpError(422, { code: 'invalid_phone', message: 'Неверный номер' })],
	);
	await assert.rejects(new Wazzapo().execute.call(c), /Неверный номер/);
});

test('найти контакт: точное совпадение номера среди результатов поиска', async () => {
	const c = ctx(
		{ resource: 'contact', operation: 'find', phone: '+7 707 123 45 67', emptyWhenMissing: true },
		[{ data: [{ id: 'a', phone: '770712345670' }, { id: 'b', phone: '77071234567' }], has_more: false }],
	);
	const [[item]] = await new Wazzapo().execute.call(c);
	assert.equal(c.calls[0].qs.search, '77071234567');
	assert.equal(item.json.id, 'b');
	assert.equal(item.json.found, true);
});

test('создать сделку: телефон клиента, сумма в тиынах', async () => {
	const c = ctx(
		{ resource: 'deal', operation: 'create', pipelineId: 'p1', contactPhone: '87071234567',
			dealFields: { title: 'Заявка', amount_kzt: 1500.5, contact_name: 'Айгуль', custom_fields: '{}' } },
		[{ id: 'd1' }],
	);
	await new Wazzapo().execute.call(c);
	assert.deepEqual(c.calls[0].body, {
		pipeline_id: 'p1',
		contact: { phone: '87071234567', name: 'Айгуль' },
		title: 'Заявка',
		amount: 150050,
		currency: 'KZT',
	});
});

test('перенести сделку: POST /deals/{id}/move с причиной отказа', async () => {
	const c = ctx({ resource: 'deal', operation: 'move', dealId: 'd1', stageId: 's2', lostReason: 'Дорого' }, [{ id: 'd1' }]);
	await new Wazzapo().execute.call(c);
	assert.equal(c.calls[0].url, `${BASE}/deals/d1/move`);
	assert.deepEqual(c.calls[0].body, { stage_id: 's2', lost_reason: 'Дорого' });
});

test('живой n8n: 409 contact_exists в NodeApiError и details.details (прод до 30.11) обновляет контакт', async () => {
	const c = ctx(
		{ resource: 'contact', operation: 'upsert', phone: '+7 (700) 999-09-01', contactFields: { name: 'Тест' } },
		[
			n8nError(409, { code: 'contact_exists', message: 'Контакт с таким номером уже есть', details: { details: { contact_id: 'c9' } } }),
			{ id: 'c9', name: 'Тест' },
		],
	);
	const [[item]] = await new Wazzapo().execute.call(c);
	assert.equal(c.calls[1].method, 'PATCH');
	assert.equal(c.calls[1].url, `${BASE}/contacts/c9`);
	assert.equal(item.json.created, false);
});

test('живой n8n: ошибка API показывает текст и код Wazzapo, а не общий текст n8n', async () => {
	const c = ctx(
		{ resource: 'contact', operation: 'upsert', phone: '77071234567', contactFields: {} },
		[n8nError(422, { code: 'invalid_phone', message: 'Номер не похож на настоящий' })],
	);
	await assert.rejects(new Wazzapo().execute.call(c), (e) => {
		assert.equal(e.message, 'Номер не похож на настоящий');
		assert.match(e.description, /invalid_phone/);
		return true;
	});
});

test('создать сделку: повтор external_id (409 deal_exists) отдаёт ту же сделку, не ошибку', async () => {
	const c = ctx(
		{ resource: 'deal', operation: 'create', pipelineId: 'p1', contactPhone: '77071234567',
			dealFields: { external_id: 'site-1' } },
		[
			n8nError(409, { code: 'deal_exists', message: 'Сделка с external_id site-1 уже есть', details: { deal_id: 'd7' } }),
			{ id: 'd7', title: 'Заявка' },
		],
	);
	const [[item]] = await new Wazzapo().execute.call(c);
	assert.equal(c.calls[1].method, 'GET');
	assert.equal(c.calls[1].url, `${BASE}/deals/d7`);
	assert.equal(item.json.id, 'd7');
	assert.equal(item.json.created, false);
});

test('создать сделку: новая сделка с created=true', async () => {
	const c = ctx({ resource: 'deal', operation: 'create', pipelineId: 'p1', contactPhone: '77071234567', dealFields: {} }, [{ id: 'd1' }]);
	const [[item]] = await new Wazzapo().execute.call(c);
	assert.equal(item.json.created, true);
});

test('отправить текст: 8 в начале казахстанского номера меняется на 7, другие номера как есть', async () => {
	for (const [to, want] of [['8 (707) 123-45-67', '77071234567'], ['+998 90 123 45 67', '998901234567']]) {
		const c = ctx({ resource: 'message', operation: 'sendText', phoneNumberId: '1037', to, text: 'x' }, [{}]);
		await new Wazzapo().execute.call(c);
		assert.equal(c.calls[0].body.to, want);
	}
});

test('подпись v2: верная проходит, чужая и старая нет', () => {
	const body = '{"event":"test","timestamp":"2026-11-28T00:00:00Z","data":{}}';
	const ts = '1795000000';
	const sig = 'v2=' + createHmac('sha256', 'whsec_1').update(`${ts}.${body}`).digest('hex');
	assert.equal(signatureValid('whsec_1', ts, sig, body, 1795000010), true);
	assert.equal(signatureValid('whsec_2', ts, sig, body, 1795000010), false);
	assert.equal(signatureValid('whsec_1', ts, sig, body, 1795000000 + 301), false);
	assert.equal(signatureValid('whsec_1', undefined, sig, body), false);
});

test('триггер: подписка POST /webhooks, отписка DELETE по id', async () => {
	const staticData = {};
	const c = ctx({ events: ['message.incoming', 'deal.created'] }, [{ id: 'w1', secret: 'whsec_1' }, null]);
	Object.assign(c, {
		getWorkflowStaticData: () => staticData,
		getNodeWebhookUrl: () => 'https://n8n.example.kz/webhook/abc/webhook',
		getWorkflow: () => ({ id: '7', name: 'Заявки' }),
	});
	const hooks = new WazzapoTrigger().webhookMethods.default;
	assert.equal(await hooks.create.call(c), true);
	assert.deepEqual(c.calls[0].body, {
		url: 'https://n8n.example.kz/webhook/abc/webhook',
		event_types: ['message.incoming', 'deal.created'],
		description: 'n8n: Заявки',
	});
	assert.deepEqual(staticData, { webhookId: 'w1', secret: 'whsec_1' });
	assert.equal(await hooks.delete.call(c), true);
	assert.equal(c.calls[1].method, 'DELETE');
	assert.equal(c.calls[1].url, `${BASE}/webhooks/w1`);
	assert.deepEqual(staticData, {});
});

test('триггер: удалённая в кабинете подписка (404) значит «нет», create сделает новую', async () => {
	const staticData = { webhookId: 'w1', secret: 's' };
	const c = ctx({ events: ['message.incoming'] }, [httpError(404, { code: 'webhook_not_found', message: 'нет' })]);
	Object.assign(c, { getWorkflowStaticData: () => staticData, getNodeWebhookUrl: () => 'https://x/y' });
	assert.equal(await new WazzapoTrigger().webhookMethods.default.checkExists.call(c), false);
	assert.deepEqual(staticData, {});
});

test('список событий триггера совпадает с каталогом API', () => {
	const allowed = [
		'message.incoming', 'message.outgoing', 'message.status', 'message.edited', 'message.deleted',
		'conversation.assigned',
		'conversation.status_changed', 'conversation.note_added', 'session.connected', 'session.disconnected',
		'deal.stage_changed', 'deal.closed', 'deal.created', 'deal.changed', 'contact.created', 'contact.updated',
		'template.status_updated', 'template.quality_changed', 'template.category_changed',
		'invoice.status_changed', 'task.created',
	];
	assert.deepEqual(EVENTS.map((e) => e.value).sort(), [...allowed].sort());
});
