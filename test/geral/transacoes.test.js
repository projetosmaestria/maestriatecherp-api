/*
 * Cadastros > Transações (controllers/geral/transacoes.js, services/geral/transacao_duplicar.js e
 * controllers/geral/transacoes_filtros.js), sem banco: "Duplicar transação" (403 sem 035.02, 404 de empresa não
 * liberada, 422 no nome, cópia na mesma empresa com o código seguinte, relações de CFOP e grupos de serviço, auditoria),
 * empresa não liberada na leitura, alteração e exclusão (404), exclusão em uso (409, nada excluído), filtro avançado
 * inválido (422), contagem e catálogos de colunas e campos.
 * Rodar: npx jest test/geral/transacoes.test.js
 */

jest.mock('../../databases/sq_principal', () => ({
	transaction: jest.fn(async (fn) => fn('trx')),
	query: jest.fn(async () => []),
	escape: (v) => `'${String(v).replace(/'/g, "''")}'`,
}));
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(async () => []), escape: (v) => `'${v}'` }));
jest.mock('../../models/geral/transacoes', () => ({
	findOne: jest.fn(), findAll: jest.fn(async () => []), count: jest.fn(async () => 0), update: jest.fn(async () => [1]),
}));
jest.mock('../../models/auxiliares/transacao_vendedor', () => ({ findAll: jest.fn(async () => []) }));
jest.mock('../../models/geral/series', () => ({ findAll: jest.fn(async () => []) }));
jest.mock('../../models/geral/regra_cfop', () => ({ findOne: jest.fn() }));
jest.mock('../../models/financeiro/plano_financeiro', () => ({ findOne: jest.fn() }));
jest.mock('../../models/compra/setor', () => ({ findOne: jest.fn() }));
jest.mock('../../models/financeiro/centro_custo', () => ({ findOne: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste',
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => [1]),
	liberada: jest.fn(async (req, filial) => Number(filial) === 1),
	condicao: jest.fn(async () => ''),
	where: jest.fn(async () => ({})),
}));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const principal = require('../../databases/sq_principal');
const Transacao = require('../../models/geral/transacoes');
const controller = require('../../controllers/geral/transacoes');
const filtros = require('../../controllers/geral/transacoes_filtros');
const duplicacao = require('../../services/geral/transacao_duplicar');

const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (j) => { res.corpo = j; return res; };
	res.send = (j) => { res.corpo = j; return res; };
	return res;
};
const pedir = async (fn, req = {}) => {
	const res = resposta();
	await fn({ userId: 3, query: {}, params: {}, body: {}, headers: {}, ...req }, res);
	return res;
};
const registro = (extra = {}) => {
	const r = { id: 7, filial: 1, codigo: 12, nome: 'Venda de mercadoria', natureza: 'Venda', tipo: 'V', ent_sai: 'S', cli_for: 'C', ativa: 'S', ...extra };
	r.get = () => ({ ...r, get: undefined, update: undefined, destroy: undefined });
	r.update = jest.fn(async (dados) => Object.assign(r, dados));
	r.destroy = jest.fn(async () => {});
	r.dataValues = r;
	return r;
};

// Banco simulado do serviço de duplicação: original 7 (filial 1, código 12), maior código da filial 30
function bancoDuplicacao() {
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		if (/FROM transacoes WHERE ID = :id/.test(sql) && /^SELECT/.test(sql.trim())) return [{ id: 7, filial: 1, codigo: 12 }];
		if (/MAX\(CODIGO\)/.test(sql)) return [{ proximo: 31 }];
		if (/information_schema\.COLUMNS/.test(sql)) return ['ID', 'FILIAL', 'CODIGO', 'NOME', 'CFOP01', 'SINCRONIZADO', 'IMPORTACAO_ID', 'TIPO_PESSOA'].map((coluna) => ({ coluna }));
		if (/^INSERT INTO transacoes /.test(sql.trim())) return [99, 1];
		if (/INSERT INTO relacao_cfop_transacao/.test(sql)) return [0, 3];
		if (/FROM transacoes_grupos_servico/.test(sql) && /^SELECT/.test(sql.trim())) return [{ grupo: 8, item: 1 }, { grupo: 3, item: 4 }];
		if (/INSERT INTO transacoes_grupos_servico/.test(sql)) return [0, 2];
		if (/COUNT\(\*\) qtd/.test(sql)) return [{ qtd: 0 }];
		return [];
	});
}

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockImplementation(async () => true);
	Transacao.findOne.mockImplementation(async ({ where }) => (where.id === 99 ? registro({ id: 99, codigo: 31 }) : registro()));
	Transacao.findAll.mockResolvedValue([registro()]);
	principal.query.mockResolvedValue([{ qtd: 0 }]);
});

