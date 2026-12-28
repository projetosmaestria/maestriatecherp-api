/*
 * Malas diretas de faturamentos (112), grades (018), veículos (318), pedidos (322) e séries/lotes (349): filtros, SQL com
 * parâmetros, listagem, linha avulsa, permissão de cada rota e as etiquetas das origens novas. Sem banco (dados fictícios).
 * Rodar: npx jest test/mala_direta/demais_telas.test.js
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
jest.mock('../../services/etiquetas/modelos', () => ({ ler: jest.fn(), padraoDaOrigem: jest.fn(), agora: () => '2026-12-22 10:00:00' }));
jest.mock('../../controllers/compra/planilha_estoque', () => ({
	setoresLiberados: jest.fn(async () => [{ codigo: 5, nome: 'Loja', filial: 1, empresa: 'Matriz', compoe_atual: true, ativo: true }]),
	tabelasDoUsuario: jest.fn(async () => ({ padrao: 1, tabelas: [{ codigo: 1, descricao: 'Varejo' }] })),
	transacoesESeries: jest.fn(async () => ({ transacoes: [{ valor: '1:5', filial: 1, codigo: 5, nome: 'Venda', tipo: 'V' }], series: [{ codigo: 2, filial: 1, nome: '1' }] })),
}));
jest.mock('../../services/compras/setor', () => ({ getEstoqueReal: jest.fn(async () => 0) }));

const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const modelos = require('../../services/etiquetas/modelos');
const variaveis = require('../../services/etiquetas/variaveis');
const layoutSvc = require('../../services/etiquetas/layout');
const dados = require('../../services/etiquetas/dados');
const geracao = require('../../services/etiquetas/geracao');
const etiquetasCtrl = require('../../controllers/geral/etiquetas');
const { MODELOS } = require('../../services/etiquetas/modelos_sistema');
const comum = require('../../services/mala_direta/comum');
const faturamentos = require('../../services/mala_direta/faturamentos');
const regrasFat = require('../../services/mala_direta/faturamentos/regras');
const grades = require('../../services/mala_direta/grades');
const regrasGrades = require('../../services/mala_direta/grades/regras');
const seriesLotes = require('../../services/mala_direta/series_lotes');
const regrasLotes = require('../../services/mala_direta/series_lotes/regras');
const veiculos = require('../../services/mala_direta/veiculos');
const regrasVeic = require('../../services/mala_direta/veiculos/regras');
const pedidos = require('../../services/mala_direta/pedidos');

const CONTROLLERS = {
	faturamentos: { c: require('../../controllers/mala_direta/faturamentos'), permissao: '112.01', item: '112 - Faturamentos', rotas: ['listar', 'opcoes'] },
	grades: { c: require('../../controllers/mala_direta/grades'), permissao: '018.01', item: '018 - Grades', rotas: ['listar', 'opcoes', 'linha'] },
	veiculos: { c: require('../../controllers/mala_direta/veiculos'), permissao: '318.01', item: '318 - Veículos', rotas: ['listar', 'opcoes'] },
	pedidos: { c: require('../../controllers/mala_direta/pedidos'), permissao: '322.01', item: '322 - Pedidos', rotas: ['consultar', 'opcoes'] },
	series_lotes: { c: require('../../controllers/mala_direta/series_lotes'), permissao: '349.01', item: '349 - Série/Lotes', rotas: ['listar', 'opcoes', 'opcoesDoProduto', 'linha'] },
};

const req = { userId: 3, supervisor: 'N', headers: {}, query: {}, params: {} };
const EMPRESA = { FILIAL: 1, E_RAZAO: 'Comercial Exemplo Ltda', E_FANTASIA: 'Exemplo Materiais', E_CIDADE: 'Maringá', E_UF: 'PR', E_DEC_UNIT: 2, E_DEC_QTDE: 2 };
const TABELAS = [{ CODIGO: 1, DESCRICAO: 'Varejo', CONSULTA1: 'N', CONSULTA2: 'N' }, { CODIGO: 2, DESCRICAO: 'Atacado', CONSULTA1: 'S', CONSULTA2: 'N' }];
const GRADE = { CODIGO: 12, DESCRICAO: 'Camiseta básica', DESCR_REDUZ: '', NUM_ORIGINAL: 'CAM-220', LOCAL_PRODUTO: 'P2', INDEXADO: 'S', ATIVO: 'S', CUSTO_MEDIO: 10, ULT_CUSTO: 11, GRUPO_NOME: 'Vestuário', MARCA_NOME: 'Exemplo Wear' };
const PRECOS_GRADE = [{ GRADE: 12, TABELA: 1, PRECO: 50, PROMOCAO: 40, VALIDADE: '2099-12-31' }, { GRADE: 12, TABELA: 2, PRECO: 30, PROMOCAO: 25, VALIDADE: '2020-01-01' }];
const PRODUTO = { CODIGO: 1043, DESCRICAO: 'Furadeira 750 W', NUM_ORIGINAL: 'FU-750', NUM_FABRICANTE: '7891234567895', INDEXADO: 'N', ATIVO: 'S', CONTR_LOTE_SERIE: 'S' };
const LOTE = { CODIGO: 88, PRODUTO: 1043, LOTE: 'L2611', SERIE: 'S000123', VALIDADE: '2027-06-30', FABRICACAO: '2026-12-15', FORNECEDOR: 45, FORNECEDOR_NOME: 'Indústria Exemplo S.A.' };
const VEICULO = { CODIGO: 37, PLACA: 'ABC1D23', ANO: '2024', COMBUSTIVEL: 'DIESEL', MODELO: 'Strada', MARCA: 'Fiat', P_CODIGO: 1024, P_NOME: 'Construtora Horizonte', P_ENDERECO: 'Rua das Acácias', P_NUMERO: '450', P_CIDADE: 'Maringá', P_UF: 'PR', ATIVO: 'S' };

/** Banco fictício: `extra(sql, r)` responde antes; o resto pelas tabelas da consulta. */
function banco(extra = () => undefined) {
	principal.query.mockImplementation(async (sql, o = {}) => {
		const r = o.replacements || {};
		const e = extra(sql, r);
		if (e !== undefined) return e;
		if (sql.includes('.parametros')) return [{ INDICE: 2 }];
		if (sql.includes('.empresas E') && !sql.includes('.cad_orca CO')) return [EMPRESA];
		if (sql.includes('.tab_precos')) return TABELAS;
		if (sql.includes('.grade_tabprecos GP')) return PRECOS_GRADE.filter((p) => r.codigos.includes(p.GRADE) && r.tabelas.includes(p.TABELA));
		if (sql.includes('.grades G') && r.codigos) return r.codigos.includes(12) ? [GRADE] : [];
		if (sql.includes('.lotes_series LS') && r.codigos) return r.codigos.includes(88) ? [LOTE] : [];
		if (sql.includes('.cad_prod P') && r.produtos) return r.produtos.includes(1043) ? [PRODUTO] : [];
		if (sql.includes('.cad_veic V') && r.ids) return r.ids.includes(37) ? [VEICULO] : [];
		return [];
	});
}
const sqls = () => principal.query.mock.calls.map(([sql, o]) => ({ sql, r: (o || {}).replacements || {} }));
const resposta = () => { const r = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, set() {}, send() {} }; return r; };
const pronto = (chave) => {
	const m = MODELOS.find((x) => x.chave === chave);
	const { dados: d, problemas } = layoutSvc.validarModelo({ nome: m.nome, origem: m.origem, unidade: m.unidade, gabarito: m.gabarito, layout: m.layout });
	expect(problemas).toEqual([]);
	return { ...d, id: 11, chave_sistema: m.chave, sistema: 'S', ativo: 'S', ajuste_x: 0, ajuste_y: 0, volumes_produto: 'N', filial: null };
};

