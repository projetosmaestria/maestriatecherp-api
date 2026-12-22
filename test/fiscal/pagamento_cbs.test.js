/*
 * Pagamentos de CBS — regras puras (services/fiscal/pagamento_cbs/regras.js), leitura do arquivo da Receita
 * (arquivos.js) e a Receita simulada (demo/receita_cbs_simulada.js) lida pelo mesmo leitor usado em produção.
 * Rodar: npx jest test/fiscal/pagamento_cbs
 */
const regras = require('../../services/fiscal/pagamento_cbs/regras');
const { lerPagamentos, ErroArquivo } = require('../../services/fiscal/pagamento_cbs/arquivos');
const darfRegras = require('../../services/fiscal/darf_cbs/regras');
const { criar } = require('../../demo/receita_cbs_simulada');

describe('origem e período', () => {
	test.each([
		['PAGAMENTOS', 2, 'PAGO_PELA_EMPRESA'], ['PAGAMENTOS', '1', 'RECOLHIDO_POR_CLIENTE'], ['RECOLHIMENTOS', 1, 'RECOLHIDO_PELA_EMPRESA'],
		['RECOLHIMENTOS', 2, null], ['PAGAMENTOS', 3, null], ['OUTRA', 1, null],
	])('%s tipo %s → %s', (api, tipo, origem) => expect(regras.origemDe(api, tipo)).toBe(origem));
	test('período "MM/AAAA"', () => {
		expect(regras.periodoDe('12/2026')).toBe('2026-12-01');
		expect(regras.periodoDe(' 01/2027 ')).toBe('2027-01-01');
		['', '13/2026', '2026-12', '1/2026'].forEach((v) => expect(regras.periodoDe(v)).toBeNull());
	});
	test('pendentes: tudo menos o conciliado e o recolhido por cliente conferido', () => {
		expect(regras.PENDENTES).not.toContain('CONCILIADO');
		expect(regras.PENDENTES).not.toContain('CLIENTE_CONFERIDO');
		expect(regras.PENDENTES).toHaveLength(Object.keys(regras.SITUACOES).length - 2);
	});
});

describe('situação (decisão 10)', () => {
	const pcont = { origem: 'PAGO_PELA_EMPRESA', darf: true, titulo: true, total: 239.52, darfTotal: 239.52, tituloValor: 239.52, tituloBaixado: true, abatido: true };
	test.each([
		['conciliado', {}, 'CONCILIADO'],
		['título em aberto', { tituloBaixado: false }, 'TITULO_EM_ABERTO'],
		['sem título', { titulo: false, tituloValor: null }, 'SEM_TITULO'],
		['valor diferente do DARF (com juros)', { total: 241.1 }, 'VALOR_DIFERENTE'],
		['diferença dentro da tolerância', { total: 239.55 }, 'CONCILIADO'],
		['sem DARF nem título', { darf: false, titulo: false, candidatos: 0 }, 'SEM_DARF_NO_SAX'],
		['mais de um DARF possível', { darf: false, titulo: false, candidatos: 2 }, 'A_CONFERIR'],
		['ligado só ao título, valor diferente', { darf: false, darfTotal: null, tituloValor: 200 }, 'VALOR_DIFERENTE'],
	])('PCONT: %s', (_, mudar, esperado) => expect(regras.situacao({ ...pcont, ...mudar })).toBe(esperado));
	test('RAD da empresa: abatido ou não', () => {
		const rad = { ...pcont, origem: 'RECOLHIDO_PELA_EMPRESA' };
		expect(regras.situacao(rad)).toBe('CONCILIADO');
		expect(regras.situacao({ ...rad, abatido: false })).toBe('NAO_ABATIDO');
		expect(regras.situacao({ ...rad, abatido: false, tituloBaixado: false })).toBe('TITULO_EM_ABERTO');
	});
	test('recolhido por cliente: título a receber aberto ou conferido', () => {
		expect(regras.situacao({ origem: 'RECOLHIDO_POR_CLIENTE', receberAberto: true })).toBe('CLIENTE_RECEBER_ABERTO');
		expect(regras.situacao({ origem: 'RECOLHIDO_POR_CLIENTE', receberAberto: false })).toBe('CLIENTE_CONFERIDO');
	});
});

