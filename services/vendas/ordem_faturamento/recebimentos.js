const b = require('../../financeiro/baixa/banco');
const gravacaoPedido = require('../faturar_pedido/gravacao');
const dadosPedido = require('../faturar_pedido/dados');
const fr = require('./faturar_regras');

/*
 * Faturar a ordem de recebimentos (330.04) pelo SAX Web — decisões R1–R4 de 20/12/2026,
 * docs/ordem_faturamento/03_recebimentos_cancelar.md. Como o desktop (OrdensFatur.pas l. 987-997 e 1323-1349; criarVinculo
 * l. 816-863; FuncoesVendas.pas Faturar com codigoRecebimento):
 *   - uma nota por título recebido (ct_receb) das parcelas ligadas à ordem (par_orca.ORDEM_FATUR), só com os serviços
 *     da parcela (parcela_servico_condicoes_orca → servico_condicoes_orcamento → ser_orca, como
 *     getCodigoServicoOrcamentoPorRecebimento, FuncoesVendas.pas l. 19408-19431); sem o vínculo da parcela com os itens,
 *     todos os serviços aprovados do pedido;
 *   - valor da nota: o do título (valor pago, quando recebido em parte), rateado nos serviços (faturar_regras.servicosNoValor);
 *   - o título fica ligado à nota pela CHAVE_MVTO (como o desktop) e nenhum título novo é gerado; a parcela do título é
 *     marcada como faturada (par_orca.FATURADO) e fica na ordem;
 *   - destinatário da ordem: "responsável financeiro" emite a nota no nome dele (CODIGO_RESPONSAVEL_FINANCEIRO, senão
 *     CLIENTE_FINANC), com o endereço do cadastro dele (o desktop: coalesce(CODIGO_RESPONSAVEL_FINANCEIRO, CLIENTE),
 *     FuncoesVendas.pas l. 3016-3019);
 *   - a nota não consome a quantidade do pedido e não muda a situação dele (núcleo em modo `recebimento`).
 * Parcela com produtos fica de fora ("fature no desktop"): o desktop movimenta o estoque da quantidade inteira a cada
 * parcela (defeito não copiado).
 */

const num = (v) => Number(v) || 0;
const texto = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? '')).trim();
const erro = (status, msg) => new gravacaoPedido.ErroFaturar(status, msg, [msg]);

/**
 * Títulos das parcelas ligadas à ordem, com o pedido, o cliente (região para a ordem das notas) e a nota que a ordem já
 * gerou para cada um (ct_receb.CHAVE_MVTO × fatur_ordem). Ordem das notas como o desktop (região → cliente → pedido).
 */
async function titulosDaOrdem(codigo, t = null) {
	const sql = (regiao) => `SELECT CR.CODIGO TITULO, IFNULL(CR.DOCUMENTO, '') DOCUMENTO, CR.VALOR, CR.VALOR_PAGO, IFNULL(CR.CHAVE_MVTO, 0) CHAVE_MVTO,
			DATE_FORMAT(CR.DATA_PGTO, '%Y-%m-%d') DATA_PGTO, PO.CODIGO PARCELA_ID, PO.PARCELA,
			O.CODIGO, O.TIPO, O.SITUACAO, O.FILIAL, O.CLIENTE, O.CLIENTE_FINANC, O.SERIE, DATE_FORMAT(O.DATA_PEDIDO, '%Y-%m-%d') DATA_PEDIDO, O.HORA_PEDIDO,
			IFNULL(C.NOME, '') CLIENTE_NOME,
			${regiao ? `(SELECT SR.REGIAO FROM ${b.PUB()}.clientes_subregiao CS JOIN ${b.PUB()}.subregioes SR ON SR.CODIGO = CS.SUBREGIAO WHERE CS.CLIENTE = O.CLIENTE ORDER BY CS.PRIOR LIMIT 1) REGIAO,` : '0 REGIAO,'}
			(SELECT FO.FATUR FROM ${b.PRI()}.fatur_ordem FO WHERE FO.ORDEM = :codigo AND FO.FATUR = CR.CHAVE_MVTO LIMIT 1) NOTA_DA_ORDEM
		FROM ${b.PRI()}.par_orca PO
		JOIN ${b.FIN()}.ct_receb CR ON CR.PARCELA_ID = PO.CODIGO
		JOIN ${b.PRI()}.cad_orca O ON O.CODIGO = PO.ORCAMENTO
		LEFT JOIN ${b.PUB()}.cad_clie C ON C.CODIGO = O.CLIENTE
		WHERE PO.ORDEM_FATUR = :codigo`;
	const linhas = await b.consultar(sql(true), { codigo: num(codigo) }, t).catch(() => b.consultar(sql(false), { codigo: num(codigo) }, t));
	// Mesmo pedido: títulos na ordem das parcelas
	return fr.ordenar(linhas).sort((a, z) => (num(a.CODIGO) === num(z.CODIGO) ? num(a.PARCELA) - num(z.PARCELA) || num(a.TITULO) - num(z.TITULO) : 0));
}