beforeEach(() => {
	principal.query.mockReset();
	helper.verificarPermissao.mockReset().mockResolvedValue(true);
	modelos.ler.mockReset();
	banco();
});

describe('peças comuns', () => {
	test('busca por palavras: cada uma em alguma coluna, número também no código, nada no texto do SQL', () => {
		const { where, replacements } = comum.condicaoTexto("abc' 12", ['A.X', 'A.Y'], ['A.CODIGO']);
		expect(where).toEqual(['(A.X LIKE :t0 OR A.Y LIKE :t0)', '(A.X LIKE :t1 OR A.Y LIKE :t1 OR A.CODIGO = :c1)']);
		expect(replacements).toEqual({ t0: "%abc'%", t1: '%12%', c1: 12 });
	});
	test('cópias: número fixo ou a quantidade do item arredondada (no mínimo 1, no máximo 999)', () => {
		expect(comum.copiasDaLinha({ copias: 'FIXO', copias_fixo: 3 }, 50)).toBe(3);
		expect([0, 0.2, 2.5, 5000].map((q) => comum.copiasDaLinha({ copias: 'QUANTIDADE_ITEM' }, q))).toEqual([1, 1, 3, 999]);
	});
	test('listagem cortada no limite avisa', () => {
		const r = comum.limitar(Array(comum.MAX_LISTAGEM + 1).fill({}), 'grades');
		expect([r.linhas.length, r.truncado, r.avisos[0]]).toEqual([5000, true, 'Mais de 5.000 grades: só os primeiros foram listados. Refine os filtros.']);
	});
});

