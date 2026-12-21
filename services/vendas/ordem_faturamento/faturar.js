const { QueryTypes } = require('sequelize');
const b = require('../../financeiro/baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const helper = require('../../../utils/helper.util');
const filiais = require('../../../utils/filiais_usuario');
const notificacao = require('../../../utils/notificacao');
const auditoria = require('../../../utils/auditoria');
const xlog = require('../../../databases/sq_xlog');
const faturarPedido = require('../faturar_pedido');
const gravacaoPedido = require('../faturar_pedido/gravacao');
const dadosPedido = require('../faturar_pedido/dados');
const regras = require('./regras');
const fr = require('./faturar_regras');

// Ordem de recebimentos (carregado na hora: recebimentos.js usa as funções deste arquivo)
const rec = () => require('./recebimentos');
const ehRecebimentos = (ordem) => String((ordem && ordem.ORDEM_FATURAMENTO_RECEBIMENTO) || '').trim().toUpperCase() === 'S';

/*
 * Faturar a Ordem de Faturamento (330.04) pelo SAX Web — decisões aprovadas em 20/12/2026,
 * docs/ordem_faturamento/02_faturar_estornar.md. Como o btnFaturarClick do desktop (VENDAS/OrdensFatur.pas l. 814-1698),
 * mas:
 *   - uma nota por pedido/contrato pelo mesmo núcleo do faturar pedido (services/vendas/faturar_pedido, "modo ordem"
 *     pelos `ganchos`), cada nota na sua transação: nota, estoque, títulos, vínculos com a ordem (fatur_ordem,
 *     cad_orca.FATUR_ORDEM) e a parcela do contrato gravados juntos (o desktop gravava sem transação e marcava a ordem
 *     faturada antes da primeira nota — defeitos 1 e 2);
 *   - em segundo plano, com o aviso no sino (utils/notificacao.js: "P" enquanto processa, o progresso em PARAMETROS,
 *     "C" no fim) e uma execução por ordem de cada vez (trava em memória por empresa; cada nota também trava a ordem e
 *     o pedido no banco e confere se o pedido já foi faturado por ela);
 *   - a ordem só vira "F" quando todos os pedidos têm nota; com pendências continua "A" e "Faturar os pendentes" fatura
 *     só os que faltam;
 *   - prévia obrigatória (GET): notas, total estimado, pedidos que ficam de fora com o motivo e os bloqueios de crédito
 *     (liberação com 031.08, decisão 8).
 * Contrato (cad_orca.TIPO 4, decisão 7): fatura os serviços pela parcela do mês do "vencimento dos contratos"
 * (total do contrato ou proporcional com PARCELA_PROPORCIONAL_CONTRATO), liga o título que a parcela já tem (senão
 * gera um com o vencimento no dia do contrato) e marca só essa parcela; a situação do contrato não muda.
 * Ordem de recebimentos (decisões R1–R4 de 20/12/2026, docs/ordem_faturamento/03_recebimentos_cancelar.md): uma nota por
 * título recebido, pelo mesmo caminho (prévia, segundo plano, pendências, trava), com os ganchos de recebimentos.js; a
 * ordem vira "F" quando todos os títulos têm nota.
 */

const PERMISSAO_LIBERAR = { codigo: '031.08', nome: 'Liberar venda' };
const CAMINHO_LIBERAR = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; 031 - Nota fiscal - saída &gt; Marcar Liberar venda (031.08)';
const TIPO_NOTIFICACAO = 'ORDEM_FATURAMENTO';
const LINK = (codigo) => `general/billing_orders/view/${helper.verificarCodificarPk(codigo)}`;
// Execução abandonada (API reiniciada no meio): depois disso a notificação "P" deixa de travar a ordem
const HORAS_ABANDONO = 6;

const num = (v) => Number(v) || 0;
const texto = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? '')).trim();
const sn = (v) => texto(v).toUpperCase() === 'S';
const { ErroOrdem } = regras;

/* ---------- Trava: uma execução (faturar ou estornar) por ordem ---------- */

const execucoes = bancoEmpresa.porEmpresa(() => new Map());

function emExecucao(codigo) {
	return execucoes().get(num(codigo)) || null;
}

/** Reserva a ordem para uma operação (409 se já houver outra). Devolve a função que libera. */
function travar(codigo, operacao) {
	const mapa = execucoes();
	const atual = mapa.get(num(codigo));
	if (atual) {
		throw new ErroOrdem('situacao', `A ordem ${num(codigo)} já está ${({ estornar: 'sendo estornada', cancelar: 'sendo cancelada' })[atual.operacao] || 'sendo faturada'} (iniciado às ${atual.inicio.slice(11, 16)}). Aguarde o aviso no sino.`, { em_execucao: true });
	}
	mapa.set(num(codigo), { operacao, inicio: notificacao.agora().dataHora });
	return () => mapa.delete(num(codigo));
}

/* ---------- Leituras ---------- */

async function lerOrdem(codigo, t = null, { travarLinha = false } = {}) {
	const [o] = await b.consultar(`SELECT * FROM ${b.PRI()}.ordens_fatur WHERE CODIGO = :codigo${travarLinha ? ' FOR UPDATE' : ''}`, { codigo: num(codigo) }, t);
	return o || null;
}

