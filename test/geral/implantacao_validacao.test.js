const { validar, ipValido, senhaFraca } = require('../../services/implantacao/validacao');

/* Implantação de cliente novo: validação do corpo que o portal envia (services/implantacao/validacao.js). */

const corpo = (mudancas = {}) => ({
	prefixo: 'clientenovo',
	ip: '192.168.10.20',
	empresa: {
		cnpj: '30.507.085/0001-60',
		razao_social: 'Comercial Exemplo Ltda',
		nome_fantasia: 'Exemplo',
		inscricao_estadual: '123.45678-50',
		regime_tributario: 's',
		cnae: '4744-0/99',
		telefone: '(44) 3000-1500',
		email: 'contato@exemplo.com.br',
		endereco: { cep: '87000-000', logradouro: 'Avenida das Indústrias', numero: '1500', bairro: 'Centro', cidade: 'Maringá', uf: 'pr', codigo_ibge: '4115200' },
	},
	supervisor: { nome: 'Maria Souza', email: 'maria@exemplo.com.br', senha: 'Senha2026' },
	...mudancas,
});

describe('Implantação: validação do corpo', () => {
	test('corpo completo vale e vem normalizado', () => {
		const { dados, erros } = validar(corpo());
		expect(erros).toEqual([]);
		expect(dados.prefixo).toBe('clientenovo');
		expect(dados.pacotes).toEqual(['comercio']);
		expect(dados.empresa.cnpj).toBe('30507085000160');
		expect(dados.empresa.regime_tributario).toBe('S');
		expect(dados.empresa.endereco).toMatchObject({ cep: '87000-000', uf: 'PR', codigo_ibge: '4115200' });
		expect(dados.empresa.nome_fantasia).toBe('Exemplo');
	});

	test('sem nome fantasia vale a razão social', () => {
		const c = corpo();
		delete c.empresa.nome_fantasia;
		expect(validar(c).dados.empresa.nome_fantasia).toBe('Comercial Exemplo Ltda');
	});

	test.each([
		['prefixo com maiúscula', { prefixo: 'ClienteNovo' }, /prefixo/],
		['prefixo com hífen', { prefixo: 'cliente-novo' }, /prefixo/],
		['prefixo que começa por número', { prefixo: '1cliente' }, /prefixo/],
		['prefixo com ponto e vírgula (SQL)', { prefixo: 'x; drop database y' }, /prefixo/],
		['prefixo reservado (engepad)', { prefixo: 'engepad' }, /reservado/],
		['prefixo reservado (modelo)', { prefixo: 'modelo' }, /reservado/],
		['prefixo reservado (demo)', { prefixo: 'demo' }, /reservado/],
		['pacote que não existe', { pacotes: ['industria'] }, /pacotes/],
	])('recusa %s', (_nome, mudanca, padrao) => {
		const { erros } = validar(corpo(mudanca));
		expect(erros.join(' ')).toMatch(padrao);
	});

	test('pacotes vazio vale comercio', () => {
		expect(validar(corpo({ pacotes: [] })).dados.pacotes).toEqual(['comercio']);
	});

	test('CNPJ inválido, regime fora de S/N, UF e CEP inválidos', () => {
		const c = corpo();
		c.empresa.cnpj = '11.111.111/1111-11';
		c.empresa.regime_tributario = 'X';
		c.empresa.endereco.uf = 'ZZ';
		c.empresa.endereco.cep = '123';
		const erros = validar(c).erros.join(' ');
		expect(erros).toMatch(/cnpj/);
		expect(erros).toMatch(/regime_tributario/);
		expect(erros).toMatch(/uf/);
		expect(erros).toMatch(/cep/);
	});

	test('aceita o CNPJ alfanumérico válido', () => {
		const c = corpo();
		c.empresa.cnpj = '12.ABC.345/01DE-35';
		expect(validar(c).erros.join(' ')).not.toMatch(/cnpj/);
	});

	test('supervisor: nome, e-mail, apelido e senha', () => {
		const c = corpo({ supervisor: { nome: '', email: 'sem-arroba', senha: 'curta', apelido: 'a b' } });
		const erros = validar(c).erros.join(' ');
		expect(erros).toMatch(/supervisor\.nome/);
		expect(erros).toMatch(/supervisor\.email/);
		expect(erros).toMatch(/supervisor\.apelido/);
		expect(erros).toMatch(/senha/);
	});

	test('apelido do supervisor vem em maiúsculas', () => {
		expect(validar(corpo({ supervisor: { nome: 'Maria', email: 'maria@exemplo.com.br', senha: 'Senha2026', apelido: 'maria.s' } })).dados.supervisor.apelido).toBe('MARIA.S');
	});

	test('corpo vazio devolve os erros em vez de lançar', () => {
		expect(validar(undefined).erros.length).toBeGreaterThan(5);
		expect(validar('texto').erros.length).toBeGreaterThan(5);
	});
});

describe('Implantação: IP do servidor de banco', () => {
	test.each(['192.168.100.241', '10.0.0.5', '200.150.10.1'])('aceita %s', (ip) => expect(ipValido(ip)).toBe(true));
	test.each(['0.0.0.0', '127.0.0.1', '169.254.169.254', '224.0.0.1', '256.1.1.1', '192.168.1', 'banco.exemplo.com', '', '1.2.3.4; ls'])('recusa %s', (ip) => expect(ipValido(ip)).toBe(false));
});

describe('Implantação: senha provisória', () => {
	test('mínimo de 8 caracteres com letras e números', () => {
		expect(senhaFraca('Senha2026')).toBeNull();
		expect(senhaFraca('Ab1')).toMatch(/8 caracteres/);
		expect(senhaFraca('somenteletras')).toMatch(/letras e números/);
		expect(senhaFraca('12345678')).toMatch(/letras e números/);
	});
});
