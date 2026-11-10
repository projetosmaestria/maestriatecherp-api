const b = require('../baixa/banco');
const { ErroLink, T, texto, n } = require('./comum');

/*
 * Cartão usado na baixa do link pago com crédito ou débito (uCartaoLinkPagamentoUtils.pas e uBaixaCartaoLinkPagamento.pas):
 *   1) o cartão informado pelo usuário para o link (CARTAO_CONTA_ID + CARTAO_ITEM, ativo);
 *   2) senão, a escolha automática entre os cartões ativos das contas da empresa: mesmo tipo (débito D sem voucher nem
 *      bandeira PIX; crédito C sem voucher), faixa de parcelas (PARCELA_INICIAL..PARCELA_FINAL) com as parcelas pagas, a
 *      bandeira informada pelo gateway (VISA, MASTER/MASTERCARD, ELO, AMEX/AMERICAN, HIPER/HIPERCARD, CABAL, MAESTRO,
 *      DINERS; sem nenhum da bandeira, os sem bandeira vinculada) e, entre os restantes, a menor faixa de parcelas —
 *      só vale se sobrar exatamente um.
 * Quando o sistema não decide sozinho, a tela pergunta qual cartão usar (definirCartao grava a escolha no link).
 */

const CHAVES = [
	['VISA', ['VISA']], ['MASTER', ['MASTER', 'MASTERCARD']], ['MAESTRO', ['MAESTRO']], ['ELO', ['ELO']], ['AMEX', ['AMEX', 'AMERICAN']],
	['HIPERCARD', ['HIPER', 'HIPERCARD']], ['CABAL', ['CABAL']], ['DINERS', ['DINERS']],
];

/** Chaves de bandeira encontradas no texto (chavesBandeira do desktop). */
function chavesBandeira(valor) {
	const encontradas = new Set();
	for (const palavra of String(valor || '').toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean)) {
		const chave = CHAVES.find(([, nomes]) => nomes.includes(palavra));
		if (chave) encontradas.add(chave[0]);
	}
	return encontradas;
}

const FILTRO = {
	DEBITO: "AND C.TIPO_CAR = 'D' AND IFNULL(C.VOUCHER, 'N') <> 'S' AND IFNULL(B.TIPO, '') <> '06'",
	CREDITO: "AND C.TIPO_CAR = 'C' AND IFNULL(C.VOUCHER, 'N') <> 'S'",
};

