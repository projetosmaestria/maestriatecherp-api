/*
 * Documentos fiscais recebidos — regras puras (services/fiscal/dfe/regras.js e avisos.faixaVencimento): espera e bloqueio
 * da NT 2014.002 (137, ultNSU = maxNSU, 656, sem "consultar mesmo assim"), prazos da manifestação (10 dias para a
 * ciência, 90 dias desde 01/06/2026 / 180 antes, prazo reduzido da empresa obrigada, 45 dias do desacordo do CT-e),
 * avisos de prazo do sino e o que cada situação permite manifestar. Sem banco e sem rede.
 * Rodar: npx jest test/fiscal/dfe_regras
 */
const regras = require('../../services/fiscal/dfe/regras');
const { faixaVencimento } = require('../../services/fiscal/dfe/avisos');

const agora = new Date('2026-11-29T10:00:00');
const horas = (h) => new Date(agora.getTime() + h * 3600000);
const diasAtras = (d) => new Date(agora.getTime() - d * 86400000);

describe('NSU e espera (NT 2014.002)', () => {
	test('138 com ultNSU < maxNSU continua sem esperar', () => {
		const r = regras.aposRetorno({ cStat: 138, ultNSU: '000000000000050', maxNSU: '000000000000120' }, {}, agora);
		expect(r).toMatchObject({ continuar: true, proxima: null, bloqueio: null, ultNsu: '50', maxNsu: '120', erro: null });
	});

	test('138 com ultNSU = maxNSU para e espera 1 hora', () => {
		const r = regras.aposRetorno({ cStat: 138, ultNSU: '120', maxNSU: '120' }, {}, agora);
		expect(r.continuar).toBe(false);
		expect(r.proxima).toEqual(horas(1));
	});

	test('137 (nenhum documento) espera 1 hora e mantém o NSU', () => {
		const r = regras.aposRetorno({ cStat: 137, ultNSU: '120', maxNSU: '120' }, { ultNsu: '120' }, agora);
		expect(r).toMatchObject({ continuar: false, ultNsu: '120' });
		expect(r.proxima).toEqual(horas(1));
	});

	test('656 bloqueia 1 hora e não mexe no NSU', () => {
		const r = regras.aposRetorno({ cStat: 656, xMotivo: 'Consumo Indevido', ultNSU: '0', maxNSU: '0' }, { ultNsu: '77', maxNsu: '90' }, agora);
		expect(r).toMatchObject({ continuar: false, ultNsu: '77', maxNsu: '90' });
		expect(r.bloqueio).toEqual(agora);
		expect(r.erro).toMatch(/656/);
	});

	test('outra rejeição não insiste: espera 1 hora e devolve o motivo', () => {
		const r = regras.aposRetorno({ cStat: 593, xMotivo: 'CNPJ difere do certificado' }, { ultNsu: '5' }, agora);
		expect(r).toMatchObject({ continuar: false, ultNsu: '5' });
		expect(r.erro).toBe('593 - CNPJ difere do certificado');
	});

	test('durante o bloqueio do 656 não consulta (nem "mesmo assim"); depois de 1 hora libera', () => {
		const bloqueio = horas(-0.5);
		let p = regras.podeConsultar({ bloqueio }, agora);
		expect(p.pode).toBe(false);
		expect(p.ate).toEqual(new Date(bloqueio.getTime() + 3600000));
		expect(p.motivo).toMatch(/656/);
		p = regras.podeConsultar({ bloqueio: horas(-1.01) }, agora);
		expect(p.pode).toBe(true);
	});

	test('antes da próxima consulta permitida não consulta', () => {
		expect(regras.podeConsultar({ proxima: horas(0.3) }, agora)).toMatchObject({ pode: false });
		expect(regras.podeConsultar({ proxima: horas(-0.1) }, agora)).toMatchObject({ pode: true });
		expect(regras.podeConsultar({ proxima: '0000-00-00 00:00:00' }, agora)).toMatchObject({ pode: true });
		expect(regras.podeConsultar({}, agora)).toMatchObject({ pode: true });
	});
});

