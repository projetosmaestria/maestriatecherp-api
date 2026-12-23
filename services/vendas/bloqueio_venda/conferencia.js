const b = require('../../financeiro/baixa/banco');
const repositorio = require('./repositorio');
const regras = require('./conferencia_regras');

/*
 * Conferência do bloqueio de venda ao FATURAR um pedido de venda, como o desktop em
 * TPedidoUtils.validarParaFaturamento (VENDAS/objetos/uPedidoUtils.pas): item em permuta, TClienteUtils.BloqueiaVenda
 * (Bloq 'V' = etapa "Finalizar pedido", colunas FIN_PED_MSG/FIN_PED_BLOQ), as exceções de bloqueio
 * (TClienteUtils.LiberaVenda, Local 'FP' = FIN_PEDIDO) e, com o parâmetro do sistema BLOQUEAR_GRUPO, o grupo do
 * cliente (TClienteUtils.BloqueiaVendaRedeGrupo). Só leituras; as decisões ficam em conferencia_regras.js.
 *
 * A liberação manual (017.21, supervisor ou "Permitir a liberação manual") fica com quem chama: aqui só se informa
 * se a venda está barrada e se os parâmetros permitem a liberação manual.
 */

const CODIGOS_TABELA_AUSENTE = ['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'];
const tabelaAusente = (e) => CODIGOS_TABELA_AUSENTE.includes(e && ((e.original && e.original.code) || (e.parent && e.parent.code) || e.code));
const SEM_DATA = (c) => `(${c} IS NULL OR ${c} <= '1900-01-01')`;
const num = (v) => Number(v) || 0;
const nuloOuNumero = (v) => (v === null || v === undefined ? null : Number(v));
// Título em aberto como o desktop (VALOR_PAGO = 0, sem caução, fora de agrupamento)
const RECEBER_ABERTO = (a = '') => `${a}VALOR_PAGO = 0 AND ${SEM_DATA(`${a}CAUCAO`)} AND IFNULL(${a}AGRUP_DESTINO, 0) = 0`;

/** Parâmetros de bloqueio (null quando o banco não tem a tabela: nada bloqueia). */
async function parametros(tr) {
	try {
		return await repositorio.ler(tr);
	} catch (e) {
		if ((e instanceof b.ErroBaixa && e.status === 422) || tabelaAusente(e)) return null;
		throw e;
	}
}

