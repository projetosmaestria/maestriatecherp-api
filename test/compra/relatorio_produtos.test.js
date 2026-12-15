/*
 * Testes do Relatório de produtos (services/estoque/relatorio_produtos.js e controllers/compra/relatorio_produtos.js),
 * sem banco: filtros do desktop no WHERE, campos e custos (009.11), índice dos indexados, agrupamento, seções por
 * produto, limites de exportação, períodos de clientes/fornecedores, permissão 009.05 e setores não liberados.
 * Rodar: npx jest test/compra/relatorio_produtos
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'dp', banco: (sufixo) => `dp_${sufixo}`, config: () => '0', porEmpresa: (criar) => { const v = criar(); return () => v; } }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => '') }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), ehSupervisor: (s) => s === 'S' }));
jest.mock('../../controllers/compra/planilha_estoque_filtros', () => ({
	listas: jest.fn(async () => ({ grupo: [{ valor: 1, texto: 'Baterias' }], subgrupo: [], marca: [], categoria: [], tipo_produto: [{ valor: 8, texto: 'Produto para revenda' }] })),
	rotulos: jest.fn(async () => ({ id1: 'Referência', id2: 'Outro código', marca: 'Marca' })),
}));
jest.mock('../../controllers/compra/planilha_estoque', () => ({
	setoresLiberados: jest.fn(), tabelasDoUsuario: jest.fn(), casasDecimais: jest.fn(async () => ({ quantidade: 3, unitario: 2 })),
}));

const db = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const planilha = require('../../controllers/compra/planilha_estoque');
const servico = require('../../services/estoque/relatorio_produtos');
const controller = require('../../controllers/compra/relatorio_produtos');

const filtros = (extra = {}) => ({ ...controller.lerFiltros({}), ...extra });
const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
};
const permissoes = (mapa) => helper.verificarPermissao.mockImplementation(async (codigo) => mapa[codigo] !== false);

/** Banco falso: responde pela forma do SQL. */
function banco({ produtos = [], total = produtos.length, grupos = null, extras = {} } = {}) {
	db.query.mockImplementation(async (sql) => {
		if (/COUNT\(\*\) total/.test(sql)) return [{ total }];
		if (/COUNT\(\*\) produtos/.test(sql)) return grupos || [];
		if (/INDICE indice/.test(sql)) return [{ indice: 1.5 }];
		if (/FROM dp_publico\.cad_prod P/.test(sql)) return produtos;
		for (const [chave, linhas] of Object.entries(extras)) if (sql.includes(chave)) return linhas;
		return [];
	});
}

const produto = (codigo, extra = {}) => ({
	codigo, barras: '789', id1: 'REF', id2: '', descricao: `PRODUTO ${codigo}`, descricao_reduzida: '', indexado: 'N', local: 'A1',
	unidade: 'UN', estoque: '12.5000000', ult_fornecedor: 9, ult_fornecedor_nome: 'FORNECEDOR', ult_compra: '2026-11-03', grupo: 1,
	grupo_nome_cad: 'BATERIAS', subgrupo: 0, subgrupo_nome: null, garantia: 12, peso: 1.2, lote_serie: 'N', curva: 'A', ativo: 'S',
	class_fiscal: 5, ncm: '85071010', ex: '', class_fiscal_descricao: 'ACUMULADORES', estoque_min: 2, marca: 3, marca_nome: 'MARCA',
	aplicacao: '', categoria: 0, categoria_nome: null, custo_medio: 100, ult_custo: 90, ...extra,
});

beforeEach(() => {
	jest.clearAllMocks();
	permissoes({});
	filiais.condicao.mockResolvedValue('');
	planilha.setoresLiberados.mockResolvedValue([
		{ codigo: 1, nome: 'Loja', filial: 1, empresa: 'Matriz', compoe_atual: true, ativo: true },
		{ codigo: 2, nome: 'Depósito', filial: 1, empresa: 'Matriz', compoe_atual: true, ativo: true },
		{ codigo: 3, nome: 'Assistência', filial: 1, empresa: 'Matriz', compoe_atual: false, ativo: true },
	]);
	planilha.tabelasDoUsuario.mockResolvedValue({ padrao: 4, tabelas: [{ codigo: 4, descricao: 'Varejo' }] });
});