describe('Duplicar transação', () => {
	test('sem a permissão Novo (035.02): 403 com o caminho, nada gravado nem auditado', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '035.02');
		const res = await pedir(controller.duplicar, { params: { id: 7 } });
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/035 - Transações/);
		expect(principal.query).not.toHaveBeenCalled();
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('transação de empresa não liberada ao usuário: 404', async () => {
		Transacao.findOne.mockResolvedValue(registro({ filial: 2 }));
		const res = await pedir(controller.duplicar, { params: { id: 7 } });
		expect(res.statusCode).toBe(404);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('nome vazio ou com mais de 50 caracteres: 422', async () => {
		let res = await pedir(controller.duplicar, { params: { id: 7 }, body: { nome: '   ' } });
		expect(res.statusCode).toBe(422);
		res = await pedir(controller.duplicar, { params: { id: 7 }, body: { nome: 'x'.repeat(51) } });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toMatch(/50 caracteres/);
	});

	test('cria a cópia na mesma empresa com o código seguinte, copia CFOPs e grupos e registra a auditoria', async () => {
		bancoDuplicacao();
		const res = await pedir(controller.duplicar, { params: { id: 7 }, body: { nome: 'Venda (cópia)' } });
		expect(res.statusCode).toBe(200);
		expect(res.corpo).toMatchObject({ id: 99, codigo: 31, filial: 1, relacoes_cfop: 3, grupos_servico: 2 });

		const insert = principal.query.mock.calls.find(([sql]) => /^INSERT INTO transacoes /.test(sql.trim()));
		expect(insert[0]).toMatch(/`CODIGO`, `FILIAL`, `NOME`, `CFOP01`, `TIPO_PESSOA`/);
		expect(insert[0]).not.toMatch(/SINCRONIZADO|IMPORTACAO_ID|`ID`/);
		expect(insert[1].replacements).toEqual({ codigo: 31, id: 7 });
		const nome = principal.query.mock.calls.find(([sql]) => /UPDATE transacoes SET NOME/.test(sql));
		expect(nome[1].replacements).toEqual({ nome: 'Venda (cópia)', id: 99 });
		const cfops = principal.query.mock.calls.find(([sql]) => /INSERT INTO relacao_cfop_transacao/.test(sql));
		expect(cfops[1].replacements).toEqual({ filial: 1, origem: 12, codigo: 31 });
		// Cópia limpa: sem repetidos e sem relações sem regra (origem 0); grupos sem repetir, item renumerado 1..n
		expect(cfops[0]).toMatch(/SELECT DISTINCT/);
		expect(cfops[0]).toMatch(/CFOP_ORIGEM > 0/);
		const grupos = principal.query.mock.calls.find(([sql]) => /INSERT INTO transacoes_grupos_servico/.test(sql));
		expect(grupos[0]).toMatch(/\(:codigo, :filial, 1, :g0\), \(:codigo, :filial, 2, :g1\)/);
		expect(grupos[1].replacements).toMatchObject({ g0: 8, g1: 3, codigo: 31, filial: 1 });
		// Tudo na mesma transação de banco
		expect(principal.transaction).toHaveBeenCalledTimes(1);
		expect(insert[1].transaction).toBe('trx');

		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'transacoes', acao: 'I', registroId: 99 }));
	});

	test('sem nome no corpo a cópia mantém o nome da original (como o desktop)', async () => {
		bancoDuplicacao();
		const res = await pedir(controller.duplicar, { params: { id: 7 } });
		expect(res.statusCode).toBe(200);
		const nome = principal.query.mock.calls.find(([sql]) => /UPDATE transacoes SET NOME/.test(sql));
		expect(nome[1].replacements.nome).toBe('Venda de mercadoria');
	});

	test('serviço: original inexistente devolve null sem gravar', async () => {
		principal.query.mockResolvedValue([]);
		expect(await duplicacao.duplicar(5, { transaction: 'trx' })).toBeNull();
		expect(principal.query.mock.calls.some(([sql]) => /INSERT/.test(sql))).toBe(false);
	});
});

