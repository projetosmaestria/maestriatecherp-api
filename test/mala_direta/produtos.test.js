/*
 * Mala direta de produtos (TForm_EtiqProdutos do desktop, permissão 023): filtros, SQL com parâmetros, preço com o
 * índice, cópias, listagem do cadastro e dos documentos, tabela de preços (017.36), linha avulsa e as etiquetas da
 * origem PRODUTO (catálogo, valores, geração por linha). Sem banco (dados fictícios).
 * Rodar: npx jest test/mala_direta/produtos.test.js
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(), transaction: jest.fn((f) => f({})) }));
jest.mock('../../databases/sq_xlog', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `x_${n}`, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', chave: () => 'x', porEmpresa: (f) => { const v = f(); return () => v; } }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => [1]), liberada: jest.fn(async (req, f) => Number(f) === 1), condicao: jest.fn(async (req, coluna) => ` AND ${coluna} IN (1)`) }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => String(v).replace(/^h/, ''), verificarCodificarPk: (v) => `h${v}` }));
jest.mock('../../models/vendas/colaborador', () => ({ findOne: jest.fn(async () => ({ apelido: 'Teste' })) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/parametros_cliente', () => ({ colunasExistentes: jest.fn(async () => []) }));
jest.mock('../../services/etiquetas/modelos', () => ({ ler: jest.fn(), padraoDaOrigem: jest.fn(), agora: () => '2026-12-21 10:00:00' }));
jest.mock('../../controllers/compra/planilha_estoque', () => ({
	setoresLiberados: jest.fn(async () => [
		{ codigo: 5, nome: 'Loja', filial: 1, empresa: 'Matriz', compoe_atual: true, ativo: true },
		{ codigo: 6, nome: 'Depósito', filial: 1, empresa: 'Matriz', compoe_atual: false, ativo: true },
	]),
	tabelasDoUsuario: jest.fn(async () => ({ padrao: 1, tabelas: [{ codigo: 1, descricao: 'Varejo' }, { codigo: 2, descricao: 'Atacado' }] })),
}));
jest.mock('../../services/compras/setor', () => ({ getEstoqueReal: jest.fn(async () => 4.6) }));

const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const regras = require('../../services/mala_direta/produtos/regras');
const consulta = require('../../services/mala_direta/produtos/consulta');
const controller = require('../../controllers/mala_direta/produtos');
const variaveis = require('../../services/etiquetas/variaveis');
const layoutSvc = require('../../services/etiquetas/layout');
const dados = require('../../services/etiquetas/dados');
const modelos = require('../../services/etiquetas/modelos');
const geracao = require('../../services/etiquetas/geracao');
const etiquetasCtrl = require('../../controllers/geral/etiquetas');
const setorSvc = require('../../services/compras/setor');
const { MODELOS } = require('../../services/etiquetas/modelos_sistema');

const EMPRESA = { FILIAL: 1, E_RAZAO: 'Comercial Exemplo Ltda', E_FANTASIA: 'Exemplo Materiais', E_CIDADE: 'Maringá', E_UF: 'PR', E_DEC_UNIT: 3, E_DEC_QTDE: 2 };
// Cadastro fictício
const PRODUTOS = {
	1043: { CODIGO: 1043, DESCRICAO: 'Cimento CP II 50 kg ', DESCR_REDUZ: 'Cimento 50kg', NUM_FABRICANTE: '7891234567895', NUM_ORIGINAL: 'REF-220', OUTRO_COD: '', APLICACAO: '', INDEXADO: 'N', ATIVO: 'S', CONTR_LOTE_SERIE: 'S', VOLUMES: 1, CUSTO_MEDIO: 27.1, ULT_CUSTO: 28.3, GRUPO_NOME: 'Cimentos', SUBGRUPO_NOME: 'Comum', MARCA_NOME: 'Votoran', NCM: '2523.29.10', GRADE: '' },
	2048: { CODIGO: 2048, DESCRICAO: 'Tinta acrílica 18 L', DESCR_REDUZ: '', NUM_FABRICANTE: '', NUM_ORIGINAL: '', OUTRO_COD: 'X-77', APLICACAO: '', INDEXADO: 'S', ATIVO: 'S', CONTR_LOTE_SERIE: 'N', VOLUMES: null, CUSTO_MEDIO: 100, ULT_CUSTO: 110, GRUPO_NOME: 'Tintas', SUBGRUPO_NOME: '', MARCA_NOME: '', NCM: '', GRADE: '12/Tintas' },
};
const UNIDADES = [
	{ CODIGO: 1, PRODUTO: 1043, SIGLA: 'SC', CODIGO_BARRAS: '', FRACIONAVEL: 'N', BASE: 1 },
	{ CODIGO: 2, PRODUTO: 1043, SIGLA: 'PLT', CODIGO_BARRAS: '17891234567892', FRACIONAVEL: 'N', BASE: 0 },
	{ CODIGO: 3, PRODUTO: 2048, SIGLA: 'GL', CODIGO_BARRAS: '', FRACIONAVEL: 'N', BASE: 1 },
];
const PRECOS = [
	{ PRODUTO: 1043, TABELA: 1, REFERENCIA: 0, PRECO: 41.5, PROMOCAO: 37.9, VALIDADE: '2099-12-31', PRECO_MINIMO: 35 },
	{ PRODUTO: 1043, TABELA: 2, REFERENCIA: 0, PRECO: 38, PROMOCAO: 0, VALIDADE: '', PRECO_MINIMO: 0 },
	{ PRODUTO: 2048, TABELA: 1, REFERENCIA: 0, PRECO: 100, PROMOCAO: 90, VALIDADE: '2020-01-01', PRECO_MINIMO: 0 },
];

/** Banco fictício: responde pelas tabelas da consulta. `extra(sql, r)` responde antes (cadastro, documentos). */
function banco(extra = () => undefined) {
	principal.query.mockImplementation(async (sql, o = {}) => {
		const r = o.replacements || {};
		const e = extra(sql, r);
		if (e !== undefined) return e;
		if (sql.includes('.parametros')) return [{ INDICE: 2 }];
		if (sql.includes('.cad_vend')) return [{ SETOR: 5 }];
		if (sql.includes('.empresas E')) return [EMPRESA];
		if (sql.includes('LEFT JOIN x_publico.cad_pgru G')) return (r.produtos || []).map((p) => PRODUTOS[p]).filter(Boolean);
		if (sql.includes('FROM x_publico.unid_prod U')) return UNIDADES.filter((u) => (r.produtos || []).includes(u.PRODUTO));
		if (sql.includes('prod_tabprecos PT')) return PRECOS.filter((p) => r.produtos.includes(p.PRODUTO) && r.tabelas.includes(p.TABELA));
		if (sql.includes('FROM x_publico.lotes_series WHERE CODIGO IN')) return [{ CODIGO: 70, PRODUTO: 1043, LOTE: 'L2611', SERIE: '', VALIDADE: '2027-06-30', FABRICACAO: '' }];
		if (sql.includes('FROM x_publico.tab_precos')) return [{ CODIGO: 1, DESCRICAO: 'Varejo' }, { CODIGO: 2, DESCRICAO: 'Atacado' }];
		if (sql.includes('LOCAL_PRODUTO FROM x_principal.prod_setor PS')) return [{ PRODUTO: 1043, LOCAL_PRODUTO: 'Corredor 3' }];
		return [];
	});
}
const sqls = () => principal.query.mock.calls.map((c) => ({ sql: c[0], r: (c[1] || {}).replacements || {} }));

