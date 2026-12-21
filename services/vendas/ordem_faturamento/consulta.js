const b = require('../../financeiro/baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const helper = require('../../../utils/helper.util');
const filiais = require('../../../utils/filiais_usuario');
const colunasGrid = require('../../../utils/colunas_grid');
const db_principal = require('../../../databases/sq_principal');
const { compilar, sqlComValores, ErroFiltro } = require('../../../utils/filtro_avancado');
const cat = require('./catalogo');
const regras = require('./regras');

const { ErroOrdem, codigoReal, r2 } = regras;

/*
 * Leituras da Ordem de Faturamento (OrdensFatur.pas e CadOrdemFaturPed.pas do desktop): listagem com o valor total,
 * a ordem completa (pedidos/parcelas, faturamentos gerados e lotes), as opções do cadastro (empresas, transações e
 * séries de cada tipo de faturamento), a seleção de pedidos para uma ordem nova (CadOrdemFaturPed.ExibirDados) e as
 * buscas auxiliares (lotes fechados, itens da lista de serviços, NBS e códigos de tributação).
 */

const LIMITE_EXPORTACAO = 20000;
const LIMITE_SELECAO = 5000;
const SITUACAO_LOTE_FECHADO = 'FECHADO';

const n = (v) => Number(v) || 0;
const pk = (v) => helper.verificarCodificarPk(n(v));
const txt = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? '')).trim();
const escaparLike = (p) => p.replace(/[\\%_]/g, (c) => '\\' + c);
const dataIso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');
const DATA = cat.DATA;
const semCrase = (banco) => String(banco).replace(/`/g, '');

/* ---------- Estrutura do banco (lida uma vez por empresa) ---------- */

const estruturaCache = bancoEmpresa.porEmpresa(() => ({}));
async function estrutura(t = null) {
	const cache = estruturaCache();
	if (cache.pronta) return cache;
	const colunas = async (banco, tabela) => new Set((await b.consultar(`SELECT COLUMN_NAME c FROM information_schema.COLUMNS
		WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = :tabela`, { banco: semCrase(banco), tabela }, t)).map((l) => l.c));
	const [ordem, orca, transacoes, planilha] = await Promise.all([
		colunas(b.PRI(), 'ordens_fatur'), colunas(b.PRI(), 'cad_orca'), colunas(b.PRI(), 'transacoes'),
		colunas(b.PRI(), 'importacao_planilha_servicos_itens'),
	]);
	if (!ordem.size) throw new ErroOrdem('sem_tabela', 'O banco desta empresa não tem as ordens de faturamento. Atualize o banco pelo MaestriaTech desktop e tente de novo.');
	Object.assign(cache, {
		nbs: ['UTILIZAR_NBS_INFORMADO', 'ITEM_SERVICO_NBS', 'CODIGO_SERVICO_MUNICIPIO', 'TRIBUTACAO_MUNICIPIO_ID'].every((c) => ordem.has(c)),
		fulfillment: ['MERCADOLIVRE_FULFILLMENT', 'B2W_FULFILLMENT', 'MAGALU_FULFILLMENT'].every((c) => orca.has(c)),
		fatProdutos: transacoes.has('FATPRODUTOS'),
		valorRecebimento: transacoes.has('FATURAR_SERVICO_VALOR_RECEBIMENTO') && transacoes.has('FATURAR_PRODUTO_VALOR_RECEBIMENTO'),
		distribuicao: transacoes.has('DISTRIBUICAO'),
		planilha: planilha.has('ID_PEDIDO') && planilha.has('CODIGO_SERVICO_MUNICIPIO'),
		pronta: true,
	});
	return cache;
}

/** Parâmetro MULTI_FATURAMENTO (abas Garantia, Cortesia e Assinatura do cadastro). */
async function multiFaturamento(t = null) {
	const [p] = await b.consultar(`SELECT MULTI_FATURAMENTO m FROM ${b.PRI()}.parametros LIMIT 1`, {}, t).catch(() => [{}]);
	return txt(p && p.m).toUpperCase() === 'S';
}

/* ---------- Listagem ---------- */

/** Busca rápida (como o desktop): cada palavra no início do código ou na razão social/fantasia, transação ou série. */
function condicaoTexto(texto, repl) {
	const palavras = String(texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10);
	if (!palavras.length) return null;
	return `(${palavras.map((p, i) => {
		repl[`p${i}`] = `%${escaparLike(p)}%`;
		repl[`c${i}`] = `${escaparLike(p)}%`;
		return `(o.CODIGO LIKE :c${i} OR e.RAZAO_SOCIAL LIKE :p${i} OR e.NOME_FANTASIA LIKE :p${i} OR t.NOME LIKE :p${i} OR s.NOME LIKE :p${i})`;
	}).join(' AND ')})`;
}

function condicaoAvancada(avancado) {
	try {
		const compilado = compilar(avancado, cat.campos(), { permitido: () => true });
		return compilado.sql ? sqlComValores(compilado, (v) => db_principal.escape(v)) : null;
	} catch (erro) {
		if (erro instanceof ErroFiltro) throw new ErroOrdem('invalido', erro.message, { erros: [erro.message] });
		throw erro;
	}
}

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && cat.ORDENACOES[pedida.campo]) {
			return `${cat.ORDENACOES[pedida.campo].split(', ').map((c) => `${c} ${direcao}`).join(', ')}, o.CODIGO ${direcao}`;
		}
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, o.CODIGO DESC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	// Como o desktop: as mais novas primeiro
	return 'o.CODIGO DESC';
}

/** Situações pedidas ("A,F"): padrão "em aberto", como a tela do desktop abre. */
const situacoesPedidas = (v) => {
	const lista = String(v ?? 'A').split(',').map((s) => s.trim().toUpperCase()).filter((s) => regras.SITUACOES[s]);
	return lista.length ? [...new Set(lista)] : ['A', 'F', 'C'];
};

const CAMPOS_LISTA = `o.CODIGO codigo, o.SITUACAO situacao, ${DATA('o.DATA_CADASTRO')} data_cadastro,
	TIME_FORMAT(o.HORA_CADASTRO, '%H:%i:%s') hora_cadastro, o.FILIAL empresa, IFNULL(e.NOME_REDUZ, '') empresa_reduzido,
	o.TRANSACAO transacao, IFNULL(t.NOME, '') transacao_nome, o.SERIE serie, IFNULL(s.NOME, '') serie_nome,
	o.LOTE_PED lote, IFNULL(o.ORDEM_FATURAMENTO_RECEBIMENTO, 'N') recebimentos, IFNULL(o.VENC_CONTR, '') venc_contrato`;

const nomeEmpresa = (codigo, reduzido) => `${String(n(codigo)).padStart(2, '0')} / ${txt(reduzido)}`;
const nomeTransacao = (codigo, nome) => `${String(n(codigo)).padStart(3, '0')} / ${txt(nome)}`;

function formatarLinha(l) {
	return {
		...l,
		codigo: pk(l.codigo),
		codigo_real: n(l.codigo),
		situacao_nome: regras.SITUACOES[l.situacao] || '',
		empresa_nome: nomeEmpresa(l.empresa, l.empresa_reduzido),
		transacao_nome: nomeTransacao(l.transacao, l.transacao_nome),
		serie_nome: txt(l.serie_nome),
		lote: n(l.lote),
		recebimentos: l.recebimentos === 'S' ? 'S' : 'N',
		venc_contrato: txt(l.venc_contrato),
	};
}

/**
 * Valor total das ordens (ZQuery1CalcFields do desktop): na ordem de recebimentos, a soma do valor pago dos títulos das
 * parcelas; nas outras, a soma de (total geral + desconto dos produtos - desconto da ordem) dos pedidos, com a
 * devolução (tipo 5) negativa. Devolve Map(código real -> total).
 */
async function totaisDas(ordens, t = null) {
	const totais = new Map(ordens.map((o) => [n(o.codigo), 0]));
	const deRecebimento = ordens.filter((o) => o.recebimentos === 'S').map((o) => n(o.codigo));
	const dePedidos = ordens.filter((o) => o.recebimentos !== 'S').map((o) => n(o.codigo));
	if (dePedidos.length) {
		const linhas = await b.consultar(`SELECT O.ORDEM_FATUR ordem,
				SUM(((O.TOTAL_GERAL + O.DESC_PROD) - O.DESC_ORDEM) * IF(O.TIPO = '5', -1, 1)) total
			FROM ${b.PRI()}.cad_orca O WHERE O.ORDEM_FATUR IN (:ordens) GROUP BY O.ORDEM_FATUR`, { ordens: dePedidos }, t);
		linhas.forEach((l) => totais.set(n(l.ordem), r2(l.total)));
	}
	if (deRecebimento.length) {
		const linhas = await b.consultar(`SELECT PO.ORDEM_FATUR ordem, SUM(CR.VALOR_PAGO) total
			FROM ${b.PRI()}.par_orca PO LEFT JOIN ${b.FIN()}.ct_receb CR ON CR.PARCELA_ID = PO.CODIGO
			WHERE PO.ORDEM_FATUR IN (:ordens) GROUP BY PO.ORDEM_FATUR`, { ordens: deRecebimento }, t);
		linhas.forEach((l) => totais.set(n(l.ordem), r2(l.total)));
	}
	return totais;
}

/**
 * Listagem: { total, resumo: { A, F, C }, data } (texto, situacoes, avancado, colunas, ordem, offset, limit).
 * Segue as empresas liberadas ao usuário (o desktop mostrava todas).
 */
async function listar(q = {}, req = null) {
	await estrutura();
	const repl = {};
	const base = [condicaoTexto(q.texto, repl), q.avancado ? condicaoAvancada(q.avancado) : null].filter(Boolean);
	const empresas = await filiais.condicao(req, 'o.FILIAL');
	const whereBase = `WHERE 1 = 1${empresas}${base.length ? ` AND ${base.join(' AND ')}` : ''}`;
	const contagem = await b.consultar(`SELECT o.SITUACAO situacao, COUNT(*) qtd ${cat.FROM()} ${whereBase} GROUP BY o.SITUACAO`, repl);
	const resumo = { A: 0, F: 0, C: 0 };
	contagem.forEach((c) => { if (resumo[c.situacao] !== undefined) resumo[c.situacao] = n(c.qtd); });

	// As situações (marcadores da tela) não entram no resumo, para os números não sumirem ao desmarcar
	const situacoes = situacoesPedidas(q.situacoes);
	const total = situacoes.reduce((s, sit) => s + resumo[sit], 0);
	if (q.somente_total === '1') return { total, resumo };

	const catalogo = cat.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_EXPORTACAO) : LIMITE_EXPORTACAO;
	const linhas = await b.consultar(`SELECT ${CAMPOS_LISTA}${extras.map((c) => `, ${catalogo[c].sql} col_${c}`).join('')}
		${cat.FROM()} ${whereBase} AND o.SITUACAO IN (:situacoes) ORDER BY ${ordenacao(q.ordem, extras)}
		LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, { ...repl, situacoes });
	const totais = await totaisDas(linhas);
	return {
		total,
		resumo,
		data: linhas.map((l) => {
			const r = { ...formatarLinha(l), total: totais.get(n(l.codigo)) || 0 };
			for (const c of extras) {
				if (catalogo[c].tipo === 'contagem') r[`col_${c}`] = n(r[`col_${c}`]);
				else if (catalogo[c].tipo !== 'sn') r[`col_${c}`] = txt(r[`col_${c}`]);
			}
			return r;
		}),
	};
}

