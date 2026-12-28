const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const regrasVenda = require('./pedido_venda_parametros');
const servicoPrecos = require('../../services/precos');
const estoque = require('../../services/estoque/movimento');
const vendedoresPedido = require('../../services/vendas/comissao_motor/pedido_vendedores');
const {
	PERMISSAO, SITUACOES, LOG, consultar, executar, pode, semPermissao, entidade, agora, paraLatin1, dataBr, numero, arred,
	registroParaAcao, podeVer, apelidoUsuario, gravarObservacao, permissaoConsulta, ehContrato, contratoFinalizado,
} = require('./pedido_venda').interno;

/*
 * Prévia e "Mais ações" das listagens de Vendas > Orçamentos, Ordens de serviço e Pedidos (menu de contexto da consulta
 * de orçamentos/pedidos do SAX desktop, VENDAS/ORCAMENTOS.pas), com as permissões do desktop:
 *
 *   GET  /pedidos_venda/parametros             regras dos parâmetros que a tela usa (motivo obrigatório, duplicar...)
 *   GET  /pedidos_venda/:id/resumo             prévia: cliente, vendedor, situação/status, valores, itens, parcelas, entrega,
 *                                              laudo técnico da OS (017.44)
 *   GET  /pedidos_venda/:id/observacoes        017.20 / 019.15  observações (obs_orc) e históricos (hist_orc)
 *   POST /pedidos_venda/:id/observacoes        017.24 / 019.21  inclui uma observação { texto }
 *   DELETE /pedidos_venda/:id/observacoes/:obs 017.25 / 019.22  exclui uma observação (obs_orc), como o desktop
 *   PUT  /pedidos_venda/:id/destacar           017.43 / 019.24  destaca ou retira o destaque { destacar: S|N } (DESTACAR)
 *   PUT  /pedidos_venda/:id/pronta_entrega     017.19 / 019.13  marca ou desmarca pronta-entrega { pronta_entrega: S|N }
 *   POST/DELETE /pedidos_venda/:id/aprovacao_cliente  017.26  "Aprovado pelo cliente" / "Retirar aprovação" do orçamento
 *                                              ou OS em aberto (DATA_APROV/HORA_APROV; continua EA)
 *   GET  /pedidos_venda/:id/historico_status   trocas de status (cad_orca_status e log_status)
 *   POST/DELETE /pedidos_venda/:id/solicitar_aprovacao  017.81 / 017.82  solicitação de aprovação (pedido_venda_aprovacao.js)
 *   POST /pedidos_venda/:id/duplicar           017.12  novo orçamento/OS em aberto com os mesmos dados (DESABILITAR_DUPLICAR_ORCA)
 *   PUT  /pedidos_venda/:id/vendedor           019.37  troca o vendedor { vendedor } (cad_orca, vend_orca e comis_orca), também
 *                                              no orçamento/OS em aberto (o desktop confere a 019.37 nas duas fases); cria
 *                                              a lista de vendedores que falta e, com a comissão sobre o pedido, recalcula a
 *                                              comissão do pedido (o desktop deixava a antiga no vendedor anterior)
 *   POST /pedidos_venda/:id/baixar             019.12  baixa manual do pedido (AI/AP/FP -> BM)
 *   POST /pedidos_venda/:id/email     017.09 / 019.08  envia o resumo por e-mail { email } (serviço de e-mail já usado pela visualização)
 *   GET  /pedidos_venda/:id/relatorio_ambiente  017.09 / 019.08  itens agrupados por ambiente, produto ou contato para o
 *                                              relatório "Visualizar (Ambiente/Contato)" do desktop (RelOrcAmbiente.pas)
 *
 * Impressão e e-mail do registro (também os antigos GET /pedido/imprimir/:id/:config e POST /pedido/enviar_email, que
 * usam conferirImpressao): como no desktop, a impressão (uFuncoesImpressaoOrcamento.pas, FuncaoImprimirOrca, usada
 * por "Visualizar (HTML)", "Enviar por e-mail" e "Imprimir ao gravar") exige 017.09 Visualizar em orçamentos, OS,
 * contratos e devoluções em aberto, e 019.08 Visualizar nos que já são pedido — a mesma regra de "Imprimir com modelo"
 * (controllers/geral/documento_modelo.js).
 *
 * Todos respondem 404 para registro de empresa/setor não liberado ao usuário (PERMISSAO_FILIAL_SETOR) ou, sem
 * "Ver de outros vendedores", de outro vendedor. Toda gravação vai para a auditoria.
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const PUB = () => `${P()}_publico`;
const DATA_VAZIA = '1899-12-30';

const CAMINHO_017 = PERMISSAO.novo.caminho;
const CAMINHO_019 = PERMISSAO.estornar.caminho;
const ACOES = {
	obs_orcamento: { codigo: '017.20', nome: 'Consultar observações', caminho: CAMINHO_017 },
	obs_pedido: { codigo: '019.15', nome: 'Consultar observações', caminho: CAMINHO_019 },
	obs_inserir_orcamento: { codigo: '017.24', nome: 'Inserir observações', caminho: CAMINHO_017 },
	obs_inserir_pedido: { codigo: '019.21', nome: 'Inserir observações', caminho: CAMINHO_019 },
	obs_excluir_orcamento: { codigo: '017.25', nome: 'Excluir observações', caminho: CAMINHO_017 },
	obs_excluir_pedido: { codigo: '019.22', nome: 'Excluir observações', caminho: CAMINHO_019 },
	destacar_orcamento: { codigo: '017.43', nome: 'Destacar', caminho: CAMINHO_017 },
	destacar_pedido: { codigo: '019.24', nome: 'Destacar', caminho: CAMINHO_019 },
	pronta_entrega_orcamento: { codigo: '017.19', nome: 'Pronta-entrega', caminho: CAMINHO_017 },
	pronta_entrega_pedido: { codigo: '019.13', nome: 'Pronta-entrega', caminho: CAMINHO_019 },
	aprovacao_cliente: { codigo: '017.26', nome: 'Aprovar/Não aprovar', caminho: CAMINHO_017 },
	duplicar: { codigo: '017.12', nome: 'Duplicar Contrato/Orçamento/O.S.', caminho: CAMINHO_017 },
	vendedor: { codigo: '019.37', nome: 'Altera Vendedor', caminho: CAMINHO_019 },
	baixar: { codigo: '019.12', nome: 'Baixar', caminho: CAMINHO_019 },
	imprimir_orcamento: { codigo: '017.09', nome: 'Visualizar', caminho: CAMINHO_017 },
	imprimir_pedido: { codigo: '019.08', nome: 'Visualizar', caminho: CAMINHO_019 },
};

// Contrato convertido em pedido (finalizado) segue as permissões de pedido (019); em aberto, as de orçamento (017)
const ehPedido = (r) => (ehContrato(r) ? contratoFinalizado(r) : entidade(r) === 'Pedido de venda');
const nomeRegistro = (r) => `${entidade(r).replace(' de venda', '').toLowerCase()} ${r.codigo}`;
const dataIso = (v) => {
	if (!v) return null;
	const t = v instanceof Date ? v.toISOString() : String(v);
	return t.slice(0, 10) > '1900-01-01' ? t.slice(0, 10) : null;
};
const limpo = (t) => String(t ?? '').replace(/\0/g, '').trim();

/** Permissão de consulta da tela em que o registro aparece (a mesma do GET /pedidos_venda/:id). */
function consultaDo(r) {
	if (ehContrato(r)) return permissaoConsulta(r);
	if (ehPedido(r)) return String(r.tipo) === '3' ? PERMISSAO.consultar_pedidos_os : PERMISSAO.consultar_pedidos_orcamento;
	return String(r.tipo) === '3' ? PERMISSAO.consultar_os : PERMISSAO.consultar_orcamentos;
}

/** Registro da rota, visível ao usuário e com a consulta da tela; senão responde (404/403) e devolve null. */
async function registroDaRota(req, res, transaction, id = req.params.id) {
	const codigo = Number(helper.verificarDecodificarPk(id)) || 0;
	const r = codigo ? await registroParaAcao(codigo, transaction) : null;
	if (!r || !(await podeVer(req, r))) { res.status(404).json({ message: 'Registro de venda não encontrado.' }); return null; }
	const consulta = consultaDo(r);
	if (!(await pode(consulta, req))) { semPermissao(res, `consultar ${entidade(r).toLowerCase()}`, consulta); return null; }
	return r;
}

/** Permissão de imprimir/enviar o registro, como o desktop: 019.08 quando já é pedido, senão 017.09. */
const permissaoImpressao = (r) => (ehPedido(r) ? ACOES.imprimir_pedido : ACOES.imprimir_orcamento);

/**
 * Registro que o usuário pode imprimir ou enviar por e-mail: visível, com a consulta da tela e a permissão de
 * impressão (017.09/019.08); senão responde 404/403 e devolve null. `codigo` (opcional) vale para as rotas antigas.
 */
async function conferirImpressao(req, res, codigo) {
	const r = await registroDaRota(req, res, undefined, codigo === undefined ? req.params.id : codigo);
	if (!r) return null;
	const permissao = permissaoImpressao(r);
	if (!(await pode(permissao, req))) {
		const nome = nomeRegistro(r);
		semPermissao(res, `imprimir ou enviar por e-mail ${nome.startsWith('ordem') ? 'a' : 'o'} ${nome}`, permissao);
		return null;
	}
	return r;
}

