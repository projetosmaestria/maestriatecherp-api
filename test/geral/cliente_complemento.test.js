/*
 * Cadastros > Clientes: listas vinculadas que só existiam no desktop (controllers/geral/cliente_complemento.js), sem banco:
 * validação de sócios (CPF, quotas, nomes repetidos), avalistas, especialidades, descontos por produto, inscrições
 * estaduais/municipais adicionais e transação/série por empresa (empresa não liberada, série de outra transação),
 * permissões exigidas só quando a lista muda (001.23 e 001.12), gravação substitutiva e texto do log.
 * Rodar: npx jest test/geral/cliente_complemento.test.js
 */

jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(async () => []), transaction: jest.fn(async (fn) => fn('trx')) }));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste' }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => null), condicao: jest.fn(async () => '') }));
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v }));

const publico = require('../../databases/sq_publico');
const filiais = require('../../utils/filiais_usuario');
const complemento = require('../../controllers/geral/cliente_complemento');

// Respostas do banco por trecho da SQL
let banco = {};
beforeEach(() => {
	banco = {
		especialidades: [{ c: 1 }, { c: 2 }],
		cad_prod: [{ c: 10 }, { c: 11 }],
		empresas: [{ f: 1 }, { f: 2 }],
		transacoes: [{ f: 1, c: 5, a: 'S', s1: 1, s2: 3, s3: 0, s4: 0, s5: 0 }, { f: 1, c: 15, a: 'N', s1: 1, s2: 0, s3: 0, s4: 0, s5: 0 }],
		series: [{ f: 1, c: 1 }, { f: 1, c: 3 }, { f: 2, c: 21 }],
		gravadas: [],
		cli_aval: [], desc_prod: [],
	};
	publico.query.mockReset();
	publico.query.mockImplementation(async (sql) => {
		if (/FROM especialidades/.test(sql)) return banco.especialidades;
		if (/FROM cad_prod/.test(sql)) return banco.cad_prod;
		if (/FROM teste_principal\.empresas/.test(sql)) return banco.empresas;
		if (/FROM teste_principal\.transacoes/.test(sql)) return banco.transacoes;
		if (/FROM teste_principal\.series/.test(sql)) return banco.series;
		if (/SELECT FILIAL f, TRANSACAO_ID t FROM teste_principal\.cliente_transacoes_series/.test(sql)) return banco.gravadas;
		if (/FROM cli_aval/.test(sql)) return banco.cli_aval;
		if (/FROM desc_prod/.test(sql)) return banco.desc_prod;
		return [];
	});
	filiais.permitidas.mockResolvedValue(null);
});

const validar = async (body, contexto = {}) => {
	const problemas = [];
	const listas = await complemento.validar(body, problemas, { req: { userId: 3 }, ...contexto });
	return { listas, problemas };
};

describe('Sócios', () => {
	test('normaliza CPF com máscara, data vazia e quota; texto como digitado', async () => {
		const { listas, problemas } = await validar({ socios: [{ nome: ' Ana de Souza ', cpf: '20168815931', data_nasc: '', quota: '60,5' }, { nome: 'Bruno', cpf: '', quota: 39.5 }] });
		expect(problemas).toEqual([]);
		expect(listas.socios).toEqual([
			{ nome: 'Ana de Souza', cpf: '201.688.159-31', data_nasc: '', quota: 60.5 },
			{ nome: 'Bruno', cpf: '', data_nasc: '', quota: 39.5 },
		]);
	});

	test('CPF inválido, nome vazio, nome e CPF repetidos e soma das quotas acima de 100%', async () => {
		const { problemas } = await validar({ socios: [
			{ nome: 'Ana', cpf: '111.111.111-11', quota: 60 },
			{ nome: '', quota: 10 },
			{ nome: 'ana', cpf: '201.688.159-31', quota: 20 },
			{ nome: 'Carla', cpf: '20168815931', quota: 20, data_nasc: '2999-01-01' },
		] });
		expect(problemas).toEqual(expect.arrayContaining([
			'Sócio 1: CPF inválido', 'Sócio 2: informe o nome', 'Sócio 3: ana já está na lista (sócio 1)',
			'Sócio 4: CPF repetido (sócio 3)', 'Sócio 4: data de nascimento inválida', 'Sócios: a soma das quotas (110%) passa de 100%',
		]));
	});

	test('campos da aba Sócios: escritório/contador, restrições e número da consulta', async () => {
		const { listas, problemas } = await validar({ contabil: 'Contábil Exemplo', contabil_tel: '(44) 3222-1100', restricoes: 's', num_consulta: '123' });
		expect(problemas).toEqual([]);
		expect(listas.campos).toEqual({ contabil: 'Contábil Exemplo', contabil_tel: '(44) 3222-1100', restricoes: 'S', num_consulta: 123 });
		const r = await validar({ restricoes: 'X', num_consulta: 'abc' });
		expect(r.problemas).toEqual(['Com restrições: use Sim ou Não', 'Número da consulta: informe um número inteiro']);
	});

	test('listas ausentes do corpo não são validadas nem gravadas', async () => {
		const { listas } = await validar({ nome: 'Cliente' });
		expect(listas).toEqual({});
	});
});

