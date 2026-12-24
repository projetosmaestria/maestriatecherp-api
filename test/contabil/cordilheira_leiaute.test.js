/*
 * Arquivo do Cordilheira (services/contabil/cordilheira/leiaute.js e conferencia.js), sem banco.
 * Teste dourado: `desktop()` repete o GerarArquivo e o QuebrarHistorico de u_FiltroGeracaoCordilheira.pas, comando a
 * comando, e o arquivo da API tem de sair com os mesmos bytes nos casos sem os defeitos do desktop. Dados fictícios.
 * Rodar: npx jest test/contabil/cordilheira
 */
const { montar, paraBytes, nomeArquivo, limparHistorico } = require('../../services/contabil/cordilheira/leiaute');
const { conferir } = require('../../services/contabil/cordilheira/conferencia');

const CNPJ = '11222333000181';

// ---- Como o desktop faz -------------------------------------------------------------------------------------------
const espacos = (t, n) => (t + ' '.repeat(n)).substring(0, n); // Espacos(t, n, 'E', ' ')
const formatFloat = (mascara, v) => String(Math.round(v)).padStart(mascara.length, '0');
const ddmmyyyy = (iso) => iso.slice(8, 10) + iso.slice(5, 7) + iso.slice(0, 4);
const ddmmyyyyBarra = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
function quebrarHistorico(h) {
	let [p1, p2, p3] = ['', '', ''];
	const copiar = (de, ate) => { let s = ''; for (let j = de; j <= ate; j++) s += h[j - 1]; return s; };
	for (let i = 0; i <= h.length - 1; i++) {
		if (p1 === '') p1 += h.length > 25 ? copiar(1, 25) : copiar(1, h.length);
		if (p2 === '') p2 += h.length > 75 ? copiar(26, 75) : copiar(26, h.length);
		if (p3 === '') p3 += h.length > 125 ? copiar(76, 125) : copiar(76, h.length);
		p3 += h.length > 175 ? copiar(126, 175) : copiar(126, h.length); // a quarta parte cai na terceira
	}
	return [p1, p2, p3];
}
function desktop({ arquivo, dataInicial, dataFinal, hoje, lancamentos }) {
	const saida = [];
	let contador = 0;
	const total = lancamentos.reduce((s, l) => s + l.valor, 0);
	const descricao = `Lote ${arquivo} de ${ddmmyyyyBarra(dataInicial)} a ${ddmmyyyyBarra(dataFinal)}`;
	saida.push('C' + 'M' + ddmmyyyy(hoje) + formatFloat('000000000000000', total * 100) + espacos(descricao, 20) + 'OUT' + espacos('', 10) + 'L'
		+ espacos(CNPJ, 14) + espacos('', 22) + formatFloat('00000', contador));
	for (const l of lancamentos) {
		contador += 1;
		const [p1, p2, p3] = quebrarHistorico(l.historico);
		saida.push('L' + ddmmyyyy(l.data) + formatFloat('000000', parseInt(l.debito, 10)) + formatFloat('000000', parseInt(l.credito, 10))
			+ formatFloat('000', parseInt(l.historico_codigo, 10)) + espacos(p1, 25) + formatFloat('000000000000000', l.valor * 100) + '000'
			+ espacos(' ', 14) + espacos(' ', 14) + formatFloat('00000', contador) + espacos(' ', 91) + '000000' + espacos(' ', 335));
		for (const p of [p2, p3]) {
			if (p !== '') {
				contador += 1;
				saida.push('H' + espacos(p, 50) + espacos(' ', 44) + formatFloat('00000', contador));
			}
		}
	}
	return Buffer.from(saida.map((s) => `${s}\r\n`).join(''), 'latin1');
}
// --------------------------------------------------------------------------------------------------------------------

const lanc = (dados = {}) => ({ data: '2026-12-10', debito: '1520', credito: '18', historico_codigo: '12', historico: 'Aluguel recebido', valor: 1250.5, ...dados });
const pedido = (lancamentos, dados = {}) => ({ arquivo: 'LOTD03560_11222333000181.TXT', cnpj: CNPJ, dataInicial: '2026-12-10', dataFinal: '2026-12-10', hoje: '2026-12-11', lancamentos, ...dados });
const gerar = (p) => paraBytes(montar(p).linhas);

