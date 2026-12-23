/*
 * Testes da tela do estoque de abertura da CBS: filtros da listagem, formato dos itens, conferência em lote e respostas HTTP.
 * Sem banco, com dados inventados. Rodar: npx jest test/sped_contribuicoes/estoque_abertura_tela
 */
process.env.MULTI_EMPRESA = 'N';
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn() }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn() }));
jest.mock('../../services/fiscal/dfe/banco', () => ({ consultar: jest.fn(), executar: jest.fn(), inserir: jest.fn(), emTransacao: jest.fn() }));
jest.mock('../../services/sped_contribuicoes/consulta', () => ({ ...jest.requireActual('../../services/sped_contribuicoes/consulta'), pessoasJuridicas: jest.fn() }));
jest.mock('../../services/sped_contribuicoes/cadastro', () => ({ ...jest.requireActual('../../services/sped_contribuicoes/cadastro'), raizLiberada: jest.fn() }));

const b = require('../../services/fiscal/dfe/banco');
const helper = require('../../utils/helper.util');
const cadastro = require('../../services/sped_contribuicoes/cadastro');
const estoque = require('../../services/sped_contribuicoes/estoque_abertura');
const consulta = require('../../services/sped_contribuicoes/estoque_abertura/consulta');
const filtros = require('../../controllers/contabil/sped_estoque_abertura_filtros');
const controller = require('../../controllers/contabil/sped_estoque_abertura');

const linha = { codigo: '5', filial: '33', empresa: ' Autopeças ', produto: '9', produto_nome: 'Pneu', origem_compra: 'MERCADO_INTERNO', ncm: '40111000', tipo_produto: '8', quantidade: '2.0000000', custo: '10', custo_insumos: null, valor_estoque: '20.00', valor_base: '20.00', credito: '1.85',
	descricao_estoque: 'VEICULOS_AUTOPECAS_PNEUS', motivo: null, situacao: 'SUGERIDO', compras: JSON.stringify([{ numero: 71, data: '2026-10-06', fornecedor: 4, motivo: 'PESSOA_FISICA' }]) };
const chamar = async (acao, req = {}) => {
	const res = { codigo: 200, status(c) { this.codigo = c; return this; }, json(d) { this.dados = d; return this; } };
	await controller[acao]({ userId: 1, query: {}, params: {}, body: {}, ...req }, res);
	return res;
};
let sqls;

beforeEach(() => {
	jest.restoreAllMocks();
	sqls = [];
	helper.verificarPermissao.mockResolvedValue(true);
	cadastro.raizLiberada.mockResolvedValue({ raiz: '22444666', matriz: 33, filiais: [33, 34] });
	b.consultar.mockImplementation(async (sql, repl) => {
		sqls.push({ sql, repl });
		if (/FROM \S+\.sped_contrib_estoque WHERE/.test(sql)) return [{ ID: 7 }];
		if (/COUNT\(\*\) total/.test(sql)) return [{ total: 1, estoque: '20.00', base: '20.00', credito: '1.85' }];
		if (/cad_forn/.test(sql)) return [{ codigo: 4, nome: 'Fornecedor Exemplo' }];
		return [linha];
	});
});

describe('listagem', () => {
	const daLista = () => sqls.find((s) => /ORDER BY/.test(s.sql));

	test('formata o item e soma os totais', async () => {
		const r = await consulta.listarItens({}, { filial: 33 });
		expect(r).toMatchObject({ total: 1, totais: { estoque: 20, base: 20, credito: 1.85 } });
		expect(r.data[0]).toMatchObject({ codigo: 5, quantidade: 2, custo_insumos: null, empresa: '33 - Autopeças', tipo_nome: 'Produto para revenda', situacao_nome: 'Sugerido', descricao_nome: '6 - ST ou monofásico: veículos, autopeças, pneus e câmaras', notas: '71 (06/10/2026)' });
	});

	test('sem cálculo gravado devolve vazio', async () => {
		b.consultar.mockResolvedValue([]);
		expect(await consulta.listarItens({}, { filial: 33 })).toEqual({ total: 0, totais: { estoque: 0, base: 0, credito: 0 }, data: [] });
	});

	test.each([
		[{ situacao: 'CONFERIR' }, 'i.SITUACAO = :situacao', { situacao: 'CONFERIR' }],
		[{ descricao_estoque: 'CIGARROS' }, 'i.DESCRICAO_ESTOQUE = :descricao', { descricao: 'CIGARROS' }],
		[{ descricao_estoque: 'FORA' }, 'i.DESCRICAO_ESTOQUE IS NULL', {}],
		[{ com_direito: 'N' }, 'i.VALOR_BASE = 0', {}],
		[{ empresa: 34 }, 'i.FILIAL = :empresa', { empresa: 34 }],
		[{ texto: '4011.10' }, 'i.NCM LIKE :ncm', { ncm: '401110%', codigo: 0 }],
	])('filtro %j', async (q, sql, repl) => {
		await consulta.listarItens({}, { filial: 33, ...q });
		expect(daLista().sql).toContain(sql);
		expect(daLista().repl).toMatchObject({ id: 7, ...repl });
	});

	test('valor fora da lista não entra no SQL', async () => {
		await consulta.listarItens({}, { filial: 33, situacao: "X' OR 1=1", com_direito: 'Z', descricao_estoque: 'NADA', ordem: '[{"campo":"ID; DROP","ordem":"asc"}]' });
		expect(daLista().sql).not.toMatch(/OR 1=1|DROP|NADA/);
		expect(daLista().repl).toEqual({ id: 7 });
	});

	test('memória traz o fornecedor e o motivo de cada nota', async () => {
		const r = await consulta.listarItens({}, { filial: 33, memoria: '1' });
		expect(r.data[0].compras[0]).toMatchObject({ fornecedor_nome: 'Fornecedor Exemplo', motivo_nome: 'Comprado de pessoa física' });
	});

	test('toda coluna que ordena tem a ordenação no serviço', async () => {
		for (const [chave, c] of Object.entries(filtros.colunas()).filter(([, x]) => x.ordem)) {
			sqls = [];
			await consulta.listarItens({}, { filial: 33, ordem: JSON.stringify([{ campo: c.ordem, ordem: 'desc' }]) });
			expect([chave, / DESC/i.test(daLista().sql.split('ORDER BY')[1])]).toEqual([chave, true]);
		}
	});

	test('todo atalho usa campo do catálogo', () => {
		const campos = filtros.campos();
		for (const a of filtros.ATALHOS) for (const i of a.definicao.itens) expect(campos[i.campo]).toBeDefined();
	});
});

