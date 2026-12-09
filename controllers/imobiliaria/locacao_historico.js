const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const historico = require('../../services/imobiliaria/locacao_historico');
const filtrosHistorico = require('./locacao_historico_filtros');

/*
 * Imobiliária > Histórico de locações (auditoria da locação): só a parte HTTP (permissão, empresas liberadas, leitura
 * da requisição, resposta e auditoria). As regras ficam em services/imobiliaria/locacao_historico.js.
 * No desktop a permissão 459 (Auditoria locação) tem só "Acessar" e vale para consultar, incluir, alterar e excluir
 * observações manuais; na web é igual (decisão de 02/12/2026): tudo exige 459.01, inclusive a consulta, porque o
 * histórico é do contrato e não serve a buscas de outras telas (a tela de Locações tem as dela, 449.08/449.09).
 * Segue as empresas liberadas ao usuário (Colaboradores > Liberação de filial), pela empresa da locação.
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Imobiliária > Auditoria > 459 - Auditoria locação
const ITEM = 'Auditoria &gt; 459 - Auditoria locação';
const PERMISSAO = {
	consultar: { codigo: '459.01', funcao: 'Acessar (459.01)', acao: 'consultar o histórico de locações' },
	novo: { codigo: '459.01', funcao: 'Acessar (459.01)', acao: 'registrar observações no histórico de locações' },
	alterar: { codigo: '459.01', funcao: 'Acessar (459.01)', acao: 'alterar observações do histórico de locações' },
	excluir: { codigo: '459.01', funcao: 'Acessar (459.01)', acao: 'excluir observações do histórico de locações' },
};
const caminho = (p) => `Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Imobiliária &gt; ${ITEM}`
	+ ` &gt; Marcar ${p.funcao}`;
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'locacao_auditoria',
	entidade: 'Histórico de locação',
	rotulos: { locacao: 'Locação', tipo: 'Tipo', mensagem: 'Histórico' },
};
const paraLog = (r) => ({
	locacao: `${r.locacao}${r.locatario_nome ? ` - ${r.locatario_nome}` : ''}`,
	tipo: r.tipo_nome,
	mensagem: r.mensagem,
});

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${caminho(permissao)}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof historico.ErroHistorico) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Histórico de locações: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

const filtroFilial = (req) => filiais.condicao(req, 'L.LIG_ID_FILIAL');

/** GET /locacao_historico — listagem (texto, tipo, inicio, fim, filial, locacao, usuario, locatario, ids, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.consultar)) return;
		res.json(await historico.listar(req.query, { permitido: await filtrosHistorico.permitido(req), filtroFilial: await filtroFilial(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar o histórico de locações');
	}
};

/** GET /locacao_historico/filtros — catálogo do filtro avançado. */
module.exports.filtros = async function (req, res) {
	if (await barrarSemPermissao(req, res, PERMISSAO.consultar)) return;
	return filtrosHistorico.catalogo(req, res);
};

/** GET /locacao_historico/opcoes — empresas liberadas (filtro da listagem). */
module.exports.opcoes = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.consultar)) return;
		res.json({ empresas: await filtrosHistorico.empresasLiberadas(req) });
	} catch (erro) {
		responderErro(res, erro, 'carregar as opções da tela');
	}
};

/** GET /locacao_historico/locacao/:numero — locação para o formulário (locatário, empresa, situação, imóveis). */
module.exports.locacao = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.consultar)) return;
		res.json(await historico.dadosLocacao(req.params.numero, { filtroFilial: await filtroFilial(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar a locação');
	}
};

/** GET /locacao_historico/locacao/:numero/registros — histórico completo de uma locação (relatório). */
module.exports.daLocacao = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.consultar)) return;
		res.json(await historico.historicoDaLocacao(req.params.numero, { filtroFilial: await filtroFilial(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar o histórico da locação');
	}
};

module.exports.read = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.consultar)) return;
		res.json(await historico.lerOuFalhar(historico.codigoReal(req.params.id), await filtroFilial(req)));
	} catch (erro) {
		responderErro(res, erro, 'carregar o registro do histórico');
	}
};

/** GET /locacao_historico/:id/resumo — prévia da listagem. */
module.exports.resumo = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.consultar)) return;
		res.json(await historico.resumo(req.params.id, await filtroFilial(req)));
	} catch (erro) {
		responderErro(res, erro, 'carregar o resumo do registro');
	}
};

/** POST /locacao_historico — { locacao, mensagem }: observação manual. Exige 459.01. */
module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const r = await historico.incluir(req.body, { filtroFilial: await filtroFilial(req), usuario: req.userId });
		await auditoria.registrar(req, { ...LOG, registroId: r.codigo, acao: 'I', depois: paraLog(r), descricao: historico.descrever(r) });
		res.status(201).json(r);
	} catch (erro) {
		responderErro(res, erro, 'registrar a observação');
	}
};

/** PUT /locacao_historico/:id — { locacao, mensagem }: só observação manual. Exige 459.01. */
module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois } = await historico.alterar(req.params.id, req.body, { filtroFilial: await filtroFilial(req) });
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: historico.descrever(depois) });
		res.json(depois);
	} catch (erro) {
		responderErro(res, erro, 'alterar a observação');
	}
};

/** DELETE /locacao_historico/:id — um ou vários números separados por vírgula, tudo ou nada (409 com os automáticos). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidos = await historico.excluir(req.params.id, { filtroFilial: await filtroFilial(req) });
		for (const r of excluidos) {
			await auditoria.registrar(req, { ...LOG, registroId: r.codigo, acao: 'E', antes: paraLog(r), descricao: historico.descrever(r) });
		}
		res.json({ message: excluidos.length === 1 ? `Registro ${excluidos[0].codigo} excluído.` : `${excluidos.length} registros excluídos.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir o(s) registro(s) do histórico');
	}
};