/* ---------- Pedidos e parcelas (a grade do cadastro) ---------- */

const CAMPOS_PEDIDO = () => `O.FILIAL empresa, O.CODIGO codigo, IFNULL(O.ID_INTERNA, '') id_interna, ${DATA('O.DATA_PEDIDO')} data_pedido,
	${DATA('O.DATA_BAIXA')} data_baixa, O.COM_CONTRATO com_contrato, O.COM_CORTESIA com_cortesia, O.COM_GARANTIA com_garantia,
	O.TOTAL_PRODUTOS total_produtos, O.TOTAL_SERVICOS total_servicos, O.TOTAL_GERAL total_geral, O.DESC_PROD desc_prod,
	O.DESC_SERV desc_serv, O.TIPO tipo, O.PRONTA_ENTREGA pronta_entrega, O.DESTACAR destacar, O.SITUACAO situacao,
	O.SIT_SEPAR sit_separ, O.ORDEM_FATUR ordem, O.FATUR_ORDEM faturamento, O.DESC_ORDEM desc_ordem,
	IFNULL(S.NOME, '') serie_nf, N.NUMERO_NF numero_nf, IFNULL(SO.NOME, '') serie_pedido, O.CLIENTE cliente,
	IFNULL(C.NOME, '') cliente_nome, O.VENDEDOR vendedor`;