test('opções sem a empresa: diz quais CNPJs já foram calculados', async () => {
	require('../../services/sped_contribuicoes/consulta').pessoasJuridicas.mockResolvedValue([{ raiz: '11222333' }, { raiz: '22444666' }]);
	b.consultar.mockResolvedValue([{ raiz: '22444666' }]);
	const r = await consulta.opcoes({}, {});
	expect(r.pessoas.map((p) => p.calculado)).toEqual([false, true]);
	expect(r.regimes.find((x) => x.valor === 'NAO_CUMULATIVO').descricoes).toHaveLength(4);
	expect(r).not.toHaveProperty('estoque');
});

describe('item', () => {
	test('confere se o CNPJ do item é liberado', async () => {
		b.consultar.mockImplementation(async (sql) => (/JOIN \S+\.sped_contrib_estoque c/.test(sql) ? [{ filial: 33, estoque: 7, situacao: 'FECHADO' }] : [linha]));
		expect(await consulta.lerItem({}, 5)).toMatchObject({ codigo: 5, estoque_fechado: true, acabado: false });
		cadastro.raizLiberada.mockRejectedValue(new cadastro.ErroSpedContrib('nao_encontrado', 'Empresa não encontrada.'));
		await expect(consulta.lerItem({}, 5)).rejects.toMatchObject({ tipo: 'nao_encontrado' });
	});
});

describe('respostas HTTP', () => {
	test('sem a permissão, 403 em todas as rotas', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		for (const acao of Object.keys(controller)) expect([acao, (await chamar(acao)).codigo]).toEqual([acao, 403]);
		expect(b.consultar).not.toHaveBeenCalled();
	});

	test.each([['invalido', 422], ['nao_encontrado', 404], ['em_uso', 409]])('erro %s responde %i com a mensagem', async (tipo, codigo) => {
		jest.spyOn(estoque, 'fechar').mockRejectedValue(new cadastro.ErroSpedContrib(tipo, 'Motivo'));
		expect(await chamar('fechar', { body: { filial: 33 } })).toMatchObject({ codigo, dados: { message: 'Motivo' } });
	});

	test('erro inesperado responde 500 sem o detalhe', async () => {
		jest.spyOn(console, 'error').mockImplementation(() => {});
		jest.spyOn(estoque, 'reabrir').mockRejectedValue(new Error('segredo'));
		const r = await chamar('reabrir', { body: { filial: 33 } });
		expect(r.codigo).toBe(500);
		expect(JSON.stringify(r.dados)).not.toContain('segredo');
	});

	test('conferir pelos filtros usa os itens filtrados do CNPJ do corpo', async () => {
		const conferir = jest.spyOn(estoque, 'conferirItens').mockResolvedValue({ alterados: 1 });
		const r = await chamar('conferir', { body: { filial: 33, codigos: [99], filtros: { filial: 1, situacao: 'CONFERIR' }, mudanca: { com_direito: 'S' } } });
		expect(cadastro.raizLiberada.mock.calls.pop()[1]).toBe(33);
		expect(conferir).toHaveBeenCalledWith(expect.anything(), 33, [5], { com_direito: 'S' });
		expect(r.dados.message).toBe('1 item conferido.');
	});

	test('calcular avisa quando as devoluções precisam ser somadas de novo', async () => {
		const calcular = jest.spyOn(estoque, 'calcular').mockResolvedValue({ mantidos: 0, refazer_devolucoes: true, resumo: { itens: 2, conferir: 1 } });
		expect((await chamar('calcular', { body: { filial: 33 } })).dados.message).toContain('some de novo');
		calcular.mockResolvedValue({ mantidos: 2, refazer_devolucoes: false, resumo: { itens: 2, conferir: 0 } });
		expect((await chamar('calcular', { body: { filial: 33 } })).dados.message).toBe('Cálculo pronto: 2 itens, 0 para conferir. 2 itens conferidos foram mantidos.');
	});
});