describe('leitura dos filtros', () => {
	test('padrões do desktop: ativos, todos os tipos, ordem por descrição, sem agrupar', () => {
		const f = controller.lerFiltros({});
		expect(f).toMatchObject({ situacao: 'ativos', indexado: 'todos', site: 'todos', fotos: 'todos', observacoes: 'todos', ordem: 'descricao', agrupar: 'nenhum', data: 'cadastro', tipos: [] });
		expect(Object.values(f.exibir).every((v) => v === false)).toBe(true);
	});

	test('valores inválidos voltam ao padrão; listas, NCM e datas são limpos', () => {
		const f = controller.lerFiltros({
			situacao: 'x', ordem: 'preco', agrupar: 'cor', canal: 'nada', grupo: '2,a,2,-1', subgrupo: '1:2,x', ncm: '8507.10',
			data_de: '2026-02-30', data_ate: '2026-03-01', tipos: '0,8,99', lancamento: 's',
		});
		expect(f).toMatchObject({ situacao: 'ativos', ordem: 'descricao', agrupar: 'nenhum', canal: '', grupo: [2], subgrupo: ['1:2'], ncm: '850710', data_de: '', data_ate: '2026-03-01', tipos: [0, 8], lancamento: true });
	});

	test('os 12 tipos marcados valem como "todos" (sem condição)', () => {
		expect(controller.lerFiltros({ tipos: '0,1,2,3,4,5,6,7,8,9,10,11' }).tipos).toEqual([]);
	});

	test('paginação: limite de 500 e -1 para exportar tudo', () => {
		expect(controller.lerPaginacao({})).toEqual({ limit: 50, offset: 0 });
		expect(controller.lerPaginacao({ limit: '9999', offset: '100' })).toEqual({ limit: 500, offset: 100 });
		expect(controller.lerPaginacao({ limit: '-1', offset: '100' })).toEqual({ limit: -1, offset: 0 });
	});

	test('conferência: faixas invertidas e período de clientes/fornecedores obrigatório e de até 2 anos', () => {
		expect(controller.conferirFiltros(filtros({ codigo_de: 10, codigo_ate: 5 }))).toMatch(/código inicial/);
		const clientes = (de, ate) => controller.conferirFiltros(controller.lerFiltros({ exibir_clientes: 'S', clientes_de: de, clientes_ate: ate }));
		expect(clientes('', '2026-01-31')).toMatch(/Informe o período dos clientes/);
		expect(clientes('2026-02-01', '2026-01-01')).toMatch(/maior que a final/);
		expect(clientes('2023-01-01', '2026-01-01')).toMatch(/no máximo 2 anos/);
		expect(clientes('2025-01-01', '2026-12-31')).toBe('');
		expect(controller.conferirFiltros(controller.lerFiltros({ exibir_fornecedores: 'S' }))).toMatch(/fornecedores/);
	});
});