/** Ordem da empresa liberada ao usuário (404 senão). */
async function ordemDoUsuario(id, req) {
	const codigo = regras.codigoReal(id);
	const o = codigo ? await lerOrdem(codigo) : null;
	if (!o || (req && !(await filiais.liberada(req, o.FILIAL)))) throw new ErroOrdem('nao_encontrado', `Ordem de faturamento ${id} não encontrada.`);
	return o;
}

async function parametros(t = null) {
	const [p] = await b.consultar(`SELECT * FROM ${b.PRI()}.parametros LIMIT 1`, {}, t).catch(() => [null]);
	return p || {};
}

async function series(codigos, t = null) {
	const lista = [...new Set(codigos.map(num).filter(Boolean))];
	if (!lista.length) return new Map();
	const l = await b.consultar(`SELECT CODIGO, NOME, MODELO, MOD_SINTEGRA, ORIGEM, FILIAL FROM ${b.PRI()}.series WHERE CODIGO IN (:lista)`, { lista }, t);
	return new Map(l.map((s) => [num(s.CODIGO), s]));
}

/**
 * Pedidos/contratos da ordem (cad_orca.ORDEM_FATUR), com a região do cliente para a ordem das notas e a nota que a
 * ordem já gerou para cada um (fatur_ordem × cad_orca.FATUR_ORDEM). O desktop só pegava os pedidos com parcela ligada
 * à ordem e regravava a ordem antes para ligar todas (defeitos 3 e 14): aqui vale o pedido ligado; a parcela do
 * contrato é a do mês.
 */
async function pedidosDaOrdem(codigo, t = null) {
	const sql = (regiao) => `SELECT O.CODIGO, O.TIPO, O.SITUACAO, O.FILIAL, O.CLIENTE, O.CLIENTE_FINANC, O.SERIE, O.FATUR_ORDEM,
			O.TOTAL_GERAL, O.DESC_PROD, O.DESC_SERV, O.DESC_ORDEM, DATE_FORMAT(O.DATA_PEDIDO, '%Y-%m-%d') DATA_PEDIDO, O.HORA_PEDIDO,
			IFNULL(C.NOME, '') CLIENTE_NOME,
			${regiao ? `(SELECT SR.REGIAO FROM ${b.PUB()}.clientes_subregiao CS JOIN ${b.PUB()}.subregioes SR ON SR.CODIGO = CS.SUBREGIAO WHERE CS.CLIENTE = O.CLIENTE ORDER BY CS.PRIOR LIMIT 1) REGIAO,
			(SELECT CS.SUBREGIAO FROM ${b.PUB()}.clientes_subregiao CS WHERE CS.CLIENTE = O.CLIENTE ORDER BY CS.PRIOR LIMIT 1) SUBREGIAO,
			(SELECT CS.PRIOR FROM ${b.PUB()}.clientes_subregiao CS WHERE CS.CLIENTE = O.CLIENTE ORDER BY CS.PRIOR LIMIT 1) PRIOR,` : '0 REGIAO, 0 SUBREGIAO, 0 PRIOR,'}
			(SELECT FO.FATUR FROM ${b.PRI()}.fatur_ordem FO WHERE FO.ORDEM = :codigo AND FO.FATUR = O.FATUR_ORDEM LIMIT 1) NOTA_DA_ORDEM
		FROM ${b.PRI()}.cad_orca O LEFT JOIN ${b.PUB()}.cad_clie C ON C.CODIGO = O.CLIENTE
		WHERE O.ORDEM_FATUR = :codigo`;
	const linhas = await b.consultar(sql(true), { codigo: num(codigo) }, t).catch(() => b.consultar(sql(false), { codigo: num(codigo) }, t));
	return fr.ordenar(linhas);
}

/** Notas da ordem (fatur_ordem) com número e situação da NF-e, na ordem em que foram geradas. */
async function notasDaOrdem(codigo, t = null) {
	return b.consultar(`SELECT FO.FATUR, CN.NUMERO_NF, IFNULL(S.NOME, '') SERIE_NOME, IFNULL(S.MODELO, '') MODELO, TRIM(IFNULL(CN.SITUACAO_NFE, '')) SITUACAO_NFE,
			CN.TOTAL_NF, CN.PEDIDO, CN.CODIGO_CLI_FOR
		FROM ${b.PRI()}.fatur_ordem FO LEFT JOIN ${b.PRI()}.cad_nf CN ON CN.CODIGO = FO.FATUR LEFT JOIN ${b.PRI()}.series S ON S.CODIGO = CN.SERIE
		WHERE FO.ORDEM = :codigo ORDER BY FO.CODIGO`, { codigo: num(codigo) }, t);
}

/** Parcela do contrato no mês do "vencimento dos contratos" ainda não faturada (a ligada à ordem primeiro). */
async function parcelaDoMes(contrato, ordem, t = null) {
	const mes = fr.mesDe(ordem.VENC_CONTR);
	if (!mes) return null;
	const [p] = await b.consultar(`SELECT * FROM ${b.PRI()}.par_orca WHERE ORCAMENTO = :contrato AND VENCIMENTO BETWEEN :inicio AND :fim
		AND IFNULL(FATURADO, 'N') <> 'S' ORDER BY (ORDEM_FATUR = :ordem) DESC, PARCELA, CODIGO LIMIT 1`,
	{ contrato: num(contrato), inicio: mes.inicio, fim: mes.fim, ordem: num(ordem.CODIGO) }, t);
	return p || null;
}

