const { QueryTypes } = require('sequelize');
const avaliacaoConfig = require('../../services/compras/avaliacao_fornecedor/config');
const notasAvaliacao = require('../../services/compras/avaliacao_fornecedor/notas');
const seloAvaliacao = require('../../services/compras/avaliacao_fornecedor/selo');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const regras = require('./orcamento_compra_regras');
const estoque = require('../../services/estoque/movimento');
const correio = require('../../services/compras/orcamento_compra_email');

/*
 * Prévia e "Mais ações" da listagem de Compras > Orçamentos (as do menu de contexto da consulta de orçamentos e
 * pedidos de compra do SAX desktop, VENDAS/ORCA_PED_COMPRA.pas), com as permissões e as regras do desktop:
 *
 *   GET    /orcamentos_compra/:id/resumo             027.01 / 028.01  prévia (fornecedor, valores, itens, parcelas, aprovação, observações, notas)
 *   GET    /orcamentos_compra/:id/observacoes        027.11 / 028.11  observações adicionais (observacao_compras)
 *   POST   /orcamentos_compra/:id/observacoes        027.12 / 028.12  inclui uma observação
 *   DELETE /orcamentos_compra/:id/observacoes/:obs   027.13 / 028.13  exclui uma observação
 *   GET    /orcamentos_compra/:id/dados              027.11 / 028.11  dados do orçamento/pedido (entrega e observações)
 *   PUT    /orcamentos_compra/:id/dados              027.14 / 028.14  grava os dados (e, pelo parâmetro, ajusta as parcelas)
 *   POST   /orcamentos_compra/:id/finalizar          027.08  orçamento aprovado (EA) vira pedido (AI ou AP)
 *   POST   /orcamentos_compra/:id/duplicar           027.09  novo orçamento em aberto com os itens e parcelas
 *   POST   /orcamentos_compra/:id/cancelar           027.16  motivo obrigatório; bloqueado com nota fiscal vinculada
 *   POST   /orcamentos_compra/:id/baixar             028.07  pedido AI/AP/FP vira baixado (BM)
 *   POST   /orcamentos_compra/:id/reabrir            028.08  pedido faturado/finalizado/baixado volta para AI/AP
 *   PUT    /orcamentos_compra/:id/status             027.03 / 028.14  status do orçamento + log de status (xlog.log_status)
 *   POST   /orcamentos_compra/:id/destacar           027.03 / 028.12  liga/desliga o destaque
 *   GET    /orcamentos_compra/:id/custos             698.01  custos lançados no pedido (custos_pedido_compra)
 *
 * Aprovar e reprovar já existem (orcamento_compra.js). Todos só enxergam os orçamentos das empresas liberadas e dos
 * fornecedores da lista do colaborador (404 para os demais). "Orçamento" = situação EA/RE; "pedido" = as demais.
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const PUB = () => `${P()}_publico`;
const consultar = (sql, replacements, transaction) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements, transaction) => db_principal.query(sql, { replacements, transaction });
const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round(n(v) * 100) / 100;
const pad2 = (x) => String(x).padStart(2, '0');

function agora() {
	const d = new Date();
	const data = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
	const hora = `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
	return { data, hora, dataHora: `${data} ${hora}` };
}
const dataBr = (d) => (/^\d{4}-\d{2}-\d{2}/.test(String(d || '')) && String(d) > '1900' ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const diasEntre = (inicio, fim) => Math.round((Date.parse(`${fim}T00:00:00Z`) - Date.parse(`${inicio}T00:00:00Z`)) / 86400000);
const somarDias = (iso, dias) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + dias); return d.toISOString().slice(0, 10); };

// As tabelas do desktop são latin1: troca a pontuação tipográfica comum e o que não couber vira "?"
const TROCAS_LATIN1 = { '—': '-', '–': '-', '‘': "'", '’': "'", '“': '"', '”': '"', '…': '...', '•': '-', ' ': ' ' };
const paraLatin1 = (t) => String(t ?? '').replace(/[^\x00-\xff]/gu, (c) => TROCAS_LATIN1[c] ?? '?');

const SITUACOES = {
	EA: 'Em aberto', AI: 'Aprovado', AP: 'Aprovado parcial', FP: 'Faturado parcial', FI: 'Finalizado',
	BM: 'Baixado', RE: 'Reprovado', CA: 'Cancelado',
};
const FRETES = { S: 'Sem frete', F: 'Por conta do destinatário (FOB)', C: 'Por conta do emitente (CIF)', T: 'Por conta de terceiros' };

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento';
const ORC = 'Compra &gt; 027 - Orçamentos';
const PED = 'Compra &gt; 028 - Pedidos';
const p = (codigo, nome, acao, grupo) => ({ codigo, nome, acao, grupo });
const PERMISSOES = {
	consultar: p('027.01', 'Consultar', 'consultar orçamentos de compra', ORC),
	alterar: p('027.03', 'Alterar', 'alterar orçamentos de compra', ORC),
	finalizar: p('027.08', 'Finalizar', 'finalizar orçamentos de compra', ORC),
	duplicar: p('027.09', 'Duplicar', 'duplicar orçamentos de compra', ORC),
	obsConsultar: p('027.11', 'Consultar observações', 'consultar as observações e os dados de orçamentos de compra', ORC),
	obsInserir: p('027.12', 'Inserir observações adicionais', 'incluir observações em orçamentos de compra', ORC),
	obsExcluir: p('027.13', 'Excluir observações adicionais', 'excluir observações de orçamentos de compra', ORC),
	dadosEditar: p('027.14', 'Editar observações', 'editar os dados de orçamentos de compra', ORC),
	cancelar: p('027.16', 'Cancelar', 'cancelar orçamentos e pedidos de compra', ORC),
	pedConsultar: p('028.01', 'Consultar', 'consultar pedidos de compra', PED),
	pedObsConsultar: p('028.11', 'Consultar dados do pedido', 'consultar as observações e os dados de pedidos de compra', PED),
	pedObsInserir: p('028.12', 'Inserir observações adicionais', 'incluir observações (e destacar) pedidos de compra', PED),
	pedObsExcluir: p('028.13', 'Excluir observações adicionais', 'excluir observações de pedidos de compra', PED),
	pedDadosEditar: p('028.14', 'Editar dados do pedido', 'editar os dados (e o status) de pedidos de compra', PED),
	baixar: p('028.07', 'Baixar', 'baixar pedidos de compra', PED),
	reabrir: p('028.08', 'Reabrir pedido', 'reabrir pedidos de compra', PED),
	custos: p('698.01', 'Acessar', 'consultar os custos do pedido de compra', 'Compra &gt; 698 - Custos Pedido de Compra'),
	notas: p('033.01', 'Consultar', 'consultar os faturamentos', 'Faturamento &gt; Consultas &gt; 033 - Faturamento - Consultas'),
};
const aviso = (x) => `Você não tem permissão para ${x.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${x.grupo} &gt; Marcar ${x.nome} (${x.codigo})</small>`;
const pode = (req, x) => helper.verificarPermissao(x.codigo, req.userId);
async function exigir(req, res, x) {
	if (await pode(req, x)) return true;
	res.status(403).json({ message: aviso(x) });
	return false;
}

const LOG = {
	tabela: 'cad_comp',
	entidade: 'Orçamento de compra',
	rotulos: {
		situacao: 'Situação', data_pedido: 'Data do pedido', data_cancelamento: 'Data do cancelamento', motivo: 'Motivo',
		data_recebimento: 'Previsão de entrega', hora_recebimento: 'Hora da entrega', info_entrega: 'Informações da entrega',
		observacoes: 'Observações', observacoes2: 'Observações internas', vencimentos: 'Vencimentos das parcelas', nota_atendimento: 'Nota de atendimento do fornecedor', classe_fornecedor: 'Compra de fornecedor classe C/D (avaliação)',
		status: 'Status', destacar: 'Destacado', separacao: 'Separação', observacao_adicional: 'Observação adicional',
		duplicado_de: 'Duplicado do orçamento',
	},
};
const NOMES_SEPARACAO = { N: 'Não separado', P: 'Separado em parte', I: 'Separado' };

/** Cabeçalho do orçamento visível ao usuário (empresas liberadas e lista de fornecedores); null se não existir. */
async function carregar(req, codigo, transaction = null) {
	if (!codigo) return null;
	const [c] = await consultar(`
		SELECT c.CODIGO codigo, c.FILIAL filial, c.FORNECEDOR fornecedor, c.SITUACAO situacao, c.SIT_SEPAR sit_separ, c.DESTACAR destacar, c.status status,
		       DATE_FORMAT(c.DATA_CADASTRO, '%Y-%m-%d') data_cadastro,
		       IF(c.DATA_PEDIDO > '1900-01-01', DATE_FORMAT(c.DATA_PEDIDO, '%Y-%m-%d'), NULL) data_pedido,
		       IF(c.DATA_RECEB > '1900-01-01', DATE_FORMAT(c.DATA_RECEB, '%Y-%m-%d'), NULL) data_recebimento,
		       IF(c.DATA_APROVACAO > '1900-01-01', DATE_FORMAT(c.DATA_APROVACAO, '%Y-%m-%d %H:%i:%s'), NULL) data_aprovacao,
		       IF(c.DATA_CANCELAMENTO > '1900-01-01', DATE_FORMAT(c.DATA_CANCELAMENTO, '%Y-%m-%d %H:%i:%s'), NULL) data_cancelamento,
		       TIME_FORMAT(c.HORA_RECEB, '%H:%i') hora_recebimento, TRIM(c.INFO_ENTREGA) info_entrega,
		       CONVERT(c.OBSERVACOES USING latin1) observacoes, CONVERT(c.OBSERVACOES2 USING latin1) observacoes2
		  FROM ${PRI()}.cad_comp c
		 WHERE c.CODIGO = :codigo${await regras.visibilidade(req, 'c')}${transaction ? ' FOR UPDATE' : ''}`, { codigo }, transaction);
	if (!c) return null;
	const limpar = (t) => String(t || '').replace(/\0/g, '').trim();
	return { ...c, observacoes: limpar(c.observacoes), observacoes2: limpar(c.observacoes2), pedido: regras.ehPedido(c.situacao, c.data_pedido) };
}