describe('condições da consulta', () => {
	test('cada filtro do desktop vira uma condição com parâmetro', () => {
		const { where, params } = servico.montarCondicoes(filtros({
			codigo_de: 10, codigo_ate: 20, grupo: [1], subgrupo: ['1:2'], marca: [3], categoria: [4], fornecedor: [9], tipos: [8], ncm: '8507',
			situacao: 'inativos', indexado: 'sim', site: 'nao', observacoes: 'sim', fotos: 'nao', data: 'recadastro', data_de: '2026-01-01', data_ate: '2026-06-30',
		}), [1, 2], '2026-12-15');
		[
			'P.CODIGO >= :codigo_de', 'P.CODIGO <= :codigo_ate', 'P.GRUPO IN (:grupo)', '(P.GRUPO = :sg_g0 AND P.SUBGRUPO = :sg_s0)',
			'P.MARCA IN (:marca)', 'P.CATEGORIA IN (:categoria)', 'P.ULT_FORNECEDOR IN (:fornecedor)', 'P.TIPO IN (:tipos)', 'CL.NCM LIKE :ncm',
			"IFNULL(P.ATIVO, '') <> 'S'", "P.INDEXADO = 'S'", "IFNULL(P.DESTACAR, '') <> 'S'", "IFNULL(P.OBSERVACOES1, '') <> ''",
			'NOT EXISTS (SELECT 1 FROM dp_publico.fotos_prod F', 'P.DATA_RECAD >= :data_de', 'P.DATA_RECAD <= :data_ate',
		].forEach((trecho) => expect(where).toContain(trecho));
		expect(params).toMatchObject({ codigo_de: 10, grupo: [1], sg_g0: 1, sg_s0: 2, ncm: '8507%', tipos: [8] });
		// Sem setor escolhido nem local: produtos sem registro nos setores também saem (como o LEFT JOIN do desktop)
		expect(where).not.toContain('prod_setor PSF');
	});

	test('lançamento, promoção na tabela padrão e setor/local escolhidos', () => {
		const { where, params } = servico.montarCondicoes(filtros({
			lancamento: true, lancamento_de: '2026-01-01', promocao: true, tabela: 4, setores: [2], local: 'A1',
		}), [2], '2026-12-15');
		expect(where).toContain("P.DATA_LANCAMENTO > '1899-12-30'");
		expect(where).toContain('P.DATA_LANCAMENTO >= :lancamento_de');
		expect(where).toMatch(/PT\.PROMOCAO > 0 AND \(PT\.VALID_PROM IS NULL OR PT\.VALID_PROM <= '1899-12-30' OR PT\.VALID_PROM >= :hoje\)/);
		expect(where).toContain('TRIM(PSF.LOCAL_PRODUTO) = :local');
		expect(params).toMatchObject({ tabela: 4, hoje: '2026-12-15', local: 'A1', setores: [2] });
	});

	test('integração: tabela de ids, coluna da unidade base (Mercos) e "não integrados"', () => {
		expect(servico.montarCondicoes(filtros({ canal: 'tray' }), [1]).where).toContain('EXISTS (SELECT 1 FROM dp_publico.produto_tray_ids X WHERE X.PRODUTO_ID = P.CODIGO)');
		expect(servico.montarCondicoes(filtros({ canal: 'xkey_marketplace', nao_integrados: true }), [1]).where).toContain('NOT EXISTS (SELECT 1 FROM dp_publico.produto_plug4market_anuncio');
		expect(servico.montarCondicoes(filtros({ canal: 'mercos' }), [1]).where).toMatch(/unid_prod UM WHERE UM\.PRODUTO = P\.CODIGO AND UM\.MERCOS_ID > 0/);
		expect(servico.montarCondicoes(filtros({ canal: 'wapstore' }), [1]).where).toContain('IFNULL(P.WAPSTORE_ID, 0) > 0');
	});

	test('texto: escapa curingas e, se for número, procura também o código', () => {
		const { where, params } = servico.montarCondicoes(filtros({ texto: '50%' }), [1]);
		expect(params.texto).toBe('%50\\%%');
		expect(where).not.toContain(':textoCodigo');
		expect(servico.montarCondicoes(filtros({ texto: '232' }), [1]).params.textoCodigo).toBe(232);
	});

	test('ordenação: agrupamento primeiro e depois a ordem escolhida', () => {
		expect(servico.ordenacao(filtros({ ordem: 'codigo' }))).toBe('P.CODIGO');
		expect(servico.ordenacao(filtros({ ordem: 'local', agrupar: 'marca' }))).toMatch(/^TRIM\(MA\.DESCRICAO\) IS NULL, TRIM\(MA\.DESCRICAO\), P\.MARCA, local_ordem/);
	});
});