/**
 * RELATORIO_ORCAMENTO_ANEXO_EMAIL (Empresas > Parâmetros da empresa): o "Enviar por e-mail" do orçamento e do pedido
 * leva o documento em PDF anexo (desktop ORCAMENTOS.pas 3198, só orçamento e pedido; OS, contrato e devolução não).
 */
async function anexarPdfEmail(r) {
	if (!r || !['1', '2'].includes(String(r.tipo))) return false;
	const [e] = await consultar(`SELECT RELATORIO_ORCAMENTO_ANEXO_EMAIL v FROM ${PRI()}.empresas WHERE FILIAL = :f`, { f: Number(r.filial) || 0 }).catch(() => []);
	return !!e && String(e.v || '').toUpperCase() === 'S';
}

/** GET /pedidos_venda/parametros */
module.exports.parametros = async function (req, res) {
	try {
		res.json(await regrasVenda.regrasTela(req, req.query.filial));
	} catch (erro) {
		console.error('Erro ao ler parâmetros de vendas:', erro);
		res.status(500).json({ message: 'Erro ao ler os parâmetros de vendas.' });
	}
};

/** GET /pedidos_venda/:id/resumo — dados da prévia da listagem. */
module.exports.resumo = async function (req, res) {
	try {
		const r = await registroDaRota(req, res);
		if (!r) return;
		const codigo = r.codigo;
		const [c] = await consultar(`
			SELECT c.CODIGO codigo, c.TIPO tipo, c.SITUACAO situacao, c.FILIAL filial, COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ) empresa,
			       DATE_FORMAT(c.DATA_CADASTRO, '%Y-%m-%d') data_cadastro, c.HORA_CADASTRO hora_cadastro,
			       c.DATA_PEDIDO data_pedido, c.DATA_APROV data_aprovacao, c.DATA_VALIDADE data_validade, c.PREVISAO_ENTREGA previsao_entrega, c.HORA_PREVISAO hora_previsao,
			       c.DATA_ENTREGA data_entrega, c.DATA_CANCELAMENTO data_cancelamento, c.DATA_BAIXA data_baixa, TRIM(c.INFO_ENTREGA) info_entrega,
			       c.TOTAL_PRODUTOS total_produtos, c.TOTAL_SERVICOS total_servicos, c.DESC_PROD desconto_produtos, c.DESC_SERV desconto_servicos,
			       c.VALOR_FRETE frete, c.VALOR_SEGURO seguro, c.OUTRAS_DESPESAS outras_despesas, c.TOTAL_IPI ipi, c.VALOR_ICMS_SUB icms_st,
			       c.ADIC_FINANCEIRO acrescimo, c.TOTAL_GERAL total_geral, c.FRETE tipo_frete, c.DESTACAR destacar, c.PRONTA_ENTREGA pronta_entrega,
			       c.CLIENTE cliente_codigo, TRIM(cl.NOME) cliente_nome, TRIM(cl.APELIDO) cliente_apelido, TRIM(cl.CPF) cliente_documento,
			       TRIM(cl.CIDADE) cliente_cidade, TRIM(cl.ESTADO) cliente_uf, TRIM(cl.CELULAR) cliente_celular, TRIM(cl.TELEFONE_COM) cliente_telefone,
			       TRIM(cl.EMAIL) cliente_email, TRIM(c.CONTATO) contato,
			       TRIM(c.ENDERECO_CLI) entrega_endereco, TRIM(c.NUMERO_CLI) entrega_numero, TRIM(c.BAIRRO_CLI) entrega_bairro,
			       TRIM(c.CIDADE_CLI) entrega_cidade, TRIM(c.ESTADO_CLI) entrega_uf,
			       c.VENDEDOR vendedor_codigo, COALESCE(NULLIF(TRIM(v.NOME), ''), v.APELIDO) vendedor_nome,
			       c.STATUS status_codigo, TRIM(st.DESCRICAO) status_nome, st.COR status_cor,
			       TRIM(fp.DESCRICAO) forma_pagamento, TRIM(tp.TIPO) tipo_pedido, TRIM(t.RAZAO_SOCIAL) transportadora,
			       NULLIF(TRIM(c.ID_INTERNA), '') id_interna, c.SIT_SEPAR separacao,
			       CONVERT(c.OBSERVACOES USING latin1) observacoes
			  FROM ${PRI()}.cad_orca c
			  LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = c.FILIAL
			  LEFT JOIN ${PUB()}.cad_clie cl ON cl.CODIGO = c.CLIENTE
			  LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = c.VENDEDOR
			  LEFT JOIN ${PUB()}.cad_status st ON st.CODIGO = c.STATUS AND c.STATUS > 0
			  LEFT JOIN ${PUB()}.cad_fpgt fp ON fp.CODIGO = c.FORMA_PAGAMENTO AND c.FORMA_PAGAMENTO > 0
			  LEFT JOIN ${PUB()}.tipos_pedidos tp ON tp.CODIGO = c.TIPO_PEDIDO AND c.TIPO_PEDIDO > 0
			  LEFT JOIN ${PUB()}.cad_forn t ON t.CODIGO = c.TRANSPORTADORA AND c.TRANSPORTADORA > 0
			 WHERE c.CODIGO = :codigo`, { codigo });

		const [itens, servicos, parcelas, [contagem]] = await Promise.all([
			consultar(`
				SELECT p.SEQUENCIA sequencia, p.PRODUTO produto, TRIM(d.DESCRICAO) descricao, TRIM(p.UNIDADE) unidade, p.QUANTIDADE quantidade,
				       p.UNITARIO unitario, p.QUANTIDADE * p.UNITARIO - p.DESCONTO total, p.QTDE_SEPARADA separado, p.QTDE_FATURADA faturado
				  FROM ${PRI()}.pro_orca p LEFT JOIN ${PUB()}.cad_prod d ON d.CODIGO = p.PRODUTO
				 WHERE p.ORCAMENTO = :codigo ORDER BY total DESC, p.SEQUENCIA LIMIT 5`, { codigo }),
			consultar(`
				SELECT s.SEQUENCIA sequencia, s.SERVICO servico, TRIM(d.APLICACAO) descricao, s.QUANTIDADE quantidade, s.QUANTIDADE * s.UNITARIO - s.DESCONTO total
				  FROM ${PRI()}.ser_orca s LEFT JOIN ${PUB()}.cad_serv d ON d.CODIGO = s.SERVICO
				 WHERE s.ORCAMENTO = :codigo ORDER BY total DESC, s.SEQUENCIA LIMIT 3`, { codigo }),
			consultar(`
				SELECT p.PARCELA parcela, p.VALOR valor, DATE_FORMAT(p.VENCIMENTO, '%Y-%m-%d') vencimento, TRIM(r.NOME) tipo, p.FATURADO faturado
				  FROM ${PRI()}.par_orca p LEFT JOIN ${P()}_financeiro.tip_rece r ON r.CODIGO = p.TIPO_RECEB
				 WHERE p.ORCAMENTO = :codigo ORDER BY p.PARCELA LIMIT 12`, { codigo }),
			consultar(`
				SELECT (SELECT COUNT(*) FROM ${PRI()}.pro_orca WHERE ORCAMENTO = :codigo) itens,
				       (SELECT COUNT(*) FROM ${PRI()}.ser_orca WHERE ORCAMENTO = :codigo) servicos,
				       (SELECT COUNT(*) FROM ${PRI()}.par_orca WHERE ORCAMENTO = :codigo) parcelas,
				       (SELECT COUNT(*) FROM ${PRI()}.obs_orc WHERE ORCAMENTO = :codigo) observacoes`, { codigo }),
		]);

		// Observações adicionais seguem a permissão de consulta de observações da fase (017.20 / 019.15)
		const permObs = ehPedido(r) ? ACOES.obs_pedido : ACOES.obs_orcamento;
		let ultimaObservacao = null;
		if (await pode(permObs, req)) {
			const [o] = await consultar(`
				SELECT o.OBSERVACAO texto, DATE_FORMAT(o.DATA_CADASTRO, '%Y-%m-%d') data, TRIM(v.APELIDO) usuario
				  FROM ${PRI()}.obs_orc o LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = o.USUARIO
				 WHERE o.ORCAMENTO = :codigo ORDER BY o.CODIGO DESC LIMIT 1`, { codigo });
			ultimaObservacao = o ? { ...o, texto: limpo(o.texto) } : null;
		}

		// Laudo técnico (só ordens de serviço e pedidos vindos de OS), com a permissão de ver o laudo (017.44)
		let laudo = null;
		if (String(c.tipo) === '3') {
			const verLaudo = { codigo: '017.44', nome: 'Ver Laudo Técnico', caminho: CAMINHO_017 };
			if (await pode(verLaudo, req)) {
				const [l] = await consultar(`
					SELECT IF(l.DATA_LAUDO > '1900-01-01', DATE_FORMAT(l.DATA_LAUDO, '%Y-%m-%d'), NULL) data, TIME_FORMAT(l.HORA_LAUDO, '%H:%i') hora,
					       COALESCE(NULLIF(TRIM(v.NOME), ''), TRIM(v.APELIDO)) tecnico, LEFT(CONVERT(l.DESCR_LAUDO USING latin1), 400) descricao,
					       (SELECT COUNT(*) FROM ${PRI()}.fotos_laudo f WHERE f.LAUDO = l.CODIGO) fotos
					  FROM ${PRI()}.laudo_orca l LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = l.TECNICO_LAUDO AND l.TECNICO_LAUDO > 0
					 WHERE l.CODIGO = :codigo ORDER BY l.ID LIMIT 1`, { codigo });
				laudo = l ? { ...l, descricao: limpo(l.descricao), fotos: Number(l.fotos) } : { vazio: true };
			} else {
				laudo = { bloqueado: true, mensagem: mensagemPermissao('ver o laudo técnico', verLaudo) };
			}
		}

		const n = (k) => numero(c[k]);
		res.json({
			laudo,
			...c,
			// Crédito aprovado na conta corrente do vendedor (464.11), lançado ao faturar
			credito_conta_corrente: await require('../../services/vendas/conta_corrente_vendedor/aprovacao').valorAprovado(codigo),
			entidade: entidade(r),
			situacao_nome: SITUACOES[c.situacao] || c.situacao,
			data_pedido: dataIso(c.data_pedido), data_validade: dataIso(c.data_validade), previsao_entrega: dataIso(c.previsao_entrega),
			// "Aprovado pelo cliente" (017.26): só no orçamento/OS em aberto (no pedido a DATA_APROV é a da finalização)
			aprovado_cliente_em: c.situacao === 'EA' && !ehContrato(c) ? dataIso(c.data_aprovacao) : null, data_aprovacao: undefined,
			data_entrega: dataIso(c.data_entrega), data_cancelamento: dataIso(c.data_cancelamento), data_baixa: dataIso(c.data_baixa),
			hora_previsao: c.hora_previsao && c.hora_previsao !== '00:00:00' ? String(c.hora_previsao).slice(0, 5) : null,
			observacoes: limpo(c.observacoes).slice(0, 600),
			valores: {
				produtos: n('total_produtos'), servicos: n('total_servicos'), desconto: arred(n('desconto_produtos') + n('desconto_servicos')),
				frete: n('frete'), seguro: n('seguro'), outras: arred(n('outras_despesas') + n('acrescimo')), impostos: arred(n('ipi') + n('icms_st')), total: n('total_geral'),
			},
			itens: itens.map((i) => ({ ...i, quantidade: numero(i.quantidade), unitario: arred(i.unitario, 4), total: arred(i.total), separado: numero(i.separado), faturado: numero(i.faturado) })),
			servicos: servicos.map((s) => ({ ...s, quantidade: numero(s.quantidade), total: arred(s.total) })),
			parcelas: parcelas.map((p) => ({ ...p, valor: numero(p.valor) })),
			quantidades: { itens: Number(contagem.itens), servicos: Number(contagem.servicos), parcelas: Number(contagem.parcelas), observacoes: Number(contagem.observacoes) },
			faturado: numero(r.faturado) > 0,
			separado: r.separacao !== 'N' || numero(r.separado) > 0,
			ultima_observacao: ultimaObservacao,
			// Anexos (anexo_pedido) e o PDF do modelo de documento no e-mail (RELATORIO_ORCAMENTO_ANEXO_EMAIL da empresa)
			anexos: (await require('../../services/vendas/anexos_venda').contar([codigo])).get(codigo) || 0,
			anexar_pdf_email: await anexarPdfEmail(r),
			// Aguardando aprovação (Mais ações > Solicitar aprovação): quando, quem e a descrição; null fora dela
			solicitacao_aprovacao: await require('./pedido_venda_aprovacao').blocoResumo(r),
			// Contrato: vigência, partes, adendos, títulos com a situação, renovação e assinatura
			...(ehContrato(r) ? { contrato: await require('./contrato_venda').blocoResumo(codigo, r.situacao, r.filial) } : {}),
			observacoes_bloqueadas: ultimaObservacao === null && !(await pode(permObs, req))
				? { bloqueado: true, mensagem: mensagemPermissao(`consultar as observações de ${ehPedido(r) ? 'pedidos' : 'orçamentos'}`, permObs) }
				: null,
		});
	} catch (erro) {
		console.error('Erro ao montar a prévia da venda:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao carregar a prévia.' });
	}
};