/** Títulos que a parcela do contrato já tem (gerados na aprovação), ainda sem nota. */
async function titulosDaParcela(parcela, t = null) {
	return b.consultar(`SELECT CODIGO, DOCUMENTO, VALOR, VENCIMENTO, CLIENTE FROM ${b.FIN()}.ct_receb
		WHERE PARCELA_ID = :parcela AND IFNULL(CHAVE_MVTO, 0) = 0 AND IFNULL(AGRUP_DESTINO, 0) = 0 ORDER BY CODIGO`, { parcela: num(parcela) }, t);
}

/* ---------- Ajustes do pedido lido (modo ordem) ---------- */

/** Itens do contrato de editora/assinatura (PERIODICO_ID): continuam no desktop. */
const ehEditora = (d) => [...d.produtos, ...d.servicos].some((l) => l.PERIODICO_ID !== undefined && l.PERIODICO_ID !== null && num(l.PERIODICO_ID) !== 0);

/**
 * Aplica ao pedido carregado (dados.carregar) o que vem da ordem, sem gravar: desconto da ordem nos produtos; no
 * contrato, a parcela do mês (com o vencimento do contrato), os serviços inteiros (QTDE_MOV não conta no contrato) e a
 * proporção da parcela. Lança ErroFaturar 422 quando o contrato não pode ser faturado pela ordem. Devolve o contexto do
 * contrato ({ parcela, fator, titulos }) ou null.
 */
async function ajustarPedido(d, ordem, { parametros: par = {}, transaction = null } = {}) {
	const p = d.pedido;
	const descontos = fr.descontosDaOrdem(p, d.produtos);
	if (descontos) d.produtos.forEach((l) => { if (descontos.has(num(l.SEQUENCIA))) l.DESCONTO = descontos.get(num(l.SEQUENCIA)); });
	if (texto(p.TIPO) !== '4') return null;

	const erro = (msg) => new gravacaoPedido.ErroFaturar(422, msg, [msg]);
	if (ehEditora(d)) throw erro('Contrato de editora/assinatura (itens com periódico): fature no MaestriaTech desktop.');
	const produtos = d.produtos.filter((l) => fr.PRODUTO_APROVADO.includes(texto(l.APROVADO).toUpperCase()) && num(l.QUANTIDADE) > 0);
	if (produtos.length) throw erro('Contrato com produtos: o faturamento mensal de produtos do contrato continua no MaestriaTech desktop.');
	if (!fr.competenciaValida(ordem.VENC_CONTR)) throw erro(`O vencimento dos contratos da ordem (${texto(ordem.VENC_CONTR) || 'vazio'}) não é um mês válido (MM/AAAA).`);
	const parcela = await parcelaDoMes(p.CODIGO, ordem, transaction);
	if (!parcela) throw erro(`O contrato não tem parcela em aberto com vencimento em ${texto(ordem.VENC_CONTR)}.`);
	// Serviços inteiros a cada mês: no contrato o faturamento não soma QTDE_MOV (FuncoesVendas.pas l. 9307-9310)
	d.servicos.forEach((l) => { l.QTDE_MOV = 0; });
	const fator = fr.fatorProporcional(parcela.VALOR, p.TOTAL_GERAL, par.PARCELA_PROPORCIONAL_CONTRATO);
	fr.escalarServicos(d.servicos.filter((l) => ['A', 'C', 'G', 'N'].includes(texto(l.APROVADO).toUpperCase())), fator);
	const vencimento = fr.vencimentoContrato(ordem.VENC_CONTR, p.INTERVALO_PARCELAS, parcela.VENCIMENTO);
	d.parcelas = [{ ...parcela, VENCIMENTO: vencimento }];
	const titulos = await titulosDaParcela(parcela.CODIGO, transaction);
	return { parcela, fator, vencimento, titulos };
}

/** NBS, tributação e item da lista de serviços da ordem nos pedidos (decisão 9; defeitos 12 e 13 não copiados). */
function nbsDaOrdem(ordem, pedido) {
	const campos = {};
	if (sn(ordem.UTILIZAR_NBS_INFORMADO)) {
		if (num(ordem.ITEM_SERVICO) > 0) campos.ITEM_SERVICO = num(ordem.ITEM_SERVICO);
		if (num(ordem.ITEM_SERVICO_NBS) > 0) campos.ITEM_SERVICO_NBS = num(ordem.ITEM_SERVICO_NBS);
		if (num(ordem.TRIBUTACAO_MUNICIPIO_ID) > 0) campos.TRIBUTACAO_MUNICIPIO_ID = num(ordem.TRIBUTACAO_MUNICIPIO_ID);
		if (texto(ordem.CODIGO_SERVICO_MUNICIPIO) && !texto(pedido.CODIGO_SERVICO_MUNICIPIO)) campos.CODIGO_SERVICO_MUNICIPIO = texto(ordem.CODIGO_SERVICO_MUNICIPIO);
	} else if (num(ordem.ITEM_SERVICO) > 0 && !num(pedido.ITEM_SERVICO)) {
		campos.ITEM_SERVICO = num(ordem.ITEM_SERVICO);
	}
	// Só as colunas que o pedido tem neste banco
	return Object.fromEntries(Object.entries(campos).filter(([k]) => pedido[k] !== undefined));
}

