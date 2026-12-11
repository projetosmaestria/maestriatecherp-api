const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const principal = require('../../databases/sq_principal');
const lotes = require('../../services/contabil/lote');
const filtrosLote = require('./lote_filtros');

/*
 * Contábil > Lote de lançamentos: só a parte HTTP (permissão, leitura da requisição, resposta e auditoria). As regras
 * ficam em services/contabil/lote.js e o recálculo dos lotes da integração em services/contabil/lote_recalculo.js.
 *
 * Permissões como no desktop corrigido (commit c490c7f8c do newsax), na 164 - Movimentação - Lançamentos (a 710 que
 * o menu do desktop conferia é a Transmissão de GNRe em lote): .01 abre a tela, .02 inclui, .03 altera, .04 exclui,
 * .05 relatórios (exportação e relatório de conferência, no front) e .06 altera e recalcula os lotes gerados pela
 * integração (pagar, receber e arquivo retorno), além da .03. A consulta (GET) não é barrada aqui, como nas demais
 * telas do contábil; o front barra a tela sem a .01.
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Contábil &gt; 164 - Consulta Lançamentos';
const PERMISSAO = {
	novo: { codigo: '164.02', caminho: `${CAMINHO} &gt; Marcar Novo (164.02)`, acao: 'cadastrar lotes de lançamentos' },
	alterar: { codigo: '164.03', caminho: `${CAMINHO} &gt; Marcar Alterar (164.03)`, acao: 'alterar lotes de lançamentos' },
	excluir: { codigo: '164.04', caminho: `${CAMINHO} &gt; Marcar Excluir (164.04)`, acao: 'excluir lotes de lançamentos' },
	integracao: {
		codigo: '164.06', caminho: `${CAMINHO} &gt; Marcar Alterar lançamento da integração (164.06)`,
		acao: 'alterar ou recalcular lotes gerados pela integração (pagar, receber e arquivo retorno)',
	},
};
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, encerrado: 409, manual: 422, sem_lancamentos: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'contabil_lote',
	entidade: 'Lote contábil',
	rotulos: {
		filial: 'Empresa', competencia: 'Competência', data_lancamento: 'Data do lançamento', historico: 'Histórico do lote',
		total: 'Total', situacao: 'Situação', origem: 'Origem', lancamentos: 'Lançamentos',
	},
};
// Histórico sem os espaços repetidos e das pontas (a integração do desktop grava com um espaço no começo, que a tela
// tira ao salvar): só o texto conta como alteração.
// Data e total como a tela mostra (dd/mm/aaaa e R$).
const paraLog = (r) => ({
	filial: r.filial, competencia: r.competencia,
	data_lancamento: r.data_lancamento ? String(r.data_lancamento).slice(0, 10).split('-').reverse().join('/') : '',
	historico: String(r.historico || '').replace(/\s+/g, ' ').trim(),
	total: (Number(r.total) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }),
	situacao: r.situacao_nome, origem: r.origem_nome, lancamentos: lotes.lancamentosParaLog(r.lancamentos || []),
});

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${permissao.caminho}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof lotes.ErroLote || (erro && erro.name === 'ErroRecalculo') || (erro && erro.constructor && erro.constructor.name === 'ErroRecalculo')) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...(erro.detalhes || {}) });
	}
	console.error(`Lotes contábeis: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

// A consulta por lançamento (controllers/contabil/lancamento.js) usa as mesmas permissões e o mesmo log do lote
module.exports.PERMISSAO = PERMISSAO;
module.exports.barrarSemPermissao = barrarSemPermissao;
module.exports.LOG = LOG;

/** GET /contabil_lote — listagem (texto, filial, situacao, origem, data_inicial, data_final, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		res.json(await lotes.listar(req, req.query, { permitido: await filtrosLote.permitido(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar os lotes');
	}
};

/** GET /contabil_lote/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosLote.catalogo(req, res);

/** GET /contabil_lote/opcoes — empresas liberadas e a empresa inicial do lote novo (parâmetro "Exigir a empresa"). */
module.exports.opcoes = async function (req, res) {
	try {
		res.json(await lotes.opcoes(req));
	} catch (erro) {
		responderErro(res, erro, 'carregar as opções da tela');
	}
};

/** GET /contabil_lote/competencias?filial= — competências da empresa (cadastro do lote). */
module.exports.competencias = async function (req, res) {
	try {
		res.json(await lotes.competencias(req, req.query.filial));
	} catch (erro) {
		responderErro(res, erro, 'carregar as competências');
	}
};

/**
 * GET /contabil_lote/conferencia — relatório de conferência: os lotes (ids=1,2,3 ou os filtros da listagem) com os
 * lançamentos. Até 200 lotes por vez.
 */
module.exports.conferencia = async function (req, res) {
	try {
		res.json(await lotes.conferencia(req, req.query, { permitido: await filtrosLote.permitido(req) }));
	} catch (erro) {
		responderErro(res, erro, 'montar o relatório de conferência');
	}
};

