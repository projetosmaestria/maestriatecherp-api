const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const tipos = require('../../services/geral/tipo_servico');
const filtrosTipo = require('./tipo_servico_filtros');

/*
 * Serviços > Tipos de serviços: só a parte HTTP (permissão, leitura da requisição, resposta e auditoria).
 * As regras ficam em services/geral/tipo_servico.js. A consulta (GET) não é barrada: a lista de tipos
 * também serve ao cadastro de serviços.
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Venda e Faturamento > Legislações > Federais > 054 - Tipos de serviços
const PERMISSAO = {
	novo: { codigo: '054.02', funcao: 'Novo (054.02)', acao: 'cadastrar' },
	alterar: { codigo: '054.03', funcao: 'Alterar (054.03)', acao: 'alterar' },
	excluir: { codigo: '054.04', funcao: 'Excluir (054.04)', acao: 'excluir' },
};
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Legislações &gt; Federais &gt; 054 - Tipos de serviços (Lista de Serviços da Lei Complementar n.º 116/03)';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, sem_tabela: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = { tabela: 'tipos_serv', entidade: 'Tipo de serviço', rotulos: { cod_lista: 'Código na LC 116/03', descricao: 'Descrição' } };
const paraLog = ({ cod_lista, descricao }) => ({ cod_lista, descricao });

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao} tipos de serviços.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${permissao.funcao}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof tipos.ErroTipoServico) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Tipos de serviços: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** GET /tipo_servico — listagem (texto, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		res.json(await tipos.listar(req.query, { permitido: await filtrosTipo.permitido(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar os tipos de serviços');
	}
};

/** GET /tipo_servico/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosTipo.catalogo(req, res);

/** GET /tipo_servico/lista_servicos — busca na lista da LC 116 (preenche o código e sugere a descrição). */
module.exports.listaServicos = async function (req, res) {
	try {
		res.json(await tipos.buscarListaServicos(req.query));
	} catch (erro) {
		responderErro(res, erro, 'buscar a lista de serviços');
	}
};

module.exports.read = async function (req, res) {
	try {
		res.json(await tipos.ler(Number(helper.verificarDecodificarPk(req.params.id)) || 0));
	} catch (erro) {
		responderErro(res, erro, 'carregar o tipo de serviço');
	}
};

module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const tipo = await tipos.incluir(req.body);
		await auditoria.registrar(req, { ...LOG, registroId: tipo.codigo, acao: 'I', depois: paraLog(tipo), descricao: `${tipo.cod_lista} - ${tipo.descricao}` });
		res.status(201).json(tipo);
	} catch (erro) {
		responderErro(res, erro, 'cadastrar o tipo de serviço');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois } = await tipos.alterar(req.params.id, req.body);
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: `${depois.cod_lista} - ${depois.descricao}` });
		res.json(depois);
	} catch (erro) {
		responderErro(res, erro, 'alterar o tipo de serviço');
	}
};

/** DELETE /tipo_servico/:id — um ou vários códigos separados por vírgula, tudo ou nada (409 com os que estão em uso). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidos = await tipos.excluir(req.params.id);
		for (const tipo of excluidos) {
			await auditoria.registrar(req, { ...LOG, registroId: tipo.codigo, acao: 'E', antes: paraLog(tipo), descricao: `${tipo.cod_lista} - ${tipo.descricao}` });
		}
		res.json({ message: excluidos.length === 1 ? `Tipo de serviço ${excluidos[0].cod_lista} - ${excluidos[0].descricao} excluído.` : `${excluidos.length} tipos de serviços excluídos.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir o(s) tipo(s) de serviço');
	}
};
