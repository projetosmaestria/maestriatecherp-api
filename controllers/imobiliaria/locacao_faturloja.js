const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const faturamentos = require('../../services/imobiliaria/locacao_faturloja');
const filtrosFaturamento = require('./locacao_faturloja_filtros');

/*
 * Imobiliária > Faturamento de loja: só a parte HTTP (permissão, empresas liberadas, leitura da requisição, resposta e
 * auditoria). As regras ficam em services/imobiliaria/locacao_faturloja.js. A consulta (GET) não é barrada pela
 * permissão (pode servir a outras telas); ela segue as empresas liberadas ao usuário (Colaboradores > Liberação de
 * filial), pela empresa da locação do lançamento (filiais.condicao(req, 'L.LIG_ID_FILIAL')).
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Imobiliária > Contratos > 449 - Contrato de Locação > 452 - Faturamento de Loja
const ITEM = 'Contratos &gt; 449 - Contrato de Locação &gt; 452 - Faturamento de Loja';
const PERMISSAO = {
	novo: { codigo: '452.02', funcao: 'Novo (452.02)', acao: 'lançar o faturamento de loja' },
	alterar: { codigo: '452.03', funcao: 'Alterar (452.03)', acao: 'alterar o faturamento de loja' },
	excluir: { codigo: '452.04', funcao: 'Excluir (452.04)', acao: 'excluir lançamentos do faturamento de loja' },
	// "Somar na base do Imposto de Renda" muda o lançamento: a mesma permissão de alterar (como o desktop desde 4be37f6d2)
	somarIr: { codigo: '452.03', funcao: 'Alterar (452.03)', acao: 'mandar somar o faturamento de loja na base do Imposto de Renda' },
};
const caminho = (p) => `Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Imobiliária &gt; ${ITEM}`
	+ ` &gt; Marcar ${p.funcao}`;
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, duplicidade: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'locacao_faturloja',
	entidade: 'Faturamento de loja',
	rotulos: {
		locacao: 'Locação',
		imovel: 'Imóvel',
		data_refer: 'Data de referência',
		valor_fatur: 'Faturamento informado',
		perc_fatur: '% sobre o faturamento',
		valor_referencia: 'Valor de referência',
		valor_calculado: 'Valor calculado',
		calcular_dobrado: '13º dobrado',
		repassar: 'Repassar ao proprietário',
		soma_base_ir: 'Somar na base do IR',
		situacao: 'Situação',
	},
};
const simNao = (v) => (v === 'S' ? 'Sim' : 'Não');
const paraLog = (r) => ({
	locacao: `${r.locacao}${r.locatario_nome ? ` - ${r.locatario_nome}` : ''}`,
	imovel: `${r.imovel}${r.imovel_nome ? ` - ${r.imovel_nome}` : ''}${r.tipo_imovel === 'S' ? ' (sub-box)' : ''}`,
	data_refer: faturamentos.br(r.data_refer),
	valor_fatur: faturamentos.fmt(r.valor_fatur),
	perc_fatur: faturamentos.fmt(r.perc_fatur),
	valor_referencia: faturamentos.fmt(r.valor_referencia),
	valor_calculado: faturamentos.fmt(r.valor_calculado),
	calcular_dobrado: simNao(r.calcular_dobrado),
	repassar: simNao(r.repassar),
	soma_base_ir: simNao(r.soma_base_ir),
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
	if (erro instanceof faturamentos.ErroFaturamento) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Faturamento de loja: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

const filtroFilial = (req) => filiais.condicao(req, 'L.LIG_ID_FILIAL');

/** GET /locacao_faturloja — listagem (texto, situacao, inicio, fim, filial, locacao, imovel, locatario, ids, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		res.json(await faturamentos.listar(req.query, { permitido: await filtrosFaturamento.permitido(req), filtroFilial: await filtroFilial(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar o faturamento de loja');
	}
};

/** GET /locacao_faturloja/filtros — catálogo do filtro avançado. */
module.exports.filtros = (req, res) => filtrosFaturamento.catalogo(req, res);

/** GET /locacao_faturloja/opcoes — empresas liberadas (filtro da listagem). */
module.exports.opcoes = async function (req, res) {
	try {
		res.json({ empresas: await filtrosFaturamento.empresasLiberadas(req) });
	} catch (erro) {
		responderErro(res, erro, 'carregar as opções da tela');
	}
};

/** GET /locacao_faturloja/locacao/:numero — locação, cálculo e imóveis para o formulário. */
module.exports.locacao = async function (req, res) {
	try {
		res.json(await faturamentos.dadosLocacao(req.params.numero, { filtroFilial: await filtroFilial(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar a locação');
	}
};

module.exports.read = async function (req, res) {
	try {
		res.json(await faturamentos.lerOuFalhar(faturamentos.codigoReal(req.params.id), await filtroFilial(req)));
	} catch (erro) {
		responderErro(res, erro, 'carregar o lançamento');
	}
};

/** GET /locacao_faturloja/:id/resumo — prévia da listagem. */
module.exports.resumo = async function (req, res) {
	try {
		res.json(await faturamentos.resumo(req.params.id, await filtroFilial(req)));
	} catch (erro) {
		responderErro(res, erro, 'carregar o resumo do lançamento');
	}
};

/** POST /locacao_faturloja — o faturamento de uma locação (um lançamento por imóvel), numa transação. Exige 452.02. */
module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const { registros, avisos } = await faturamentos.incluir(req.body, { filtroFilial: await filtroFilial(req) });
		for (const r of registros) {
			await auditoria.registrar(req, { ...LOG, registroId: r.codigo, acao: 'I', depois: paraLog(r), descricao: faturamentos.descrever(r) });
		}
		res.status(201).json({ ...registros[0], registros: registros.map((r) => r.codigo), avisos });
	} catch (erro) {
		responderErro(res, erro, 'lançar o faturamento de loja');
	}
};

/** PUT /locacao_faturloja/:id — altera um lançamento em aberto. Exige 452.03. */
module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois, avisos } = await faturamentos.alterar(req.params.id, req.body, { filtroFilial: await filtroFilial(req) });
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: faturamentos.descrever(depois) });
		res.json({ ...depois, avisos });
	} catch (erro) {
		responderErro(res, erro, 'alterar o faturamento de loja');
	}
};

/** POST /locacao_faturloja/:id/somar_base_ir — Mais ações: passa a somar na base do IR. Exige 452.03. */
module.exports.somarBaseIr = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.somarIr)) return;
		const { antes, depois } = await faturamentos.somarBaseIr(req.params.id, { filtroFilial: await filtroFilial(req) });
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois),
			descricao: `Somar na base do IR: ${faturamentos.descrever(depois)}` });
		res.json({ ...depois, message: `O lançamento ${depois.codigo} passa a somar na base do Imposto de Renda.` });
	} catch (erro) {
		responderErro(res, erro, 'mandar somar o lançamento na base do IR');
	}
};

/** DELETE /locacao_faturloja/:id — um ou vários números separados por vírgula, tudo ou nada (409 com os em prévia ou faturados). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidos = await faturamentos.excluir(req.params.id, { filtroFilial: await filtroFilial(req) });
		for (const r of excluidos) {
			await auditoria.registrar(req, { ...LOG, registroId: r.codigo, acao: 'E', antes: paraLog(r), descricao: faturamentos.descrever(r) });
		}
		res.json({ message: excluidos.length === 1 ? `Lançamento ${excluidos[0].codigo} excluído.` : `${excluidos.length} lançamentos excluídos.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir o(s) lançamento(s) do faturamento de loja');
	}
};
