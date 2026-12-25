process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = process.env.DB_PREFIX || 'demo';

const XLSX = require('xlsx');
const agenda = require('../../services/relatorios/agendamento/agenda');
const arquivo = require('../../services/relatorios/agendamento/arquivo');
const cron = require('../../services/relatorios/agendamento/cron');
const envio = require('../../services/relatorios/agendamento/envio');

describe('próximo envio', () => {
	const p = (a, depois) => agenda.proximo({ hora: '07:00', ...a }, depois);
	test('diário: hoje se a hora não passou, senão amanhã', () => {
		expect(p({ frequencia: 'DIARIA' }, '2026-12-24 06:59:00')).toBe('2026-12-24 07:00:00');
		expect(p({ frequencia: 'DIARIA' }, '2026-12-24 07:00:00')).toBe('2026-12-25 07:00:00');
		expect(p({ frequencia: 'DIARIA' }, '2026-12-31 08:00:00')).toBe('2027-01-01 07:00:00');
	});
	test('semanal: o próximo dos dias escolhidos', () => {
		expect(p({ frequencia: 'SEMANAL', dias_semana: '1,4' }, '2026-12-24 08:00:00')).toBe('2026-12-28 07:00:00');
		expect(p({ frequencia: 'SEMANAL', dias_semana: '1,4' }, '2026-12-28 08:00:00')).toBe('2026-12-31 07:00:00');
		expect(p({ frequencia: 'SEMANAL', dias_semana: '4' }, '2026-12-24 08:00:00')).toBe('2026-12-31 07:00:00');
		expect(p({ frequencia: 'SEMANAL', dias_semana: '' }, '2026-12-24 08:00:00')).toBeNull();
	});
	test('mensal: mês curto usa o último dia e volta ao dia escolhido', () => {
		expect(p({ frequencia: 'MENSAL', dia_mes: 31 }, '2027-01-31 08:00:00')).toBe('2027-02-28 07:00:00');
		expect(p({ frequencia: 'MENSAL', dia_mes: 31 }, '2027-02-28 08:00:00')).toBe('2027-03-31 07:00:00');
		expect(p({ frequencia: 'MENSAL', dia_mes: 30 }, '2028-02-01 08:00:00')).toBe('2028-02-29 07:00:00');
		expect(p({ frequencia: 'MENSAL', dia_mes: 1 }, '2026-12-24 08:00:00')).toBe('2027-01-01 07:00:00');
	});
	test('texto da frequência', () => {
		expect(agenda.descrever({ frequencia: 'SEMANAL', dias_semana: '1,2,3,4,5', hora: '07:00' })).toBe('De segunda a sexta, às 07:00');
		expect(agenda.descrever({ frequencia: 'SEMANAL', dias_semana: '1,3,6', hora: '18:30' })).toBe('Toda semana: segunda, quarta e sábado, às 18:30');
		expect(agenda.descrever({ frequencia: 'MENSAL', dia_mes: 31, hora: '07:00' })).toBe('Todo último dia do mês, às 07:00');
	});
	test('a espera entre tentativas vira o dia', () => {
		expect(agenda.somarMinutos('2026-12-31 23:50:00', 15)).toBe('2027-01-01 00:05:00');
	});
});

const totais = [{ campo: 'valor', funcao: 'soma', rotulo: 'Valor', tipo: 'moeda' }];
const detalhado = {
	fonte: 't', periodo: { data: 'Vencimento', inicio: '2026-12-01', fim: '2026-12-31' }, detalhe: true, totais, grafico: null, parcial: false,
	colunas: [{ campo: 'cliente', rotulo: 'Cliente', tipo: 'texto' }, { campo: 'venc', rotulo: 'Vencimento', tipo: 'data' }, { campo: 'valor', rotulo: 'Valor', tipo: 'moeda' }],
	grupos: [{ campo: 'cidade', rotulo: 'Cidade', tipo: 'texto', intervalo: null }],
	linhas: [{ valores: ['=1+1; "x"', '2026-12-10', 1234.5], grupos: ['Maringá'] }, { valores: ['João', null, -10], grupos: ['Maringá'] }],
	subtotais: [{ nivel: 1, chaves: ['Maringá'], textos: ['Maringá'], totais: [1224.5], quantidade: 2 }], geral: { totais: [1224.5], quantidade: 2 },
};
const dados = { titulo: 'Títulos por região!', empresa: 'Exemplo', descricao: 'Vencimento', quando: '2026-12-24 07:00:10' };