describe('permissão: 403 com o caminho em cada rota', () => {
	const casos = Object.entries(CONTROLLERS).flatMap(([nome, x]) => x.rotas.map((rota) => [nome, rota, x]));
	test.each(casos)('%s.%s', async (nome, rota, { c, permissao, item }) => {
		helper.verificarPermissao.mockResolvedValue(false);
		const res = resposta();
		await c[rota]({ ...req, params: { id: 'h1' } }, res);
		expect(res.statusCode).toBe(403);
		expect(res.body.permissao).toBe(permissao);
		expect(res.body.message).toContain(item);
		expect(helper.verificarPermissao).toHaveBeenCalledWith(permissao, 3);
		expect(principal.query).not.toHaveBeenCalled();
	});
	test.each([['GRADE', '018.01'], ['SERIE_LOTE', '349.01'], ['VEICULO', '318.01']])('POST /etiquetas/gerar com a origem %s exige a %s', async (origem, permissao) => {
		helper.verificarPermissao.mockResolvedValue(false);
		const res = resposta();
		await etiquetasCtrl.gerar({ ...req, body: { origem, registros: [{ id: 1 }] } }, res);
		expect([res.statusCode, res.body.permissoes]).toEqual([403, [permissao]]);
	});
	test('origem desconhecida: a mensagem lista todas', async () => {
		const res = resposta();
		await etiquetasCtrl.gerar({ ...req, body: { origem: 'X', registros: [{ id: 1 }] } }, res);
		expect(res.body.message).toBe('Informe o modelo ou a origem (PEDIDO, CAIXA, FATURAMENTO, ENDERECO, CLIENTE, PRODUTO, GRADE, SERIE_LOTE, VEICULO, ORDEM_SERVICO, RECEBIMENTO, ENTRADA, APONTAMENTO ou ORDEM_PRODUCAO).');
	});
	test('erro inesperado: 500 sem o detalhe', async () => {
		const log = jest.spyOn(console, 'error').mockImplementation(() => {});
		principal.query.mockRejectedValue(new Error('segredo do banco'));
		const res = resposta();
		await CONTROLLERS.veiculos.c.listar(req, res);
		expect([res.statusCode, res.body.message]).toEqual([500, 'Não foi possível listar os veículos agora.']);
		log.mockRestore();
	});
});

