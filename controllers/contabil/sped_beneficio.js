const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const beneficios = require('../../services/contabil/sped_beneficio');
const filtrosBeneficio = require('./sped_beneficio_filtros');

/*
 * Contábil e Escrita > SPED > Indicador de benefício: só a parte HTTP (permissão, leitura da requisição, resposta e
 * auditoria). As regras ficam em services/contabil/sped_beneficio.js. O desktop não tem tela nem permissão própria para
 * a tabela (criada na etapa 0 e só lida pelo Gerar SPED Fiscal): usa a mesma 692 dos créditos (Sped Fiscal: Créditos de
 * ICMS, ICMSST, IPI), por ser o cadastro de regras do mesmo arquivo — 692.01 Consultar, .02 Novo, .03 Alterar e
 * .04 Excluir. A tabela vale para todas as empresas (não há filtro de empresa).
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Escrita Fiscal &gt; Sped Fiscal/Pis e Cofins &gt; 692 - Creditos ICMS/ICMSST/IPI';
const PERMISSAO = {
	consultar: { codigo: '692.01', caminho: `${CAMINHO} &gt; Marcar Consultar (692.01)`, acao: 'consultar o indicador de benefício do SPED Fiscal' },
	incluir: { codigo: '692.02', caminho: `${CAMINHO} &gt; Marcar Novo (692.02)`, acao: 'incluir códigos no indicador de benefício do SPED Fiscal' },
	alterar: { codigo: '692.03', caminho: `${CAMINHO} &gt; Marcar Alterar (692.03)`, acao: 'alterar o indicador de benefício do SPED Fiscal' },
	excluir: { codigo: '692.04', caminho: `${CAMINHO} &gt; Marcar Excluir (692.04)`, acao: 'excluir códigos do indicador de benefício do SPED Fiscal' },
};
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, repetido: 409, sem_tabela: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'sped_ajuste_beneficio',
	entidade: 'Indicador de benefício do SPED Fiscal',
	rotulos: { cod_aj: 'Código do ajuste', indicador: 'Indicador de benefício', descricao: 'Descrição' },
};
const paraLog = (r) => ({ cod_aj: r.cod_aj, indicador: r.indicador_nome, descricao: r.descricao });

async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${permissao.caminho}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof beneficios.ErroBeneficio) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Indicador de benefício do SPED: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** GET /contabil_sped_beneficio — listagem (texto, uf, tipo, indicador, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.consultar)) return;
		res.json(await beneficios.listar(req, req.query, { permitido: await filtrosBeneficio.permitido(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar o indicador de benefício');
	}
};

module.exports.filtros = async function (req, res) {
	if (await barrarSemPermissao(req, res, PERMISSAO.consultar)) return;
	return filtrosBeneficio.catalogo(req, res);
};

/** GET /contabil_sped_beneficio/opcoes — indicadores, tipos e UFs para o formulário e os filtros. */
module.exports.opcoes = async function (req, res) {
	if (await barrarSemPermissao(req, res, PERMISSAO.consultar)) return;
	res.json({
		indicadores: Object.entries(filtrosBeneficio.INDICADORES).map(([valor, texto]) => ({ valor, texto: `${valor} - ${texto}` })),
		tipos: Object.entries(filtrosBeneficio.TIPOS).map(([valor, texto]) => ({ valor, texto, tamanho: valor === 'D' ? 10 : 8 })),
		ufs: beneficios.UFS,
		padrao: { indicador: '0' },
	});
};

module.exports.read = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.consultar)) return;
		res.json(await beneficios.ler(req.params.id));
	} catch (erro) {
		responderErro(res, erro, 'carregar o código de ajuste');
	}
};

module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.incluir)) return;
		const registro = await beneficios.incluir(req, req.body);
		await auditoria.registrar(req, { ...LOG, registroId: registro.cod_aj, acao: 'I', depois: paraLog(registro), descricao: beneficios.descrever(registro) });
		res.status(201).json(registro);
	} catch (erro) {
		responderErro(res, erro, 'incluir o código de ajuste');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois } = await beneficios.alterar(req, req.params.id, req.body);
		await auditoria.registrar(req, { ...LOG, registroId: depois.cod_aj, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: beneficios.descrever(depois) });
		res.json(depois);
	} catch (erro) {
		responderErro(res, erro, 'alterar o código de ajuste');
	}
};

/** DELETE /contabil_sped_beneficio/:codigos — um ou vários códigos separados por vírgula, tudo ou nada. */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidos = await beneficios.excluir(req, req.params.id);
		for (const r of excluidos) {
			await auditoria.registrar(req, { ...LOG, registroId: r.cod_aj, acao: 'E', antes: paraLog(r), descricao: beneficios.descrever(r) });
		}
		res.json({ message: excluidos.length === 1 ? `Código ${excluidos[0].cod_aj} excluído: passa a ir no arquivo com o indicador 0.` : `${excluidos.length} códigos excluídos: passam a ir no arquivo com o indicador 0.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir o(s) código(s) de ajuste');
	}
};

module.exports.PERMISSAO = PERMISSAO;
module.exports.LOG = LOG;