const codigoDaRota = (req) => Number(helper.verificarDecodificarPk(req.params.id)) || 0;
const naoEncontrado = (res) => res.status(404).json({ message: 'Orçamento de compra não encontrado.' });
const nomeTipo = (c) => (c.pedido ? 'pedido' : 'orçamento');

async function inserirObservacao(codigo, usuario, texto, transaction) {
	const t = agora();
	await executar(`INSERT INTO ${PRI()}.observacao_compras (ORCAMENTO_ID, USUARIO_ID, DATA_CADASTRO, HORA_CADASTRO, OBSERVACAO)
		VALUES (:codigo, :usuario, :data, :hora, :texto)`, { codigo, usuario, data: t.data, hora: t.hora, texto: paraLatin1(texto).slice(0, 600) }, transaction);
}

/** Selo da avaliação do fornecedor e, no orçamento, o que vai impedir a finalização (etapa 4). { ativa: false } desligada. */
async function avaliacaoDoResumo(req, base) {
	try {
		const r = await seloAvaliacao.regrasDaCompra({
			orcamento: base.codigo, fornecedor: base.fornecedor, justificativa: '',
			podeD: await helper.verificarPermissao('1029.05', req.userId), podeC: await helper.verificarPermissao('1029.06', req.userId),
		});
		if (!r.ativa) return { ativa: false };
		return { ativa: true, selo: r.selo, avisos: base.pedido ? [] : r.problemas.map((x) => x.mensagem) };
	} catch (e) {
		console.error('[orcamento_compra] avaliação do fornecedor no resumo:', e.message);
		return { ativa: false };
	}
}

/** E-mail ao comprador (parâmetros da empresa), sem segurar a resposta: a ação já foi gravada. */
function avisarCompradorPorEmail(req, codigo, evento, dados = {}) {
	consultar(`SELECT COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO)) nome FROM ${PUB()}.cad_vend WHERE CODIGO = :u`, { u: Number(req.userId) || 0 })
		.then(([u]) => correio.avisarComprador(codigo, evento, { quem: (u && u.nome) || '', ...dados }))
		.catch((e) => console.error(`[Compra ${codigo}] e-mail ao comprador:`, e.message));
}

/** Erros esperados das ações: { status, message } devolvidos ao front. */
class ErroAcao extends Error {
	constructor(status, message, extra = null) { super(message); this.status = status; this.extra = extra; }
}

function responder(res, erro, contexto) {
	if (erro instanceof ErroAcao) return res.status(erro.status).json({ message: erro.message, ...(erro.extra || {}) });
	console.error(`${contexto}:`, erro);
	if (!res.headersSent) res.status(500).json({ message: `Erro ao ${contexto.toLowerCase()}. Nada foi gravado.` });
	return null;
}

/* ---------- Tipo do registro ---------- */

/**
 * GET /orcamentos_compra/:id/tipo — se o registro é orçamento ou pedido (telas separadas no SAX Web, como as abas
 * do desktop): os links antigos (purchase_quotes/view/:id) abrem a tela certa. Basta 027.01 ou 028.01.
 */
module.exports.tipo = async function (req, res) {
	try {
		if (!(await pode(req, PERMISSOES.consultar)) && !(await pode(req, PERMISSOES.pedConsultar))) return void (await exigir(req, res, PERMISSOES.consultar));
		const c = await carregar(req, codigoDaRota(req));
		if (!c) return naoEncontrado(res);
		res.json({ codigo: c.codigo, situacao: c.situacao, tipo: c.pedido ? 'pedido' : 'orcamento' });
	} catch (erro) {
		responder(res, erro, 'Consultar o tipo do registro');
	}
};

/* ---------- Prévia ---------- */

