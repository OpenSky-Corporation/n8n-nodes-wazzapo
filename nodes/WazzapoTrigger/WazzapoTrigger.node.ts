import { createHmac, timingSafeEqual } from 'crypto';

import type {
	IDataObject,
	IHookFunctions,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
} from 'n8n-workflow';
import { NodeConnectionTypes } from 'n8n-workflow';

import { httpStatusOf, rawRequest, toNodeError, wazzapoApiRequest } from '../Wazzapo/GenericFunctions';

/** Wazzapo webhook events (the API's ALLOWED_EVENT_TYPES). */
export const EVENTS: Array<{ name: string; value: string }> = [
	{ name: 'Contact Created (contact.created)', value: 'contact.created' },
	{ name: 'Contact Updated (contact.updated)', value: 'contact.updated' },
	{ name: 'Conversation Assigned (conversation.assigned)', value: 'conversation.assigned' },
	{ name: 'Conversation Note Added (conversation.note_added)', value: 'conversation.note_added' },
	{ name: 'Conversation Status Changed (conversation.status_changed)', value: 'conversation.status_changed' },
	{ name: 'Deal Changed (deal.changed)', value: 'deal.changed' },
	{ name: 'Deal Closed (deal.closed)', value: 'deal.closed' },
	{ name: 'Deal Created (deal.created)', value: 'deal.created' },
	{ name: 'Deal Stage Changed (deal.stage_changed)', value: 'deal.stage_changed' },
	{ name: 'Invoice Status Changed (invoice.status_changed)', value: 'invoice.status_changed' },
	{ name: 'Message Deleted (message.deleted)', value: 'message.deleted' },
	{ name: 'Message Edited (message.edited)', value: 'message.edited' },
	{ name: 'Message Incoming (message.incoming)', value: 'message.incoming' },
	{ name: 'Message Outgoing (message.outgoing)', value: 'message.outgoing' },
	{ name: 'Message Status (message.status)', value: 'message.status' },
	{ name: 'Number Connected (session.connected)', value: 'session.connected' },
	{ name: 'Number Disconnected (session.disconnected)', value: 'session.disconnected' },
	{ name: 'Task Created (task.created)', value: 'task.created' },
	{ name: 'Template Category Changed (template.category_changed)', value: 'template.category_changed' },
	{ name: 'Template Quality Changed (template.quality_changed)', value: 'template.quality_changed' },
	{ name: 'Template Status Updated (template.status_updated)', value: 'template.status_updated' },
];

const TOLERANCE_SECONDS = 300;

/** Wazzapo v2 signature: "v2=" + hex HMAC-SHA256(secret, `${timestamp}.${body}`). */
export function signatureValid(
	secret: string,
	timestamp: string | undefined,
	signature: string | undefined,
	rawBody: Buffer | string,
	now = Math.floor(Date.now() / 1000),
): boolean {
	if (!timestamp || !signature) return false;
	const ts = Number(timestamp);
	if (!Number.isFinite(ts) || Math.abs(now - ts) > TOLERANCE_SECONDS) return false;
	const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody);
	const expected =
		'v2=' +
		createHmac('sha256', secret)
			.update(Buffer.concat([Buffer.from(`${timestamp}.`), body]))
			.digest('hex');
	const a = Buffer.from(expected);
	const b = Buffer.from(signature);
	return a.length === b.length && timingSafeEqual(a, b);
}

export class WazzapoTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Wazzapo Trigger',
		name: 'wazzapoTrigger',
		icon: { light: 'file:wazzapo.svg', dark: 'file:wazzapo.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["events"].join(", ")}}',
		description: 'Starts the workflow when an event happens in Wazzapo: a message, contact, deal and more',
		defaults: { name: 'Wazzapo Trigger' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'wazzapoApi', required: true }],
		webhooks: [{ name: 'default', httpMethod: 'POST', responseMode: 'onReceived', path: 'webhook' }],
		properties: [
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				options: EVENTS,
				required: true,
				default: ['message.incoming'],
				description: 'The events to subscribe to',
			},
			{
				displayName: 'Verify Signature',
				name: 'verifySignature',
				type: 'boolean',
				default: true,
				description:
					'Whether to reject requests without a valid X-Wazzapo-Signature-V2 (secret is saved when the trigger is activated)',
			},
			{
				displayName: 'Only Event Data',
				name: 'onlyData',
				type: 'boolean',
				default: false,
				description: 'Whether to output only the "data" object instead of the whole envelope {event, timestamp, data}',
			},
		],
	};

	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				const staticData = this.getWorkflowStaticData('node');
				if (!staticData.webhookId) return false;
				try {
					const hook = (await rawRequest.call(this, 'GET', `/webhooks/${staticData.webhookId}`)) as IDataObject;
					const events = [...(this.getNodeParameter('events') as string[])].sort();
					const same =
						hook.url === this.getNodeWebhookUrl('default') &&
						JSON.stringify([...((hook.event_types as string[]) || [])].sort()) === JSON.stringify(events);
					if (same && hook.is_active) return true;
					// the URL or events changed: remove the old subscription, create() makes a new one
					await rawRequest.call(this, 'DELETE', `/webhooks/${staticData.webhookId}`);
				} catch (error) {
					if (httpStatusOf(error) !== 404) throw toNodeError(this, error);
				}
				delete staticData.webhookId;
				delete staticData.secret;
				return false;
			},

			async create(this: IHookFunctions): Promise<boolean> {
				const url = this.getNodeWebhookUrl('default') as string;
				const events = this.getNodeParameter('events') as string[];
				const workflow = this.getWorkflow();
				const hook = (await wazzapoApiRequest.call(this, 'POST', '/webhooks', {
					url,
					event_types: events,
					description: `n8n: ${workflow.name || workflow.id}`.slice(0, 100),
				})) as IDataObject;
				const staticData = this.getWorkflowStaticData('node');
				staticData.webhookId = hook.id;
				staticData.secret = hook.secret;
				return true;
			},

			async delete(this: IHookFunctions): Promise<boolean> {
				const staticData = this.getWorkflowStaticData('node');
				if (staticData.webhookId) {
					try {
						await rawRequest.call(this, 'DELETE', `/webhooks/${staticData.webhookId}`);
					} catch (error) {
						if (httpStatusOf(error) !== 404) return false;
					}
				}
				delete staticData.webhookId;
				delete staticData.secret;
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const req = this.getRequestObject();
		const body = (this.getBodyData() || {}) as IDataObject;
		const secret = this.getWorkflowStaticData('node').secret as string | undefined;
		if (this.getNodeParameter('verifySignature', true) && secret) {
			const raw = (req as unknown as { rawBody?: Buffer }).rawBody ?? JSON.stringify(body);
			const ok = signatureValid(
				secret,
				this.getHeaderData()['x-wazzapo-timestamp'] as string | undefined,
				this.getHeaderData()['x-wazzapo-signature-v2'] as string | undefined,
				raw,
			);
			if (!ok) {
				const res = this.getResponseObject();
				res.status(401).json({ error: 'invalid signature' });
				return { noWebhookResponse: true };
			}
		}
		const json = this.getNodeParameter('onlyData', false) ? ((body.data as IDataObject) ?? {}) : body;
		return { workflowData: [this.helpers.returnJsonArray(json)] };
	}
}
