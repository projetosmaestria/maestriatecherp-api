/*
 * PPCP > Cadastros > Horários de trabalho (controllers/ppcp/cadastros/horarios.js + services/ppcp/horario_trabalho.js),
 * sem banco: regras dos turnos (noturno que passa da meia-noite, sobreposição, intervalos), 422 com a lista, 409 tudo ou
 * nada quando o horário está em uso por células/recursos, gravação dos 7 dias e mensagem do 403 (1037).
 * Rodar: npx jest test/ppcp/horario_trabalho
 */
const mockBanco = { query: jest.fn(async () => []), transaction: jest.fn(async (fn) => fn({})) };
jest.mock('../../databases/sq_producao', () => mockBanco);
jest.mock('../../databases/fachada', () => ({ aoAbrirEmpresa: jest.fn() }));
jest.mock('../../services/ppcp/roteiro', () => ({ temColuna: jest.fn(async () => true) }));
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'),
	banco: (n) => `teste_${n}`,
	prefixo: () => 'teste',
	porEmpresa: (criar) => { const o = criar(); return () => o; },
}));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => false),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/usos', () => ({ emUso: jest.fn(async () => []), referenciaBloqueada: () => null, PRINCIPAL: 'teste_principal' }));

const ht = require('../../services/ppcp/horario_trabalho');
const cadastros = require('../../controllers/ppcp/cadastros');
const usos = require('../../utils/usos');
const auditoria = require('../../utils/auditoria');
const { exigir, mensagem } = require('../../middlewares/permissao_ppcp');

const turno = (entrada, saida, intervalo_inicio = '', intervalo_fim = '') => ({ entrada, saida, intervalo_inicio, intervalo_fim });
const resposta = () => {
	const res = {};
	res.status = jest.fn(() => res);
	res.json = jest.fn(() => res);
	return res;
};