/** Corpo do faturar pedido para um pedido da ordem: transação, série (a do pedido, senão a da ordem) e plano da ordem. */
function corpoDoPedido(ordem, p, liberar) {
	return {
		transacao: num(ordem.TRANSACAO), serie: num(p.SERIE) > 0 ? num(p.SERIE) : num(ordem.SERIE), plano: num(ordem.PLANO_CONTAS),
		atualizar_situacao: true, liberar_credito: !!liberar,
	};
}

/**
 * Ganchos do modo ordem para o núcleo do faturar pedido (services/vendas/faturar_pedido/gravacao.js), todos dentro da
 * transação da nota.
 */
function ganchosDaOrdem(ordem, par) {
	const contexto = new Map();
	return {
		aceitaContrato: true,
		permissaoCredito: PERMISSAO_LIBERAR,
		async aoCarregar(t, ds) {
			const o = await lerOrdem(ordem.CODIGO, t, { travarLinha: true });
			const erro = (status, msg) => new gravacaoPedido.ErroFaturar(status, msg, [msg]);
			if (!o || texto(o.SITUACAO) !== 'A') throw erro(409, 'A ordem não está mais em aberto.');
			for (const d of ds) {
				const p = d.pedido;
				if (num(p.ORDEM_FATUR) !== num(ordem.CODIGO)) throw erro(409, 'O pedido saiu da ordem depois da prévia.');
				if (num(p.FATUR_ORDEM) > 0) {
					const [ja] = await b.consultar(`SELECT 1 x FROM ${b.PRI()}.fatur_ordem WHERE FATUR = :nota AND ORDEM = :ordem`, { nota: num(p.FATUR_ORDEM), ordem: num(ordem.CODIGO) }, t);
					if (ja) throw erro(409, 'O pedido já foi faturado por esta ordem.');
				}
				const campos = nbsDaOrdem(o, p);
				if (Object.keys(campos).length) {
					await b.executar(`UPDATE ${b.PRI()}.cad_orca SET ${Object.keys(campos).map((k) => `${k} = :${k}`).join(', ')} WHERE CODIGO = :pedido`, { ...campos, pedido: num(p.CODIGO) }, t);
					Object.assign(p, campos);
				}
				contexto.set(num(p.CODIGO), await ajustarPedido(d, o, { parametros: par, transaction: t }));
			}
		},
		async titulos(t, { ds, nota }) {
			const ctx = contexto.get(num(ds[0].pedido.CODIGO));
			if (!ctx || !ctx.titulos.length) return null;
			const codigos = ctx.titulos.map((x) => num(x.CODIGO));
			await b.executar(`UPDATE ${b.FIN()}.ct_receb SET CHAVE_MVTO = :nota WHERE CODIGO IN (:codigos) AND IFNULL(CHAVE_MVTO, 0) = 0`, { nota, codigos }, t);
			return {
				titulos: ctx.titulos.map((x) => ({ codigo: num(x.CODIGO), cliente: num(x.CLIENTE), parcela: num(ctx.parcela.PARCELA), valor: num(x.VALOR), documento: texto(x.DOCUMENTO), ligado: true })),
				regerada: false,
				avisos: [`O título ${ctx.titulos.map((x) => texto(x.DOCUMENTO)).join(', ')} da parcela ${num(ctx.parcela.PARCELA)} do contrato (gerado na aprovação) foi ligado à nota, sem gerar outro.`],
			};
		},
		async aposGravar(t, { ds, nota }) {
			await b.executar(`INSERT IGNORE INTO ${b.PRI()}.fatur_ordem (FATUR, ORDEM) VALUES (:nota, :ordem)`, { nota, ordem: num(ordem.CODIGO) }, t);
			for (const d of ds) {
				await b.executar(`UPDATE ${b.PRI()}.cad_orca SET FATUR_ORDEM = :nota WHERE CODIGO = :pedido`, { nota, pedido: num(d.pedido.CODIGO) }, t);
				const ctx = contexto.get(num(d.pedido.CODIGO));
				// Só a parcela do mês, pelo código (o desktop marcava pela data todas as do mesmo vencimento — defeito 5)
				if (ctx) await b.executar(`UPDATE ${b.PRI()}.par_orca SET FATURADO = 'S', ORDEM_FATUR = :ordem WHERE CODIGO = :parcela`, { ordem: num(ordem.CODIGO), parcela: num(ctx.parcela.CODIGO) }, t);
			}
		},
		contexto,
	};
}

/* ---------- Prévia ---------- */

/** Pedido com serviço a faturar em série de NFS-e sem NBS/tributação e a ordem sem "usar o NBS da ordem" (decisão 9). */
function avisoNbs(ordem, p, servicos, serie) {
	if (!servicos || !serie) return null;
	if (regras.tipoDaSerie({ modelo: serie.MODELO, mod_sintegra: serie.MOD_SINTEGRA, origem: serie.ORIGEM }) !== 'servico') return null;
	if (sn(ordem.UTILIZAR_NBS_INFORMADO)) return null;
	const falta = [];
	if (p.ITEM_SERVICO_NBS !== undefined && !num(p.ITEM_SERVICO_NBS)) falta.push('o item da NBS');
	if (p.TRIBUTACAO_MUNICIPIO_ID !== undefined && !num(p.TRIBUTACAO_MUNICIPIO_ID)) falta.push('a tributação do município');
	return falta.length ? `O pedido tem serviço e está sem ${falta.join(' e ')}: a NFS-e pode ser recusada pela prefeitura.` : null;
}