const mensagemPermissao = (acao, p) => `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${p.caminho} &gt; Marcar ${p.nome} (${p.codigo})</small>`;

/** GET /pedidos_venda/:id/observacoes — observações (obs_orc) e históricos (hist_orc), mais recentes primeiro. */
module.exports.observacoes = async function (req, res) {
	try {
		const r = await registroDaRota(req, res);
		if (!r) return;
		const pedido = ehPedido(r);
		const perm = pedido ? ACOES.obs_pedido : ACOES.obs_orcamento;
		if (!(await pode(perm, req))) return semPermissao(res, `consultar as observações de ${pedido ? 'pedidos' : 'orçamentos e ordens de serviço'}`, perm);
		const [observacoes, historicos] = await Promise.all([
			consultar(`
				SELECT o.CODIGO codigo, o.OBSERVACAO texto, DATE_FORMAT(o.DATA_CADASTRO, '%Y-%m-%d') data, o.HORA_CADASTRO hora,
				       o.USUARIO usuario_codigo, COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) usuario
				  FROM ${PRI()}.obs_orc o LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = o.USUARIO
				 WHERE o.ORCAMENTO = :codigo AND COALESCE(o.TIPO, 'VENDAS') = 'VENDAS' ORDER BY o.DATA_CADASTRO DESC, o.HORA_CADASTRO DESC, o.CODIGO DESC`, { codigo: r.codigo }),
			consultar(`
				SELECT h.CODIGO codigo, h.OBSERVACAO texto, DATE_FORMAT(h.DATA_ORCAMENTO, '%Y-%m-%d') data, h.HORA_ORCAMENTO hora,
				       h.USUARIO usuario_codigo, COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) usuario
				  FROM ${PRI()}.hist_orc h LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = h.USUARIO
				 WHERE h.ORCAMENTO = :codigo ORDER BY h.DATA_ORCAMENTO DESC, h.HORA_ORCAMENTO DESC, h.CODIGO DESC`, { codigo: r.codigo }),
		]);
		const inserir = pedido ? ACOES.obs_inserir_pedido : ACOES.obs_inserir_orcamento;
		const excluir = pedido ? ACOES.obs_excluir_pedido : ACOES.obs_excluir_orcamento;
		const podeExcluir = await pode(excluir, req);
		res.json({
			observacoes: observacoes.map((o) => ({ ...o, texto: limpo(o.texto) })),
			historicos: historicos.map((h) => ({ ...h, texto: limpo(h.texto) })),
			pode_inserir: await pode(inserir, req),
			aviso_inserir: (await pode(inserir, req)) ? '' : mensagemPermissao(`incluir observações em ${pedido ? 'pedidos' : 'orçamentos e ordens de serviço'}`, inserir),
			// Excluir observação (017.25 / 019.22): sem a permissão o botão continua e o clique mostra o aviso
			pode_excluir: podeExcluir,
			aviso_excluir: podeExcluir ? '' : mensagemPermissao(`excluir observações de ${pedido ? 'pedidos' : 'orçamentos e ordens de serviço'}`, excluir),
		});
	} catch (erro) {
		console.error('Erro ao consultar observações da venda:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao consultar as observações.' });
	}
};

/** POST /pedidos_venda/:id/observacoes { texto } */
module.exports.incluirObservacao = async function (req, res) {
	try {
		const r = await registroDaRota(req, res);
		if (!r) return;
		const pedido = ehPedido(r);
		const perm = pedido ? ACOES.obs_inserir_pedido : ACOES.obs_inserir_orcamento;
		if (!(await pode(perm, req))) return semPermissao(res, `incluir observações em ${pedido ? 'pedidos' : 'orçamentos e ordens de serviço'}`, perm);
		const texto = String((req.body && req.body.texto) || '').trim();
		if (!texto) return res.status(422).json({ message: 'Escreva a observação.', erros: ['Escreva a observação.'] });
		if (texto.length > 600) return res.status(422).json({ message: 'A observação deve ter até 600 caracteres.', erros: ['A observação deve ter até 600 caracteres.'] });
		const quando = agora();
		await gravarObservacao(r.codigo, Number(req.userId) || 0, texto, quando, null);
		await auditoria.registrar(req, {
			...LOG, rotulos: { ...LOG.rotulos, observacao: 'Observação' }, entidade: entidade(r), registroId: r.codigo, acao: 'A',
			antes: { observacao: '' }, depois: { observacao: texto }, descricao: `nº ${r.codigo} - observação incluída`,
		});
		res.status(201).json({ message: 'Observação incluída.' });
	} catch (erro) {
		console.error('Erro ao incluir observação da venda:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao incluir a observação. Nada foi gravado.' });
	}
};

/**
 * DELETE /pedidos_venda/:id/observacoes/:obs — exclui uma observação (obs_orc) do registro, como o botão Excluir das
 * observações do desktop (ObsOrcamento.pas). Os históricos (hist_orc) não são excluídos por aqui.
 */