describe('Avalistas, especialidades e descontos', () => {
	test('avalista sem nome, e-mail inválido e limite de tamanho', async () => {
		const { problemas, listas } = await validar({ avalistas: [{ nome: '', email: 'x' }, { nome: 'Pedro', ramal: '123456', email: 'Pedro@Exemplo.com' }] });
		expect(problemas).toEqual(['Avalista 1: informe o nome', 'Avalista 1: e-mail inválido', 'Avalista 2: ramal deve ter até 5 caracteres']);
		expect(listas.avalistas[1].email).toBe('pedro@exemplo.com');
	});

	test('especialidade inexistente e repetida', async () => {
		const { problemas, listas } = await validar({ especialidades: [1, 1, { especialidade_id: 9 }] });
		expect(problemas).toEqual(['Especialidades: a mesma especialidade está na lista mais de uma vez', 'Especialidade 9 não encontrada']);
		expect(listas.especialidades).toEqual([1, 9]);
	});

	test('desconto fora de 0–100, produto repetido e produto inexistente', async () => {
		const { problemas } = await validar({ descontos: [{ produto_id: 10, desconto: 0 }, { produto_id: 10, desconto: 5 }, { produto_id: 99, desconto: 101 }, { produto_id: 11, desconto: '7,5' }] });
		expect(problemas).toEqual([
			'Desconto 1 (produto 10): o desconto deve ser maior que 0 e no máximo 100%',
			'Desconto 2: o produto 10 já está na lista',
			'Desconto 3 (produto 99): o desconto deve ser maior que 0 e no máximo 100%',
			'Produto 99 não encontrado',
		]);
	});
});

describe('Inscrições adicionais', () => {
	test('IE inválida para a UF, duas ativas na mesma UF e CMC repetida', async () => {
		const { problemas, listas } = await validar({
			inscricoes_estaduais: [{ inscricao: '123.45678-50', uf: 'pr' }, { inscricao: '9012345678', uf: 'PR' }, { inscricao: '123', uf: 'SP' }, { inscricao: 'ISENTO', uf: 'XX' }],
			inscricoes_municipais: [{ inscricao: 'ABC1' }, { inscricao: 'abc1', ativa: 'N' }, { inscricao: '' }],
		}, { doc: '26.303.177/0001-50' });
		expect(listas.inscricoes_estaduais[0]).toEqual({ inscricao: '123.45678-50', uf: 'PR', ativa: 'S' });
		expect(listas.doc).toBe('26.303.177/0001-50');
		expect(problemas).toEqual(expect.arrayContaining([
			'Inscrição estadual 2: já existe uma inscrição ativa para PR (inscrição 1); inative uma delas',
			'Inscrição estadual 3: 123 não é uma inscrição estadual válida para SP',
			'Inscrição estadual 4: informe a UF',
			'Inscrição municipal 2: abc1 já está na lista',
			'Inscrição municipal 3: informe o número',
		]));
	});
});

describe('Transação e série por empresa', () => {
	test('empresa não liberada, transação inexistente, inativa, série de fora e repetida', async () => {
		filiais.permitidas.mockResolvedValue([1]);
		const { problemas, listas } = await validar({ transacoes: [
			{ empresa: 1, transacao: 5, serie: 3 },
			{ empresa: 2, transacao: 20, serie: 21 },
			{ empresa: 1, transacao: 99, serie: 1 },
			{ empresa: 1, transacao: 15, serie: 1 },
			{ empresa: 1, transacao: 5, serie: 21 },
			{ empresa: 1, transacao: 5, serie: 3 },
			{ empresa: 1, transacao: 5 },
		] });
		expect(problemas).toEqual([
			'Transação 2: a empresa 2 não está liberada para você (Colaboradores > Liberação de filial)',
			'Transação 3: transação 99 não encontrada na empresa 1',
			'Transação 4: a transação 15 está inativa',
			'Transação 5: a série 21 não é uma série da transação 5 na empresa 1',
			'Transação 6: transação e série repetidas na empresa 1',
			'Transação 7: escolha a empresa, a transação e a série',
		]);
		expect(listas.transacoes.empresas).toEqual([1]);
	});

	test('transação inativa que já estava gravada pode continuar', async () => {
		banco.gravadas = [{ f: 1, t: 15 }];
		const { problemas } = await validar({ transacoes: [{ empresa: 1, transacao: 15, serie: 1 }] }, { codigo: 7 });
		expect(problemas).toEqual([]);
	});
});