describe('ligação com o DARF do MaestriaTech (decisão 6)', () => {
	const pag = { numeroDarf: '07576856762862507', tipo: 'CONTRIBUINTE', dataArrecadacao: '2026-12-21', total: 239.52, itens: [{ periodo: '2026-12-01', chave: null, principal: 239.52 }] };
	const darf = (id, extra = {}) => ({ id, tipo: 'CONTRIBUINTE', situacao: 'GERADO', numero: '', periodo: '2026-12-01', total: 239.52, vencimento: '2027-01-20', chaves: {}, ...extra });
	test('pelo número, mesmo com outro DARF igual pelos valores', () => {
		expect(regras.escolherDarf(pag, [darf(1), darf(2, { numero: '07576856762862507' })])).toEqual({ darf: 2, ligacao: 'NUMERO', candidatos: [] });
	});
	test('pelos valores: um só serve', () => {
		expect(regras.escolherDarf(pag, [darf(1), darf(2, { periodo: '2026-11-01' }), darf(3, { total: 100 })])).toEqual({ darf: 1, ligacao: 'COMPARACAO', candidatos: [] });
	});
	test('dois iguais: nada é ligado e os dois ficam como candidatos', () => {
		expect(regras.escolherDarf(pag, [darf(1), darf(2, { situacao: 'VENCIDO', vencimento: '2026-12-25' })])).toEqual({ darf: null, ligacao: null, candidatos: [1, 2] });
	});
	test('o substituído só quando não há outro', () => {
		expect(regras.escolherDarf(pag, [darf(1, { situacao: 'SUBSTITUIDO' }), darf(2)])).toMatchObject({ darf: 2, ligacao: 'COMPARACAO' });
		expect(regras.escolherDarf(pag, [darf(1, { situacao: 'SUBSTITUIDO' })])).toMatchObject({ darf: 1, ligacao: 'COMPARACAO' });
	});
	test('arrecadação depois da data máxima, erro, outro tipo ou desligado pelo usuário não servem', () => {
		expect(regras.escolherDarf(pag, [darf(1, { vencimento: '2026-12-20' })]).darf).toBeNull();
		expect(regras.escolherDarf(pag, [darf(1, { situacao: 'ERRO' })]).darf).toBeNull();
		expect(regras.escolherDarf(pag, [darf(1, { tipo: 'ADQUIRENTE' })]).darf).toBeNull();
		expect(regras.escolherDarf(pag, [darf(1, { numero: pag.numeroDarf })], { excluir: [1] })).toEqual({ darf: null, ligacao: null, candidatos: [] });
	});
	test('RAD: as mesmas chaves com o valor de cada nota', () => {
		const rad = { numeroDarf: '1', tipo: 'ADQUIRENTE', dataArrecadacao: '2026-12-21', total: 30, itens: [{ chave: '4101', principal: 10 }, { chave: '4102', principal: 15 }, { chave: '4102', principal: 5 }] };
		const d = (id, chaves) => darf(id, { tipo: 'ADQUIRENTE', periodo: null, total: 30, chaves });
		expect(regras.escolherDarf(rad, [d(1, { 4101: 10, 4102: 20 })])).toMatchObject({ darf: 1, ligacao: 'COMPARACAO' });
		expect(regras.escolherDarf(rad, [d(1, { 4101: 10, 4102: 19 })]).darf).toBeNull();
		expect(regras.escolherDarf(rad, [d(1, { 4101: 10, 4102: 20, 4103: 1 })]).darf).toBeNull();
	});
	test('candidatos e alertas gravados', () => {
		expect(regras.lerCandidatos(regras.textoCandidatos([3, 7]))).toEqual([3, 7]);
		expect(regras.textoCandidatos([])).toBeNull();
		expect(regras.comAlerta('TITULO_EM_ABERTO', 'VALOR_DIFERENTE')).toBe('TITULO_EM_ABERTO,VALOR_DIFERENTE');
		expect(regras.comAlerta('TITULO_EM_ABERTO', 'TITULO_EM_ABERTO')).toBe('TITULO_EM_ABERTO');
	});
});