describe('regras dos turnos', () => {
	test('comercial: 08:00 às 17:00 com intervalo de 1h = 8h; semana de segunda a sexta = 40h', () => {
		const comercial = [turno('08:00', '17:00', '12:00', '13:00')];
		const r = ht.lerSemana({ segunda: comercial, terca: comercial, quarta: comercial, quinta: comercial, sexta: comercial });
		expect(r.problemas).toEqual([]);
		expect(r.dias.segunda.minutos).toBe(480);
		expect(r.minutosSemana).toBe(2400);
		expect(r.diasTrabalhados).toBe(5);
	});

	test('noturno 22:00 às 06:00 passa da meia-noite: 8h, intervalo depois da meia-noite aceito', () => {
		const r = ht.lerSemana({ segunda: [{}, {}, turno('22:00', '06:00', '02:00', '02:30')] });
		expect(r.problemas).toEqual([]);
		expect(r.dias.segunda.minutos).toBe(450);
		expect(ht.colunasDoDia(r.dias.segunda)).toMatchObject({ ENTRADA3: '22:00:00', SAIDA3: '06:00:00', ENTINTERVALO3: '02:00:00', SAIINTERVALO3: '02:30:00', ENTRADA1: '00:00:00' });
	});

	test('turno que termina à meia-noite (16:00 às 00:00) vale 8h', () => {
		const r = ht.lerSemana({ terca: [{}, turno('16:00', '00:00')] });
		expect(r.problemas).toEqual([]);
		expect(r.dias.terca.minutos).toBe(480);
	});

	test('sem turno: vazio nos dois lados ou 00:00 nos dois', () => {
		const r = ht.lerSemana({ domingo: [turno('', ''), turno('00:00', '00:00')] });
		expect(r.problemas).toEqual([]);
		expect(r.minutosSemana).toBe(0);
	});

	test('turno com só um lado, entrada igual à saída e hora inválida', () => {
		const r = ht.lerSemana({ segunda: [turno('08:00', ''), turno('13:00', '13:00'), turno('25:00', '06:00')] });
		expect(r.problemas).toEqual([
			'Segunda-feira, 1º turno (matutino): informe a entrada e a saída (ou deixe as duas vazias para não ter turno)',
			'Segunda-feira, 2º turno (vespertino): a entrada e a saída são iguais (13:00)',
			'Segunda-feira, 3º turno (noturno): entrada inválida (use HH:MM)',
		]);
	});

	test('intervalo com um lado, fora do turno, invertido e sem turno', () => {
		const r = ht.lerSemana({
			segunda: [turno('08:00', '12:00', '10:00', '')],
			terca: [turno('08:00', '12:00', '12:30', '13:00')],
			quarta: [turno('08:00', '12:00', '11:00', '10:00')],
			quinta: [turno('', '', '10:00', '10:15')],
		});
		expect(r.problemas).toEqual([
			'Segunda-feira, 1º turno (matutino): informe o início e o fim do intervalo (ou deixe os dois vazios)',
			'Terça-feira, 1º turno (matutino): o intervalo 12:30 às 13:00 fica fora do turno 08:00 às 12:00',
			'Quarta-feira, 1º turno (matutino): o intervalo está invertido (fim 10:00 antes do início 11:00)',
			'Quinta-feira, 1º turno (matutino): há intervalo sem entrada e saída do turno',
		]);
	});

	test('turnos sobrepostos no mesmo dia, inclusive o noturno', () => {
		const r = ht.lerSemana({ sexta: [turno('08:00', '14:00'), turno('13:00', '18:00'), turno('17:30', '02:00')] });
		expect(r.problemas).toEqual([
			'Sexta-feira: o 1º turno (08:00 às 14:00) e o 2º turno (13:00 às 18:00) se sobrepõem',
			'Sexta-feira: o 2º turno (13:00 às 18:00) e o 3º turno (17:30 às 02:00) se sobrepõem',
		]);
	});

	test('noturno que avança sobre o 1º turno do dia seguinte (sábado -> domingo também)', () => {
		const r = ht.lerSemana({ sabado: [{}, {}, turno('22:00', '06:00')], domingo: [turno('05:00', '09:00')], segunda: [turno('06:00', '10:00')] });
		expect(r.problemas).toEqual([
			'Sábado: o 3º turno (22:00 às 06:00) termina no dia seguinte e se sobrepõe ao 1º turno de domingo (05:00 às 09:00)',
		]);
	});

	test('turnos que só encostam não se sobrepõem', () => {
		const r = ht.lerSemana({ quarta: [turno('06:00', '14:00'), turno('14:00', '22:00'), turno('22:00', '06:00')], quinta: [turno('06:00', '14:00')] });
		expect(r.problemas).toEqual([]);
		expect(r.dias.quarta.minutos).toBe(1440);
	});

	test('linha do desktop -> tela (00:00 nos dois lados = vazio; NULL vale 00:00)', () => {
		const t = ht.turnosDaLinha({ ENTRADA1: '07:30:00', SAIDA1: '17:48:00', ENTINTERVALO1: '12:00:00', SAIINTERVALO1: '13:30:00', ENTRADA2: '00:00:00', SAIDA2: '00:00:00', ENTRADA3: null, SAIDA3: null });
		expect(t[0]).toEqual(turno('07:30', '17:48', '12:00', '13:30'));
		expect(t[1]).toEqual(turno('', ''));
		expect(t[2]).toEqual(turno('', ''));
		expect(ht.textoTurno(t[0])).toBe('07:30 às 17:48 (intervalo 12:00 às 13:30)');
	});
});