describe('Permissões, gravação e log', () => {
	test('avalistas e descontos iguais aos gravados não exigem permissão; mudança exige 001.23 / 001.12', async () => {
		banco.cli_aval = [{ nome: 'Pedro', setor: '', telefone: '', ramal: '', fax: '', celular: '', email: '', observacoes: '' }];
		banco.desc_prod = [{ codigo: 10, descricao: 'Tinta', desconto: '5.00' }];
		const iguais = await complemento.permissoesNecessarias(7, { avalistas: [{ nome: 'Pedro', setor: '', telefone: '', ramal: '', fax: '', celular: '', email: '', observacoes: '' }], descontos: [{ produto: 10, desconto: 5 }] });
		expect(iguais).toEqual([]);
		const mudou = await complemento.permissoesNecessarias(7, { avalistas: [], descontos: [{ produto: 10, desconto: 6 }] });
		expect(mudou.map((p) => p.codigo)).toEqual(['001.23', '001.12']);
		const novo = await complemento.permissoesNecessarias(null, { avalistas: [{ nome: 'Ana' }], descontos: [] });
		expect(novo.map((p) => p.codigo)).toEqual(['001.23']);
	});

	test('grava só as listas enviadas, numa transação, com SEQUENCIA e só as empresas liberadas', async () => {
		await complemento.gravar(7, {
			socios: [{ nome: 'Ana', cpf: '', data_nasc: '', quota: 100 }],
			transacoes: { empresas: [1], itens: [{ empresa: 1, transacao: 5, serie: 3 }] },
			doc: '26.303.177/0001-50',
		});
		expect(publico.transaction).toHaveBeenCalled();
		const sqls = publico.query.mock.calls.map(([sql, op]) => [sql.replace(/\s+/g, ' ').trim(), op.replacements, op.transaction]);
		expect(sqls.every(([, , t]) => t === 'trx')).toBe(true);
		expect(sqls.map(([s]) => s)).toEqual([
			'DELETE FROM cli_socios WHERE CLIENTE = :c',
			'INSERT INTO cli_socios (CLIENTE, SEQUENCIA, SOCIO, CPF, DATA_NASC, QUOTA) VALUES (:c, :seq, :nome, :cpf, :nasc, :quota)',
			"UPDATE multiplas_inscricoes SET CNPJ = :doc WHERE TIPO = 'CLIENTE' AND TIPO_ID = :c AND CNPJ <> :doc",
			'DELETE FROM teste_principal.cliente_transacoes_series WHERE CLIENTE_ID = :c AND FILIAL IN (:empresas)',
			'INSERT INTO teste_principal.cliente_transacoes_series (FILIAL, CLIENTE_ID, TRANSACAO_ID, SERIE_ID) VALUES (:f, :c, :t, :s)',
		]);
		expect(sqls[1][1]).toMatchObject({ c: 7, seq: 1, nasc: '1899-12-30', quota: 100 });
	});

	test('texto do log legível', () => {
		const log = complemento.paraLog({
			socios: [{ nome: 'Ana', cpf: '201.688.159-31', data_nasc: '1980-02-03', quota: 50 }], contabil: 'Escritório', contabil_tel: '', restricoes: 'S', num_consulta: 0,
			avalistas: [{ nome: 'Pedro', telefone: '(44) 3222-1100', ramal: '12' }], especialidades: [{ codigo: 1, descricao: 'Cardiologia' }],
			descontos: [{ codigo: 10, descricao: 'Tinta', desconto: 7.5 }], inscricoes_estaduais: [{ inscricao: '123', uf: 'PR', ativa: 'N' }],
			inscricoes_municipais: [{ inscricao: 'A1', ativa: 'S' }], transacoes: [{ empresa: 1, transacao: 5, transacao_nome: 'Venda', serie: 3, serie_nome: 'NF' }],
		});
		expect(log).toEqual({
			socios: 'Ana · 201.688.159-31 · nasc. 03/02/1980 · 50%', contabil: 'Escritório', contabil_tel: '', restricoes: 'Sim', num_consulta: '',
			avalistas: 'Pedro · (44) 3222-1100 · ramal 12', especialidades: 'Cardiologia', descontos: '10 - Tinta: 7,50%',
			inscricoes_estaduais: '123 (PR) inativa', inscricoes_municipais: 'A1', transacoes: 'Empresa 1: 5 - Venda / série NF',
		});
	});
});