describe('arquivo da Receita', () => {
	const arquivo = (apuracao, ni = '11222333') => JSON.stringify({ tiqueteSolicitacao: 'x', ni, niConsumidor: '11222333000181', geradoEm: '2026-12-22T09:00:00Z', apuracao });
	test('PCONT e recolhimento por cliente, com a composição', () => {
		const r = lerPagamentos(arquivo([{ dataArrecadacao: '2026-12-21', pagamentos: [
			{ numeroDARF: '07576856762862507', tipo: 2, niContribuinte: '11222333000181', composicao: [{ sequencial: 1, pa: '12/2026', vencimento: '2027-01-20', principal: 239.52, multa: 0, juros: 0, total: 239.52 }] },
			{ numeroDARF: '07990000000000007', tipo: 1, niAdquirente: '409.101.599-98', composicao: [{ sequencial: 1, pa: '12/2026', chaveDFE: '41261211222333000181550010000614291864562514', principal: 68.34 }] },
		] }]), '11222333', 'PAGAMENTOS');
		expect(r.pagamentos).toHaveLength(2);
		expect(r.pagamentos[0]).toMatchObject({ numeroDarf: '07576856762862507', tipo: 'CONTRIBUINTE', origem: 'PAGO_PELA_EMPRESA', dataArrecadacao: '2026-12-21', total: 239.52 });
		expect(r.pagamentos[0].itens[0]).toMatchObject({ periodo: '2026-12-01', vencimento: '2027-01-20', chave: null });
		expect(r.pagamentos[1]).toMatchObject({ origem: 'RECOLHIDO_POR_CLIENTE', tipo: 'ADQUIRENTE', niAdquirente: '40910159998', principal: 68.34, total: 68.34 });
		expect(r.pagamentos[1].itens[0].total).toBe(68.34);
	});
	test('sequencial repetido vira a posição na lista; mesmo número repetido fica com a última posição', () => {
		const comp = [{ sequencial: 1, pa: '12/2026', chaveDFE: 'A', principal: 1 }, { sequencial: 1, pa: '12/2026', chaveDFE: 'B', principal: 2 }];
		const r = lerPagamentos(arquivo([{ dataArrecadacao: '2026-12-20', pagamentos: [{ numeroDARF: '1', tipo: 1, composicao: [comp[0]] }] },
			{ dataArrecadacao: '2026-12-21', pagamentos: [{ numeroDARF: '1', tipo: 1, composicao: comp }] }]), '11222333', 'RECOLHIMENTOS');
		expect(r.pagamentos).toHaveLength(1);
		expect(r.pagamentos[0]).toMatchObject({ origem: 'RECOLHIDO_PELA_EMPRESA', dataArrecadacao: '2026-12-21', total: 3 });
		expect(r.pagamentos[0].itens.map((i) => i.sequencial)).toEqual([1, 2]);
	});
	test.each([
		['outro CNPJ', arquivo([], '99888777'), 'outro CNPJ'],
		['sem a lista', JSON.stringify({ ni: '11222333' }), 'lista de pagamentos'],
		['JSON inválido', '{', 'JSON válido'],
		['data inválida', arquivo([{ dataArrecadacao: 'ontem', pagamentos: [] }]), 'Data de arrecadação'],
		['sem número', arquivo([{ dataArrecadacao: '2026-12-21', pagamentos: [{ tipo: 2 }] }]), 'sem o número'],
		['PCONT nos recolhimentos', arquivo([{ dataArrecadacao: '2026-12-21', pagamentos: [{ numeroDARF: '1', tipo: 2 }] }]), 'Tipo de pagamento inválido'],
		['período inválido', arquivo([{ dataArrecadacao: '2026-12-21', pagamentos: [{ numeroDARF: '1', tipo: 1, composicao: [{ pa: '2026-12' }] }] }]), 'Período de apuração'],
	])('%s: erro', (_, conteudo, mensagem) => {
		const api = /PCONT/.test(_) ? 'RECOLHIMENTOS' : 'PAGAMENTOS';
		expect(() => lerPagamentos(conteudo, '11222333', api)).toThrow(ErroArquivo);
		expect(() => lerPagamentos(conteudo, '11222333', api)).toThrow(mensagem);
	});
});