const CAMPOS_RECEBIMENTO = `, IFNULL(CR.DOCUMENTO, '') documento, CR.CODIGO recebimento, CR.PARCELA_ID parcela,
	${DATA('CR.DATA_PGTO')} data_pgto, CR.VALOR valor_titulo, CR.ACRESCIMO acrescimo_titulo, CR.DESCONTO desconto_titulo,
	CR.VALOR_PAGO valor_pago`;

const JOINS_PEDIDO = (contratos) => `
	LEFT JOIN ${b.PRI()}.cad_nf N ON N.CODIGO = O.FATUR_ORDEM${contratos ? ' AND N.DATA_EMISSAO BETWEEN :mesInicio AND :mesFim' : ''}
	LEFT JOIN ${b.PRI()}.par_orca PO ON PO.ORCAMENTO = O.CODIGO
	LEFT JOIN ${b.PRI()}.series S ON S.CODIGO = N.SERIE
	LEFT JOIN ${b.PRI()}.series SO ON SO.CODIGO = O.SERIE
	LEFT JOIN ${b.PUB()}.cad_clie C ON C.CODIGO = O.CLIENTE`;

/** Linha da grade como o desktop: valor a faturar, desconto da ordem e o que pode ser mudado. */
function formatarPedido(l, recebimentos) {
	const totalSemDesconto = r2(n(l.total_geral) + n(l.desc_prod) + n(l.desc_serv));
	const descontoPedido = r2(n(l.desc_prod) + n(l.desc_serv));
	const descOrdem = r2(l.desc_ordem);
	const desconto = recebimentos ? 0 : (descOrdem > 0 ? descOrdem : descontoPedido);
	const valor = recebimentos ? r2(l.valor_pago) : (descOrdem > 0 ? r2(totalSemDesconto - descOrdem) : r2(l.total_geral));
	const r = {
		empresa: n(l.empresa),
		codigo: n(l.codigo),
		id_interna: txt(l.id_interna),
		data: recebimentos ? l.data_pgto : l.data_pedido,
		data_baixa: l.data_baixa,
		cliente: n(l.cliente),
		cliente_nome: txt(l.cliente_nome),
		tipo: txt(l.tipo),
		garantia: [l.com_contrato, l.com_cortesia, l.com_garantia].includes('S') ? 'S' : 'N',
		pronta_entrega: l.pronta_entrega === 'S' ? 'S' : 'N',
		destacado: l.destacar === 'S' ? 'S' : 'N',
		situacao: txt(l.situacao),
		situacao_nome: regras.SITUACOES_PEDIDO[txt(l.situacao)] || txt(l.situacao),
		sit_separ: txt(l.sit_separ),
		vendedor: n(l.vendedor),
		serie_pedido: txt(l.serie_pedido),
		total_sem_desconto: totalSemDesconto,
		desconto_pedido: descontoPedido,
		desconto,
		valor,
		total_produtos: r2(l.total_produtos),
		total_servicos: r2(l.total_servicos),
		faturamento: n(l.numero_nf) > 0 ? `${txt(l.serie_nf)}-${String(n(l.numero_nf)).padStart(9, '0')}` : '',
		codigo_faturamento: n(l.faturamento),
		ordem: n(l.ordem),
		// Como a grade do desktop: desconto só no pedido com separação "I"; devolução (tipo 5) só agrupando por cliente
		desconto_editavel: !recebimentos && txt(l.sit_separ) === 'I',
		devolucao: txt(l.tipo) === '5',
	};
	if (recebimentos) {
		Object.assign(r, {
			documento: txt(l.documento), recebimento: n(l.recebimento), parcela: n(l.parcela),
			valor_titulo: r2(l.valor_titulo), acrescimo_titulo: r2(l.acrescimo_titulo), desconto_titulo: r2(l.desconto_titulo),
		});
	}
	return r;
}

/** Pedidos (ou parcelas, na ordem de recebimentos) ligados à ordem. */
async function pedidosDaOrdem(codigo, recebimentos, t = null) {
	const linhas = await b.consultar(`SELECT DISTINCT ${CAMPOS_PEDIDO()}${recebimentos ? CAMPOS_RECEBIMENTO : ''}
		FROM ${b.PRI()}.cad_orca O ${JOINS_PEDIDO(false)}
		${recebimentos ? `LEFT JOIN ${b.FIN()}.ct_receb CR ON CR.PARCELA_ID = PO.CODIGO WHERE PO.ORDEM_FATUR = :codigo` : 'WHERE O.ORDEM_FATUR = :codigo'}
		ORDER BY data_pedido, cliente_nome, codigo`, { codigo: n(codigo) }, t);
	return linhas.map((l) => formatarPedido(l, recebimentos));
}

