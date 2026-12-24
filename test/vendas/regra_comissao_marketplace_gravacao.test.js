/*
 * Regras de Comissão Marketplace: gravação das listas (só a da aplicação escolhida; subgrupo com o grupo) e a
 * exclusão recusada quando há comissões calculadas com a regra, sem apagar nada (banco simulado).
 */
const executados = [];
jest.mock('../../services/financeiro/baixa/banco', () => {
	class ErroBaixa extends Error { constructor(status, message, detalhes) { super(message); this.status = status; this.detalhes = detalhes; } }
	return {
		ErroBaixa, PRI: () => 'pri', PUB: () => 'pub', FIN: () => 'fin',
		emTransacao: (_, fn) => fn({}),
		executar: async (sql, params) => { executados.push({ sql, params }); },
		inserir: async (sql, params) => { executados.push({ sql, params }); return 77; },
		consultar: async () => [{ n: 1 }],
	};
});
const COLUNAS_FILHAS = ['ID', 'REGRA_ID', 'EMPRESA_ID', 'REGIAO_ID', 'VENDEDOR_ID', 'FORMAPGTO_ID', 'COPAR_DESCONTO_FORMA_PAGAMENTO', 'PRODUTO_ID', 'PRECO_VENDA',
	'MARCA_ID', 'GRUPO_ID', 'SUBGRUPO_ID', 'CLASFISCAL_ID'];
jest.mock('../../services/vendas/regra_comissao_marketplace/consulta', () => {
	const t = require('../../services/vendas/regra_comissao_marketplace/tabelas');
	const e = { regra_comis_marketplace: new Set(['ID', 'DESCRICAO', 'TIPO_REGRA', 'ATIVO', 'PERC_COMISSAO', 'DATA_VALIDADE_INICIO', 'DATA_VALIDADE_FIM', 'DATA_CADASTRO',
		'CONSIDERAR_CANCELAMENTO', 'CONSIDERAR_BASE_FRETE', 'PERMITIR_APLICACAO_CONJUNTA', 'APLIC_EMPRESA', 'APLIC_REGIAO', 'APLIC_FORMAPGTO', 'APLIC_VENDEDOR', 'APLIC_PRODUTO',
		'SUBAPLIC_PROD', 'FRETE_POR_CONTA', 'PERC_RATEIO_FRETE_EMPRESA', 'MARCA_ID', 'GRUPO_ID', 'SUBGRUPO_ID', 'CLASS_FISCAL_ID', 'FORNECEDOR_ID', 'PERCENTUAL_COPARTICIP_DESCONTO']) };
	t.LISTAS.forEach((l) => { e[l.tabela] = new Set(COLUNAS_FILHAS); });
	const regra = (id, itens) => ({ id, descricao: `Regra ${id}`, uso: { itens, pedidos: itens ? 2 : 0 } });
	return {
		estrutura: async () => e,
		visivel: (r) => !!r, ocultas: () => [], // por empresa: test/geral/regras_listas_filiais.test.js
		existentes: async (dim, lista, itens) => new Set(itens.filter((x) => x.codigo !== 404).map((x) => `${x.codigo}/${x.grupo}`)),
		ler: async (id) => (id === 1 ? regra(1, 5) : id === 2 ? regra(2, 0) : id === 77 ? regra(77, 0) : null),
	};
});
const gravacao = require('../../services/vendas/regra_comissao_marketplace/gravacao');

const BASE = { descricao: 'Shopee', tipo_regra: 'PRODUTO', ativo: true, perc_comissao: 20, data_inicio: '2026-01-01', data_fim: '2026-12-31' };
beforeEach(() => { executados.length = 0; });

test('nova regra: INSERT com a data do dia, todas as listas limpas e só as escolhidas gravadas (subgrupo com o grupo)', async () => {
	const r = await gravacao.gravar(0, { ...BASE, aplicacao: { vendedores: { tipo: 'E', itens: [12] }, produtos: { tipo: 'E', lista: 'S', itens: [{ codigo: 4, grupo: 2 }] } } });
	expect(r.id).toBe(77);
	expect(executados[0].sql).toMatch(/^INSERT INTO pri\.regra_comis_marketplace \(.*\bTIPO_REGRA\b.*, DATA_CADASTRO\)\s+VALUES \(.*CURDATE\(\)\)$/s);
	expect(executados.filter((x) => x.sql.startsWith('DELETE')).length).toBe(9);
	const inseridos = executados.filter((x) => x.sql.startsWith('INSERT INTO pri.regra_comis_marketplace_'));
	expect(inseridos.map((x) => x.params)).toEqual([{ REGRA_ID: 77, VENDEDOR_ID: 12 }, { REGRA_ID: 77, SUBGRUPO_ID: 4, GRUPO_ID: 2 }]);
});

test('alteração não mexe na data de cadastro; item inexistente é recusado antes de gravar', async () => {
	await gravacao.gravar(2, { ...BASE, aplicacao: { formas_pagamento: { tipo: 'E', itens: [{ codigo: 3, valor: 5 }] } } });
	expect(executados[0].sql).toMatch(/^UPDATE pri\.regra_comis_marketplace SET /);
	expect(executados[0].sql).not.toContain('DATA_CADASTRO');
	expect(executados.find((x) => x.sql.includes('_formapgto (')).params).toEqual({ REGRA_ID: 2, FORMAPGTO_ID: 3, COPAR_DESCONTO_FORMA_PAGAMENTO: 5 });
	executados.length = 0;
	await expect(gravacao.gravar(2, { ...BASE, aplicacao: { regioes: { tipo: 'E', itens: [404] } } })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/Regiões: 404 não encontrado/) });
	expect(executados).toEqual([]);
	await expect(gravacao.gravar(9, BASE)).rejects.toMatchObject({ status: 404 });
});

test('regra usada no cálculo: 409 e nada apagado (o banco apagaria as comissões em cascata)', async () => {
	await expect(gravacao.excluir(1)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/comissão de 2 pedido\(s\).*Ativa/) });
	expect(executados).toEqual([]);
});

test('regra sem uso: listas e regra apagadas; inexistente: 404', async () => {
	await expect(gravacao.excluir(2)).resolves.toMatchObject({ id: 2 });
	expect(executados.length).toBe(10);
	expect(executados[9].sql).toBe('DELETE FROM pri.regra_comis_marketplace WHERE ID = :id');
	await expect(gravacao.excluir(9)).rejects.toMatchObject({ status: 404 });
});