/** Itens do pedido ligados à parcela (códigos de ser_orca e pro_orca), pelo parcelamento por item do contrato/pedido. */
async function itensDaParcela(parcela, t = null) {
	const ligados = async (tipo) => {
		const [tab, item, cond] = tipo === 'S'
			? ['parcela_servico_condicoes_orca', 'ser_orca', ['servico_condicoes_orcamento', 'SERVICO_CONDICOES_ORCA', 'SERVICO']]
			: ['parcela_produto_condicoes_orca', 'pro_orca', ['produto_condicoes_orcamento', 'PRODUTO_CONDICOES_ORCA', 'PRODUTO']];
		const l = await b.consultar(`SELECT DISTINCT I.CODIGO FROM ${b.PRI()}.${tab} P
			JOIN ${b.PRI()}.${cond[0]} X ON X.CODIGO = P.${cond[1]}
			JOIN ${b.PRI()}.condicoes_orcamento CO ON CO.CODIGO = X.CONDICOES_ORCAMENTO
			JOIN ${b.PRI()}.${item} I ON I.ORCAMENTO = CO.ORCAMENTO AND I.${cond[2]} = X.${cond[2]}
			WHERE P.CODIGO_PARCELA_GERADA = :parcela`, { parcela: num(parcela) }, t).catch(() => []);
		return new Set(l.map((x) => num(x.CODIGO)));
	};
	const [servicos, produtos] = [await ligados('S'), await ligados('P')];
	return { servicos, produtos, vinculado: servicos.size > 0 || produtos.size > 0 };
}

/** Cliente (endereço) para a nota no nome do responsável financeiro. */
async function enderecoCliente(cliente, t = null) {
	const [c] = await b.consultar(`SELECT CODIGO, ENDERECO, NUMERO, COMPLEMENTO, BAIRRO, CIDADE, ESTADO, CEP, COD_CIDADE_IBGE
		FROM ${b.PUB()}.cad_clie WHERE CODIGO = :cliente`, { cliente: num(cliente) }, t).catch(() => []);
	return c || null;
}

/**
 * Ajusta o pedido lido (dados.carregar) para a nota de um título, sem gravar: só os serviços da parcela, com o valor do
 * título; sem frete/seguro; a parcela do título; o destinatário da ordem. Lança ErroFaturar 422 quando o título não
 * pode ser faturado pelo SAX Web. Devolve { titulo, valor, destinatario }.
 */