/* Condição de cada tipo de seleção (CadOrdemFaturPed.ExibirDados, ordem nova). */
const ORDENS_ABERTAS = () => `(SELECT CODIGO FROM ${b.PRI()}.ordens_fatur WHERE SITUACAO = 'A')`;
const CONDICOES_TIPO = {
	todos: () => `AND ((O.TIPO IN ('1','2','3','4','5') AND PO.ORDEM_FATUR NOT IN ${ORDENS_ABERTAS()})
			OR ((O.TIPO <> '4' AND O.ORDEM_FATUR <= 0) OR O.ORDEM_FATUR IS NULL))
		AND ((O.TIPO IN ('1','2','3','4','5') AND O.ORDEM_FATUR NOT IN ${ORDENS_ABERTAS()})
			OR (O.TIPO <> '4' AND (O.ORDEM_FATUR <= 0 OR O.ORDEM_FATUR IS NULL)))
		AND PO.FATURADO = 'N'`,
	orcamentos: () => `AND O.SIT_SEPAR <> 'N' AND O.SITUACAO IN ('AI', 'AP', 'FP')
		AND O.TIPO = '1' AND PO.ORDEM_FATUR NOT IN ${ORDENS_ABERTAS()} AND PO.FATURADO = 'N'`,
	os: () => "AND O.TIPO <> '4' AND (O.ORDEM_FATUR <= 0 OR O.ORDEM_FATUR IS NULL)",
	contratos: () => `AND O.TIPO = '4' AND PO.ORDEM_FATUR NOT IN ${ORDENS_ABERTAS()} AND PO.FATURADO = 'N'
		AND (O.FIM_VIGENCIA > NOW() OR O.FIM_VIGENCIA = '1899-12-30' OR O.FIM_VIGENCIA = '0000-00-00')
		AND O.SITUACAO = 'AI' AND PO.VENCIMENTO BETWEEN :mesInicio AND :mesFim`,
	lote: (f) => (f.lote > 0 ? 'AND O.LOTE_PED = :lote' : 'AND O.LOTE_PED > 0'),
	recebimentos: () => 'AND CR.CODIGO IS NOT NULL AND (CR.CHAVE_MVTO IS NULL OR CR.CHAVE_MVTO = 0) AND (PO.ORDEM_FATUR <= 0 OR PO.ORDEM_FATUR IS NULL)',
	pedidos: () => `AND O.SIT_SEPAR <> 'N' AND O.SITUACAO = 'AI'
		AND O.TIPO = '1' AND PO.ORDEM_FATUR NOT IN ${ORDENS_ABERTAS()} AND PO.FATURADO = 'N'`,
};

/** Filtros da seleção (tela do cadastro). */
function filtrosSelecao(q = {}) {
	const tipo = regras.TIPOS_SELECAO[q.tipo] ? q.tipo : 'todos';
	const empresa = String(q.empresa ?? 'todas').trim().toLowerCase();
	return {
		tipo,
		recebimentos: tipo === 'recebimentos',
		empresa: ['todas', 'qualquer'].includes(empresa) ? empresa : Math.max(parseInt(empresa, 10) || 0, 0),
		lote: Math.max(parseInt(q.lote, 10) || 0, 0),
		mes: regras.mesDaCompetencia(regras.competencia(q.venc_contrato) || regras.proximaCompetencia()),
		emissao_de: dataIso(q.emissao_de),
		emissao_ate: dataIso(q.emissao_ate),
		baixa_de: dataIso(q.baixa_de),
		baixa_ate: dataIso(q.baixa_ate),
		vencimento_de: dataIso(q.vencimento_de),
		vencimento_ate: dataIso(q.vencimento_ate),
		texto: String(q.texto ?? '').trim().slice(0, 60),
		vendedor: codigoReal(q.vendedor),
		serie: Math.max(parseInt(q.serie, 10) || 0, 0),
		id_interna: String(q.id_interna ?? '').trim().slice(0, 40),
	};
}

/**
 * Contratos/pedidos (ou parcelas recebidas) que podem entrar numa ordem nova, como a grade do cadastro do desktop.
 * Devolve { data, limitado }: no máximo 5.000 linhas.
 */
