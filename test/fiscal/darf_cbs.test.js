/*
 * DARF da CBS — regras puras (services/fiscal/darf_cbs/regras.js) e a Receita simulada (demo/receita_cbs_simulada.js)
 * lida pelo mesmo leitor do retorno usado em produção.
 * Rodar: npx jest test/fiscal/darf_cbs
 */
const regras = require('../../services/fiscal/darf_cbs/regras');
const { criar } = require('../../demo/receita_cbs_simulada');

describe('período', () => {
	test.each([['2026-12', '2026-12-01', '12/2026'], ['2026-03-15', '2026-03-01', '03/2026'], ['07/2026', '2026-07-01', '07/2026']])('%s', (v, iso, receita) => {
		expect(regras.periodo(v)).toEqual({ iso, receita });
	});
	test.each(['', '2026-13', '13/2026', 'dez/2026'])('inválido: %s', (v) => expect(regras.periodo(v)).toBeNull());
});

describe('saldo do período (PCONT)', () => {
	test('total com saldo: sem problemas', () => expect(regras.problemasContribuinte({ saldo: 239.52, opcao: 'PAGAMENTO_TOTAL' })).toEqual([]));
	test('sem saldo devedor', () => expect(regras.problemasContribuinte({ saldo: 0, opcao: 'PAGAMENTO_TOTAL' })).toEqual(['O período não tem saldo devedor segundo a Receita.']));
	test('parcial acima do saldo (fora da tolerância)', () => {
		expect(regras.problemasContribuinte({ saldo: 100, opcao: 'PAGAMENTO_PARCIAL', valor: 100.04 })).toEqual([]);
		expect(regras.problemasContribuinte({ saldo: 100, opcao: 'PAGAMENTO_PARCIAL', valor: 100.1 })).toEqual(['O valor parcial passa do saldo devedor (R$ 100,00).']);
	});
	test('parcial sem valor', () => expect(regras.problemasContribuinte({ saldo: 100, opcao: 'PAGAMENTO_PARCIAL', valor: '' })).toEqual(['Informe o valor do pagamento parcial.']));
	test('corpo enviado à Receita', () => {
		expect(regras.corpoPedido('CONTRIBUINTE', { periodoReceita: '12/2026', opcao: 'PAGAMENTO_TOTAL', valor: 50 })).toEqual({ urlRetorno: '', pa: '12/2026', opcaoPagamento: 'PAGAMENTO_TOTAL' });
		expect(regras.corpoPedido('CONTRIBUINTE', { periodoReceita: '12/2026', opcao: 'PAGAMENTO_PARCIAL', valor: '50.456' })).toMatchObject({ valorDarfParcial: 50.46 });
	});
});

describe('notas do fornecedor (RAD)', () => {
	const nota = (n, aApropriar, valor) => ({ chave: `4126${String(n).padStart(40, '0')}`, numero: `${n}/1`, aApropriar, valor });
	test('total de duas notas', () => expect(regras.problemasAdquirente({ docs: [nota(1, 8), nota(2, 5)], opcao: 'PAGAMENTO_TOTAL' })).toEqual([]));
	test('mínimo de R$ 10,00', () => {
		expect(regras.problemasAdquirente({ docs: [nota(1, 9.99)], opcao: 'PAGAMENTO_TOTAL' })).toEqual(['A Receita só gera o DARF com pelo menos R$ 10,00 (as notas escolhidas somam R$ 9,99).']);
		expect(regras.problemasAdquirente({ docs: [nota(1, 30, 4), nota(2, 30, 5)], opcao: 'PAGAMENTO_PARCIAL' })).toContain('A Receita só gera o DARF com pelo menos R$ 10,00 (as notas escolhidas somam R$ 9,00).');
	});
	test('nota repetida, sem crédito e parcial acima do crédito', () => {
		const p = regras.problemasAdquirente({ docs: [nota(1, 20, 25), nota(1, 20, 5), nota(3, 0, 1)], opcao: 'PAGAMENTO_PARCIAL' });
		expect(p).toEqual(expect.arrayContaining(['Há nota repetida.', 'A nota 3/1 não tem CBS aguardando o pagamento do fornecedor.', 'O valor da nota 1/1 passa da CBS a apropriar (R$ 20,00).']));
	});
	test('no máximo 99 notas', () => {
		const docs = Array.from({ length: 100 }, (_, i) => nota(i + 1, 1));
		expect(regras.problemasAdquirente({ docs, opcao: 'PAGAMENTO_TOTAL' })).toContain('Escolha no máximo 99 notas por DARF (vieram 100).');
	});
	test('corpo com as chaves e os valores na mesma ordem', () => {
		expect(regras.corpoPedido('ADQUIRENTE', { opcao: 'PAGAMENTO_PARCIAL', docs: [nota(1, 20, 12.345), nota(2, 30, 3)] })).toEqual({
			urlRetorno: '', chaveDFE: [nota(1).chave, nota(2).chave], opcaoPagamento: 'PAGAMENTO_PARCIAL', valorDarfParcial: [12.35, 3],
		});
	});
});

