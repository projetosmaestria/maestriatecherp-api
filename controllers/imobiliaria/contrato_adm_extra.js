const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const extras = require('../../services/imobiliaria/contrato_adm_extra');
const filtrosExtra = require('./contrato_adm_extra_filtros');
const contratoFiltros = require('./contrato_adm_filtros');

/*
 * Imobiliária > Lançamentos extras do proprietário: só a parte HTTP (permissão, empresas liberadas, leitura da
 * requisição, resposta e auditoria). As regras ficam em services/imobiliaria/contrato_adm_extra.js. A consulta (GET)
 * não é barrada pela permissão (pode servir a buscas de outras telas); ela segue as empresas liberadas ao usuário
 * (Colaboradores > Liberação de filial), pela empresa do contrato de administração do lançamento.
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Imobiliária > Contratos > 448 - Contrato de Administração > 450 - Extras Contrato Administração
const ITEM = 'Contratos &gt; 448 - Contrato de Administração &gt; 450 - Extras Contrato Administração';
const PERMISSAO = {
	novo: { codigo: '450.02', funcao: 'Novo (450.02)', acao: 'cadastrar lançamentos extras do proprietário' },
	alterar: { codigo: '450.03', funcao: 'Alterar (450.03)', acao: 'alterar lançamentos extras do proprietário' },
	excluir: { codigo: '450.04', funcao: 'Excluir (450.04)', acao: 'excluir lançamentos extras do proprietário' },
};
const caminho = (p) => `Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Imobiliária &gt; ${ITEM}`
	+ ` &gt; Marcar ${p.funcao}`;
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'contrato_adm_extras',
	entidade: 'Lançamento extra do proprietário',
	rotulos: {
		proprietario: 'Proprietário',
		imovel: 'Imóvel',
		contrato: 'Contrato de administração',
		servico: 'Serviço',
		referencia: 'Data de referência',
		deb_cre: 'Débito ou crédito',
		valor: 'Valor',
		observacao: 'Observação',
		situacao: 'Situação',
	},
};
const paraLog = (r) => ({
	proprietario: `${r.proprietario}${r.proprietario_nome ? ` - ${r.proprietario_nome}` : ''}`,
	imovel: `${r.imovel}${r.imovel_nome ? ` - ${r.imovel_nome}` : ''}`,
	contrato: String(r.contrato || ''),
	servico: `${r.servico}${r.servico_nome ? ` - ${r.servico_nome}` : ''}`,
	referencia: extras.br(r.referencia),
	deb_cre: r.deb_cre === 'C' ? 'Crédito ao proprietário' : 'Débito ao proprietário',
	valor: extras.fmt(r.valor),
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
	console.error(`Lançamentos extras do proprietário: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

const registrarInclusoes = (req, registros) => Promise.all(registros.map((r) => auditoria.registrar(req, {
	...LOG, registroId: r.codigo, acao: 'I', depois: paraLog(r), descricao: extras.descrever(r),
})));

/** GET /contrato_adm_extra — listagem (texto, situacao, deb_cre, inicio, fim, filial, proprietario, imovel, servico, contrato, ids, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		res.json(await extras.listar(req.query, { permitido: await filtrosExtra.permitido(req), liberadas: await filiais.permitidas(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar os lançamentos extras');
	}
};

/** GET /contrato_adm_extra/filtros — catálogo do filtro avançado. */
module.exports.filtros = (req, res) => filtrosExtra.catalogo(req, res);

/** GET /contrato_adm_extra/opcoes — empresas liberadas (filtro da listagem). */
module.exports.opcoes = async function (req, res) {
	try {
		res.json({ empresas: await contratoFiltros.empresasLiberadas(req) });
	} catch (erro) {
		responderErro(res, erro, 'carregar as opções da tela');
	}
};

/** GET /contrato_adm_extra/imoveis?proprietario=&incluir= — imóveis do proprietário para o formulário. */
module.exports.imoveis = async function (req, res) {
	try {
		res.json({ data: await extras.imoveisDoProprietario(req.query.proprietario, { liberadas: await filiais.permitidas(req), incluir: req.query.incluir }) });
	} catch (erro) {
		responderErro(res, erro, 'carregar os imóveis do proprietário');
	}
};

module.exports.read = async function (req, res) {
	try {
		res.json(await extras.lerOuFalhar(extras.codigoReal(req.params.id), await filiais.permitidas(req)));
	} catch (erro) {
		responderErro(res, erro, 'carregar o lançamento extra');
	}
};

/** GET /contrato_adm_extra/:id/resumo — prévia da listagem. */
module.exports.resumo = async function (req, res) {
	try {
		res.json(await extras.resumo(req.params.id, await filiais.permitidas(req)));
	} catch (erro) {
		responderErro(res, erro, 'carregar o resumo do lançamento');
	}
};

/** POST /contrato_adm_extra — um lançamento, ou um por mês até dezembro com replicar = 'S'. Exige 450.02. */
module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const { registros, avisos, pulados } = await extras.incluir(req.body, { liberadas: await filiais.permitidas(req) });
		await registrarInclusoes(req, registros);
		res.status(201).json({ ...registros[0], registros: registros.map((r) => r.codigo), pulados, avisos });
	} catch (erro) {
		responderErro(res, erro, 'cadastrar o lançamento extra');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois, avisos } = await extras.alterar(req.params.id, req.body, { liberadas: await filiais.permitidas(req) });
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: extras.descrever(depois) });
		res.json({ ...depois, avisos });
	} catch (erro) {
		responderErro(res, erro, 'alterar o lançamento extra');
	}
};

/** POST /contrato_adm_extra/:id/replicar — copia para os meses seguintes até dezembro (Mais ações). Exige 450.02. */
module.exports.replicar = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const { registros, pulados } = await extras.replicar(req.params.id, { liberadas: await filiais.permitidas(req) });
		await registrarInclusoes(req, registros);
		const meses = registros.map((r) => `${String(r.referencia).slice(5, 7)}/${String(r.referencia).slice(0, 4)}`);
		res.status(201).json({
			message: `${registros.length} lançamento(s) gravado(s): ${meses.join(', ')}.${pulados.length ? ` Já existiam e ficaram de fora: ${pulados.join(', ')}.` : ''}`,
			registros: registros.map((r) => r.codigo), pulados,
		});
	} catch (erro) {
		responderErro(res, erro, 'replicar o lançamento extra');
	}
};

/** DELETE /contrato_adm_extra/:id — um ou vários números separados por vírgula, tudo ou nada (409 com os que estão na ordem de repasse). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidos = await extras.excluir(req.params.id, { liberadas: await filiais.permitidas(req) });
		for (const r of excluidos) {
			await auditoria.registrar(req, { ...LOG, registroId: r.codigo, acao: 'E', antes: paraLog(r), descricao: extras.descrever(r) });
		}
		res.json({ message: excluidos.length === 1 ? `Lançamento ${excluidos[0].codigo} excluído.` : `${excluidos.length} lançamentos excluídos.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir o(s) lançamento(s) extra(s)');
	}
};
