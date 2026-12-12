/*
 * CRM e BI: concorrentes (controllers/crm/concorrente.js, 193) e os concorrentes da oportunidade
 * (controllers/crm/oportunidade_concorrente.js, 190.03), sem banco: o sq_principal responde por um roteador de SQL.
 * Cobre permissões, validação (422 com todos os problemas), nome repetido sem diferenciar maiúsculas, endereço
 * (tipo "Comercial" criado quando a base não tem), exclusão tudo ou nada (409), oportunidade de empresa não liberada
 * (404), lista da oportunidade (incluir, alterar valor, retirar) e auditoria.
 * Rodar: npx jest test/crm/concorrente.test.js
 */

const mockGravacoes = [];
let mockRotas = [];
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql, opcoes = {}) => {
		const r = mockRotas.find(([padrao]) => padrao.test(sql));
		if (!/^\s*SELECT/i.test(sql)) {
			mockGravacoes.push({ sql, repl: opcoes.replacements || {} });
			return opcoes.type === 'INSERT' ? [99, 1] : [[], 1];
		}
		if (!r) return [];
		return typeof r[1] === 'function' ? r[1](opcoes.replacements || {}, sql) : r[1];
	}),
	transaction: jest.fn(async (fn) => fn({})),
	escape: (v) => `'${v}'`,
}));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => n, prefixo: () => 'teste' }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => [1]),
	liberada: jest.fn(async () => true),
	condicao: jest.fn(async () => ' AND est.LIG_ID_EMPRESA IN (1)'),
	where: jest.fn(async () => ({})),
}));
jest.mock('../../utils/usos', () => ({ emUso: jest.fn(async () => []), referenciaBloqueada: () => null }));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const { emUso } = require('../../utils/usos');
const concorrente = require('../../controllers/crm/concorrente');
const oportunidade = require('../../controllers/crm/oportunidade_concorrente');

const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (j) => { res.corpo = j; return res; };
	return res;
};
const pedir = async (fn, req = {}) => {
	const res = resposta();
	await fn({ userId: 3, query: {}, params: {}, body: {}, headers: {}, ...req }, res);
	return res;
};
const negar = (codigo) => helper.verificarPermissao.mockImplementation(async (c) => c !== codigo);
const gravou = (padrao) => mockGravacoes.filter((g) => padrao.test(g.sql));

// Concorrente 1 com endereço principal (registro 7); 2 sem endereço e com observação em RTF do desktop
const CONCORRENTES = {
	1: { codigo: 1, descricao: 'Concorrente Exemplo', telefone: '(41) 3000-0000', cidade: 'Curitiba', uf: 'PR', observacao: 'Forte em preço',
		endereco_id: 7, end_cep: '80000-000', end_endereco: 'Rua Exemplo', end_numero: '10', end_bairro: 'Centro', end_complemento: '', end_ibge: '' },
	2: { codigo: 2, descricao: 'Outro Concorrente', telefone: '', cidade: '', uf: '', observacao: '{\\rtf1\\ansi Texto antigo}', endereco_id: null },
};
// Oportunidade 6 (liberada) com total de R$ 1.000,00; a 9 é de empresa não liberada (a consulta com a filial não a acha)
let linhasOportunidade = [];
let tipoEndereco = [{ CODIGO: 43 }];
let repetido = null;