/** GET /orcamentos_compra/:id/resumo — dados da prévia da listagem. */
module.exports.resumo = async function (req, res) {
	try {
		// Orçamento exige 027.01 e pedido 028.01 (telas separadas, como no desktop)
		if (!(await pode(req, PERMISSOES.consultar)) && !(await pode(req, PERMISSOES.pedConsultar))) return void (await exigir(req, res, PERMISSOES.consultar));
		const codigo = codigoDaRota(req);
		const base = await carregar(req, codigo);
		if (!base) return naoEncontrado(res);
		if (!(await exigir(req, res, base.pedido ? PERMISSOES.pedConsultar : PERMISSOES.consultar))) return;

		const [c] = await consultar(`
			SELECT COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ) empresa,
			       c.TOTAL_PRODUTOS total_produtos, c.TOTAL_SERVICOS total_servicos, c.DESC_PROD desconto_produtos, c.DESC_SERV desconto_servicos,
			       c.VALOR_FRETE frete, c.OUTRAS_DESPESAS outras_despesas, c.TOTAL_IPI ipi, c.TOTAL_ICMS_ST icms_st, c.TOTAL_GERAL total_geral,
			       c.FRETE tipo_frete, TRIM(c.CONTATO) contato, NULLIF(TRIM(c.NUMERO_PEDIDO_FORNECEDOR), '') numero_pedido_fornecedor,
			       IF(f.NOME_FANTASIA REGEXP '[0-9A-Za-zÀ-ú]', TRIM(f.NOME_FANTASIA), TRIM(f.RAZAO_SOCIAL)) fornecedor_nome, TRIM(f.RAZAO_SOCIAL) fornecedor_razao_social,
			       TRIM(f.CNPJ) fornecedor_documento, TRIM(f.CIDADE) fornecedor_cidade, TRIM(f.ESTADO) fornecedor_uf,
			       TRIM(f.TELEFONE) fornecedor_telefone, TRIM(f.CELULAR) fornecedor_celular, TRIM(f.EMAIL) fornecedor_email,
			       COALESCE(f.PRAZO_PREVISAO_ENTREGA_DIAS, 0) fornecedor_prazo_entrega,
			       c.COMPRADOR comprador_codigo, COALESCE(NULLIF(TRIM(v.NOME), ''), v.APELIDO) comprador_nome,
			       c.SOLICITANTE solicitante_codigo, COALESCE(NULLIF(TRIM(s.NOME), ''), s.APELIDO) solicitante_nome,
			       COALESCE(NULLIF(TRIM(a.NOME), ''), a.APELIDO) aprovador_nome, fp.DESCRICAO forma_pagamento,
			       st.DESCRICAO status_nome, st.COR status_cor, c.RETRABALHO_ID retrabalho
			  FROM ${PRI()}.cad_comp c
			  LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = c.FILIAL
			  LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = c.FORNECEDOR
			  LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = c.COMPRADOR
			  LEFT JOIN ${PUB()}.cad_vend s ON s.CODIGO = c.SOLICITANTE AND c.SOLICITANTE > 0
			  LEFT JOIN ${PUB()}.cad_vend a ON a.CODIGO = c.USUARIO_APROVACAO_ID AND c.USUARIO_APROVACAO_ID > 0
			  LEFT JOIN ${PUB()}.cad_fpgt fp ON fp.CODIGO = c.FORMA_PAGAMENTO AND c.FORMA_PAGAMENTO > 0
			  LEFT JOIN ${PUB()}.cad_status st ON st.CODIGO = c.status
			 WHERE c.CODIGO = :codigo`, { codigo });

		const [itens, [contagem], parcelas, [anexados]] = await Promise.all([
			consultar(`
				SELECT p.SEQUENCIA sequencia, p.PRODUTO produto, TRIM(d.DESCRICAO) descricao, TRIM(p.UNIDADE) unidade, p.QUANTIDADE quantidade,
				       p.UNITARIO unitario, p.DESCONTO desconto, p.QTDE_FATURADA faturada, p.APROVADO aprovado
				  FROM ${PRI()}.pro_comp p LEFT JOIN ${PUB()}.cad_prod d ON d.CODIGO = p.PRODUTO
				 WHERE p.ORDEM = :codigo ORDER BY (p.QUANTIDADE * p.UNITARIO - p.DESCONTO) DESC, p.SEQUENCIA LIMIT 5`, { codigo }),
			consultar(`SELECT (SELECT COUNT(*) FROM ${PRI()}.pro_comp WHERE ORDEM = :codigo) produtos, (SELECT COUNT(*) FROM ${PRI()}.ser_comp WHERE ORDEM = :codigo) servicos`, { codigo }),
			consultar(`SELECT PARCELA parcela, DATE_FORMAT(VENCIMENTO, '%Y-%m-%d') vencimento, VALOR valor FROM ${PRI()}.par_comp WHERE ORDEM = :codigo ORDER BY PARCELA LIMIT 24`, { codigo }),
			consultar(`SELECT COUNT(*) total FROM ${PRI()}.anexo_pedido_compra WHERE PEDIDO_ID = :codigo`, { codigo }),
		]);

		const permObs = base.pedido ? PERMISSOES.pedObsConsultar : PERMISSOES.obsConsultar;
		let observacoes;
		if (!(await pode(req, permObs))) {
			observacoes = { bloqueado: true, mensagem: aviso(permObs) };
		} else {
			const [linhas, [tot]] = await Promise.all([
				consultar(`SELECT o.OBSERVACAO texto, DATE_FORMAT(o.DATA_CADASTRO, '%Y-%m-%d') data, TIME_FORMAT(o.HORA_CADASTRO, '%H:%i') hora,
					COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) usuario
					FROM ${PRI()}.observacao_compras o LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = o.USUARIO_ID
					WHERE o.ORCAMENTO_ID = :codigo ORDER BY o.DATA_CADASTRO DESC, o.HORA_CADASTRO DESC, o.ID DESC LIMIT 3`, { codigo }),
				consultar(`SELECT COUNT(*) total FROM ${PRI()}.observacao_compras WHERE ORCAMENTO_ID = :codigo`, { codigo }),
			]);
			observacoes = { total: n(tot.total), recentes: linhas };
		}

		let notas;
		if (!(await pode(req, PERMISSOES.notas))) {
			notas = { bloqueado: true, mensagem: aviso(PERMISSOES.notas) };
		} else {
			const linhas = await consultar(`
				SELECT nf.CODIGO codigo, nf.NUMERO_NF numero, DATE_FORMAT(nf.DATA_EMISSAO, '%Y-%m-%d') data, nf.TOTAL_NF valor, nf.CANCELADA cancelada
				  FROM ${PRI()}.pedidos_nf pn JOIN ${PRI()}.cad_nf nf ON nf.CODIGO = pn.NF
				 WHERE pn.COMP_VEND = 'C' AND pn.PEDIDO = :codigo ORDER BY nf.DATA_EMISSAO DESC, nf.CODIGO DESC LIMIT 10`, { codigo });
			notas = { lista: linhas.map((l) => ({ codigo: l.codigo, numero: String(l.numero ?? ''), data: l.data > '1900' ? l.data : null, valor: r2(l.valor), cancelada: l.cancelada === 'S' })) };
		}

		const [rateado] = await consultar(`SELECT COUNT(*) linhas FROM ${P()}_financeiro.ct_rateio
			WHERE ORDEM_COMPRA_ID = :codigo AND PAGAR_ID = 0 AND RECEBER_ID = 0 AND FATURA_ID = 0`, { codigo });
		const params = await regras.parametros(base.filial);
		res.json({
			codigo: base.codigo, situacao: base.situacao, situacao_nome: SITUACOES[base.situacao] || base.situacao, tipo: base.pedido ? 'pedido' : 'orcamento',
			destacar: base.destacar === 'S', sit_separ: base.sit_separ || 'N', separacao: NOMES_SEPARACAO[base.sit_separ] || '',
			filial: base.filial, empresa: c.empresa || '',
			status: base.status ? { codigo: base.status, nome: c.status_nome || '', cor: c.status_cor } : null,
			fornecedor: {
				codigo: base.fornecedor, nome: c.fornecedor_nome || '', razao_social: c.fornecedor_razao_social || '', documento: c.fornecedor_documento || '',
				cidade: c.fornecedor_cidade || '', uf: c.fornecedor_uf || '', telefone: c.fornecedor_telefone || '', celular: c.fornecedor_celular || '',
				email: c.fornecedor_email || '', prazo_entrega: n(c.fornecedor_prazo_entrega),
			},
			comprador: c.comprador_codigo ? { codigo: c.comprador_codigo, nome: c.comprador_nome || '' } : null,
			solicitante: c.solicitante_codigo ? { codigo: c.solicitante_codigo, nome: c.solicitante_nome || '' } : null,
			retrabalho: n(c.retrabalho) ? await require('../../services/ppcp/retrabalho_vinculos').resumo(c.retrabalho) : null,
			contato: c.contato || '', numero_pedido_fornecedor: c.numero_pedido_fornecedor || '',
			data_cadastro: base.data_cadastro, data_pedido: base.data_pedido, data_cancelamento: base.data_cancelamento,
			entrega: { data: base.data_recebimento, hora: base.hora_recebimento && base.hora_recebimento !== '00:00' ? base.hora_recebimento : '', info: base.info_entrega || '' },
			aprovacao: base.data_aprovacao ? { data: base.data_aprovacao, usuario: c.aprovador_nome || '' } : null,
			valores: {
				produtos: r2(c.total_produtos), servicos: r2(c.total_servicos), descontos: r2(n(c.desconto_produtos) + n(c.desconto_servicos)),
				frete: r2(c.frete), outras_despesas: r2(c.outras_despesas), ipi: r2(c.ipi), icms_st: r2(c.icms_st), total: r2(c.total_geral),
				tipo_frete: FRETES[c.tipo_frete] || '',
			},
			forma_pagamento: c.forma_pagamento || '',
			rateado: n(rateado.linhas) > 0,
			itens: itens.map((i) => ({
				sequencia: i.sequencia, produto: i.produto, descricao: i.descricao || `Produto ${i.produto}`, unidade: i.unidade || '',
				quantidade: n(i.quantidade), unitario: Math.round(n(i.unitario) * 10000) / 10000, total: r2(n(i.quantidade) * n(i.unitario) - n(i.desconto)),
				faturada: n(i.faturada), reprovado: i.aprovado === 'R',
			})),
			total_itens: n(contagem.produtos), total_servicos: n(contagem.servicos),
			parcelas: parcelas.map((x) => ({ parcela: x.parcela, vencimento: x.vencimento, valor: r2(x.valor) })),
			observacoes, notas, anexos: n(anexados && anexados.total),
			observacoes_texto: base.observacoes.slice(0, 600),
			regras: { data_parcelas: params.data_parcelas },
			avaliacao_fornecedor: await avaliacaoDoResumo(req, base),
		});
	} catch (erro) {
		console.error('Resumo do orçamento de compra:', erro);
		res.status(500).json({ message: 'Erro ao montar o resumo do orçamento de compra.' });
	}
};