/**
 * Simula o faturamento de um pedido sem gravar: as mesmas conferências da gravação (422 com os motivos) e o crédito
 * (409 com os motivos e se o usuário pode liberar). Devolve a linha da prévia.
 */
async function simular(ordem, linha, { req, par, seriesMap }) {
	const base = {
		pedido: num(linha.CODIGO), tipo: texto(linha.TIPO), contrato: texto(linha.TIPO) === '4', situacao: texto(linha.SITUACAO),
		cliente: num(linha.CLIENTE), cliente_nome: texto(linha.CLIENTE_NOME), valor: 0, entra: false, motivo: '', avisos: [], credito: null,
	};
	const d = await dadosPedido.carregar(num(linha.CODIGO));
	if (!d) return { ...base, motivo: 'Pedido não encontrado.' };
	const corpo = corpoDoPedido(ordem, d.pedido, false);
	const serie = seriesMap.get(num(corpo.serie));
	if (fr.serieComunicacao(serie)) return { ...base, motivo: `A série ${texto(serie.NOME)} do pedido é de nota modelo 21/22: fature no MaestriaTech desktop.` };
	let c;
	try {
		Object.assign(d.pedido, nbsDaOrdem(ordem, d.pedido));
		const ctx = await ajustarPedido(d, ordem, { parametros: par });
		c = await gravacaoPedido.conferirVarios([d], corpo, { req, ganchos: { aceitaContrato: true } });
		if (ctx) {
			base.parcela = { parcela: num(ctx.parcela.PARCELA), vencimento: ctx.vencimento, valor: num(ctx.parcela.VALOR), proporcional: ctx.fator !== 1 };
			if (ctx.titulos.length) base.avisos.push(`A parcela ${num(ctx.parcela.PARCELA)} já tem título (${ctx.titulos.map((x) => texto(x.DOCUMENTO)).join(', ')}): ele é ligado à nota.`);
		}
	} catch (e) {
		if (!(e instanceof gravacaoPedido.ErroFaturar)) throw e;
		return { ...base, motivo: fr.motivoDoErro(e) };
	}
	const x = c.pedidos[0];
	const liquido = (i) => i.quantidade * num(i.linha.UNITARIO) - (num(i.linha.QUANTIDADE) ? (num(i.linha.DESCONTO) / num(i.linha.QUANTIDADE)) * i.quantidade : 0);
	base.valor = fr.arred([...x.produtos, ...x.servicos].reduce((s, i) => s + liquido(i), 0) + num(d.pedido.VALOR_FRETE) + num(d.pedido.VALOR_SEGURO));
	const aviso = avisoNbs(ordem, d.pedido, x.servicos.length, serie);
	if (aviso) base.avisos.push(aviso);
	try {
		const credito = await gravacaoPedido.conferirCredito([d], c, corpo, { req, permissao: PERMISSAO_LIBERAR });
		if (credito && credito.aviso && !credito.bloqueado) base.avisos.push(`Atenção ao crédito do cliente: ${(credito.motivos || []).join(' ')}`.trim());
	} catch (e) {
		if (!(e instanceof gravacaoPedido.ErroFaturar)) throw e;
		base.credito = { bloqueado: true, motivos: (e.extra && e.extra.motivos) || e.erros || [], pode_liberar: !!(e.extra && e.extra.pode_liberar) };
		return { ...base, entra: false, motivo: `Venda bloqueada para o cliente: ${(base.credito.motivos || []).join(' ')}`.trim() };
	}
	return { ...base, entra: true };
}

/**
 * GET /ordem_faturamento/:id/faturar — prévia obrigatória (decisão 12): o que impede a ordem inteira (fora do escopo,
 * situação), e por pedido se entra (valor estimado, sem os impostos que a nota calcula), já faturado (nota) ou fica de
 * fora (motivo, crédito bloqueado com a liberação).
 */
async function previa(id, req) {
	const ordem = await ordemDoUsuario(id, req);
	if (ehRecebimentos(ordem)) return previaRecebimentos(ordem, req);
	const par = await parametros();
	const lista = await pedidosDaOrdem(ordem.CODIGO);
	const seriesMap = await series([ordem.SERIE, ...lista.map((p) => p.SERIE)]);
	const fora = fr.foraDoEscopo(ordem, { parametros: par, serie: seriesMap.get(num(ordem.SERIE)), pedidos: lista });
	const situacao = texto(ordem.SITUACAO);
	const pedidos = [];
	if (!fora.length && situacao === 'A') {
		for (const linha of lista) {
			if (num(linha.NOTA_DA_ORDEM)) {
				pedidos.push({ pedido: num(linha.CODIGO), tipo: texto(linha.TIPO), contrato: texto(linha.TIPO) === '4', cliente: num(linha.CLIENTE), cliente_nome: texto(linha.CLIENTE_NOME), faturado: true, nota: num(linha.NOTA_DA_ORDEM), entra: false, motivo: 'Já faturado por esta ordem.', avisos: [] });
				continue;
			}
			const r = await simular(ordem, linha, { req, par, seriesMap });
			if (!r.entra && texto(linha.SITUACAO) === 'FI' && texto(linha.TIPO) !== '4' && sn(par.FATURAR_FATURADOS_ORDEM_FATUR)) {
				r.motivo += ' (Faturar de novo pedidos já faturados — parâmetro "Faturar pedidos faturados pela ordem" — só no MaestriaTech desktop.)';
			}
			pedidos.push(r);
		}
	}
	const entram = pedidos.filter((p) => p.entra);
	const exec = emExecucao(ordem.CODIGO);
	return {
		ordem: { codigo: helper.verificarCodificarPk(num(ordem.CODIGO)), codigo_real: num(ordem.CODIGO), situacao, venc_contrato: texto(ordem.VENC_CONTR) },
		fora_do_escopo: fora,
		mensagem: fora.length ? fr.mensagemForaDoEscopo(fora) : (situacao !== 'A' ? `A ordem está ${situacao === 'F' ? 'faturada' : 'cancelada'}: só a ordem em aberto é faturada.` : ''),
		pedidos,
		resumo: {
			notas: entram.length, total: fr.arred(entram.reduce((s, p) => s + p.valor, 0)), fora: pedidos.filter((p) => !p.entra && !p.faturado).length,
			ja_faturados: pedidos.filter((p) => p.faturado).length, bloqueados_credito: pedidos.filter((p) => p.credito && p.credito.bloqueado).length,
		},
		permissoes: { liberar_credito: await helper.verificarPermissao(PERMISSAO_LIBERAR.codigo, req && req.userId) },
		em_execucao: exec ? exec.operacao : null,
	};
}