describe('retorno da Receita', () => {
	const ok = { cdRetorno: 'DARF_GERADO', darf: { chavePIX: 'pix', codigoBarras: '85670000002-4 50590064202-4', linkDarfPDF: 'https://x/y.pdf' }, informacoesPagamento: { dataMaximaPagamento: '2027-01-20', valorDarfPrincipal: 100, valorDarfMulta: 2, valorDarfJuros: 1, valorDarfTotal: 103 } };
	test('DARF gerado', () => {
		const cb = '85670000002450590064202470120459620254463760637'.padEnd(48, '4');
		expect(regras.lerRetorno(JSON.stringify({ ...ok, darf: { ...ok.darf, codigoBarras: cb } }))).toEqual({
			gerado: true, vencimento: '2027-01-20', principal: 100, multa: 2, juros: 1, total: 103, codigoBarras: cb, pix: 'pix', link: 'https://x/y.pdf', numero: '20270120459620544',
		});
	});
	test('número do DARF: o informado (numeroDocumento ou numeroDARF) vale mais que o do código de barras', () => {
		const cb = '85670000002450590064202470120459620254463760637'.padEnd(48, '4');
		expect(regras.lerRetorno({ ...ok, darf: { ...ok.darf, codigoBarras: cb, numeroDocumento: '07.123.456.789.012.345' } }).numero).toBe('07123456789012345');
		expect(regras.lerRetorno({ ...ok, darf: { ...ok.darf, codigoBarras: cb, numeroDARF: '7123' } }).numero).toBe('00000000000007123');
	});
	test('erro com os dados recusados', () => {
		expect(regras.lerRetorno({ cdRetorno: 'DADOS_INVALIDOS', mensagem: 'Valor acima do saldo.', dadosInvalidos: ['valorDarfParcial'] })).toEqual({
			gerado: false, codigo: 'DADOS_INVALIDOS', mensagem: 'Valor acima do saldo. Dados recusados: valorDarfParcial.',
		});
	});
	test('arquivo sem código de barras válido', () => expect(regras.lerRetorno({ ...ok, darf: { ...ok.darf, codigoBarras: '123' } })).toMatchObject({ gerado: false, codigo: 'ARQUIVO_INVALIDO' }));
	test('JSON inválido', () => expect(regras.lerRetorno('{')).toMatchObject({ gerado: false, codigo: 'ARQUIVO_INVALIDO' }));
});

describe('código de barras', () => {
	const c44 = '85650000001221100642026123107240345494171837';
	test('44 → linha de 48 com os dígitos (módulo 10 quando o 3º dígito é 6) e volta', () => {
		const l = regras.linhaDigitavel(c44);
		expect(l).toHaveLength(48);
		expect(regras.codigoBarras44(l)).toBe(c44);
		expect(regras.linhaFormatada(l)).toMatch(/^\d{11}-\d( \d{11}-\d){3}$/);
	});
	test('tamanho errado', () => { expect(regras.linhaDigitavel('123')).toBe(''); expect(regras.codigoBarras44('123')).toBe(''); });
	test('número do DARF nas posições 20 a 36', () => {
		expect(regras.numeroDoCodigo('8563000000101976006407380732386227131352027012')).toBe(null);
		expect(regras.numeroDoCodigo('85630000001019760064073807323862271313520270120')).toBe(null);
		expect(regras.numeroDoCodigo('85630000001197600640730732386227113520270120')).toBe('07307323862271135');
		expect(regras.numeroDoCodigo(regras.linhaDigitavel('85630000001197600640730732386227113520270120'))).toBe('07307323862271135');
		expect(regras.numeroDoCodigo('85630000001197600640000000000000000020270120')).toBe(null);
	});
});