describe('arquivo do envio', () => {
	test('CSV com BOM, ponto e vírgula, decimal com vírgula e sem fórmula', async () => {
		const a = await arquivo.gerar(detalhado, 'CSV', dados);
		expect(a.filename).toBe('titulos-por-regiao-20261224-0700.csv');
		expect(a.content.toString('utf8')).toBe('\uFEFFCidade;Cliente;Vencimento;Valor\r\nMaringá;"\'=1+1; ""x""";10/12/2026;1234,5\r\nMaringá;João;;-10\r\n');
	});
	test('XLSX com números como número e a aba de totais', async () => {
		const livro = XLSX.read((await arquivo.gerar(detalhado, 'XLSX', dados)).content);
		expect(livro.SheetNames).toEqual(['Linhas', 'Totais']);
		expect(livro.Sheets.Linhas.D2).toMatchObject({ t: 'n', v: 1234.5 });
		expect(livro.Sheets.Linhas.B2).toMatchObject({ t: 's', v: '=1+1; "x"' });
		expect(livro.Sheets.Linhas.B2.f).toBeUndefined();
		expect(XLSX.utils.sheet_to_json(livro.Sheets.Totais, { header: 1 })).toEqual([['Cidade', 'Valor'], ['Maringá', 1224.5], ['Total geral', 1224.5]]);
	});
	test('PDF sai nos dois formatos de relatório e recusa mais de 5.000 linhas', async () => {
		for (const r of [detalhado, { ...detalhado, detalhe: false, linhas: [], colunas: [] }, { ...detalhado, linhas: [], subtotais: [], geral: { totais: [null], quantidade: 0 } }]) {
			expect((await arquivo.gerar(r, 'PDF', dados)).content.subarray(0, 5).toString()).toBe('%PDF-');
		}
		await expect(arquivo.gerar({ ...detalhado, linhas: Array(5001).fill(detalhado.linhas[0]) }, 'PDF', dados)).rejects.toThrow(/5\.000 linhas/);
	});
});

describe('respostas gravadas no agendamento', () => {
	const definicao = { periodo: { data: 'venc', tipo: 'mes_atual', perguntar: 'S' }, filtro: { op: 'E', itens: [{ campo: 'cidade', operador: 'igual', perguntar: true }] } };
	test('entram no relatório com o período relativo', () => {
		const d = envio.comRespostas({ definicao, respostas: { periodo: { tipo: 'mes_anterior' }, valores: [{ campo: 'cidade', operador: 'igual', valor: 'Maringá' }] } });
		expect(d.periodo).toMatchObject({ tipo: 'mes_anterior', data: 'venc' });
		expect(d.filtro.itens[0].valor).toBe('Maringá');
	});
	test('se a pergunta mudou, a resposta não vai para a pergunta errada', () => {
		expect(() => envio.comRespostas({ definicao, respostas: { periodo: { tipo: 'hoje' }, valores: [{ campo: 'cliente', operador: 'igual', valor: '1' }] } })).toThrow(/perguntas do relatório mudaram/);
		expect(() => envio.comRespostas({ definicao, respostas: { valores: [{ campo: 'cidade', operador: 'igual', valor: 'x' }] } })).toThrow(/mudaram/);
	});
});

test('a rotina só liga com a trava do servidor e nunca no demo', () => {
	expect(cron.ligado({})).toBe(false);
	expect(cron.ligado({ RELATORIOS_AGENDADO: 'S', SAX_SEM_CRON: '1' })).toBe(false);
	expect(cron.ligado({ RELATORIOS_AGENDADO: 'S' })).toBe(true);
});
