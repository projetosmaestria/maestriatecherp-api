/*
 * Colunas da grid e filtro avançado da Pesagem (services/vendas/pesagem/catalogo.js).
 * Rodar: npx jest test/vendas/pesagem
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn(), transaction: (fn) => fn('TR') }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));

const catalogo = require('../../services/vendas/pesagem/catalogo');
const regras = require('../../services/vendas/pesagem/regras');
const { catalogoPublico, colunasPadrao } = require('../../utils/colunas_grid');

test('as colunas padrão trazem as da lista do desktop e a ordenação de cada uma existe', () => {
	expect(colunasPadrao(catalogo.COLUNAS)).toEqual(expect.arrayContaining(['codigo', 'nota', 'peso_1', 'peso_2', 'peso', 'diferenca']));
	for (const c of catalogoPublico(catalogo.COLUNAS).filter((x) => x.ordem)) {
		expect(regras.normalizarFiltros({ ordem: JSON.stringify([{ campo: c.ordem, ordem: 'asc' }]) }, '2026-12-17').ordem).toEqual({ campo: c.ordem, direcao: 'asc' });
	}
});

test('filtro avançado: parametrizado, com o valor padrão da coluna que o banco não tem', () => {
	const f = catalogo.compilar({ op: 'E', itens: [{ campo: 'placa', operador: 'contem', valor: 'abc-12' }, { campo: 'valor_ticket', operador: 'maior', valor: 10 }] }, (n) => (n === 'VALOR_TIKET' ? '0' : `p.${n}`));
	expect(f.repl).toEqual({ fa0: '%ABC12%', fa1: 10 });
	expect(f.sql).toMatch(/COALESCE\(0, 0\) > :fa1/);
	expect(catalogo.compilar('', (n) => n)).toBeNull();
});

test('filtro inválido responde 422 e os filtros prontos compilam', () => {
	let erro;
	try { catalogo.compilar({ op: 'E', itens: [{ campo: 'senha', operador: 'igual', valor: 1 }] }); } catch (e) { erro = e; }
	expect(erro).toMatchObject({ status: 422 });
	for (const a of catalogo.ATALHOS) expect(catalogo.compilar(a.definicao).sql).toBeTruthy();
	const pub = catalogo.publico();
	expect(pub.campos.find((c) => c.campo === 'situacao').opcoes).toHaveLength(4);
	expect(JSON.stringify(pub)).not.toMatch(/DATA_PESAGEM/);
});
