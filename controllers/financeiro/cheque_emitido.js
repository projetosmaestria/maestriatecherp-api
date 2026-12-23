const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const colunasGrid = require('../../utils/colunas_grid');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const cheques = require('../../services/financeiro/cheque_emitido');
const impressao = require('../../services/financeiro/cheque_impressao');

/*
 * Financeiro > Pagamentos > Cheques emitidos (TForm_ChequesEmitidos do desktop): só a parte HTTP (permissão, leitura
 * da requisição, resposta e log). As regras ficam em services/financeiro/cheque_emitido.
 *
 *   GET    /cheque_emitido                     listagem + resumo por situação (117.01)
 *   GET    /cheque_emitido/filtros             catálogo do filtro avançado
 *   GET    /cheque_emitido/contas              contas liberadas (?caixa=1 inclui as contas caixa, destino do desconto)
 *   GET    /cheque_emitido/folhas?conta=       folhas em branco do talão da conta
 *   GET    /cheque_emitido/relatorio           linhas do relatório (?detalhado=1 com os destinos) (117.05)
 *   GET    /cheque_emitido/:id                 cheque com o lançamento, o que pode ser feito e o destino (117.01)
 *   GET    /cheque_emitido/:id/destino         títulos pagos/recebidos com o cheque (117.09)
 *   GET    /cheque_emitido/:id/impressao       linhas do cheque prontas para imprimir, pela configuração da conta (117.08)
 *   POST   /cheque_emitido                     novo: preenche uma folha em branco (117.02)
 *   PUT    /cheque_emitido/:id                 alterar (117.03)
 *   DELETE /cheque_emitido/:ids                excluir, tudo ou nada (117.04)
 *   POST   /cheque_emitido/cancelar            { codigos } cancelar, tudo ou nada (117.07)
 *   POST   /cheque_emitido/:id/descontar       (117.06)
 *   POST   /cheque_emitido/:id/devolver        (117.10)
 *   POST   /cheque_emitido/:id/reapresentar    (117.10)
 */

const PERMISSOES = {
	consultar: ['117.01', 'Consultar', 'consultar os cheques emitidos'],
	novo: ['117.02', 'Novo', 'cadastrar cheques emitidos'],
	alterar: ['117.03', 'Alterar', 'alterar cheques emitidos'],
	excluir: ['117.04', 'Excluir', 'excluir cheques emitidos'],
	relatorios: ['117.05', 'Relatórios', 'emitir relatórios e exportar os cheques emitidos'],
	descontar: ['117.06', 'Descontar cheque', 'descontar cheques'],
	cancelar: ['117.07', 'Cancelar cheque', 'cancelar cheques'],
	imprimir: ['117.08', 'Imprimir cheque', 'imprimir cheques'],
	destino: ['117.09', 'Destino', 'consultar o destino dos cheques'],
	devolucao: ['117.10', 'Devolução de cheque', 'registrar devolução e reapresentação de cheques'],
};
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Pagamentos &gt; 117 - Cheques emitidos';

const LOG = {
	tabela: 'che_emit', entidade: 'Cheque emitido',
	rotulos: {
		num_cheque: 'Número do cheque', conta: 'Conta', situacao: 'Situação', valor: 'Valor', fornecedor: 'Fornecedor', emissao: 'Emissão',
		vencimento: 'Vencimento', historico: 'Histórico', plano: 'Plano financeiro', centro: 'Centro de custo', alinea: 'Alínea', conta_desconto: 'Conta do desconto',
		lancamento: 'Lançamento de conta',
	},
};