/** Prévia da ordem de recebimentos: uma linha por título (decisões R1–R3). */
async function previaRecebimentos(ordem, req) {
	const par = await parametros();
	const lista = await rec().titulosDaOrdem(ordem.CODIGO);
	const seriesMap = await series([ordem.SERIE, ...lista.map((p) => p.SERIE)]);
	const fora = fr.foraDoEscopo(ordem, { parametros: par, serie: seriesMap.get(num(ordem.SERIE)), pedidos: lista });
	const situacao = texto(ordem.SITUACAO);
	const titulos = [];
	if (!fora.length && situacao === 'A') {
		for (const l of lista) titulos.push(await rec().simularTitulo(ordem, l, { req, seriesMap, corpoDoPedido, nbsDaOrdem, permissaoCredito: PERMISSAO_LIBERAR }));
	}
	const entram = titulos.filter((x) => x.entra);
	const exec = emExecucao(ordem.CODIGO);
	return {
		ordem: { codigo: helper.verificarCodificarPk(num(ordem.CODIGO)), codigo_real: num(ordem.CODIGO), situacao, venc_contrato: texto(ordem.VENC_CONTR), recebimentos: true },
		fora_do_escopo: fora,
		mensagem: fora.length ? fr.mensagemForaDoEscopo(fora) : (situacao !== 'A' ? `A ordem está ${situacao === 'F' ? 'faturada' : 'cancelada'}: só a ordem em aberto é faturada.` : ''),
		// Mesmo formato da ordem de pedidos (a tela mostra a lista), com o título em cada linha
		pedidos: titulos,
		resumo: {
			notas: entram.length, total: fr.arred(entram.reduce((s, x) => s + x.valor, 0)), fora: titulos.filter((x) => !x.entra && !x.faturado).length,
			ja_faturados: titulos.filter((x) => x.faturado).length, bloqueados_credito: titulos.filter((x) => x.credito && x.credito.bloqueado).length,
		},
		permissoes: { liberar_credito: await helper.verificarPermissao(PERMISSAO_LIBERAR.codigo, req && req.userId) },
		em_execucao: exec ? exec.operacao : null,
	};
}

/* ---------- Execução em segundo plano ---------- */

/** Notificação "P" que ficou de uma execução interrompida (API reiniciada): vira "E" e deixa a ordem livre. */
async function encerrarAbandonadas(codigo) {
	await notificacao.garantirEstrutura();
	await xlog.query(`UPDATE avisoslog SET SITUACAO = 'E', TITULO = LEFT(CONCAT(TITULO, ' (interrompido)'), 150)
		WHERE TIPO = :tipo AND REGISTRO_TABELA = 'ordens_fatur' AND REGISTRO_ID = :registro AND SITUACAO = 'P'`,
	{ replacements: { tipo: TIPO_NOTIFICACAO, registro: String(num(codigo)) } }).catch(() => null);
}

/** Andamento da última execução da ordem (GET /ordem_faturamento/:id/andamento). */
async function andamento(id, req) {
	const ordem = await ordemDoUsuario(id, req);
	await notificacao.garantirEstrutura();
	const [n] = await xlog.query(`SELECT ID, SITUACAO, TITULO, PARAMETROS, CONCAT(DATA_AVISO, ' ', HORA_AVISO) QUANDO FROM avisoslog
		WHERE TIPO = :tipo AND REGISTRO_TABELA = 'ordens_fatur' AND REGISTRO_ID = :registro ORDER BY ID DESC LIMIT 1`,
	{ replacements: { tipo: TIPO_NOTIFICACAO, registro: String(num(ordem.CODIGO)) }, type: QueryTypes.SELECT });
	let dados = {};
	try { dados = n && n.PARAMETROS ? JSON.parse(n.PARAMETROS) : {}; } catch (e) { dados = {}; }
	const exec = emExecucao(ordem.CODIGO);
	return {
		ordem: num(ordem.CODIGO), situacao_ordem: texto(ordem.SITUACAO), em_execucao: exec ? exec.operacao : null,
		ultima: n ? { notificacao: num(n.ID), situacao: texto(n.SITUACAO), titulo: texto(n.TITULO), quando: texto(n.QUANDO), ...dados } : null,
	};
}

