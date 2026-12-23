# @wazzapo/n8n-nodes-wazzapo

n8n community nodes for [Wazzapo](https://wazzapo.kz), a CRM for WhatsApp (Meta Cloud API). Send WhatsApp text and
template messages, find, create and update contacts, create deals and move them between pipeline stages, and start
workflows instantly on Wazzapo events (new message, contact, deal, stage change and more).

[Installation](#installation) · [Credentials](#credentials) · [Operations](#operations) · [Usage](#usage) ·
[Example workflows](#example-workflows) · [Resources](#resources)

## Installation

Follow the [community nodes installation guide](https://docs.n8n.io/integrations/community-nodes/installation/):
in n8n open **Settings → Community Nodes → Install** and enter `@wazzapo/n8n-nodes-wazzapo`.

## Credentials

1. In Wazzapo open **Settings → API → Create key**.
2. In n8n create **Wazzapo API** credentials and paste the key into **API Key**.

Keys look like `wz_live_…` (live) or `wz_test_…` (test mode: requests are validated, but nothing is sent to
customers). Leave **Base URL** as `https://wazzapo.kz`. The credential test calls `GET /api/v2/external/account`.

## Operations

**Wazzapo** node

| Resource | Operation | Notes |
|---|---|---|
| Message | Send Text | Plain text. WhatsApp allows it only within 24 hours after the customer's last message. |
| Message | Send Template | A template approved by Meta. Allowed at any time, including the first message. Body variables or a full `components` array. |
| Contact | Create or Update | Creates a contact; if the phone number already exists, updates that contact. Output has `created: true/false`. |
| Contact | Find by Phone | Exact phone match. Returns `found: false` or fails, as you choose. |
| Deal | Create | In the selected pipeline, for a phone number or an existing contact. Amount in KZT. Repeating the same External ID returns the existing deal. |
| Deal | Move to Stage | Moves a deal to another stage of its pipeline, with an optional lost reason. |

The Wazzapo node can also be used as a tool by the n8n AI Agent.

**Wazzapo Trigger** node subscribes to the selected events when the workflow is activated and unsubscribes when it
is deactivated: `message.incoming`, `message.outgoing`, `message.status`, `message.edited`, `message.deleted`, `contact.created`, `contact.updated`,
`conversation.assigned`, `conversation.status_changed`, `conversation.note_added`, `deal.created`,
`deal.stage_changed`, `deal.changed`, `deal.closed`, `task.created`, `template.status_updated`,
`template.quality_changed`, `template.category_changed`, `invoice.status_changed`, `session.connected`,
`session.disconnected`. Each request is checked against the `X-Wazzapo-Signature-V2` HMAC signature. Your n8n
instance must be reachable from the internet.

## Usage

- Phone numbers are entered with the country code, for example `77071234567`; `+`, spaces and dashes are removed.
  A leading `8` in an 11-digit Kazakhstan number is replaced with `7`.
- WhatsApp numbers, templates, pipelines, stages and team members are loaded into dropdowns from your account.
- Errors from the Wazzapo API are shown with their message and Wazzapo error code.

## Example workflows

**Website form → WhatsApp template → deal**

1. *Webhook* or *Form Trigger* receives name and phone.
2. *Wazzapo → Message → Send Template* sends an approved greeting template, with the name as variable `{{1}}`.
3. *Wazzapo → Deal → Create* creates a deal in your pipeline with **Customer Phone** set to the same number and
   **External ID** set to the form submission ID, so repeated submissions don't create duplicates.

**Incoming WhatsApp message → Google Sheets**

1. *Wazzapo Trigger* with the event `message.incoming` and **Only Event Data** enabled.
2. *Google Sheets → Append Row* stores fields of the event (sender, message text, time).

**Deal won → notify the team**

1. *Wazzapo Trigger* with the event `deal.stage_changed`.
2. *If* the new stage is your won stage, *Slack* or *Telegram* notifies the team with the deal details.

## Compatibility

Tested with n8n 2.x (`n8nNodesApiVersion` 1). No runtime dependencies.

## Resources

- [Wazzapo n8n guide](https://wazzapo.kz/help/n8n)
- [Wazzapo API documentation](https://wazzapo.kz/docs)
- [n8n community nodes documentation](https://docs.n8n.io/integrations/#community-nodes)

## License

[MIT](LICENSE.md)
