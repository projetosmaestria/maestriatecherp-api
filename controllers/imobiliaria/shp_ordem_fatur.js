const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const parametros = require('../../utils/parametros_cliente');
const ordens = require('../../services/imobiliaria/shp_ordem_fatur');
const faturamento = require('../../services/imobiliaria/shp_ordem_faturamento');
const filtrosOrdem = require('./shp_ordem_fatur_filtros');

/*
 * Shopping > Ordens de faturamento, e o faturamento do extra individual (rotas em /shp_extra): só a parte HTTP (permissão,
 * empresas liberadas, resposta e auditoria). As regras ficam em services/imobiliaria/shp_ordem_fatur.js e
 * shp_ordem_faturamento.js. A consulta (GET) não é barrada pela permissão, mas segue as empresas liberadas ao usuário.
 */

const PERMISSAO = {
	novo: { codigo: '707.02', funcao: 'Novo (707.02)', acao: 'criar ordens de faturamento do Shopping' },
	alterar: { codigo: '707.03', funcao: 'Alterar (707.03)', acao: 'alterar ordens de faturamento do Shopping' },
	excluir: { codigo: '707.04', funcao: 'Excluir (707.04)', acao: 'excluir ordens de faturamento do Shopping' },
	relatorio: { codigo: '707.05', funcao: 'Relatório (707.05)', acao: 'emitir o relatório da ordem de faturamento do Shopping' },
	previa: { codigo: '707.06', funcao: 'Gerar Prévia (707.06)', acao: 'gerar a prévia da ordem de faturamento do Shopping' },
	faturar: { codigo: '707.07', funcao: 'Gerar Definitivo (707.07)', acao: 'faturar no Shopping' },
	estornar: { codigo: '707.08', funcao: 'Estornar (707.08)', acao: 'estornar o faturamento do Shopping' },
};
const caminho = (p) => `Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Shopping &gt; Faturamento &gt; 707 - Ordem de Faturamento &gt; Marcar ${p.funcao}`;
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, confirmar: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'shp_ordens_fatur',
	entidade: 'Ordem de faturamento do Shopping',
	rotulos: {
		descricao: 'Descrição', empresa: 'Empresa', tipo: 'Tipo', data_fatur: 'Data do faturamento', vencimento: 'Vencimento', valor: 'Valor da ordem', transacao: 'Transação', serie: 'Série',
		plano: 'Plano financeiro', situacao: 'Situação', total_calculado: 'Total calculado', total_extras: 'Total de extras', notas: 'Notas', titulos: 'Títulos',
	},
};
const paraLog = (r, extra = {}) => ({
	descricao: r.descricao, empresa: `${r.filial}${r.empresa_nome ? ` - ${r.empresa_nome}` : ''}`, tipo: ordens.TIPOS[r.servico] || r.servico, data_fatur: ordens.br(r.data_fatur), vencimento: ordens.br(r.vencimento),
	valor: ordens.fmt(r.valor), transacao: `${r.transacao} - ${r.transacao_nome}`, serie: `${r.serie} - ${r.serie_nome}`, plano: `${r.plano_financeiro} - ${r.plano_nome}`,
	situacao: ordens.SITUACOES[r.situacao] || r.situacao, total_calculado: ordens.fmt(r.total_calculado), total_extras: ordens.fmt(r.total_extras), ...extra,
});
const logDe = (r, acao, antes, depois) => ({ ...LOG, registroId: r.numero, acao, ...(antes ? { antes } : {}), ...(depois ? { depois } : {}), descricao: ordens.descrever(r) });
const logExtra = (id, antes, depois) => ({ tabela: 'shp_extras', entidade: 'Extra do Shopping', registroId: id, acao: 'A', antes, depois, rotulos: { situacao: 'Situação', nota: 'Nota' }, descricao: `Extra ${id}` });

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${caminho(permissao)}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof ordens.ErroOrdem) return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	console.error(`Ordens de faturamento do Shopping: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** Handler com a permissão (opcional) e o tratamento de erro. */
const rota = (contexto, permissao, fn) => async (req, res) => {
	try {
		if (permissao && await barrarSemPermissao(req, res, permissao)) return;
		await fn(req, res);
	} catch (erro) {
		responderErro(res, erro, contexto);
	}
};
const filtroOrdem = (req) => filiais.condicao(req, 'O.FILIAL');
const filtroExtra = (req) => filiais.condicao(req, 'X.ID_FILIAL');

module.exports = {
	index: rota('carregar as ordens', null, async (req, res) => {
		res.json(await ordens.listar(req.query, { permitido: await filtrosOrdem.permitido(req), filtroFilial: await filtroOrdem(req) }));
	}),
	filtros: (req, res) => filtrosOrdem.catalogo(req, res),

	/** Empresas liberadas, a do login e, da empresa pedida (ou da padrão), as transações, as séries e os serviços. */
	opcoes: rota('carregar as opções da tela', null, async (req, res) => {
		const [empresas, doLogin] = await Promise.all([filtrosOrdem.empresasLiberadas(req), parametros.empresaDoLogin().catch(() => null)]);
		const existe = (f) => empresas.some((e) => e.filial === Number(f));
		const padrao = doLogin && existe(doLogin.filial) ? Number(doLogin.filial) : (empresas.length === 1 ? empresas[0].filial : 0);
		const pedida = parseInt(req.query.filial, 10) || 0;
		const filial = pedida ? (existe(pedida) ? pedida : 0) : padrao;
		res.json({ empresas, padrao, filial, ...(filial ? await ordens.opcoesDaEmpresa(filial) : { transacoes: [], servicos: null }) });
	}),
	read: rota('carregar a ordem', null, async (req, res) => {
		res.json(await ordens.ler(ordens.codigoReal(req.params.id), await filtroOrdem(req)));
	}),
	resumo: rota('carregar o resumo da ordem', null, async (req, res) => {
		const [verNotas, verTitulos] = await Promise.all([helper.verificarPermissao('033.01', req.userId), helper.verificarPermissao('102.01', req.userId)]);
		res.json(await ordens.resumo(req.params.id, { filtroFilial: await filtroOrdem(req), verNotas, verTitulos }));
	}),
	previa: rota('carregar a prévia', null, async (req, res) => {
		res.json(await ordens.lerPrevia(req.params.id, { filtroFilial: await filtroOrdem(req) }));
	}),
	relatorio: rota('gerar o relatório da ordem', PERMISSAO.relatorio, async (req, res) => {
		res.json(await ordens.lerPrevia(req.params.id, { filtroFilial: await filtroOrdem(req) }));
	}),
	create: rota('gravar a ordem', PERMISSAO.novo, async (req, res) => {
		const r = await ordens.incluir(req.body, { liberadas: await filiais.permitidas(req) });
		await auditoria.registrar(req, logDe(r, 'I', null, paraLog(r)));
		res.status(201).json(r);
	}),
	update: rota('alterar a ordem', PERMISSAO.alterar, async (req, res) => {
		const { antes, depois, previa_apagada: apagada } = await ordens.alterar(req.params.id, req.body, { filtroFilial: await filtroOrdem(req), liberadas: await filiais.permitidas(req) });
		await auditoria.registrar(req, logDe(depois, 'A', paraLog(antes), paraLog(depois)));
		res.json({ ...depois, previa_apagada: apagada ? 'S' : 'N' });
	}),
	delete: rota('excluir a(s) ordem(ns)', PERMISSAO.excluir, async (req, res) => {
		const excluidas = await ordens.excluir(req.params.id, { filtroFilial: await filtroOrdem(req) });
		await auditoria.registrarLote(req, excluidas.map((r) => logDe(r, 'E', paraLog(r))));
		res.json({ message: excluidas.length === 1 ? `Ordem ${excluidas[0].numero} excluída.` : `${excluidas.length} ordens excluídas.` });
	}),
	gerarPrevia: rota('gerar a prévia', PERMISSAO.previa, async (req, res) => {
		const filtroFilial = await filtroOrdem(req);
		const { antes, depois, linhas } = await ordens.gerarPrevia(req.params.id, { filtroFilial });
		await auditoria.registrar(req, logDe(depois, 'A', paraLog(antes), paraLog(depois)));
		res.json({ message: `Prévia gerada com ${linhas} ${linhas === 1 ? 'cobrança' : 'cobranças'}.`, ...await ordens.lerPrevia(req.params.id, { filtroFilial }) });
	}),
	faturar: rota('faturar a ordem', PERMISSAO.faturar, async (req, res) => {
		const { antes, depois, notas, avisos } = await faturamento.faturar(req.params.id, { filtroFilial: await filtroOrdem(req), usuario: req.userId });
		const titulos = notas.filter((n) => n.titulo).length;
		const faixa = notas.length === 1 ? `${notas[0].numero}` : `${notas[0].numero} a ${notas[notas.length - 1].numero}`;
		await auditoria.registrar(req, logDe(depois, 'A', paraLog(antes, { notas: '', titulos: '' }), paraLog(depois, { notas: `${notas.length} (${faixa})`, titulos: String(titulos) })));
		res.json({ message: `Ordem ${depois.numero} faturada: ${notas.length} ${notas.length === 1 ? 'nota' : 'notas'} (${faixa}) e ${titulos} ${titulos === 1 ? 'título' : 'títulos'}.`, notas, avisos });
	}),
	estornar: rota('estornar a ordem', PERMISSAO.estornar, async (req, res) => {
		const { antes, depois, notas, titulos } = await faturamento.estornar(req.params.id, { filtroFilial: await filtroOrdem(req) });
		await auditoria.registrar(req, logDe(depois, 'A', paraLog(antes, { notas: String(notas), titulos: String(titulos) }), paraLog(depois, { notas: '', titulos: '' })));
		res.json({ message: `Ordem ${depois.numero} estornada: ${notas} ${notas === 1 ? 'nota apagada' : 'notas apagadas'} e ${titulos} ${titulos === 1 ? 'título apagado' : 'títulos apagados'}. Os extras voltaram a ficar em aberto.` });
	}),

	// Extra individual (rotas em /shp_extra)
	opcoesExtra: rota('carregar os extras a faturar', null, async (req, res) => {
		res.json(await faturamento.opcoesExtra(req.query, { filtroFilial: await filtroExtra(req) }));
	}),
	faturarExtras: rota('faturar os extras', PERMISSAO.faturar, async (req, res) => {
		const r = await faturamento.faturarExtras(req.body, { filtroFilial: await filtroExtra(req), usuario: req.userId });
		await auditoria.registrarLote(req, r.extras.map((id) => logExtra(id, { situacao: 'Em aberto', nota: '' }, { situacao: 'Faturado', nota: String(r.numero) })));
		res.status(201).json({ message: `Nota ${r.numero} gerada para ${r.cliente_nome}: R$ ${ordens.fmt(r.total)}${r.documento ? `, título ${r.documento}` : ''}.`, ...r });
	}),
	estornarExtra: rota('estornar o extra', PERMISSAO.estornar, async (req, res) => {
		const r = await faturamento.estornarExtra(req.params.id, { filtroFilial: await filtroExtra(req) });
		await auditoria.registrarLote(req, r.extras.map((id) => logExtra(id, { situacao: 'Faturado', nota: String(r.nota || '') }, { situacao: 'Em aberto', nota: '' })));
		res.json({ message: `Nota ${r.nota || ''} estornada. ${r.extras.length === 1 ? 'O extra voltou' : `Os ${r.extras.length} extras da nota voltaram`} a ficar em aberto.`, ...r });
	}),
};