async function ajustarRecebimento(d, ordem, titulo, { transaction = null } = {}) {
	const p = d.pedido;
	const aprovados = (l, lista) => lista.includes(texto(l.APROVADO).toUpperCase()) && num(l.QUANTIDADE) > 0;
	const ligados = await itensDaParcela(titulo.PARCELA_ID, transaction);
	const produtos = d.produtos.filter((l) => aprovados(l, fr.PRODUTO_APROVADO) && (!ligados.vinculado || ligados.produtos.has(num(l.CODIGO))));
	if (produtos.length) throw erro(422, `A parcela ${num(titulo.PARCELA)} do pedido ${num(p.CODIGO)} tem produtos: a nota do recebimento com produtos continua no SAX desktop.`);
	const servicos = d.servicos.filter((l) => aprovados(l, ['A', 'C', 'G', 'N']) && (!ligados.vinculado || ligados.servicos.has(num(l.CODIGO))));
	if (!servicos.length) throw erro(422, `A parcela ${num(titulo.PARCELA)} do pedido ${num(p.CODIGO)} não tem serviço a faturar.`);
	const valor = fr.valorDoTitulo(titulo);
	if (!(valor > 0)) throw erro(422, `O título ${texto(titulo.DOCUMENTO) || num(titulo.TITULO)} está sem valor.`);
	// A quantidade inteira do serviço a cada parcela (a nota não consome o pedido)
	servicos.forEach((l) => { l.QTDE_MOV = 0; });
	fr.servicosNoValor(servicos, valor);
	d.produtos = [];
	d.servicos = servicos;
	d.parcelas = [{ CODIGO: num(titulo.PARCELA_ID), PARCELA: num(titulo.PARCELA), VALOR: valor }];
	Object.assign(p, { VALOR_FRETE: 0, VALOR_SEGURO: 0, TOTAL_GERAL: valor, DESC_ORDEM: 0 });

	let destinatario = num(p.CLIENTE);
	if (texto(ordem.DESTINATARIO_NOTA).toUpperCase() === 'RESPONSAVEL') {
		const resp = num(p.CODIGO_RESPONSAVEL_FINANCEIRO) || num(p.CLIENTE_FINANC);
		if (resp > 0 && resp !== num(p.CLIENTE)) {
			const c = await enderecoCliente(resp, transaction);
			if (!c) throw erro(422, `O responsável financeiro ${resp} do pedido ${num(p.CODIGO)} não foi encontrado no cadastro de clientes.`);
			Object.assign(p, {
				CLIENTE: resp, ENDERECO_CLI: texto(c.ENDERECO), NUMERO_CLI: texto(c.NUMERO), COMPLEMENTO_CLI: texto(c.COMPLEMENTO), BAIRRO_CLI: texto(c.BAIRRO),
				CIDADE_CLI: texto(c.CIDADE), ESTADO_CLI: texto(c.ESTADO), CEP_CLI: texto(c.CEP), CODIGO_IBGE_CLI: num(c.COD_CIDADE_IBGE) || p.CODIGO_IBGE_CLI,
			});
			destinatario = resp;
		}
	}
	// Nenhum título novo: o do recebimento é ligado à nota (sem o agrupamento do responsável)
	p.CLIENTE_FINANC = 0;
	return { titulo, valor, destinatario };
}

/**
 * Ganchos do modo ordem de recebimentos para o núcleo do faturar pedido, dentro da transação da nota: confere a ordem e
 * o título (travado), ajusta o pedido, não gera título (o do recebimento é o da nota) e grava os vínculos.
 */
function ganchosRecebimento(ordem, titulo, { lerOrdem, nbsDaOrdem, permissaoCredito }) {
	const contexto = {};
	return {
		aceitaContrato: true,
		recebimento: true,
		permissaoCredito,
		async aoCarregar(t, ds) {
			const o = await lerOrdem(ordem.CODIGO, t, { travarLinha: true });
			if (!o || texto(o.SITUACAO) !== 'A') throw erro(409, 'A ordem não está mais em aberto.');
			const [cr] = await b.consultar(`SELECT CR.CODIGO, IFNULL(CR.CHAVE_MVTO, 0) CHAVE_MVTO, CR.VALOR, CR.VALOR_PAGO, PO.ORDEM_FATUR
				FROM ${b.FIN()}.ct_receb CR JOIN ${b.PRI()}.par_orca PO ON PO.CODIGO = CR.PARCELA_ID
				WHERE CR.CODIGO = :titulo FOR UPDATE`, { titulo: num(titulo.TITULO) }, t);
			if (!cr || num(cr.ORDEM_FATUR) !== num(ordem.CODIGO)) throw erro(409, 'A parcela do título saiu da ordem depois da prévia.');
			if (num(cr.CHAVE_MVTO) > 0) throw erro(409, `O título já está ligado ao faturamento ${num(cr.CHAVE_MVTO)}.`);
			if (!(num(cr.VALOR_PAGO) > 0)) throw erro(422, 'O título ainda não foi recebido.');
			const d = ds[0];
			const campos = nbsDaOrdem(o, d.pedido);
			if (Object.keys(campos).length) {
				await b.executar(`UPDATE ${b.PRI()}.cad_orca SET ${Object.keys(campos).map((k) => `${k} = :${k}`).join(', ')} WHERE CODIGO = :pedido`, { ...campos, pedido: num(d.pedido.CODIGO) }, t);
				Object.assign(d.pedido, campos);
			}
			Object.assign(contexto, await ajustarRecebimento(d, o, { ...titulo, VALOR: cr.VALOR, VALOR_PAGO: cr.VALOR_PAGO }, { transaction: t }));
		},
		async titulos() {
			// Transação que gera financeiro: o título do recebimento é o da nota, nenhum outro é gerado (decisão R1)
			return {
				titulos: [{ codigo: num(titulo.TITULO), cliente: num(titulo.CLIENTE), parcela: num(titulo.PARCELA), valor: contexto.valor, documento: texto(titulo.DOCUMENTO), ligado: true }],
				regerada: false,
				avisos: [`O título ${texto(titulo.DOCUMENTO) || num(titulo.TITULO)} (já recebido) foi ligado à nota, sem gerar outro.`],
			};
		},
		async aposGravar(t, { nota }) {
			await b.executar(`INSERT IGNORE INTO ${b.PRI()}.fatur_ordem (FATUR, ORDEM) VALUES (:nota, :ordem)`, { nota, ordem: num(ordem.CODIGO) }, t);
			// Como o criarVinculo do desktop: o título recebido aponta para a nota
			await b.executar(`UPDATE ${b.FIN()}.ct_receb SET CHAVE_MVTO = :nota WHERE CODIGO = :titulo AND IFNULL(CHAVE_MVTO, 0) = 0`, { nota, titulo: num(titulo.TITULO) }, t);
			await b.executar(`UPDATE ${b.PRI()}.par_orca SET FATURADO = 'S' WHERE CODIGO = :parcela`, { parcela: num(titulo.PARCELA_ID) }, t);
		},
		contexto,
	};
}