/** Dados do cliente que a conferência usa (só as consultas que os parâmetros pedem). */
async function dadosCliente(p, { cliente, pedido, pedidos = [] }, tr) {
	const c = p.campos;
	const [cli] = await b.consultar(`SELECT BLOQUEADO, ATIVO, DIAS_BLOQUEIO, LIMITE_CREDITO, REDE_GRUPO, ESTADO, FIS_JUR, CONSUMIDOR_FINAL, ATIV_EMPR,
		IF(SERASA_ATUALIZADO > '1900-01-01', DATEDIFF(CURDATE(), SERASA_ATUALIZADO), NULL) AS DIAS_SERASA
		FROM ${b.PUB()}.cad_clie WHERE CODIGO = :cliente`, { cliente }, tr);
	const l = cli || {};
	const d = {
		cliente: {
			bloqueado: l.BLOQUEADO, ativo: l.ATIVO, diasBloqueio: num(l.DIAS_BLOQUEIO), limiteCredito: num(l.LIMITE_CREDITO), diasSerasa: nuloOuNumero(l.DIAS_SERASA),
			redeGrupo: num(l.REDE_GRUPO), estado: l.ESTADO, pessoa: String(l.FIS_JUR || '').charAt(0), consumidorFinal: String(l.CONSUMIDOR_FINAL || '').charAt(0),
			atividade: String(l.ATIV_EMPR || '').charAt(0),
		},
		maiorAtraso: null, diasSemComprar: null, cheques: {}, receber: {}, pedidosAbertos: 0, sucata: {},
	};

	if (regras.limiteAtraso(d.cliente.diasBloqueio, c.dias_atraso) > 0) {
		const [a] = await b.consultar(`SELECT MAX(DATEDIFF(CURDATE(), VENCIMENTO)) AS dias FROM ${b.FIN()}.ct_receb
			WHERE CLIENTE = :cliente AND ${RECEBER_ABERTO()} AND VENCIMENTO > '1900-01-01' AND VENCIMENTO < CURDATE()`, { cliente }, tr);
		d.maiorAtraso = nuloOuNumero(a && a.dias);
	}
	if (c.dias_sem_comprar > 0) {
		const [n] = await b.consultar(`SELECT DATEDIFF(CURDATE(), MAX(DATA_EMISSAO)) AS dias FROM ${b.PRI()}.cad_nf
			WHERE CANCELADA = 'N' AND CLI_FOR = 'C' AND CODIGO_CLI_FOR = :cliente AND DATA_EMISSAO > '1900-01-01'`, { cliente }, tr);
		d.diasSemComprar = nuloOuNumero(n && n.dias);
	}

	const credito = regras.comparaCredito(p, d.cliente.limiteCredito);
	if (c.cheques_carteira > 0 || c.cheques_devolvidos === 'S' || (credito && (c.comparar_cheques_carteira === 'S' || c.comparar_cheques_devolvidos === 'S'))) {
		const SUBST = `FROM ${b.FIN()}.cheques q INNER JOIN ${b.FIN()}.ct_receb r ON r.CODIGO = q.RECEB_SUBST
			WHERE q.SITUACAO = 'S' AND q.ALINEA <> 0 AND r.VALOR_PAGO = 0 AND ${SEM_DATA('r.CARTORIO')} AND ${SEM_DATA('r.CAUCAO')} AND ${SEM_DATA('r.INADIMPLENCIA')}
			AND IFNULL(r.AGRUP_DESTINO, 0) = 0 AND r.CLIENTE = :cliente`;
		const DEPOS = `FROM ${b.FIN()}.cheques q INNER JOIN ${b.FIN()}.mv_conta mv ON mv.CODIGO = q.CHAVE_MVTO
			WHERE q.SITUACAO = 'D' AND q.ALINEA <> 0 AND mv.CONCILIADO = 'N' AND q.CLIENTE = :cliente`;
		const [q] = await b.consultar(`SELECT
			(SELECT IFNULL(SUM(VALOR), 0) FROM ${b.FIN()}.cheques WHERE SITUACAO = 'C' AND CLIENTE = :cliente) AS carteira_total,
			(SELECT IFNULL(SUM(VALOR), 0) FROM ${b.FIN()}.cheques WHERE SITUACAO = 'C' AND ALINEA = 0 AND CLIENTE = :cliente) AS carteira,
			(SELECT COUNT(*) FROM ${b.FIN()}.cheques WHERE SITUACAO = 'C' AND ALINEA <> 0 AND CLIENTE = :cliente) AS devolvidos_qtd,
			(SELECT IFNULL(SUM(VALOR), 0) FROM ${b.FIN()}.cheques WHERE SITUACAO = 'C' AND ALINEA <> 0 AND CLIENTE = :cliente) AS devolvidos,
			(SELECT COUNT(*) ${SUBST}) AS substituidos_qtd, (SELECT IFNULL(SUM(q.VALOR), 0) ${SUBST}) AS substituidos,
			(SELECT COUNT(*) ${DEPOS}) AS depositados_qtd, (SELECT IFNULL(SUM(q.VALOR), 0) ${DEPOS}) AS depositados`, { cliente }, tr);
		d.cheques = {
			carteiraTotal: num(q.carteira_total), carteira: num(q.carteira), devolvidosQtd: num(q.devolvidos_qtd), devolvidos: num(q.devolvidos),
			substituidosQtd: num(q.substituidos_qtd), substituidos: num(q.substituidos), depositadosQtd: num(q.depositados_qtd), depositados: num(q.depositados),
		};
	}

	if (credito && (c.comparar_a_vencer === 'S' || c.comparar_vencidos === 'S')) {
		const [r] = await b.consultar(`SELECT
			(SELECT IFNULL(SUM(VALOR), 0) FROM ${b.FIN()}.ct_receb WHERE CLIENTE = :cliente AND VALOR_PAGO = 0 AND IFNULL(AGRUP_DESTINO, 0) = 0
				AND VENCIMENTO >= CURDATE()) AS a_vencer,
			(SELECT IFNULL(SUM(VALOR), 0) FROM ${b.FIN()}.ct_receb WHERE CLIENTE = :cliente AND ${RECEBER_ABERTO()} AND ${SEM_DATA('INADIMPLENCIA')}
				AND ${SEM_DATA('CARTORIO')} AND VENCIMENTO < CURDATE() - INTERVAL :dias DAY) AS vencidos`, { cliente, dias: num(c.dias_vencidos) }, tr);
		d.receber = { aVencer: c.comparar_a_vencer === 'S' ? num(r.a_vencer) : 0, vencidos: c.comparar_vencidos === 'S' ? num(r.vencidos) : 0 };
	}

	if (credito && c.comparar_pedidos_abertos === 'S') {
		// Com "Pedido atual" marcado, este pedido sai dos pedidos em aberto (o desktop o contava duas vezes)
		// Com vários pedidos na mesma nota (etapa 3 do faturamento de saída), todos eles saem dos pedidos em aberto
		const atual = c.comparar_pedido_atual === 'S';
		const outros = atual ? (pedidos || []).map(num).filter(Boolean) : [];
		const repl = { cliente, excluir: atual ? num(pedido) : 0, outros: outros.length ? outros : [0] };
		const SINAL = "IF(o.TIPO = '5', -1, 1)";
		const [o] = await b.consultar(`SELECT
			(SELECT IFNULL(SUM(o.TOTAL_GERAL * ${SINAL}), 0) FROM ${b.PRI()}.cad_orca o WHERE o.SITUACAO = 'AI' AND o.CLIENTE = :cliente AND o.CODIGO <> :excluir AND o.CODIGO NOT IN (:outros)) AS ai,
			(SELECT IFNULL(SUM(((i.QUANTIDADE * i.UNITARIO) - i.DESCONTO) * ${SINAL}), 0) FROM ${b.PRI()}.pro_orca i INNER JOIN ${b.PRI()}.cad_orca o ON o.CODIGO = i.ORCAMENTO
				WHERE o.SITUACAO = 'AP' AND i.APROVADO IN ('A', 'P') AND o.CLIENTE = :cliente AND o.CODIGO <> :excluir AND o.CODIGO NOT IN (:outros)) AS ap_produtos,
			(SELECT IFNULL(SUM(((s.QUANTIDADE * s.UNITARIO) - s.DESCONTO) * ${SINAL}), 0) FROM ${b.PRI()}.ser_orca s INNER JOIN ${b.PRI()}.cad_orca o ON o.CODIGO = s.ORCAMENTO
				WHERE o.SITUACAO = 'AP' AND s.APROVADO = 'A' AND o.CLIENTE = :cliente AND o.CODIGO <> :excluir AND o.CODIGO NOT IN (:outros)) AS ap_servicos,
			(SELECT IFNULL(SUM(((IF(i.QTDE_SEPARADA > (i.QUANTIDADE - i.QTDE_MOV), i.QTDE_SEPARADA, i.QUANTIDADE - i.QTDE_MOV) * i.UNITARIO) - i.DESCONTO) * ${SINAL}), 0) FROM ${b.PRI()}.pro_orca i
				INNER JOIN ${b.PRI()}.cad_orca o ON o.CODIGO = i.ORCAMENTO WHERE o.SITUACAO = 'FP' AND i.APROVADO IN ('A', 'P') AND o.CLIENTE = :cliente AND o.CODIGO <> :excluir AND o.CODIGO NOT IN (:outros)) AS fp_produtos,
			(SELECT IFNULL(SUM((((s.QUANTIDADE - s.QTDE_MOV) * s.UNITARIO) - s.DESCONTO) * ${SINAL}), 0) FROM ${b.PRI()}.ser_orca s INNER JOIN ${b.PRI()}.cad_orca o ON o.CODIGO = s.ORCAMENTO
				WHERE o.SITUACAO = 'FP' AND s.APROVADO = 'A' AND o.CLIENTE = :cliente AND o.CODIGO <> :excluir AND o.CODIGO NOT IN (:outros)) AS fp_servicos`, repl, tr);
		d.pedidosAbertos = Math.round((num(o.ai) + num(o.ap_produtos) + num(o.ap_servicos) + num(o.fp_produtos) + num(o.fp_servicos)) * 100) / 100;
	}

	if (c.controle_sucata === 'S') {
		try {
			const [s] = await b.consultar(`SELECT
				(SELECT IFNULL(SUM(CASE TIPO_MOVIMENTO WHEN 'CREDITO' THEN QUANTIDADE WHEN 'DEBITO' THEN -QUANTIDADE ELSE 0 END), 0)
					FROM ${b.PRI()}.lancamento_sucata WHERE CLIENTE_ID = :cliente AND DATA_LANCAMENTO < NOW()) AS saldo,
				(SELECT COUNT(*) FROM ${b.PRI()}.lancamento_sucata WHERE CLIENTE_ID = :cliente AND TIPO_MOVIMENTO = 'DEBITO'
					AND COALESCE(DATA_VENCIMENTO_ALTERADO, DATA_VENCIMENTO_ORIGINAL) < CURDATE() - INTERVAL :dias DAY) AS debitos_vencidos`,
			{ cliente, dias: num(c.dias_atraso) }, tr);
			d.sucata = { saldo: num(s.saldo), debitosVencidos: num(s.debitos_vencidos) };
		} catch (e) {
			if (!tabelaAusente(e)) throw e;
		}
	}
	return d;
}