/* ---------- Observações adicionais (observacao_compras) ---------- */

module.exports.observacoes = async function (req, res) {
	try {
		const c = await carregar(req, codigoDaRota(req));
		if (!c) return naoEncontrado(res);
		if (!(await exigir(req, res, c.pedido ? PERMISSOES.pedObsConsultar : PERMISSOES.obsConsultar))) return;
		const linhas = await consultar(`
			SELECT o.ID id, o.OBSERVACAO texto, DATE_FORMAT(o.DATA_CADASTRO, '%Y-%m-%d') data, TIME_FORMAT(o.HORA_CADASTRO, '%H:%i') hora,
			       o.USUARIO_ID usuario_codigo, COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) usuario
			  FROM ${PRI()}.observacao_compras o LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = o.USUARIO_ID
			 WHERE o.ORCAMENTO_ID = :codigo ORDER BY o.DATA_CADASTRO DESC, o.HORA_CADASTRO DESC, o.ID DESC`, { codigo: c.codigo });
		res.json({ total: linhas.length, data: linhas, tipo: c.pedido ? 'pedido' : 'orcamento' });
	} catch (erro) {
		console.error('Observações do orçamento de compra:', erro);
		res.status(500).json({ message: 'Erro ao consultar as observações.' });
	}
};

module.exports.incluirObservacao = async function (req, res) {
	try {
		const c = await carregar(req, codigoDaRota(req));
		if (!c) return naoEncontrado(res);
		if (!(await exigir(req, res, c.pedido ? PERMISSOES.pedObsInserir : PERMISSOES.obsInserir))) return;
		const texto = paraLatin1((req.body && req.body.texto) || '').trim();
		if (!texto) return res.status(422).json({ message: 'Escreva a observação.', erros: ['Escreva a observação.'] });
		if (texto.length > 600) return res.status(422).json({ message: 'A observação deve ter até 600 caracteres.', erros: ['A observação deve ter até 600 caracteres.'] });
		await inserirObservacao(c.codigo, Number(req.userId) || 0, texto);
		await auditoria.registrar(req, { ...LOG, registroId: c.codigo, acao: 'A', antes: { observacao_adicional: '' }, depois: { observacao_adicional: texto }, descricao: `nº ${c.codigo}: observação incluída` });
		res.status(201).json({ message: 'Observação incluída.' });
	} catch (erro) {
		responder(res, erro, 'Incluir a observação');
	}
};

module.exports.excluirObservacao = async function (req, res) {
	try {
		const c = await carregar(req, codigoDaRota(req));
		if (!c) return naoEncontrado(res);
		if (!(await exigir(req, res, c.pedido ? PERMISSOES.pedObsExcluir : PERMISSOES.obsExcluir))) return;
		const id = parseInt(req.params.obs, 10) || 0;
		const [o] = await consultar(`SELECT ID id, OBSERVACAO texto FROM ${PRI()}.observacao_compras WHERE ID = :id AND ORCAMENTO_ID = :codigo`, { id, codigo: c.codigo });
		if (!o) return res.status(404).json({ message: 'Observação não encontrada.' });
		await executar(`DELETE FROM ${PRI()}.observacao_compras WHERE ID = :id`, { id });
		await auditoria.registrar(req, { ...LOG, registroId: c.codigo, acao: 'A', antes: { observacao_adicional: o.texto }, depois: { observacao_adicional: '' }, descricao: `nº ${c.codigo}: observação excluída` });
		res.json({ message: 'Observação excluída.' });
	} catch (erro) {
		responder(res, erro, 'Excluir a observação');
	}
};

/* ---------- Dados do orçamento/pedido (Form_ObsCompras) ---------- */

module.exports.dados = async function (req, res) {
	try {
		const c = await carregar(req, codigoDaRota(req));
		if (!c) return naoEncontrado(res);
		if (!(await exigir(req, res, c.pedido ? PERMISSOES.pedObsConsultar : PERMISSOES.obsConsultar))) return;
		const params = await regras.parametros(c.filial);
		res.json({
			codigo: c.codigo, tipo: c.pedido ? 'pedido' : 'orcamento', situacao: c.situacao,
			data_recebimento: c.data_recebimento, hora_recebimento: c.hora_recebimento && c.hora_recebimento !== '00:00' ? c.hora_recebimento : '',
			info_entrega: c.info_entrega || '', observacoes: c.observacoes, observacoes2: c.observacoes2,
			regras: { data_parcelas: params.data_parcelas },
		});
	} catch (erro) {
		console.error('Dados do orçamento de compra:', erro);
		res.status(500).json({ message: 'Erro ao consultar os dados do orçamento.' });
	}
};

module.exports.gravarDados = async function (req, res) {
	try {
		const codigo = codigoDaRota(req);
		const previa = await carregar(req, codigo);
		if (!previa) return naoEncontrado(res);
		if (!(await exigir(req, res, previa.pedido ? PERMISSOES.pedDadosEditar : PERMISSOES.dadosEditar))) return;
		const b = req.body || {};
		const erros = [];
		const data = String(b.data_recebimento || '').trim();
		if (data && !/^\d{4}-\d{2}-\d{2}$/.test(data)) erros.push('Previsão de entrega: data inválida.');
		const hora = String(b.hora_recebimento || '').trim();
		if (hora && !/^([01]\d|2[0-3]):[0-5]\d$/.test(hora)) erros.push('Hora da entrega: use o formato 00:00.');
		const info = paraLatin1(b.info_entrega).trim();
		if (info.length > 40) erros.push('Informações da entrega: até 40 caracteres.');
		const obs = paraLatin1(b.observacoes).trim();
		const obs2 = paraLatin1(b.observacoes2).trim();
		if (obs.length > 5000 || obs2.length > 5000) erros.push('Observações: até 5.000 caracteres em cada campo.');
		if (previa.pedido && !erros.length) {
			const semPrevisao = await problemaPrevisao(data, previa.data_pedido);
			if (semPrevisao) erros.push(semPrevisao);
		}
		if (erros.length) return res.status(422).json({ message: erros.join('<br>'), erros });

		const params = await regras.parametros(previa.filial);
		let antes = null;
		let deslocamento = 0;
		await db_principal.transaction(async (t) => {
			const c = await carregar(req, codigo, t);
			if (!c) throw new ErroAcao(404, 'Orçamento de compra não encontrado.');
			antes = c;
			await executar(`UPDATE ${PRI()}.cad_comp SET DATA_RECEB = :data, HORA_RECEB = :hora, INFO_ENTREGA = :info, OBSERVACOES = :obs, OBSERVACOES2 = :obs2 WHERE CODIGO = :codigo`, {
				data: data || '0000-00-00', hora: hora ? `${hora}:00` : '00:00:00', info, obs: Buffer.from(obs, 'latin1'), obs2: Buffer.from(obs2, 'latin1'), codigo,
			}, t);
			// Parâmetro DATA_PARCELAS_PEDIDO_COMPRA = previsão de entrega: os vencimentos acompanham a mudança da data (se o usuário pedir)
			if (params.data_parcelas === 'DATA_PREVISAO_ENTREGA' && b.atualizar_parcelas && data && c.data_recebimento && data !== c.data_recebimento) {
				deslocamento = diasEntre(c.data_recebimento, data);
				await executar(`UPDATE ${PRI()}.par_comp SET VENCIMENTO = DATE_ADD(VENCIMENTO, INTERVAL :dias DAY) WHERE ORDEM = :codigo`, { dias: deslocamento, codigo }, t);
			}
		});
		const formato = (x) => ({
			data_recebimento: dataBr(x.data_recebimento), hora_recebimento: x.hora_recebimento && x.hora_recebimento !== '00:00' ? x.hora_recebimento : '',
			info_entrega: x.info_entrega || '', observacoes: x.observacoes || '', observacoes2: x.observacoes2 || '',
		});
		await auditoria.registrar(req, {
			...LOG, registroId: codigo, acao: 'A', antes: formato(antes),
			depois: { ...formato({ data_recebimento: data, hora_recebimento: hora, info_entrega: info, observacoes: obs, observacoes2: obs2 }), ...(deslocamento ? { vencimentos: `${deslocamento > 0 ? '+' : ''}${deslocamento} dia(s) pela previsão de entrega` } : {}) },
			descricao: `nº ${codigo}: dados do ${nomeTipo(previa)} alterados`,
		});
		res.json({ message: `Dados do ${nomeTipo(previa)} ${codigo} gravados.${deslocamento ? ` Vencimentos das parcelas ajustados em ${deslocamento} dia(s).` : ''}` });
	} catch (erro) {
		responder(res, erro, 'Gravar os dados do orçamento');
	}
};