describe('controlador (motor dos cadastros do PPCP)', () => {
	const c = () => cadastros.controlador('horarios');
	beforeEach(() => {
		mockBanco.query.mockReset();
		mockBanco.query.mockImplementation(async (sql) => {
			if (/FROM teste_producao\.horario h/.test(sql) && /WHERE h\.CODIGO = :codigo/.test(sql)) return [{ codigo: 3, descricao: 'Comercial', ativo: 'S' }];
			if (/SELECT MIN\(CODIGO\) c FROM/.test(sql)) return [{ c: null }];
			return [];
		});
	});

	test('422 com a lista de problemas (descrição e turnos) e nada gravado', async () => {
		const res = resposta();
		await c().create({ body: { descricao: '', dias: { segunda: [turno('08:00', '')] } } }, res);
		expect(res.status).toHaveBeenCalledWith(422);
		expect(res.json.mock.calls[0][0].erros).toEqual([
			'Informe a descrição',
			'Segunda-feira, 1º turno (matutino): informe a entrada e a saída (ou deixe as duas vazias para não ter turno)',
		]);
		expect(mockBanco.transaction).not.toHaveBeenCalled();
	});

	test('inclusão grava o horário e uma linha por dia (7) na mesma transação, com auditoria', async () => {
		mockBanco.query.mockImplementation(async (sql, opts = {}) => {
			if (/^INSERT INTO teste_producao\.horario /.test(sql.trim())) return [3, 1];
			if (/FROM teste_producao\.horario h/.test(sql)) return [{ codigo: 3, descricao: 'Noturno', ativo: 'S' }];
			if (/SELECT MIN\(CODIGO\) c FROM/.test(sql)) return [{ c: null }];
			return [];
		});
		const res = resposta();
		await c().create({ body: { descricao: 'Noturno', ativo: 'S', dias: { segunda: [{}, {}, turno('22:00', '06:00')] } } }, res);
		const sqls = mockBanco.query.mock.calls.map(([s]) => s.trim());
		expect(sqls.find((s) => s.startsWith('INSERT INTO teste_producao.horario ('))).toMatch(/`Descricao`, `ATIVO`/);
		const dias = sqls.filter((s) => /^INSERT INTO teste_producao\.horario(domingo|segunda|terca|quarta|quinta|sexta|sabado) /.test(s));
		expect(dias).toHaveLength(7);
		const segunda = mockBanco.query.mock.calls.find(([s]) => /INSERT INTO teste_producao\.horariosegunda/.test(s));
		expect(segunda[1].replacements).toMatchObject({ ENTRADA3: '22:00:00', SAIDA3: '06:00:00', codigo: 3 });
		expect(mockBanco.transaction).toHaveBeenCalledTimes(1);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'horario', acao: 'I', registroId: 3 }));
		expect(res.status).not.toHaveBeenCalled();
	});

	test('409 tudo ou nada: em uso por células/recursos, nenhum é excluído (nem os dias)', async () => {
		usos.emUso.mockResolvedValueOnce([]).mockResolvedValueOnce(['2 célula(s) de trabalho', '1 recurso(s)']);
		const res = resposta();
		await c().delete({ params: { id: '4,3' } }, res);
		expect(res.status).toHaveBeenCalledWith(409);
		const corpo = res.json.mock.calls[0][0];
		expect(corpo.message).toMatch(/Nenhum horário de trabalho foi excluído/);
		expect(corpo.message).toMatch(/inative o cadastro/);
		expect(corpo.bloqueados[0]).toMatch(/2 célula\(s\) de trabalho, 1 recurso\(s\)/);
		expect(mockBanco.query.mock.calls.some(([s]) => /^\s*DELETE/.test(s))).toBe(false);
		// Usos conferidos: células e recursos pelo CALENDARIO
		const consultas = usos.emUso.mock.calls[0][0].map((u) => u.sql).join(' ');
		expect(consultas).toMatch(/celulas_trab WHERE CALENDARIO = :codigo/);
		expect(consultas).toMatch(/recursos WHERE CALENDARIO = :codigo/);
	});

	test('exclusão sem uso apaga as 7 linhas dos dias e o horário', async () => {
		const res = resposta();
		await c().delete({ params: { id: '3' } }, res);
		const deletes = mockBanco.query.mock.calls.map(([s]) => s.trim()).filter((s) => s.startsWith('DELETE'));
		expect(deletes).toHaveLength(8);
		expect(deletes[7]).toMatch(/DELETE FROM teste_producao\.horario WHERE CODIGO IN/);
		expect(res.status).not.toHaveBeenCalled();
	});
});

test('403 da gravação com o caminho da permissão 1037', async () => {
	expect(mensagem('1037.02')).toMatch(/1037 - Horários de trabalho &gt; Marcar Novo \(1037\.02\)/);
	const res = resposta();
	const next = jest.fn();
	await exigir('1037.04')({ userId: 1 }, res, next);
	expect(next).not.toHaveBeenCalled();
	expect(res.status).toHaveBeenCalledWith(403);
});