async function permitido(req, res, chave) {
	const [codigo, funcao, acao] = PERMISSOES[chave];
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${funcao} (${codigo})</small>`,
		permissao: codigo,
	});
	return false;
}

/** Quem é o usuário para a regra das contas (supervisor/restrito: todas as contas das empresas liberadas). */
async function acessoDe(req) {
	return { usuario: Number(req.userId) || 0, todos: helper.ehSupervisor(req.supervisor) || !!req.restrito, condicaoFilial: await filiais.condicao(req, 'C.FILIAL') };
}

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroBaixa) return res.status(erro.status).json({ message: erro.message, erros: erro.detalhes || [erro.message] });
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	console.error(`Cheques emitidos: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

const codigoDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const codigosDe = (v) => String(v || '').split(',').map(codigoDe).filter((n) => n > 0);
const moeda = (v) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dataBr = (iso) => (iso ? String(iso).split('-').reverse().join('/') : '');

/** Cheque como aparece no log (antes/depois). */
const paraLog = (c) => c && ({
	num_cheque: c.numero, conta: c.conta ? `${c.conta} - ${c.conta_nome || ''}` : '', situacao: c.situacao_texto, valor: c.valor,
	fornecedor: c.favorecido ? `${c.fornecedor || c.cliente} - ${c.favorecido}` : '', emissao: dataBr(c.emissao), vencimento: dataBr(c.vencimento),
	historico: c.historico, plano: c.lancamento && c.lancamento.plano ? `${c.lancamento.plano} - ${c.lancamento.plano_nome || ''}` : '',
	centro: c.lancamento && c.lancamento.centro ? `${c.lancamento.centro} - ${c.lancamento.centro_nome || ''}` : '', alinea: c.alinea_texto,
	conta_desconto: c.conta_desconto ? `${c.conta_desconto} - ${c.conta_desconto_nome || ''}` : '', lancamento: c.chave_mvto || '',
});
const rotulo = (c) => `cheque nº ${c.numero} da conta ${c.conta_nome || c.conta}${c.valor ? ` - R$ ${moeda(c.valor)}` : ''}`;
const registrar = (req, acao, antes, depois, descricao) => auditoria.registrar(req, {
	...LOG, registroId: (depois || antes).codigo, acao, antes: paraLog(antes), depois: paraLog(depois), descricao,
});

module.exports.index = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const catalogo = cheques.catalogo.colunas();
		const pedidas = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas) : colunasGrid.colunasPadrao(catalogo);
		const extras = pedidas.filter((c) => catalogo[c].sql);
		res.json(await cheques.listar(req.query, await acessoDe(req), { extras }));
	} catch (erro) {
		responderErro(res, erro, 'carregar os cheques emitidos');
	}
};

module.exports.relatorio = async function (req, res) {
	if (!await permitido(req, res, 'relatorios')) return;
	try {
		res.json(await cheques.relatorio(req.query, await acessoDe(req), { detalhado: req.query.detalhado === '1' }));
	} catch (erro) {
		responderErro(res, erro, 'montar o relatório de cheques emitidos');
	}
};

module.exports.contas = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		res.json(await cheques.contas({
			texto: req.query.texto, caixa: req.query.caixa === '1', limite: parseInt(req.query.limit, 10) || 50, deslocamento: parseInt(req.query.offset, 10) || 0,
		}, await acessoDe(req)));
	} catch (erro) {
		responderErro(res, erro, 'carregar as contas');
	}
};

module.exports.folhas = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const data = await cheques.folhas({ conta: codigoDe(req.query.conta), texto: req.query.texto }, await acessoDe(req));
		res.json({ total: data.length, data });
	} catch (erro) {
		responderErro(res, erro, 'carregar as folhas do talão');
	}
};

module.exports.read = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const c = await cheques.ler(codigoDe(req.params.id), await acessoDe(req));
		if (!c) return res.status(404).json({ message: 'Cheque emitido não encontrado.' });
		res.json({ ...c, historico_id: helper.verificarCodificarPk(c.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'carregar o cheque emitido');
	}
};

