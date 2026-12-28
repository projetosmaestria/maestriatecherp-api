/*
 * Filtro avançado das listas de Vendas (services/vendas/filtro_lista.js) e os catálogos das telas de comissão
 * marketplace, conta corrente do vendedor e acerto ambulante (sem banco).
 */
jest.mock('../../services/financeiro/baixa/banco', () => {
	class ErroBaixa extends Error { constructor(status, message, detalhes) { super(message); this.status = status; this.detalhes = detalhes; } }
	return { ErroBaixa };
});
const { compilar } = require('../../utils/filtro_avancado');
const filtroLista = require('../../services/vendas/filtro_lista');

const catalogo = (tela) => require(`../../services/vendas/${tela}/catalogo`);
const BD = { PRI: 'pri', PUB: 'pub' };
const TELAS = {
	tipo_lancamento_comissao: () => catalogo('tipo_lancamento_comissao').campos(BD),
	regra_comissao_marketplace: () => catalogo('regra_comissao_marketplace').campos(BD),
	gestao_comissao_marketplace: () => catalogo('gestao_comissao_marketplace').campos(),
	conta_corrente_vendedor: () => catalogo('conta_corrente_vendedor').campos(BD),
	acerto_ambulante: () => catalogo('acerto_ambulante').campos(BD),
};
const filtro = (campo, operador, valor) => JSON.stringify({ op: 'E', itens: [{ campo, operador, valor }] });

describe('filtro_lista', () => {
	const campos = { valor: { rotulo: 'Valor', grupo: 'G', tipo: 'numero', sql: 'a.VALOR' } };
	const base = { sql: 'a.ID > 0', params: { t: 1 } };

	test('sem filtro devolve as condições da lista', () => {
		expect(filtroLista.aplicar(base, undefined, campos)).toBe(base);
		expect(filtroLista.aplicar(base, JSON.stringify({ op: 'E', itens: [] }), campos)).toBe(base);
	});
	test('acrescenta o filtro sem perder os parâmetros da lista', () => {
		const r = filtroLista.aplicar(base, filtro('valor', 'maior', 10), campos);
		expect(r.sql).toBe('a.ID > 0 AND ((COALESCE(a.VALOR, 0) > :fa0))');
		expect(r.params).toEqual({ t: 1, fa0: 10 });
		expect(base.params).toEqual({ t: 1 });
	});
	test('grupo "qualquer uma" fica entre parênteses, para não abrir as condições da lista', () => {
		const def = { op: 'OU', itens: [{ campo: 'valor', operador: 'igual', valor: 1 }, { campo: 'valor', operador: 'igual', valor: 2 }] };
		expect(filtroLista.aplicar(base, JSON.stringify(def), campos).sql).toMatch(/^a\.ID > 0 AND \(.* OR .*\)$/);
	});
	test('filtro inválido responde 422', () => {
		for (const avancado of ['{', filtro('nao_existe', 'igual', 1), filtro('valor', 'contem', 'x')]) {
			let erro; try { filtroLista.aplicar(base, avancado, campos); } catch (e) { erro = e; }
			expect(erro && erro.status).toBe(422);
		}
	});
	test('contagem e catálogo da tela (sem o SQL, com as opções)', () => {
		expect([filtroLista.somenteTotal({ somente_total: '1' }), filtroLista.somenteTotal({}), filtroLista.somenteTotal()]).toEqual([true, false, false]);
		const r = filtroLista.paraTela({ tipo: { rotulo: 'Tipo', grupo: 'G', tipo: 'lista', sql: 'a.SEGREDO' } }, { tipo: [{ valor: 'A', texto: 'Aa' }] }, [{ nome: 'x' }]);
		expect(r.campos[0]).toMatchObject({ campo: 'tipo', opcoes: [{ valor: 'A', texto: 'Aa' }] });
		expect(JSON.stringify(r)).not.toContain('SEGREDO');
		expect(r.atalhos).toEqual([{ nome: 'x' }]);
	});
});

describe.each(Object.keys(TELAS))('catálogo de %s', (tela) => {
	const campos = TELAS[tela]();
	test('os filtros prontos compilam', () => {
		catalogo(tela).ATALHOS.forEach((a) => expect(compilar(a.definicao, campos).sql).not.toBe(''));
	});
	test('toda lista tem opções e "não preenchido" que não compara texto com número', () => {
		const opcoes = catalogo(tela).opcoes(tela === 'tipo_lancamento_comissao' ? {} : [{ codigo: 1, texto: '001 - EMPRESA' }]);
		Object.entries(campos).filter(([, c]) => c.tipo === 'lista').forEach(([chave, c]) => {
			expect(opcoes[chave] && opcoes[chave].length).toBeGreaterThan(0);
			if (!/^[a-z]+\.[A-Z_]+$/.test(c.sql)) expect(c.semValor).toBeTruthy();
		});
	});
	test('está em TELAS dos filtros salvos', () => {
		const fonte = require('fs').readFileSync(require.resolve('../../controllers/geral/filtro_salvo'), 'utf8');
		expect(fonte).toContain(`\t${tela}: () => {`);
	});
});

test('regra: item específico só vale com a lista em uso', () => {
	const { sql } = compilar(filtro('item_marca', 'contem', 'x'), TELAS.regra_comissao_marketplace());
	expect(sql).toContain("a.APLIC_PRODUTO = 'E' AND a.SUBAPLIC_PROD = 'M'");
});
test('coluna que o banco não tem fica fora do catálogo', () => {
	const regra = catalogo('regra_comissao_marketplace').campos(BD, (c) => c !== 'APLIC_VENDEDOR' && c !== 'TIPO_REGRA');
	expect(Object.keys(regra)).not.toEqual(expect.arrayContaining(['aplic_vendedores']));
	expect(regra.item_vendedor).toBeUndefined();
	expect(regra.tipo_regra).toBeUndefined();
	expect(regra.descricao).toBeDefined();
	expect(catalogo('gestao_comissao_marketplace').campos(() => false).id_interna).toBeUndefined();
});