function resposta() {
	const r = { statusCode: 200, headers: {} };
	r.status = jest.fn((c) => { r.statusCode = c; return r; });
	r.json = jest.fn((b) => { r.body = b; return r; });
	r.set = jest.fn((k, v) => { r.headers[k] = v; return r; });
	r.send = jest.fn((b) => { r.body = b; return r; });
	return r;
}

const req = { userId: 3, headers: {} };
beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockResolvedValue(true);
	banco();
});

describe('filtros da tela', () => {
	test('padrões como o desktop: cadastro, todos, uma cópia por produto, por descrição', () => {
		expect(regras.filtros({})).toMatchObject({ origem: 'CADASTRO', situacao: 'TODOS', indexado: 'TODOS', copias: 'FIXO', copias_fixo: 1, ordem: 'DESCRICAO', documento: 0 });
		expect(regras.filtros({ origem: 'pedido', documento: 'h4471' }, (v) => String(v).replace(/^h/, ''))).toMatchObject({ origem: 'PEDIDO', documento: 4471, copias: 'QUANTIDADE_ITEM' });
	});
	test('problemas saem juntos, com os valores aceitos', () => {
		expect(() => regras.filtros({ origem: 'NOTA', ordem: 'PRECO' })).toThrow('Origem inválida: use CADASTRO, ORCAMENTO, PEDIDO, FATURAMENTO, LOTE_MONTAGEM; Ordem inválida: use DESCRICAO, CODIGO, LOCAL');
		expect(() => regras.filtros({ origem: 'FATURAMENTO' })).toThrow('Informe o número do faturamento');
		expect(() => regras.filtros({ subgrupo: 4 })).toThrow('Escolha o grupo do subgrupo');
		expect(() => regras.filtros({ copias: 'ESTOQUE_REAL' })).toThrow('Escolha o setor para as cópias pelo estoque real');
		expect(() => regras.filtros({ copias: 'FIXO', copias_fixo: 1000 })).toThrow('Número de cópias entre 1 e 999');
	});
	test('cópias pelo estoque só no cadastro; pela quantidade do item só nos documentos', () => {
		expect(() => regras.filtros({ origem: 'PEDIDO', documento: 1, copias: 'ESTOQUE_ATUAL' })).toThrow('não valem para pedido: use QUANTIDADE_ITEM, FIXO');
		expect(() => regras.filtros({ copias: 'QUANTIDADE_ITEM' })).toThrow('use FIXO, ESTOQUE_ATUAL, ESTOQUE_GERAL, ESTOQUE_REAL');
	});
});

