import type {
	IAuthenticateGeneric,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class WazzapoApi implements ICredentialType {
	name = 'wazzapoApi';

	displayName = 'Wazzapo API';

	icon = { light: 'file:wazzapo.svg', dark: 'file:wazzapo.dark.svg' } as const;

	documentationUrl = 'https://wazzapo.kz/help/api-i-sdk';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description:
				'Create it in Wazzapo: Settings → API. A wz_live_… key works for real; a wz_test_… key runs in test mode and sends nothing.',
		},
		{
			displayName: 'Base URL',
			name: 'baseUrl',
			type: 'string',
			default: 'https://wazzapo.kz',
			description: 'Leave as is unless you use a separate Wazzapo installation',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				'X-API-Key': '={{$credentials.apiKey}}',
			},
		},
	};

	// GET /api/v2/external/account: 200 means the key works
	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{$credentials.baseUrl.replace(/\\/+$/, "")}}/api/v2/external',
			url: '/account',
		},
	};
}
