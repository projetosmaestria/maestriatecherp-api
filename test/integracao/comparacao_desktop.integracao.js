/*
 * Comparação com o SAX desktop: para cada referência em test/integracao/referencias/<cenario>.json (exportada do banco
 * em que o desktop fez a baixa, ver README.md), repete o mesmo cenário pela API e compara campo a campo o que foi
 * gravado (ignorando códigos, ligações, datas absolutas, usuário e textos livres) depois da baixa e depois do estorno.
 * Sem referências, o bloco fica em skip. O teste "web × web" confere a própria comparação (duas execuções iguais da web
 * não podem ter diferença).
 */
const api = require('./api');
const { CENARIOS, extrair, normalizar, diferencas, referencias } = require('./referencia');
const { U, hoje, novoCliente, novoTitulo } = require('./banco/cenario');
const { conectar, config } = require('./banco/conexao');
const { esperarStatus, semViolacoes } = require('./ciclo');

const datasRelativas = (obj) => JSON.parse(JSON.stringify(obj), (k, v) => (typeof v === 'string' && /^\+\d+$/.test(v) ? hoje(Number(v)) : v));

/** Executa o cenário pela web: { baixa, estorno } normalizados. */
async function executarNaWeb(c, sessao) {
	const cliente = await novoCliente({ credito: c.credito || 0 });
	const codigos = [];
	for (const t of c.titulos) codigos.push(await novoTitulo({ cliente, valor: t.valor, tipo: t.tipo, vencimento: hoje(t.vencimento) }));
	const usuario = c.caixa ? U.JULIANA : U.SUPERVISOR;
	if (c.caixa && !sessao) throw new Error('cenário de caixa sem caixa aberto');
	const pedido = datasRelativas(c.pedido(codigos, cliente));
	esperarStatus(await api.baixar(usuario, pedido), 201, `baixa do cenário ${c.nome}`);
	await semViolacoes(`na baixa do cenário ${c.nome}`);
	const con = await conectar();
	try {
		const baixa = normalizar(await extrair(con, config().prefixo, codigos), hoje());
		esperarStatus(await api.estornar(usuario, codigos[0]), 200, `estorno do cenário ${c.nome}`);
		const estorno = normalizar(await extrair(con, config().prefixo, codigos), hoje());
		return { baixa, estorno };
	} finally {
		await con.end();
	}
}

let sessao;
beforeAll(async () => { sessao = await api.caixaAberto(U.JULIANA, 20, 500); });

test('web × web: o mesmo cenário feito duas vezes não tem diferença depois da normalização', async () => {
	for (const nome of ['dinheiro_conta_juros', 'cheque_caixa', 'cartao_loja_caixa', 'parcial_conta']) {
		const c = CENARIOS.find((x) => x.nome === nome);
		const a = await executarNaWeb(c, sessao);
		const b = await executarNaWeb(c, sessao);
		expect(diferencas(a.baixa, b.baixa)).toEqual([]);
		expect(diferencas(a.estorno, b.estorno)).toEqual([]);
		expect(a.baixa.ct_receb.length).toBeGreaterThan(0);
	}
});

const refs = referencias();
(refs.length ? describe : describe.skip)(`web × desktop (${refs.length} referência(s) em test/integracao/referencias)`, () => {
	test.each(refs.map((r) => [r.cenario, r]))('%s', async (nome, ref) => {
		const c = CENARIOS.find((x) => x.nome === nome);
		if (!c) throw new Error(`Cenário ${nome} da referência não existe em referencia.js`);
		const web = await executarNaWeb(c, sessao);
		if (ref.depois_baixa) expect(diferencas(ref.depois_baixa, web.baixa)).toEqual([]);
		if (ref.depois_estorno) expect(diferencas(ref.depois_estorno, web.estorno)).toEqual([]);
	});
});

afterAll(() => api.encerrar());