module.exports.excluirObservacao = async function (req, res) {
	try {
		const r = await registroDaRota(req, res);
		if (!r) return;
		const pedido = ehPedido(r);
		const perm = pedido ? ACOES.obs_excluir_pedido : ACOES.obs_excluir_orcamento;
		if (!(await pode(perm, req))) return semPermissao(res, `excluir observações de ${pedido ? 'pedidos' : 'orçamentos e ordens de serviço'}`, perm);
		const obs = Number(helper.verificarDecodificarPk(req.params.obs)) || 0;
		const [o] = obs ? await consultar(`
			SELECT CODIGO codigo, OBSERVACAO texto FROM ${PRI()}.obs_orc
			 WHERE CODIGO = :obs AND ORCAMENTO = :codigo AND COALESCE(TIPO, 'VENDAS') = 'VENDAS'`, { obs, codigo: r.codigo }) : [];
		if (!o) return res.status(404).json({ message: 'Observação não encontrada. Atualize a lista.' });
		await executar(`DELETE FROM ${PRI()}.obs_orc WHERE CODIGO = :obs AND ORCAMENTO = :codigo`, { obs, codigo: r.codigo });
		await auditoria.registrar(req, {
			...LOG, rotulos: { ...LOG.rotulos, observacao: 'Observação' }, entidade: entidade(r), registroId: r.codigo, acao: 'A',
			antes: { observacao: limpo(o.texto) }, depois: { observacao: '' }, descricao: `nº ${r.codigo} - observação excluída`,
		});
		res.json({ message: 'Observação excluída.' });
	} catch (erro) {
		console.error('Erro ao excluir observação da venda:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao excluir a observação. Nada foi excluído.' });
	}
};

/*
 * Marcações S/N do registro (menu da consulta do desktop: ppDestacarClick e ppProntaEntregaClick, que só fazem o
 * UPDATE, sem log): permissão da fase (orçamento/OS em aberto ou pedido), valor explícito no corpo (repetir não muda
 * nada) e a auditoria do SAX Web.
 */
const MARCACOES = {
	destacar: {
		coluna: 'DESTACAR', campo: 'destacar', rotulo: 'Destacado', orcamento: 'destacar_orcamento', pedido: 'destacar_pedido',
		acao: (fase) => `destacar ${fase}`, feito: { S: 'destacado', N: 'sem destaque' },
	},
	pronta_entrega: {
		coluna: 'PRONTA_ENTREGA', campo: 'pronta_entrega', rotulo: 'Pronta-entrega', orcamento: 'pronta_entrega_orcamento', pedido: 'pronta_entrega_pedido',
		acao: (fase) => `marcar ${fase} como pronta-entrega`, feito: { S: 'marcado como pronta-entrega', N: 'sem pronta-entrega' },
	},
};

async function marcar(req, res, nome) {
	const m = MARCACOES[nome];
	const bruto = String((req.body && req.body[m.campo]) ?? '').trim().toUpperCase();
	if (!['S', 'N'].includes(bruto)) return res.status(422).json({ message: `Informe ${m.campo} = S ou N.`, erros: [`Informe ${m.campo} = S ou N.`] });
	const r = await registroDaRota(req, res);
	if (!r) return;
	const pedido = ehPedido(r);
	const perm = ACOES[pedido ? m.pedido : m.orcamento];
	if (!(await pode(perm, req))) return semPermissao(res, m.acao(pedido ? 'pedidos' : 'orçamentos e ordens de serviço'), perm);
	const atual = String(r[m.campo] || 'N').toUpperCase() === 'S' ? 'S' : 'N';
	const nomeReg = nomeRegistro(r);
	if (atual === bruto) return res.json({ message: `${nomeReg.charAt(0).toUpperCase()}${nomeReg.slice(1)} já está ${m.feito[bruto]}; nada mudou.`, [m.campo]: bruto });
	await executar(`UPDATE ${PRI()}.cad_orca SET ${m.coluna} = :valor WHERE CODIGO = :codigo`, { valor: bruto, codigo: r.codigo });
	await auditoria.registrar(req, {
		...LOG, rotulos: { ...LOG.rotulos, [m.campo]: m.rotulo }, entidade: entidade(r), registroId: r.codigo, acao: 'A',
		antes: { [m.campo]: atual }, depois: { [m.campo]: bruto }, descricao: `nº ${r.codigo}`,
	});
	res.json({ message: `${nomeReg.charAt(0).toUpperCase()}${nomeReg.slice(1)} ${m.feito[bruto]}.`, [m.campo]: bruto });
}

for (const nome of Object.keys(MARCACOES)) {
	module.exports[nome === 'destacar' ? 'destacar' : 'prontaEntrega'] = async function (req, res) {
		try {
			await marcar(req, res, nome);
		} catch (erro) {
			console.error(`Erro ao gravar ${nome} da venda:`, erro);
			if (!res.headersSent) res.status(500).json({ message: 'Erro ao gravar. Nada foi alterado.' });
		}
	};
}

/*
 * "Aprovado pelo cliente" (017.26, ppAprovadoClick/ppNaoAprovarClick do desktop, TPedidoUtils.aprovar/NaoAprovar): o
 * orçamento ou a OS continua em aberto (EA). O desktop grava a data/hora da aprovação (DATA_APROV/HORA_APROV) só na OS;
 * no SAX Web vale também para o orçamento (decisão aprovada), para o vendedor ver e filtrar os aprovados pelo cliente.
 * "Retirar aprovação" limpa as duas. Grava o mesmo texto do log do desktop ("APROVAÇÃO DE ORÇAMENTO DE VENDA - Cód.: N",
 * "NÃO APROVAR DE ...") e a auditoria. Contrato tem a aprovação própria (POST /:id/contrato/aprovar).
 */
const TEXTO_LOG_APROVACAO = { 1: 'ORÇAMENTO DE VENDA', 2: 'ORÇAMENTO DE VENDA', 3: 'ORDEM DE SERVIÇO' };

async function aprovacaoCliente(req, res, aprovar) {
	if (!(await pode(ACOES.aprovacao_cliente, req))) {
		return semPermissao(res, aprovar ? 'marcar orçamentos e ordens de serviço como aprovados pelo cliente' : 'retirar a aprovação do cliente de orçamentos e ordens de serviço', ACOES.aprovacao_cliente);
	}
	const quando = agora();
	let antes = null;
	const resultado = await db_principal.transaction(async (transaction) => {
		const r = await registroDaRota(req, res, transaction);
		if (!r) return { enviado: true };
		const nome = nomeRegistro(r);
		if (ehContrato(r)) return { status: 409, message: `Use "Aprovar" do contrato para o contrato ${r.codigo}: ele trata os títulos do contrato.` };
		if (r.situacao !== 'EA') {
			return { status: 409, message: `Só orçamentos e ordens de serviço em aberto são aprovados pelo cliente: ${nome} está ${String(SITUACOES[r.situacao] || r.situacao).toLowerCase()}. Atualize a tela.` };
		}
		if (aprovar && r.data_aprovacao) {
			return { status: 409, message: `${nome.charAt(0).toUpperCase()}${nome.slice(1)} já foi aprovad${nome.startsWith('ordem') ? 'a' : 'o'} pelo cliente em ${dataBr(r.data_aprovacao)}.` };
		}
		if (!aprovar && !r.data_aprovacao) {
			return { status: 409, message: `${nome.charAt(0).toUpperCase()}${nome.slice(1)} não está marcad${nome.startsWith('ordem') ? 'a' : 'o'} como aprovad${nome.startsWith('ordem') ? 'a' : 'o'} pelo cliente.` };
		}
		antes = r;
		await executar(`UPDATE ${PRI()}.cad_orca SET DATA_APROV = :data, HORA_APROV = :hora WHERE CODIGO = :codigo AND SITUACAO = 'EA'`,
			{ data: aprovar ? quando.data : DATA_VAZIA, hora: aprovar ? quando.hora : '00:00:00', codigo: r.codigo }, transaction);
		return { status: 200 };
	});
	if (resultado.enviado) return;
	if (resultado.status !== 200) return res.status(resultado.status).json({ message: resultado.message });

	const nome = nomeRegistro(antes);
	const rotulos = { ...LOG.rotulos, aprovado_cliente: 'Aprovado pelo cliente em' };
	await auditoria.registrar(req, {
		...LOG, rotulos, entidade: entidade(antes), registroId: antes.codigo, acao: 'A',
		antes: { aprovado_cliente: dataBr(antes.data_aprovacao) }, depois: { aprovado_cliente: aprovar ? dataBr(quando.data) : '' },
		descricao: `nº ${antes.codigo} - ${aprovar ? 'aprovado pelo cliente' : 'aprovação do cliente retirada'}`,
	});
	// Mesmo texto do log do desktop (TPedidoUtils.aprovar / NaoAprovar)
	const tipo = TEXTO_LOG_APROVACAO[Number(antes.tipo)] || 'ORÇAMENTO DE VENDA';
	await auditoria.logDesktop(req, '5', `${aprovar ? 'APROVAÇÃO DE' : 'NÃO APROVAR DE'} ${tipo} - Cód.: ${antes.codigo}`);
	const inicio = `${nome.charAt(0).toUpperCase()}${nome.slice(1)}`;
	const a = nome.startsWith('ordem') ? 'a' : 'o';
	res.json({
		message: aprovar ? `${inicio} marcad${a} como aprovad${a} pelo cliente. Continua em aberto: para virar pedido, use "Finalizar".` : `Aprovação do cliente retirada d${a} ${nome}.`,
		aprovado_cliente: aprovar ? 'S' : 'N', aprovado_cliente_em: aprovar ? quando.data : null,
	});
}

module.exports.aprovarCliente = async function (req, res) {
	try { await aprovacaoCliente(req, res, true); } catch (erro) {
		console.error('Erro ao marcar a aprovação do cliente:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao marcar a aprovação. Nada foi gravado.' });
	}
};
module.exports.retirarAprovacaoCliente = async function (req, res) {
	try { await aprovacaoCliente(req, res, false); } catch (erro) {
		console.error('Erro ao retirar a aprovação do cliente:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao retirar a aprovação. Nada foi gravado.' });
	}
};