/** Cartões possíveis da empresa para o método e as parcelas (com a largura da faixa e a bandeira vinculada). */
async function candidatos(t, { empresa, metodo, parcelas }) {
	const linhas = await b.consultar(`SELECT C.CODIGO AS codigo, C.CONTA AS conta, C.CARTAO AS item, TRIM(C.NOME) AS nome, IFNULL(C.BANDEIRA_ID, 0) AS bandeira_id,
			TRIM(IFNULL(B.NOME, '')) AS bandeira_nome, (C.PARCELA_FINAL - C.PARCELA_INICIAL) AS largura, C.PARCELA_INICIAL AS parcela_inicial,
			C.PARCELA_FINAL AS parcela_final, IFNULL(C.JUROS, 0) AS taxa, TRIM(M.NOME) AS conta_nome
		FROM ${b.FIN()}.ct_cartao C
		JOIN ${b.FIN()}.ct_mvto M ON M.CODIGO = C.CONTA
		LEFT JOIN ${b.FIN()}.ct_cartao_bandeira B ON B.ID = C.BANDEIRA_ID
		WHERE M.FILIAL = :empresa AND C.ATIVO = 'S' ${FILTRO[metodo] || 'AND 1 = 0'} AND :parcelas BETWEEN C.PARCELA_INICIAL AND C.PARCELA_FINAL
		ORDER BY C.CONTA, C.CARTAO`, { empresa: n(empresa), parcelas: Math.max(1, n(parcelas)) }, t).catch((erro) => {
		// Banco sem as colunas de parcelas/bandeira do cartão (scripts do desktop não aplicados): sem escolha automática
		if (/Unknown column|doesn't exist/i.test(erro.message)) return [];
		throw erro;
	});
	return linhas.map((l) => ({ ...l, nome: texto(l.nome), bandeira_nome: texto(l.bandeira_nome), conta_nome: texto(l.conta_nome), largura: n(l.largura) }));
}

/** Escolha automática (buscarCartaoFiltrado do desktop, sem banco): devolve o código do cartão ou 0. */
function escolherCartao(lista, bandeira) {
	if (!lista.length) return 0;
	let usar = lista;
	if (String(bandeira || '').trim()) {
		const doPagamento = chavesBandeira(bandeira);
		const daBandeira = lista.filter((c) => [...chavesBandeira(c.bandeira_nome)].some((k) => doPagamento.has(k)));
		usar = daBandeira.length ? daBandeira : lista.filter((c) => !(n(c.bandeira_id) > 0));
	}
	if (!usar.length) return 0;
	const menor = Math.min(...usar.map((c) => c.largura));
	const empatados = usar.filter((c) => c.largura === menor);
	return empatados.length === 1 ? n(empatados[0].codigo) : 0;
}

const parcelasDo = (link) => (link.metodo === 'DEBITO' ? 1 : Math.max(1, n(link.parcelas_pagas)));

/**
 * Cartão da baixa do link: { codigo } quando definido (escolhido pelo usuário ou automático) ou { pendente: true, opcoes }
 * quando o usuário precisa escolher. Link sem crédito/débito: { codigo: 0 }.
 */
async function resolver(t, link) {
	if (!['CREDITO', 'DEBITO'].includes(link.metodo)) return { codigo: 0 };
	if (n(link.cartao_conta_id) > 0) {
		const [c] = await b.consultar(`SELECT CODIGO AS codigo FROM ${b.FIN()}.ct_cartao WHERE CONTA = :conta AND CARTAO = :item AND ATIVO = 'S'`,
			{ conta: n(link.cartao_conta_id), item: n(link.cartao_item) }, t);
		if (!c) throw new ErroLink(409, `O cartão ${link.cartao_item} da conta ${link.cartao_conta_id} informado para este link não existe ou está inativo no cadastro de cartões. Informe outro cartão.`, { pendente: 'cartao' });
		return { codigo: n(c.codigo), escolhido: true };
	}
	const lista = await candidatos(t, { empresa: link.empresa_id, metodo: link.metodo, parcelas: parcelasDo(link) });
	const codigo = escolherCartao(lista, link.bandeira);
	if (codigo > 0) return { codigo, automatico: true };
	return { pendente: true, opcoes: await opcoes(link) };
}

/** Cartões que o usuário pode escolher (ativos, do tipo do pagamento, das contas da empresa do link). */
async function opcoes(link) {
	const tipo = link.metodo === 'DEBITO' ? 'D' : 'C';
	const linhas = await b.consultar(`SELECT C.CONTA AS conta, C.CARTAO AS item, TRIM(C.NOME) AS nome, IFNULL(C.JUROS, 0) AS taxa, TRIM(M.NOME) AS conta_nome,
			TRIM(IFNULL(B.NOME, '')) AS bandeira_nome
		FROM ${b.FIN()}.ct_cartao C JOIN ${b.FIN()}.ct_mvto M ON M.CODIGO = C.CONTA LEFT JOIN ${b.FIN()}.ct_cartao_bandeira B ON B.ID = C.BANDEIRA_ID
		WHERE C.ATIVO = 'S' AND C.TIPO_CAR = :tipo ${n(link.empresa_id) > 0 ? 'AND M.FILIAL = :empresa' : ''}
		ORDER BY M.NOME, C.NOME`, { tipo, empresa: n(link.empresa_id) }).catch(() => b.consultar(`SELECT C.CONTA AS conta, C.CARTAO AS item, TRIM(C.NOME) AS nome,
			IFNULL(C.JUROS, 0) AS taxa, TRIM(M.NOME) AS conta_nome, '' AS bandeira_nome
		FROM ${b.FIN()}.ct_cartao C JOIN ${b.FIN()}.ct_mvto M ON M.CODIGO = C.CONTA WHERE C.ATIVO = 'S' AND C.TIPO_CAR = :tipo ORDER BY M.NOME, C.NOME`, { tipo }));
	return {
		metodo: link.metodo, bandeira: link.bandeira, parcelas: parcelasDo(link), nsu: link.nsu, valor: link.valor_cobrado ?? link.valor_link,
		cartoes: linhas.map((l) => ({ conta: n(l.conta), item: n(l.item), nome: texto(l.nome), conta_nome: texto(l.conta_nome), bandeira: texto(l.bandeira_nome), taxa: Number(l.taxa) || 0 })),
	};
}

/** Grava o cartão escolhido pelo usuário no link (definirCartaoEscolhido). Devolve { antes, depois } para a auditoria. */
async function definirCartao(t, link, { conta, item }) {
	if (!['CREDITO', 'DEBITO'].includes(link.metodo)) throw new ErroLink(422, 'Este link não foi pago com cartão.');
	const [c] = await b.consultar(`SELECT C.TIPO_CAR AS tipo, C.ATIVO AS ativo, TRIM(C.NOME) AS nome, M.FILIAL AS filial
		FROM ${b.FIN()}.ct_cartao C LEFT JOIN ${b.FIN()}.ct_mvto M ON M.CODIGO = C.CONTA WHERE C.CONTA = :conta AND C.CARTAO = :item`, { conta: n(conta), item: n(item) }, t);
	if (!c) throw new ErroLink(422, `Cartão ${item} da conta ${conta} não encontrado no cadastro de cartões.`);
	if (c.ativo !== 'S') throw new ErroLink(422, 'O cartão escolhido está inativo no cadastro da conta.');
	if ((link.metodo === 'DEBITO' && c.tipo !== 'D') || (link.metodo === 'CREDITO' && c.tipo !== 'C')) {
		throw new ErroLink(422, `O cartão escolhido não é de ${link.metodo === 'DEBITO' ? 'débito' : 'crédito'}, como o pagamento.`);
	}
	if (n(link.empresa_id) > 0 && n(c.filial) > 0 && n(c.filial) !== n(link.empresa_id)) {
		throw new ErroLink(422, `O cartão escolhido é de uma conta da empresa ${c.filial}, mas o link é da empresa ${link.empresa_id}.`);
	}
	await b.executar(`UPDATE ${T.link()} SET CARTAO_CONTA_ID = :conta, CARTAO_ITEM = :item WHERE ID = :id`, { conta: n(conta), item: n(item), id: link.id }, t);
	return {
		antes: { cartao: link.cartao_conta_id ? `Conta ${link.cartao_conta_id}, cartão ${link.cartao_item}` : '' },
		depois: { cartao: `Conta ${n(conta)}, cartão ${n(item)} (${texto(c.nome)})` },
		log: `CARTAO ${n(item)} DA CONTA ${n(conta)} INFORMADO PELO USUARIO PARA A BAIXA DO LINK DE PAGAMENTO ${link.id}; Metodo: ${link.metodo}; Bandeira: ${link.bandeira}; Parcelas: ${parcelasDo(link)}; NSU: ${link.nsu}`,
	};
}

module.exports = { chavesBandeira, escolherCartao, candidatos, resolver, opcoes, definirCartao, parcelasDo };