describe('Empresa não liberada e exclusão', () => {
	test('ler, alterar e excluir transação de empresa não liberada: 404', async () => {
		Transacao.findOne.mockResolvedValue(registro({ filial: 2 }));
		Transacao.findAll.mockResolvedValue([registro({ filial: 2 })]);
		expect((await pedir(controller.read, { params: { id: 7 } })).statusCode).toBe(404);
		expect((await pedir(controller.update, { params: { id: 7 }, body: { nome: 'X' } })).statusCode).toBe(404);
		expect((await pedir(controller.delete, { params: { id: '7' } })).statusCode).toBe(404);
		expect((await pedir(controller.resumo, { params: { id: 7 } })).statusCode).toBe(404);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('excluir transação em uso: 409 dizendo o que usa e nada é excluído', async () => {
		const t = registro();
		Transacao.findAll.mockResolvedValue([t]);
		principal.query.mockImplementation(async (sql) => (/cad_nf/.test(sql) ? [{ qtd: 4 }] : [{ qtd: 0 }]));
		const res = await pedir(controller.delete, { params: { id: '7' } });
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toMatch(/notas fiscais \(4\)/);
		expect(t.destroy).not.toHaveBeenCalled();
	});
});

describe('Listagem', () => {
	test('filtro avançado com campo fora do catálogo: 422', async () => {
		const avancado = JSON.stringify({ op: 'E', itens: [{ campo: 'senha', operador: 'igual', valor: 1 }] });
		const res = await pedir(controller.index, { query: { avancado } });
		expect(res.statusCode).toBe(422);
	});

	test('somente_total devolve só a contagem', async () => {
		Transacao.count.mockResolvedValue(5);
		const res = await pedir(controller.index, { query: { somente_total: '1' } });
		expect(res.corpo).toEqual({ total: 5 });
		expect(Transacao.findAll).not.toHaveBeenCalled();
	});

	test('colunas escolhidas entram como col_<chave> e a linha traz o nome da empresa', async () => {
		principal.query.mockImplementation(async (sql) => (/FROM teste_principal\.empresas/.test(sql) ? [{ codigo: 1, nome: 'Matriz' }] : [{ e: 'F' }]));
		const res = await pedir(controller.index, { query: { colunas: 'nome,notas,setor', limit: '25' } });
		const opcoes = Transacao.findAll.mock.calls[0][0];
		expect(opcoes.attributes.include.map((a) => a[1])).toEqual(['col_notas', 'col_setor']);
		expect(res.corpo.data[0].empresa_nome).toBe('Matriz');
	});

	test('catálogos: campos e colunas com as mesmas chaves principais e a coluna Transação fixa', () => {
		const colunas = filtros.colunas();
		const campos = filtros.campos();
		expect(colunas.nome.fixa).toBe(true);
		for (const chave of ['notas', 'pedidos', 'vendedores', 'gerar_bi', 'setor', 'plano_contas', 'centro_custo']) {
			expect(campos[chave]).toBeDefined();
			expect(colunas[chave]).toBeDefined();
		}
	});
});