/* ---------- Finalizar, baixar e reabrir ---------- */

/** Situação do pedido: AP se algum produto ou serviço foi reprovado (APROVADO = 'R'), senão AI. */
async function situacaoAprovada(codigo, t) {
	const [r] = await consultar(`SELECT (SELECT COUNT(*) FROM ${PRI()}.pro_comp WHERE ORDEM = :codigo AND APROVADO = 'R')
		+ (SELECT COUNT(*) FROM ${PRI()}.ser_comp WHERE ORDEM = :codigo AND APROVADO = 'R') reprovados`, { codigo }, t);
	return n(r.reprovados) > 0 ? 'AP' : 'AI';
}

/**
 * Separação automática (empresa > SEPAR_AUTO_COMPRA): produtos sem controle de lote/série já nascem separados;
 * SIT_SEPAR = I (todos), P (parte) ou N (nenhum). Sem o parâmetro, N (ou I sem produtos), como o desktop. Itens
 * reprovados nunca são separados (o desktop os separava ao finalizar; decisão 9 de 13/11/2026).
 */
async function separacao(codigo, separarAuto, t) {
	if (!separarAuto) {
		const [r] = await consultar(`SELECT COUNT(*) qtd FROM ${PRI()}.pro_comp WHERE ORDEM = :codigo`, { codigo }, t);
		return n(r.qtd) ? 'N' : 'I';
	}
	const filtroAprovado = " AND PO.APROVADO NOT IN ('R')";
	const semLote = await consultar(`SELECT PO.SEQUENCIA seq FROM ${PRI()}.pro_comp PO LEFT JOIN ${PUB()}.cad_prod P ON P.CODIGO = PO.PRODUTO
		WHERE P.CONTR_LOTE_SERIE <> 'S' AND PO.ORDEM = :codigo${filtroAprovado}`, { codigo }, t);
	if (semLote.length) {
		await executar(`UPDATE ${PRI()}.pro_comp SET QTDE_SEPARADA = QUANTIDADE WHERE ORDEM = :codigo AND SEQUENCIA IN (:seqs)`, { codigo, seqs: semLote.map((s) => s.seq) }, t);
	}
	const [tot] = await consultar(`SELECT COUNT(*) qtd FROM ${PRI()}.pro_comp PO WHERE PO.ORDEM = :codigo AND PO.APROVADO NOT IN ('R')`, { codigo }, t);
	if (semLote.length === n(tot.qtd)) return 'I';
	return semLote.length <= 0 ? 'N' : 'P';
}

/**
 * Previsão de entrega obrigatória (parâmetro do sistema da avaliação de fornecedores, decisão 4 de 13/11/2026): com a
 * avaliação ligada e o parâmetro em "Sim", o pedido precisa de previsão posterior ao dia do pedido. Devolve a mensagem
 * do problema ou ''.
 */
async function problemaPrevisao(previsao, dataPedido) {
	const par = await avaliacaoConfig.parametros().catch(() => null);
	if (!par || !par.ativa || !par.previsaoObrigatoria) return '';
	const p = String(previsao || '').slice(0, 10);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(p) || p <= '1900-01-01') return 'Informe a previsão de entrega do pedido (obrigatória pelo parâmetro "Previsão de entrega obrigatória no pedido de compra").';
	if (dataPedido && p <= String(dataPedido).slice(0, 10)) return 'A previsão de entrega precisa ser depois do dia do pedido (obrigatória pelo parâmetro "Previsão de entrega obrigatória no pedido de compra"), para a nota de prazo do fornecedor ser justa.';
	return '';
}

/**
 * POST /orcamentos_compra/:id/finalizar — { recalcular_vencimentos, atualizar_data_pedido, atualizar_previsao }
 * Só orçamento aprovado (EA com data de aprovação). Situação AP/AI, data do pedido e separação, como o desktop.
 */
module.exports.finalizar = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSOES.finalizar))) return;
		const codigo = codigoDaRota(req);
		const b = req.body || {};
		// Nota de atendimento do fornecedor (avaliação de fornecedores, decisão 8): obrigatória pelo parâmetro
		let notaAtendimento = null;
		try {
			notaAtendimento = await notasAvaliacao.conferir('A', b.nota_atendimento);
		} catch (e) {
			if (e.status === 422) return res.status(422).json({ message: e.message, campo: e.campo || 'nota_atendimento' });
			throw e;
		}
		const hoje = agora().data;
		let antes = null;
		let depois = null;
		let avaliacaoCompra = null;
		await db_principal.transaction(async (t) => {
			const c = await carregar(req, codigo, t);
			if (!c) throw new ErroAcao(404, 'Orçamento de compra não encontrado.');
			if (c.situacao !== 'EA' || !c.data_aprovacao) throw new ErroAcao(409, 'Não é possível Finalizar um Orçamento Não Aprovado!');
			antes = c;
			const params = await regras.parametros(c.filial);
			let deslocamento = 0;
			// Cadastro em outro dia: os vencimentos podem andar a diferença até hoje
			const diferenca = c.data_cadastro ? diasEntre(c.data_cadastro, hoje) : 0;
			if (diferenca > 0 && b.recalcular_vencimentos) {
				deslocamento = diferenca;
				await executar(`UPDATE ${PRI()}.par_comp SET VENCIMENTO = DATE_ADD(VENCIMENTO, INTERVAL :dias DAY) WHERE ORDEM = :codigo`, { dias: diferenca, codigo }, t);
			}
			const dataPedido = c.data_pedido && b.atualizar_data_pedido === false ? c.data_pedido : hoje;
			const sitSepar = await separacao(codigo, params.separar_automatico, t);
			const situacao = await situacaoAprovada(codigo, t);
			let previsao = c.data_recebimento;
			if (c.data_cadastro !== hoje && b.atualizar_previsao) {
				const [f] = await consultar(`SELECT COALESCE(PRAZO_PREVISAO_ENTREGA_DIAS, 0) prazo FROM ${PUB()}.cad_forn WHERE CODIGO = :f`, { f: c.fornecedor }, t);
				if (f && n(f.prazo) > 0) previsao = somarDias(hoje, n(f.prazo));
			}
			// Regras da avaliação de fornecedores (etapa 4): homologação por categoria e classes C/D pelos parâmetros
			const regrasCompra = await seloAvaliacao.regrasDaCompra({
				orcamento: codigo, fornecedor: c.fornecedor, justificativa: b.justificativa_classe_d,
				podeD: await helper.verificarPermissao('1029.05', req.userId), podeC: await helper.verificarPermissao('1029.06', req.userId),
			}, t);
			if (regrasCompra.problemas.length) {
				const caminho = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Compra &gt; 1029 - Avaliação de fornecedores';
				const comPermissao = regrasCompra.problemas.filter((x) => x.permissao);
				const html = regrasCompra.problemas.map((x) => x.mensagem).join('<br>');
				if (comPermissao.length) {
					throw new ErroAcao(403, `${html}<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${comPermissao.map((x) => `${caminho} &gt; Marcar ${x.permissao === '1029.05' ? 'Comprar de fornecedor classe D' : 'Aprovar compra de fornecedor classe C'} (${x.permissao})`).join('<br>')}</small>`);
				}
				const soJustificativa = regrasCompra.problemas.every((x) => x.exige_justificativa);
				throw new ErroAcao(soJustificativa ? 422 : 409, html, soJustificativa ? { campo: 'justificativa_classe_d', classe: 'D' } : null);
			}
			avaliacaoCompra = regrasCompra.ativa ? regrasCompra.selo : null;
			const semPrevisao = await problemaPrevisao(previsao, dataPedido);
			if (semPrevisao) throw new ErroAcao(422, `${semPrevisao} Ajuste em "Dados do orçamento" e finalize de novo.`);
			await executar(`UPDATE ${PRI()}.cad_comp SET SITUACAO = :situacao, DATA_PEDIDO = :dataPedido, SIT_SEPAR = :sitSepar${previsao !== c.data_recebimento ? ', DATA_RECEB = :previsao' : ''} WHERE CODIGO = :codigo`,
				{ situacao, dataPedido, sitSepar, previsao, codigo }, t);
			depois = { situacao, dataPedido, sitSepar, previsao, deslocamento };
			if (notaAtendimento) await notasAvaliacao.gravar({ fornecedor: c.fornecedor, pedido: codigo, tipo: 'A', ...notaAtendimento, usuario: req.userId }, t);
		});
		await auditoria.registrar(req, {
			...LOG, registroId: codigo, acao: 'A',
			antes: { situacao: SITUACOES[antes.situacao], data_pedido: dataBr(antes.data_pedido), separacao: NOMES_SEPARACAO[antes.sit_separ] || '', data_recebimento: dataBr(antes.data_recebimento) },
			depois: {
				situacao: SITUACOES[depois.situacao], data_pedido: dataBr(depois.dataPedido), separacao: NOMES_SEPARACAO[depois.sitSepar] || '', data_recebimento: dataBr(depois.previsao),
				...(depois.deslocamento ? { vencimentos: `+${depois.deslocamento} dia(s) até a data do pedido` } : {}),
				...(notaAtendimento ? { nota_atendimento: `${notaAtendimento.nota} - ${notasAvaliacao.ESCALA[notaAtendimento.nota]}${notaAtendimento.observacao ? ` (${notaAtendimento.observacao})` : ''}` } : {}),
				...(avaliacaoCompra && ['C', 'D'].includes(avaliacaoCompra.classe) ? { classe_fornecedor: `${avaliacaoCompra.classe} (IQF ${avaliacaoCompra.iqf ?? '—'})${avaliacaoCompra.classe === 'D' && b.justificativa_classe_d ? `: ${String(b.justificativa_classe_d).trim().slice(0, 300)}` : ''}` } : {}),
			},
			descricao: `nº ${codigo} finalizado (orçamento virou pedido)`,
		});
		if (notaAtendimento) notasAvaliacao.recalcularDepois(antes.fornecedor, null);
		avisarCompradorPorEmail(req, codigo, 'finalizado');
		res.json({ message: `Orçamento ${codigo} finalizado: agora é um pedido (${SITUACOES[depois.situacao].toLowerCase()}).`, situacao: depois.situacao });
	} catch (erro) {
		responder(res, erro, 'Finalizar o orçamento');
	}
};