/** Cheque pronto para imprimir. Conta sem a configuração: 409 com `sem_configuracao` (a tela leva a Contas movimento). */
module.exports.impressao = async function (req, res) {
	if (!await permitido(req, res, 'imprimir')) return;
	try {
		const c = await cheques.ler(codigoDe(req.params.id), await acessoDe(req));
		if (!c) return res.status(404).json({ message: 'Cheque emitido não encontrado.' });
		if (!c.acoes.imprimir.pode) return res.status(409).json({ message: c.acoes.imprimir.motivo });
		const config = await impressao.ler(c.conta);
		if (!config || !config.configuracao.trim()) {
			return res.status(409).json({ message: `A conta ${c.conta_nome || c.conta} ainda não tem a impressão de cheques configurada.`, sem_configuracao: true, conta: helper.verificarCodificarPk(c.conta) });
		}
		const { linhas, avisos } = impressao.montar(config.configuracao, {
			valor: c.valor, favorecido: c.favorecido, cidade: await impressao.cidadeDaConta(c.conta), emissao: c.emissao, vencimento: c.vencimento,
		});
		return res.json({
			cheque: { codigo: c.codigo, numero: c.numero, valor: c.valor, favorecido: c.favorecido || '', situacao: c.situacao_texto }, conta: { codigo: helper.verificarCodificarPk(c.conta), nome: c.conta_nome || '' },
			linhas, avisos, espacamento: config.espacamento, condensado: config.condensado, negrito: config.negrito,
		});
	} catch (erro) {
		return responderErro(res, erro, 'montar a impressão do cheque');
	}
};