/** Outros clientes do mesmo grupo (BloqueiaVendaRedeGrupo), com o que a conferência usa. */
async function outrosDoGrupo(grupo, cliente, tr) {
	const linhas = await b.consultar(`SELECT c.CODIGO, c.BLOQUEADO, c.ATIVO, c.DIAS_BLOQUEIO,
		(SELECT COUNT(*) FROM ${b.FIN()}.cheques q WHERE q.SITUACAO = 'C' AND q.ALINEA <> 0 AND q.CLIENTE = c.CODIGO) AS CHEQUES_DEVOLVIDOS,
		(SELECT MAX(DATEDIFF(CURDATE(), r.VENCIMENTO)) FROM ${b.FIN()}.ct_receb r WHERE r.CLIENTE = c.CODIGO AND ${RECEBER_ABERTO('r.')}
			AND r.VENCIMENTO > '1900-01-01' AND r.VENCIMENTO < CURDATE()) AS MAIOR_ATRASO
		FROM ${b.PUB()}.cad_clie c WHERE c.REDE_GRUPO = :grupo AND c.CODIGO <> :cliente ORDER BY c.CODIGO`, { grupo, cliente }, tr);
	return linhas.map((l) => ({
		codigo: Number(l.CODIGO), bloqueado: l.BLOQUEADO, ativo: l.ATIVO, diasBloqueio: num(l.DIAS_BLOQUEIO), chequesDevolvidos: num(l.CHEQUES_DEVOLVIDOS),
		maiorAtraso: nuloOuNumero(l.MAIOR_ATRASO),
	}));
}