/** POST /orcamentos_compra/:id/baixar — pedido AI/AP/FP vira BM; a separação e os lotes/séries do pedido são desfeitos. */
module.exports.baixar = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSOES.baixar))) return;
		const codigo = codigoDaRota(req);
		let antes = null;
		await db_principal.transaction(async (t) => {
			const c = await carregar(req, codigo, t);
			if (!c) throw new ErroAcao(404, 'Orçamento de compra não encontrado.');
			if (!['AI', 'AP', 'FP'].includes(c.situacao)) {
				throw new ErroAcao(409, `Só pedidos aprovados ou faturados em parte podem ser baixados (situação atual: ${SITUACOES[c.situacao] || c.situacao}).`);
			}
			antes = c;
			await executar(`UPDATE ${PRI()}.cad_comp SET SITUACAO = 'BM', SIT_SEPAR = 'N' WHERE CODIGO = :codigo`, { codigo }, t);
			// A quantidade separada (conferência do recebimento) dos itens zera junto (o desktop a deixava; decisão 10 de 13/11/2026)
			await executar(`UPDATE ${PRI()}.pro_comp SET QTDE_SEPARADA = 0 WHERE ORDEM = :codigo AND QTDE_SEPARADA <> 0`, { codigo }, t);
			// Lotes/séries do pedido sem movimento e sem estoque nos setores saem do cadastro e a separação de lotes é
			// apagada, como no desktop (Baixar1Click), pela rotina de lotes (services/estoque/lotes.js::lotesPedidoCompra)
			await estoque.lotesPedidoCompra({ ordem: codigo, acao: 'baixar' }, { transaction: t, req });
			await inserirObservacao(codigo, Number(req.userId) || 0, 'PEDIDO DE COMPRA BAIXADO MANUALMENTE pelo MaestriaTech', t);
		});
		await auditoria.registrar(req, {
			...LOG, registroId: codigo, acao: 'A',
			antes: { situacao: SITUACOES[antes.situacao], separacao: NOMES_SEPARACAO[antes.sit_separ] || '' },
			depois: { situacao: SITUACOES.BM, separacao: NOMES_SEPARACAO.N },
			descricao: `pedido nº ${codigo} baixado manualmente`,
		});
		res.json({ message: `Pedido ${codigo} baixado.`, situacao: 'BM' });
	} catch (erro) {
		responder(res, erro, 'Baixar o pedido');
	}
};

/**
 * POST /orcamentos_compra/:id/reabrir — pedido faturado (FP/FI) ou baixado (BM) volta para AI/AP: zera as quantidades
 * movimentadas/faturadas e desfaz o vínculo dos itens com os faturamentos (itens_ped_fatur), como o desktop.
 */
module.exports.reabrir = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSOES.reabrir))) return;
		const codigo = codigoDaRota(req);
		let antes = null;
		let depois = null;
		await db_principal.transaction(async (t) => {
			const c = await carregar(req, codigo, t);
			if (!c) throw new ErroAcao(404, 'Orçamento de compra não encontrado.');
			if (!['FP', 'FI', 'BM'].includes(c.situacao)) {
				throw new ErroAcao(409, `Só pedidos faturados, finalizados ou baixados podem ser reabertos (situação atual: ${SITUACOES[c.situacao] || c.situacao}).`);
			}
			antes = c;
			const params = await regras.parametros(c.filial);
			await executar(`UPDATE ${PRI()}.pro_comp SET QTDE_MOV = 0, QTDE_FATURADA = 0 WHERE ORDEM = :codigo`, { codigo }, t);
			// Lotes do pedido (lotes_series_comp e lotes_series_ped_fatur), como ReabrirPedidos1Click do desktop
			await estoque.lotesPedidoCompra({ ordem: codigo, acao: 'reabrir' }, { transaction: t, req });
			await executar(`UPDATE ${PRI()}.ser_comp SET QTDE_MOV = 0, QTDE_FATURADA = 0 WHERE ORDEM = :codigo`, { codigo }, t);
			await executar(`DELETE FROM ${PRI()}.itens_ped_fatur WHERE COMP_VEND = 'C' AND PEDIDO = :codigo`, { codigo }, t);
			const situacao = await situacaoAprovada(codigo, t);
			const sitSepar = await separacao(codigo, params.separar_automatico, t);
			await executar(`UPDATE ${PRI()}.cad_comp SET SITUACAO = :situacao, SIT_SEPAR = :sitSepar WHERE CODIGO = :codigo`, { situacao, sitSepar, codigo }, t);
			await inserirObservacao(codigo, Number(req.userId) || 0, 'PEDIDO DE COMPRA REABERTO pelo MaestriaTech', t);
			depois = { situacao, sitSepar };
		});
		await auditoria.registrar(req, {
			...LOG, registroId: codigo, acao: 'A',
			antes: { situacao: SITUACOES[antes.situacao], separacao: NOMES_SEPARACAO[antes.sit_separ] || '' },
			depois: { situacao: SITUACOES[depois.situacao], separacao: NOMES_SEPARACAO[depois.sitSepar] || '' },
			descricao: `pedido nº ${codigo} reaberto`,
		});
		res.json({ message: `Pedido ${codigo} reaberto (${SITUACOES[depois.situacao].toLowerCase()}).`, situacao: depois.situacao });
	} catch (erro) {
		responder(res, erro, 'Reabrir o pedido');
	}
};