describe('mesmos bytes do MaestriaTech desktop', () => {
	const texto = (n) => 'Recebimento do aluguel do imóvel da Rua das Acácias, nº 120, locatário João de Araújo, competência 11/2026, contrato 45, com taxa de administração e IPTU'.slice(0, n);
	test.each([
		['texto curto', [lanc()]],
		['texto vazio', [lanc({ historico: '' })]],
		...[24, 25, 26, 74, 75, 76, 124, 125].map((n) => [`histórico de ${n} posições`, [lanc({ historico: texto(n) })]]),
		['acima de 125 posições (o que passa se perde)', [lanc({ historico: texto(150) })]],
		['espaços no começo, no meio e só brancos no fim', [lanc({ historico: ` Tarifa   bancária${' '.repeat(20)}` })]],
		['código com zeros à esquerda, histórico zero e centavos', [lanc({ debito: '000152', credito: '999999', historico_codigo: '0', valor: 0.29 }), lanc({ valor: 1.15 }), lanc({ valor: 99999999.99 })]],
		['vários lançamentos: a sequência conta as linhas L e H', Array.from({ length: 300 }, (_, i) => lanc({ historico: texto(i % 126), valor: (i * 37) / 100, debito: String(i + 1) }))],
	])('%s', (_, lancamentos) => {
		const p = pedido(lancamentos);
		expect(gerar(p).equals(desktop(p))).toBe(true);
	});
	test('período de vários dias', () => {
		const p = pedido([lanc({ data: '2026-12-01' }), lanc({ data: '2026-12-31' })], { dataInicial: '2026-12-01', dataFinal: '2026-12-31', hoje: '2027-01-02' });
		expect(gerar(p).equals(desktop(p))).toBe(true);
	});
});

describe('leiaute', () => {
	test('posições e tamanhos das linhas', () => {
		const { linhas, total, sequencia } = montar(pedido([lanc({ historico: 'A'.repeat(25) + 'B'.repeat(50) + 'C'.repeat(10) }), lanc({ valor: 0.1 })]));
		expect(linhas.map((l) => l.length)).toEqual([100, 532, 100, 100, 532]);
		expect(linhas[0]).toBe(`CM11122026000000000125060Lote LOTD03560_11222OUT${' '.repeat(10)}L${CNPJ}${' '.repeat(22)}00000`);
		expect(linhas[1].slice(0, 95)).toBe(`L10122026001520000018012${'A'.repeat(25)}000000000125050000${' '.repeat(28)}`);
		expect(linhas[1].slice(95, 100)).toBe('00001');
		expect(linhas[1].slice(191, 197)).toBe('000000');
		expect(linhas[2]).toBe(`H${'B'.repeat(50)}${' '.repeat(44)}00002`);
		expect(linhas[3]).toBe(`H${'C'.repeat(10)}${' '.repeat(84)}00003`);
		expect(linhas[4].slice(95, 100)).toBe('00004');
		expect({ total, sequencia }).toEqual({ total: 1250.6, sequencia: 4 });
	});
	test('quebra de linha no histórico não parte a linha do arquivo', () => {
		expect(limparHistorico('Aluguel\r\nmaio\tloja 2\n')).toBe('Aluguel maio loja 2 ');
		const { linhas } = montar(pedido([lanc({ historico: 'Aluguel\r\nmaio' })]));
		expect(linhas).toHaveLength(2);
		expect(paraBytes(linhas).toString('latin1').split('\r\n').map((l) => l.length)).toEqual([100, 532, 0]);
	});
	test('um byte por caractere: acento, Windows-1252 e caractere que não existe nele', () => {
		expect([...paraBytes(['ç–“€Ÿ日'])]).toEqual([0xE7, 0x96, 0x93, 0x80, 0x9F, 63, 13, 10]);
		expect(paraBytes(montar(pedido([lanc({ historico: 'Locação' })])).linhas).length).toBe(102 + 534); // "ã" decomposto
	});
	test('nome do arquivo com e sem a sigla e o dia', () => {
		const base = { lote: 3560, cnpj: CNPJ, dataInicial: '2026-12-10', dataFinal: '2026-12-10' };
		expect(nomeArquivo(base)).toBe('LOTD03560_11222333000181.TXT');
		expect(nomeArquivo({ ...base, sigla: 'MGA', dia: true })).toBe('LOTD03560_11222333000181_MGA1012.TXT');
		expect(nomeArquivo({ ...base, sigla: 'MGA' })).toBe('LOTD03560_11222333000181_MGA.TXT');
		expect(nomeArquivo({ ...base, dia: true, dataFinal: '2026-12-11' })).toBe('LOTD03560_11222333000181.TXT');
		expect(nomeArquivo({ ...base, sigla: '../x' })).toBe('LOTD03560_11222333000181_x.TXT');
	});
});

