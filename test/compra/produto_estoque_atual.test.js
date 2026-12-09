/**
 * Estoque atual na listagem/busca de produtos (GET /produto/cadastro) e na prévia lateral (GET /produto/:id/resumo),
 * como a tela Produtos do desktop (Produtos.pas): a coluna soma só os setores ativos marcados como "Estoque atual"
 * (setores.EST_ATUAL = 'X'), das empresas liberadas e dos setores do usuário (setores_vendedor), sem banco.
 * Rodar: npx jest test/compra/produto_estoque_atual
 */
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(), transaction: jest.fn() }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'dp', banco: (s) => `dp_${s}`, porEmpresa: (fn) => () => fn(), multiEmpresa: () => false }));
jest.mock('../../utils/usos', () => ({ PRINCIPAL: 'dp_principal', FINANCEIRO: 'dp_financeiro' }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => ' AND st.FILIAL IN (1)') }));
jest.mock('../../utils/helper.util', () => ({
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
	ehSupervisor: (v) => v === 'S',
}));
jest.mock('../../utils/parametros_cliente', () => ({
	empresaDoLogin: jest.fn(async () => ({ DECIMAL_PROD_QTDE: 3, DECIMAL_PROD_UNIT: 2 })),
}));
jest.mock('../../utils/modulos_cliente', () => ({ ativo: jest.fn(async () => false) }));
jest.mock('../../utils/extensoes_produto', () => ({
	ativos: jest.fn(async () => []),
	camposFiltro: jest.fn(async () => ({})),
	colunasGrid: jest.fn(async () => ({})),
}));

const publico = require('../../databases/sq_publico');
const filiais = require('../../utils/filiais_usuario');
const produtoCadastro = require('../../controllers/compra/produto_cadastro');
const produtoAcoes = require('../../controllers/compra/produto_acoes');

function resposta() {
	const r = { statusCode: 200 };
	r.status = jest.fn((c) => { r.statusCode = c; return r; });
	r.json = jest.fn((b) => { r.body = b; return r; });
	r.send = jest.fn((b) => { r.body = b; return r; });
	return r;
}

/** Banco simulado: setores do usuário e se existe setor marcado como estoque atual. */
function simular({ vinculados = [3, 4], temSetorAtual = true, extra = () => null } = {}) {
	const sqls = [];
	publico.query.mockReset();
	publico.query.mockImplementation(async (sql, opcoes) => {
		sqls.push({ sql, repl: (opcoes && opcoes.replacements) || {} });
		if (/FROM setores_vendedor/.test(sql)) return vinculados.map((setor) => ({ setor }));
		if (/SELECT 1 existe FROM dp_principal\.setores/.test(sql)) return temSetorAtual ? [{ existe: 1 }] : [];
		const outro = extra(sql);
		if (outro) return outro;
		if (/SELECT COUNT\(\*\) total/.test(sql)) return [{ total: 1 }];
		if (/FROM cad_prod p/.test(sql)) return [{ codigo: 1045, descricao: 'PARAFUSO', estoque: 705, unidade: 'UND' }];
		return [];
	});
	return sqls;
}

const lista = (sqls) => sqls.find((s) => /SELECT p\.CODIGO codigo/.test(s.sql)).sql;
/** Trecho do SELECT da coluna indicada (do início da subconsulta até o apelido). */
const colunaSql = (sql, apelido) => {
	const fim = sql.indexOf(` ${apelido}`, sql.indexOf('ROUND('));
	return sql.slice(sql.lastIndexOf('ROUND(', fim), fim);
};

