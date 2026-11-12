const r = require('../../services/vendas/servico_cadastro/regras');
const { CLASSIFICACOES, porCodigo } = require('../../services/vendas/servico_cadastro/classificacoes');

/* Regras puras do cadastro de serviços: conferência do corpo e texto do histórico. */

const atual = {
	codigo: 7, descricao: 'Troca de óleo', grupo: 2, grupo_nome: 'MECÂNICA', tipo_servico: 0, modelo: 0, marca: 0, valor: 80, custo_medio: 30.5,
	ultimo_custo: 31, garantia: 3, ativo: 'S', outro_codigo: 'TO-1', classificacao: '0000',
};
const problemas = (fn) => { try { fn(); return []; } catch (e) { return e.detalhes; } };

describe('normalizar', () => {
	test('novo serviço: colunas de cad_serv, valores da tela em formato brasileiro', () => {
		expect(r.normalizar({ descricao: '  Alinhamento   e balanceamento ', grupo: '2', valor: '1.234,5', custo_medio: '10,1234567', garantia: '6', classificacao: '0101' })).toEqual({
			APLICACAO: 'Alinhamento e balanceamento', GRUPO: 2, MODELO: 0, MARCA: 0, TIPO_SERV: 0, VALOR: 1234.5, CUSTO_MEDIO: 10.1234567, ULT_CUSTO: 0,
			GARANTIA: 6, ATIVO: 'S', OUTRO_COD: '', CODIGO_ITEM_DOCUMENTO_FISCAL: '0101',
		});
	});

	test('alteração parcial (mini-cadastro): o que não vem fica como está', () => {
		const c = r.normalizar({ valor: 95 }, atual);
		expect(c).toMatchObject({ APLICACAO: 'Troca de óleo', GRUPO: 2, VALOR: 95, CUSTO_MEDIO: 30.5, GARANTIA: 3, OUTRO_COD: 'TO-1' });
	});

	test('aceita "aplicacao" (nome do desktop) e troca a pontuação tipográfica para latin1', () => {
		expect(r.normalizar({ aplicacao: 'Serviço “premium” — 1', grupo: 1 }).APLICACAO).toBe('Serviço "premium" - 1');
	});

	test('obrigatórios e limites', () => {
		const p = problemas(() => r.normalizar({ descricao: '', grupo: 0, valor: -1, garantia: 1000, outro_codigo: 'x'.repeat(21), classificacao: '9999' }));
		expect(p).toEqual(expect.arrayContaining([
			'Informe a descrição do serviço.', 'Escolha o grupo do serviço.', expect.stringMatching(/^Preço de venda/), expect.stringMatching(/^Garantia/),
			expect.stringMatching(/^Outro código/), expect.stringMatching(/Classificação do item de documento fiscal 9999/),
		]));
	});

	test('oficina exige o modelo', () => {
		expect(problemas(() => r.normalizar({ descricao: 'X', grupo: 1 }, null, { oficina: true }))[0]).toMatch(/modelo/i);
		expect(r.normalizar({ descricao: 'X', grupo: 1, modelo: 5 }, null, { oficina: true }).MODELO).toBe(5);
	});

	test('situação: N ou false inativam; o resto é ativo', () => {
		expect(r.normalizar({ descricao: 'X', grupo: 1, ativo: 'n' }).ATIVO).toBe('N');
		expect(r.normalizar({ descricao: 'X', grupo: 1, ativo: false }).ATIVO).toBe('N');
		expect(r.normalizar({ descricao: 'X', grupo: 1, ativo: 'S' }).ATIVO).toBe('S');
	});
});

test('histórico com os rótulos da tela', () => {
	const log = r.paraLog({ ...atual, classificacao: '0101' });
	expect(log).toMatchObject({ grupo: '2 - MECÂNICA', valor: '80,00', garantia: '3', situacao: 'Ativo', classificacao: '0101 - Assinatura de serviços de telefonia' });
	expect(r.ROTULOS.garantia).toBe('Garantia (meses)');
});

test('tabela de classificação dos modelos 21 e 22: a do desktop', () => {
	expect(CLASSIFICACOES).toHaveLength(92);
	expect(porCodigo.get('0000')).toBe('Serviço não informado');
	expect(new Set(CLASSIFICACOES.map(([c]) => c)).size).toBe(92);
});