describe('condições SQL e cálculos', () => {
	test('cadastro com parâmetros; número da busca também no código; subgrupo com o grupo', () => {
		const { sql, replacements } = regras.condicoesCadastro(regras.filtros({ texto: "cimento 1043 '", grupo: 3, subgrupo: 4, marca: 7, grade: 9, situacao: 'N', indexado: 'S' }));
		expect(sql).toContain('P.DESCRICAO LIKE :t0 OR P.NUM_FABRICANTE LIKE :t0');
		expect(sql).toContain('OR P.CODIGO = :c1');
		expect(sql).not.toContain('P.CODIGO = :c0');
		expect(sql).toContain('P.GRUPO = :grupo');
		expect(sql).toContain('P.SUBGRUPO = :subgrupo');
		expect(sql).toContain("IFNULL(P.ATIVO, '') <> 'S'");
		expect(replacements).toMatchObject({ t0: '%cimento%', c1: 1043, t2: "%'%", grupo: 3, subgrupo: 4, marca: 7, grade: 9, indexado: 'S' });
	});
	test('índice só nos indexados; preço vigente pela validade da promoção', () => {
		expect(regras.indexar(10, 'S', 1.5)).toBe(15);
		expect(regras.indexar(10, 'N', 1.5)).toBe(10);
		expect(regras.indexar(10, 'S', 0)).toBe(10);
		expect(regras.precoVigente({ preco: 41.5, promocao: 37.9, validade: '2026-12-31' }, '2026-12-21')).toBe(37.9);
		expect(regras.precoVigente({ preco: 41.5, promocao: 37.9, validade: '2026-12-20' }, '2026-12-21')).toBe(41.5);
		expect(regras.precoVigente({ preco: 41.5, promocao: 37.9, validade: '' }, '2026-12-21')).toBe(37.9);
		expect(regras.precoVigente({ preco: 41.5, promocao: 0 }, '2026-12-21')).toBe(41.5);
	});
	test('cópias: estoque arredondado, quantidade do item, fixo; nunca negativas nem acima de 999', () => {
		expect(regras.copiasDaLinha('ESTOQUE_ATUAL', { estoque: 3.6 })).toBe(4);
		expect(regras.copiasDaLinha('ESTOQUE_GERAL', { estoque: -2 })).toBe(0);
		expect(regras.copiasDaLinha('QUANTIDADE_ITEM', { quantidade: 2.4 })).toBe(2);
		expect(regras.copiasDaLinha('FIXO', { fixo: 5 })).toBe(5);
		expect(regras.copiasDaLinha('ESTOQUE_ATUAL', { estoque: 5000 })).toBe(999);
	});
	test('registro da geração: códigos decodificados, limites e documento só de origem conhecida', () => {
		const dec = (v) => String(v).replace(/^h/, '');
		expect(regras.registroDaGeracao({ id: 'h1043', copias: 2000, quantidade: '2,5', dados_adicionais: 'x'.repeat(300), unidade: 'plt', lote: 'h70', documento: { origem: 'pedido', id: 'h4471', item: 2 } }, dec))
			.toEqual({ produto: 1043, copias: 999, quantidade: 2.5, dados_adicionais: 'x'.repeat(200), tabela: 0, unidade: 'PLT', lote: 70, referencia: 0, documento: { origem: 'PEDIDO', id: 4471, item: 2 } });
		expect(regras.registroDaGeracao({ id: 1, documento: { origem: 'CAIXA', id: 1 } })).toMatchObject({ copias: 1, quantidade: 1, documento: null });
	});
});