/** Exceções ativas da etapa (padrão: "Finalizar pedido"), com os itens das listas (vazio quando o banco não tem as tabelas). */
async function excecoesDaEtapa(tr, etapa) {
	try {
		const colunas = await b.consultar(`SELECT * FROM ${b.PRI()}.regras_liberacao WHERE CODIGO <> 0 AND ATIVO = 'S' AND ${regras.colunaExcecao(etapa)} = 'S' ORDER BY CODIGO`, {}, tr);
		if (!colunas.length) return [];
		const itens = await b.consultar(`SELECT REGRA, TIPO, COD_ITEM, AUX FROM ${b.PRI()}.itens_regra_liberacao WHERE REGRA IN (:codigos)`,
			{ codigos: colunas.map((c) => c.CODIGO) }, tr);
		return colunas.map((c) => ({
			colunas: c,
			itens: itens.filter((i) => Number(i.REGRA) === Number(c.CODIGO)).map((i) => ({ tipo: i.TIPO, codigo: Number(i.COD_ITEM), aux: num(i.AUX) })),
		}));
	} catch (e) {
		if (tabelaAusente(e)) return [];
		throw e;
	}
}

/** Contexto das exceções: cliente (regiões, domínio...), produtos e serviços com os dados do cadastro. */
async function contextoExcecoes(dados, entrada, tr) {
	const { cliente, empresa } = entrada;
	const geo = await b.consultar(`SELECT cs.SUBREGIAO, sr.REGIAO FROM ${b.PUB()}.clientes_subregiao cs LEFT JOIN ${b.PUB()}.subregioes sr ON sr.CODIGO = cs.SUBREGIAO
		WHERE cs.CLIENTE = :cliente`, { cliente }, tr);
	const [emp] = num(empresa) ? await b.consultar(`SELECT ESTADO FROM ${b.PRI()}.empresas WHERE FILIAL = :empresa`, { empresa: num(empresa) }, tr) : [];
	const codigosProd = [...new Set((entrada.itens || []).map((i) => num(i.produto)).filter(Boolean))];
	const codigosServ = [...new Set((entrada.servicos || []).map((s) => num(typeof s === 'object' ? s.servico : s)).filter(Boolean))];
	const prods = codigosProd.length ? await b.consultar(`SELECT CODIGO, GRUPO, SUBGRUPO, MARCA, CLASS_FISCAL, TIPO FROM ${b.PUB()}.cad_prod WHERE CODIGO IN (:codigos)`, { codigos: codigosProd }, tr) : [];
	const forns = codigosProd.length ? await b.consultar(`SELECT PRODUTO, FORNECEDOR FROM ${b.PRI()}.for_prod WHERE PRODUTO IN (:codigos)`, { codigos: codigosProd }, tr) : [];
	const servs = codigosServ.length ? await b.consultar(`SELECT CODIGO, GRUPO FROM ${b.PUB()}.cad_serv WHERE CODIGO IN (:codigos)`, { codigos: codigosServ }, tr) : [];

	const porProduto = new Map(prods.map((p) => [Number(p.CODIGO), p]));
	const produtos = [];
	const vistos = new Set();
	for (const i of entrada.itens || []) {
		const codigo = num(i.produto);
		const chave = `${codigo}/${num(i.tabela)}`;
		if (!codigo || vistos.has(chave)) continue;
		vistos.add(chave);
		const p = porProduto.get(codigo) || {};
		produtos.push({
			codigo, tabela: num(i.tabela), grupo: num(p.GRUPO), subgrupo: num(p.SUBGRUPO), marca: num(p.MARCA), classFiscal: num(p.CLASS_FISCAL), tipoProduto: num(p.TIPO),
			fornecedores: forns.filter((f) => Number(f.PRODUTO) === codigo).map((f) => num(f.FORNECEDOR)),
		});
	}
	const porServico = new Map(servs.map((s) => [Number(s.CODIGO), s]));
	const servicos = codigosServ.map((codigo) => ({ codigo, grupo: num((porServico.get(codigo) || {}).GRUPO) }));

	const cli = dados.cliente;
	const base = {
		pedido: num(entrada.pedido), cliente: num(cliente), regioes: geo.map((g) => num(g.REGIAO)).filter(Boolean), subregioes: geo.map((g) => num(g.SUBREGIAO)).filter(Boolean),
		dominio: regras.dominio(emp && emp.ESTADO, cli.estado), pessoa: cli.pessoa, consumidorFinal: cli.consumidorFinal, atividade: cli.atividade,
		centroCusto: num(entrada.centroCusto), filial: num(empresa), transacao: 0, serie: 0, formaPagamento: num(entrada.formaPagamento),
		hoje: b.agora().data, valor: num(entrada.total),
	};
	return { base, produtos, servicos };
}

