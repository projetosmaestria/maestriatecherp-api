const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const ramos = require('../../services/imobiliaria/ramo');
const filtrosRamo = require('./ramo_filtros');

/*
 * Imobiliária > Cadastros > Ramos de atividade: só a parte HTTP (permissão, leitura da requisição, resposta e
 * auditoria). As regras ficam em services/imobiliaria/ramo.js. A consulta (GET) não é barrada pela permissão:
 * a lista de ramos também serve de busca no cadastro de clientes.
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Imobiliária > Cadastros > 446 - Ramo de atividade
const PERMISSAO = {
	novo: { codigo: '446.02', funcao: 'Novo (446.02)', acao: 'cadastrar' },
	alterar: { codigo: '446.03', funcao: 'Alterar (446.03)', acao: 'alterar' },
	excluir: { codigo: '446.04', funcao: 'Excluir (446.04)', acao: 'excluir' },
};
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Imobiliária &gt; Cadastros &gt; 446 - Ramo de atividade';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'ramos',
	entidade: 'Ramo de atividade',
	rotulos: { descricao: 'Descrição' },
};
const paraLog = (r) => ({ descricao: r.descricao });

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao} ramos de atividade.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${permissao.funcao}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof ramos.ErroRamo) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Ramos de atividade: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** GET /ramo — listagem (texto, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		res.json(await ramos.listar(req.query, { permitido: await filtrosRamo.permitido(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar os ramos de atividade');
	}
};

/** GET /ramo/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosRamo.catalogo(req, res);

/** GET /ramo/repetido?descricao=&codigo= — ramo com a mesma descrição (para a tela avisar ao digitar). */
module.exports.repetido = async function (req, res) {
	try {
		const descricao = String(req.query.descricao || '').trim();
		const codigo = Number(helper.verificarDecodificarPk(req.query.codigo)) || 0;
		res.json({ repetido: descricao ? await ramos.repetido(descricao, codigo) : null });
	} catch (erro) {
		responderErro(res, erro, 'conferir a descrição');
	}
};

module.exports.read = async function (req, res) {
	try {
		res.json(await ramos.ler(Number(helper.verificarDecodificarPk(req.params.id)) || 0));
	} catch (erro) {
		responderErro(res, erro, 'carregar o ramo de atividade');
	}
};

module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const ramo = await ramos.incluir(req.body);
		await auditoria.registrar(req, { ...LOG, registroId: ramo.codigo, acao: 'I', depois: paraLog(ramo), descricao: ramos.descrever(ramo) });
		res.status(201).json(ramo);
	} catch (erro) {
		responderErro(res, erro, 'cadastrar o ramo de atividade');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois } = await ramos.alterar(req.params.id, req.body);
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: ramos.descrever(depois) });
		res.json(depois);
	} catch (erro) {
		responderErro(res, erro, 'alterar o ramo de atividade');
	}
};

/** DELETE /ramo/:id — um ou vários códigos separados por vírgula, tudo ou nada (409 com os que estão em uso). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidos = await ramos.excluir(req.params.id);
		for (const ramo of excluidos) {
			await auditoria.registrar(req, { ...LOG, registroId: ramo.codigo, acao: 'E', antes: paraLog(ramo), descricao: ramos.descrever(ramo) });
		}
		res.json({ message: excluidos.length === 1 ? `Ramo "${excluidos[0].descricao}" excluído.` : `${excluidos.length} ramos de atividade excluídos.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir o(s) ramo(s) de atividade');
	}
};