describe('tabela de preços e setor', () => {
	const ctx = (pode) => ({ tabelas: { padrao: 1, tabelas: [{ codigo: 1 }, { codigo: 2 }] }, podeTrocarTabela: pode, setores: [{ codigo: 5 }], setorPadrao: 5 });
	test('a padrão sem permissão; outra exige a 017.36; tabela não liberada é recusada', () => {
		expect(consulta.tabelaLivre(ctx(false), 0)).toBe(1);
		expect(consulta.tabelaLivre(ctx(true), 2)).toBe(2);
		expect(() => consulta.tabelaLivre(ctx(false), 2)).toThrow(expect.objectContaining({ status: 403, detalhes: { permissao: '017.36' } }));
		expect(() => consulta.tabelaLivre(ctx(true), 9)).toThrow('A tabela de preços 9 não está liberada para você.');
	});
	test('setor do local: o escolhido (liberado) ou o do colaborador', () => {
		expect(consulta.setorDoLocal(ctx(true), 0)).toBe(5);
		expect(() => consulta.setorDoLocal(ctx(true), 8)).toThrow(expect.objectContaining({ status: 403 }));
	});
	test('preço da referência quando a tabela tem; senão o do produto', () => {
		const lista = [{ REFERENCIA: 0, PRECO: 10 }, { REFERENCIA: 4, PRECO: 12 }];
		expect(consulta.precoDaLinha(lista, 4).PRECO).toBe(12);
		expect(consulta.precoDaLinha(lista, 9).PRECO).toBe(10);
		expect(consulta.precoDaLinha([], 0)).toBeNull();
	});
});

