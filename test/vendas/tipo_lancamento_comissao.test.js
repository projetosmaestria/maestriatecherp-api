/*
 * Tipos de Lançamento de Comissão Marketplace: ENUMs do banco, opções, conferência dos dados e condições da lista
 * (regras puras, sem banco).
 */
jest.mock('../../services/financeiro/baixa/banco', () => {
	class ErroBaixa extends Error { constructor(status, message, detalhes) { super(message); this.status = status; this.detalhes = detalhes; } }
	return { ErroBaixa };
});
const regras = require('../../services/vendas/tipo_lancamento_comissao/regras');
const catalogo = require('../../services/vendas/tipo_lancamento_comissao/catalogo');

const falha = (fn) => { try { fn(); } catch (e) { return e; } throw new Error('não lançou'); };
// Banco como os 17 com espaço no ENUM da forma e sem Pagar.me/Shopee, Estorno e Cupom
const BANCO = regras.valoresDoBanco({
	LAYOUT_MARKETPLACE_CONCILIACAO: "enum('B2W','CARREFOUR','MERCADO_LIVRE','PRECODE')",
	FORMA_LANCAMENTO: "enum('MANUAL',' AUTOMATICO_REGRA',' AUTOMATICO_CONCILIACAO')",
	TIPO_COMISSAO_MARKETPLACE: "enum('PRODUTO','FRETE','TARIFA')",
	TIPO_CONCILIACAO: "enum('BAIXA','COMISSAO','FRETE')",
	TIPO_VALOR: "enum('CREDITO','DEBITO')",
});

test('lê o ENUM da coluna (com aspas e espaços)', () => {
	expect(regras.lerEnum("enum('A','B C',' D','O''K')")).toEqual(['A', 'B C', ' D', "O'K"]);
	expect(regras.lerEnum('int(10)')).toEqual([]);
});

test('código sem espaço aponta para o literal do banco', () => {
	expect(BANCO.forma_lancamento.get('AUTOMATICO_REGRA')).toBe(' AUTOMATICO_REGRA');
	expect(BANCO.forma_lancamento.get('MANUAL')).toBe('MANUAL');
});

test('opções só com os valores do banco, na ordem e com os rótulos do desktop', () => {
	const o = regras.opcoes(BANCO);
	expect(o.layout).toEqual([{ valor: 'B2W', texto: 'B2W' }, { valor: 'CARREFOUR', texto: 'Carrefour' }, { valor: 'MERCADO_LIVRE', texto: 'Mercado Livre' }, { valor: 'PRECODE', texto: 'Precode' }]);
	expect(o.forma_lancamento.map((x) => x.texto)).toEqual(['Manual', 'Automático Regra', 'Automático Conciliação']);
	expect(o.tipo_conciliacao.map((x) => x.valor)).toEqual(['BAIXA', 'COMISSAO', 'FRETE']);
	expect(o.tipo_valor.map((x) => x.texto)).toEqual(['Débito', 'Crédito']);
});

describe('normalizar', () => {
	const base = { descricao: '  Comissão   ML ', layout: 'mercado_livre', forma_lancamento: 'AUTOMATICO_CONCILIACAO', tipo_conciliacao: 'COMISSAO', tipo_comissao: 'PRODUTO', tipo_valor: 'DEBITO' };
	test('padrões do tipo novo e cadastros', () => {
		const v = regras.normalizar({ ...base, fornecedor: '12', plano_financeiro: 5, conta: '' }, BANCO);
		expect(v).toMatchObject({ descricao: 'Comissão ML', ativo: true, layout: 'MERCADO_LIVRE', fornecedor: 12, plano_financeiro: 5, conta: 0, tipo_pagamento: 0 });
	});
	test('Baixa: fornecedor e tipo de pagamento zerados (o desktop os esconde)', () => {
		const v = regras.normalizar({ ...base, tipo_conciliacao: 'BAIXA', fornecedor: 12, tipo_pagamento: 3, conta: 4 }, BANCO);
		expect(v).toMatchObject({ fornecedor: 0, tipo_pagamento: 0, conta: 4 });
	});
	test('descrição obrigatória, valores que o banco não aceita e códigos inválidos numa mensagem só', () => {
		const e = falha(() => regras.normalizar({ ...base, descricao: ' ', layout: 'SHOPEE', tipo_comissao: 'CUPOM', fornecedor: 'abc' }, BANCO));
		expect(e.status).toBe(422);
		expect(e.detalhes).toEqual([
			'Informe a descrição.',
			'API de integração: "SHOPEE" não é aceito por este banco.',
			'Tipo de comissão marketplace: "CUPOM" não é aceito por este banco.',
			'Código inválido em fornecedor.',
		]);
	});
	test('descrição até 50 caracteres e ativo pelo valor enviado', () => {
		expect(falha(() => regras.normalizar({ ...base, descricao: 'x'.repeat(51) }, BANCO)).message).toMatch(/no máximo 50/);
		expect(regras.normalizar({ ...base, ativo: 'N' }, BANCO).ativo).toBe(false);
		expect(regras.normalizar({ ...base, ativo: false }, BANCO).ativo).toBe(false);
	});
	test('só os automáticos precisam ser únicos', () => {
		expect(regras.precisaSerUnico(regras.normalizar(base, BANCO))).toBe(true);
		expect(regras.precisaSerUnico(regras.normalizar({ ...base, forma_lancamento: 'MANUAL' }, BANCO))).toBe(false);
	});
});

test('busca por palavras (descrição e cadastros, código numérico) e filtros', () => {
	const c = regras.condicoesBusca({ texto: '12 frete', ativo: 'S', forma_lancamento: 'automatico_regra', layout: 'XPTO' });
	expect(c.sql).toMatch(/^a\.ID <> 0 AND a\.ATIVO = :ativo AND TRIM\(a\.FORMA_LANCAMENTO\) = :forma AND \(a\.DESCRICAO LIKE :t0/);
	expect(c.sql).toMatch(/a\.ID = :n0\)/);
	expect(c.sql).not.toMatch(/:layout/);
	expect(c.params).toMatchObject({ ativo: 'S', forma: 'AUTOMATICO_REGRA', t0: '%12%', n0: 12, t1: '%frete%' });
});

test('rótulo do código gravado (desconhecido: o próprio código)', () => {
	expect(regras.rotulo('layout', 'PAGAR.ME')).toBe('Pagar.ME');
	expect(regras.rotulo('tipo_comissao', 'NOVO')).toBe('NOVO');
});

test('colunas: descrição fixa e padrões da consulta do desktop', () => {
	const c = catalogo.colunas();
	expect(c.descricao).toMatchObject({ fixa: true, padrao: true });
	expect(Object.keys(c).filter((k) => c[k].padrao)).toEqual(['descricao', 'layout', 'forma_lancamento', 'tipo_conciliacao', 'tipo_comissao', 'tipo_valor', 'ativo']);
});
