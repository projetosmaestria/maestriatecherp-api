/*
 * Regras de Comissão Marketplace: conferência e normalização da regra, prioridade, vigência, condições da lista e o
 * catálogo da grid (regras puras, sem banco).
 */
jest.mock('../../services/financeiro/baixa/banco', () => {
	class ErroBaixa extends Error { constructor(status, message, detalhes) { super(message); this.status = status; this.detalhes = detalhes; } }
	return { ErroBaixa };
});
const regras = require('../../services/vendas/regra_comissao_marketplace/regras');
const tabelas = require('../../services/vendas/regra_comissao_marketplace/tabelas');
const catalogo = require('../../services/vendas/regra_comissao_marketplace/catalogo');

const falha = (fn) => { try { fn(); } catch (e) { return e; } throw new Error('não lançou'); };
const BASE = { descricao: 'Mercado Livre clássico', tipo_regra: 'PRODUTO', ativo: true, perc_comissao: '11,50', data_inicio: '2026-01-01', data_fim: '31/12/2026' };

test('regra geral: colunas no formato do banco, listas vazias e sem a data de cadastro', () => {
	const { colunas, aplicacao } = regras.normalizar({ ...BASE, aplicacao: { produtos: { tipo: 'G' } } });
	expect(colunas).toMatchObject({
		TIPO_REGRA: 'PRODUTO', DESCRICAO: 'Mercado Livre clássico', ATIVO: 'S', PERC_COMISSAO: 11.5, DATA_VALIDADE_INICIO: '2026-01-01', DATA_VALIDADE_FIM: '2026-12-31',
		APLIC_EMPRESA: 'G', APLIC_REGIAO: 'G', APLIC_VENDEDOR: 'G', APLIC_FORMAPGTO: 'G', APLIC_PRODUTO: 'G', SUBAPLIC_PROD: 'N',
		FRETE_POR_CONTA: 'C', PERC_RATEIO_FRETE_EMPRESA: 0, GRUPO_ID: 0, SUBGRUPO_ID: 0,
	});
	expect(colunas).not.toHaveProperty('DATA_CADASTRO');
	expect(Object.values(aplicacao).every((a) => a.itens.length === 0)).toBe(true);
});

test('obrigatórios do desktop: descrição, % comissão e as duas datas, fim depois do início', () => {
	const e = falha(() => regras.normalizar({ tipo_regra: 'PRODUTO', perc_comissao: 0, data_inicio: '2026-02-30' }));
	expect(e.status).toBe(422);
	expect(e.detalhes).toEqual(expect.arrayContaining(['Informe a descrição.', 'Informe o % de comissão.', 'Informe a data de validade inicial.', 'Informe a data de validade final.']));
	const datas = falha(() => regras.normalizar({ ...BASE, data_inicio: '2026-12-31', data_fim: '2026-01-01' }));
	expect(datas.detalhes).toEqual(['A data de validade final deve ser igual ou posterior à inicial.']);
	expect(falha(() => regras.normalizar({ ...BASE, perc_comissao: 120 })).detalhes).toEqual(['A comissão vai de 0 a 100%.']);
});

test('frete: rateado exige o % de rateio; por conta da empresa dispensa a comissão; produto zera o frete', () => {
	expect(falha(() => regras.normalizar({ ...BASE, tipo_regra: 'FRETE', frete_por_conta: 'R' })).detalhes).toEqual(['Informe o % de rateio do frete da empresa (de 0,01 a 100%).']);
	const empresa = regras.normalizar({ ...BASE, tipo_regra: 'FRETE', frete_por_conta: 'E', perc_comissao: 0, coparticipacao_desconto: 5 });
	expect(empresa.colunas).toMatchObject({ FRETE_POR_CONTA: 'E', PERC_COMISSAO: 0, PERCENTUAL_COPARTICIP_DESCONTO: 0 });
	const rateado = regras.normalizar({ ...BASE, tipo_regra: 'FRETE', frete_por_conta: 'R', perc_rateio_frete: '40' });
	expect(rateado.colunas.PERC_RATEIO_FRETE_EMPRESA).toBe(40);
	const produto = regras.normalizar({ ...BASE, frete_por_conta: 'R', perc_rateio_frete: '40', coparticipacao_desconto: '2,5' });
	expect(produto.colunas).toMatchObject({ FRETE_POR_CONTA: 'C', PERC_RATEIO_FRETE_EMPRESA: 0, PERCENTUAL_COPARTICIP_DESCONTO: 2.5 });
});

test('específica exige itens; itens repetidos saem; o valor do item é conferido', () => {
	const vazia = falha(() => regras.normalizar({ ...BASE, aplicacao: { vendedores: { tipo: 'E', itens: [] } } }));
	expect(vazia.detalhes).toEqual(['Vendedores/canais: inclua ao menos um item na lista (aplicação específica).']);
	const { aplicacao, colunas } = regras.normalizar({
		...BASE,
		aplicacao: {
			vendedores: { tipo: 'E', itens: [{ codigo: 7 }, { codigo: '7' }, 9] },
			formas_pagamento: { tipo: 'E', itens: [{ codigo: 3, valor: '12,5' }] },
		},
	});
	expect(colunas).toMatchObject({ APLIC_VENDEDOR: 'E', APLIC_FORMAPGTO: 'E' });
	expect(aplicacao.vendedores.itens.map((x) => x.codigo)).toEqual([7, 9]);
	expect(aplicacao.formas_pagamento.itens).toEqual([{ codigo: 3, grupo: 0, valor: 12.5 }]);
	const copar = falha(() => regras.normalizar({ ...BASE, aplicacao: { formas_pagamento: { tipo: 'E', itens: [{ codigo: 3, valor: 150 }] } } }));
	expect(copar.detalhes).toEqual(['Formas de pagamento: % coparticipação desconto inválido no item 3.']);
});