/** GET /pedidos_venda/:id/historico_status — trocas de status (cad_orca_status + log_status do desktop e do SAX Web). */
module.exports.historicoStatus = async function (req, res) {
	try {
		const r = await registroDaRota(req, res);
		if (!r) return;
		const [registros, logs] = await Promise.all([
			consultar(`
				SELECT DATE_FORMAT(s.DATA_CADASTRO, '%Y-%m-%d') data, s.HORA_CADASTRO hora, s.LIG_ID_STATUS status_codigo,
				       TRIM(st.DESCRICAO) status_nome, st.COR status_cor, COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) usuario, '' computador, '' historico
				  FROM ${PRI()}.cad_orca_status s
				  LEFT JOIN ${PUB()}.cad_status st ON st.CODIGO = s.LIG_ID_STATUS
				  LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = s.LIG_ID_USUARIO
				 WHERE s.LIG_ID_MOVIMENTACAO = :codigo`, { codigo: r.codigo }).catch(() => []),
			consultar(`
				SELECT DATE_FORMAT(l.DATA, '%Y-%m-%d') data, l.HORA hora, l.STATUS status_codigo, TRIM(st.DESCRICAO) status_nome, st.COR status_cor,
				       TRIM(l.APELIDO) usuario, TRIM(l.COMPUTADOR) computador, l.HISTORICO historico
				  FROM ${P()}_xlog.log_status l
				  LEFT JOIN ${PUB()}.cad_status st ON st.CODIGO = l.STATUS
				 WHERE l.ORC_OS_PED = :codigo`, { codigo: r.codigo }).catch(() => []),
		]);
		// O desktop grava a mesma troca nas duas tabelas: junta e tira as repetidas (mesmo status no mesmo minuto)
		const chave = (x) => `${x.data} ${String(x.hora).slice(0, 5)} ${x.status_codigo}`;
		const vistos = new Map();
		for (const x of [...logs, ...registros]) {
			const k = chave(x);
			if (!vistos.has(k)) vistos.set(k, { ...x, historico: limpo(x.historico) });
			else if (!vistos.get(k).usuario && x.usuario) vistos.get(k).usuario = x.usuario;
		}
		const lista = [...vistos.values()].sort((a, b) => `${b.data} ${b.hora}`.localeCompare(`${a.data} ${a.hora}`));
		res.json({ data: lista, total: lista.length });
	} catch (erro) {
		console.error('Erro ao consultar histórico de status:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao consultar o histórico de status.' });
	}
};

/* ---------- duplicar ---------- */

// Colunas do cabeçalho copiadas pelo desktop (ORCAMENTOS.pas, ppDuplicarClick); as de andamento recomeçam
const COPIA_CABECALHO = [
	'FILIAL', 'QUANTIDADE_FISCAL', 'SERIE', 'ID_INTERNA', 'VEICULO', 'CLIENTE', 'CEP_CLI', 'ENDERECO_CLI', 'NUMERO_CLI', 'COMPLEMENTO_CLI', 'BAIRRO_CLI',
	'CIDADE_CLI', 'ESTADO_CLI', 'CODIGO_IBGE_CLI', 'DEPART', 'QUILOMETRAGEM_ATUAL', 'TOTAL_PRODUTOS', 'TOTAL_SERVICOS', 'DESC_PROD', 'DESC_SERV', 'TRIBUTOS',
	'BASE_ICMS_SUB', 'VALOR_ICMS_SUB', 'VALOR_ICMS_REC', 'BASE_IPI', 'TOTAL_IPI', 'SUBTR_ISSQN', 'ISSQN', 'SUBTR_INSS', 'INSS', 'IRRF', 'ADIC_FINANCEIRO',
	'TOTAL_GERAL', 'VAL_PROD_MANIP', 'PERC_PROD_MANIP', 'VAL_SERV_MANIP', 'PERC_SERV_MANIP', 'MARGEM_CUSTO', 'FORMA_PAGAMENTO', 'DATA_INICIO', 'HORA_INICIO',
	'DATA_TERMINO', 'HORA_TERMINO', 'INICIO_VIGENCIA', 'FIM_VIGENCIA', 'OBSERVACOES', 'OBSERVACOES2', 'REVISAO_COMPLETA', 'VENDEDOR', 'CONTATO', 'DESTACAR',
	'TABELA', 'DATA_REFER', 'QTDE_PARCELAS', 'DIAS_PRIMEIRA', 'INTERVALO_PARCELAS', 'DIA_INTERVALO', 'FRETE', 'TRANSPORTADORA', 'PLACA_VEICULO',
	'ESTADO_VEICULO', 'RNTC_VEICULO', 'PLACA_REBOQUE_1', 'ESTADO_REBOQUE_1', 'RNTC_REBOQUE_1', 'PLACA_REBOQUE_2', 'ESTADO_REBOQUE_2', 'RNTC_REBOQUE_2',
	'QUANTIDADE', 'ESPECIE', 'MARCA', 'NUMERO', 'OUTRAS_DESPESAS', 'VALOR_SEGURO', 'VALOR_FRETE', 'PREVISAO_ENTREGA', 'HORA_PREVISAO', 'SETOR',
	'PRONTA_ENTREGA', 'COM_CONTRATO', 'COM_CORTESIA', 'COM_GARANTIA', 'TIPO', 'EXT_INT_OS', 'TIPO_OS', 'RESP_COLETA', 'PROD_OS', 'COD_PROD_OS',
	'COD_LOTE_SERIE_OS_LOCACAO', 'PROD_OS_LOCACAO', 'COD_PROD_OS_LOCACAO', 'PATR_PROD_OS', 'NF_ENT_OS', 'CONTRATO_SOLICITANTE', 'ORDEM_SERVICO_SOLICITANTE',
	'EMPENHO_SOLICITANTE_PRODUTO', 'EMPENHO_SOLICITANTE_SERVICO', 'DATA_GARANTIA', 'DIAS_GARANTIA', 'PEDIDO_OS', 'TIPO_PEDIDO', 'TABELA_PRECO_ID',
	'TECNICO_ORCAMENTO_OS_ID', 'TECNICO_EXECUCAO_OS_ID', 'INDICADOR_PRESENCA', 'PER_DESCONTO_PRODUTO', 'PER_DESCONTO_SERVICO',
];
// Contrato (TIPO 4): o que o "Duplicar Contrato" do desktop leva além do cabeçalho comum (sem adendo nem renovação)
const COPIA_CONTRATO = ['FORMA_PAGTO_CONTRATO', 'DIA_LIMITE_PARCELAS_CONTRATO', 'DESC_CONTR', 'CLIENTE_FINANC', 'CODIGO_RESPONSAVEL_FINANCEIRO',
	'REPRESENT_LEGAL', 'CPF_REPRES', 'RG_REPRES', 'TESTEMUNHA_1', 'CPF_TEST_1', 'RG_TEST_1', 'TESTEMUNHA_2', 'CPF_TEST_2', 'RG_TEST_2',
	'CONFIG_IMPRES_H', 'CONFIG_IMPRES_M', 'CONFIG_IMPRES_T', 'ID_PROJETO', 'ID_ATIVIDADE'];
// Partes copiadas: tabela, coluna que liga ao cabeçalho e colunas que não vão para a cópia (recomeçam com o padrão do banco)
const COPIA_PARTES = [
	['grad_orca', 'ORCAMENTO', ['QTDE_FATURADA']],
	['pro_orca', 'ORCAMENTO', ['QTDE_SEPARADA', 'QTDE_MOV', 'QTDE_FATURADA', 'ORDEM_COMPRA', 'ITEM_ORDEM_COMPRA', 'PRODUTO_ENTREGUE']],
	['comp_orca', 'ORCAMENTO', []],
	['carac_orca', 'ORCAMENTO', []],
	['ser_orca', 'ORCAMENTO', ['QTDE_MOV', 'QTDE_FATURADA', 'DATA_REVISAO']],
	['check_os', 'OS', []],
	['par_orca', 'ORCAMENTO', ['ORDEM_FATUR', 'FATURADO', 'SAXWEB_ID']],
	['vend_orca', 'ORCAMENTO', []],
];

const cacheColunas = bancoEmpresa.porEmpresa(() => ({}));
async function colunasDe(tabela) {
	const cache = cacheColunas();
	if (!cache[tabela]) {
		const linhas = await consultar(`SELECT COLUMN_NAME c, EXTRA x FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = :tabela ORDER BY ORDINAL_POSITION`,
			{ banco: PRI(), tabela });
		cache[tabela] = linhas.filter((l) => !String(l.x).includes('auto_increment')).map((l) => l.c);
	}
	return cache[tabela];
}

/**
 * POST /pedidos_venda/:id/duplicar — novo orçamento/OS em aberto com os mesmos dados, itens, parcelas e vendedores; com a
 * comissão sobre o pedido, a comissão do novo registro é calculada (decisão 12 do Gerador sobre pedido).
 */
