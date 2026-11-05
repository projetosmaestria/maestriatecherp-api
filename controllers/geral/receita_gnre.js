const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const receitas = require('../../services/geral/receita_gnre');
const filtrosReceita = require('./receita_gnre_filtros');

/*
 * Tributações > Receitas GNRe: só a parte HTTP (permissão, leitura da requisição, resposta e auditoria).
 * As regras ficam em services/geral/receita_gnre.js. A consulta (GET) não é barrada: a lista de receitas
 * também serve aos parâmetros GNRe por estado.
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Venda e Faturamento > Cadastros > 699 - Receitas GNRe
const PERMISSAO = {
	novo: { codigo: '699.02', funcao: 'Novo (699.02)', acao: 'cadastrar' },
	alterar: { codigo: '699.03', funcao: 'Alterar (699.03)', acao: 'alterar' },
	excluir: { codigo: '699.04', funcao: 'Excluir (699.04)', acao: 'excluir' },
};
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; 699 - Receitas GNRe';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, sem_tabela: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = { tabela: 'receitas_gnre', entidade: 'Receita GNRe', rotulos: { uf: 'UF', codigo_gnre: 'Código', descricao: 'Descrição' } };
const paraLog = ({ codigo, ...campos }) => campos;
const rotulo = (d) => `${d.uf} ${d.codigo_gnre}`;

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao} receitas GNRe.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${permissao.funcao}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof receitas.ErroReceitaGnre) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Receitas GNRe: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** GET /receita_gnre — listagem (texto, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		res.json(await receitas.listar(req.query, { permitido: await filtrosReceita.permitido(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar as receitas GNRe');
	}
};

/** GET /receita_gnre/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosReceita.catalogo(req, res);

module.exports.read = async function (req, res) {
	try {
		res.json(await receitas.ler(Number(helper.verificarDecodificarPk(req.params.id)) || 0));
	} catch (erro) {
		responderErro(res, erro, 'carregar a receita GNRe');
	}
};

module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const receita = await receitas.incluir(req.body);
		await auditoria.registrar(req, { ...LOG, registroId: receita.codigo, acao: 'I', depois: paraLog(receita), descricao: rotulo(receita) });
		res.status(201).json(receita);
	} catch (erro) {
		responderErro(res, erro, 'cadastrar a receita GNRe');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois } = await receitas.alterar(req.params.id, req.body);
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: rotulo(depois) });
		res.json(depois);
	} catch (erro) {
		responderErro(res, erro, 'alterar a receita GNRe');
	}
};

/** DELETE /receita_gnre/:id — um ou vários códigos separados por vírgula, tudo ou nada (409 com as que estão em uso). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidos = await receitas.excluir(req.params.id);
		for (const receita of excluidos) {
			await auditoria.registrar(req, { ...LOG, registroId: receita.codigo, acao: 'E', antes: paraLog(receita), descricao: rotulo(receita) });
		}
		res.json({ message: excluidos.length === 1 ? `Receita ${rotulo(excluidos[0])} excluída.` : `${excluidos.length} receitas excluídas.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir a(s) receita(s) GNRe');
	}
};