describe('prazos da manifestação', () => {
	test('NF-e sem manifestação: ciência em 10 dias e conclusiva em 90 dias (autorizada depois de 01/06/2026)', () => {
		const p = regras.prazos({ tipo: 'NFE', situacao_manifesto: 0, situacao: 'A', autorizacao: diasAtras(6) }, {}, agora);
		expect(p.dias_ciencia).toBe(4);
		expect(p.dias_conclusiva).toBe(84);
		expect(p.pendente).toBe('ciencia');
	});

	test('autorizada antes de 01/06/2026: conclusiva em 180 dias', () => {
		expect(regras.diasConclusiva(new Date('2026-05-20T10:00:00'))).toBe(180);
		expect(regras.diasConclusiva(new Date('2026-06-01T00:00:00'))).toBe(90);
	});

	test('empresa obrigada à manifestação: o prazo reduzido da configuração (entre 10 e 70; sem ele, 20)', () => {
		expect(regras.diasConclusiva(agora, { prazosReduzidos: true, prazoConclusivaDias: 35 })).toBe(35);
		expect(regras.diasConclusiva(agora, { prazosReduzidos: true, prazoConclusivaDias: 5 })).toBe(20);
		const p = regras.prazos({ tipo: 'NFE', situacao_manifesto: 0, situacao: 'A', autorizacao: diasAtras(12) }, { prazosReduzidos: true, prazoConclusivaDias: 20 }, agora);
		expect(p.pendente).toBe('conclusiva');
		expect(p.dias_conclusiva).toBe(8);
	});

	test('com ciência a pendência é a conclusiva; vencida aparece como vencida', () => {
		const p = regras.prazos({ tipo: 'NFE', situacao_manifesto: 2, situacao: 'A', autorizacao: diasAtras(95) }, {}, agora);
		expect(p.pendente).toBe('conclusiva');
		expect(p.vencido).toBe(true);
	});

	test('conclusiva feita ou nota cancelada não tem pendência', () => {
		expect(regras.prazos({ tipo: 'NFE', situacao_manifesto: 1, situacao: 'A', autorizacao: diasAtras(3) }, {}, agora).pendente).toBeNull();
		expect(regras.prazos({ tipo: 'NFE', situacao_manifesto: 0, situacao: 'C', autorizacao: diasAtras(3) }, {}, agora).pendente).toBeNull();
	});

	test('CT-e: desacordo em até 45 dias da autorização', () => {
		const p = regras.prazos({ tipo: 'CTE', situacao_manifesto: 0, situacao: 'A', autorizacao: diasAtras(40) }, {}, agora);
		expect(p.pendente).toBe('desacordo');
		expect(p.dias_desacordo).toBe(5);
	});

	test('sem data de autorização usa a data da consulta ou a emissão', () => {
		const p = regras.prazos({ tipo: 'NFE', situacao_manifesto: 0, situacao: 'A', autorizacao: null, data_consulta: '0000-00-00', emissao: '2026-11-27' }, {}, agora);
		expect(p.base).toBe('2026-11-27');
	});
});

describe('avisos de prazo do sino', () => {
	test('ciência vencendo em até 5 dias avisa uma vez (C5)', () => {
		const doc = { tipo: 'NFE', situacao_manifesto: 0, situacao: 'A', autorizacao: diasAtras(6) };
		expect(regras.avisosDevidos(doc, {}, agora, '')).toEqual(['C5']);
		expect(regras.avisosDevidos(doc, {}, agora, 'C5')).toEqual([]);
		expect(regras.avisosDevidos({ ...doc, autorizacao: diasAtras(2) }, {}, agora, '')).toEqual([]);
	});

	test('conclusiva: aviso de 15 dias e depois o de 5 dias', () => {
		const doc = { tipo: 'NFE', situacao_manifesto: 2, situacao: 'A', autorizacao: diasAtras(80) };
		expect(regras.avisosDevidos(doc, {}, agora, '')).toEqual(['N15']);
		expect(regras.avisosDevidos({ ...doc, autorizacao: diasAtras(86) }, {}, agora, 'N15')).toEqual(['N5']);
		expect(regras.avisosDevidos({ ...doc, autorizacao: diasAtras(86) }, {}, agora, 'N15,N5')).toEqual([]);
	});

	test('CT-e não entra nos avisos de manifestação', () => {
		expect(regras.avisosDevidos({ tipo: 'CTE', situacao_manifesto: 0, situacao: 'A', autorizacao: diasAtras(40) }, {}, agora, '')).toEqual([]);
	});

	test('certificado: faixas de 30, 15 e 5 dias', () => {
		expect(faixaVencimento(40)).toBe('');
		expect(faixaVencimento(30)).toBe('30');
		expect(faixaVencimento(16)).toBe('30');
		expect(faixaVencimento(10)).toBe('15');
		expect(faixaVencimento(5)).toBe('5');
		expect(faixaVencimento(-2)).toBe('5');
		expect(faixaVencimento(null)).toBe('');
	});
});