describe('rateio, abatimento e pagamento', () => {
	test('rateio proporcional com o arredondamento na última', () => {
		expect(regras.ratear(100, [{ valor: 1 }, { valor: 1 }, { valor: 1 }]).map((d) => d.parte)).toEqual([33.33, 33.33, 33.34]);
		expect(regras.ratear(10, [{ valor: 0 }, { valor: 0 }]).map((d) => d.parte)).toEqual([0, 10]);
	});
	test('abate na ordem dos títulos e devolve o que sobra', () => {
		expect(regras.abatimentos([{ codigo: 1, saldo: 50 }, { codigo: 2, saldo: 0 }, { codigo: 3, saldo: 100 }], 80)).toEqual({ itens: [{ codigo: 1, valor: 50 }, { codigo: 3, valor: 30 }], resto: 0 });
		expect(regras.abatimentos([{ codigo: 1, saldo: 10 }], 25)).toEqual({ itens: [{ codigo: 1, valor: 10 }], resto: 15 });
		expect(regras.abatimentos([], 25)).toEqual({ itens: [], resto: 25 });
	});
	test('pago segundo a Receita', () => {
		expect(regras.pagoSegundoReceita({ saldoNaGeracao: 239.52, principal: 239.52, saldoAtual: 0 })).toBe(true);
		expect(regras.pagoSegundoReceita({ saldoNaGeracao: 239.52, principal: 100, saldoAtual: 139.55 })).toBe(true);
		expect(regras.pagoSegundoReceita({ saldoNaGeracao: 239.52, principal: 100, saldoAtual: 200 })).toBe(false);
		expect(regras.pagoSegundoReceita({ saldoNaGeracao: 239.52, principal: 100, saldoAtual: null })).toBe(false);
	});
	test('dias úteis sem fim de semana e feriado (24/12 conta, Natal e fim de semana não)', () => {
		expect(regras.diasUteisEntre('2026-12-23', '2026-12-28')).toBe(2);
		expect(regras.diasUteisEntre('2026-12-28', '2026-12-28')).toBe(0);
	});
});

describe('Receita simulada', () => {
	let servidor;
	let base;
	const h = { Authorization: 'Bearer token-demo', 'Content-Type': 'application/json' };
	const dados = {
		debitos: { 11222333: [{ pa: '01/2099', debitos: [{ cbs: { saldoDevedor: 150 } }, { cbs: { saldoDevedor: -20 } }] }] },
		11222333: [{ pa: '01/2099', creditos: [{ chave: 'A', cbs: { apropriacao: { aApropriar: 8 } } }, { chave: 'B', cbs: { apropriacao: { aApropriar: 7 } } }] }],
	};
	beforeAll((ok) => { servidor = criar({ dados, segundos: 0 }).listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${servidor.address().port}`; ok(); }); });
	afterAll(() => new Promise((ok) => { servidor.closeAllConnections(); servidor.close(() => ok()); }));
	const pedir = async (api, corpo) => {
		const r = await (await fetch(`${base}/apuracao-cbs/v2/${api}/11222333`, { method: 'POST', headers: h, body: JSON.stringify(corpo) })).json();
		const d = await (await fetch(`${base}/apuracao-cbs/v2/download/${encodeURIComponent(r.tiqueteSolicitacao)}`, { headers: h })).json();
		return (await fetch(d.urlAssinada)).text();
	};
	test('PCONT total: saldo devedor do período, lido pelas regras, com o PDF', async () => {
		const lido = regras.lerRetorno(await pedir('pcont', { urlRetorno: '', pa: '01/2099', opcaoPagamento: 'PAGAMENTO_TOTAL' }));
		expect(lido).toMatchObject({ gerado: true, principal: 130, total: 130, vencimento: '2099-02-20', numero: expect.stringMatching(/^07\d{15}$/) });
		expect(lido.codigoBarras).toHaveLength(48);
		// O mesmo número no código de barras (posições 20 a 36) e o vencimento no fim
		expect(regras.numeroDoCodigo(lido.codigoBarras)).toBe(lido.numero);
		expect(regras.codigoBarras44(lido.codigoBarras).slice(36)).toBe('20990220');
		const pdf = await fetch(lido.link);
		expect((await pdf.text()).slice(0, 4)).toBe('%PDF');
	});
	test('PCONT parcial acima do saldo: erro', async () => {
		expect(regras.lerRetorno(await pedir('pcont', { pa: '01/2099', opcaoPagamento: 'PAGAMENTO_PARCIAL', valorDarfParcial: 131 }))).toMatchObject({ gerado: false, codigo: 'DADOS_INVALIDOS' });
	});
	test('RAD: soma das notas e mínimo de R$ 10,00', async () => {
		expect(regras.lerRetorno(await pedir('rad', { chaveDFE: ['A', 'B'], opcaoPagamento: 'PAGAMENTO_TOTAL' }))).toMatchObject({ gerado: true, principal: 15, multa: 0, juros: 0 });
		expect(regras.lerRetorno(await pedir('rad', { chaveDFE: ['A'], opcaoPagamento: 'PAGAMENTO_TOTAL' }))).toMatchObject({ gerado: false, mensagem: expect.stringContaining('R$ 10,00') });
	});
});
