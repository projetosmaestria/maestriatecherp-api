// Chamadas à API carregada em processo (supertest sobre o app, NODE_ENV=test) e às rotinas de caixa do serviço único,
// usadas para montar os cenários (abrir/fechar/encerrar caixa, conciliar lançamento) como a tela faria.
const jwt = require('jsonwebtoken');
const request = require('supertest');
const { TOKEN_API, CONTA, PLANO } = require('./banco/cenario');

let app;
function obterApp() {
	if (!app) app = require('../../app');
	return app;
}

/** { status, body } da chamada como o colaborador `usuario` (JWT gerado com o SECRET do ambiente). */
async function chamar(usuario, metodo, rota, corpo) {
	const token = jwt.sign({ codigo: Number(usuario) }, process.env.SECRET);
	let r = request(obterApp())[metodo.toLowerCase()](rota).set('token-api-sax', TOKEN_API).set('x-access-token', token);
	if (corpo !== undefined) r = r.send(corpo);
	const resp = await r;
	return { status: resp.status, body: resp.body };
}

const baixar = (usuario, corpo) => chamar(usuario, 'POST', '/baixa_titulos', { tipo: 'R', ...corpo });
const estornar = (usuario, codigo, extra = {}) => chamar(usuario, 'POST', '/baixa_titulos/estorno', { tipo: 'R', codigo, ...extra });
const preparar = (usuario, codigos, data) => chamar(usuario, 'GET', `/baixa_titulos/preparar?codigos=${[].concat(codigos).join(',')}${data ? `&data=${data}` : ''}`);
/** Total devido (com juros/multa sugeridos) dos títulos, pela prévia da baixa. */
async function devido(usuario, codigos, data) {
	const r = await preparar(usuario, codigos, data);
	if (r.status !== 200) throw new Error(`preparar ${codigos}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
	return Math.round(r.body.titulos.reduce((s, x) => s + x.devido, 0) * 100) / 100;
}

// ------------------------------------------------------------- caixa (serviço único, como a tela de Movimento de caixa)
const servico = () => {
	obterApp();
	return { b: require('../../services/financeiro/baixa/banco'), caixa: require('../../services/financeiro/caixa_balcao'), conta: require('../../services/financeiro/baixa/conta') };
};
const naTransacao = (rotina) => { const { b } = servico(); return b.emTransacao(null, rotina); };

/** Abre o caixa `caixa` para o usuário e, com `dinheiro`, transfere esse valor do banco para ele. Devolve a sessão. */
async function abrirCaixa(usuario, caixa, dinheiro = 0) {
	const { caixa: cx } = servico();
	const s = await naTransacao((t) => cx.abrir(t, { usuario, caixa, todos: true }));
	if (dinheiro > 0) await naTransacao((t) => cx.transferirContaParaCaixa(t, { sessao: s.id, conta: CONTA.BANCO, valor: dinheiro, plano: PLANO.TRANSFERENCIA }));
	return s.id;
}
/** Sessão aberta do usuário ou, sem ela, abre o caixa (arquivos de teste diferentes compartilham os bancos). */
async function caixaAberto(usuario, caixa, dinheiro = 0) {
	const s = await servico().caixa.abertaDoUsuario(null, usuario);
	return s ? s.id : abrirCaixa(usuario, caixa, dinheiro);
}
const fecharCaixa = (sessao) => naTransacao((t) => servico().caixa.fechar(t, { sessao }));
const encerrarCaixa = (sessao) => naTransacao((t) => servico().caixa.encerrar(t, { sessao, conta: CONTA.BANCO, plano: PLANO.TRANSFERENCIA }));
const estornarEncerramento = (sessao) => naTransacao((t) => servico().caixa.estornarEncerramento(t, { sessao }));
const reabrirCaixa = (sessao, usuario) => naTransacao((t) => servico().caixa.reabrir(t, { sessao, usuario, supervisor: true }));
const conciliar = (lancamento, data) => naTransacao((t) => servico().conta.conciliar(t, lancamento, data));
const desconciliar = (lancamento) => naTransacao((t) => servico().conta.desconciliar(t, lancamento));
const saldosCalculados = (sessao) => servico().caixa.saldosDaSessao(null, sessao);
const regravarSaldos = (sessao) => naTransacao((t) => servico().caixa.gravarSaldos(t, sessao));

/** Fecha as conexões da API carregada em processo (afterAll de cada arquivo), para o jest terminar sem esperar o pool. */
async function encerrar() {
	if (!app) return;
	const conexoes = require('../../databases/conexoes_empresa');
	const bancoEmpresa = require('../../utils/banco_empresa');
	await conexoes.obter(bancoEmpresa.atual()).fechar();
}

module.exports = { encerrar, chamar, baixar, estornar, preparar, devido, abrirCaixa, caixaAberto, fecharCaixa, encerrarCaixa, estornarEncerramento, reabrirCaixa, conciliar, desconciliar, saldosCalculados, regravarSaldos };