test('produtos específicos: escolhe a lista; subgrupo leva o grupo (o desktop gravava o subgrupo no GRUPO_ID)', () => {
	expect(falha(() => regras.normalizar({ ...BASE, aplicacao: { produtos: { tipo: 'E', lista: 'N', itens: [1] } } })).detalhes)
		.toEqual(['Produtos: escolha por qual lista a regra é específica.']);
	const { aplicacao, colunas } = regras.normalizar({ ...BASE, aplicacao: { produtos: { tipo: 'E', lista: 'S', itens: [{ codigo: 4, grupo: 2 }, { codigo: 4, grupo: 3 }] } } });
	expect(colunas).toMatchObject({ APLIC_PRODUTO: 'E', SUBAPLIC_PROD: 'S' });
	expect(aplicacao.produtos.itens).toEqual([{ codigo: 4, grupo: 2, valor: 0 }, { codigo: 4, grupo: 3, valor: 0 }]);
	expect(falha(() => regras.normalizar({ ...BASE, aplicacao: { produtos: { tipo: 'E', lista: 'S', itens: [{ codigo: 4 }] } } })).detalhes)
		.toEqual(['Produtos: há um item sem código ou sem o grupo.', 'Produtos: inclua ao menos um item na lista (aplicação específica).']);
	const precos = regras.normalizar({ ...BASE, aplicacao: { produtos: { tipo: 'E', lista: 'P', itens: [{ codigo: 10, valor: '1.234,56' }] } } });
	expect(precos.aplicacao.produtos.itens).toEqual([{ codigo: 10, grupo: 0, valor: 1234.56 }]);
});

test('produtos condicional: grava as condições; subgrupo sem grupo é recusado; fora do condicional zera', () => {
	const c = regras.normalizar({ ...BASE, aplicacao: { produtos: { tipo: 'C', condicional: { grupo: 2, subgrupo: 5, marca: 8, fornecedor: 30 } } } });
	expect(c.colunas).toMatchObject({ APLIC_PRODUTO: 'C', GRUPO_ID: 2, SUBGRUPO_ID: 5, MARCA_ID: 8, CLASS_FISCAL_ID: 0, FORNECEDOR_ID: 30 });
	expect(falha(() => regras.normalizar({ ...BASE, aplicacao: { produtos: { tipo: 'C', condicional: { subgrupo: 5 } } } })).detalhes)
		.toEqual(['Produtos (condicional): escolha o grupo do subgrupo.']);
	const g = regras.normalizar({ ...BASE, aplicacao: { produtos: { tipo: 'G', condicional: { grupo: 2 } } } });
	expect(g.colunas.GRUPO_ID).toBe(0);
});

test('prioridade no cálculo e situação da vigência', () => {
	expect(['E', 'C', 'G', 'N'].map(regras.prioridade)).toEqual([1, 2, 3, 4]);
	const r = { ativo: true, data_inicio: '2026-01-01', data_fim: '2026-12-31' };
	expect(regras.situacao(r, '2026-06-01')).toBe('vigente');
	expect(regras.situacao(r, '2025-12-31')).toBe('futura');
	expect(regras.situacao(r, '2027-01-01')).toBe('vencida');
	expect(regras.situacao({ ...r, data_fim: '' }, '2026-06-01')).toBe('vencida');
	expect(regras.situacao({ ...r, ativo: false }, '2026-06-01')).toBe('inativa');
});

test('busca: palavras na descrição, número também no código, filtros e situação', () => {
	const { sql, params } = regras.condicoesBusca({ texto: '12 shop_ee', tipo_regra: 'FRETE', situacao: 'vigente', aplic_produto: 'E' }, '2026-06-01');
	expect(sql).toContain('(a.DESCRICAO LIKE :t0 OR a.ID = :n0)');
	expect(sql).toContain('(a.DESCRICAO LIKE :t1)');
	expect(sql).toContain('a.TIPO_REGRA = :tipo');
	expect(sql).toContain('a.APLIC_PRODUTO = :ap');
	expect(sql).toContain('a.DATA_VALIDADE_INICIO <= :hoje AND a.DATA_VALIDADE_FIM >= :hoje');
	expect(params).toMatchObject({ t1: '%shop\\_ee%', n0: 12, tipo: 'FRETE', ap: 'E', hoje: '2026-06-01' });
	expect(regras.condicoesBusca({ tipo_regra: 'X; DROP', situacao: 'qualquer' }).sql).toBe('a.ID > 0');
});

test('datas: aceita ISO e dd/mm/aaaa, recusa as inválidas', () => {
	expect(regras.dataIso('2026-02-28')).toBe('2026-02-28');
	expect(regras.dataIso('28/02/2026')).toBe('2026-02-28');
	expect(regras.dataIso('2026-02-30')).toBe('');
	expect(regras.dataIso('0000-00-00')).toBe('');
});

test('dimensões cobrem as 9 tabelas filhas do desktop; a grid tem colunas padrão e a descrição fixa', () => {
	expect(tabelas.LISTAS.map((l) => l.tabela).sort()).toEqual(['clasfiscal', 'empresa', 'formapgto', 'grupo', 'marca', 'produto', 'regiao', 'subgrupo', 'vendedor']
		.map((s) => `regra_comis_marketplace_${s}`).sort());
	const c = catalogo.colunas();
	expect(c.descricao).toMatchObject({ padrao: true, fixa: true });
	expect(Object.values(c).filter((x) => x.padrao).length).toBeGreaterThan(4);
});
