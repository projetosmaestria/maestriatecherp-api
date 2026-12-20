const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const especialidades = require('../../services/editora/especialidade');
const filtrosEspecialidade = require('./especialidade_filtros');

/*
 * Editora > Cadastro > Especialidades: só a parte HTTP (permissão, leitura da requisição, resposta e auditoria). As
 * regras ficam em services/editora/especialidade.js. A consulta (GET) não é barrada pela permissão: a lista também
 * serve para escolher as especialidades nos cadastros de clientes e de produtos.
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Editora > Cadastro > 423 - Especialidades
const PERMISSAO = {
	novo: { codigo: '423.02', funcao: 'Novo (423.02)', acao: 'cadastrar' },
	alterar: { codigo: '423.03', funcao: 'Alterar (423.03)', acao: 'alterar' },
	excluir: { codigo: '423.04', funcao: 'Excluir (423.04)', acao: 'excluir' },
};
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Editora &gt; Cadastro &gt; 423 - Especialidades';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'especialidades',
	entidade: 'Especialidade',
	rotulos: { descricao: 'Descrição', especificacao: 'Especificação' },
};
const paraLog = (e) => ({ descricao: e.descricao, especificacao: e.especificacao });
const descricaoLog = (e) => `${e.codigo} - ${especialidades.descrever(e)}`;

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao} especialidades.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${permissao.funcao}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof especialidades.ErroEspecialidade) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Especialidades: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** GET /especialidade — listagem (texto, uso, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		res.json(await especialidades.listar(req.query, { permitido: await filtrosEspecialidade.permitido(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar as especialidades');
	}
};

/** GET /especialidade/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosEspecialidade.catalogo(req, res);

/** GET /especialidade/repetida?descricao=&especificacao=&codigo= — especialidade igual (para a tela avisar ao digitar). */
module.exports.repetida = async function (req, res) {
	try {
		const descricao = String(req.query.descricao || '').trim();
		const especificacao = String(req.query.especificacao || '').trim();
		const codigo = Number(helper.verificarDecodificarPk(req.query.codigo)) || 0;
		res.json({ repetida: descricao ? await especialidades.repetida({ descricao, especificacao }, codigo) : null });
	} catch (erro) {
		responderErro(res, erro, 'conferir a especialidade');
	}
};

module.exports.read = async function (req, res) {
	try {
		res.json(await especialidades.ler(Number(helper.verificarDecodificarPk(req.params.id)) || 0));
	} catch (erro) {
		responderErro(res, erro, 'carregar a especialidade');
	}
};

module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const especialidade = await especialidades.incluir(req.body);
		await auditoria.registrar(req, { ...LOG, registroId: especialidade.codigo, acao: 'I', depois: paraLog(especialidade), descricao: descricaoLog(especialidade) });
		res.status(201).json(especialidade);
	} catch (erro) {
		responderErro(res, erro, 'cadastrar a especialidade');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois } = await especialidades.alterar(req.params.id, req.body);
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: descricaoLog(depois) });
		res.json(depois);
	} catch (erro) {
		responderErro(res, erro, 'alterar a especialidade');
	}
};

/** DELETE /especialidade/:id — um ou vários códigos separados por vírgula, tudo ou nada (409 com as que estão em uso). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidas = await especialidades.excluir(req.params.id);
		for (const e of excluidas) {
			await auditoria.registrar(req, { ...LOG, registroId: e.codigo, acao: 'E', antes: paraLog(e), descricao: descricaoLog(e) });
		}
		res.json({ message: excluidas.length === 1 ? `Especialidade "${especialidades.descrever(excluidas[0])}" excluída.` : `${excluidas.length} especialidades excluídas.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir a(s) especialidade(s)');
	}
};
