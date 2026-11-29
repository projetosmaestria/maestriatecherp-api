/*
 * Venda compartilhada (nota com mais de um vendedor em vend_nf): os painéis de vendas do CRM e BI juntam só o vendedor
 * principal (SEQ 1, o mesmo cad_nf.VEND1). Sem isso, cada item da nota se repete uma vez por vendedor e o faturamento,
 * o custo e o lucro saem somados em dobro (na chavencomga, 24% das notas eram compartilhadas em 29/11/2026).
 */
const fs = require('fs');
const path = require('path');

const PASTA = path.join(__dirname, '../../controllers/vendas');
const JUNCAO = /JOIN \$\{pri\(\)\}\.vend_nf (\w+) ON \1\.COD_NF = nf\.CODIGO([^\n]*)/g;

describe('painéis de vendas: vendedor principal da nota', () => {
	const arquivos = fs.readdirSync(PASTA).filter((a) => a.endsWith('.js'));
	const juncoes = [];
	for (const a of arquivos) {
		const fonte = fs.readFileSync(path.join(PASTA, a), 'utf8');
		for (const m of fonte.matchAll(JUNCAO)) juncoes.push({ arquivo: a, alias: m[1], resto: m[2] });
	}

	test('os painéis do CRM e BI juntam vend_nf', () => {
		const comJuncao = new Set(juncoes.map((j) => j.arquivo));
		for (const a of ['painel_vendas.js', 'lucratividade_vendas.js', 'analise_servicos.js', 'produtos_vendas.js', 'clientes_vendas.js',
			'regioes_vendas.js', 'grades_vendas.js', 'cross_sell_vendas.js']) {
			expect(comJuncao.has(a)).toBe(true);
		}
	});

	test.each(juncoes.map((j) => [j.arquivo, j]))('%s junta só o vendedor principal (SEQ 1)', (_, j) => {
		expect(j.resto).toContain(`AND ${j.alias}.SEQ = 1`);
	});
});
