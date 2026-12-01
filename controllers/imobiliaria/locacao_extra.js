const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const extras = require('../../services/imobiliaria/locacao_extra');
const filtrosExtra = require('./locacao_extra_filtros');

/*
 * Imobiliária > Lançamentos extras da locação: só a parte HTTP (permissão, empresas liberadas, leitura da requisição,
 * resposta e auditoria). As regras ficam em services/imobiliaria/locacao_extra.js. A consulta (GET) não é barrada pela
 * permissão (pode servir a buscas de outras telas); ela segue as empresas liberadas ao usuário (Colaboradores >
 * Liberação de filial), pela empresa da locação do lançamento (filiais.condicao(req, 'L.LIG_ID_FILIAL')).
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Imobiliária > Contratos > 449 - Contrato de Locação > 451 - Extras Contrato de Locação
const ITEM = 'Contratos &gt; 449 - Contrato de Locação &gt; 451 - Extras Contrato de Locação';
const PERMISSAO = {
	novo: { codigo: '451.02', funcao: 'Novo (451.02)', acao: 'cadastrar lançamentos extras da locação' },
	alterar: { codigo: '451.03', funcao: 'Alterar (451.03)', acao: 'alterar lançamentos extras da locação' },
	excluir: { codigo: '451.04', funcao: 'Excluir (451.04)', acao: 'excluir lançamentos extras da locação' },
	// "Somar na base do Imposto de Renda" não confere permissão no desktop; na web vale a de alterar
	somarIr: { codigo: '451.03', funcao: 'Alterar (451.03)', acao: 'mandar somar lançamentos extras da locação na base do Imposto de Renda' },
};
const caminho = (p) => `Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Imobiliária &gt; ${ITEM}`
	+ ` &gt; Marcar ${p.funcao}`;
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, duplicidade: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'locacao_extras',
	entidade: 'Lançamento extra da locação',
	rotulos: {
		locacao: 'Locação',
		imovel: 'Imóvel',
		servico: 'Serviço',
		vencimento: 'Vencimento',
		parcela: 'Parcela',
		deb_cre: 'Cobrança ou desconto',
		valor: 'Valor',
		repassar: 'Repassar ao proprietário',
		soma_base_ir: 'Somar na base do IR',
		observacao: 'Observação',
		situacao: 'Situação',
	},
};
const simNao = (v) => (v === 'S' ? 'Sim' : 'Não');
const paraLog = (r) => ({
	locacao: `${r.locacao}${r.locatario_nome ? ` - ${r.locatario_nome}` : ''}`,
	imovel: `${r.imovel}${r.imovel_nome ? ` - ${r.imovel_nome}` : ''}`,
	servico: `${r.servico}${r.servico_nome ? ` - ${r.servico_nome}` : ''}`,
	vencimento: extras.br(r.vencimento),
	parcela: String(r.parcela || ''),
	deb_cre: extras.nomeDebCre(r.deb_cre),
	valor: extras.fmt(r.valor),
	repassar: simNao(r.repassar),
	soma_base_ir: simNao(r.soma_base_ir),
	observacao: r.observacao || '',
	situacao: r.situacao_nome || r.situacao,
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
	if (erro instanceof extras.ErroExtra) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Lançamentos extras da locação: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

const filtroFilial = (req) => filiais.condicao(req, 'L.LIG_ID_FILIAL');

/** GET /locacao_extra — listagem (texto, situacao, deb_cre, inicio, fim, filial, locacao, imovel, servico, locatario, ids, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		res.json(await extras.listar(req.query, { permitido: await filtrosExtra.permitido(req), filtroFilial: await filtroFilial(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar os lançamentos extras');
	}
};

/** GET /locacao_extra/filtros — catálogo do filtro avançado. */
module.exports.filtros = (req, res) => filtrosExtra.catalogo(req, res);

/** GET /locacao_extra/opcoes — empresas liberadas (filtro da listagem). */
module.exports.opcoes = async function (req, res) {
	try {
		res.json({ empresas: await filtrosExtra.empresasLiberadas(req) });
	} catch (erro) {
		responderErro(res, erro, 'carregar as opções da tela');
	}
};

/** GET /locacao_extra/locacao/:numero?incluir=&tipo= — locação e os imóveis dela para o formulário. */
module.exports.locacao = async function (req, res) {
	try {
		res.json(await extras.dadosLocacao(req.params.numero, { filtroFilial: await filtroFilial(req), incluir: req.query.incluir, incluirTipo: req.query.tipo }));
	} catch (erro) {
		responderErro(res, erro, 'carregar a locação');
	}
};

module.exports.read = async function (req, res) {
	try {
		res.json(await extras.lerOuFalhar(extras.codigoReal(req.params.id), await filtroFilial(req)));
	} catch (erro) {
		responderErro(res, erro, 'carregar o lançamento extra');
	}
};

/** GET /locacao_extra/:id/resumo — prévia da listagem. */
module.exports.resumo = async function (req, res) {
	try {
		res.json(await extras.resumo(req.params.id, await filtroFilial(req)));
	} catch (erro) {
		responderErro(res, erro, 'carregar o resumo do lançamento');
	}
};

/** POST /locacao_extra — as parcelas do lançamento, numa transação. Exige 451.02. */
module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const { registros, avisos } = await extras.incluir(req.body, { filtroFilial: await filtroFilial(req) });
		for (const r of registros) {
			await auditoria.registrar(req, { ...LOG, registroId: r.codigo, acao: 'I', depois: paraLog(r), descricao: extras.descrever(r) });
		}
		res.status(201).json({ ...registros[0], registros: registros.map((r) => r.codigo), avisos });
	} catch (erro) {
		responderErro(res, erro, 'cadastrar o lançamento extra');
	}
};

/** PUT /locacao_extra/:id — altera um lançamento (em aberto ou prévia). Exige 451.03. */
module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois, avisos } = await extras.alterar(req.params.id, req.body, { filtroFilial: await filtroFilial(req) });
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: extras.descrever(depois) });
		res.json({ ...depois, avisos });
	} catch (erro) {
		responderErro(res, erro, 'alterar o lançamento extra');
	}
};

/** POST /locacao_extra/:id/somar_base_ir — Mais ações: passa a somar na base do IR. Exige 451.03. */
module.exports.somarBaseIr = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.somarIr)) return;
		const { antes, depois } = await extras.somarBaseIr(req.params.id, { filtroFilial: await filtroFilial(req) });
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois),
			descricao: `Somar na base do IR: ${extras.descrever(depois)}` });
		res.json({ ...depois, message: `O lançamento ${depois.codigo} passa a somar na base do Imposto de Renda.` });
	} catch (erro) {
		responderErro(res, erro, 'mandar somar o lançamento na base do IR');
	}
};

/** DELETE /locacao_extra/:id — um ou vários números separados por vírgula, tudo ou nada (409 com os em prévia ou faturados). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidos = await extras.excluir(req.params.id, { filtroFilial: await filtroFilial(req) });
		for (const r of excluidos) {
			await auditoria.registrar(req, { ...LOG, registroId: r.codigo, acao: 'E', antes: paraLog(r), descricao: extras.descrever(r) });
		}
		res.json({ message: excluidos.length === 1 ? `Lançamento ${excluidos[0].codigo} excluído.` : `${excluidos.length} lançamentos excluídos.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir o(s) lançamento(s) extra(s)');
	}
};
