import type {
	IAuthenticateGeneric,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class WazzapoApi implements ICredentialType {
	name = 'wazzapoApi';

	displayName = 'Wazzapo API';

	icon = 'file:wazzapo.png' as const;

	documentationUrl = 'https://wazzapo.kz/help/api-i-sdk';

	properties: INodeProperties[] = [
		{
			displayName: 'Ключ API',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description:
				'Ключ из кабинета Wazzapo: Настройки → API. Вида wz_live_… (рабочий) или wz_test_… (тестовый, ничего не отправляет)',
		},
		{
			displayName: 'Адрес Wazzapo',
			name: 'baseUrl',
			type: 'string',
			default: 'https://wazzapo.kz',
			description: 'Менять не нужно, если вы не работаете с отдельной копией Wazzapo',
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

	// GET /api/v2/external/account: чей ключ; 200 значит ключ действует
	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{$credentials.baseUrl.replace(/\\/+$/, "")}}/api/v2/external',
			url: '/account',
		},
	};
}
