/*
 * Testes dos Parâmetros de bloqueio de vendas (services/vendas/bloqueio_venda), sem banco: linha → tela, tela →
 * colunas (S/N, dias, valores, percentuais), bloqueio que liga a mensagem, colunas que o banco não tem e o log.
 * A leitura e a gravação foram testadas no banco real (aguia), voltando os valores de antes.
 * Rodar: npx jest test/vendas/bloqueio_venda
 */
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (criar) => { let c; return () => c || (c = criar()); } }));

const { CAMPOS, MOMENTOS, COLUNAS } = require('../../services/vendas/bloqueio_venda/campos');
const regras = require('../../services/vendas/bloqueio_venda/regras');
const { paraLog } = require('../../controllers/vendas/bloqueio_venda');

describe('campos', () => {
	test('cobrem as 43 colunas que o desktop grava, sem repetir', () => {
		expect(COLUNAS.length).toBe(43);
		expect(new Set(COLUNAS).size).toBe(43);
		expect(MOMENTOS.map((m) => m.mensagem)).toEqual(['ORC_INICIO_MSG', 'ORC_FIM_MSG', 'FIN_ORC_MSG', 'FIN_PED_MSG', 'FAT_INICIO_MSG', 'FAT_FIM_MSG', 'ORDEM_FAT_MSG', 'ALT_PED_MSG']);
	});
});

describe('paraTela', () => {
	test('banco sem a linha: tudo desligado e zerado', () => {
		const t = regras.paraTela(null);
		expect(t.campos.cliente_bloqueado).toBe('N');
		expect(t.campos.dias_atraso).toBe(0);
		expect(t.momentos.fin_pedido).toEqual({ mensagem: 'N', bloqueio: 'N' });
	});

	test('converte a linha gravada (decimais em texto, float antigo)', () => {
		const t = regras.paraTela({ BLOQUEADO: 'S', LIMITE_DIAS: 3, CHEQ_CARTEIRA: '100000.00', MARGEM_MIN: 12.3456, FIN_PED_MSG: 'S', FIN_PED_BLOQ: 'S' });
		expect(t.campos).toMatchObject({ cliente_bloqueado: 'S', dias_atraso: 3, cheques_carteira: 100000, margem_minima: 12.346 });
		expect(t.momentos.fin_pedido).toEqual({ mensagem: 'S', bloqueio: 'S' });
	});

	test('valor negativo gravado (estouro no desktop) aparece como 0, que é o que ele já valia', () => {
		expect(regras.paraTela({ DIAS_INATIVIDADE: -1530494976, LIMITE_DIAS: 999999 }).campos).toMatchObject({ dias_sem_comprar: 0, dias_atraso: 999999 });
	});
});

describe('normalizar', () => {
	const corpo = (campos = {}, momentos = {}) => ({ campos, momentos });

	test('S/N pelo valor (o desktop gravava a posição do combo) e números com vírgula', () => {
		const c = regras.normalizar(corpo({ cliente_bloqueado: true, dias_atraso: '5', cheques_carteira: '1.500,50', desconto_maximo: '10,5', margem_minima: '2,125' }));
		expect(c).toMatchObject({ BLOQUEADO: 'S', INATIVO: 'N', LIMITE_DIAS: 5, CHEQ_CARTEIRA: 1500.5, DESC_MAXIMO: 10.5, MARGEM_MIN: 2.125 });
	});

	test('o bloqueio numa etapa liga a mensagem', () => {
		const c = regras.normalizar(corpo({}, { fin_pedido: { bloqueio: 'S', mensagem: 'N' }, orcamento_inicio: { mensagem: 'S' } }));
		expect(c).toMatchObject({ FIN_PED_BLOQ: 'S', FIN_PED_MSG: 'S', ORC_INICIO_MSG: 'S', ORC_INICIO_BLOQ: 'N', ALT_PED_MSG: 'N' });
	});

	test('limites: dias inteiros, percentual até 100, sem negativos; todos os problemas de uma vez', () => {
		try {
			regras.normalizar(corpo({ dias_atraso: '1,5', desconto_maximo: 120, cheques_carteira: -1 }));
			throw new Error('não recusou');
		} catch (e) {
			expect(e.status).toBe(422);
			expect(e.detalhes).toHaveLength(3);
			expect(e.detalhes[0]).toContain('Recebimentos atrasados há mais de: informe um número inteiro de dias');
		}
	});

	test('colunas que o banco não tem ficam de fora (37 bancos sem CONTROLE_SUCATA)', () => {
		const tem = new Set(COLUNAS.filter((c) => !['CONTROLE_SUCATA', 'MAXIMO_VARIACAO_ABAIXO'].includes(c)));
		const c = regras.normalizar(corpo({ controle_sucata: 'S', variacao_maxima: 5 }), tem);
		expect(c).not.toHaveProperty('CONTROLE_SUCATA');
		expect(c).not.toHaveProperty('MAXIMO_VARIACAO_ABAIXO');
		expect(Object.keys(c)).toHaveLength(41);
	});
});

describe('log', () => {
	test('uma linha por assunto e as etapas', () => {
		const t = { ...regras.paraTela({ BLOQUEADO: 'S', LIMITE_DIAS: 3, DESC_MAXIMO: 10, ORC_INICIO_MSG: 'S', FIN_PED_MSG: 'S', FIN_PED_BLOQ: 'S' }), indisponiveis: ['controle_sucata'] };
		const l = paraLog(t);
		expect(l.cliente).toContain('Cliente bloqueado no cadastro: sim');
		expect(l.cliente).toContain('Recebimentos atrasados há mais de: 3 dia(s)');
		expect(l.cliente).not.toContain('sucata');
		expect(l.precos).toContain('Desconto máximo: 10,00%');
		expect(l.momentos).toContain('Início do orçamento: só mensagem');
		expect(l.momentos).toContain('Finalizar pedido (F9): bloqueia');
		expect(CAMPOS.filter((c) => c.opcional).map((c) => c.coluna)).toEqual(['CONTROLE_SUCATA', 'MAXIMO_VARIACAO_ABAIXO']);
	});
});