describe('listagem', () => {
	test('cadastro: estoque atual dos setores que compõem o atual; sem estoque fica de fora; índice nos indexados', async () => {
		banco((sql) => (sql.includes('SELECT P.CODIGO, (SELECT SUM(') ? [{ CODIGO: 1043, ESTOQUE: 3.4 }, { CODIGO: 2048, ESTOQUE: 1 }, { CODIGO: 3000, ESTOQUE: 0 }] : undefined));
		const r = await consulta.listar(req, regras.filtros({ copias: 'ESTOQUE_ATUAL' }));
		expect(r.data.map((l) => [l.codigo, l.copias, l.preco, l.unidade, l.local])).toEqual([[1043, 3, 41.5, 'SC', 'Corredor 3'], [2048, 1, 200, 'GL', '']]);
		expect(r.data[1]).toMatchObject({ promocao: 180, preco_vigente: 200, tabela: 1, tabela_nome: 'Varejo', grade: '12/Tintas', controla_lote: 'N' });
		expect(r.avisos).toEqual(['1 produto ficou de fora por ter zero cópias (sem estoque).']);
		const estoque = sqls().find((x) => x.sql.includes('SELECT P.CODIGO, (SELECT SUM('));
		expect(estoque.r.setores_estoque).toEqual([5]);
		expect(estoque.sql).toContain("US.PADR_SAI = 'S'");
		expect(r.setor).toBe(5);
	});
	test('estoque geral: todos os setores liberados; com setor escolhido, só ele', async () => {
		await consulta.listar(req, regras.filtros({ copias: 'ESTOQUE_GERAL' }));
		expect(sqls().find((x) => x.sql.includes('SUM(')).r.setores_estoque).toEqual([5, 6]);
		jest.clearAllMocks();
		banco();
		await consulta.listar(req, regras.filtros({ copias: 'ESTOQUE_GERAL', setor: 6 }));
		expect(sqls().find((x) => x.sql.includes('SUM(')).r.setores_estoque).toEqual([6]);
	});
	test('estoque real: no setor escolhido, até 300 produtos', async () => {
		banco((sql) => (sql.startsWith('SELECT P.CODIGO FROM') ? [{ CODIGO: 1043 }] : undefined));
		const r = await consulta.listar(req, regras.filtros({ copias: 'ESTOQUE_REAL', setor: 6 }));
		expect(setorSvc.getEstoqueReal).toHaveBeenCalledWith(1043, 6, 1, 'S');
		expect(r.data[0]).toMatchObject({ copias: 5, estoque: 4.6 });
		banco((sql) => (sql.startsWith('SELECT P.CODIGO FROM') ? Array.from({ length: 301 }, (_, i) => ({ CODIGO: i + 1 })) : undefined));
		await expect(consulta.listar(req, regras.filtros({ copias: 'ESTOQUE_REAL', setor: 6 }))).rejects.toThrow('até 300 por vez');
	});
	test('outra tabela sem a 017.36: 403', async () => {
		helper.verificarPermissao.mockImplementation(async (p) => p !== '017.36');
		await expect(consulta.listar(req, regras.filtros({ tabela: 2 }))).rejects.toMatchObject({ status: 403 });
	});
	test('pedido: confere a situação e traz os itens com a tabela do item e a quantidade', async () => {
		banco((sql) => {
			if (sql.includes('FROM x_principal.cad_orca O LEFT JOIN')) return [{ CODIGO: 4471, SITUACAO: 'AP', CLIENTE: 1024, NOME: 'Construtora Horizonte' }];
			if (sql.includes('FROM x_principal.pro_orca PO')) return [{ DOC: 4471, ITEM: 1, PRODUTO: 1043, QUANTIDADE: 2.5, UNIDADE: 'plt', TABELA: 2, REFERENCIA: 0, COMPLEMENTO: 'Paletizado', NUMERO: 4471, PEDIDO: 4471, CLI_CODIGO: 1024, CLI_NOME: 'Construtora Horizonte' }];
			return undefined;
		});
		helper.verificarPermissao.mockImplementation(async (p) => p !== '017.36');
		const r = await consulta.listar(req, regras.filtros({ origem: 'PEDIDO', documento: 4471 }));
		expect(r.resumo).toBe('Pedido 4471 · cliente 1024 - Construtora Horizonte');
		expect(r.data).toEqual([expect.objectContaining({ codigo: 1043, quantidade: 2.5, copias: 3, unidade: 'PLT', tabela: 2, preco: 38, complemento: 'Paletizado', documento: { origem: 'PEDIDO', id: 4471, item: 1, numero: 4471 } })]);
		const itens = sqls().find((x) => x.sql.includes('pro_orca PO'));
		expect(itens.sql).toContain('AND O.FILIAL IN (1)');
		banco((sql) => (sql.includes('FROM x_principal.cad_orca O LEFT JOIN') ? [{ CODIGO: 4471, SITUACAO: 'FI' }] : undefined));
		await expect(consulta.listar(req, regras.filtros({ origem: 'ORCAMENTO', documento: 4471 }))).rejects.toThrow('Orçamento 4471 está faturado: aqui entram só orçamentos em aberto, reaberto.');
	});
	test('nota de entrada é recusada; documento de outra empresa: 404', async () => {
		banco((sql) => (sql.includes('FROM x_principal.cad_nf N\n') ? [{ CODIGO: 9, ENT_SAI: 'E' }] : undefined));
		await expect(consulta.listar(req, regras.filtros({ origem: 'FATURAMENTO', documento: 9 }))).rejects.toThrow('nota de entrada');
		banco();
		await expect(consulta.listar(req, regras.filtros({ origem: 'PEDIDO', documento: 9 }))).rejects.toMatchObject({ status: 404 });
	});
	test('controller: códigos codificados para a geração; sem a 023.01, 403 com o caminho', async () => {
		banco((sql) => (sql.startsWith('SELECT P.CODIGO FROM') ? [{ CODIGO: 1043 }] : undefined));
		const res = resposta();
		await controller.listar({ ...req, query: {} }, res);
		expect(res.body.data[0]).toMatchObject({ id: 'h1043', codigo: 1043, documento: null });
		helper.verificarPermissao.mockResolvedValue(false);
		const negado = resposta();
		await controller.listar({ ...req, query: {} }, negado);
		expect(negado.statusCode).toBe(403);
		expect(negado.body.message).toContain('023 - Produtos');
	});
	test('linha avulsa: unidade e série/lote do produto; lote de outro produto é recusado', async () => {
		const l = await consulta.linhaAvulsa(req, regras.registroDaGeracao({ id: 1043, unidade: 'PLT', lote: 70, copias: 4 }), 0);
		expect(l).toMatchObject({ codigo: 1043, unidade: 'PLT', copias: 4, lote: { id: 70, texto: 'L2611' }, local: 'Corredor 3' });
		await expect(consulta.linhaAvulsa(req, regras.registroDaGeracao({ id: 2048, lote: 70 }), 0)).rejects.toThrow('A série/lote escolhida não é deste produto.');
	});
});

