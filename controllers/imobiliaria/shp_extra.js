const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const parametros = require('../../utils/parametros_cliente');
const extras = require('../../services/imobiliaria/shp_extra');
const filtrosExtra = require('./shp_extra_filtros');

/*
 * Shopping > Extras: só a parte HTTP (permissão, empresas liberadas, resposta e auditoria). As regras ficam em
 * services/imobiliaria/shp_extra.js. A consulta (GET) não é barrada pela permissão, mas segue as empresas liberadas ao
 * usuário (Colaboradores > Liberação de filial).
 */

const PERMISSAO = {
	novo: { codigo: '179.02', funcao: 'Novo (179.02)', acao: 'lançar extras do Shopping' },
	alterar: { codigo: '179.03', funcao: 'Alterar (179.03)', acao: 'alterar extras do Shopping' },
	relatorio: { codigo: '179.04', funcao: 'Relatórios (179.04)', acao: 'emitir o relatório de extras do Shopping' },
	excluir: { codigo: '179.05', funcao: 'Excluir (179.05)', acao: 'excluir extras do Shopping' },
};
const caminho = (p) => `Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Shopping &gt; Faturamento &gt; 179 - Extras &gt; Marcar ${p.funcao}`;
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, confirmar: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'shp_extras',
	entidade: 'Extra do Shopping',
	rotulos: {
		empresa: 'Empresa', box: 'Box', servico: 'Serviço', tipo: 'Tipo de cobrança', deb_cre: 'Débito ou crédito', valor: 'Valor', vencimento: 'Vencimento', parcela: 'Parcela',
		lote: 'Lote', observacao: 'Observação',
	},
};
const paraLog = (r) => ({
	empresa: `${r.filial}${r.empresa_nome ? ` - ${r.empresa_nome}` : ''}`,
	box: r.box_nome,
	servico: `${r.servico} - ${r.servico_nome}`,
	tipo: extras.TIPOS[r.tipo] || r.tipo,
	deb_cre: extras.nomeDebCre(r.deb_cre),
	valor: extras.fmt(r.valor),
	vencimento: extras.br(r.vencimento),
	parcela: r.parcela,
	lote: r.lote || '',
	observacao: r.observacao,
});
const logDe = (r, acao, antes, depois) => ({ ...LOG, registroId: r.numero, acao, ...(antes ? { antes: paraLog(antes) } : {}), ...(depois ? { depois: paraLog(depois) } : {}), descricao: extras.descrever(r) });

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${caminho(permissao)}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof extras.ErroExtra) return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	console.error(`Extras do Shopping: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

const filtroFilial = (req) => filiais.condicao(req, 'X.ID_FILIAL');

/** GET /shp_extra — listagem, com os totais de débitos e créditos. */
module.exports.index = async function (req, res) {
	try {
		res.json(await extras.listar(req.query, { permitido: await filtrosExtra.permitido(req), filtroFilial: await filtroFilial(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar os extras');
	}
};

/** GET /shp_extra/filtros — catálogo do filtro avançado. */
module.exports.filtros = (req, res) => filtrosExtra.catalogo(req, res);

/** GET /shp_extra/opcoes — empresas liberadas (com o tipo de cobrança sugerido) e a do login. */
module.exports.opcoes = async function (req, res) {
	try {
		const [liberadas, doLogin, nomes] = await Promise.all([
			filtrosExtra.empresasLiberadas(req), parametros.empresaDoLogin().catch(() => null),
			principal.query('SELECT FILIAL filial, NOME_REDUZ nome FROM empresas', { type: QueryTypes.SELECT }),
		]);
		// Sugestão pela regra do desktop: nome reduzido começando com P é a empresa da publicidade
		const publicidade = new Set(nomes.filter((e) => /^P/i.test(String(e.nome || '').trim())).map((e) => Number(e.filial)));
		const empresas = liberadas.map((e) => ({ ...e, tipo_sugerido: publicidade.has(e.filial) ? 'P' : 'C' }));
		const padrao = doLogin && empresas.some((e) => e.filial === Number(doLogin.filial)) ? Number(doLogin.filial) : (empresas.length === 1 ? empresas[0].filial : 0);
		res.json({ empresas, padrao });
	} catch (erro) {
		responderErro(res, erro, 'carregar as opções da tela');
	}
};

/** GET /shp_extra/relatorio?modelo=box|servico|locatario|proprietario — linhas do relatório. Exige 179.04. */
module.exports.relatorio = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.relatorio)) return;
		res.json(await extras.relatorio(req.query, { permitido: await filtrosExtra.permitido(req), filtroFilial: await filtroFilial(req) }));
	} catch (erro) {
		responderErro(res, erro, 'gerar o relatório de extras');
	}
};

module.exports.read = async function (req, res) {
	try {
		res.json(await extras.lerOuFalhar(extras.codigoReal(req.params.id), await filtroFilial(req)));
	} catch (erro) {
		responderErro(res, erro, 'carregar o extra');
	}
};

/** GET /shp_extra/:id/resumo — prévia da listagem. */
module.exports.resumo = async function (req, res) {
	try {
		res.json(await extras.resumo(req.params.id, { filtroFilial: await filtroFilial(req), verNota: await helper.verificarPermissao('033.01', req.userId) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar o resumo do extra');
	}
};

/** GET /shp_extra/lote/:lote — extras do lote (conferência antes de excluir). */
module.exports.lote = async function (req, res) {
	try {
		res.json(await extras.lerLote(req.params.lote, { filtroFilial: await filtroFilial(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar o lote');
	}
};

/** POST /shp_extra — lança o extra em um ou vários boxes e parcelas, num lote só. Exige 179.02. */
module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const { lote, registros, totais, avisos } = await extras.incluir(req.body, { liberadas: await filiais.permitidas(req), usuario: req.userId });
		await auditoria.registrarLote(req, registros.map((r) => logDe(r, 'I', null, r)));
		res.status(201).json({ lote, quantidade: registros.length, codigos: registros.map((r) => r.codigo), totais, avisos });
	} catch (erro) {
		responderErro(res, erro, 'lançar o extra');
	}
};

/** PUT /shp_extra/:id — altera um extra em aberto. Exige 179.03. */
module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois, avisos } = await extras.alterar(req.params.id, req.body, { filtroFilial: await filtroFilial(req), liberadas: await filiais.permitidas(req), usuario: req.userId });
		await auditoria.registrar(req, logDe(depois, 'A', antes, depois));
		res.json({ ...depois, avisos });
	} catch (erro) {
		responderErro(res, erro, 'alterar o extra');
	}
};

/** DELETE /shp_extra/lote/:lote — o lote inteiro, tudo ou nada. Exige 179.05. */
module.exports.deleteLote = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidos = await extras.excluirLote(req.params.lote, { filtroFilial: await filtroFilial(req), usuario: req.userId });
		await auditoria.registrarLote(req, excluidos.map((r) => logDe(r, 'E', r)));
		res.json({ message: `Lote ${excluidos[0].lote} excluído (${excluidos.length} ${excluidos.length === 1 ? 'extra' : 'extras'}).` });
	} catch (erro) {
		responderErro(res, erro, 'excluir o lote');
	}
};

/** DELETE /shp_extra/:id — um ou vários números separados por vírgula, tudo ou nada. Exige 179.05. */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidos = await extras.excluir(req.params.id, { filtroFilial: await filtroFilial(req), usuario: req.userId });
		await auditoria.registrarLote(req, excluidos.map((r) => logDe(r, 'E', r)));
		res.json({ message: excluidos.length === 1 ? `Extra ${excluidos[0].numero} excluído.` : `${excluidos.length} extras excluídos.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir o(s) extra(s)');
	}
};
