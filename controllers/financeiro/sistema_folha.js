const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const sistemas = require('../../services/financeiro/sistema_folha');
const filtrosSistema = require('./sistema_folha_filtros');

/*
 * Financeiro > Gestão de pessoal > Sistemas de folha: só a parte HTTP (permissão, leitura da requisição, resposta e
 * auditoria). As regras ficam em services/financeiro/sistema_folha.js.
 * O desktop não confere permissão nesta tela. Na web a consulta continua livre (a lista também serve aos
 * vencimentos/descontos), e incluir, alterar e excluir usam as funções do item 139, onde os sistemas são usados.
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Financeiro > Pagamentos > Holerites > 139 - Vencimentos/descontos
const PERMISSAO = {
	novo: { codigo: '139.02', funcao: 'Novo (139.02)', acao: 'cadastrar' },
	alterar: { codigo: '139.03', funcao: 'Alterar (139.03)', acao: 'alterar' },
	excluir: { codigo: '139.04', funcao: 'Excluir (139.04)', acao: 'excluir' },
};
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Pagamentos &gt; Holerites &gt; 139 - Vencimentos/descontos';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, sem_tabela: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = { tabela: 'sistema_folha', entidade: 'Sistema de folha', rotulos: { descricao: 'Descrição' } };
const paraLog = ({ descricao }) => ({ descricao });

async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao} sistemas de folha.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${permissao.funcao}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof sistemas.ErroSistemaFolha) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Sistemas de folha: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** GET /sistema_folha — listagem (texto, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		res.json(await sistemas.listar(req.query));
	} catch (erro) {
		responderErro(res, erro, 'carregar os sistemas de folha');
	}
};

/** GET /sistema_folha/filtros — catálogo do filtro avançado. */
module.exports.filtros = (req, res) => filtrosSistema.catalogo(req, res);

module.exports.read = async function (req, res) {
	try {
		res.json(await sistemas.ler(Number(helper.verificarDecodificarPk(req.params.id)) || 0));
	} catch (erro) {
		responderErro(res, erro, 'carregar o sistema de folha');
	}
};

module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const sistema = await sistemas.incluir(req.body);
		await auditoria.registrar(req, { ...LOG, registroId: sistema.codigo, acao: 'I', depois: paraLog(sistema), descricao: sistema.descricao });
		res.status(201).json(sistema);
	} catch (erro) {
		responderErro(res, erro, 'cadastrar o sistema de folha');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois } = await sistemas.alterar(req.params.id, req.body);
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: depois.descricao });
		res.json(depois);
	} catch (erro) {
		responderErro(res, erro, 'alterar o sistema de folha');
	}
};

/** DELETE /sistema_folha/:id — um ou vários códigos separados por vírgula, tudo ou nada (409 com os que estão em uso). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidos = await sistemas.excluir(req.params.id);
		for (const sistema of excluidos) {
			await auditoria.registrar(req, { ...LOG, registroId: sistema.codigo, acao: 'E', antes: paraLog(sistema), descricao: sistema.descricao });
		}
		res.json({ message: excluidos.length === 1 ? `Sistema ${excluidos[0].descricao} excluído.` : `${excluidos.length} sistemas excluídos.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir o(s) sistema(s) de folha');
	}
};
