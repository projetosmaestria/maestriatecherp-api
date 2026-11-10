const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const despesas = require('../../services/financeiro/despesa_viagem');
const filtrosDespesa = require('./despesa_viagem_filtros');

/*
 * Financeiro > Cadastros > Despesas de viagem: só a parte HTTP (permissão, leitura da requisição, resposta e auditoria).
 * As regras ficam em services/financeiro/despesa_viagem.js. A consulta (GET) não é barrada: o desktop não tem
 * função de consulta no item 200 e a lista também serve à Solicitação de Viagem.
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Financeiro > Cadastros > 200 - Despesas de Viagem
const PERMISSAO = {
	novo: { codigo: '200.01', funcao: 'Cadastra (200.01)', acao: 'cadastrar' },
	alterar: { codigo: '200.02', funcao: 'Altera (200.02)', acao: 'alterar' },
	excluir: { codigo: '200.03', funcao: 'Exclui (200.03)', acao: 'excluir' },
};
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Cadastros &gt; 200 - Despesas de Viagem';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, sem_tabela: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = { tabela: 'despesas_viagem', entidade: 'Despesa de viagem', rotulos: { descricao: 'Descrição', valor: 'Valor padrão', ativo: 'Ativa' } };
const paraLog = ({ descricao, valor, ativo }) => ({ descricao, valor, ativo });

async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao} despesas de viagem.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${permissao.funcao}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof despesas.ErroDespesa) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Despesas de viagem: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** GET /despesa_viagem — listagem (texto, ativo S/N, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		res.json(await despesas.listar(req.query, { permitido: await filtrosDespesa.permitido(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar as despesas de viagem');
	}
};

/** GET /despesa_viagem/filtros — catálogo do filtro avançado. */
module.exports.filtros = (req, res) => filtrosDespesa.catalogo(req, res);

module.exports.read = async function (req, res) {
	try {
		res.json(await despesas.ler(Number(helper.verificarDecodificarPk(req.params.id)) || 0));
	} catch (erro) {
		responderErro(res, erro, 'carregar a despesa de viagem');
	}
};

module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const despesa = await despesas.incluir(req.body);
		await auditoria.registrar(req, { ...LOG, registroId: despesa.codigo, acao: 'I', depois: paraLog(despesa), descricao: despesa.descricao });
		res.status(201).json(despesa);
	} catch (erro) {
		responderErro(res, erro, 'cadastrar a despesa de viagem');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois } = await despesas.alterar(req.params.id, req.body);
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: depois.descricao });
		res.json(depois);
	} catch (erro) {
		responderErro(res, erro, 'alterar a despesa de viagem');
	}
};

/** DELETE /despesa_viagem/:id — um ou vários códigos separados por vírgula, tudo ou nada (409 com as que estão em uso). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidas = await despesas.excluir(req.params.id);
		for (const despesa of excluidas) {
			await auditoria.registrar(req, { ...LOG, registroId: despesa.codigo, acao: 'E', antes: paraLog(despesa), descricao: despesa.descricao });
		}
		res.json({ message: excluidas.length === 1 ? `Despesa ${excluidas[0].descricao} excluída.` : `${excluidas.length} despesas excluídas.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir a(s) despesa(s) de viagem');
	}
};