/** Conclui a execução: notificação final e liberação da trava. */
async function concluirExecucao(estado, { titulo, mensagem, situacao = 'C' }) {
	estado.fim = notificacao.agora().dataHora;
	await notificacao.concluir(estado.notificacao, { situacao, titulo, mensagem, parametros: estado }).catch((e) => console.error('Ordem de faturamento: aviso não concluído:', e.message));
}

/** Fatura os pedidos que faltam, um a um (chamado depois da resposta, no contexto da requisição). */
async function processar(estado, { ordem, pedidos, liberar, req, liberarTrava }) {
	try {
		const par = await parametros();
		const recebimentos = ehRecebimentos(ordem);
		for (const linha of pedidos) {
			const pedido = num(linha.CODIGO);
			const titulo = recebimentos ? { titulo: num(linha.TITULO), documento: texto(linha.DOCUMENTO) } : {};
			try {
				// Ordem de recebimentos: título que não pode entrar (não recebido, ligado a outra nota...) vira pendência sem tentar
				const motivo = recebimentos ? fr.motivoTitulo(linha) : '';
				if (motivo) throw new gravacaoPedido.ErroFaturar(422, motivo, [motivo]);
				const ganchos = recebimentos
					? rec().ganchosRecebimento(ordem, linha, { lerOrdem, nbsDaOrdem, permissaoCredito: PERMISSAO_LIBERAR })
					: ganchosDaOrdem(ordem, par);
				const r = await faturarPedido.faturar([pedido], corpoDoPedido(ordem, linha, liberar.has(pedido)), { req, ganchos });
				estado.notas.push({ nota: helper.verificarCodificarPk(r.nota), codigo: num(r.nota), numero: r.numero, serie: r.serie.nome, modelo: r.serie.modelo, pedido, ...titulo, cliente: texto(linha.CLIENTE_NOME), total: r.total, avisos: (r.avisos || []).slice(0, 5) });
			} catch (e) {
				if (!(e instanceof gravacaoPedido.ErroFaturar)) console.error(`Ordem de faturamento ${num(ordem.CODIGO)}: erro no pedido ${pedido}:`, e);
				estado.pendencias.push({ pedido, ...titulo, cliente: texto(linha.CLIENTE_NOME), motivo: fr.motivoDoErro(e), credito: !!(e && e.extra && e.extra.codigo === 'credito') });
			}
			estado.feitos += 1;
			await notificacao.atualizar(estado.notificacao, { parametros: estado, mensagem: `Faturando a ordem ${num(ordem.CODIGO)}: ${estado.feitos} de ${estado.total}.` }).catch(() => null);
		}

		// A ordem vira "F" só quando todos os pedidos (na de recebimentos, todos os títulos) têm nota (decisão 2)
		const restantes = (await (recebimentos ? rec().titulosDaOrdem(ordem.CODIGO) : pedidosDaOrdem(ordem.CODIGO))).filter((p) => !num(p.NOTA_DA_ORDEM));
		estado.restantes = restantes.length;
		let faturada = false;
		if (!restantes.length) {
			await b.executar(`UPDATE ${b.PRI()}.ordens_fatur SET SITUACAO = 'F' WHERE CODIGO = :codigo AND SITUACAO = 'A'`, { codigo: num(ordem.CODIGO) });
			faturada = true;
		}
		estado.situacao_ordem = faturada ? 'F' : 'A';
		if (estado.notas.length) {
			await auditoria.registrar(req, {
				tabela: 'ordens_fatur', entidade: 'Ordem de faturamento', registroId: helper.verificarCodificarPk(num(ordem.CODIGO)), acao: 'A',
				rotulos: { situacao: 'Situação', notas: 'Notas geradas' },
				antes: { situacao: regras.SITUACOES.A, notas: '' },
				depois: { situacao: regras.SITUACOES[faturada ? 'F' : 'A'], notas: estado.notas.map((x) => `${x.serie}-${x.numero} (pedido ${x.pedido})`).join(', ') },
				descricao: `Ordem ${num(ordem.CODIGO)} faturada pelo MaestriaTech: ${estado.notas.length} nota(s)${estado.pendencias.length ? `, ${estado.pendencias.length} pendência(s)` : ''}`,
			});
			await auditoria.logDesktop(req, '5', `FATURAMENTO DA ORDEM DE FATURAMENTO - Cód.: ${num(ordem.CODIGO)}; Notas: ${estado.notas.length}${estado.pendencias.length ? `; Pedidos não faturados: ${estado.pendencias.map((x) => x.pedido).join(', ')}` : ''} (MaestriaTech)`);
		}
		const titulo = faturada
			? `Ordem ${num(ordem.CODIGO)} faturada: ${estado.notas.length} nota(s)`
			: `Ordem ${num(ordem.CODIGO)}: ${estado.notas.length} nota(s), ${estado.pendencias.length} pendência(s)`;
		const mensagem = [
			`${estado.notas.length} nota(s) gerada(s)${estado.notas.length ? `: ${estado.notas.slice(0, 30).map((x) => `${x.serie}-${x.numero}`).join(', ')}${estado.notas.length > 30 ? '...' : ''}` : ''}.`,
			estado.pendencias.length ? `Não faturados: ${estado.pendencias.slice(0, 20).map((x) => `${x.titulo ? `título ${x.documento || x.titulo} do pedido ${x.pedido}` : `pedido ${x.pedido}`} (${x.motivo})`).join('; ')}. Abra a ordem e use "Faturar os pendentes" depois de resolver.` : '',
			estado.notas.length ? 'Transmita as notas pela tela da ordem (Transmitir as notas).' : '',
		].filter(Boolean).join(' ');
		await concluirExecucao(estado, { titulo, mensagem, situacao: estado.notas.length || !estado.pendencias.length ? 'C' : 'E' });
	} catch (e) {
		console.error(`Ordem de faturamento ${num(ordem.CODIGO)}: erro no faturamento em segundo plano:`, e);
		estado.erro = fr.motivoDoErro(e);
		await concluirExecucao(estado, { titulo: `Ordem ${num(ordem.CODIGO)}: faturamento interrompido`, mensagem: `${estado.notas.length} nota(s) gerada(s) antes do erro: ${estado.erro}`, situacao: 'E' });
	} finally {
		liberarTrava();
	}
}

