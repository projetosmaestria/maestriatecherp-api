const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const servico = require('../../services/vendas/lote_pedido');

/*
 * Venda e Faturamento > Vendas > Formar lote (TForm_LotesPedVenda / TCad_LotePedVenda do desktop): só a parte HTTP
 * (permissão, leitura da requisição, resposta e log). As regras ficam em services/vendas/lote_pedido.
 *
 *   GET    /lote_pedido                 listagem (331.01)
 *   GET    /lote_pedido/filtros         catálogo do filtro avançado e as opções da tela
 *   GET    /lote_pedido/pedidos         pedidos para formar o lote (331.02 ou 331.03)
 *   GET    /lote_pedido/:id             lote completo (331.01)
 *   GET    /lote_pedido/:id/relatorio   dados do relatório (331.06)
 *   POST   /lote_pedido                 novo (331.02)
 *   PUT    /lote_pedido/:id             alterar (331.03)
 *   PUT    /lote_pedido/:id/confirmacao confirmar ou estornar pedidos (331.03)
 *   POST   /lote_pedido/:id/estornar    estornar a confirmação do lote (331.03)
 *   POST   /lote_pedido/:id/fechar      fechar (331.07)
 *   POST   /lote_pedido/:id/reabrir     reabrir (331.07)
 *   DELETE /lote_pedido/:ids            excluir, tudo ou nada (331.04)
 */

const PERMISSOES = {
	consultar: ['331.01', 'Consultar', 'consultar os lotes de pedidos'],
	nova: ['331.02', 'Novo', 'formar lotes de pedidos'],
	alterar: ['331.03', 'Alterar', 'alterar lotes de pedidos'],
	excluir: ['331.04', 'Excluir', 'excluir lotes de pedidos'],
	imprimir: ['331.06', 'Visualizar/imprimir', 'imprimir lotes de pedidos'],
	fechar: ['331.07', 'Fechar/reabrir lote', 'fechar ou reabrir lotes de pedidos'],
};
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Venda &gt; 331 - Lotes de Orçamentos/Pedidos';
const SEM_TABELA = 'Este banco ainda não tem os lotes de pedidos. Atualize o MaestriaTech desktop e abra a tela de novo.';

const ROTULOS = {
	descricao: 'Descrição', situacao: 'Situação', entregador: 'Entregador', motorista: 'Motorista', responsavel: 'Responsável', veiculo: 'Veículo',
	filtros: 'Filtros usados para formar', pedidos: 'Pedidos', confirmacao: 'Confirmação dos pedidos',
};
const LOG = { tabela: 'lotes_ped', entidade: 'Lote de pedidos de venda', rotulos: ROTULOS };
const t = servico.tabelas;

async function permitido(req, res, chave) {
	const [codigo, funcao, acao] = PERMISSOES[chave];
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${funcao} (${codigo})</small>`, permissao: codigo });
	return false;
}

const tabelaAusente = (e) => /lotes_ped|confirmacao_lote_pedido/.test(String(e && e.message)) && /doesn't exist|ER_NO_SUCH_TABLE/.test(String(e && (e.message + (e.original ? e.original.code : ''))));

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroBaixa) {
		const extra = erro.detalhes && !Array.isArray(erro.detalhes) ? erro.detalhes : {};
		return res.status(erro.status).json({ message: erro.message, erros: Array.isArray(erro.detalhes) ? erro.detalhes : [erro.message], ...extra });
	}
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	if (tabelaAusente(erro)) return res.status(422).json({ message: SEM_TABELA, erros: [SEM_TABELA] });
	console.error(`Lotes de pedidos: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

const codigoDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const nomeDe = (r) => `${r.codigo} - ${r.descricao}`.slice(0, 200);

/** Lote como aparece no log: uma linha por parte. */
function paraLog(r) {
	if (!r) return null;
	const f = r.filtros || {};
	return {
		descricao: r.descricao, situacao: r.texto_situacao, entregador: r.texto_entregador, motorista: r.texto_motorista, responsavel: r.texto_responsavel,
		veiculo: r.texto_veiculo,
		filtros: [`${t.DOCUMENTOS[f.documentos] || ''}`, f.vendedor && `vendedor ${f.vendedor}`, f.setor && `setor ${f.setor}`, f.texto]
			.filter(Boolean).join('; '),
		pedidos: (r.pedidos || []).map((p) => p.codigo).join(', ').slice(0, 2000),
	};
}

module.exports.paraLog = paraLog;

module.exports.index = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		res.json(await servico.listar(req.query));
	} catch (erro) {
		responderErro(res, erro, 'carregar os lotes de pedidos');
	}
};

module.exports.filtros = async function (req, res) {
	try {
		const [opcoes, permitido] = await Promise.all([servico.catalogo.opcoesFiltro(), servico.catalogo.permitido()]);
		res.json({
			campos: catalogoPublico(servico.catalogo.campos(), permitido).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c)),
			atalhos: servico.catalogo.ATALHOS,
			tela: { situacoes: t.SITUACOES, situacoes_pedido: t.SITUACOES_PEDIDO, documentos: t.DOCUMENTOS, acoes: t.ACOES, tamanhos: servico.regras.TAMANHOS },
		});
	} catch (erro) {
		responderErro(res, erro, 'carregar os filtros avançados');
	}
};

