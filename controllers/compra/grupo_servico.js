const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const grupos = require('../../services/compras/grupo_servico');
const filtrosGrupo = require('./grupo_servico_filtros');

/*
 * Cadastros > Serviços > Grupos: só a parte HTTP (permissão, leitura da requisição, resposta e auditoria).
 * As regras ficam em services/compras/grupo_servico.js. A consulta (GET) não é barrada: a lista de grupos
 * também serve ao cadastro de serviços, às regras e às análises.
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Venda e Faturamento > Cadastros > Serviços > 014 - Grupos
const PERMISSAO = {
	novo: { codigo: '014.02', funcao: 'Novo (014.02)', acao: 'cadastrar' },
	alterar: { codigo: '014.03', funcao: 'Alterar (014.03)', acao: 'alterar' },
	excluir: { codigo: '014.04', funcao: 'Excluir (014.04)', acao: 'excluir' },
};
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Serviços &gt; 014 - Grupos';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = { tabela: 'cad_sgru', entidade: 'Grupo de serviços', rotulos: { nome: 'Nome' } };
const paraLog = (g) => ({ nome: g.nome });

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao} grupos de serviços.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${permissao.funcao}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof grupos.ErroGrupoServico) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Grupos de serviços: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** GET /grupo_servico — listagem (texto, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		res.json(await grupos.listar(req.query, { permitido: await filtrosGrupo.permitido(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar os grupos de serviços');
	}
};

/** GET /grupo_servico/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosGrupo.catalogo(req, res);

module.exports.read = async function (req, res) {
	try {
		res.json(await grupos.ler(Number(helper.verificarDecodificarPk(req.params.id)) || 0));
	} catch (erro) {
		responderErro(res, erro, 'carregar o grupo de serviços');
	}
};

module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const grupo = await grupos.incluir(req.body);
		await auditoria.registrar(req, { ...LOG, registroId: grupo.codigo, acao: 'I', depois: paraLog(grupo), descricao: grupo.nome });
		res.status(201).json(grupo);
	} catch (erro) {
		responderErro(res, erro, 'cadastrar o grupo de serviços');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois } = await grupos.alterar(req.params.id, req.body);
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: depois.nome });
		res.json(depois);
	} catch (erro) {
		responderErro(res, erro, 'alterar o grupo de serviços');
	}
};

/** DELETE /grupo_servico/:id — um ou vários códigos separados por vírgula, tudo ou nada (409 com os que estão em uso). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidos = await grupos.excluir(req.params.id);
		for (const grupo of excluidos) {
			await auditoria.registrar(req, { ...LOG, registroId: grupo.codigo, acao: 'E', antes: paraLog(grupo), descricao: grupo.nome });
		}
		res.json({ message: excluidos.length === 1 ? `Grupo ${excluidos[0].nome} excluído.` : `${excluidos.length} grupos excluídos.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir o(s) grupo(s) de serviços');
	}
};
