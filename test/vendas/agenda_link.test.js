/*
 * Testes do link de agendamento da Agenda (services/vendas/agenda/link_regras), sem banco: configuração, horários
 * livres (antecedência, janela, intervalo, limite por dia, ocupados), pedido, convite (.ics) e e-mails.
 * Rodar: npx jest test/vendas/agenda_link
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));

const R = require('../../services/vendas/agenda/link_regras');

const falha = (fn) => { try { fn(); } catch (e) { return e; } throw new Error('não lançou'); };
const min = (t) => R.minutosDe(t);
// 2026-12-14 é segunda-feira
const base = {
	link: { antecedencia: 60, janela: 30, intervalo: 0, limiteDia: 0 },
	horarios: [{ dia: 1, inicio: 9 * 60, fim: 11 * 60 }],
	duracao: 30,
	agora: min('2026-12-14 08:00'),
	inicio: '2026-12-14',
	dias: 1,
};
const livres = (extra = {}) => R.horariosLivres({ ...base, ...extra })[0];

describe('tempo', () => {
	test('minutos como UTC, ida e volta, dia da semana e extenso', () => {
		expect(R.deMinutos(min('2026-12-14 09:30')).completo).toBe('2026-12-14 09:30:00');
		expect(R.diaDaSemana(min('2026-12-14 00:00'))).toBe(1);
		expect(R.minutosDe('2026-02-30 10:00')).toBeNull();
		expect(R.periodoPorExtenso('2026-12-15 10:00:00', '2026-12-15 10:30:00')).toBe('terça-feira, 15 de dezembro de 2026, das 10:00 às 10:30 (horário de Brasília)');
	});
	test('agora de Brasília independe do fuso do servidor', () => {
		expect(R.deMinutos(R.agoraBrasilia(new Date('2026-12-14T15:20:00Z'))).completo).toBe('2026-12-14 12:20:00');
	});
});

describe('horariosLivres', () => {
	test('faixa do dia em passos de 30 minutos', () => {
		expect(livres()).toEqual({ data: '2026-12-14', horarios: ['09:00', '09:30', '10:00', '10:30'] });
	});
	test('antecedência mínima corta o começo do dia', () => {
		expect(livres({ agora: min('2026-12-14 08:45') }).horarios).toEqual(['10:00', '10:30']);
	});
	test('ocupados e intervalo entre reuniões', () => {
		const ocupados = [{ inicio: '2026-12-14 09:30:00', fim: '2026-12-14 10:00:00' }];
		expect(livres({ ocupados }).horarios).toEqual(['09:00', '10:00', '10:30']);
		expect(livres({ ocupados, link: { ...base.link, intervalo: 15 } }).horarios).toEqual(['10:30']);
	});
	test('limite por dia lota o dia; dia sem faixa fica vazio', () => {
		expect(livres({ link: { ...base.link, limiteDia: 2 }, porDia: { '2026-12-14': 2 } }).horarios).toEqual([]);
		expect(livres({ inicio: '2026-12-15' }).horarios).toEqual([]);
	});
	test('duração de 45 minutos usa passos de 15', () => {
		expect(livres({ duracao: 45 }).horarios).toEqual(['09:00', '09:15', '09:30', '09:45', '10:00', '10:15']);
	});
	test('janela de dias e dias passados', () => {
		const r = R.horariosLivres({ ...base, link: { ...base.link, janela: 2 }, inicio: '2026-12-10', dias: 7 });
		expect(r.map((d) => d.data)).toEqual(['2026-12-14', '2026-12-15', '2026-12-16']);
	});
	test('horarioDisponivel confere um horário', () => {
		expect(R.horarioDisponivel(min('2026-12-14 10:00'), base)).toBe(true);
		expect(R.horarioDisponivel(min('2026-12-14 10:15'), base)).toBe(false);
		expect(R.horarioDisponivel(min('2026-12-14 10:00'), { ...base, ocupados: [{ inicio: '2026-12-14 10:00:00', fim: '2026-12-14 10:30:00' }] })).toBe(false);
	});
});

describe('normalizarConfiguracao', () => {
	const valida = { ativo: true, horarios: [{ dia: 1, inicio: '09:00', fim: '12:00' }], tipos: [{ titulo: 'Reunião', duracao: 30 }] };
	test('válida, com os padrões', () => {
		const c = R.normalizarConfiguracao(valida);
		expect(c).toMatchObject({ ativo: true, antecedencia: 240, janela: 30, intervalo: 0, limiteDia: 0 });
		expect(c.horarios).toEqual([{ dia: 1, inicio: 540, fim: 720 }]);
		expect(c.tipos[0]).toMatchObject({ titulo: 'Reunião', duracao: 30, confirmarAutomatico: false, ativo: true });
	});
	test('erros juntos: sobreposição, fim antes do início, duração e números', () => {
		const e = falha(() => R.normalizarConfiguracao({
			ativo: true, antecedencia_min: -1, dias_janela: 0,
			horarios: [{ dia: 1, inicio: '09:00', fim: '12:00' }, { dia: 1, inicio: '11:00', fim: '13:00' }, { dia: 2, inicio: '10:00', fim: '09:00' }],
			tipos: [{ titulo: '', duracao: 7 }],
		}));
		expect(e.status).toBe(422);
		expect(e.message).toMatch(/Antecedência/);
		expect(e.message).toMatch(/Dias à frente/);
		expect(e.message).toMatch(/se sobrepõem/);
		expect(e.message).toMatch(/deve ser depois do início/);
		expect(e.message).toMatch(/informe o título/);
		expect(e.message).toMatch(/de 5 em 5/);
	});
	test('link ativo exige tipo ativo e horário; inativo não', () => {
		expect(falha(() => R.normalizarConfiguracao({ ativo: true, horarios: [], tipos: [] })).message).toMatch(/tipo de reunião ativo.*horário livre/);
		expect(R.normalizarConfiguracao({ ativo: false }).ativo).toBe(false);
	});
	test('configuração inicial é válida', () => {
		expect(() => R.normalizarConfiguracao({ ...R.configuracaoInicial('Ana'), ativo: true })).not.toThrow();
	});
});

describe('pedido', () => {
	test('válido, e-mail em minúsculas', () => {
		const p = R.normalizarPedido({ nome: ' Ana ', email: 'Ana@Exemplo.com', tipo: 3, inicio: '2026-12-14T10:00' });
		expect(p).toMatchObject({ nome: 'Ana', email: 'ana@exemplo.com', tipo: 3, inicio: min('2026-12-14 10:00') });
	});
	test('erros juntos', () => {
		const e = falha(() => R.normalizarPedido({ email: 'x', telefone: 'abc' }));
		expect(e.status).toBe(422);
		expect(e.message).toMatch(/nome.*e-mail.*telefone.*tipo.*horário/);
	});
	test('assunto e descrição do compromisso', () => {
		const s = { id: 9, nome: 'Ana', email: 'ana@exemplo.com', telefone: '', empresa: 'ACME', assunto: '', tipo_titulo: 'Demonstração', mensagem: 'Oi' };
		expect(R.assuntoCompromisso(s)).toBe('Demonstração - Ana');
		expect(R.descricaoCompromisso(s)).toMatch(/código 9[\s\S]*Empresa: ACME[\s\S]*Mensagem:\nOi/);
	});
});

describe('convite e e-mails', () => {
	test('.ics em UTC (Brasília + 3h), com escape e método', () => {
		const ics = R.convite({
			uid: 'u1', inicio: '2026-12-14 10:00:00', fim: '2026-12-14 10:30:00', titulo: 'Reunião, teste', local: 'Online',
			organizador: { nome: 'Bia', email: 'bia@x.com' }, convidado: { nome: 'Ana', email: 'ana@x.com' }, agora: new Date('2026-12-01T00:00:00Z'),
		});
		expect(ics).toMatch(/DTSTART:20261214T130000Z/);
		expect(ics).toMatch(/DTEND:20261214T133000Z/);
		expect(ics).toMatch(/SUMMARY:Reunião\\, teste/);
		expect(ics).toMatch(/METHOD:REQUEST/);
		expect(R.convite({ uid: 'u1', inicio: '2026-12-14 10:00:00', fim: '2026-12-14 10:30:00', titulo: 'x', metodo: 'CANCEL' })).toMatch(/STATUS:CANCELLED/);
	});
	test('textos com escape e link de cancelamento', () => {
		const s = { nome: '<Ana>', inicio: '2026-12-14 10:00:00', fim: '2026-12-14 10:30:00', tipo_titulo: 'Reunião', local: '', motivo: 'Viagem' };
		const m = R.email('recebido', { s, colaborador: 'Bia', empresa: 'ACME', linkCancelar: 'https://x/agendar/c/cancelar/t' });
		expect(m.assunto).toBe('Recebemos o seu pedido de reunião com Bia');
		expect(m.html).toMatch(/&lt;Ana&gt;/);
		expect(m.html).toMatch(/cancelar\/t/);
		expect(R.email('recusado', { s, colaborador: 'Bia' }).html).toMatch(/Motivo: Viagem/);
	});
});