describe('Receita simulada', () => {
	let servidor;
	let base;
	const h = { Authorization: 'Bearer token-demo', 'Content-Type': 'application/json' };
	const pag = { dataArrecadacao: '2026-12-21', pagamentos: [{ numeroDARF: '07990000000000002', tipo: 2, composicao: [{ sequencial: 1, pa: '10/2026', principal: 87.4 }] }] };
	const rec = { dataArrecadacao: '2026-12-21', pagamentos: [{ numeroDARF: '07990000000000005', tipo: 1, composicao: [{ sequencial: 1, pa: '12/2026', chaveDFE: 'A', principal: 15 }] }] };
	const dados = { pagamentos: { 11222333: [pag] }, recolhimentos: { 11222333: [rec] } };
	beforeAll((ok) => { servidor = criar({ dados, segundos: 0, limite: 2 }).listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${servidor.address().port}`; ok(); }); });
	afterAll(() => new Promise((ok) => { servidor.closeAllConnections(); servidor.close(() => ok()); }));
	const pedir = async (api) => {
		const r = await fetch(`${base}/apuracao-cbs/v2/${api}/11222333`, { method: 'POST', headers: h, body: '{"urlRetorno":""}' });
		if (r.status !== 201) return { status: r.status };
		const { tiqueteSolicitacao: t } = await r.json();
		expect((await (await fetch(`${base}/apuracao-cbs/v2/situacao/${encodeURIComponent(t)}`, { headers: h })).json()).situacao).toBe('CONCLUIDA');
		const d = await (await fetch(`${base}/apuracao-cbs/v2/download/${encodeURIComponent(t)}`, { headers: h })).json();
		return { status: 201, texto: await (await fetch(d.urlAssinada)).text() };
	};
	test('pagamentos e recolhimentos, lidos pelo leitor da API', async () => {
		const p = lerPagamentos((await pedir('pagamentos')).texto, '11222333', 'PAGAMENTOS');
		expect(p.pagamentos).toEqual([expect.objectContaining({ numeroDarf: '07990000000000002', origem: 'PAGO_PELA_EMPRESA', total: 87.4 })]);
		const r = lerPagamentos((await pedir('recolhimentos')).texto, '11222333', 'RECOLHIMENTOS');
		expect(r.pagamentos).toEqual([expect.objectContaining({ numeroDarf: '07990000000000005', origem: 'RECOLHIDO_PELA_EMPRESA', total: 15 })]);
	});
	test('cota por API: a de pagamentos acaba sem tirar a de recolhimentos', async () => {
		expect((await pedir('pagamentos')).status).toBe(201);
		expect((await pedir('pagamentos')).status).toBe(429);
		expect((await pedir('recolhimentos')).status).toBe(201);
	});
	test('DARF gerado devolve o número, o mesmo do código de barras', async () => {
		const s = criar({ dados: { debitos: { 11222333: [{ pa: '01/2099', debitos: [{ cbs: { saldoDevedor: 50 } }] }] } }, segundos: 0 });
		await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
		const b = `http://127.0.0.1:${s.address().port}`;
		const { tiqueteSolicitacao: t } = await (await fetch(`${b}/apuracao-cbs/v2/pcont/11222333`, { method: 'POST', headers: h, body: JSON.stringify({ pa: '01/2099', opcaoPagamento: 'PAGAMENTO_TOTAL' }) })).json();
		const d = await (await fetch(`${b}/apuracao-cbs/v2/download/${encodeURIComponent(t)}`, { headers: h })).json();
		const bruto = await (await fetch(d.urlAssinada)).json();
		const lido = darfRegras.lerRetorno(bruto);
		expect(bruto.darf.numeroDocumento).toMatch(/^07\d{15}$/);
		expect(lido.numero).toBe(bruto.darf.numeroDocumento);
		expect(darfRegras.numeroDoCodigo(lido.codigoBarras)).toBe(lido.numero);
		await new Promise((ok) => { s.closeAllConnections(); s.close(() => ok()); });
	});
});
