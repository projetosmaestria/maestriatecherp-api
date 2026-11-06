const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const baixa = require('../../services/financeiro/baixa');

/*
 * Financeiro > Utilitários do SAX desktop (u_menufinanceiro.pas): Recalcular crédito dos clientes, Recalcular crédito de
 * fornecedores (RecalcCredito.pas) e Recalcular saldo das contas/movimento (Recalcular_Saldos do FuncoesFinanceiro.pas).
 * No SAX Web a tela primeiro confere (lista só os registros com o saldo gravado diferente da soma dos lançamentos) e
 * depois recalcula os escolhidos ou todos os divergentes. A gravação fica nos serviços únicos de baixa (créditos em
 * baixa/credito*.js, saldos das contas em baixa/conta.js). Cada registro alterado vai para o log de auditoria.
 *
 *   GET  /recalculo/:tipo?codigo=   conferência (tipo = clientes | fornecedores | contas)
 *   POST /recalculo/:tipo           { codigos: [...] } ou { todos: true } — recalcula e devolve o que mudou
 */

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Utilitários';
const TIPOS = {
	clientes: { permissao: '132.01', acao: 'recalcular o crédito dos clientes', item: '132 - Recalcular créditos dos clientes' },
	fornecedores: { permissao: '133.01', acao: 'recalcular o crédito dos fornecedores', item: '133 - Recalcular créditos dos fornecedores' },
	contas: { permissao: '131.01', acao: 'recalcular os saldos das contas movimento', item: '131 - Recalcular saldos das contas movimento' },
};
const LOG = {
	clientes: { tabela: 'cad_clie', entidade: 'Cliente', rotulos: { credito: 'Saldo de crédito', liberado: 'Crédito liberado' } },
	fornecedores: { tabela: 'cad_forn', entidade: 'Fornecedor', rotulos: { credito: 'Saldo de crédito' } },
	contas: { tabela: 'ct_mvto', entidade: 'Conta movimento', rotulos: { saldo_sistema: 'Saldo do sistema', saldo_conciliado: 'Saldo conciliado' } },
};
const LIMITE = 5000;
const n = (v) => Number(v) || 0;

async function tipoDaRota(req, res) {
	const t = TIPOS[String(req.params.tipo || '').toLowerCase()];
	if (!t) { res.status(422).json({ message: 'Use clientes, fornecedores ou contas.' }); return null; }
	if (req.supervisor === 'S' || req.restrito || (await helper.verificarPermissao(t.permissao, req.userId))) return String(req.params.tipo).toLowerCase();
	res.status(403).json({ message: `Você não tem permissão para ${t.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${t.item} &gt; Marcar Acessar (${t.permissao})</small>`, permissao: t.permissao });
	return null;
}

function erro(res, e, contexto) {
	if (e instanceof baixa.ErroBaixa) return res.status(e.status).json({ message: e.message, erros: e.detalhes || [e.message] });
	console.error(`${contexto}:`, e);
	return res.status(500).json({ message: `Não foi possível ${contexto.toLowerCase()} agora.` });
}

/** Conferência de um tipo (contas: só das empresas liberadas para o usuário). */
async function conferir(req, tipo, codigo) {
	if (tipo === 'clientes') return baixa.credito.divergencias({ cliente: codigo, limite: LIMITE });
	if (tipo === 'fornecedores') return baixa.creditoFornecedor.divergencias({ fornecedor: codigo, limite: LIMITE });
	return baixa.conta.divergenciasSaldos({ conta: codigo, escopo: await filiais.condicao(req, 'c.FILIAL') });
}

/** GET /recalculo/:tipo */
module.exports.conferir = async function (req, res) {
	try {
		const tipo = await tipoDaRota(req, res);
		if (!tipo) return;
		const codigo = n(helper.verificarDecodificarPk(req.query.codigo));
		const r = await conferir(req, tipo, codigo);
		res.json({ ...r, total: r.data.length, limite: tipo === 'contas' ? null : LIMITE, data: r.data.map((x) => ({ ...x, codigo: helper.verificarCodificarPk(x.codigo) })) });
	} catch (e) { erro(res, e, 'Conferir os saldos'); }
};

/** POST /recalculo/:tipo */
module.exports.recalcular = async function (req, res) {
	try {
		const tipo = await tipoDaRota(req, res);
		if (!tipo) return;
		const corpo = req.body || {};
		// Sempre a partir da conferência: só os registros com diferença (e, nas contas, só das empresas liberadas)
		const divergentes = (await conferir(req, tipo, 0)).data.map((x) => n(x.codigo));
		let codigos = divergentes;
		if (!corpo.todos) {
			const pedidos = new Set((Array.isArray(corpo.codigos) ? corpo.codigos : String(corpo.codigos || '').split(',')).map((c) => n(helper.verificarDecodificarPk(c))).filter((c) => c > 0));
			if (!pedidos.size) return res.status(422).json({ message: 'Escolha os registros que serão recalculados.', erros: ['Escolha os registros que serão recalculados.'] });
			codigos = divergentes.filter((c) => pedidos.has(c));
		}
		const alterados = tipo === 'clientes' ? await baixa.credito.recalcularVarios(codigos)
			: tipo === 'fornecedores' ? await baixa.creditoFornecedor.recalcularVarios(codigos)
				: await baixa.conta.recalcularSaldos(codigos);
		for (const a of alterados) {
			if (tipo === 'contas') {
				await auditoria.registrar(req, { ...LOG.contas, registroId: a.codigo, acao: 'A', antes: a.antes, depois: a.depois, descricao: `${a.codigo} - ${a.nome}: saldos recalculados pelos lançamentos` });
			} else {
				const valores = (c) => (tipo === 'clientes' ? { credito: c.credito, liberado: c.liberado } : { credito: c.credito });
				await auditoria.registrar(req, { ...LOG[tipo], registroId: a.depois.codigo, acao: 'A', antes: valores(a.antes), depois: valores(a.depois), descricao: `${a.depois.codigo} - ${a.depois.nome}: crédito recalculado pelos lançamentos` });
			}
		}
		const nome = { clientes: 'cliente(s)', fornecedores: 'fornecedor(es)', contas: 'conta(s)' }[tipo];
		res.json({
			message: alterados.length ? `Recalculado: ${alterados.length} ${nome} com o saldo corrigido.` : 'Nenhum saldo precisou ser corrigido.',
			recalculados: codigos.length, alterados: alterados.map((a) => (tipo === 'contas' ? { ...a, codigo: helper.verificarCodificarPk(a.codigo) }
				: { codigo: helper.verificarCodificarPk(a.depois.codigo), nome: a.depois.nome, antes: a.antes, depois: a.depois })),
		});
	} catch (e) { erro(res, e, 'Recalcular os saldos'); }
};