module.exports.duplicar = async function (req, res) {
	try {
		if (!(await pode(ACOES.duplicar, req))) return semPermissao(res, 'duplicar orçamentos, ordens de serviço e pedidos', ACOES.duplicar);
		if ((await regrasVenda.regrasTela(req)).duplicar_desabilitado) {
			return res.status(409).json({ message: 'A duplicação está desativada nos parâmetros do sistema (Parâmetros do sistema > Vendas > "Desabilitar duplicar orçamento"). Peça a um supervisor para mudar o parâmetro, se precisar duplicar.' });
		}
		const r = await registroDaRota(req, res);
		if (!r) return;
		const quando = agora();
		const usuario = Number(req.userId) || 0;
		const colunas = new Set(await colunasDe('cad_orca'));
		const copiar = [...COPIA_CABECALHO, ...(ehContrato(r) ? COPIA_CONTRATO : [])].filter((c) => colunas.has(c));
		const valores = {
			DATA_CADASTRO: quando.data, HORA_CADASTRO: quando.hora, SITUACAO: 'EA', SIT_SEPAR: 'N', DATA_PEDIDO: DATA_VAZIA, HORA_PEDIDO: '00:00:00',
			DATA_APROV: DATA_VAZIA, HORA_APROV: '00:00:00', DATA_ENTREGA: DATA_VAZIA, HORA_ENTREGA: '00:00:00', DATA_BAIXA: DATA_VAZIA, HORA_BAIXA: '00:00:00',
			RECEPTOR: '', EXPORTADO: 'N', ORDEM_FATUR: 0, LIG_ID_USUARIO: usuario, ORCAMENTO_ORIGEM_ID: r.codigo,
		};
		const fixos = Object.keys(valores).filter((c) => colunas.has(c));
		// A cópia não leva produto bloqueado para recálculo de preço (como o desktop; services/precos/bloqueio.js)
		const itensOrigem = await db_principal.query(`SELECT PRODUTO p FROM ${PRI()}.pro_orca WHERE ORCAMENTO = :codigo`, { replacements: { codigo: r.codigo }, type: QueryTypes.SELECT });
		const bloqueados = await servicoPrecos.bloqueio.conferir(itensOrigem.map((i) => Number(i.p)));
		if (bloqueados.length) return res.status(422).json({ message: `Não foi possível duplicar:<br>• ${bloqueados.join('<br>• ')}`, erros: bloqueados });

		const novo = await db_principal.transaction(async (transaction) => {
			const [id] = await db_principal.query(`
				INSERT INTO ${PRI()}.cad_orca (${[...copiar, ...fixos].map((c) => `\`${c}\``).join(', ')})
				SELECT ${[...copiar.map((c) => `o.\`${c}\``), ...fixos.map((c) => `:${c}`)].join(', ')} FROM ${PRI()}.cad_orca o WHERE o.CODIGO = :origem`,
			{ replacements: { ...valores, origem: r.codigo }, transaction, type: QueryTypes.INSERT });
			for (const [tabela, liga, fora] of COPIA_PARTES) {
				const cols = (await colunasDe(tabela)).filter((c) => c !== liga && c !== 'SINCRONIZADO' && !fora.includes(c));
				if (!cols.length) continue;
				await executar(`
					INSERT INTO ${PRI()}.${tabela} (\`${liga}\`, ${cols.map((c) => `\`${c}\``).join(', ')})
					SELECT :novo, ${cols.map((c) => `t.\`${c}\``).join(', ')} FROM ${PRI()}.${tabela} t WHERE t.\`${liga}\` = :origem`,
				{ novo: id, origem: r.codigo }, transaction);
			}
			// Vendedores (decisão 12 do Gerador sobre pedido): a cópia leva a lista do original; sem ela, cria como no registro novo
			await vendedoresPedido.gravarVendedores(transaction, { codigo: id, vendedor: r.vendedor, cliente: r.cliente, usuario });
			return id;
		});
		const avisoComissao = await vendedoresPedido.avisoComissao(novo);

		const tipo = ehContrato(r) ? 'Contrato' : String(r.tipo) === '3' ? 'Ordem de serviço' : 'Orçamento de venda';
		await auditoria.registrar(req, {
			...LOG, entidade: tipo, registroId: novo, acao: 'I', depois: { situacao: SITUACOES.EA, origem: r.codigo },
			rotulos: { ...LOG.rotulos, origem: 'Duplicado de' },
			descricao: `${String(r.tipo) === '3' ? 'ORDEM DE SERVIÇO' : 'ORÇAMENTO DE VENDA'} - Cód.: ${r.codigo}; DUPLICAD${String(r.tipo) === '3' ? 'A' : 'O'} PARA - Cód.: ${novo}`,
		});
		const aviso = avisoComissao ? ` ${avisoComissao}` : '';
		if (ehContrato(r)) return res.status(201).json({ message: `Contrato cód. ${r.codigo} duplicado para cód. ${novo}.${aviso}`, codigo: novo, aviso: avisoComissao });
		res.status(201).json({ message: `${String(r.tipo) === '3' ? 'Ordem de serviço' : 'Orçamento'} cód. ${r.codigo} duplicad${String(r.tipo) === '3' ? 'a' : 'o'} para cód. ${novo}.${aviso}`, codigo: novo, aviso: avisoComissao });
	} catch (erro) {
		console.error('Erro ao duplicar registro de venda:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao duplicar. Nada foi gravado.' });
	}
};

/** PUT /pedidos_venda/:id/vendedor { vendedor } — troca o vendedor (cad_orca, vend_orca e comis_orca), como o desktop. */
module.exports.alterarVendedor = async function (req, res) {
	try {
		if (!(await pode(ACOES.vendedor, req))) return semPermissao(res, 'alterar o vendedor de orçamentos e pedidos', ACOES.vendedor);
		const novo = Number(helper.verificarDecodificarPk(req.body && req.body.vendedor)) || 0;
		const [vend] = novo ? await consultar(`SELECT CODIGO c, COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO)) nome FROM ${PUB()}.cad_vend WHERE CODIGO = :novo`, { novo }) : [];
		if (!vend) return res.status(422).json({ message: 'Escolha um vendedor válido.', erros: ['Escolha um vendedor válido.'] });

		let antes = null;
		const resultado = await db_principal.transaction(async (transaction) => {
			const r = await registroDaRota(req, res, transaction);
			if (!r) return { enviado: true };
			if (['CA', 'BM', 'FI'].includes(r.situacao)) {
				return { status: 409, message: `Não é possível alterar o vendedor: ${nomeRegistro(r)} está ${String(SITUACOES[r.situacao]).toLowerCase()}.` };
			}
			const atual = Number(r.vendedor) || 0;
			if (atual === novo) return { status: 200, igual: true, r };
			const [conflito] = await consultar(`SELECT 1 x FROM ${PRI()}.vend_orca WHERE ORCAMENTO = :codigo AND VENDEDOR = :novo`, { codigo: r.codigo, novo }, transaction);
			if (conflito) {
				return { status: 409, message: `O vendedor ${novo} - ${vend.nome} já está na lista de vendedores deste registro. Ajuste a lista de vendedores no MaestriaTech desktop antes de trocar o vendedor principal.` };
			}
			antes = r;
			await executar(`UPDATE ${PRI()}.cad_orca SET VENDEDOR = :novo WHERE CODIGO = :codigo AND VENDEDOR = :atual`, { novo, codigo: r.codigo, atual }, transaction);
			// Vendedores do pedido: troca o 1º da lista ou, sem lista (gravado sem ela), cria (decisão 12, item 7)
			await vendedoresPedido.gravarVendedores(transaction, { codigo: r.codigo, vendedor: novo, cliente: r.cliente, usuario: Number(req.userId) || 0 });
			await executar(`UPDATE ${PRI()}.comis_orca SET VEND = :novo WHERE COD_PED = :codigo AND VEND = :atual`, { novo, codigo: r.codigo, atual }, transaction);
			return { status: 200, r };
		});
		if (resultado.enviado) return;
		if (resultado.status !== 200) return res.status(resultado.status).json({ message: resultado.message });
		if (resultado.igual) return res.json({ message: 'Esse já é o vendedor do registro; nada mudou.' });

		// Comissão sobre o pedido: recalculada para o novo vendedor; as notas já faturadas seguem pelo Gerador
		const avisoComissao = await vendedoresPedido.calcularComissao(antes.codigo).then(() => '').catch((e) => {
			console.error(`Erro ao calcular a comissão do pedido ${antes.codigo}:`, e);
			return ' A comissão do pedido não foi recalculada: use o Gerador de comissões (modo Pedidos).';
		});
		const [anterior] = await consultar(`SELECT CONCAT(CODIGO, ' - ', COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO))) n FROM ${PUB()}.cad_vend WHERE CODIGO = :c`, { c: Number(antes.vendedor) || 0 });
		await auditoria.registrar(req, {
			...LOG, rotulos: { ...LOG.rotulos, vendedor: 'Vendedor' }, entidade: entidade(antes), registroId: antes.codigo, acao: 'A',
			antes: { vendedor: anterior ? anterior.n : String(antes.vendedor) }, depois: { vendedor: `${novo} - ${vend.nome}` }, descricao: `nº ${antes.codigo} - alteração de vendedor`,
		});
		res.json({ message: `O vendedor de ${nomeRegistro(antes)} foi alterado para ${novo} - ${vend.nome}.${avisoComissao}`, vendedor: novo, vendedor_nome: vend.nome });
	} catch (erro) {
		console.error('Erro ao alterar vendedor da venda:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao alterar o vendedor. Nada foi gravado.' });
	}
};