/**
 * Confere o bloqueio de venda ao faturar o pedido.
 * Entrada: { pedido, pedidos? (vários na mesma nota), cliente, redeGrupo, centroCusto, empresa (filial), formaPagamento, vendedores: [códigos],
 *            itens: [{ produto, tabela, permuta }], total, descontoProdutosPct, descontoServicosPct,
 *            servicos (opcional): [códigos dos serviços aprovados],
 *            soGrupo (opcional): nota sem nenhum item aprovado (só cortesia, garantia ou repasse direto): confere só o grupo }
 * Devolve { bloqueado, motivos, aviso, excecao, permiteLiberacaoManual, recusado }:
 *   bloqueado: a venda fica barrada até alguém liberar (ou, com `recusado`, não pode ser faturada: item em permuta);
 *   aviso: só mostrar os motivos, sem barrar; excecao: código da exceção de bloqueio que liberou a venda.
 */
async function conferirFaturamento(entrada, { transaction } = {}) {
	const permuta = regras.motivoPermuta((entrada || {}).itens);
	if (permuta) return { ...resultadoVazio(), bloqueado: true, recusado: true, motivos: [permuta] };
	return conferirEtapa(entrada, { transaction, etapa: 'fin_pedido' });
}

const resultadoVazio = () => ({ bloqueado: false, motivos: [], aviso: false, excecao: null, permiteLiberacaoManual: false, recusado: false });