describe('o que cada situação permite manifestar', () => {
	const nfe = (s, situacao = 'A') => ({ tipo: 'NFE', situacao_manifesto: s, situacao });
	test('ciência só sem manifestação', () => {
		expect(regras.motivoBloqueio(nfe(0), 210210)).toBe('');
		expect(regras.motivoBloqueio(nfe(2), 210210)).toMatch(/ciência só vale/);
	});
	test('conclusivas sem manifestação ou depois da ciência; nunca depois de outra conclusiva', () => {
		[210200, 210220, 210240].forEach((ev) => {
			expect(regras.motivoBloqueio(nfe(0), ev)).toBe('');
			expect(regras.motivoBloqueio(nfe(2), ev)).toBe('');
			expect(regras.motivoBloqueio(nfe(1), ev)).toMatch(/conclusiva/);
			expect(regras.motivoBloqueio(nfe(4), ev)).toMatch(/conclusiva/);
		});
	});
	test('documento cancelado ou denegado não é manifestado', () => {
		expect(regras.motivoBloqueio(nfe(0, 'C'), 210200)).toMatch(/cancelado/);
		expect(regras.motivoBloqueio(nfe(0, 'D'), 210210)).toMatch(/denegado/);
	});
	test('CT-e: só o desacordo e só uma vez', () => {
		expect(regras.motivoBloqueio({ tipo: 'CTE', situacao_manifesto: 0, situacao: 'A' }, 610110)).toBe('');
		expect(regras.motivoBloqueio({ tipo: 'CTE', situacao_manifesto: 3, situacao: 'A' }, 610110)).toMatch(/desacordo/);
		expect(regras.motivoBloqueio({ tipo: 'CTE', situacao_manifesto: 0, situacao: 'A' }, 210200)).toMatch(/desacordo/);
	});
});

describe('prazo que a SEFAZ confere ao receber o evento (NT 2020.001, regra H03, rejeição 596)', () => {
	const doc = (dias, s = 0, tipo = 'NFE') => ({ tipo, situacao_manifesto: s, situacao: 'A', autorizacao: diasAtras(dias) });
	test('ciência só até 10 dias da autorização; depois, a conclusiva continua aceita', () => {
		expect(regras.motivoBloqueio(doc(9), 210210, agora)).toBe('');
		const motivo = regras.motivoBloqueio(doc(11), 210210, agora);
		expect(motivo).toMatch(/10 dias da autorização\) venceu em 28\/11\/2026.*596.*confirmação da operação/);
		expect(regras.motivoBloqueio(doc(11), 210200, agora)).toBe('');
	});
	test('ciência vencida aparece nos prazos sem virar pendência (empresa não obrigada)', () => {
		const p = regras.prazos(doc(11), {}, agora);
		expect(p).toMatchObject({ ciencia_vencida: true, pendente: null });
		expect(regras.prazos(doc(9), {}, agora)).toMatchObject({ ciencia_vencida: false, pendente: 'ciencia' });
	});
	test('conclusivas: 90 dias (autorização desde 01/06/2026); o prazo reduzido da empresa não muda a recusa da SEFAZ', () => {
		expect(regras.motivoBloqueio(doc(89, 2), 210200, agora)).toBe('');
		expect(regras.motivoBloqueio(doc(91, 2), 210240, agora)).toMatch(/90 dias.*596/);
		expect(regras.motivoPrazo({ autorizacao: new Date('2026-05-31T10:00:00') }, 210200, new Date('2026-11-20T10:00:00'))).toBe(''); // antes de 01/06/2026: 180 dias
	});
	test('desacordo do CT-e até 45 dias; sem data nenhuma não bloqueia', () => {
		expect(regras.motivoBloqueio(doc(44, 0, 'CTE'), 610110, agora)).toBe('');
		expect(regras.motivoBloqueio(doc(46, 0, 'CTE'), 610110, agora)).toMatch(/45 dias.*596/);
		expect(regras.motivoPrazo({ tipo: 'NFE' }, 210210, agora)).toBe('');
	});
});
