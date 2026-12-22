const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const parametros = require('../../utils/parametros_cliente');
const ordens = require('../../services/imobiliaria/shp_chamada_capital');
const filtrosOrdem = require('./shp_chamada_capital_filtros');

/*
 * Shopping > Ordens de chamada de capital: só a parte HTTP (permissão, empresas liberadas, resposta e auditoria). As regras
 * ficam em services/imobiliaria/shp_chamada_capital.js. A consulta (GET) não é barrada pela permissão, mas segue as empresas
 * liberadas ao usuário.
 */

const PERMISSAO = {
	novo: { codigo: '719.02', funcao: 'Novo (719.02)', acao: 'criar ordens de chamada de capital' },
	alterar: { codigo: '719.03', funcao: 'Alterar (719.03)', acao: 'alterar ordens de chamada de capital' },
	excluir: { codigo: '719.04', funcao: 'Excluir (719.04)', acao: 'excluir ordens de chamada de capital' },
	relatorio: { codigo: '719.05', funcao: 'Relatório (719.05)', acao: 'emitir o relatório da chamada de capital' },
	previa: { codigo: '719.06', funcao: 'Gerar Prévia (719.06)', acao: 'gerar a prévia da chamada de capital' },
	definitivo: { codigo: '719.07', funcao: 'Gerar Definitivo (719.07)', acao: 'gerar os títulos da chamada de capital' },
	estornar: { codigo: '719.08', funcao: 'Estornar (719.08)', acao: 'estornar a chamada de capital' },
};
const caminho = (p) => `Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Shopping &gt; Faturamento &gt; 719 - Ordem Chamada de Capital &gt; Marcar ${p.funcao}`;
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, confirmar: 409 };

const LOG = {
	tabela: 'shp_ordens_chamadacap',
	entidade: 'Ordem de chamada de capital do Shopping',
	rotulos: {
		descricao: 'Descrição', empresa: 'Empresa', data_fatur: 'Data do faturamento', vencimento: 'Vencimento', valor: 'Valor da ordem', tipo_recebimento: 'Tipo de recebimento', plano: 'Plano financeiro',
		centro_custo: 'Centro de custo', observacao: 'Observação', situacao: 'Situação', total_calculado: 'Total calculado', titulos: 'Títulos',
	},
};
const comNome = (codigo, nome) => (codigo ? `${codigo}${nome ? ` - ${nome}` : ''}` : '');
const paraLog = (r, extra = {}) => ({
	descricao: r.descricao, empresa: comNome(r.filial, r.empresa_nome), data_fatur: ordens.br(r.data_fatur), vencimento: ordens.br(r.vencimento), valor: ordens.fmt(r.valor),
	tipo_recebimento: comNome(r.tipo_recebimento, r.tipo_recebimento_nome), plano: comNome(r.plano_financeiro, r.plano_nome), centro_custo: comNome(r.centro_custo, r.centro_custo_nome), observacao: r.observacao,
	situacao: ordens.SITUACOES[r.situacao] || r.situacao, total_calculado: ordens.fmt(r.total_calculado), ...extra,
});
const logDe = (r, acao, antes, depois) => ({ ...LOG, registroId: r.numero, acao, ...(antes ? { antes } : {}), ...(depois ? { depois } : {}), descricao: ordens.descrever(r) });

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
	console.error(`Chamada de capital do Shopping: erro ao ${contexto}:`, erro);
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

module.exports = {
	index: rota('carregar as ordens', null, async (req, res) => {
		res.json(await ordens.listar(req.query, { permitido: await filtrosOrdem.permitido(req), filtroFilial: await filtroOrdem(req) }));
	}),
	filtros: (req, res) => filtrosOrdem.catalogo(req, res),

	/** Empresas liberadas, a do login, a soma dos coeficientes e, da empresa pedida (ou da padrão), os tipos de recebimento e as sugestões. */
	opcoes: rota('carregar as opções da tela', null, async (req, res) => {
		const [empresas, doLogin, cadastro] = await Promise.all([filtrosOrdem.empresasLiberadas(req), parametros.empresaDoLogin().catch(() => null), ordens.situacaoDoCadastro()]);
		const existe = (f) => empresas.some((e) => e.filial === Number(f));
		const padrao = doLogin && existe(doLogin.filial) ? Number(doLogin.filial) : (empresas.length === 1 ? empresas[0].filial : 0);
		const pedida = parseInt(req.query.filial, 10) || 0;
		const filial = pedida ? (existe(pedida) ? pedida : 0) : padrao;
		res.json({ empresas, padrao, filial, ...cadastro, ...(filial ? await ordens.opcoesDaEmpresa(filial) : { tipos_recebimento: [], tipo_recebimento: 0, plano_financeiro: 0, plano_nome: '' }) });
	}),
	read: rota('carregar a ordem', null, async (req, res) => {
		res.json(await ordens.ler(ordens.codigoReal(req.params.id), await filtroOrdem(req)));
	}),
	resumo: rota('carregar o resumo da ordem', null, async (req, res) => {
		res.json(await ordens.resumo(req.params.id, { filtroFilial: await filtroOrdem(req), verTitulos: await helper.verificarPermissao('102.01', req.userId) }));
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
		res.json({ message: `Prévia gerada com ${ordens.contar(linhas, 'cobrança', 'cobranças')}.`, ...await ordens.lerPrevia(req.params.id, { filtroFilial }) });
	}),
	definitivo: rota('gerar os títulos da ordem', PERMISSAO.definitivo, async (req, res) => {
		const { antes, depois, titulos, avisos } = await ordens.gerarDefinitivo(req.params.id, { filtroFilial: await filtroOrdem(req), usuario: req.userId });
		await auditoria.registrar(req, logDe(depois, 'A', paraLog(antes, { titulos: '' }), paraLog(depois, { titulos: String(titulos.length) })));
		res.json({ message: `Ordem ${depois.numero}: ${ordens.contar(titulos.length, 'título gerado', 'títulos gerados')}, no total de R$ ${ordens.fmt(depois.total_calculado)}.`, titulos, avisos });
	}),
	estornar: rota('estornar a ordem', PERMISSAO.estornar, async (req, res) => {
		const { antes, depois, titulos } = await ordens.estornar(req.params.id, { filtroFilial: await filtroOrdem(req) });
		await auditoria.registrar(req, logDe(depois, 'A', paraLog(antes, { titulos: String(titulos) }), paraLog(depois, { titulos: '' })));
		res.json({ message: `Ordem ${depois.numero} estornada: ${ordens.contar(titulos, 'título apagado', 'títulos apagados')}.` });
	}),
};