describe('linhas', () => {
	test('custo médio de indexado × índice; datas vazias do Delphi viram nulas', () => {
		const l = servico.montarLinha(produto(1, { indexado: 'S', ult_compra: '1899-12-30' }), { custos: true, indice: 1.5 });
		expect(l).toMatchObject({ codigo: 1, indexado: true, custo_medio: 150, ult_custo: 90, estoque: 12.5, ult_compra: null, ativo: true, lote_serie: false });
	});

	test('sem custos: os valores de custo não saem na linha', () => {
		const l = servico.montarLinha(produto(1));
		expect(l).not.toHaveProperty('custo_medio');
		expect(l).not.toHaveProperty('ult_custo');
	});

	test('seções: uma consulta por seção e a última nota/compra separadas em data, série e número', async () => {
		banco({
			extras: {
				'com_prod C': [{ produto: 1, subproduto: 7, id1: 'X', descricao: 'TAMPA', unidade: 'PC', quantidade: 2 }],
				'NF.CODIGO_CLI_FOR cliente': [{ produto: 1, cliente: 50, nome: 'CLIENTE TESTE', quantidade: 3, unitario: 10, total: 28.5, ultima: '2026-11-20|000000000099|CE|123' }],
				'CN.CODIGO_CLI_FOR fornecedor': [{ produto: 2, fornecedor: 9, nome: 'FORNECEDOR TESTE', telefone: '(44) 3000-0000', fax: '(  )     -', compras: 4, ultima: '2026-10-02|000000000088|21.26' }],
			},
		});
		const linhas = [servico.montarLinha(produto(1)), servico.montarLinha(produto(2))];
		const exibir = { setores: false, composicao: true, servicos: false, associados: false, clientes: true, fornecedores: true };
		const r = await servico.anexarSecoes(linhas, exibir, { setores: [1], clientesPeriodo: { de: '2026-01-01', ate: '2026-12-31' }, fornecedoresPeriodo: { de: '2026-01-01', ate: '2026-12-31' }, condFilial: ' AND __NF__.FILIAL IN (1)' });
		expect(r[0].composicao).toEqual([{ codigo: 7, id1: 'X', descricao: 'TAMPA', unidade: 'PC', quantidade: 2 }]);
		expect(r[0].clientes[0]).toMatchObject({ codigo: 50, ultima_venda: '2026-11-20', serie: 'CE', nota: 123, total: 28.5 });
		expect(r[1].fornecedores[0]).toMatchObject({ codigo: 9, ultimo_valor: 21.26, ultima_compra: '2026-10-02', telefone: '(44) 3000-0000', fax: '' });
		expect(r[0]).not.toHaveProperty('servicos');
		const sqlClientes = db.query.mock.calls.map((c) => c[0]).find((s) => s.includes('cliente'));
		expect(sqlClientes).toContain('IGNORE INDEX (TIPO, CANCELADA)');
		expect(sqlClientes).toContain('AND NF.FILIAL IN (1)');
	});

	test('base sem os índices da dica: repete a consulta sem a dica', async () => {
		let tentativas = 0;
		db.query.mockImplementation(async (sql) => {
			if (sql.includes('IGNORE INDEX')) { tentativas += 1; const e = new Error("Key 'TIPO' doesn't exist"); e.original = { errno: 1176 }; throw e; }
			if (sql.includes('NF.CODIGO_CLI_FOR cliente')) return [{ produto: 1, cliente: 50, nome: 'C', quantidade: 1, unitario: 1, total: 1, ultima: '2026-01-02|1|A|1' }];
			return [];
		});
		const r = await servico.anexarSecoes([servico.montarLinha(produto(1))], { clientes: true }, { setores: [1], clientesPeriodo: { de: '2026-01-01', ate: '2026-12-31' } });
		expect(tentativas).toBe(1);
		expect(r[0].clientes).toHaveLength(1);
	});

	test('notas em lotes de produtos', async () => {
		const ler = jest.fn(async (lote) => new Map(lote.map((p) => [p, [{ p }]])));
		const produtos = Array.from({ length: servico.LOTE_NOTAS * 2 + 1 }, (_, i) => i + 1);
		const mapa = await servico.emLotes(produtos, ler);
		expect(ler).toHaveBeenCalledTimes(3);
		expect(mapa.size).toBe(produtos.length);
	});
});