/* ---------- Cancelar ---------- */

/** POST /orcamentos_compra/:id/cancelar — { motivo } obrigatório; bloqueado se houver nota fiscal não cancelada vinculada. */
module.exports.cancelar = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSOES.cancelar))) return;
		const codigo = codigoDaRota(req);
		const motivo = paraLatin1((req.body && req.body.motivo) || '').trim();
		if (!motivo) return res.status(422).json({ message: 'Informe o motivo do cancelamento.', erros: ['Informe o motivo do cancelamento.'] });
		if (motivo.length > 500) return res.status(422).json({ message: 'O motivo deve ter até 500 caracteres.', erros: ['O motivo deve ter até 500 caracteres.'] });
		const quando = agora();
		let antes = null;
		let devolvidas = [];
		await db_principal.transaction(async (t) => {
			const c = await carregar(req, codigo, t);
			if (!c) throw new ErroAcao(404, 'Orçamento de compra não encontrado.');
			if (c.situacao === 'CA') throw new ErroAcao(409, `Este ${nomeTipo(c)} já está cancelado. Favor verificar!`);
			const [nota] = await consultar(`SELECT nf.CODIGO codigo, nf.NUMERO_NF numero, DATE_FORMAT(nf.DATA_EMISSAO, '%d/%m/%Y') data
				FROM ${PRI()}.pedidos_nf pn JOIN ${PRI()}.cad_nf nf ON nf.CODIGO = pn.NF
				WHERE pn.COMP_VEND = 'C' AND pn.PEDIDO = :codigo AND COALESCE(nf.CANCELADA, 'N') <> 'S' LIMIT 1`, { codigo }, t);
			if (nota) {
				throw new ErroAcao(409, `Não é possível cancelar! O pedido selecionado possui o faturamento nº ${nota.numero} (código ${nota.codigo}${nota.data && nota.data !== '00/00/0000' ? `, emitido em ${nota.data}` : ''}) vinculado.`);
			}
			antes = c;
			await executar(`UPDATE ${PRI()}.cad_comp SET SITUACAO = 'CA', DATA_CANCELAMENTO = :quando WHERE CODIGO = :codigo`, { quando: quando.dataHora, codigo }, t);
			await inserirObservacao(codigo, Number(req.userId) || 0, `PEDIDO CANCELADO MANUALMENTE pelo MaestriaTech. Motivo: ${motivo}`, t);
			// As solicitações de compra ligadas voltam para aguardando na hora (decisão 5 de 13/11/2026)
			devolvidas = await require('./solicitacao_compra_vinculo').devolverDoOrcamento(codigo, t);
		});
		await auditoria.registrar(req, {
			...LOG, registroId: codigo, acao: 'A',
			antes: { situacao: SITUACOES[antes.situacao], data_cancelamento: '' },
			depois: { situacao: SITUACOES.CA, data_cancelamento: dataBr(quando.data), motivo },
			descricao: `nº ${codigo} cancelado: ${motivo}`.slice(0, 200),
		});
		avisarCompradorPorEmail(req, codigo, 'cancelado', { motivo, pedido: antes.pedido });
		if (devolvidas.length) {
			await require('./solicitacao_compra_vinculo').depoisDeDevolver(req, devolvidas, { orcamento: codigo, pedido: antes.pedido, motivo: 'cancelado' })
				.catch((e) => console.error(`[Orçamento de compra ${codigo}] solicitações devolvidas:`, e.message));
		}
		res.json({
			message: `${antes.pedido ? 'Pedido' : 'Orçamento'} ${codigo} cancelado.${devolvidas.length ? ` ${devolvidas.length === 1 ? 'A solicitação de compra ligada voltou' : `${devolvidas.length} solicitações de compra ligadas voltaram`} para aguardando.` : ''}`,
			situacao: 'CA', solicitacoes_devolvidas: devolvidas.map((s) => s.chave),
		});
	} catch (erro) {
		responder(res, erro, 'Cancelar o orçamento');
	}
};

/* ---------- Duplicar ---------- */

// Colunas copiadas como o desktop (Duplicar1Click), mais setor, centro de custo, forma de pagamento e solicitante,
// que o cadastro do SAX Web exige para editar o orçamento novo
const COLUNAS_CABECALHO = ['FILIAL', 'FORNECEDOR', 'QTDE_PGTO', 'PRIMEIRO_PGTO', 'INTERVALO_PGTO', 'DIA_INTERVALO', 'DATA_RECEB', 'TOTAL_PRODUTOS', 'TOTAL_SERVICOS',
	'DESC_PROD', 'DESC_SERV', 'BASE_IPI', 'TOTAL_IPI', 'TOTAL_GERAL', 'OBSERVACOES', 'OBSERVACOES2', 'CONTATO', 'COMPRADOR', 'DESTACAR', 'FRETE',
	'TRANSPORTADORA', 'PLACA', 'ESTADO', 'MARCA', 'NUMERO', 'OUTRAS_DESPESAS', 'VALOR_FRETE', 'SETOR', 'DEPART', 'FORMA_PAGAMENTO', 'SOLICITANTE', 'RETRABALHO_ID'];
const COLUNAS_PRODUTO = ['SEQUENCIA', 'PRODUTO', 'GRADE', 'UNIDADE', 'ITEM_UNID', 'FATOR_VAL', 'FATOR_QTDE', 'QUANTIDADE', 'UNITARIO', 'CUSTO_MEDIO', 'ULT_CUSTO',
	'REGRA_IPI', 'CST_IPI', 'TIPO_TRIBUT_IPI', 'ALIQ_VAL_IPI', 'FRETE_IPI', 'JUST_IPI', 'JUST_ICMS', 'JUST_SUBST', 'DESCONTO', 'APROVADO', 'COMPLEMENTO', 'CST', 'FRETE'];

module.exports.duplicar = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSOES.duplicar))) return;
		const codigo = codigoDaRota(req);
		const hoje = agora().data;
		const novo = await db_principal.transaction(async (t) => {
			const c = await carregar(req, codigo, t);
			if (!c) throw new ErroAcao(404, 'Orçamento de compra não encontrado.');
			const [id] = await db_principal.query(`
				INSERT INTO ${PRI()}.cad_comp (${COLUNAS_CABECALHO.join(', ')}, DATA_CADASTRO, SITUACAO, SIT_SEPAR)
				SELECT ${COLUNAS_CABECALHO.join(', ')}, :hoje, 'EA', 'N' FROM ${PRI()}.cad_comp WHERE CODIGO = :codigo`,
			{ replacements: { hoje, codigo }, transaction: t, type: QueryTypes.INSERT });
			await executar(`INSERT INTO ${PRI()}.grad_comp (ORDEM, SEQUENCIA, GRADE, UNIDADE, ITEM_UNID, FATOR_QTDE, FATOR_VAL, QUANTIDADE, UNITARIO, DESCONTO)
				SELECT :id, SEQUENCIA, GRADE, UNIDADE, ITEM_UNID, FATOR_QTDE, FATOR_VAL, QUANTIDADE, UNITARIO, DESCONTO FROM ${PRI()}.grad_comp WHERE ORDEM = :codigo`, { id, codigo }, t);
			await executar(`INSERT INTO ${PRI()}.pro_comp (ORDEM, ${COLUNAS_PRODUTO.join(', ')}, QTDE_SEPARADA, QTDE_MOV, QTDE_FATURADA)
				SELECT :id, ${COLUNAS_PRODUTO.join(', ')}, 0, 0, 0 FROM ${PRI()}.pro_comp WHERE ORDEM = :codigo ORDER BY SEQUENCIA`, { id, codigo }, t);
			await executar(`INSERT INTO ${PRI()}.ser_comp (ORDEM, SEQUENCIA, SERVICO, QUANTIDADE, QTDE_FATURADA, UNITARIO, DESCONTO, APROVADO)
				SELECT :id, SEQUENCIA, SERVICO, QUANTIDADE, 0, UNITARIO, DESCONTO, APROVADO FROM ${PRI()}.ser_comp WHERE ORDEM = :codigo`, { id, codigo }, t);
			await executar(`INSERT INTO ${PRI()}.par_comp (ORDEM, PARCELA, VALOR, VENCIMENTO, TIPO_RECEB)
				SELECT :id, PARCELA, VALOR, VENCIMENTO, TIPO_RECEB FROM ${PRI()}.par_comp WHERE ORDEM = :codigo`, { id, codigo }, t);
			return id;
		});
		await auditoria.registrar(req, { ...LOG, registroId: novo, acao: 'I', depois: { duplicado_de: `nº ${codigo}`, situacao: SITUACOES.EA }, descricao: `nº ${novo} duplicado do orçamento ${codigo}` });
		res.status(201).json({ message: `Orçamento cód. ${codigo} duplicado para cód. ${novo} com sucesso.`, codigo: novo });
	} catch (erro) {
		responder(res, erro, 'Duplicar o orçamento');
	}
};