describe('faturamentos', () => {
	const cond = (q) => regrasFat.condicoes(faturamentos.filtros(q), { pri: 'p', fin: 'f' });
	test('exige período, expedição ou texto; datas inválidas e invertidas saem juntas', () => {
		expect(() => faturamentos.filtros({})).toThrow('Informe um período');
		expect(() => faturamentos.filtros({ expedicao: 3 })).not.toThrow();
		expect(() => faturamentos.filtros({ emissao_de: '31/02/2026', vencimento_de: '02/01/2026', vencimento_ate: '01/01/2026', transacao: 'x' }))
			.toThrow('Data de emissão inválida: use dd/mm/aaaa; Data de vencimento inicial maior que a final; Transação inválida');
	});
	test('condições com parâmetros; notas canceladas e com erro ficam de fora', () => {
		const { sql, replacements, join } = cond({ emissao_de: '01/12/2026', transacao: '1:5', vendedor: 'h7', serie: 2, danfe_impressa: 'N', etiqueta_marketplace: 'N', etiqueta_correios: 'S' });
		expect(join).toBe('');
		for (const parte of ["N.CANCELADA = 'N'", "N.ERRO_GRAV = 'N'", 'N.DATA_EMISSAO >= :emissao_de', 'N.FILIAL = :transacao_filial AND N.TRANSACAO = :transacao', "IFNULL(N.DANFE_SIMPLIFICADA_IMPRESSA, 'N') = 'N'", 'NOT EXISTS (SELECT 1 FROM p.etiqueta_nf_plug4market']) expect(sql).toContain(parte);
		expect(replacements).toEqual({ emissao_de: '2026-12-01', transacao_filial: 1, transacao: 5, serie: 2 });
	});
	test('localidade diferente nega a cidade e a UF; vencimento entra como JOIN', () => {
		expect(cond({ emissao_de: '2026-12-01', cidade: 'Maringá', estado: 'pr', localidade: 'DIFERENTE' }).sql).toMatch(/NOT \(IFNULL\(IF\(N\.CLI_FOR = 'F'.+= :cidade AND .+= :estado\)/);
		const v = cond({ vencimento_ate: '2026-12-31' });
		expect(v.join).toContain('CR.VENCIMENTO <= :vencimento_ate AND CR.CHAVE_MVTO > 0');
		expect(v.join).not.toContain(':vencimento_de');
		expect(v.replacements).toEqual({ vencimento_ate: '2026-12-31' });
	});
	test('lista só empresas liberadas; volumes da nota ou 1; código codificado', async () => {
		banco((sql, r) => {
			if (r.notas) return [{ CODIGO: 9, FILIAL: 1, NUMERO_NF: 1523, SERIE: '1', CLI_FOR: 'F', NOME: 'Fornecedor X', TOTAL_NF: '10.50', QUANTIDADE: 2.2, DANFE_SIMPLIFICADA_IMPRESSA: 'S', TEM_MARKETPLACE: 0, TEM_CORREIOS: 1 }, { CODIGO: 10, QUANTIDADE: 0 }];
			return sql.includes('.cad_nf N') ? [{ CODIGO: 9 }, { CODIGO: 10 }] : undefined;
		});
		const res = resposta();
		await CONTROLLERS.faturamentos.c.listar({ ...req, query: { emissao_de: '2026-12-22' } }, res);
		expect(sqls()[0].sql).toContain('AND N.FILIAL IN (1)');
		expect(res.body.data[0]).toMatchObject({ id: 'h9', destinatario: 'FORNECEDOR', volumes: 3, danfe_impressa: 'S', etiqueta_marketplace: 'N', etiqueta_correios: 'S', total: 10.5 });
		expect(res.body.data[1].volumes).toBe(1);
	});
	test('DANFE simplificado gerado marca a nota; outro modelo e a simulação não', async () => {
		const nota = { CODIGO: 9, FILIAL: 1, NUMERO_NF: 1, SERIE: '1', CHAVE_NFE: '4'.repeat(44), VOLUMES: 1, SITUACAO_NFE: 'A', ...EMPRESA };
		banco((sql) => (sql.includes('.cad_nf N') ? [nota] : undefined));
		const gerar = async (chave, extra) => { principal.query.mockClear(); modelos.ler.mockResolvedValue(pronto(chave)); await geracao.gerar(req, { modelo_id: 11, registros: [{ id: 9 }], ...extra }); return sqls().filter((x) => x.sql.startsWith('UPDATE')); };
		const [marca] = await gerar('DANFE_SIMPLIFICADO_ETIQUETA');
		expect(marca.sql).toContain("SET DANFE_SIMPLIFICADA_IMPRESSA = 'S'");
		expect(marca.r).toEqual({ notas: [9] });
		expect(await gerar('DANFE_SIMPLIFICADO_ETIQUETA', { simular: true })).toEqual([]);
		expect(await gerar('CORREIOS_FATURAMENTO')).toEqual([]);
	});
});

describe('grades', () => {
	test('filtros: documento obrigatório, subgrupo com o grupo, cópias pela quantidade só em documento', () => {
		expect(() => grades.filtros({ origem: 'PEDIDO' })).toThrow('Informe o número do pedido');
		expect(() => grades.filtros({ subgrupo: 2 })).toThrow('Escolha o grupo do subgrupo');
		expect(() => grades.filtros({ copias: 'QUANTIDADE_ITEM' })).toThrow('só valem para as linhas de um documento');
		expect(grades.filtros({ origem: 'FATURAMENTO', documento: 'h9' }, (v) => v.replace('h', ''))).toMatchObject({ documento: 9, copias: 'QUANTIDADE_ITEM' });
		expect(grades.filtros({ origem: 'PEDIDO', documento: 9 }).copias).toBe('FIXO');
	});
	test('condições do cadastro', () => {
		const { sql, replacements } = regrasGrades.condicoesCadastro(grades.filtros({ texto: '12', marca: 3, situacao: 'N', indexado: 'S' }));
		expect(sql).toContain('G.CODIGO = :c0');
		expect(sql).toContain("IFNULL(G.ATIVO, '') <> 'S'");
		expect(replacements).toMatchObject({ marca: 3, indexado: 'S', c0: 12 });
	});
	test('lista com o índice, a promoção vigente da tabela padrão e o preço da tabela de consulta', async () => {
		banco((sql) => (sql.startsWith('SELECT G.CODIGO FROM') ? [{ CODIGO: 12 }] : undefined));
		const r = await grades.listar(req, grades.filtros({ copias_fixo: 4 }));
		expect(r.tabelas).toEqual({ padrao: { codigo: 1, nome: 'Varejo' }, consulta1: { codigo: 2, nome: 'Atacado' }, consulta2: { codigo: 0, nome: '' } });
		expect(r.data).toEqual([expect.objectContaining({ codigo: 12, preco: 100, preco_vigente: 80, preco_consulta1: 60, preco_consulta2: 0, copias: 4, documento: null })]);
	});
	test('faturamento: uma linha por grade, com a quantidade nas cópias, só de empresa liberada', async () => {
		banco((sql) => {
			if (sql.includes('.mvto_produtos M')) return [{ DOC: 9, ITEM: 0, GRADE: 12, QUANTIDADE: 7, NUMERO: 1523, PEDIDO: 0 }];
			return sql.includes('.cad_nf N') ? [{ CODIGO: 9, NUMERO_NF: 1523, SERIE: '1', ENT_SAI: 'S' }] : undefined;
		});
		const r = await grades.listar(req, grades.filtros({ origem: 'FATURAMENTO', documento: 9 }));
		expect(r.data[0]).toMatchObject({ copias: 7, quantidade: 7, documento: { origem: 'FATURAMENTO', id: 9, item: 0, numero: 1523 } });
		expect(sqls().find((x) => x.sql.includes('.mvto_produtos M')).sql).toMatch(/M\.TIPO = 'F'[\s\S]*N\.FILIAL IN \(1\)/);
	});
	test('linha avulsa: grade inexistente 404; zero cópias 422', async () => {
		await expect(grades.linhaAvulsa(req, grades.registroDaGeracao({ id: 99 }))).rejects.toMatchObject({ status: 404 });
		const res = resposta();
		await CONTROLLERS.grades.c.linha({ ...req, query: { grade: 'h12', copias: '0' } }, res);
		expect(res.statusCode).toBe(422);
		await CONTROLLERS.grades.c.linha({ ...req, query: { grade: 'h12' } }, res);
		expect(res.body).toMatchObject({ id: 'h12', copias: 1, quantidade: 1 });
	});
	test('etiqueta: preços das tabelas, custo só com a 009.11, documento relido; item que sumiu = 404', async () => {
		modelos.ler.mockResolvedValue(pronto('GRADE_PIMACO_6180'));
		banco((sql) => (sql.includes('.grad_orca GO') ? [{ DOC: 4471, ITEM: 2, GRADE: 12, QUANTIDADE: 3, NUMERO: 4471, PEDIDO: 4471, CLI_NOME: 'Horizonte' }] : undefined));
		const documento = { origem: 'PEDIDO', id: 'h4471', item: 2 };
		const [d] = await dados.grades(req, [1], { registros: [{ linha: 1, id: 12, documento }] });
		expect(d.valores).toMatchObject({ 'grade.preco': '100,00', 'grade.preco_vigente': '80,00', 'grade.preco_vigente_consulta1': '60,00', 'grade.promocao_consulta2': '', 'grade.custo_medio': '', 'documento.cliente': 'Horizonte', 'documento.pedido': '4471' });
		const r = await geracao.gerar(req, { modelo_id: 11, registros: [{ id: 12, copias: 2 }, { id: 12, copias: 1, documento }] });
		expect([r.total, r.buffer.slice(0, 5).toString()]).toEqual([3, '%PDF-']);
		await expect(geracao.gerar(req, { modelo_id: 11, registros: [{ id: 12, documento: { ...documento, item: 8 } }] })).rejects.toMatchObject({ status: 404, message: expect.stringContaining('Grade da linha não encontrada') });
	});
});

describe('séries/lotes', () => {
	test('condições do cadastro: busca também no lote e na série', () => {
		const { sql } = regrasLotes.condicoesCadastro(seriesLotes.filtros({ texto: 'L2611', grupo: 1, subgrupo: 2 }));
		expect(sql).toContain('LS.LOTE LIKE :t0 OR LS.SERIE LIKE :t0');
		expect(sql).toContain('P.SUBGRUPO = :subgrupo');
	});
	test('pedido: junta a série/lote ao item liberado; série/lote de item que não veio fica de fora', async () => {
		banco((sql) => {
			if (sql.includes('.lotes_series_orca L')) return [{ DOC: 4471, ITEM: 1, LOTE_SERIE: 88, QUANTIDADE: 2 }, { DOC: 4471, ITEM: 9, LOTE_SERIE: 88, QUANTIDADE: 1 }];
			if (sql.includes('.pro_orca PO')) return [{ DOC: 4471, ITEM: 1, PRODUTO: 1043, TABELA: 2, UNIDADE: 'un', NUMERO: 4471, PEDIDO: 4471, CLI_CODIGO: 1024, CLI_NOME: 'Horizonte' }];
			return sql.includes('.cad_orca O') ? [{ CODIGO: 4471, SITUACAO: 'AP' }] : undefined;
		});
		const r = await seriesLotes.listar(req, seriesLotes.filtros({ origem: 'PEDIDO', documento: 4471, copias: 'QUANTIDADE_ITEM' }));
		expect(r.data).toEqual([expect.objectContaining({ id: 88, codigo: 1043, serie: 'S000123', lote: 'L2611', fornecedor: '45 - Indústria Exemplo S.A.', copias: 2, documento: { origem: 'PEDIDO', id: 4471, item: 1, numero: 4471 } })]);
		const [d] = await dados.seriesLotes(req, [1], { registros: [{ linha: 1, id: 88, documento: { origem: 'PEDIDO', id: 4471, item: 1 } }] });
		expect(d).toMatchObject({ registroId: 88, valores: { 'lote.fornecedor': '45 / Indústria Exemplo S.A.', 'lote.fabricacao': '15/12/2026', 'lote.validade': '30/06/2027', 'produto.descricao': 'Furadeira 750 W', 'documento.cliente': 'Horizonte' } });
	});
	test('setor não liberado: 403; avulsa de produto que não controla série/lote: 422; inexistente: 404', async () => {
		await expect(seriesLotes.listar(req, seriesLotes.filtros({ setor: 99 }))).rejects.toMatchObject({ status: 403 });
		await expect(seriesLotes.linhaAvulsa(req, seriesLotes.registroDaGeracao({ id: 7 }), 0)).rejects.toMatchObject({ status: 404 });
		banco((sql, r) => (sql.includes('.cad_prod P') && r.produtos ? [{ ...PRODUTO, CONTR_LOTE_SERIE: 'N' }] : undefined));
		await expect(seriesLotes.linhaAvulsa(req, seriesLotes.registroDaGeracao({ id: 88 }), 0)).rejects.toThrow('não controla série/lote');
	});
	test('gera o PDF do modelo pronto', async () => {
		modelos.ler.mockResolvedValue(pronto('SERIE_LOTE_PIMACO_6180'));
		const r = await geracao.gerar(req, { modelo_id: 11, registros: [{ id: 88, copias: 2 }] });
		expect([r.total, r.avisos]).toEqual([2, []]);
	});
});

describe('veículos', () => {
	test('condições: atividade por EXISTS, combustível nas grafias gravadas, faixa de cliente', () => {
		const { sql, replacements } = regrasVeic.condicoes(veiculos.filtros({ atividade: 4, combustivel: 'gnv', pessoa: 'FISICA', cliente_de: 1, cliente_ate: 9 }), 'x');
		expect(sql).toContain('EXISTS (SELECT 1 FROM x.cli_ativ CA');
		expect(replacements).toMatchObject({ combustiveis: ['GNV', 'GAS NATURAL', 'GÁS NATURAL'], fis_jur: 'F', cliente_de: 1, cliente_ate: 9 });
		expect(() => veiculos.filtros({ cliente_de: 9, cliente_ate: 1 })).toThrow('maior que o final');
		expect(() => veiculos.filtros({ combustivel: 'X' })).toThrow('Combustível inválido');
	});
	test('todo combustível da tela tem os textos gravados', () => {
		expect(Object.keys(regrasVeic.COMBUSTIVEL_GRAVADO)).toEqual(Object.keys(regrasVeic.COMBUSTIVEIS).filter((c) => c !== 'TODOS'));
	});
	test('lista e gera a etiqueta com o cliente; veículo sem cliente sai em branco', async () => {
		banco((sql, r) => (sql.includes('LIMIT 5001') ? [VEICULO, { CODIGO: 38, PLACA: 'XYZ0A00', P_CODIGO: null }] : undefined));
		const res = resposta();
		await CONTROLLERS.veiculos.c.listar(req, res);
		expect(res.body.data.map((l) => [l.id, l.cliente_id, l.cidade_uf])).toEqual([['h37', 'h1024', 'Maringá - PR'], ['h38', null, '']]);
		modelos.ler.mockResolvedValue(pronto('VEICULO_PIMACO_6180'));
		const r = await geracao.gerar(req, { modelo_id: 11, registros: [{ id: 'h37', copias: 3 }] });
		expect(r.total).toBe(3);
		await expect(geracao.gerar(req, { modelo_id: 11, registros: [{ id: 99 }] })).rejects.toThrow('Veículo não encontrado');
	});
});

describe('pedidos', () => {
	const ITENS = [{ ORCAMENTO: 4471, SEQUENCIA: 1, PRODUTO: 15, DESCRICAO: 'Chapa', QUANTIDADE: 12, UNITARIO: 6.5, VOLUMES: 2 }, { ORCAMENTO: 4471, SEQUENCIA: 2, PRODUTO: 16, QUANTIDADE: 5, VOLUMES: 0 }];
	const CARACTERISTICAS = [{ ORCAMENTO: 4471, SEQUENCIA: 1, VALOR: 2, UNIDADE: 'M' }, { ORCAMENTO: 4471, SEQUENCIA: 1, VALOR: 1.5, UNIDADE: 'M' }];
	const comPedido = () => banco((sql) => {
		if (sql.includes('.carac_orca CO')) return CARACTERISTICAS;
		if (sql.includes('.pro_orca PO')) return ITENS;
		return sql.includes('.cad_orca CO') ? [{ CODIGO: 4471, FILIAL: 1, P_CODIGO: 1024, P_NOME: 'Horizonte', VOLUMES: 3, ...EMPRESA }] : undefined;
	});
	test('itens com volumes sugeridos, características e a quantidade de peças', async () => {
		comPedido();
		const res = resposta();
		await CONTROLLERS.pedidos.c.consultar({ ...req, query: { pedido: 'h4471', setor: '5' } }, res);
		expect(res.body.pedido).toMatchObject({ id: 'h4471', nome: 'Horizonte', volumes: 3 });
		expect(res.body.data[0]).toMatchObject({ seq: 1, volumes: 2, total: 78, caracteristicas: '2 M × 1,50 M', quantidade_caracteristica: 4 });
		expect(res.body.data[1]).toMatchObject({ volumes: 1, caracteristicas: '', quantidade_caracteristica: 5 });
	});
	test('sem número: 422; de outra empresa: 404', async () => {
		const res = resposta();
		await CONTROLLERS.pedidos.c.consultar(req, res);
		expect(res.statusCode).toBe(422);
		await expect(pedidos.consultar(req, 1, 0)).rejects.toMatchObject({ status: 404 });
	});
	test('variáveis das características na etiqueta (A18–A22 do desktop), lidas só quando o modelo usa', async () => {
		comPedido();
		const [d] = await dados.pedidos(req, [4471], { usadas: new Set(['item.quantidade_caracteristica']) });
		expect(d.itens[0].valores).toMatchObject({ 'item.caracteristica_pedido1': '2 M', 'item.caracteristica_pedido2': '1,50 M', 'item.caracteristica_pedido3': '', 'item.quantidade_caracteristica': '4' });
		principal.query.mockClear();
		await dados.pedidos(req, [4471], { usadas: new Set(['item.codigo']) });
		expect(sqls().some((x) => x.sql.includes('carac_orca'))).toBe(false);
	});
});

test('catálogo das origens novas: chaves únicas, custo com 009.11 e todos os valores preenchidos pela leitura', () => {
	for (const origem of ['GRADE', 'SERIE_LOTE', 'VEICULO']) {
		const chaves = variaveis.CATALOGO[origem].map((x) => x.chave);
		expect(new Set(chaves).size).toBe(chaves.length);
	}
	expect(variaveis.MAPA.GRADE['grade.custo_medio'].permissao).toBe('009.11');
	const valores = {
		GRADE: dados.valoresGrade({ grade: GRADE, registro: {}, precos: { padrao: {}, consulta1: {}, consulta2: {} }, custos: {} }, { padrao: { nome: '' }, consulta1: { nome: '' }, consulta2: { nome: '' } }, EMPRESA),
		SERIE_LOTE: dados.valoresSerieLote({ produto: PRODUTO, lote: LOTE, registro: {} }, {}, EMPRESA),
		VEICULO: dados.valoresVeiculo(VEICULO, EMPRESA),
	};
	for (const [origem, v] of Object.entries(valores)) {
		const semValor = variaveis.CATALOGO[origem].filter((x) => x.nivel === 'documento' && v[x.chave] === undefined).map((x) => x.chave);
		expect([origem, semValor]).toEqual([origem, []]);
	}
});