async function pedidosDisponiveis(q = {}, req = null, t = null) {
	const est = await estrutura(t);
	const f = filtrosSelecao(q);
	const repl = { mesInicio: f.mes.inicio, mesFim: f.mes.fim, lote: f.lote };
	const where = ['1 = 1'];
	if (est.fulfillment) where.push("O.MERCADOLIVRE_FULFILLMENT = 'N' AND O.B2W_FULFILLMENT = 'N' AND O.MAGALU_FULFILLMENT = 'N'");
	if (f.empresa === 'qualquer') where.push('O.FILIAL = 0');
	else if (f.empresa !== 'todas') { where.push('O.FILIAL = :empresa'); repl.empresa = f.empresa; }

	const intervalo = (coluna, de, ate, nome) => {
		if (de) { where.push(`${coluna} >= :${nome}De`); repl[`${nome}De`] = de; }
		if (ate) { where.push(`${coluna} <= :${nome}Ate`); repl[`${nome}Ate`] = ate; }
	};
	if (f.recebimentos) {
		intervalo('CR.DATA_LANCAMENTO', f.emissao_de, f.emissao_ate, 'emissao');
		intervalo('CR.DATA_PGTO', f.baixa_de, f.baixa_ate, 'baixa');
		intervalo('CR.VENCIMENTO', f.vencimento_de, f.vencimento_ate, 'vencimento');
	} else {
		intervalo('O.DATA_CADASTRO', f.emissao_de, f.emissao_ate, 'emissao');
		intervalo('O.DATA_PEDIDO', f.baixa_de, f.baixa_ate, 'baixa');
	}
	if (f.texto) {
		repl.texto = `%${escaparLike(f.texto)}%`;
		where.push(`(C.NOME LIKE :texto OR C.CODIGO LIKE :texto OR O.CODIGO LIKE :texto${f.recebimentos ? ''
			: ` OR EXISTS (SELECT 1 FROM ${b.FIN()}.ct_receb CRT WHERE CRT.PARCELA_ID = PO.CODIGO AND CRT.DOCUMENTO LIKE :texto)`})`);
	}
	if (f.vendedor) { where.push('O.VENDEDOR = :vendedor'); repl.vendedor = f.vendedor; }
	if (f.serie) { where.push('(O.SERIE = :serie OR O.SERIE = 0 OR O.SERIE IS NULL)'); repl.serie = f.serie; }
	if (f.id_interna) { where.push('O.ID_INTERNA LIKE :idInterna'); repl.idInterna = `%${escaparLike(f.id_interna)}%`; }
	// Conferência da gravação: só os pedidos/parcelas escolhidos
	if (Array.isArray(q.codigos) && !f.recebimentos) {
		where.push(q.codigos.length ? 'O.CODIGO IN (:codigos)' : '1 = 0');
		repl.codigos = q.codigos;
	}
	if (Array.isArray(q.parcelas) && f.recebimentos) {
		where.push(q.parcelas.length ? 'PO.CODIGO IN (:parcelas)' : '1 = 0');
		repl.parcelas = q.parcelas;
	}
	const empresasUsuario = await filiais.permitidas(req);
	if (empresasUsuario !== null) where.push(empresasUsuario.length ? `O.FILIAL IN (0,${empresasUsuario.join(',')})` : 'O.FILIAL = 0');

	// Correção: o pedido não pode estar em outra ordem em aberto. O desktop só olhava as parcelas (PO.ORDEM_FATUR) em
	// orçamentos/pedidos, e o pedido sem parcela no mês do vencimento entrava em duas ordens. Contratos ficam como no
	// desktop (cada mês tem a sua ordem; o contrato aponta para a última).
	if (!f.recebimentos && f.tipo !== 'contratos') {
		where.push(`(O.ORDEM_FATUR IS NULL OR O.ORDEM_FATUR <= 0 OR O.ORDEM_FATUR NOT IN ${ORDENS_ABERTAS()})`);
	}
	const linhas = await b.consultar(`SELECT DISTINCT ${CAMPOS_PEDIDO()}${f.recebimentos ? CAMPOS_RECEBIMENTO : ''}
		FROM ${b.PRI()}.cad_orca O ${JOINS_PEDIDO(f.tipo === 'contratos')}
		${f.recebimentos ? `LEFT JOIN ${b.FIN()}.ct_receb CR ON CR.PARCELA_ID = PO.CODIGO` : ''}
		WHERE ${where.join(' AND ')} ${CONDICOES_TIPO[f.tipo](f)}
		ORDER BY data_pedido, cliente_nome, codigo LIMIT ${LIMITE_SELECAO + 1}`, repl, t);
	return {
		data: linhas.slice(0, LIMITE_SELECAO).map((l) => formatarPedido(l, f.recebimentos)),
		limitado: linhas.length > LIMITE_SELECAO,
		filtros: { ...f, venc_contrato: `${f.mes.inicio.slice(5, 7)}/${f.mes.inicio.slice(0, 4)}` },
	};
}

/* ---------- Ordem completa ---------- */

async function nomes(o, t) {
	const umValor = async (sql, repl) => {
		const [l] = await b.consultar(sql, repl, t).catch(() => []);
		return l || {};
	};
	const plano = async (codigo) => (n(codigo) ? txt((await umValor(`SELECT NOME nome FROM ${b.PRI()}.plano_financeiro WHERE CODIGO = :c`, { c: n(codigo) })).nome) : '');
	const transacao = async (codigo) => (n(codigo) ? txt((await umValor(`SELECT NOME nome FROM ${b.PRI()}.transacoes WHERE FILIAL = :f AND CODIGO = :c`, { f: n(o.FILIAL), c: n(codigo) })).nome) : '');
	const serie = async (codigo) => (n(codigo) ? txt((await umValor(`SELECT NOME nome FROM ${b.PRI()}.series WHERE CODIGO = :c`, { c: n(codigo) })).nome) : '');
	const [item, nbs, tributacao, lote] = await Promise.all([
		n(o.ITEM_SERVICO) ? umValor(`SELECT CODIGO_SERVICO codigo, DESCRICAO descricao FROM ${b.PUB()}.lista_servicos WHERE CODIGO = :c`, { c: n(o.ITEM_SERVICO) }) : {},
		n(o.ITEM_SERVICO_NBS) ? umValor(`SELECT CODIGO_SERVICO_NBS codigo, DESCRICAO descricao FROM ${b.PUB()}.lista_servicos_nbs WHERE ID = :c`, { c: n(o.ITEM_SERVICO_NBS) }) : {},
		n(o.TRIBUTACAO_MUNICIPIO_ID) ? umValor(`SELECT CODIGO_TRIBUTACAO_MUNICIPIO codigo, DESCRICAO descricao FROM ${b.PRI()}.tributacao_municipio WHERE ID = :c`, { c: n(o.TRIBUTACAO_MUNICIPIO_ID) }) : {},
		n(o.LOTE_PED) ? umValor(`SELECT DESCRICAO descricao, ${DATA('FECHAMENTO')} fechamento, SITUACAO situacao FROM ${b.PRI()}.lotes_ped WHERE CODIGO = :c`, { c: n(o.LOTE_PED) }) : {},
	]);
	const multi = async (tr, se, pl) => ({
		transacao: n(tr), transacao_nome: await transacao(tr), serie: n(se), serie_nome: await serie(se), plano: n(pl) ? pk(pl) : '', plano_nome: await plano(pl),
	});
	return {
		transacao_nome: await transacao(o.TRANSACAO),
		serie_nome: await serie(o.SERIE),
		plano_nome: await plano(o.PLANO_CONTAS),
		item_servico_codigo: txt(item.codigo), item_servico_descricao: txt(item.descricao),
		item_servico_nbs_codigo: txt(nbs.codigo), item_servico_nbs_descricao: txt(nbs.descricao),
		tributacao_municipio_codigo: txt(tributacao.codigo), tributacao_municipio_descricao: txt(tributacao.descricao),
		lote_descricao: txt(lote.descricao), lote_fechamento: lote.fechamento || null, lote_situacao: txt(lote.situacao),
		garantia: await multi(o.TRANSGAR, o.SERIEGAR, o.PLANCONTASGAR),
		cortesia: await multi(o.TRANSCOR, o.SERIECOR, o.PLANCONTASCOR),
		assinatura: await multi(o.TRANSACAO_ASSINATURA, o.SERIE_ASSINATURA, o.PLANO_CONTAS_ASSINATURA),
		distribuicao: {
			transacao: n(o.TRANSACAO_DISTRIBUICAO), empresa: n(o.EMPRESA_DISTRIBUICAO), serie: n(o.SERIE_DISTRIBUICAO),
			percentual_produto: r2(o.PERCENTUAL_DISTRIBUICAO_PRODUTO), valor_produto: r2(o.VALOR_DISTRIBUICAO_PRODUTO),
		},
	};
}