/* ---------- Status e destaque ---------- */

/** PUT /orcamentos_compra/:id/status — { status: código ou null (nenhum) }; grava o log de status como o desktop (GravaLogStatus). */
module.exports.alterarStatus = async function (req, res) {
	try {
		const codigo = codigoDaRota(req);
		const c = await carregar(req, codigo);
		if (!c) return naoEncontrado(res);
		if (!(await exigir(req, res, c.pedido ? PERMISSOES.pedDadosEditar : PERMISSOES.alterar))) return;
		const status = parseInt(req.body && req.body.status, 10) || 0;
		let nome = 'Nenhum';
		if (status) {
			// Como o desktop (_Shared/Status.pas): só status ativos marcados para orçamentos ou para pedidos
			const [s] = await consultar(`SELECT DESCRICAO nome, SITUACAO situacao, EXIBIR_EM_ORCAMENTOS orcamentos, EXIBIR_EM_PEDIDOS pedidos
				FROM ${PUB()}.cad_status WHERE CODIGO = :status`, { status });
			if (!s) return res.status(422).json({ message: `Status ${status} não encontrado.`, erros: [`Status ${status} não encontrado.`] });
			if (status !== (Number(c.status) || 0) && (s.situacao === 'False' || (c.pedido ? s.pedidos : s.orcamentos) !== 'S')) {
				const msg = `O status ${String(s.nome || '').trim()} ${s.situacao === 'False' ? 'está inativo' : `não está marcado para ${c.pedido ? 'pedidos' : 'orçamentos'}`} no cadastro de status.`;
				return res.status(422).json({ message: msg, erros: [msg] });
			}
			nome = String(s.nome || '').trim();
		}
		if ((Number(c.status) || 0) === status) return res.json({ message: 'O status já era este; nada mudou.' });
		const [anterior] = c.status ? await consultar(`SELECT DESCRICAO nome FROM ${PUB()}.cad_status WHERE CODIGO = :s`, { s: c.status }) : [];
		const [u] = await consultar(`SELECT TRIM(APELIDO) apelido FROM ${PUB()}.cad_vend WHERE CODIGO = :u`, { u: Number(req.userId) || 0 });
		const quando = agora();
		await db_principal.transaction(async (t) => {
			await executar(`UPDATE ${PRI()}.cad_comp SET status = :status WHERE CODIGO = :codigo`, { status: status || null, codigo }, t);
			await executar(`INSERT INTO ${P()}_xlog.log_status (APELIDO, COMPUTADOR, DATA, HORA, STATUS, ORC_OS_PED, HISTORICO)
				VALUES (:apelido, 'SAX Web', :data, :hora, :status, :codigo, :historico)`, {
				apelido: paraLatin1((u && u.apelido) || String(req.userId)).slice(0, 20), data: quando.data, hora: quando.hora, status, codigo,
				historico: paraLatin1(`Alteração de status do Orçamento${status ? '' : ' de compra'}: ${codigo}(${status}/${nome})`),
			}, t);
		});
		await auditoria.registrar(req, {
			...LOG, registroId: codigo, acao: 'A',
			antes: { status: c.status ? `${c.status} - ${String((anterior && anterior.nome) || '').trim()}` : '' },
			depois: { status: status ? `${status} - ${nome}` : '' },
			descricao: `nº ${codigo}: status ${status ? `alterado para ${nome}` : 'retirado'}`,
		});
		res.json({ message: status ? `Status do ${nomeTipo(c)} ${codigo} alterado para ${nome}.` : `Status do ${nomeTipo(c)} ${codigo} retirado.` });
	} catch (erro) {
		responder(res, erro, 'Alterar o status');
	}
};

/** POST /orcamentos_compra/:id/destacar — liga/desliga o destaque (DESTACAR S/N). */
module.exports.destacar = async function (req, res) {
	try {
		const codigo = codigoDaRota(req);
		const c = await carregar(req, codigo);
		if (!c) return naoEncontrado(res);
		if (!(await exigir(req, res, c.pedido ? PERMISSOES.pedObsInserir : PERMISSOES.alterar))) return;
		const destacar = c.destacar === 'S' ? 'N' : 'S';
		await executar(`UPDATE ${PRI()}.cad_comp SET DESTACAR = :destacar WHERE CODIGO = :codigo`, { destacar, codigo });
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes: { destacar: c.destacar === 'S' ? 'Sim' : 'Não' }, depois: { destacar: destacar === 'S' ? 'Sim' : 'Não' }, descricao: `nº ${codigo} ${destacar === 'S' ? 'destacado' : 'sem destaque'}` });
		res.json({ message: destacar === 'S' ? `${c.pedido ? 'Pedido' : 'Orçamento'} ${codigo} destacado.` : `Destaque do ${nomeTipo(c)} ${codigo} retirado.`, destacar: destacar === 'S' });
	} catch (erro) {
		responder(res, erro, 'Destacar o orçamento');
	}
};

/* ---------- Custos do pedido (consulta) ---------- */

module.exports.custos = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSOES.custos))) return;
		const c = await carregar(req, codigoDaRota(req));
		if (!c) return naoEncontrado(res);
		const linhas = await consultar(`
			SELECT cp.ID id, cp.TIPO_CUSTO_ID tipo_codigo, TRIM(ci.NOME) tipo, ci.CUSTO custo, cp.VALOR valor, cp.VALOR_INDICE indice, cp.DEB_CRE deb_cre,
			       TRIM(m.DESCRICAO) moeda, TRIM(m.SIMBOLO) simbolo, DATE_FORMAT(cp.DATA_CADASTRO, '%Y-%m-%d') data, cp.LIG_ID_PAGAR conta_pagar
			  FROM ${PRI()}.custos_pedido_compra cp
			  LEFT JOIN ${PRI()}.custos_importacao ci ON ci.ID = cp.TIPO_CUSTO_ID
			  LEFT JOIN ${PRI()}.moedas m ON m.ID = cp.MOEDA_ID AND cp.MOEDA_ID > 0
			 WHERE cp.PEDIDO_ID = :codigo ORDER BY cp.DATA_CADASTRO, cp.ID`, { codigo: c.codigo });
		const data = linhas.map((l) => ({
			id: l.id, tipo: l.tipo || `Custo ${l.tipo_codigo}`, custo: l.custo === 'V' ? 'Variável' : 'Fixo', valor: Math.round(n(l.valor) * 10000) / 10000,
			indice: n(l.indice), deb_cre: l.deb_cre === 'C' ? 'C' : 'D', moeda: l.moeda || '', simbolo: l.simbolo || '', data: l.data > '1900' ? l.data : null,
			conta_pagar: n(l.conta_pagar) || null,
		}));
		const total = r2(data.reduce((s, l) => s + (l.deb_cre === 'C' ? -l.valor : l.valor), 0));
		res.json({ total: data.length, valor_total: total, data });
	} catch (erro) {
		console.error('Custos do pedido de compra:', erro);
		res.status(500).json({ message: 'Erro ao consultar os custos do pedido.' });
	}
};

module.exports.PERMISSOES = PERMISSOES;
// Usados pelos anexos e pelo envio por e-mail (orcamento_compra_anexos.js)
module.exports.interno = { PERMISSOES, LOG, SITUACOES, aviso, exigir, pode, carregar, codigoDaRota, naoEncontrado, nomeTipo, inserirObservacao, agora };