describe('conferência', () => {
	const conta = (id, codigo, dados = {}) => ({ id, cod_contabil: `1.1.${id}`, nome: `Conta ${id}`, codigo, ...dados });
	const item = (id, dados = {}) => ({ id, valor: 10, historico: 'Texto', conta_debito: conta(1, '100'), conta_credito: conta(2, '200'), historico_padrao: { id: 3, nome: 'Aluguel', codigo: '12' }, lote_anterior: 0, ...dados });
	const tipos = (lista) => lista.map((x) => x.tipo);

	test('tudo certo', () => expect(conferir([item(1), item(2)])).toEqual({ erros: [], avisos: [], linhas: 3 }));
	test('conta sem código, zerada, com letra e grande bloqueiam, uma vez por conta', () => {
		const { erros } = conferir([
			item(1, { conta_debito: conta(5, '') }), item(2, { conta_credito: conta(5, null) }), item(3, { conta_debito: conta(6, '000') }),
			item(4, { conta_debito: conta(7, '12A') }), item(5, { conta_debito: conta(8, '1000000') }), item(6, { conta_debito: conta(9, '0000123') }),
		]);
		expect(tipos(erros)).toEqual(['conta_sem_codigo', 'conta_sem_codigo', 'conta_invalido', 'conta_grande']);
		expect(erros[0]).toEqual({ tipo: 'conta_sem_codigo', cadastro: 'plano_contabil', codigo: 5, mensagem: 'A conta 1.1.5 - Conta 5 está sem o código do Cordilheira.', qtd: 2, lancamentos: [1, 2] });
		expect(erros[2].mensagem).toMatch('"12A", que não é um número');
		expect(erros[3].mensagem).toMatch('maior que as 6 posições');
	});
	test('conta igual nos dois lados conta um lançamento só', () => {
		expect(conferir([item(1, { conta_debito: conta(5, ''), conta_credito: conta(5, '') })]).erros[0]).toMatchObject({ qtd: 1, lancamentos: [1] });
	});
	test('lançamento sem conta e valor negativo bloqueiam', () => {
		expect(tipos(conferir([item(1, { conta_debito: null }), item(2, { conta_credito: null }), item(3, { valor: -1 })]).erros)).toEqual(['sem_conta_debito', 'sem_conta_credito', 'valor_negativo']);
	});
	test('histórico sem código só avisa; com letra ou grande bloqueia', () => {
		const r = conferir([item(1, { historico_padrao: { id: 4, nome: 'Tarifa', codigo: '' } }), item(2, { historico_padrao: { id: 5, nome: 'X', codigo: 'A1' } }), item(3, { historico_padrao: { id: 6, nome: 'Y', codigo: '1000' } }), item(4, { historico_padrao: null })]);
		expect(tipos(r.avisos)).toEqual(['historico_sem_codigo']);
		expect(r.avisos[0].mensagem).toMatch('vai como 000');
		expect(tipos(r.erros)).toEqual(['historico_invalido', 'historico_grande']);
	});
	test('avisos: valor zerado, texto cortado e já enviado, por lote', () => {
		const { erros, avisos, linhas } = conferir([item(1, { valor: 0 }), item(2, { historico: 'x'.repeat(126) }), item(3, { lote_anterior: 9 }), item(4, { lote_anterior: 7 }), item(5, { lote_anterior: 9 })]);
		expect(erros).toEqual([]);
		expect(avisos.map((a) => [a.tipo, a.lote, a.qtd])).toEqual([['valor_zerado', undefined, 1], ['historico_cortado', undefined, 1], ['ja_enviado', 7, 1], ['ja_enviado', 9, 2]]);
		expect(avisos[3].mensagem).toMatch('2 lançamentos já enviados no lote 9 e alterados depois');
		expect(linhas).toBe(8);
	});
	test('mais de 99.999 linhas não cabem na sequência', () => {
		expect(tipos(conferir(Array.from({ length: 33334 }, (_, i) => item(i + 1, { historico: 'x'.repeat(100) }))).erros)).toEqual(['arquivo_grande']);
	});
});