/** Faturamentos (notas) gerados pela ordem (fatur_ordem). */
async function faturamentosDa(codigo, t = null) {
	const linhas = await b.consultar(`SELECT FO.FATUR codigo, CN.NUMERO_NF numero, IFNULL(S.NOME, '') serie, ${DATA('CN.DATA_EMISSAO')} emissao,
			CN.TOTAL_NF total, CN.CODIGO_CLI_FOR cliente, IFNULL(C.NOME, '') cliente_nome, CN.PEDIDO pedido,
			TRIM(IFNULL(CN.SITUACAO_NFE, '')) situacao_nfe, TRIM(IFNULL(S.MODELO, '')) modelo
		FROM ${b.PRI()}.fatur_ordem FO
		LEFT JOIN ${b.PRI()}.cad_nf CN ON CN.CODIGO = FO.FATUR
		LEFT JOIN ${b.PRI()}.series S ON S.CODIGO = CN.SERIE
		LEFT JOIN ${b.PUB()}.cad_clie C ON CN.CLI_FOR = 'C' AND C.CODIGO = CN.CODIGO_CLI_FOR
		WHERE FO.ORDEM = :codigo ORDER BY FO.CODIGO`, { codigo: n(codigo) }, t);
	return linhas.map((l) => ({
		codigo: pk(l.codigo),
		nota: n(l.numero) > 0 ? `${txt(l.serie)}-${String(n(l.numero)).padStart(9, '0')}` : `(nota ${n(l.codigo)} não encontrada)`,
		emissao: l.emissao, total: r2(l.total), cliente: n(l.cliente), cliente_nome: txt(l.cliente_nome), pedido: n(l.pedido),
		numero: n(l.numero), serie: txt(l.serie), modelo: txt(l.modelo), situacao_nfe: txt(l.situacao_nfe),
	}));
}

/** Ordem completa, ou null. */
async function ler(codigo, req = null, t = null) {
	const est = await estrutura(t);
	const [o] = await b.consultar(`SELECT o.*, ${DATA('o.DATA_CADASTRO')} data_iso, TIME_FORMAT(o.HORA_CADASTRO, '%H:%i:%s') hora,
			IFNULL(e.NOME_REDUZ, '') empresa_reduzido
		FROM ${b.PRI()}.ordens_fatur o LEFT JOIN ${b.PRI()}.empresas e ON e.FILIAL = o.FILIAL
		WHERE o.CODIGO = :codigo`, { codigo: n(codigo) }, t);
	if (!o) return null;
	if (req && !(await filiais.liberada(req, o.FILIAL))) return null;
	const recebimentos = o.ORDEM_FATURAMENTO_RECEBIMENTO === 'S';
	const [extra, pedidos, faturamentos, totais] = await Promise.all([
		nomes(o, t), pedidosDaOrdem(o.CODIGO, recebimentos, t), faturamentosDa(o.CODIGO, t),
		totaisDas([{ codigo: o.CODIGO, recebimentos: recebimentos ? 'S' : 'N' }], t),
	]);
	const situacao = txt(o.SITUACAO);
	return {
		codigo: pk(o.CODIGO),
		codigo_real: n(o.CODIGO),
		situacao,
		situacao_nome: regras.SITUACOES[situacao] || '',
		data_cadastro: o.data_iso,
		hora_cadastro: o.hora,
		empresa: n(o.FILIAL),
		empresa_nome: nomeEmpresa(o.FILIAL, o.empresa_reduzido),
		transacao: n(o.TRANSACAO),
		serie: n(o.SERIE),
		plano: n(o.PLANO_CONTAS) ? pk(o.PLANO_CONTAS) : '',
		tipo: recebimentos ? 'recebimentos' : (n(o.LOTE_PED) > 0 ? 'lote' : 'todos'),
		recebimentos,
		venc_contrato: txt(o.VENC_CONTR),
		lote: n(o.LOTE_PED),
		agrupar: o.AGRUP_PED === 'S' ? 'S' : 'N',
		item_servico: n(o.ITEM_SERVICO),
		utilizar_nbs: est.nbs && o.UTILIZAR_NBS_INFORMADO === 'S' ? 'S' : 'N',
		item_servico_nbs: est.nbs ? n(o.ITEM_SERVICO_NBS) : 0,
		tributacao_municipio: est.nbs ? n(o.TRIBUTACAO_MUNICIPIO_ID) : 0,
		tipo_utilizacao: txt(o.TIPO_UTILIZACAO) || 'OU',
		tipo_utilizacao_nome: regras.TIPOS_UTILIZACAO[txt(o.TIPO_UTILIZACAO)] || 'Outros',
		nao_faturar_frete: o.NAO_FATURAR_FRETE === 'S' ? 'S' : 'N',
		considerar_frete_recebimento: o.CONSIDERAR_FRETE_RECEBIMENTO === 'N' ? 'N' : 'S',
		destinatario: o.DESTINATARIO_NOTA === 'RESPONSAVEL' ? 'RESPONSAVEL' : 'CLIENTE',
		multi_faturamento: o.MULTI_FATURAMENTO === 'S' ? 'S' : 'N',
		...extra,
		total: totais.get(n(o.CODIGO)) || 0,
		pedidos,
		faturamentos,
		permite: {
			alterar: situacao === 'A',
			excluir: faturamentos.length === 0,
			// Faturar/estornar pelo SAX Web (services/vendas/ordem_faturamento/faturar.js e estornar.js); a prévia diz o que fica de fora
			// (a de recebimentos também, desde 20/12/2026: uma nota por título — docs/ordem_faturamento/03_recebimentos_cancelar.md)
			faturar: situacao === 'A',
			estornar: situacao !== 'C' && faturamentos.length > 0,
			// Cancelar (330.08, services/vendas/ordem_faturamento/cancelar.js): ordem faturada ou com notas, como o desktop
			cancelar: situacao !== 'C' && faturamentos.length > 0,
		},
		estrutura: { nbs: est.nbs },
	};
}