describe('etiquetas da origem PRODUTO', () => {
	const pronto = () => {
		const m = MODELOS.find((x) => x.chave === 'PRODUTO_PIMACO_6180');
		const { dados: d, problemas } = layoutSvc.validarModelo({ nome: m.nome, origem: m.origem, unidade: m.unidade, gabarito: m.gabarito, layout: m.layout });
		expect(problemas).toEqual([]);
		return { ...d, id: 11, chave_sistema: m.chave, sistema: 'S', ativo: 'S', ajuste_x: 0, ajuste_y: 0, volumes_produto: 'N', filial: null };
	};

	test('catálogo: produto, linha da tela, documento de origem, custos com 009.11 e os códigos do desktop', () => {
		expect(variaveis.ORIGENS.PRODUTO).toEqual({ rotulo: 'Produto (mala direta)', unidades: ['DOCUMENTO'] });
		const mapa = variaveis.MAPA.PRODUTO;
		expect(mapa['produto.preco'].desktop).toBe('A18 / A6');
		expect(mapa['produto.custo_medio'].permissao).toBe('009.11');
		expect(Object.keys(mapa)).toEqual(expect.arrayContaining(['linha.serie_lote', 'linha.dados_adicionais', 'documento.cliente', 'produto.preco_12x', 'empresa.razao_social', 'geral.copia']));
		expect(variaveis.variavel('PRODUTO', 'cliente.nome')).toBeUndefined();
	});
	test('valores: preço com 2 a 3 casas, vazios em branco, custos só com permissão, lote e documento', () => {
		const l = { produto: PRODUTOS[1043], unidade: UNIDADES[1], registro: { quantidade: 2.5, copias: 2, dados_adicionais: 'Oferta' }, tabela: { descricao: 'Varejo' }, local: 'Corredor 3',
			lote: { LOTE: 'L2611', SERIE: 'S1', VALIDADE: '2027-06-30', FABRICACAO: '' }, referencia: null, doc: { ORIGEM: 'PEDIDO', NUMERO: 4471, PEDIDO: 4471, ITEM: 2, CLI_NOME: 'Horizonte', COMPLEMENTO: '' } };
		const v = dados.valoresProduto(l, { preco: 41.5, promocao: 0, validade: '2027-01-01', minimo: 0, vigente: 41.5, custo_medio: 27.1, ultimo_custo: 1.865 }, EMPRESA, false);
		expect(v).toMatchObject({ 'produto.descricao': 'Cimento CP II 50 kg', 'produto.preco': '41,50', 'produto.promocao': '', 'produto.validade_promocao': '', 'produto.preco_minimo': '', 'produto.preco_2x': '20,75', 'produto.custo_medio': '', 'produto.codigo_barras_unidade': '17891234567892', 'produto.unidade': 'PLT', 'linha.quantidade': '2,50', 'linha.serie_lote': 'L2611 / S1', 'linha.validade_lote': '30/06/2027', 'documento.tipo': 'Pedido', 'documento.item': '2', 'documento.lote_montagem': '', 'empresa.fantasia': 'Exemplo Materiais' });
		expect(dados.valoresProduto(l, { preco: 0, promocao: 0, minimo: 0, vigente: 0, custo_medio: 0, ultimo_custo: 1.865 }, EMPRESA, true)).toMatchObject({ 'produto.preco': '', 'produto.preco_3x': '', 'produto.ultimo_custo': '1,865' });
		expect(dados.valoresProduto({ ...l, doc: null }, { preco: 1 }, EMPRESA)).toMatchObject({ 'documento.tipo': 'Cadastro', 'documento.numero': '' });
	});
	test('gera por linha: o mesmo produto em duas linhas, cópias de cada uma; histórico com o código do produto', async () => {
		modelos.ler.mockResolvedValue(pronto());
		const xlog = require('../../databases/sq_xlog');
		const r = await geracao.gerar(req, {
			modelo_id: 11, origem: 'PRODUTO', setor: 5,
			registros: [{ id: 'h1043', copias: 2, unidade: 'SC' }, { id: 'h1043', copias: 1, unidade: 'PLT', lote: 'h70', dados_adicionais: 'Lote novo' }, { id: 'h2048', copias: 0 }],
		});
		expect(r.total).toBe(3);
		expect(r.por_documento).toEqual({ 1: 2, 2: 1, 3: 0 });
		expect(r.buffer.slice(0, 5).toString()).toBe('%PDF-');
		const [, opcoes] = xlog.query.mock.calls[0];
		expect(opcoes.replacements.slice(8, 9)).toEqual([1043]);
	});
	test('linha de documento: tabela, unidade e referência vêm do item (não da tela); item que sumiu = linha não encontrada', async () => {
		modelos.ler.mockResolvedValue(pronto());
		helper.verificarPermissao.mockImplementation(async (p) => p !== '017.36');
		banco((sql) => (sql.includes('FROM x_principal.pro_orca PO') ? [{ DOC: 4471, ITEM: 1, PRODUTO: 1043, QUANTIDADE: 1, UNIDADE: 'SC', TABELA: 2, REFERENCIA: 0, NUMERO: 4471 }] : undefined));
		const doc = { origem: 'PEDIDO', id: 'h4471', item: 1 };
		const r = await geracao.gerar(req, { modelo_id: 11, origem: 'PRODUTO', registros: [{ id: 1043, tabela: 1, documento: doc }], simular: true });
		expect(r.total).toBe(1);
		const precos = sqls().find((x) => x.sql.includes('prod_tabprecos PT'));
		expect(precos.r.tabelas).toEqual([2]);
		await expect(geracao.gerar(req, { modelo_id: 11, origem: 'PRODUTO', registros: [{ id: 1043 }, { id: 1043, documento: { ...doc, item: 9 } }] }, { registrarEmissao: false }))
			.rejects.toMatchObject({ status: 404, message: 'Produto da linha não encontrado (ou de empresa não liberada para você): 2.' });
	});
	test('linha sem documento com outra tabela: a geração também exige a 017.36', async () => {
		modelos.ler.mockResolvedValue(pronto());
		helper.verificarPermissao.mockImplementation(async (p) => p !== '017.36');
		await expect(geracao.gerar(req, { modelo_id: 11, origem: 'PRODUTO', registros: [{ id: 1043, tabela: 2 }] })).rejects.toMatchObject({ status: 403 });
	});
	test('registros por linha: o id pode repetir e cada um ganha a linha', () => {
		expect(geracao.registrosDoCorpo({ registros: [{ id: 'h1' }, { id: 'h1' }] }, { porLinha: true })).toEqual([{ id: 1, linha: 1 }, { id: 1, linha: 2 }]);
		expect(geracao.registrosDoCorpo({ registros: [{ id: 'h1' }, { id: 'h1' }] })).toEqual([{ id: 1 }]);
		expect(geracao.maxDocumentos('PRODUTO')).toBe(2000);
	});
	test('POST /etiquetas/gerar com a origem PRODUTO exige a 023.01', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const res = resposta();
		await etiquetasCtrl.gerar({ userId: 3, headers: {}, body: { origem: 'PRODUTO', registros: [{ id: 1 }] } }, res);
		expect(res.statusCode).toBe(403);
		expect(res.body.permissoes).toEqual(['023.01']);
		expect(res.body.message).toContain('023 - Produtos');
	});
});