beforeEach(() => {
	jest.clearAllMocks();
	mockGravacoes.length = 0;
	repetido = null;
	tipoEndereco = [{ CODIGO: 43 }];
	linhasOportunidade = [{ id: 11, concorrente: 1, valor: 900 }, { id: 12, concorrente: 2, valor: 0 }];
	helper.verificarPermissao.mockImplementation(async () => true);
	emUso.mockImplementation(async () => []);
	mockRotas = [
		[/SELECT COUNT\(\*\) total FROM principal\.crm_concorrente c/, [{ total: 1 }]],
		[/c\.OBSERVACAO observacao/, (r) => (CONCORRENTES[r.id] ? [{ ...CONCORRENTES[r.id] }] : [])],
		[/UPPER\(TRIM\(DESCRICAO\)\) = UPPER\(:descricao\)/, () => (repetido ? [{ id: repetido }] : [])],
		[/MOSTRAR_TIPOENDERECO = 'True'/, () => tipoEndereco],
		[/FROM principal\.crm_oportunidade o LEFT JOIN/, (r) => (Number(r.id) === 6 ? [{ codigo: 6, descricao: 'Reforma', total: 1000 }] : [])],
		[/WHERE ID_CONCORRENTE IN/, (r, sql) => Object.keys(CONCORRENTES).filter((id) => new RegExp(`\\b${id}\\b`).test(sql.split('IN')[1])).map((id) => ({ id: Number(id) }))],
		[/FOR UPDATE/, () => linhasOportunidade.map((l) => ({ ...l }))],
		[/FROM principal\.crm_oportunidade_concorrencia oc/, () => linhasOportunidade.map((l) => ({
			registro: l.id, concorrente: l.concorrente, descricao: CONCORRENTES[l.concorrente].descricao, valor_proposta: l.valor,
		}))],
	];
});

describe('concorrentes: permissões', () => {
	test.each([
		['cadastrar', '193.02', () => pedir(concorrente.create, { body: { descricao: 'Novo' } })],
		['alterar', '193.03', () => pedir(concorrente.update, { params: { id: 1 }, body: { descricao: 'Outro nome' } })],
		['excluir', '193.04', () => pedir(concorrente.delete, { params: { id: '1' } })],
	])('sem a permissão de %s: 403 com o caminho e nada gravado', async (_, codigo, chamar) => {
		negar(codigo);
		const res = await chamar();
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain(codigo);
		expect(res.corpo.message).toContain('193 - CRM Lista de Concorrentes');
		expect(mockGravacoes).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('a busca (GET) não exige permissão', async () => {
		negar('193.01');
		const res = await pedir(concorrente.index, { query: { texto: 'exemplo' } });
		expect(res.statusCode).toBe(200);
		expect(helper.verificarPermissao).not.toHaveBeenCalled();
	});
});

describe('concorrentes: validação e gravação', () => {
	test('422 com todos os problemas do nome e do endereço de uma vez', async () => {
		const res = await pedir(concorrente.create, {
			body: { descricao: '', telefone: 'x'.repeat(21), endereco: { cep: '123', numero: '123456', uf: 'XX' } },
		});
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(expect.arrayContaining([
			'Informe o nome do concorrente.', 'O telefone deve ter até 20 caracteres.', 'Informe o CEP do endereço (8 números).',
			'Informe o endereço (rua, avenida...).', 'O número do endereço deve ter até 5 caracteres.', 'A UF "XX" não existe.',
		]));
		expect(mockGravacoes).toHaveLength(0);
	});

	test('nome repetido (sem diferenciar maiúsculas): 422 com o código do existente', async () => {
		repetido = 1;
		const res = await pedir(concorrente.create, { body: { descricao: '  concorrente EXEMPLO ' } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toContain('código 1');
		expect(mockGravacoes).toHaveLength(0);
	});

	test('cadastrar com endereço: CEP formatado, UF em maiúsculas, tipo "Comercial" e auditoria de inclusão', async () => {
		CONCORRENTES[99] = { ...CONCORRENTES[1], codigo: 99, descricao: 'Novo Concorrente' };
		const res = await pedir(concorrente.create, {
			body: { descricao: 'Novo Concorrente', endereco: { cep: '80010000', endereco: 'Rua Nova', numero: '5', uf: 'pr' } },
		});
		expect(res.statusCode).toBe(201);
		const [endereco] = gravou(/INSERT INTO principal\.crm_concorrente_endereco/);
		expect(endereco.repl).toMatchObject({ id: 99, tipo: 43, cep: '80010-000', uf: 'PR', endereco: 'Rua Nova' });
		expect(gravou(/INSERT INTO publico\.cad_status/)).toHaveLength(0);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'crm_concorrente', acao: 'I', registroId: 99 }));
		expect(res.corpo.endereco_id).toBeUndefined();
		delete CONCORRENTES[99];
	});

	test('base sem tipo de endereço: cria o Status "Comercial" antes de gravar o endereço', async () => {
		tipoEndereco = [];
		CONCORRENTES[99] = { ...CONCORRENTES[2], codigo: 99, descricao: 'Sem Tipo' };
		const res = await pedir(concorrente.create, { body: { descricao: 'Sem Tipo', endereco: { cep: '80010-000', endereco: 'Rua Nova' } } });
		expect(res.statusCode).toBe(201);
		const [status] = gravou(/INSERT INTO publico\.cad_status/);
		expect(status.sql).toContain("'Comercial'");
		expect(status.sql).toContain('MOSTRAR_TIPOENDERECO');
		expect(gravou(/INSERT INTO principal\.crm_concorrente_endereco/)[0].repl.tipo).toBe(99);
		delete CONCORRENTES[99];
	});

	test('alterar: endereço vazio retira o endereço principal e o histórico registra antes e depois', async () => {
		const res = await pedir(concorrente.update, { params: { id: 1 }, body: { endereco: null } });
		expect(res.statusCode).toBe(200);
		expect(gravou(/DELETE FROM principal\.crm_concorrente_endereco WHERE ID_REGISTRO = :e/)[0].repl.e).toBe(7);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			tabela: 'crm_concorrente', acao: 'A', registroId: 1, antes: expect.objectContaining({ cep: '80000-000' }),
		}));
	});

	test('observação em RTF do desktop volta como texto e não é regravada se o usuário não mudou', async () => {
		const lido = await pedir(concorrente.read, { params: { id: 2 } });
		expect(lido.corpo.observacao_rtf).toBe(true);
		expect(lido.corpo.observacao).not.toContain('\\rtf');
		await pedir(concorrente.update, { params: { id: 2 }, body: { observacao: lido.corpo.observacao, telefone: '(41) 1' } });
		const [update] = gravou(/UPDATE principal\.crm_concorrente SET/);
		expect(update.sql).not.toContain('OBSERVACAO');
		expect(update.repl.TEL_COMERCIAL).toBe('(41) 1');
	});

	test('alterar concorrente que não existe: 404', async () => {
		const res = await pedir(concorrente.update, { params: { id: 555 }, body: { descricao: 'X' } });
		expect(res.statusCode).toBe(404);
	});
});

