const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const campos = require('../../services/geral/campo_extra_gnre');
const filtrosCampo = require('./campo_extra_gnre_filtros');

/*
 * Tributações > Campos extras GNRe: só a parte HTTP (permissão, leitura da requisição, resposta e auditoria).
 * As regras ficam em services/geral/campo_extra_gnre.js. A consulta (GET) não é barrada: a lista de campos extras
 * também serve ao cadastro de documentos GNRe.
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Venda e Faturamento > Cadastros > 702 - Campos Extras GNRe
const PERMISSAO = {
	novo: { codigo: '702.02', funcao: 'Novo (702.02)', acao: 'cadastrar' },
	alterar: { codigo: '702.03', funcao: 'Alterar (702.03)', acao: 'alterar' },
	excluir: { codigo: '702.04', funcao: 'Excluir (702.04)', acao: 'excluir' },
};
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; 702 - Campos Extras GNRe';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, sem_tabela: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = { tabela: 'campoextra_gnre', entidade: 'Campo extra GNRe', rotulos: { uf: 'UF', receita: 'Receita', codigo_gnre: 'Código', descricao: 'Descrição', tipo_nome: 'Tipo' } };
const paraLog = ({ codigo, tipo, ...dados }) => dados;
const rotulo = (c) => `${c.uf} ${c.receita}/${c.codigo_gnre}`;

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao} campos extras GNRe.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${permissao.funcao}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof campos.ErroCampoExtraGnre) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Campos extras GNRe: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** GET /campo_extra_gnre — listagem (texto, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		res.json(await campos.listar(req.query, { permitido: await filtrosCampo.permitido(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar os campos extras GNRe');
	}
};

/** GET /campo_extra_gnre/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosCampo.catalogo(req, res);

module.exports.read = async function (req, res) {
	try {
		res.json(await campos.ler(Number(helper.verificarDecodificarPk(req.params.id)) || 0));
	} catch (erro) {
		responderErro(res, erro, 'carregar o campo extra GNRe');
	}
};

module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const campo = await campos.incluir(req.body);
		await auditoria.registrar(req, { ...LOG, registroId: campo.codigo, acao: 'I', depois: paraLog(campo), descricao: rotulo(campo) });
		res.status(201).json(campo);
	} catch (erro) {
		responderErro(res, erro, 'cadastrar o campo extra GNRe');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois } = await campos.alterar(req.params.id, req.body);
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: rotulo(depois) });
		res.json(depois);
	} catch (erro) {
		responderErro(res, erro, 'alterar o campo extra GNRe');
	}
};

/** DELETE /campo_extra_gnre/:id — um ou vários códigos separados por vírgula, tudo ou nada (409 com os que estão em uso). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidos = await campos.excluir(req.params.id);
		for (const campo of excluidos) {
			await auditoria.registrar(req, { ...LOG, registroId: campo.codigo, acao: 'E', antes: paraLog(campo), descricao: rotulo(campo) });
		}
		res.json({ message: excluidos.length === 1 ? `Campo extra ${rotulo(excluidos[0])} excluído.` : `${excluidos.length} campos extras excluídos.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir o(s) campo(s) extra(s) GNRe');
	}
};
