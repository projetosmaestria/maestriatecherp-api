const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const seguradoras = require('../../services/vendas/seguradora');
const filtrosSeguradora = require('./seguradora_filtros');

/*
 * Cadastros > Seguradoras: só a parte HTTP (permissão, leitura da requisição, resposta e auditoria).
 * As regras ficam em services/vendas/seguradora.js. A consulta (GET) não é barrada: a lista de seguradoras
 * também serve ao MDF-e.
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Venda e Faturamento > Cadastros > 1018 - Seguradoras
const PERMISSAO = {
	novo: { codigo: '1018.02', funcao: 'Novo (1018.02)', acao: 'cadastrar' },
	alterar: { codigo: '1018.03', funcao: 'Alterar (1018.03)', acao: 'alterar' },
	excluir: { codigo: '1018.04', funcao: 'Excluir (1018.04)', acao: 'excluir' },
};
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; 1018 - Seguradoras';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, sem_tabela: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = { tabela: 'seguradora', entidade: 'Seguradora', rotulos: {
	nome: 'Nome', cnpj: 'CNPJ', nome_responsavel: 'Responsável pelo seguro', cpf_responsavel: 'CPF/CNPJ do responsável',
	numero_apolice: 'Número da apólice', numero_averbacao: 'Número da averbação',
} };
const paraLog = ({ codigo, data_cadastro, ...campos }) => campos;

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao} seguradoras.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${permissao.funcao}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof seguradoras.ErroSeguradora) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Seguradoras: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** GET /seguradora — listagem (texto, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		res.json(await seguradoras.listar(req.query, { permitido: await filtrosSeguradora.permitido(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar as seguradoras');
	}
};

/** GET /seguradora/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosSeguradora.catalogo(req, res);

module.exports.read = async function (req, res) {
	try {
		res.json(await seguradoras.ler(Number(helper.verificarDecodificarPk(req.params.id)) || 0));
	} catch (erro) {
		responderErro(res, erro, 'carregar a seguradora');
	}
};

module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const seguradora = await seguradoras.incluir(req.body);
		await auditoria.registrar(req, { ...LOG, registroId: seguradora.codigo, acao: 'I', depois: paraLog(seguradora), descricao: seguradora.nome });
		res.status(201).json(seguradora);
	} catch (erro) {
		responderErro(res, erro, 'cadastrar a seguradora');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois } = await seguradoras.alterar(req.params.id, req.body);
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: depois.nome });
		res.json(depois);
	} catch (erro) {
		responderErro(res, erro, 'alterar a seguradora');
	}
};

/** DELETE /seguradora/:id — um ou vários códigos separados por vírgula, tudo ou nada (409 com as que estão em uso). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidas = await seguradoras.excluir(req.params.id);
		for (const seguradora of excluidas) {
			await auditoria.registrar(req, { ...LOG, registroId: seguradora.codigo, acao: 'E', antes: paraLog(seguradora), descricao: seguradora.nome });
		}
		res.json({ message: excluidas.length === 1 ? `Seguradora ${excluidas[0].nome} excluída.` : `${excluidas.length} seguradoras excluídas.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir a(s) seguradora(s)');
	}
};