describe('concorrentes: exclusão', () => {
	test('tudo ou nada: com um em oportunidade, nenhum é excluído (409 com o vínculo)', async () => {
		emUso.mockImplementation(async (usos, { codigo }) => (codigo === 1 ? ['2 oportunidade(s)'] : []));
		const res = await pedir(concorrente.delete, { params: { id: '1,2' } });
		expect(res.statusCode).toBe(409);
		expect(res.corpo.erros).toEqual(['1 - Concorrente Exemplo: 2 oportunidade(s)']);
		expect(mockGravacoes).toHaveLength(0);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('sem uso: exclui e registra a exclusão de cada um', async () => {
		const res = await pedir(concorrente.delete, { params: { id: '1,2' } });
		expect(res.statusCode).toBe(200);
		expect(gravou(/DELETE FROM principal\.crm_concorrente WHERE ID_CONCORRENTE IN \(1,2\)/)).toHaveLength(1);
		expect(auditoria.registrar).toHaveBeenCalledTimes(2);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ acao: 'E', registroId: 1 }));
	});
});

describe('concorrentes da oportunidade', () => {
	test('lista com a diferença para o total e a menor proposta', async () => {
		const res = await pedir(oportunidade.listar, { params: { id: 6 } });
		expect(res.statusCode).toBe(200);
		expect(res.corpo.total_oportunidade).toBe(1000);
		expect(res.corpo.menor_proposta).toBe(900);
		expect(res.corpo.concorrentes[0]).toMatchObject({ concorrente: 1, valor_proposta: 900, diferenca: -100 });
		expect(res.corpo.concorrentes[1].diferenca).toBeNull();
	});

	test('oportunidade de empresa não liberada (ou inexistente): 404 ao ler e ao gravar, consulta com a filial', async () => {
		expect((await pedir(oportunidade.listar, { params: { id: 9 } })).statusCode).toBe(404);
		expect((await pedir(oportunidade.gravar, { params: { id: 9 }, body: { concorrentes: [] } })).statusCode).toBe(404);
		expect(filiais.condicao).toHaveBeenCalledWith(expect.anything(), 'est.LIG_ID_EMPRESA');
		expect(mockGravacoes).toHaveLength(0);
	});

	test('sem a 190.03: 403 com o caminho e nada gravado', async () => {
		negar('190.03');
		const res = await pedir(oportunidade.gravar, { params: { id: 6 }, body: { concorrentes: [] } });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('190.03');
		expect(mockGravacoes).toHaveLength(0);
	});

	test('422 com repetido, valor negativo e concorrente que não existe, tudo de uma vez', async () => {
		const res = await pedir(oportunidade.gravar, {
			params: { id: 6 }, body: { concorrentes: [{ concorrente: 1 }, { concorrente: 1, valor_proposta: -5 }, { concorrente: 404 }] },
		});
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual([
			'Linha 2: o concorrente 1 já está na lista.', 'Linha 2: o valor da proposta não pode ser negativo.', 'O concorrente 404 não existe.',
		]);
		expect(mockGravacoes).toHaveLength(0);
	});

	test('grava a lista inteira: altera o valor de quem fica, retira quem saiu e registra no histórico da oportunidade', async () => {
		// A leitura depois de gravar já traz a lista nova
		let leituras = 0;
		mockRotas.unshift([/FROM principal\.crm_oportunidade_concorrencia oc/, () => (leituras++ === 0
			? [{ concorrente: 1, descricao: 'Concorrente Exemplo', valor_proposta: 900 }, { concorrente: 2, descricao: 'Outro Concorrente', valor_proposta: 0 }]
			: [{ concorrente: 1, descricao: 'Concorrente Exemplo', valor_proposta: 950.5 }])]);
		const res = await pedir(oportunidade.gravar, { params: { id: 6 }, body: { concorrentes: [{ concorrente: 1, valor_proposta: 950.5 }] } });
		expect(res.statusCode).toBe(200);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			tabela: 'crm_oportunidade', acao: 'A', registroId: 6,
			antes: { concorrentes: 'Concorrente Exemplo (R$ 900,00); Outro Concorrente' },
			depois: { concorrentes: 'Concorrente Exemplo (R$ 950,50)' },
		}));
		expect(gravou(/UPDATE principal\.crm_oportunidade_concorrencia SET VALOR_PROPOSTA/)[0].repl).toEqual({ valor: 950.5, id: 11 });
		expect(gravou(/DELETE FROM principal\.crm_oportunidade_concorrencia WHERE ID_REGISTRO IN \(12\)/)).toHaveLength(1);
		expect(gravou(/INSERT INTO principal\.crm_oportunidade_concorrencia/)).toHaveLength(0);
	});

	test('concorrente novo na lista é incluído com o valor da proposta', async () => {
		linhasOportunidade = [];
		await pedir(oportunidade.gravar, { params: { id: 6 }, body: { concorrentes: [{ concorrente: 2, valor_proposta: '1200' }] } });
		const [insert] = gravou(/INSERT INTO principal\.crm_oportunidade_concorrencia/);
		expect(insert.repl).toEqual({ op: 6, concorrente: 2, valor: 1200 });
	});
});