module.exports.destino = async function (req, res) {
	if (!await permitido(req, res, 'destino')) return;
	try {
		const c = await cheques.ler(codigoDe(req.params.id), await acessoDe(req));
		if (!c) return res.status(404).json({ message: 'Cheque emitido não encontrado.' });
		res.json({ cheque: { codigo: c.codigo, numero: c.numero, valor: c.valor, favorecido: c.favorecido }, data: await cheques.destinos(c.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'carregar o destino do cheque');
	}
};

module.exports.create = async function (req, res) {
	if (!await permitido(req, res, 'novo')) return;
	try {
		const corpo = req.body || {};
		const { antes, depois } = await cheques.novo({ ...corpo, folha: codigoDe(corpo.folha), fornecedor: codigoDe(corpo.fornecedor) }, await acessoDe(req));
		await registrar(req, 'A', antes, depois, `${rotulo(depois)} preenchido (débito lançado na conta)`);
		res.status(201).json({ ...depois, message: `Cheque nº ${depois.numero} gravado. O valor foi debitado na conta ${depois.conta_nome}.` });
	} catch (erro) {
		responderErro(res, erro, 'gravar o cheque');
	}
};

module.exports.update = async function (req, res) {
	if (!await permitido(req, res, 'alterar')) return;
	try {
		const corpo = req.body || {};
		const { antes, depois } = await cheques.alterar(codigoDe(req.params.id), { ...corpo, folha: corpo.folha === undefined ? undefined : codigoDe(corpo.folha) }, await acessoDe(req));
		const troca = antes.numero !== depois.numero || antes.conta !== depois.conta ? ` (antes nº ${antes.numero} da conta ${antes.conta_nome || antes.conta})` : '';
		await registrar(req, 'A', antes, depois, `${rotulo(depois)}${troca}`);
		res.json({ ...depois, message: 'Cheque alterado.' });
	} catch (erro) {
		responderErro(res, erro, 'alterar o cheque');
	}
};

module.exports.delete = async function (req, res) {
	if (!await permitido(req, res, 'excluir')) return;
	try {
		const excluidos = await cheques.excluir(codigosDe(req.params.id), await acessoDe(req));
		for (const c of excluidos) await registrar(req, 'E', c, null, `${rotulo(c)}${c.chave_mvto ? ' (lançamento de conta excluído)' : ''}`);
		res.json({ message: `${excluidos.length} cheque(s) excluído(s).`, excluidos: excluidos.map((c) => c.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'excluir os cheques');
	}
};

module.exports.cancelar = async function (req, res) {
	if (!await permitido(req, res, 'cancelar')) return;
	try {
		const feitos = await cheques.cancelar(codigosDe((req.body || {}).codigos), await acessoDe(req));
		for (const { antes, depois } of feitos) await registrar(req, 'A', antes, depois, `${rotulo(antes)} cancelado${antes.valor > 0 ? ' (lançamento de conta excluído)' : ''}`);
		res.json({ message: `${feitos.length} cheque(s) cancelado(s).`, cancelados: feitos.map((f) => f.depois.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'cancelar os cheques');
	}
};

/** Texto do que a ocorrência lançou (log e mensagem da tela). */
function resumoEfeitos(e) {
	const partes = [];
	if (e.estorno) partes.push(`estorno de R$ ${moeda(e.estorno.valor)} lançado na conta (lançamento ${e.estorno.lancamento})`);
	if (e.excluido) partes.push(`lançamento ${e.excluido.id} excluído da conta`);
	if (e.tarifa) partes.push(`tarifa de R$ ${moeda(e.tarifa.valor)} (lançamento ${e.tarifa.lancamento})`);
	if (e.credito) partes.push(`crédito de R$ ${moeda(e.credito.valor)} ao cliente ${e.credito.cliente} - ${e.credito.cliente_nome} (lançamento ${e.credito.codigo})`);
	if (e.pagamento) partes.push(`pagamento substituto ${e.pagamento.codigo} de R$ ${moeda(e.pagamento.valor)} ao fornecedor ${e.pagamento.fornecedor} - ${e.pagamento.fornecedor_nome}`);
	if (e.compensacao) partes.push(`débito de R$ ${moeda(e.compensacao.valor)} lançado na conta (lançamento ${e.compensacao.lancamento})`);
	if (e.caixa) partes.push(`entrada em dinheiro no caixa ${e.caixa.sessao}`);
	if (e.entrada) partes.push(`entrada na conta ${e.destino.codigo} - ${e.destino.nome} (lançamento ${e.entrada.lancamento})`);
	if (e.saida) partes.push(`saída da conta do cheque (lançamento ${e.saida.lancamento})`);
	return partes.join('; ');
}

function ocorrencia(chave, rotina, verbo) {
	return async function (req, res) {
		if (!await permitido(req, res, chave)) return;
		try {
			const corpo = req.body || {};
			const dados = { ...corpo };
			if (corpo.pagamento) dados.pagamento = { ...corpo.pagamento, fornecedor: codigoDe(corpo.pagamento.fornecedor) };
			if (corpo.credito) dados.credito = { ...corpo.credito, cliente: codigoDe(corpo.credito.cliente) };
			if (corpo.conta !== undefined) dados.conta = codigoDe(corpo.conta);
			const { antes, depois, efeitos } = await rotina(codigoDe(req.params.id), dados, await acessoDe(req));
			const detalhe = resumoEfeitos(efeitos);
			await registrar(req, 'A', antes, depois, `${rotulo(depois)} ${verbo}${detalhe ? `: ${detalhe}` : ''}`);
			res.json({ ...depois, efeitos, message: `Cheque nº ${depois.numero} ${verbo}${detalhe ? `: ${detalhe}` : ''}.` });
		} catch (erro) {
			responderErro(res, erro, `registrar: cheque ${verbo}`);
		}
	};
}

module.exports.descontar = ocorrencia('descontar', cheques.descontar, 'descontado');
module.exports.devolver = ocorrencia('devolucao', cheques.devolver, 'devolvido');
module.exports.reapresentar = ocorrencia('devolucao', cheques.reapresentar, 'reapresentado');

/** GET /cheque_emitido/filtros — campos, operadores, opções das listas e filtros prontos do filtro avançado. */
module.exports.filtros = function (req, res) {
	try {
		const c = cheques.catalogo;
		const opcoes = { situacao: c.OPCOES_SITUACAO, alinea: c.OPCOES_ALINEA, origem: c.OPCOES_ORIGEM };
		const campos = catalogoPublico(c.campos()).map((campo) => (opcoes[campo.campo] ? { ...campo, opcoes: opcoes[campo.campo] } : campo));
		res.json({ campos, atalhos: c.ATALHOS, situacoes: c.OPCOES_SITUACAO, alineas: cheques.regras.ALINEAS });
	} catch (erro) {
		responderErro(res, erro, 'carregar os filtros avançados');
	}
};