describe('controller', () => {
	test('sem 009.05: 403 com o caminho da permissão', async () => {
		permissoes({ '009.05': false });
		const res = resposta();
		await controller.index({ query: {}, userId: 1 }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao).toBe('009.05');
		expect(db.query).not.toHaveBeenCalled();
	});

	test('lista com custos (009.11), setores que compõem o estoque e índice dos indexados', async () => {
		banco({ produtos: [produto(1, { indexado: 'S' })], total: 1 });
		const res = resposta();
		await controller.index({ query: {}, userId: 1 }, res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.total).toBe(1);
		expect(res.corpo.data[0].custo_medio).toBe(150);
		expect(res.corpo.contexto.setores.map((s) => s.codigo)).toEqual([1, 2]);
		const sqlLista = db.query.mock.calls.find((c) => /FROM dp_publico\.cad_prod P/.test(c[0]) && /LIMIT/.test(c[0]));
		expect(sqlLista[1].replacements.setores).toEqual([1, 2]);
	});

	test('sem 009.11: nem custo médio nem último custo', async () => {
		permissoes({ '009.11': false });
		banco({ produtos: [produto(1)], total: 1 });
		const res = resposta();
		await controller.index({ query: {}, userId: 1 }, res);
		expect(res.corpo.data[0]).not.toHaveProperty('custo_medio');
		expect(res.corpo.contexto.ver_custos).toBe(false);
	});

	test('setor escolhido que não está liberado: 403', async () => {
		const res = resposta();
		await controller.index({ query: { setores: '1,99' }, userId: 1 }, res);
		expect(res.statusCode).toBe(403);
	});

	test('promoção usa a tabela padrão do usuário', async () => {
		banco({ produtos: [], total: 0 });
		const res = resposta();
		await controller.index({ query: { promocao: 'S' }, userId: 1 }, res);
		expect(res.corpo.contexto.tabela_promocao).toBe(4);
		expect(db.query.mock.calls[0][1].replacements.tabela).toBe(4);
	});

	test('agrupamento: subtotais com o nome do grupo (vazio vira "Sem ...")', async () => {
		banco({ produtos: [produto(1, { grupo_chave: 1, grupo_nome: 'BATERIAS' })], grupos: [{ chave: 1, nome: 'BATERIAS', produtos: 4 }, { chave: 0, nome: null, produtos: 2 }] });
		const res = resposta();
		await controller.index({ query: { agrupar: 'grupo' }, userId: 1 }, res);
		expect(res.corpo.total).toBe(6);
		expect(res.corpo.subtotais).toEqual([{ chave: 1, nome: 'BATERIAS', produtos: 4 }, { chave: 0, nome: 'Sem grupo', produtos: 2 }]);
		expect(res.corpo.data[0].agrupamento).toEqual({ chave: 1, nome: 'BATERIAS' });
	});

	test('exportação acima do limite: 400 antes de ler os produtos (limite menor com seções)', async () => {
		banco({ total: 25000 });
		let res = resposta();
		await controller.index({ query: { limit: '-1' }, userId: 1 }, res);
		expect(res.statusCode).toBe(400);
		expect(res.corpo.message).toMatch(/limite é 20\.000/);
		banco({ total: 3500 });
		res = resposta();
		await controller.index({ query: { limit: '-1', exibir_composicao: 'S' }, userId: 1 }, res);
		expect(res.statusCode).toBe(400);
		expect(res.corpo.message).toMatch(/com as seções escolhidas o limite é 3\.000/);
		expect(db.query.mock.calls.some((c) => /LIMIT|ORDER BY P\./.test(c[0]) && /cad_prod P/.test(c[0]) && !/COUNT/.test(c[0]))).toBe(false);
	});

	test('filtro inválido: 400 com a mensagem', async () => {
		const res = resposta();
		await controller.index({ query: { exibir_clientes: 'S' }, userId: 1 }, res);
		expect(res.statusCode).toBe(400);
		expect(res.corpo.message).toMatch(/período dos clientes/);
	});

	test('opções: campos de custo só com 009.11, canais e locais', async () => {
		permissoes({ '009.11': false });
		db.query.mockImplementation(async (sql) => {
			if (/information_schema\.TABLES/.test(sql)) return [{ t: 'produto_tray_ids' }, { t: 'produto_magento_ids' }];
			if (/information_schema\.COLUMNS/.test(sql)) return [{ t: 'unid_prod', c: 'MERCOS_ID' }];
			if (/FROM dp_publico\.produto_tray_ids LIMIT 1/.test(sql)) return [{ 1: 1 }];
			if (/MERCOS_ID > 0 LIMIT 1/.test(sql)) return [{ 1: 1 }];
			if (/DISTINCT TRIM\(LOCAL_PRODUTO\)/.test(sql)) return [{ local: 'A1' }, { local: 'B2' }];
			return [];
		});
		const res = resposta();
		await controller.opcoes({ query: {}, userId: 1 }, res);
		expect(res.statusCode).toBe(200);
		const chaves = res.corpo.campos.map((c) => c.chave);
		expect(chaves).toHaveLength(24);
		expect(chaves).not.toContain('custo_medio');
		expect(res.corpo.campos.find((c) => c.chave === 'id1').rotulo).toBe('Referência');
		expect(res.corpo.canais).toEqual([{ valor: 'tray', texto: 'Tray' }, { valor: 'mercos', texto: 'Mercos' }]);
		expect(res.corpo.locais).toEqual(['A1', 'B2']);
		expect(res.corpo.permissoes.custos).toBe(false);
	});

	test('o catálogo tem os 26 campos do desktop na mesma ordem', () => {
		const c = controller.campos();
		expect(c).toHaveLength(26);
		expect(c[0].chave).toBe('codigo');
		expect(c[4]).toMatchObject({ chave: 'descricao', fixo: true });
		expect(c[25].chave).toBe('aplicacao');
	});
});
