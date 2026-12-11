const auditoria = require('../../utils/auditoria');
const lancamentos = require('../../services/contabil/lancamento');
const lotes = require('../../services/contabil/lote');
const filtrosLancamento = require('./lancamento_filtros');
const controleLote = require('./lote');

/*
 * Contábil > Lançamentos contábeis (consulta por lançamento; desktop: u_consultaMvtoContabil.pas): só a parte HTTP.
 * As regras ficam em services/contabil/lancamento.js.
 *
 * Permissões do Lote de lançamentos (164 - Consulta Lançamentos, controllers/contabil/lote.js), como o desktop corrigido
 * (commit fd39eaa9e do newsax): .01 abre a tela (o front barra), .03 altera o lançamento, .05 relatórios (exportação e
 * relatório de conferência, no front) e .06 altera o lançamento de um lote da integração (pagar, receber e arquivo
 * retorno), além da .03. A consulta (GET) não é barrada aqui, como nas demais telas do contábil.
 *
 * A alteração fica no histórico do lançamento (contabil_lote_mvto) e no do lote (contabil_lote, campo "Lançamentos"),
 * para aparecer também na tela do lote.
 */

const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, encerrado: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'contabil_lote_mvto',
	entidade: 'Lançamento contábil',
	rotulos: {
		conta_debito: 'Conta a débito', conta_credito: 'Conta a crédito', valor: 'Valor', historico_padrao: 'Histórico padrão',
		complemento: 'Complemento', documento: 'Documento do título', exportacao: 'Exportação para a contabilidade',
	},
};

const dinheiro = (v) => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

function responderErro(res, erro, contexto) {
	if (erro instanceof lotes.ErroLote) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...(erro.detalhes || {}) });
	}
	console.error(`Lançamentos contábeis: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/**
 * GET /contabil_lancamento — listagem (texto, filial, lote, situacao, origem, data_inicial, data_final, conta,
 * valor_inicial, valor_final, titulo_pagar, titulo_receber, ids, avancado, somente_total, somente_lotes, colunas, ordem,
 * offset, limit).
 */
module.exports.index = async function (req, res) {
	try {
		res.json(await lancamentos.listar(req, req.query, { permitido: await filtrosLancamento.permitido(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar os lançamentos');
	}
};

/** GET /contabil_lancamento/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosLancamento.catalogo(req, res);

/** GET /contabil_lancamento/:id — o lançamento com o lote e os demais lançamentos do lote. */
module.exports.read = async function (req, res) {
	try {
		res.json(await lancamentos.ler(req, lancamentos.codigoReal(req.params.id), { outros: 50 }));
	} catch (erro) {
		responderErro(res, erro, 'carregar o lançamento');
	}
};

/** GET /contabil_lancamento/:id/resumo — prévia da listagem: o lançamento, o lote, o título e os outros lançamentos do lote. */
module.exports.resumo = async function (req, res) {
	try {
		res.json(await lancamentos.ler(req, lancamentos.codigoReal(req.params.id), { outros: 10 }));
	} catch (erro) {
		responderErro(res, erro, 'carregar o resumo do lançamento');
	}
};

/** PUT /contabil_lancamento/:id — altera as contas, o valor, o histórico padrão e o complemento (422, 409 encerrado, 403). */
module.exports.update = async function (req, res) {
	try {
		const { PERMISSAO, barrarSemPermissao } = controleLote;
		if (await barrarSemPermissao(req, res, { ...PERMISSAO.alterar, acao: 'alterar lançamentos contábeis' })) return;
		// Lançamento de lote da integração: também a permissão própria (o desktop pede a 164.06 ao abrir a alteração)
		const atual = await lancamentos.lerOuFalhar(req, lancamentos.codigoReal(req.params.id));
		const integracao = { ...PERMISSAO.integracao, acao: 'alterar lançamentos gerados pela integração (pagar, receber e arquivo retorno)' };
		if (atual.integracao && (await barrarSemPermissao(req, res, integracao))) return;

		const { antes, depois, loteAntes, loteDepois, mudou } = await lancamentos.alterar(req, req.params.id, req.body);
		if (!mudou) return res.json({ ...depois, sem_mudanca: true });

		const nota = antes.integracao ? ` - alteração manual em lançamento gerado pela integração (${antes.origem_nome}${antes.titulo ? `, título ${antes.titulo}` : ''}${antes.cod_baixa ? `, baixa ${antes.cod_baixa}` : ''})` : '';
		await auditoria.registrar(req, {
			...LOG, registroId: depois.numero, acao: 'A', antes: lancamentos.paraLog(antes), depois: lancamentos.paraLog(depois),
			descricao: `${lancamentos.descrever(depois)}${nota}`,
		});
		// No histórico do lote: o lançamento alterado (antes e depois) e o total
		const linha = (r) => `Lançamento ${r.numero}: ${lotes.lancamentosParaLog([r])[0]}`;
		await auditoria.registrar(req, {
			tabela: controleLote.LOG.tabela, entidade: controleLote.LOG.entidade, rotulos: controleLote.LOG.rotulos,
			registroId: antes.lote, acao: 'A',
			antes: { lancamentos: [linha(antes)], total: dinheiro(loteAntes ? loteAntes.total : 0) },
			depois: { lancamentos: [linha(depois)], total: dinheiro(loteDepois ? loteDepois.total : 0) },
			descricao: `${loteDepois ? lotes.descrever(loteDepois) : `Lote ${antes.lote}`} - lançamento ${depois.numero} alterado em Lançamentos contábeis${nota}`,
		});
		res.json(depois);
	} catch (erro) {
		responderErro(res, erro, 'alterar o lançamento');
	}
};