async function lerOuFalhar(codigo, req = null, t = null) {
	const ordem = await ler(codigo, req, t);
	if (!ordem) throw new ErroOrdem('nao_encontrado', `Ordem de faturamento ${pk(codigo)} não encontrada.`);
	return ordem;
}

/* ---------- Opções do cadastro ---------- */

/** Empresas ativas liberadas ao usuário (combo Empresa do cadastro). */
async function empresas(req = null, t = null) {
	const condicao = await filiais.condicao(req, 'E.FILIAL');
	const linhas = await b.consultar(`SELECT E.FILIAL codigo, IFNULL(E.NOME_REDUZ, '') nome FROM ${b.PRI()}.empresas E
		WHERE E.SITUACAO = 'A'${condicao} ORDER BY E.FILIAL`, {}, t);
	return linhas.map((e) => ({ codigo: n(e.codigo), nome: nomeEmpresa(e.codigo, e.nome) }));
}

/* Transações de saída de cada tipo de faturamento (cmbEmpresaChange do desktop). */
const FILTROS_TRANSACAO = {
	convencional: { tipos: "('V','O')", fatProdutos: 'CONVENCIONAL' },
	garantia: { tipos: "('V')", fatProdutos: 'GARANTIA' },
	cortesia: { tipos: "('V','O')", fatProdutos: 'CORTESIA' },
	assinatura: { tipos: "('V')", fatProdutos: 'ASSINATURA' },
};

/**
 * Transações da empresa por tipo de faturamento, cada uma com as séries (SERIE1..SERIE5) e o plano padrão:
 * { convencional: [...], garantia, cortesia, assinatura } (as três últimas só com o multifaturamento).
 */
async function transacoesDaEmpresa(empresa, { recebimentos = false, multi = false } = {}, t = null) {
	const est = await estrutura(t);
	const colunasExtras = [
		est.distribuicao ? 'T.DISTRIBUICAO distribuicao' : "'N' distribuicao",
		est.valorRecebimento ? 'T.FATURAR_SERVICO_VALOR_RECEBIMENTO valor_receb_servico, T.FATURAR_PRODUTO_VALOR_RECEBIMENTO valor_receb_produto'
			: "'S' valor_receb_servico, 'S' valor_receb_produto",
	].join(', ');
	const buscar = async (tipo) => {
		const filtro = FILTROS_TRANSACAO[tipo];
		const condicoes = [`T.ENT_SAI = 'S'`, 'T.FILIAL = :empresa', `T.TIPO IN ${filtro.tipos}`, "T.ATIVA <> 'N'"];
		if (est.fatProdutos && (multi || tipo !== 'convencional')) condicoes.push(`T.FATPRODUTOS = '${filtro.fatProdutos}'`);
		if (!est.fatProdutos && tipo !== 'convencional') return [];
		if (tipo === 'convencional' && recebimentos) condicoes.push("T.SERVICOS = 'S'");
		const linhas = await b.consultar(`SELECT T.CODIGO codigo, IFNULL(T.NOME, '') nome, T.CENTRO_CUSTO plano, IFNULL(P.NOME, '') plano_nome,
				T.SERIE1, T.SERIE2, T.SERIE3, T.SERIE4, T.SERIE5, ${colunasExtras}
			FROM ${b.PRI()}.transacoes T
			LEFT JOIN ${b.PRI()}.plano_financeiro P ON P.CODIGO = T.CENTRO_CUSTO AND P.TIPO = 'O' AND P.ATIVO = 'S'
			WHERE ${condicoes.join(' AND ')} ORDER BY T.NOME`, { empresa: n(empresa) }, t);
		const ids = [...new Set(linhas.flatMap((l) => [l.SERIE1, l.SERIE2, l.SERIE3, l.SERIE4, l.SERIE5].map(n)).filter((s) => s > 0))];
		const series = ids.length ? await b.consultar(`SELECT CODIGO codigo, IFNULL(NOME, '') nome, MODELO modelo, MOD_SINTEGRA mod_sintegra, ORIGEM origem
			FROM ${b.PRI()}.series WHERE FILIAL = :empresa AND CODIGO IN (:ids) ORDER BY NOME`, { empresa: n(empresa), ids }, t) : [];
		return linhas.map((l) => {
			const daTransacao = new Set([l.SERIE1, l.SERIE2, l.SERIE3, l.SERIE4, l.SERIE5].map(n));
			return {
				codigo: n(l.codigo),
				nome: nomeTransacao(l.codigo, l.nome),
				plano: txt(l.plano_nome) ? pk(l.plano) : '',
				plano_nome: txt(l.plano_nome),
				distribuicao: l.distribuicao === 'S' ? 'S' : 'N',
				// Avisos do desktop ao gravar: transação que fatura pelo valor dos itens e não pelo recebido
				fatura_servico_recebimento: l.valor_receb_servico === 'N' ? 'N' : 'S',
				fatura_produto_recebimento: l.valor_receb_produto === 'N' ? 'N' : 'S',
				series: series.filter((s) => daTransacao.has(n(s.codigo))).map((s) => ({
					codigo: n(s.codigo), nome: txt(s.nome), tipo: regras.tipoDaSerie(s),
				})),
			};
		});
	};
	const resultado = { convencional: await buscar('convencional') };
	if (multi) {
		for (const tipo of ['garantia', 'cortesia', 'assinatura']) resultado[tipo] = await buscar(tipo);
	}
	return resultado;
}