/** POST /pedidos_venda/:id/baixar — baixa manual (AI/AP/FP -> BM), sem separação e sem lotes/séries reservados. */
module.exports.baixar = async function (req, res) {
	try {
		if (!(await pode(ACOES.baixar, req))) return semPermissao(res, 'baixar pedidos de venda', ACOES.baixar);
		const quando = agora();
		let antes = null;
		const resultado = await db_principal.transaction(async (transaction) => {
			const r = await registroDaRota(req, res, transaction);
			if (!r) return { enviado: true };
			if (!['AI', 'AP', 'FP'].includes(r.situacao)) {
				return { status: 409, message: `Só pedidos aprovados ou faturados parcialmente podem ser baixados: ${nomeRegistro(r)} está ${String(SITUACOES[r.situacao] || r.situacao).toLowerCase()}.` };
			}
			antes = r;
			await executar(`UPDATE ${PRI()}.cad_orca SET SITUACAO = 'BM', SIT_SEPAR = 'N', DATA_BAIXA = :data, HORA_BAIXA = :hora WHERE CODIGO = :codigo AND SITUACAO IN ('AI', 'AP', 'FP')`,
				{ data: quando.data, hora: quando.hora, codigo: r.codigo }, transaction);
			// Separação de lotes do pedido (lotes_series_orca), como a baixa manual do desktop (ORCAMENTOS.pas), pela rotina de lotes
			await estoque.apagarReservaLotesOrca({ orcamento: r.codigo }, { transaction, req });
			return { status: 200 };
		});
		if (resultado.enviado) return;
		if (resultado.status !== 200) return res.status(resultado.status).json({ message: resultado.message });
		await auditoria.registrar(req, {
			...LOG, rotulos: { ...LOG.rotulos, data_baixa: 'Data da baixa', separacao: 'Separação' }, entidade: 'Pedido de venda', registroId: antes.codigo, acao: 'A',
			antes: { situacao: SITUACOES[antes.situacao], separacao: antes.separacao, data_baixa: '' },
			depois: { situacao: SITUACOES.BM, separacao: 'N', data_baixa: dataBr(quando.data) },
			descricao: `CONTRATO/DEVOLUÇÃO/PEDIDO DE VENDA BAIXADO(A) MANUALMENTE - Cód.: ${antes.codigo}`,
		});
		res.json({ message: `Pedido ${antes.codigo} baixado.`, codigo: antes.codigo, situacao: 'BM' });
	} catch (erro) {
		console.error('Erro ao baixar pedido de venda:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao baixar o pedido. Nada foi gravado.' });
	}
};

/**
 * POST /pedidos_venda/:id/email { email, anexo?, link? } — envia o registro por e-mail (services/vendas/orcamento_email.js):
 * pela conta do vendedor ou da empresa (regra do colaborador e da empresa), com o assunto da empresa. `email` aceita até
 * 5 endereços separados por vírgula ou ponto e vírgula (vazio = o e-mail do cliente); `link` é o link online do
 * orçamento (gerado pelo front, POST /pedidos_venda/:id/link), posto no corpo com o botão "Ver online".
 */
module.exports.email = async function (req, res) {
	try {
		const r = await conferirImpressao(req, res);
		if (!r) return;
		await enviarEmailRegistro(req, res, r);
	} catch (erro) {
		console.error('Erro ao enviar e-mail da venda:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao enviar o e-mail.' });
	}
};

const LINK_ONLINE = /^https?:\/\/[^\s"'<>]{1,400}\/orcamento\/[A-Za-z0-9_-]{60,200}$/;

/** Envio do e-mail do registro já conferido (também da rota antiga POST /pedido/enviar_email). */
async function enviarEmailRegistro(req, res, r) {
	const emailServico = require('../../services/vendas/orcamento_email');
	let texto = String((req.body && req.body.email) || '').trim();
	if (!texto) {
		const [c] = await consultar(`SELECT TRIM(EMAIL) e FROM ${PUB()}.cad_clie WHERE CODIGO = :c`, { c: Number(r.cliente) || 0 });
		texto = (c && c.e) || '';
	}
	const para = [...new Set(texto.split(/[;,\s]+/).map((e) => e.trim()).filter(Boolean))];
	const erros = [];
	if (!para.length) erros.push('Informe o e-mail do destinatário (o cliente não tem e-mail no cadastro).');
	const invalidos = para.filter((e) => !emailServico.EMAIL_VALIDO.test(e));
	if (invalidos.length) erros.push(`E-mail inválido: ${invalidos.join(', ')}.`);
	if (para.length > 5) erros.push('Informe no máximo 5 destinatários.');
	const link = String((req.body && req.body.link) || '').trim();
	if (link && !LINK_ONLINE.test(link)) erros.push('O link online do orçamento é inválido. Gere o link de novo.');
	// PDF do orçamento (modelo de documento) gerado pelo SAX Web e anexado, com o parâmetro RELATORIO_ORCAMENTO_ANEXO_EMAIL
	const pdf = lerPdf(req.body && req.body.anexo);
	if (pdf.erro) erros.push(pdf.erro);
	if (erros.length) return res.status(422).json({ message: erros.join(' '), erros });
	try {
		const enviado = await emailServico.enviar(req, r, {
			para, link,
			anexos: pdf.arquivo ? [{ filename: pdf.arquivo.nome, content: pdf.arquivo.conteudo, contentType: 'application/pdf' }] : [],
		});
		if (link) await require('./orcamento_link').registrarEnvio(req, r, 'E', para.join(', ')).catch((e) => console.error('Envio do link por e-mail:', e.message));
		const de = enviado.conta.remetente;
		res.json({
			message: `E-mail enviado para ${para.join(', ')} pela ${enviado.conta.rotulo} (${de})${pdf.arquivo ? `, com o ${pdf.arquivo.nome} anexo` : ''}${link ? ', com o link online' : ''}.${enviado.aviso ? ` ${enviado.aviso}` : ''}`,
			com_pdf: !!pdf.arquivo, com_link: !!link, conta: enviado.conta, aviso: enviado.aviso || null, assunto: enviado.assunto,
		});
	} catch (erro) {
		if (erro instanceof emailServico.ErroEmail) return res.status(erro.status).json({ message: erro.message, sem_conta: erro.status === 422 });
		throw erro;
	}
}
module.exports.enviarEmailRegistro = enviarEmailRegistro;

/**
 * GET /pedidos_venda/:id/comissao_marketplace: demonstrativo da comissão marketplace do pedido (só leitura), como o
 * "Comissão Marketplace..." do desktop. Exige 696.01 (Gerenciador de comissão marketplace > Acessar), além da consulta
 * do registro. Cálculo em controllers/vendas/comissao_marketplace.js.
 */
const PERMISSAO_COMISSAO_MKTP = {
	codigo: '696.01', nome: 'Acessar',
	caminho: 'Aba Venda e Faturamento &gt; Faturamento &gt; Comissões &gt; 696 - Gerenciador de comissão marketplace',
};
/** Anexo do e-mail { nome, conteudo (base64) }: só PDF, até 15 MB. Sem anexo = { arquivo: null }. */
function lerPdf(anexo) {
	if (!anexo || !anexo.conteudo) return { arquivo: null };
	let conteudo = null;
	try { conteudo = Buffer.from(String(anexo.conteudo).replace(/^data:[^,]*,/, ''), 'base64'); } catch (e) { conteudo = null; }
	if (!conteudo || conteudo.length < 5 || conteudo.slice(0, 4).toString() !== '%PDF') return { erro: 'O anexo do e-mail precisa ser um PDF.' };
	if (conteudo.length > 15 * 1024 * 1024) return { erro: 'O PDF passa de 15 MB e não pode ir anexo no e-mail.' };
	const nome = `${String(anexo.nome || 'orcamento').replace(/[\\/:*?"<>|\r\n]/g, '_').replace(/\.pdf$/i, '').slice(0, 80) || 'orcamento'}.pdf`;
	return { arquivo: { nome, conteudo } };
}

module.exports.comissaoMarketplace = async function (req, res) {
	try {
		if (!(await pode(PERMISSAO_COMISSAO_MKTP, req))) return semPermissao(res, 'consultar a comissão marketplace do pedido', PERMISSAO_COMISSAO_MKTP);
		const r = await registroDaRota(req, res);
		if (!r) return;
		const dados = await require('./comissao_marketplace').demonstrativo(r.codigo);
		if (!dados) return res.status(404).json({ message: 'Registro de venda não encontrado.' });
		res.json(dados);
	} catch (erro) {
		console.error('Erro ao montar a comissão marketplace do pedido:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao montar a comissão marketplace do pedido.' });
	}
};

/*
 * GET /pedidos_venda/:id/relatorio_ambiente?agrupar=ambiente|produto|contato&ordem=nome|codigo|personalizado&ambientes=3,1,2
 * "Visualizar (Ambiente/Contato)" do menu do orçamento no desktop (VENDAS/RelOrcAmbiente.pas): os itens do registro
 * agrupados por ambiente (pro_orca.AMBIENTE), em sequência (produto) ou por contato do item (pro_orca.CONTATO_ID), com o
 * subtotal de cada grupo. Ordem como no desktop: por nome ou código do ambiente/contato, ou a ordem dos ambientes
 * escolhida pelo usuário (os que não vierem na lista ficam no fim, por nome); agrupar por produto ou contato não tem
 * ordem personalizada. Mesma permissão de imprimir o registro (017.09 / 019.08).
 */