/** Linha da prévia de um título: entra (valor = o do título), já faturado, ou fica de fora com o motivo. */
async function simularTitulo(ordem, l, { req, seriesMap, corpoDoPedido, nbsDaOrdem, permissaoCredito }) {
	const base = {
		titulo: num(l.TITULO), documento: texto(l.DOCUMENTO), parcela: num(l.PARCELA), pedido: num(l.CODIGO), tipo: texto(l.TIPO), contrato: texto(l.TIPO) === '4',
		situacao: texto(l.SITUACAO), cliente: num(l.CLIENTE), cliente_nome: texto(l.CLIENTE_NOME), data_pagamento: texto(l.DATA_PGTO),
		valor: fr.valorDoTitulo(l), entra: false, motivo: '', avisos: [], credito: null,
	};
	if (num(l.NOTA_DA_ORDEM)) return { ...base, faturado: true, nota: num(l.NOTA_DA_ORDEM), motivo: 'Já faturado por esta ordem.' };
	const motivo = fr.motivoTitulo(l);
	if (motivo) return { ...base, motivo };
	const d = await dadosPedido.carregar(num(l.CODIGO));
	if (!d) return { ...base, motivo: 'Pedido não encontrado.' };
	const corpo = corpoDoPedido(ordem, d.pedido, false);
	const serie = seriesMap.get(num(corpo.serie));
	if (fr.serieComunicacao(serie)) return { ...base, motivo: `A série ${texto(serie.NOME)} é de nota modelo 21/22: fature no SAX desktop.` };
	let c;
	let ctx;
	try {
		Object.assign(d.pedido, nbsDaOrdem(ordem, d.pedido));
		ctx = await ajustarRecebimento(d, ordem, l);
		c = await gravacaoPedido.conferirVarios([d], corpo, { req, ganchos: { aceitaContrato: true, recebimento: true } });
	} catch (e) {
		if (!(e instanceof gravacaoPedido.ErroFaturar)) throw e;
		return { ...base, motivo: fr.motivoDoErro(e) };
	}
	if (ctx.destinatario !== num(l.CLIENTE)) base.avisos.push(`Nota no nome do responsável financeiro (cliente ${ctx.destinatario}).`);
	try {
		await gravacaoPedido.conferirCredito([d], c, corpo, { req, permissao: permissaoCredito });
	} catch (e) {
		if (!(e instanceof gravacaoPedido.ErroFaturar)) throw e;
		base.credito = { bloqueado: true, motivos: (e.extra && e.extra.motivos) || e.erros || [], pode_liberar: !!(e.extra && e.extra.pode_liberar) };
		return { ...base, motivo: `Venda bloqueada para o cliente: ${(base.credito.motivos || []).join(' ')}`.trim() };
	}
	return { ...base, entra: true };
}

module.exports = { titulosDaOrdem, itensDaParcela, ajustarRecebimento, ganchosRecebimento, simularTitulo };