/** Opções do cadastro: empresas, multifaturamento, vencimento padrão e (com a empresa) as transações. */
async function opcoes(q = {}, req = null) {
	const est = await estrutura();
	const multi = await multiFaturamento();
	const lista = await empresas(req);
	const empresa = Math.max(parseInt(q.empresa, 10) || 0, 0);
	const resposta = {
		empresas: lista,
		multi_faturamento: multi,
		venc_contrato_padrao: regras.proximaCompetencia(),
		tipos: Object.entries(regras.TIPOS_SELECAO).map(([valor, texto]) => ({ valor, texto })),
		tipos_utilizacao: Object.entries(regras.TIPOS_UTILIZACAO).map(([valor, texto]) => ({ valor, texto })),
		estrutura: { nbs: est.nbs },
	};
	if (empresa) {
		if (!lista.some((e) => e.codigo === empresa)) throw new ErroOrdem('invalido', `A empresa ${empresa} não está ativa ou não está liberada para você.`);
		resposta.transacoes = await transacoesDaEmpresa(empresa, { recebimentos: q.recebimentos === 'S', multi });
	}
	return resposta;
}

/* ---------- Buscas auxiliares ---------- */

const limiteBusca = (q) => Math.min(Math.max(parseInt(q.limit, 10) || 30, 1), 100);
const offsetBusca = (q) => Math.max(parseInt(q.offset, 10) || 0, 0);

/** Lotes de pedidos fechados (ConsultaLotePedVenda(slpFechado)). */
async function lotes(q = {}) {
	const repl = {};
	const where = [`l.SITUACAO = '${SITUACAO_LOTE_FECHADO}'`];
	const texto = String(q.texto ?? '').trim();
	if (texto) {
		repl.texto = `%${escaparLike(texto)}%`;
		repl.codigo = parseInt(texto, 10) || -1;
		where.push('(l.DESCRICAO LIKE :texto OR l.CODIGO = :codigo)');
	}
	const linhas = await b.consultar(`SELECT l.CODIGO codigo, IFNULL(l.DESCRICAO, '') descricao, ${DATA('l.CADASTRO')} cadastro, ${DATA('l.FECHAMENTO')} fechamento,
			(SELECT COUNT(*) FROM ${b.PRI()}.cad_orca o WHERE o.LOTE_PED = l.CODIGO) pedidos
		FROM ${b.PRI()}.lotes_ped l WHERE ${where.join(' AND ')} ORDER BY l.CODIGO DESC LIMIT ${limiteBusca(q)} OFFSET ${offsetBusca(q)}`, repl);
	return linhas.map((l) => ({ ...l, codigo: n(l.codigo), descricao: txt(l.descricao), pedidos: n(l.pedidos) }));
}

/** Itens da lista de serviços (LC 116). */
async function itensServico(q = {}) {
	const repl = {};
	const texto = String(q.texto ?? '').trim();
	let where = '1 = 1';
	if (texto) {
		repl.texto = `%${escaparLike(texto)}%`;
		repl.inicio = `${escaparLike(texto)}%`;
		where = '(DESCRICAO LIKE :texto OR CODIGO_SERVICO LIKE :inicio)';
	}
	const linhas = await b.consultar(`SELECT CODIGO codigo, IFNULL(CODIGO_SERVICO, '') codigo_servico, IFNULL(DESCRICAO, '') descricao,
			IFNULL(CODIGO_SERVICO_MUNICIPIO, '') codigo_servico_municipio
		FROM ${b.PUB()}.lista_servicos WHERE ${where} ORDER BY CODIGO_SERVICO LIMIT ${limiteBusca(q)} OFFSET ${offsetBusca(q)}`, repl);
	return linhas.map((l) => ({ codigo: n(l.codigo), codigo_servico: txt(l.codigo_servico), descricao: txt(l.descricao), codigo_servico_municipio: txt(l.codigo_servico_municipio) }));
}

/** Itens da NBS de último nível (código com 12 caracteres, como a busca do desktop). */
async function itensNbs(q = {}) {
	const repl = {};
	const texto = String(q.texto ?? '').trim();
	const where = ['CHAR_LENGTH(CODIGO_SERVICO_NBS) = 12'];
	if (texto) {
		repl.texto = `%${escaparLike(texto)}%`;
		repl.inicio = `${escaparLike(texto.replace(/\D/g, '') || texto)}%`;
		where.push('(DESCRICAO LIKE :texto OR CODIGO_SERVICO_NBS LIKE :inicio)');
	}
	const linhas = await b.consultar(`SELECT ID id, CODIGO_SERVICO_NBS codigo, IFNULL(DESCRICAO, '') descricao
		FROM ${b.PUB()}.lista_servicos_nbs WHERE ${where.join(' AND ')} ORDER BY CODIGO_SERVICO_NBS LIMIT ${limiteBusca(q)} OFFSET ${offsetBusca(q)}`, repl)
		.catch(() => []);
	return linhas.map((l) => ({ id: n(l.id), codigo: txt(l.codigo), descricao: txt(l.descricao) }));
}

/** Códigos de tributação do município do item de serviço. */
async function tributacoes(item) {
	const linhas = await b.consultar(`SELECT ID id, IFNULL(CODIGO_TRIBUTACAO_MUNICIPIO, '') codigo, IFNULL(DESCRICAO, '') descricao
		FROM ${b.PRI()}.tributacao_municipio WHERE CODIGO_SERVICO_ID = :item ORDER BY CODIGO_TRIBUTACAO_MUNICIPIO`, { item: n(item) }).catch(() => []);
	return linhas.map((l) => ({ id: n(l.id), codigo: txt(l.codigo), descricao: txt(l.descricao) }));
}

module.exports = {
	LIMITE_EXPORTACAO, LIMITE_SELECAO, estrutura, multiFaturamento, condicaoTexto, ordenacao, situacoesPedidas, totaisDas,
	listar, formatarPedido, pedidosDaOrdem, filtrosSelecao, pedidosDisponiveis, faturamentosDa, ler, lerOuFalhar,
	empresas, transacoesDaEmpresa, opcoes, lotes, itensServico, itensNbs, tributacoes,
};
