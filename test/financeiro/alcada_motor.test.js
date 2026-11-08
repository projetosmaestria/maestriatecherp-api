// Regras puras do motor de alçadas (sem banco): faixa de valor, quem decide a etapa e o hash da trilha
const motor = require('../../services/financeiro/alcada/motor');

const { indicePorValor, hashDaLinha } = motor._internos;
const NIVEIS = [
	{ id: 1, codigo: 'N1', ordem: 1, valor_min: 0, valor_max: 5000 },
	{ id: 2, codigo: 'N2', ordem: 2, valor_min: 5000.01, valor_max: 20000 },
	{ id: 3, codigo: 'N3', ordem: 3, valor_min: 20000.01, valor_max: 0 },
];

describe('nível pelo valor', () => {
	test('cada faixa', () => {
		expect(indicePorValor(NIVEIS, 100)).toBe(0);
		expect(indicePorValor(NIVEIS, 5000)).toBe(0);
		expect(indicePorValor(NIVEIS, 5000.01)).toBe(1);
		expect(indicePorValor(NIVEIS, 20000)).toBe(1);
		expect(indicePorValor(NIVEIS, 84320)).toBe(2);
	});
	test('faixas com buraco: o maior nível cujo mínimo o valor alcança', () => {
		const comBuraco = [{ ...NIVEIS[0], valor_max: 1000 }, { ...NIVEIS[1], valor_min: 2000 }, NIVEIS[2]];
		expect(indicePorValor(comBuraco, 1500)).toBe(0);
		expect(indicePorValor(comBuraco, 2500)).toBe(1);
	});
});

describe('quem decide a etapa', () => {
	const etapaN1 = { nivel_id: 1, ordem: 1 };
	const etapaN3 = { nivel_id: 3, ordem: 3 };
	test('aprovador do próprio nível', () => {
		const meus = [{ nivel: NIVEIS[0], plena: false }];
		expect(motor.vinculoParaEtapa(meus, etapaN1).nivel.codigo).toBe('N1');
		expect(motor.vinculoParaEtapa(meus, etapaN3)).toBeNull();
	});
	test('plena decide etapas abaixo do próprio nível; compartilhada não', () => {
		expect(motor.vinculoParaEtapa([{ nivel: NIVEIS[1], plena: true }], etapaN1).nivel.codigo).toBe('N2');
		expect(motor.vinculoParaEtapa([{ nivel: NIVEIS[1], plena: false }], etapaN1)).toBeNull();
		expect(motor.vinculoParaEtapa([{ nivel: NIVEIS[1], plena: true }], etapaN3)).toBeNull();
	});
	test('prefere o vínculo do próprio nível ao pleno de cima', () => {
		const meus = [{ nivel: NIVEIS[2], plena: true }, { nivel: NIVEIS[0], plena: false }];
		expect(motor.vinculoParaEtapa(meus, etapaN1).nivel.codigo).toBe('N1');
	});
});

describe('hash da trilha', () => {
	const linha = {
		HASH_ANTERIOR: 'a'.repeat(64), PAGAR_ID: 10, CICLO: 1, ACAO: 'APROVOU', NIVEL_ID: 2, USUARIO_ID: 3, TITULAR_ID: 0, ORIGEM: 'APP',
		DISPOSITIVO: 'iPhone', IP: '10.0.0.1', DATA_HORA: '2026-11-08 10:00:00', VALOR: 12480.5, FORNECEDOR: 7, FORNECEDOR_NOME: 'Elétrica Sul',
		MOTIVO: '', DETALHE: null, ASSINATURA: '',
	};
	test('determinístico e sensível a qualquer campo', () => {
		const h = hashDaLinha(linha);
		expect(h).toMatch(/^[0-9a-f]{64}$/);
		expect(hashDaLinha({ ...linha })).toBe(h);
		expect(hashDaLinha({ ...linha, VALOR: 12480.51 })).not.toBe(h);
		expect(hashDaLinha({ ...linha, HASH_ANTERIOR: 'b'.repeat(64) })).not.toBe(h);
		expect(hashDaLinha({ ...linha, USUARIO_ID: 4 })).not.toBe(h);
	});
	test('data vinda do banco como Date ou texto dá o mesmo hash quando o texto é igual', () => {
		expect(hashDaLinha({ ...linha, DATA_HORA: '2026-11-08 10:00:00.000' })).toBe(hashDaLinha(linha));
	});
});