/**
 * A mesma conferência em outra etapa da venda (campos.MOMENTOS), sem a regra da permuta, que é só do faturamento.
 * Orçamento: 'orcamento_inicio' (escolha do cliente, ainda sem itens), 'orcamento_fim' (gravar) e 'fin_orcamento'
 * (finalizar). Entrada e resposta de conferirFaturamento.
 */
async function conferirEtapa(entrada, { transaction, etapa } = {}) {
	const tr = transaction || null;
	const e = entrada || {};
	const resultado = resultadoVazio();

	const p = await parametros(tr);
	const cliente = num(e.cliente);
	if (!p || !cliente || !regras.etapaLigada(p, etapa)) return resultado;
	resultado.permiteLiberacaoManual = p.campos.liberacao_manual === 'S';
	const exibirMotivos = p.campos.exibir_motivos === 'S';

	// 1. Cliente (BloqueiaVenda) e as exceções que liberam cada item (LiberaVenda)
	const dados = await dadosCliente(p, { cliente, pedido: e.pedido, pedidos: e.pedidos }, tr);
	const avaliacao = regras.avaliarCliente(p, dados, { total: e.total, descontoProdutosPct: e.descontoProdutosPct, descontoServicosPct: e.descontoServicosPct });
	const quando = regras.momento(p, avaliacao.bloqueado, etapa);
	let barra = false;
	let avisa = false;
	if (quando.exibe && !e.soGrupo) {
		const lista = await excecoesDaEtapa(tr, etapa);
		const ctx = await contextoExcecoes(dados, e, tr);
		const vendedores = [...new Set((e.vendedores || []).map(num).filter(Boolean))];
		// Escolha do cliente, sem itens: o desktop procura a exceção com o produto zerado (só as que valem para todos)
		const semItens = !ctx.produtos.length && !ctx.servicos.length && etapa !== 'fin_pedido';
		const produtosCtx = semItens ? [{ codigo: 0, tabela: 0, fornecedores: [] }] : ctx.produtos;
		const lib = regras.liberarPorExcecao(lista, { ...ctx.base, etapa }, { produtos: produtosCtx, servicos: ctx.servicos, vendedores });
		if (lib.liberado) {
			resultado.excecao = lib.excecao;
		} else {
			resultado.motivos.push(...(exibirMotivos ? avaliacao.motivos : ['Cliente bloqueado.']));
			if (lib.produtos.length && !semItens) resultado.motivos.push(`Nenhuma exceção de bloqueio libera a venda do(s) produto(s): ${lib.produtos.join(', ')}.`);
			if (lib.servicos.length) resultado.motivos.push(`Nenhuma exceção de bloqueio libera a venda do(s) serviço(s): ${lib.servicos.join(', ')}.`);
			if (quando.barra) barra = true; else avisa = true;
		}
	}

	// 2. Grupo do cliente (BloqueiaVendaRedeGrupo): só com BLOQUEAR_GRUPO; as exceções não liberam
	const grupo = num(e.redeGrupo) || dados.cliente.redeGrupo;
	if (p.bloqueio_grupo && grupo > 0) {
		const g = regras.avaliarGrupo(p, await outrosDoGrupo(grupo, cliente, tr));
		const etapaGrupo = regras.momento(p, g.bloqueado, etapa);
		if (etapaGrupo.exibe) {
			resultado.motivos.push(...(exibirMotivos ? g.motivos : [`Cliente(s) do mesmo grupo com pendência: ${g.clientes.map((c) => String(c).padStart(5, '0')).join(', ')}.`]));
			if (etapaGrupo.barra) barra = true; else avisa = true;
		}
	}

	resultado.bloqueado = barra;
	resultado.aviso = !barra && avisa;
	return resultado;
}

module.exports = { conferirFaturamento, conferirEtapa, dadosCliente, outrosDoGrupo, excecoesDaEtapa, contextoExcecoes };
