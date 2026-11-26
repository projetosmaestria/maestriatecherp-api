/*
 * Testes da Agenda (services/vendas/agenda/regras), sem banco: período, colaboradores visíveis (578.05), cores do
 * Delphi, validação do compromisso, lembrete e envolvidos. Leitura e gravação foram testadas nos bancos reais
 * (gravação só com compromissos TESTE, em transação desfeita).
 * Rodar: npx jest test/vendas/agenda
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));

const regras = require('../../services/vendas/agenda/regras');

const falha = (fn) => { try { fn(); } catch (e) { return e; } throw new Error('não lançou'); };
const valido = { assunto: 'Visita', responsavel: 7, inicio: '2026-11-26T09:00', fim: '2026-11-26T10:30' };

describe('período e colaboradores', () => {
	test('período do calendário (fim exclusivo) e limites', () => {
		expect(regras.periodo({ inicio: '2026-11-01', fim: '2026-12-01' })).toEqual({ inicio: '2026-11-01 00:00:00', fim: '2026-12-01 00:00:00' });
		expect(falha(() => regras.periodo({ inicio: '2026-11-01' })).status).toBe(422);
		expect(falha(() => regras.periodo({ inicio: '2026-11-02', fim: '2026-11-01' })).status).toBe(422);
		expect(falha(() => regras.periodo({ inicio: '2026-01-01', fim: '2026-12-31' })).message).toMatch(/92 dias/);
	});
	test('sem a 578.05 só a própria agenda; com ela, os pedidos (ou a própria)', () => {
		expect(regras.colaboradoresVisiveis('3,5', 7, false)).toEqual([7]);
		expect(regras.colaboradoresVisiveis('3,5,3,x', 7, true)).toEqual([3, 5]);
		expect(regras.colaboradoresVisiveis('', 7, true)).toEqual([7]);
	});
});

describe('cores do Delphi (TColor $00BBGGRR)', () => {
	test('ida e volta, branco como padrão e texto legível', () => {
		expect(regras.corParaHex(0x0000ff)).toBe('#ff0000');
		expect(regras.corParaHex(0x8000ff)).toBe('#ff0080');
		expect(regras.corParaHex(0)).toBe('#ffffff');
		expect(regras.corParaHex(null)).toBe('#ffffff');
		expect(regras.hexParaCor('#ff0080')).toBe(0x8000ff);
		expect(regras.hexParaCor('lixo')).toBe(0xffffff);
		expect(regras.corDoTexto('#ffffff')).toBe('#1f2937');
		expect(regras.corDoTexto('#1d4ed8')).toBe('#ffffff');
	});
});

describe('normalizarCompromisso', () => {
	test('válido: datas separadas, lembrete e envolvidos sem o responsável', () => {
		const d = regras.normalizarCompromisso({ ...valido, envolvidos: [7, 8, 8, 9], lembrete: true, minutos_lembrete: 15, texto_lembrete: 'levar proposta', cor: '#00ff00' });
		expect(d.inicio).toEqual({ data: '2026-11-26', hora: '09:00:00', completo: '2026-11-26 09:00:00' });
		expect(d.envolvidos).toEqual([8, 9]);
		expect(d.minutosLembrete).toBe(15);
		expect(d.cor).toBe(0x00ff00);
		expect(regras.dataLembrete(d.inicio, d.minutosLembrete)).toBe('2026-11-26 08:45:00');
		expect(regras.tempoLembrete(90)).toBe('01:30:00');
		expect(regras.minutosDoTempo('01:30:00')).toBe(90);
	});
	test('sem lembrete: antecedência 0 (o aviso do desktop usa o início)', () => {
		const d = regras.normalizarCompromisso({ ...valido, minutos_lembrete: 30 });
		expect(d.lembrete).toBe(false);
		expect(regras.dataLembrete(d.inicio, d.minutosLembrete)).toBe('2026-11-26 09:00:00');
	});
	test('erros juntos: assunto, responsável, término antes do início, relativo inválido', () => {
		const e = falha(() => regras.normalizarCompromisso({ inicio: '2026-11-26T10:00', fim: '2026-11-26T09:00', relativo: 'XYZ', relativo_id: 3 }));
		expect(e.status).toBe(422);
		expect(e.message).toMatch(/assunto/);
		expect(e.message).toMatch(/responsável/);
		expect(e.message).toMatch(/término não pode ser antes/);
		expect(e.message).toMatch(/campanha, oportunidade ou produto/);
	});
	test('relativo sem código é descartado', () => {
		expect(regras.normalizarCompromisso({ ...valido, relativo: 'produto' })).toMatchObject({ relativo: '', relativoId: 0 });
		expect(regras.normalizarCompromisso({ ...valido, relativo: 'produto', relativo_id: 12 })).toMatchObject({ relativo: 'PRODUTO', relativoId: 12 });
	});
});

describe('grupo e envolvidos', () => {
	test('pai do grupo, diferença de envolvidos e participação', () => {
		expect(regras.idDoGrupo({ id: 10, lig_id_agenda: 10 })).toBe(10);
		expect(regras.idDoGrupo({ id: 11, lig_id_agenda: 10 })).toBe(10);
		expect(regras.idDoGrupo({ id: 12, lig_id_agenda: null })).toBe(12);
		expect(regras.diferencaEnvolvidos([1, 2, 3], [2, 3, 4])).toEqual({ incluir: [4], remover: [1], manter: [2, 3] });
		const g = { responsavel: 5, envolvidos: [{ codigo: 6 }] };
		expect(regras.participa(g, 5)).toBe(true);
		expect(regras.participa(g, 6)).toBe(true);
		expect(regras.participa(g, 9)).toBe(false);
	});
});