describe('GET /produto/cadastro — coluna Estoque atual', () => {
	beforeEach(() => filiais.condicao.mockImplementation(async () => ' AND st.FILIAL IN (1)'));

	test('soma só os setores ativos de estoque atual, das empresas e dos setores do usuário', async () => {
		const sqls = simular();
		const res = resposta();
		await produtoCadastro.index({ query: { texto: '1045+' }, userId: 7, supervisor: 'N' }, res);
		expect(res.statusCode).toBe(200);
		const estoque = colunaSql(lista(sqls), 'estoque');
		expect(estoque).toContain("st.EST_ATUAL = 'X'");
		expect(estoque).toContain("COALESCE(st.ATIVO, 'S') = 'S'");
		expect(estoque).toContain('st.FILIAL IN (1)');
		expect(estoque).toContain('st.CODIGO IN (3,4)');
		expect(estoque).toContain('IFNULL(e.LIG_COD_REFERENCIA, 0) = 0');
		// O total de todos os setores só entra quando a coluna é escolhida
		expect(lista(sqls)).not.toContain('estoque_total');
	});

	test('supervisor: não restringe pelos setores do usuário', async () => {
		const sqls = simular();
		await produtoCadastro.index({ query: { texto: '1045+' }, userId: 7, supervisor: 'S' }, resposta());
		expect(sqls.some((s) => /setores_vendedor/.test(s.sql))).toBe(false);
		expect(lista(sqls)).not.toContain('st.CODIGO IN (');
	});

	test('acesso restrito: não restringe pelos setores do usuário', async () => {
		const sqls = simular();
		await produtoCadastro.index({ query: { texto: '1045+' }, userId: 7, supervisor: 'N', restrito: true }, resposta());
		expect(sqls.some((s) => /setores_vendedor/.test(s.sql))).toBe(false);
	});

	test('usuário sem setores vinculados: vale a restrição das empresas liberadas', async () => {
		const sqls = simular({ vinculados: [] });
		await produtoCadastro.index({ query: { texto: '1045+' }, userId: 7, supervisor: 'N' }, resposta());
		expect(lista(sqls)).not.toContain('st.CODIGO IN (');
		expect(colunaSql(lista(sqls), 'estoque')).toContain('st.FILIAL IN (1)');
	});

	test('sem nenhum setor marcado como estoque atual: soma todos os setores', async () => {
		const sqls = simular({ temSetorAtual: false });
		await produtoCadastro.index({ query: { texto: '1045+' }, userId: 7, supervisor: 'N' }, resposta());
		expect(colunaSql(lista(sqls), 'estoque')).not.toContain('EST_ATUAL');
	});

	test('coluna "Estoque total" escolhida: soma todos os setores que o usuário vê', async () => {
		const sqls = simular();
		await produtoCadastro.index({ query: { texto: '1045+', colunas: 'produto,estoque,estoque_total' }, userId: 7, supervisor: 'N' }, resposta());
		const total = colunaSql(lista(sqls), 'estoque_total');
		expect(total).not.toContain('EST_ATUAL');
		expect(total).toContain('st.FILIAL IN (1)');
		expect(total).toContain('st.CODIGO IN (3,4)');
	});

	test('ordenação pela coluna "Estoque total" inclui a coluna no SELECT', async () => {
		const sqls = simular();
		await produtoCadastro.index({ query: { texto: '1045+', ordem: JSON.stringify([{ campo: 'estoque_total', ordem: 'desc' }]) }, userId: 7, supervisor: 'N' }, resposta());
		expect(lista(sqls)).toContain(' estoque_total');
		expect(lista(sqls)).toContain('ORDER BY estoque_total DESC');
	});

	test('filtro avançado "Estoque atual abaixo do mínimo" usa os mesmos setores da coluna', async () => {
		const sqls = simular();
		const avancado = JSON.stringify({ op: 'E', itens: [{ campo: 'estoque_atual', operador: 'abaixo_minimo' }] });
		const res = resposta();
		await produtoCadastro.index({ query: { texto: '1045+', avancado }, userId: 7, supervisor: 'N' }, res);
		expect(res.statusCode).toBe(200);
		const where = lista(sqls).slice(lista(sqls).indexOf('WHERE p.'));
		expect(where).toContain('p.ESTOQUE_MIN > 0');
		expect(where).toContain("st.EST_ATUAL = 'X'");
		expect(where).toContain('st.CODIGO IN (3,4)');
	});
});

describe('GET /produto/:id/resumo — estoque por setor com a marca de estoque atual', () => {
	const produto = (sql) => {
		if (/FROM cad_prod p/.test(sql)) return [{ codigo: 1045, descricao: 'PARAFUSO', referencia: '', num_fabricante: '001045', ativo: 'S', estoque_min: 0, custo_medio: 0, ult_custo: 0 }];
		if (/FROM unid_prod/.test(sql)) return [{ codigo: 1, sigla: 'UND', descricao: 'Unidade', fator_qtde: 1, fator_val: 1, padr_ent: 'S', padr_sai: 'S' }];
		if (/FROM dp_principal\.prod_setor ps/.test(sql)) {
			return [
				{ filial: 1, empresa: 'EMPRESA', setor: 3, setor_nome: 'ALMOXARIFADO', est_atual: 'X', estoque: 705 },
				{ filial: 1, empresa: 'EMPRESA', setor: 4, setor_nome: 'PRODUÇÃO', est_atual: '', estoque: 2709 },
			];
		}
		if (/FROM dp_principal\.pro_orca/.test(sql)) return [{ orcamentos: 0, quantidade: 0 }];
		return null;
	};

	test('lista todos os setores que o usuário vê, marca os de estoque atual e separa os totais', async () => {
		const sqls = simular({ extra: produto });
		const res = resposta();
		await produtoAcoes.resumo({ params: { id: '1045' }, userId: 7, supervisor: 'N' }, res);
		expect(res.statusCode).toBe(200);
		expect(res.body.estoque_atual).toBe(705);
		expect(res.body.estoque_total).toBe(3414);
		expect(res.body.estoque.map((e) => [e.setor, e.estoque_atual])).toEqual([[3, true], [4, false]]);
		const consulta = sqls.find((s) => /FROM dp_principal\.prod_setor ps/.test(s.sql)).sql;
		expect(consulta).toContain('st.FILIAL IN (1)');
		expect(consulta).toContain('st.CODIGO IN (3,4)');
		expect(consulta).toContain("COALESCE(st.ATIVO, 'S') = 'S'");
	});

	test('sem nenhum setor marcado como estoque atual: todos entram no estoque atual', async () => {
		simular({ temSetorAtual: false, extra: produto });
		const res = resposta();
		await produtoAcoes.resumo({ params: { id: '1045' }, userId: 7, supervisor: 'N' }, res);
		expect(res.body.estoque_atual).toBe(3414);
		expect(res.body.estoque.every((e) => e.estoque_atual)).toBe(true);
	});
});