module.exports.pedidos = async function (req, res) {
	if (!await helper.verificarPermissao('331.02', req.userId) && !await permitido(req, res, 'alterar')) return;
	try {
		res.json(await servico.pedidosDisponiveis(req.query));
	} catch (erro) {
		responderErro(res, erro, 'buscar os pedidos');
	}
};

module.exports.read = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const r = await servico.ler(codigoDe(req.params.id));
		if (!r) return res.status(404).json({ message: 'Lote de pedidos não encontrado.' });
		res.json({ ...r, historico_id: helper.verificarCodificarPk(r.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'carregar o lote de pedidos');
	}
};

module.exports.relatorio = async function (req, res) {
	if (!await permitido(req, res, 'imprimir')) return;
	try {
		const r = await servico.relatorio(codigoDe(req.params.id), { por: String(req.query.por || 'pedido'), quantidade: String(req.query.quantidade || 'pedida') });
		if (!r) return res.status(404).json({ message: 'Lote de pedidos não encontrado.' });
		res.json(r);
	} catch (erro) {
		responderErro(res, erro, 'gerar o relatório do lote');
	}
};

async function gravar(req, res, codigo) {
	if (!await permitido(req, res, codigo ? 'alterar' : 'nova')) return;
	try {
		const { antes, depois } = await servico.gravar(codigo, req.body || {});
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: antes ? 'A' : 'I', antes: paraLog(antes), depois: paraLog(depois), descricao: nomeDe(depois) });
		res.status(antes ? 200 : 201).json({ codigo: depois.codigo, historico_id: helper.verificarCodificarPk(depois.codigo), message: `Lote ${depois.codigo} - ${depois.descricao} gravado com ${depois.qtd_pedidos} pedido(s).` });
	} catch (erro) {
		responderErro(res, erro, 'gravar o lote de pedidos');
	}
}
module.exports.create = (req, res) => gravar(req, res, 0);
module.exports.update = (req, res) => gravar(req, res, codigoDe(req.params.id));

module.exports.confirmacao = async function (req, res) {
	if (!await permitido(req, res, 'alterar')) return;
	try {
		const r = await servico.confirmar(codigoDe(req.params.id), (req.body || {}).pedidos, req.userId);
		const texto = [r.confirmados.length && `confirmados: ${r.confirmados.join(', ')}`, r.estornados.length && `estornados: ${r.estornados.join(', ')}`].filter(Boolean).join('; ');
		await auditoria.registrar(req, {
			...LOG, registroId: r.lote, acao: 'A', descricao: `${r.lote} - ${r.descricao}`.slice(0, 200),
			antes: { confirmacao: '' }, depois: { confirmacao: `${texto} (${r.total_confirmados} de ${r.total_pedidos} confirmados)`.slice(0, 2000), ...(r.lote_confirmado ? { situacao: 'Confirmado' } : {}) },
		});
		res.json({ ...r, message: r.lote_confirmado ? `Todos os ${r.total_pedidos} pedidos do lote foram confirmados: o lote passou a "Confirmado".` : `${r.total_confirmados} de ${r.total_pedidos} pedidos confirmados.` });
	} catch (erro) {
		responderErro(res, erro, 'gravar a confirmação dos pedidos');
	}
};

const SITUACAO = { estornar: ['alterar', 'Confirmação do lote estornada: o lote voltou a "Aberto".'], fechar: ['fechar', 'Lote fechado.'], reabrir: ['fechar', 'Lote reaberto.'] };
module.exports.situacao = (acao) => async function (req, res) {
	if (!await permitido(req, res, SITUACAO[acao][0])) return;
	try {
		const { antes, depois, zerados } = await servico.mudarSituacao(codigoDe(req.params.id), acao);
		await auditoria.registrar(req, {
			...LOG, registroId: Number(depois.CODIGO), acao: 'A', descricao: `${depois.CODIGO} - ${depois.DESCRICAO}`.slice(0, 200),
			antes: { situacao: t.SITUACOES[antes.SITUACAO] }, depois: { situacao: `${t.SITUACOES[depois.SITUACAO]}${zerados ? ` (separação zerada em ${zerados} item(ns))` : ''}` },
		});
		res.json({ message: `${SITUACAO[acao][1]}${zerados ? ` A separação de ${zerados} item(ns) foi zerada.` : ''}`, situacao: depois.SITUACAO });
	} catch (erro) {
		responderErro(res, erro, 'mudar a situação do lote');
	}
};

module.exports.delete = async function (req, res) {
	if (!await permitido(req, res, 'excluir')) return;
	try {
		const excluidos = await servico.excluir(String(req.params.id).split(',').map(codigoDe).filter((n) => n > 0));
		for (const r of excluidos) await auditoria.registrar(req, { ...LOG, registroId: r.codigo, acao: 'E', antes: paraLog(r), descricao: nomeDe(r) });
		res.json({ message: `${excluidos.length} lote(s) excluído(s); os pedidos voltaram a ficar sem lote.`, excluidos: excluidos.map((r) => r.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'excluir os lotes de pedidos');
	}
};
