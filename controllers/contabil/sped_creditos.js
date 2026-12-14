const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const creditos = require('../../services/contabil/sped_creditos');
const filtrosCreditos = require('./sped_creditos_filtros');

/*
 * Contábil e Escrita > SPED > Créditos de ICMS, ICMS ST e IPI: só a parte HTTP (permissão, leitura da requisição,
 * resposta e auditoria). As regras ficam em services/contabil/sped_creditos.js. Permissões como no desktop
 * (u_cadastroParamCreditosSped.pas, aberto por Empresas com a 692.01): 692.01 Consultar (abre a tela; a lista não é
 * usada como busca em outras telas), 692.02 Novo, 692.03 Alterar e 692.04 Excluir.
 * Empresas: só as liberadas ao usuário (Colaboradores > Liberação de filial); regra de empresa não liberada responde 404.
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Escrita Fiscal &gt; Sped Fiscal/Pis e Cofins &gt; 692 - Creditos ICMS/ICMSST/IPI';
const PERMISSAO = {
	consultar: { codigo: '692.01', caminho: `${CAMINHO} &gt; Marcar Consultar (692.01)`, acao: 'consultar as regras de crédito do SPED Fiscal' },
	incluir: { codigo: '692.02', caminho: `${CAMINHO} &gt; Marcar Novo (692.02)`, acao: 'incluir regras de crédito do SPED Fiscal' },
	alterar: { codigo: '692.03', caminho: `${CAMINHO} &gt; Marcar Alterar (692.03)`, acao: 'alterar regras de crédito do SPED Fiscal' },
	excluir: { codigo: '692.04', caminho: `${CAMINHO} &gt; Marcar Excluir (692.04)`, acao: 'excluir regras de crédito do SPED Fiscal' },
};
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, repetido: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'sped_fiscal_creditos',
	entidade: 'Regra de crédito do SPED Fiscal',
	rotulos: {
		empresa: 'Empresa', transacao: 'Transação', serie: 'Série', cfop: 'CFOP', creditar_icms: 'Creditar ICMS',
		creditar_icmsst: 'Creditar ICMS ST', creditar_ipi: 'Creditar IPI', icmsst_outras_despesas: 'ICMS ST sem crédito em outras despesas',
		ipi_outras_despesas: 'IPI sem crédito em outras despesas',
	},
};
const paraLog = (r) => ({
	empresa: r.empresa, transacao: r.transacao_nome, serie: r.serie_nome, cfop: r.cfop, creditar_icms: r.creditar_icms,
	creditar_icmsst: r.creditar_icmsst, creditar_ipi: r.creditar_ipi, icmsst_outras_despesas: r.icmsst_outras_despesas,
	ipi_outras_despesas: r.ipi_outras_despesas,
});

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${permissao.caminho}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof creditos.ErroCredito) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Créditos do SPED Fiscal: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** GET /contabil_sped_creditos — listagem (texto, filial, creditar_*, fora_da_transacao, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.consultar)) return;
		res.json(await creditos.listar(req, req.query, { permitido: await filtrosCreditos.permitido(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar as regras de crédito');
	}
};

/** GET /contabil_sped_creditos/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = async function (req, res) {
	if (await barrarSemPermissao(req, res, PERMISSAO.consultar)) return;
	return filtrosCreditos.catalogo(req, res);
};

/** GET /contabil_sped_creditos/opcoes?filial= — empresas liberadas, transações de entrada (séries e CFOPs) e séries da empresa. */
module.exports.opcoes = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.consultar)) return;
		res.json(await creditos.opcoes(req, req.query.filial || req.query.empresa));
	} catch (erro) {
		responderErro(res, erro, 'carregar as opções das regras de crédito');
	}
};

module.exports.read = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.consultar)) return;
		res.json(await creditos.ler(req, req.params.id));
	} catch (erro) {
		responderErro(res, erro, 'carregar a regra de crédito');
	}
};

module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.incluir)) return;
		const { registro, avisos } = await creditos.incluir(req, req.body);
		await auditoria.registrar(req, { ...LOG, registroId: registro.numero, acao: 'I', depois: paraLog(registro), descricao: creditos.descrever(registro) });
		res.status(201).json({ ...registro, avisos });
	} catch (erro) {
		responderErro(res, erro, 'incluir a regra de crédito');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois, avisos } = await creditos.alterar(req, req.params.id, req.body);
		await auditoria.registrar(req, { ...LOG, registroId: depois.numero, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: creditos.descrever(depois) });
		res.json({ ...depois, avisos });
	} catch (erro) {
		responderErro(res, erro, 'alterar a regra de crédito');
	}
};

/** DELETE /contabil_sped_creditos/:id — um ou vários códigos separados por vírgula, tudo ou nada. */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidos = await creditos.excluir(req, req.params.id);
		for (const r of excluidos) {
			await auditoria.registrar(req, { ...LOG, registroId: r.numero, acao: 'E', antes: paraLog(r), descricao: creditos.descrever(r) });
		}
		res.json({ message: excluidos.length === 1 ? 'Regra de crédito excluída.' : `${excluidos.length} regras de crédito excluídas.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir a(s) regra(s) de crédito');
	}
};

module.exports.PERMISSAO = PERMISSAO;
module.exports.LOG = LOG;