module.exports.read = async function (req, res) {
	try {
		res.json(await lotes.ler(req, lotes.codigoReal(req.params.id)));
	} catch (erro) {
		responderErro(res, erro, 'carregar o lote');
	}
};

/** GET /contabil_lote/:id/resumo — prévia da listagem: o lote com os primeiros lançamentos. */
module.exports.resumo = async function (req, res) {
	try {
		res.json(await lotes.ler(req, lotes.codigoReal(req.params.id), { limite: 20 }));
	} catch (erro) {
		responderErro(res, erro, 'carregar o resumo do lote');
	}
};

module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const lote = await lotes.incluir(req, req.body);
		await auditoria.registrar(req, { ...LOG, registroId: lote.numero, acao: 'I', depois: paraLog(lote), descricao: lotes.descrever(lote) });
		res.status(201).json(lote);
	} catch (erro) {
		responderErro(res, erro, 'cadastrar o lote');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		// Lote da integração: também a permissão própria (o desktop pede a 164.06 ao abrir a alteração)
		const atual = await lotes.lerOuFalhar(req, lotes.codigoReal(req.params.id));
		if (atual.integracao && (await barrarSemPermissao(req, res, PERMISSAO.integracao))) return;
		const { antes, depois, removidos } = await lotes.alterar(req, req.params.id, req.body);
		const nota = antes.integracao ? ` - alteração manual em lote gerado pela integração (${antes.origem_nome}${antes.titulo ? `, título ${antes.titulo}` : ''}${antes.cod_baixa ? `, baixa ${antes.cod_baixa}` : ''})` : '';
		await auditoria.registrar(req, {
			...LOG, registroId: depois.numero, acao: 'A', antes: paraLog(antes), depois: paraLog(depois),
			descricao: `${lotes.descrever(depois)}${nota}${removidos ? ` - ${removidos} lançamento(s) removido(s)` : ''}`,
		});
		res.json(depois);
	} catch (erro) {
		responderErro(res, erro, 'alterar o lote');
	}
};

/** DELETE /contabil_lote/:id — um ou vários lotes separados por vírgula, tudo ou nada (409 com os encerrados). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidos = await lotes.excluir(req, req.params.id);
		for (const lote of excluidos) {
			await auditoria.registrar(req, { ...LOG, registroId: lote.numero, acao: 'E', antes: paraLog(lote), descricao: lotes.descrever(lote) });
		}
		res.json({ message: excluidos.length === 1 ? `Lote ${excluidos[0].numero} excluído.` : `${excluidos.length} lotes excluídos.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir o(s) lote(s)');
	}
};

/**
 * POST /contabil_lote/:id/recalcular — refaz os lançamentos do lote da integração a partir dos títulos e das baixas,
 * como o desktop (Recalcular lote), numa transação. Com ?simular=1 só devolve o que mudaria, sem gravar.
 */
module.exports.recalcular = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.integracao)) return;
		const recalculo = require('../../services/contabil/lote_recalculo');
		const codigo = lotes.codigoReal(req.params.id);
		const antes = await lotes.ler(req, codigo);
		if (!antes.integracao) throw new lotes.ErroLote('invalido', `O lote ${antes.numero} foi lançado manualmente: só os lotes gerados pela integração (pagar, receber e arquivo retorno) são recalculados.`);
		lotes.barrarEncerrado(antes, 'recalculado');
		const simular = String(req.query.simular || '') === '1';
		const resultado = await principal.transaction(async (transaction) => {
			const calculo = await recalculo.calcularRecalculo(codigo, { transaction });
			if (simular) return { calculo };
			return { calculo, gravado: await recalculo.aplicarRecalculo(calculo, { transaction }) };
		});
		const avisos = [...new Set((resultado.calculo.avisos || []).map((a) => a.mensagem || String(a)))];
		if (simular) {
			// Nomes das contas para a tela mostrar o que fica (código contábil e nome)
			const lancs = resultado.calculo.lancamentos || [];
			const codigos = [...new Set(lancs.flatMap((l) => [Number(l.lig_id_debito), Number(l.lig_id_credito)]).filter((c) => c > 0))];
			const nomes = await lotes.nomesDasContas(codigos);
			const contas = Object.fromEntries([...nomes].map(([c, n]) => [c, [n.cod_contabil, n.nome].filter(Boolean).join(' ')]));
			return res.json({ simulacao: true, lancamentos: lancs, total: resultado.calculo.total, avisos, contas });
		}
		const depois = await lotes.ler(req, codigo);
		await auditoria.registrar(req, {
			...LOG, registroId: depois.numero, acao: 'A', antes: paraLog(antes), depois: paraLog(depois),
			descricao: `${lotes.descrever(depois)} - recálculo dos lançamentos da integração`,
		});
		res.json({
			message: `Lote ${depois.numero} recalculado: ${depois.qtd_lancamentos} lançamento(s), total ${depois.total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}.`,
			lote: depois, avisos,
		});
	} catch (erro) {
		responderErro(res, erro, 'recalcular o lote');
	}
};
