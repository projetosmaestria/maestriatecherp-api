const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const EstoqueMovimento = require('../../services/estoque/movimento');
const { interno } = require('../vendas/pedido_venda');
const { ErroFaturar } = require('../../services/vendas/faturar_pedido');
const lista = require('../../services/editora/contratos/lista');
const detalhe = require('../../services/editora/contratos/detalhe');
const faturamento = require('../../services/editora/contratos/faturamento');
const { erro } = require('../../services/editora/comum');
const { criarRota, permissao, negar, pode, codigoDe, extrasDe, filtrosDe } = require('./rota');

/*
 * Editora > Vendas > Contrato. As ações que valem para qualquer contrato (status, estorno, cancelamento, separação,
 * edição e impressão) usam as rotas de /pedidos_venda e /contratos_venda; aqui ficam a consulta por assinatura, a
 * autorização e o faturamento.
 *
 * Consulta como nos contratos de Vendas: em aberto 017.01 (de outros vendedores 017.13), finalizados 019.01 (019.09).
 */

const VENDA = 'Aba Venda e Faturamento &gt; Venda &gt;';
const daArvore = (p, acao) => ({ codigo: p.codigo, acao, orientacao: `<b>Solicite a um supervisor a liberação no caminho:</b><br><small>${p.caminho} &gt; Marcar ${p.nome} (${p.codigo})</small>` });
const { PERMISSAO } = interno;
const PERMISSOES = {
	abertos: daArvore(PERMISSAO.consultar_contratos, 'consultar os contratos da Editora'),
	finalizados: daArvore(PERMISSAO.consultar_contratos_finalizados, 'consultar os contratos finalizados da Editora'),
	outros_abertos: PERMISSAO.outros_orcamentos, outros_finalizados: PERMISSAO.outros_pedidos,
	autorizar: daArvore(PERMISSAO.aprovar, 'autorizar o pedido de faturamento'),
	faturar: permissao('019.16', 'Faturar', 'faturar contratos', `${VENDA} 019 - Contratos (finalizados)/Pedidos`),
};
const LOG = { tabela: 'cad_orca', entidade: 'Contrato' };
const FINALIZADO = "(a.SITUACAO IN ('AI','AP','FP','FI','BM') OR (a.SITUACAO = 'CA' AND IFNULL(a.DATA_PEDIDO, '0000-00-00') > '1900-01-01'))";
const rota = criarRota('Contratos');

/** Condição SQL dos contratos que o usuário pode ver (null quando não consulta nenhuma das duas fases). */
async function restricaoDe(req) {
	const nomes = ['abertos', 'finalizados', 'outros_abertos', 'outros_finalizados'];
	const [abertos, finalizados, outrosAbertos, outrosFinalizados] = await Promise.all(nomes.map((n) => pode(req, PERMISSOES[n])));
	if (!abertos && !finalizados) return null;
	const usuario = Number(req.userId) || -1;
	const proprio = `(a.VENDEDOR = ${usuario} OR a.TECNICO_ORCAMENTO_OS_ID = ${usuario} OR a.TECNICO_EXECUCAO_OS_ID = ${usuario})`;
	const fases = [abertos && `(NOT ${FINALIZADO}${outrosAbertos ? '' : ` AND ${proprio}`})`, finalizados && `(${FINALIZADO}${outrosFinalizados ? '' : ` AND ${proprio}`})`].filter(Boolean);
	return ` AND (${fases.join(' OR ')})${await filiais.condicao(req, 'a.FILIAL')}`;
}

/** Rota que exige consultar os contratos, além das permissões da ação; entrega a restrição pronta. */
const comContratos = (exigidas, contexto, executar) => rota(exigidas, contexto, async (req, res) => {
	const restricao = await restricaoDe(req);
	if (restricao === null) return negar(res, PERMISSOES.abertos);
	try {
		return await executar(req, res, restricao);
	} catch (e) {
		if (e instanceof ErroFaturar) return res.status(e.status).json({ message: e.message, erros: e.erros, ...e.extra });
		if (EstoqueMovimento.responderErro && EstoqueMovimento.responderErro(res, e)) return undefined;
		throw e;
	}
});

module.exports.index = comContratos([], 'carregar os contratos', async (req, res, restricao) => {
	res.json(await lista.listar(req.query, { extras: extrasDe(req, lista), restricao }));
});

module.exports.filtros = comContratos([], 'carregar os filtros', async (req, res) => res.json(await filtrosDe(lista)));

module.exports.read = comContratos([], 'carregar o contrato', async (req, res, restricao) => {
	const dados = await detalhe.completo(codigoDe(req.params.id), { restricao });
	res.json({ ...dados, permissoes: { autorizar: await pode(req, PERMISSOES.autorizar), faturar: await pode(req, PERMISSOES.faturar) } });
});

module.exports.autorizar = comContratos(PERMISSOES.autorizar, 'autorizar o contrato', async (req, res, restricao) => {
	const contrato = await faturamento.autorizar(codigoDe(req.params.id), { usuario: Number(req.userId) || 0, restricao });
	await auditoria.registrar(req, { ...LOG, registroId: contrato.codigo, acao: 'A', antes: { situacao: contrato.situacao_nome }, depois: { situacao: 'Aprovado integral' }, rotulos: { situacao: 'Situação' }, descricao: `nº ${contrato.codigo} (faturamento autorizado)` });
	res.json({ message: `Contrato ${contrato.codigo} autorizado para faturamento.` });
});

/* ---------- Faturamento ---------- */

async function comPermissoes(req, dados) {
	if (dados.naoEncontrado) throw erro(404, 'Contrato não encontrado.');
	const permissoes = { liberar_credito: await pode(req, { codigo: '017.21' }) };
	if (dados.frete_pagar) permissoes.alterar_frete_pagar = await pode(req, { codigo: '1054.01' });
	return { ...dados, permissoes };
}

module.exports.previaFaturar = comContratos(PERMISSOES.faturar, 'carregar os dados do faturamento', async (req, res, restricao) => {
	res.json(await comPermissoes(req, await faturamento.previa(codigoDe(req.params.id), { req, transacao: Number(req.query.transacao) || 0, restricao })));
});

module.exports.faturar = comContratos(PERMISSOES.faturar, 'faturar o contrato', async (req, res, restricao) => {
	const { contrato, nota } = await faturamento.faturar(codigoDe(req.params.id), req.body || {}, { req, restricao });
	res.status(201).json({ message: `Contrato ${contrato.codigo} faturado na nota ${nota.serie.nome}-${nota.numero}.`, ...nota });
});
