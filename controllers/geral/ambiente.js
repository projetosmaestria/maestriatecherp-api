const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const ambientes = require('../../services/geral/ambiente');
const filtrosAmbiente = require('./ambiente_filtros');

/*
 * Cadastros > Ambientes: só a parte HTTP (permissão, leitura da requisição, resposta e auditoria).
 * As regras ficam em services/geral/ambiente.js. A consulta (GET) não é barrada: a lista de ambientes
 * também serve às telas de orçamento e produção.
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Venda e Faturamento > Cadastros > Produtos > 1015 - Ambientes
const PERMISSAO = {
	novo: { codigo: '1015.02', funcao: 'Novo (1015.02)', acao: 'cadastrar' },
	alterar: { codigo: '1015.03', funcao: 'Alterar (1015.03)', acao: 'alterar' },
	excluir: { codigo: '1015.04', funcao: 'Excluir (1015.04)', acao: 'excluir' },
};
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; 1015 - Ambientes';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = { tabela: 'ambientes', entidade: 'Ambiente', rotulos: { descricao: 'Descrição', setor: 'Setor do estoque' } };
const paraLog = (a) => ({ descricao: a.descricao, setor: a.setor_estoque_id ? `${a.setor_estoque_id} - ${a.setor_nome}` : '' });

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao} ambientes.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${permissao.funcao}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof ambientes.ErroAmbiente) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Ambientes: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** GET /ambiente — listagem (texto, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		res.json(await ambientes.listar(req.query, { permitido: await filtrosAmbiente.permitido(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar os ambientes');
	}
};

/** GET /ambiente/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosAmbiente.catalogo(req, res);

module.exports.read = async function (req, res) {
	try {
		res.json(await ambientes.ler(Number(helper.verificarDecodificarPk(req.params.id)) || 0));
	} catch (erro) {
		responderErro(res, erro, 'carregar o ambiente');
	}
};

module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const ambiente = await ambientes.incluir(req.body);
		await auditoria.registrar(req, { ...LOG, registroId: ambiente.codigo, acao: 'I', depois: paraLog(ambiente), descricao: ambiente.descricao });
		res.status(201).json(ambiente);
	} catch (erro) {
		responderErro(res, erro, 'cadastrar o ambiente');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois } = await ambientes.alterar(req.params.id, req.body);
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: depois.descricao });
		res.json(depois);
	} catch (erro) {
		responderErro(res, erro, 'alterar o ambiente');
	}
};

/** DELETE /ambiente/:id — um ou vários códigos separados por vírgula, tudo ou nada (409 com os que estão em uso). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidos = await ambientes.excluir(req.params.id);
		for (const ambiente of excluidos) {
			await auditoria.registrar(req, { ...LOG, registroId: ambiente.codigo, acao: 'E', antes: paraLog(ambiente), descricao: ambiente.descricao });
		}
		res.json({ message: excluidos.length === 1 ? `Ambiente ${excluidos[0].descricao} excluído.` : `${excluidos.length} ambientes excluídos.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir o(s) ambiente(s)');
	}
};