const AGRUPAR_AMBIENTE = ['ambiente', 'produto', 'contato'];
const ORDEM_AMBIENTE = ['nome', 'codigo', 'personalizado'];
module.exports.relatorioAmbiente = async function (req, res) {
	try {
		const agrupar = AGRUPAR_AMBIENTE.includes(req.query.agrupar) ? req.query.agrupar : 'ambiente';
		let ordem = ORDEM_AMBIENTE.includes(req.query.ordem) ? req.query.ordem : 'nome';
		if (agrupar !== 'ambiente' && ordem === 'personalizado') ordem = 'codigo';
		const listaAmbientes = String(req.query.ambientes || '').split(',').map((v) => parseInt(v, 10)).filter((v) => Number.isInteger(v) && v >= 0).slice(0, 500);

		const r = await conferirImpressao(req, res);
		if (!r) return;
		const codigo = r.codigo;
		const [c] = await consultar(`
			SELECT c.CODIGO codigo, c.TIPO tipo, c.FILIAL filial, DATE_FORMAT(c.DATA_CADASTRO, '%Y-%m-%d') data_cadastro,
			       c.TOTAL_PRODUTOS total_produtos, c.TOTAL_SERVICOS total_servicos, c.DESC_PROD + c.DESC_SERV descontos,
			       c.VALOR_FRETE frete, c.TOTAL_GERAL total_geral, TRIM(c.CONTATO) contato,
			       (SELECT TRIM(ct.TELEFONE) FROM ${PUB()}.cli_cont ct WHERE ct.CLIENTE = c.CLIENTE AND ct.NOME = c.CONTATO AND TRIM(c.CONTATO) <> '' LIMIT 1) contato_telefone,
			       c.CLIENTE cliente_codigo, TRIM(cl.NOME) cliente_nome, TRIM(cl.CPF) cliente_documento, TRIM(cl.ENDERECO) cliente_endereco,
			       TRIM(cl.NUMERO) cliente_numero, TRIM(cl.BAIRRO) cliente_bairro, TRIM(cl.CIDADE) cliente_cidade, TRIM(cl.ESTADO) cliente_uf, TRIM(cl.CEP) cliente_cep,
			       COALESCE(NULLIF(TRIM(v.NOME), ''), v.APELIDO) vendedor, TRIM(fp.DESCRICAO) forma_pagamento,
			       TRIM(e.RAZAO_SOCIAL) empresa_razao_social, TRIM(e.NOME_FANTASIA) empresa_fantasia, TRIM(e.CNPJ) empresa_cnpj,
			       TRIM(e.ENDERECO) empresa_endereco, TRIM(e.NUMERO) empresa_numero, TRIM(e.BAIRRO) empresa_bairro,
			       TRIM(e.CIDADE) empresa_cidade, TRIM(e.ESTADO) empresa_uf, TRIM(e.CEP) empresa_cep, TRIM(e.TELEFONE) empresa_telefone, TRIM(e.EMAIL) empresa_email
			  FROM ${PRI()}.cad_orca c
			  LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = c.FILIAL
			  LEFT JOIN ${PUB()}.cad_clie cl ON cl.CODIGO = c.CLIENTE
			  LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = c.VENDEDOR
			  LEFT JOIN ${PUB()}.cad_fpgt fp ON fp.CODIGO = c.FORMA_PAGAMENTO AND c.FORMA_PAGAMENTO > 0
			 WHERE c.CODIGO = :codigo`, { codigo });
		const itens = await consultar(`
			SELECT p.SEQUENCIA sequencia, p.PRODUTO produto, TRIM(d.DESCRICAO) descricao, TRIM(m.DESCRICAO) marca, TRIM(d.NUM_ORIGINAL) referencia,
			       TRIM(p.UNIDADE) unidade, p.QUANTIDADE quantidade, p.UNITARIO unitario, p.DESCONTO desconto,
			       p.QUANTIDADE * p.UNITARIO - p.DESCONTO total, TRIM(p.COMPLEMENTO) complemento,
			       IF(a.CODIGO IS NULL, 0, p.AMBIENTE) ambiente_codigo, TRIM(a.DESCRICAO) ambiente,
			       IF(ct.CODIGO IS NULL, 0, p.CONTATO_ID) contato_codigo, TRIM(ct.NOME) contato
			  FROM ${PRI()}.pro_orca p
			  JOIN ${PRI()}.cad_orca o ON o.CODIGO = p.ORCAMENTO
			  LEFT JOIN ${PUB()}.cad_prod d ON d.CODIGO = p.PRODUTO
			  LEFT JOIN ${PUB()}.cad_pmar m ON m.CODIGO = d.MARCA AND d.MARCA > 0
			  LEFT JOIN ${PUB()}.ambientes a ON a.CODIGO = p.AMBIENTE AND p.AMBIENTE > 0
			  LEFT JOIN ${PUB()}.cli_cont ct ON ct.CODIGO = p.CONTATO_ID AND ct.CLIENTE = o.CLIENTE AND p.CONTATO_ID > 0
			 WHERE p.ORCAMENTO = :codigo
			 ORDER BY p.SEQUENCIA`, { codigo });

		const n = (v) => arred(Number(v) || 0, 2);
		const linhas = itens.map((i) => ({
			sequencia: Number(i.sequencia), produto: Number(i.produto), descricao: limpo(i.descricao), marca: limpo(i.marca),
			referencia: limpo(i.referencia), unidade: limpo(i.unidade), quantidade: Number(i.quantidade) || 0,
			unitario: Number(i.unitario) || 0, desconto: n(i.desconto), total: n(i.total),
			unitario_liquido: Number(i.quantidade) ? arred(n(i.total) / Number(i.quantidade), 4) : 0,
			complemento: limpo(i.complemento), ambiente_codigo: Number(i.ambiente_codigo) || 0, ambiente: limpo(i.ambiente),
			contato_codigo: Number(i.contato_codigo) || 0, contato: limpo(i.contato),
		}));

		// Ambientes usados nos itens (para a ordem personalizada)
		const ambientes = [];
		linhas.forEach((l) => { if (!ambientes.some((a) => a.codigo === l.ambiente_codigo)) ambientes.push({ codigo: l.ambiente_codigo, descricao: l.ambiente_codigo ? l.ambiente : 'Indefinido' }); });
		ambientes.sort((a, b) => a.descricao.localeCompare(b.descricao, 'pt-BR'));

		let grupos;
		if (agrupar === 'produto') {
			grupos = linhas.length ? [{ codigo: 0, titulo: 'Produtos', itens: linhas }] : [];
		} else {
			const campoCodigo = agrupar === 'ambiente' ? 'ambiente_codigo' : 'contato_codigo';
			const campoNome = agrupar === 'ambiente' ? 'ambiente' : 'contato';
			const vazio = agrupar === 'ambiente' ? 'Indefinido' : 'Sem contato';
			const mapa = new Map();
			linhas.forEach((l) => {
				const k = l[campoCodigo];
				if (!mapa.has(k)) mapa.set(k, { codigo: k, titulo: k ? l[campoNome] || vazio : vazio, itens: [] });
				mapa.get(k).itens.push(l);
			});
			grupos = [...mapa.values()];
			const porNome = (a, b) => a.titulo.localeCompare(b.titulo, 'pt-BR') || a.codigo - b.codigo;
			if (ordem === 'codigo') grupos.sort((a, b) => a.codigo - b.codigo);
			else if (ordem === 'personalizado') {
				const pos = (g) => { const i = listaAmbientes.indexOf(g.codigo); return i < 0 ? Infinity : i; };
				grupos.sort((a, b) => pos(a) - pos(b) || porNome(a, b));
			} else grupos.sort(porNome);
		}
		grupos.forEach((g) => { g.subtotal = n(g.itens.reduce((t, i) => t + i.total, 0)); });

		res.json({
			agrupar, ordem,
			registro: {
				codigo: c.codigo, tipo: c.tipo, entidade: entidade(r), filial: c.filial, data_cadastro: c.data_cadastro,
				cliente: { codigo: c.cliente_codigo, nome: limpo(c.cliente_nome), documento: limpo(c.cliente_documento), endereco: limpo(c.cliente_endereco),
					numero: limpo(c.cliente_numero), bairro: limpo(c.cliente_bairro), cidade: limpo(c.cliente_cidade), uf: limpo(c.cliente_uf), cep: limpo(c.cliente_cep) },
				contato: { nome: limpo(c.contato), telefone: limpo(c.contato_telefone) },
				vendedor: limpo(c.vendedor), forma_pagamento: limpo(c.forma_pagamento),
				totais: { produtos: n(c.total_produtos), servicos: n(c.total_servicos), descontos: n(c.descontos), frete: n(c.frete), geral: n(c.total_geral) },
			},
			empresa: {
				filial: c.filial, razao_social: limpo(c.empresa_razao_social), fantasia: limpo(c.empresa_fantasia), cnpj: limpo(c.empresa_cnpj),
				endereco: limpo(c.empresa_endereco), numero: limpo(c.empresa_numero), bairro: limpo(c.empresa_bairro), cidade: limpo(c.empresa_cidade),
				uf: limpo(c.empresa_uf), cep: limpo(c.empresa_cep), telefone: limpo(c.empresa_telefone), email: limpo(c.empresa_email),
			},
			ambientes,
			grupos,
		});
	} catch (erro) {
		console.error('Erro no relatório por ambiente/contato:', erro);
		res.status(500).json({ message: 'Erro ao montar o relatório por ambiente/contato.' });
	}
};

module.exports.ACOES = ACOES;
module.exports.registroDaRota = registroDaRota;
module.exports.ehPedido = ehPedido;
module.exports.nomeRegistro = nomeRegistro;
module.exports.mensagemPermissao = mensagemPermissao;
module.exports.conferirImpressao = conferirImpressao;
module.exports.permissaoImpressao = permissaoImpressao;
// Peças das rotas do registro reaproveitadas pelos anexos e pela atualização de custos e valores
module.exports.interno = { registroDaRota, ehPedido, nomeRegistro, consultaDo };