/**
 * POST /ordem_faturamento/:id/faturar — confere a ordem (em aberto, dentro do escopo, sem outra execução), cria o aviso
 * "P" no sino e fatura em segundo plano os pedidos que ainda não têm nota da ordem (o mesmo serve para "Faturar os
 * pendentes"). corpo: { liberar_credito: [pedidos] } (031.08). Devolve { notificacao, total, pedidos }.
 */
async function iniciar(id, corpo, req) {
	const ordem = await ordemDoUsuario(id, req);
	const situacao = texto(ordem.SITUACAO);
	if (situacao !== 'A') throw new ErroOrdem('invalido', `A ordem ${num(ordem.CODIGO)} está ${situacao === 'F' ? 'faturada' : 'cancelada'}: só a ordem em aberto é faturada.`);
	const par = await parametros();
	const recebimentos = ehRecebimentos(ordem);
	const lista = recebimentos ? await rec().titulosDaOrdem(ordem.CODIGO) : await pedidosDaOrdem(ordem.CODIGO);
	const seriesMap = await series([ordem.SERIE]);
	const fora = fr.foraDoEscopo(ordem, { parametros: par, serie: seriesMap.get(num(ordem.SERIE)), pedidos: lista });
	if (fora.length) throw new ErroOrdem('invalido', fr.mensagemForaDoEscopo(fora), { fora_do_escopo: fora });
	const pedidos = lista.filter((p) => !num(p.NOTA_DA_ORDEM));
	if (!pedidos.length) throw new ErroOrdem('invalido', recebimentos ? 'Todos os títulos da ordem já foram faturados.' : 'Todos os pedidos da ordem já foram faturados.');
	const liberar = new Set((Array.isArray(corpo && corpo.liberar_credito) ? corpo.liberar_credito : []).map(num).filter(Boolean));
	if (liberar.size && !(await helper.verificarPermissao(PERMISSAO_LIBERAR.codigo, req.userId))) {
		throw new ErroOrdem('permissao', `Você não tem permissão para liberar a venda de cliente bloqueado.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_LIBERAR}</small>`, { permissao: PERMISSAO_LIBERAR.codigo });
	}

	const liberarTrava = travar(ordem.CODIGO, 'faturar');
	try {
		await encerrarAbandonadas(ordem.CODIGO);
		const estado = {
			operacao: 'faturar', ordem: num(ordem.CODIGO), total: pedidos.length, feitos: 0, notas: [], pendencias: [],
			inicio: notificacao.agora().dataHora, usuario: num(req.userId),
		};
		estado.notificacao = await notificacao.criar(req.userId, {
			tipo: TIPO_NOTIFICACAO, titulo: `Faturando a ordem ${num(ordem.CODIGO)}`, mensagem: `Faturando a ordem ${num(ordem.CODIGO)}: 0 de ${pedidos.length}.`,
			link: LINK(ordem.CODIGO), registroTabela: 'ordens_fatur', registroId: num(ordem.CODIGO), situacao: 'P', parametros: estado,
		});
		// Depois da resposta, no contexto desta requisição (mesma empresa e usuário)
		setImmediate(() => processar(estado, { ordem, pedidos, liberar, req, liberarTrava }));
		return {
			notificacao: estado.notificacao, total: pedidos.length, pedidos: [...new Set(pedidos.map((p) => num(p.CODIGO)))],
			...(recebimentos ? { titulos: pedidos.map((p) => num(p.TITULO)) } : {}),
			message: `Faturamento da ordem ${num(ordem.CODIGO)} iniciado: ${pedidos.length} ${recebimentos ? 'título(s)' : 'pedido(s)'}. O sino avisa quando terminar.`,
		};
	} catch (e) {
		liberarTrava();
		throw e;
	}
}

module.exports = {
	PERMISSAO_LIBERAR, TIPO_NOTIFICACAO, HORAS_ABANDONO, LINK, previa, iniciar, andamento, processar, travar, emExecucao, lerOrdem, ordemDoUsuario,
	pedidosDaOrdem, notasDaOrdem, ajustarPedido, ganchosDaOrdem, nbsDaOrdem, corpoDoPedido, encerrarAbandonadas, concluirExecucao, avisoNbs,
	parametros, ehRecebimentos,
};
