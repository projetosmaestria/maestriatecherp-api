/*
 * DARF da CBS — parâmetros da empresa de tipo 'cadastro' (fornecedor da Receita, plano financeiro, centro de custo e
 * tipo de pagamento do título): opções da tela e conferência ao gravar.
 * Rodar: npx jest test/fiscal/darf_cbs_parametros
 */
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `demo_${n}`, prefixo: () => 'demo' }));
jest.mock('../../services/fiscal/dfe/banco', () => ({ consultar: jest.fn() }));
const b = require('../../services/fiscal/dfe/banco');
const parametros = require('../../services/fiscal/darf_cbs/parametros');
const { ASSUNTOS } = require('../../utils/parametros_catalogo');

beforeEach(() => {
	b.consultar.mockReset();
	b.consultar.mockImplementation(async (sql) => {
		if (/cad_forn/.test(sql)) return [{ c: 42, n: 'Receita Federal', d: '00.394.460/0058-87' }];
		if (/plano_financeiro/.test(sql)) return [{ c: 9057, n: 'CBS' }];
		return [];
	});
});

test('o catálogo tem o assunto do DARF com os quatro parâmetros em empresa_parametros', () => {
	const a = ASSUNTOS.darf_cbs;
	expect(a.rotulo).toBe('Contábil: DARF da CBS');
	expect(Object.keys(a.empresa)).toEqual(['darf_cbs_fornecedor', 'darf_cbs_plano_financeiro', 'darf_cbs_centro_custo', 'darf_cbs_forma_pagamento']);
	Object.values(a.empresa).forEach((c) => expect(c).toMatchObject({ tipo: 'cadastro', tabela: 'empresa_parametros', padrao: null }));
});

test('opções com "Em branco", o código e o valor gravado que saiu da lista', async () => {
	const [a] = await parametros.comOpcoes([{ empresa: [
		{ chave: 'darf_cbs_fornecedor', tipo: 'cadastro', cadastro: 'fornecedor_receita' },
		{ chave: 'darf_cbs_plano_financeiro', tipo: 'cadastro', cadastro: 'plano_financeiro' },
		{ chave: 'outro', tipo: 'sn' },
	] }], 1, { darf_cbs_fornecedor: 42, darf_cbs_plano_financeiro: 77 });
	expect(a.empresa[0].opcoes).toEqual({ 0: expect.stringContaining('Em branco'), 42: '42 - Receita Federal (00.394.460/0058-87)' });
	expect(a.empresa[1].opcoes).toEqual({ 0: 'Em branco', 9057: '9057 - CBS', 77: '77 - não está mais na lista (escolha outro)' });
	expect(a.empresa[2]).toEqual({ chave: 'outro', tipo: 'sn' });
});

test('ao gravar, o código precisa estar na lista (o que não mudou passa)', async () => {
	const cat = ASSUNTOS.darf_cbs.empresa;
	expect(await parametros.conferir(cat, { darf_cbs_fornecedor: 42, darf_cbs_plano_financeiro: null }, 1)).toEqual([]);
	expect(await parametros.conferir(cat, { darf_cbs_fornecedor: 7 }, 1)).toEqual(['Fornecedor do título do DARF (Receita Federal): escolha um item da lista (o código 7 não serve)']);
	expect(await parametros.conferir(cat, { darf_cbs_plano_financeiro: 77 }, 1, { darf_cbs_plano_financeiro: 77 })).toEqual([]);
});
