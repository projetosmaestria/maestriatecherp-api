const b = require('../baixa/banco');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const cat = require('./catalogo');
const regras = require('./regras');

/*
 * Leituras dos cartões recebidos: listagem com totais, um lançamento (para a tela e para as gravações), os títulos a
 * receber de origem e as opções da tela (contas com cartão, cartões, empresas e parâmetros).
 *
 * `acesso` = { contas, empresas }: as condições SQL das contas que o usuário vê (contas_acesso.condicaoCompleta com o
 * apelido "ct": empresas liberadas e, para quem não é supervisor, Contas do colaborador) e das empresas liberadas
 * (apelido "E" de principal.empresas). O desktop limitava só a lista de contas do filtro.
 */

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000; // limit <= 0 (exportação): todas as linhas, até este teto

const dataIso = (v) => regras.dataIso(v);
const curinga = (t) => `%${String(t).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const listaCodigos = (v) => [...new Set(String(v ?? '').split(',').map((c) => regras.codigo(c)).filter(Boolean))].slice(0, regras.LIMITES.itens);

/** Contas visíveis: com restrição, só as liberadas (recebível de conta apagada some, como a conta). */
const contasVisiveis = (acesso) => (acesso.contas ? `(ct.CODIGO IS NOT NULL ${acesso.contas})` : '1 = 1');

/**
 * Condições da listagem: os filtros do desktop (conta, cartão, empresa, conciliado, antecipado, busca, datas de
 * lançamento, crédito e conciliação, valor, NSU e autorização) + o filtro avançado. `codigos` ("1,2,3"): só esses
 * lançamentos (seleção da tela), sem os demais filtros.
 */
function condicoes(q, acesso) {
	const where = ['cm.CODIGO <> 0', contasVisiveis(acesso)];
	const repl = {};
	const codigos = listaCodigos(q.codigos);
	if (codigos.length) {
		where.push('cm.CODIGO IN (:codigos)');
		repl.codigos = codigos;
		return { where: where.join(' AND '), repl };
	}
	const situacao = regras.SITUACOES_FILTRO[q.situacao] ?? regras.SITUACOES_FILTRO.abertos;
	if (situacao) { where.push('cm.BAIXADO = :baixado'); repl.baixado = situacao; }
	const antecipacao = regras.ANTECIPACOES.includes(q.antecipacao) ? q.antecipacao : 'sem';
	if (antecipacao === 'sem') where.push('cm.COD_ANTECIPACAO = 0');
	if (antecipacao === 'com') where.push('cm.COD_ANTECIPACAO <> 0');

	// Busca (desktop: documento do título, NSU, autorização e controle); número também no código e no valor bruto
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 6).forEach((p, i) => {
		repl[`t${i}`] = curinga(p);
		const ou = [`cm.DOC_CARTAO LIKE :t${i}`, `cm.AUTORIZACAO_CARTAO LIKE :t${i}`, `cm.CONTROLE_CARTAO LIKE :t${i}`, cat.titulos(`cr.DOCUMENTO LIKE :t${i}`)];
		const n = p.replace(/\./g, '').replace(',', '.');
		if (/^\d+(\.\d{1,2})?$/.test(n)) {
			repl[`n${i}`] = Number(n);
			ou.push(`cm.VALOR_BRUTO = :n${i}`);
			if (/^\d{1,10}$/.test(n)) ou.push(`cm.CODIGO = :n${i}`);
		}
		where.push(`(${ou.join(' OR ')})`);
	});
	for (const [campo, coluna] of [['nsu', 'cm.DOC_CARTAO'], ['autorizacao', 'cm.AUTORIZACAO_CARTAO']]) {
		const v = String(q[campo] || '').trim();
		if (v) { where.push(`${coluna} LIKE :${campo}`); repl[campo] = curinga(v); }
	}
	if (regras.codigo(q.conta)) { where.push('cm.CONTA = :conta'); repl.conta = regras.codigo(q.conta); }
	if (regras.codigo(q.cartao)) { where.push('ca.CODIGO = :cartao'); repl.cartao = regras.codigo(q.cartao); }
	if (regras.codigo(q.empresa)) { where.push(cat.daEmpresa(':empresa')); repl.empresa = regras.codigo(q.empresa); }

	const periodo = (campo, expressao) => {
		if (dataIso(q[`${campo}_inicial`])) { where.push(`${expressao} >= :${campo}_ini`); repl[`${campo}_ini`] = dataIso(q[`${campo}_inicial`]); }
		if (dataIso(q[`${campo}_final`])) { where.push(`${expressao} <= :${campo}_fim`); repl[`${campo}_fim`] = dataIso(q[`${campo}_final`]); }
	};
	periodo('lancamento', 'cm.DATA_LANCAMENTO');
	periodo('credito', 'cm.DATA_CREDITO');
	periodo('conciliacao', cat.CONCILIACAO);
	const vmin = regras.numero(q.valor_inicial);
	const vmax = regras.numero(q.valor_final);
	if (vmin > 0) { where.push('ROUND(cm.VALOR_BRUTO, 2) >= :vmin'); repl.vmin = regras.r2(vmin); }
	if (vmax > 0) { where.push('ROUND(cm.VALOR_BRUTO, 2) <= :vmax'); repl.vmax = regras.r2(vmax); }

	if (q.avancado) {
		const compilado = compilar(q.avancado, cat.campos(), { permitido: () => true });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => db_financeiro.escape(v)));
	}
	return { where: where.join(' AND '), repl };
}

const COLUNAS_LINHA = () => `cm.CODIGO AS codigo, cm.CONTA AS conta, TRIM(ct.NOME) AS conta_nome, ct.FILIAL AS empresa_conta, cm.CARTAO AS cartao,
	ca.CODIGO AS cartao_id, TRIM(ca.NOME) AS cartao_nome, ca.TIPO_CAR AS tipo_cartao, ca.TIPO_FIN AS financiamento, cm.PARCELA AS parcela,
	cm.VALOR_BRUTO AS bruto, cm.JUROS AS taxa, ${cat.VALOR_TAXA} AS valor_taxa, ${cat.LIQUIDO} AS liquido,
	DATE_FORMAT(${cat.data('cm.DATA_LANCAMENTO')}, '%Y-%m-%d') AS lancamento, DATE_FORMAT(${cat.data('cm.DATA_CREDITO')}, '%Y-%m-%d') AS credito,
	DATE_FORMAT(${cat.CONCILIACAO}, '%Y-%m-%d') AS conciliacao, cm.BAIXADO AS baixado, cm.COD_ANTECIPACAO AS antecipacao,
	cm.MVTO_DIN AS mvto_din, cm.MVTO_JUR AS mvto_jur, cm.CLIENTE AS cliente_manual, TRIM(cm.DOC_CARTAO) AS nsu,
	TRIM(cm.AUTORIZACAO_CARTAO) AS autorizacao, TRIM(cm.CONTROLE_CARTAO) AS controle, ${cat.HISTORICO} AS historico,
	(SELECT TRIM(cl.NOME) FROM ${b.PUB()}.cad_clie cl WHERE cl.CODIGO = cm.CLIENTE AND cm.CLIENTE > 0) AS cliente_manual_nome`;

/**
 * Títulos a receber de origem de cada recebível (Detalhes... do desktop, sem os agrupados):
 * Map código → [{ titulo, documento, cliente, cliente_nome, filial, valor, vencimento, data_pgto }].
 */
async function titulosDe(codigos, t = null) {
	const lista = [...new Set((codigos || []).map(Number).filter((n) => n > 0))];
	if (!lista.length) return new Map();
	const linhas = await b.consultar(`SELECT x.CARTAO AS mov, cr.CODIGO AS titulo, TRIM(cr.DOCUMENTO) AS documento, cr.CLIENTE AS cliente,
			TRIM(cl.NOME) AS cliente_nome, cr.FILIAL AS filial, cr.VALOR AS valor, cr.CENTRO_CUSTO AS plano, cr.DEPART AS centro,
			DATE_FORMAT(${cat.data('cr.VENCIMENTO')}, '%Y-%m-%d') AS vencimento, DATE_FORMAT(${cat.data('cr.DATA_PGTO')}, '%Y-%m-%d') AS data_pgto
		FROM ${b.FIN()}.contas_cartoes x
		JOIN ${b.FIN()}.ct_receb cr ON cr.CODIGO = x.CT_RECEB
		LEFT JOIN ${b.PUB()}.cad_clie cl ON cl.CODIGO = cr.CLIENTE
		WHERE x.CARTAO IN (:lista) AND IFNULL(cr.AGRUP_DESTINO, 0) = 0
		ORDER BY x.CARTAO, cr.CODIGO`, { lista }, t);
	const mapa = new Map();
	for (const l of linhas) {
		const k = Number(l.mov);
		if (!mapa.has(k)) mapa.set(k, []);
		mapa.get(k).push({
			titulo: Number(l.titulo), documento: l.documento || '', cliente: Number(l.cliente) || 0, cliente_nome: l.cliente_nome || '',
			filial: Number(l.filial) || 0, valor: b.r2(l.valor), plano: Number(l.plano) || 0, centro: Number(l.centro) || 0,
			vencimento: l.vencimento, data_pgto: l.data_pgto,
		});
	}
	return mapa;
}

/** Linha da API: números, situação para a tela, títulos de origem resumidos e o que o lançamento permite. */
function linha(l, titulos, hoje) {
	const rec = {
		codigo: Number(l.codigo), conta: Number(l.conta) || 0, conta_nome: l.conta_nome || '', empresa_conta: Number(l.empresa_conta) || 0,
		cartao: Number(l.cartao) || 0, cartao_id: Number(l.cartao_id) || 0, cartao_nome: l.cartao_nome || '', tipo_cartao: l.tipo_cartao || '',
		tipo_cartao_texto: cat.TIPOS_CARTAO[l.tipo_cartao] || '', financiamento: l.tipo_cartao === 'C' ? (l.financiamento === 'L' ? 'L' : 'A') : '',
		parcela: Number(l.parcela) || 0, bruto: b.r2(l.bruto), taxa: b.r2(l.taxa), valor_taxa: b.r2(l.valor_taxa), liquido: b.r2(l.liquido),
		lancamento: l.lancamento, credito: l.credito, conciliacao: l.baixado === 'S' ? l.conciliacao : null,
		baixado: l.baixado === 'S' ? 'S' : 'N', antecipacao: Number(l.antecipacao) || 0, mvto_din: Number(l.mvto_din) || 0, mvto_jur: Number(l.mvto_jur) || 0,
		nsu: l.nsu || '', autorizacao: l.autorizacao || '', controle: l.controle || '', historico: l.historico || '',
	};
	const lista = titulos || [];
	rec.titulos = lista.length;
	rec.titulo = lista.length ? lista[0].titulo : 0;
	rec.documento = [...new Set(lista.map((x) => x.documento).filter(Boolean))].join(', ');
	rec.cliente = lista.length ? lista[0].cliente : Number(l.cliente_manual) || 0;
	rec.cliente_nome = lista.length ? [...new Set(lista.map((x) => x.cliente_nome).filter(Boolean))].join(', ') : l.cliente_manual_nome || '';
	rec.manual = !lista.length;
	rec.situacao = regras.situacao(rec, hoje);
	rec.acoes = regras.acoes(rec);
	return rec;
}

/** Ordem pedida pela grid (`[{campo, ordem}]`); padrão do desktop: código. */
function ordem(q) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && cat.ORDENACOES[pedida.campo]) return `${cat.ORDENACOES[pedida.campo]} ${direcao}, cm.CODIGO ${direcao}`;
	} catch (e) { /* ordem inválida: a padrão */ }
	return 'cm.CODIGO ASC';
}

/** Listagem: { total, data, resumo: { quantidade, bruto, taxa, liquido } }. somente_total=1: { total }. */
async function listar(q, acesso, { limiteMaximo = LIMITE_LISTA } = {}) {
	const cond = condicoes(q, acesso);
	const [contagem] = await b.consultar(`SELECT COUNT(*) AS total, IFNULL(SUM(cm.VALOR_BRUTO), 0) AS bruto, IFNULL(SUM(${cat.LIQUIDO}), 0) AS liquido
		${cat.FROM()} WHERE ${cond.where}`, cond.repl);
	const total = Number(contagem && contagem.total) || 0;
	if (String(q.somente_total) === '1') return { total };
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, limiteMaximo) : LIMITE_EXPORTACAO;
	const linhas = total ? await b.consultar(`SELECT ${COLUNAS_LINHA()} ${cat.FROM()} WHERE ${cond.where}
		ORDER BY ${ordem(q)} LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.repl) : [];
	const titulos = await titulosDe(linhas.map((l) => l.codigo));
	const hoje = b.agora().data;
	const bruto = b.r2(contagem.bruto);
	const liquido = b.r2(contagem.liquido);
	return {
		total,
		data: linhas.map((l) => linha(l, titulos.get(Number(l.codigo)), hoje)),
		resumo: { quantidade: total, bruto, liquido, taxa: b.r2(bruto - liquido) },
	};
}

/** O recebível está num lote da XKEY Conciliação ainda válido (banco sem as tabelas: não). */
async function conciliadoPelaXkey(codigo, t = null) {
	try {
		const [r] = await b.consultar(`SELECT COUNT(*) AS qtd FROM ${b.PRI()}.item_conciliacao_conciliadora i
			JOIN ${b.PRI()}.conciliacao_conciliadora c ON c.ID = i.CONCILIACAO_CONCILIADORA_ID
			WHERE i.MOVIMENTO_CARTAO_ID = :codigo AND c.STATUS <> 'ESTORNADO'`, { codigo: Number(codigo) || 0 }, t);
		return Number(r && r.qtd) > 0;
	} catch (erro) {
		if (/doesn't exist/i.test(erro.message)) return false;
		throw erro;
	}
}

/** O que liga o lançamento à XKEY Conciliação, para o histórico: vínculos manuais, pagamentos e lotes (inclusive estornados). */
async function rastroXkey(codigo) {
	try {
		const itens = await b.consultar(`SELECT CONCILIACAO_CONCILIADORA_ID AS lote, REGISTRO_CONCILIADORA_ID AS pagamento
			FROM ${b.PRI()}.item_conciliacao_conciliadora WHERE MOVIMENTO_CARTAO_ID = :codigo`, { codigo });
		const vinculos = await b.consultar(`SELECT ID AS id, CONCILIADORA_ID AS pagamento
			FROM ${b.PRI()}.conciliacao_manual_conciliadora WHERE MOVIMENTO_CARTAO_ID = :codigo`, { codigo });
		return {
			vinculos: vinculos.map((v) => Number(v.id)), lotes: [...new Set(itens.map((i) => Number(i.lote)))],
			pagamentos: [...new Set([...itens, ...vinculos].map((x) => String(x.pagamento || '').trim()).filter(Boolean))],
		};
	} catch (erro) {
		if (/doesn't exist/i.test(erro.message)) return { vinculos: [], pagamentos: [], lotes: [] };
		throw erro;
	}
}

/**
 * Um lançamento (com `travar`, SELECT ... FOR UPDATE na transação), com os títulos de origem e as ações.
 * null quando não existe ou a conta não é visível ao usuário.
 */
async function ler(codigo, acesso, { t = null, travar = false } = {}) {
	const [l] = await b.consultar(`SELECT ${COLUNAS_LINHA()} ${cat.FROM()} WHERE cm.CODIGO = :codigo AND ${contasVisiveis(acesso)}
		${travar ? 'FOR UPDATE' : ''}`, { codigo: Number(codigo) || 0 }, t);
	if (!l) return null;
	const titulos = (await titulosDe([l.codigo], t)).get(Number(l.codigo)) || [];
	const rec = linha(l, titulos, b.agora().data);
	rec.conciliado_xkey = rec.baixado === 'S' ? await conciliadoPelaXkey(rec.codigo, t) : false;
	rec.acoes = regras.acoes(rec);
	rec.lista_titulos = titulos;
	return rec;
}

/** Cartões ativos das contas visíveis (TCartaoUtils.setCombobox), para o filtro, o Novo e a troca de cartão. */
async function cartoes(acesso, { codigo = 0, t = null } = {}) {
	const linhas = await b.consultar(`SELECT ca.CODIGO AS codigo, ca.CONTA AS conta, ca.CARTAO AS cartao, TRIM(ca.NOME) AS nome, ca.JUROS AS taxa,
			ca.TIPO_CAR AS tipo, IF(ca.TIPO_CAR = 'D', '', IF(ca.TIPO_FIN = 'L', 'L', 'A')) AS financiamento, IFNULL(ca.INTER_PARCELAS, 0) AS intervalo,
			GREATEST(IFNULL(ca.QTDE_PARCELAS, 1), 1) AS parcelas_padrao, IFNULL(ca.INTEGRAR_CONCILIADORA, 'N') AS integrar_conciliadora,
			TRIM(ct.NOME) AS conta_nome, ct.FILIAL AS filial
		FROM ${b.FIN()}.ct_cartao ca JOIN ${b.FIN()}.ct_mvto ct ON ct.CODIGO = ca.CONTA
		WHERE IFNULL(ca.ATIVO, 'S') = 'S' ${acesso.contas || ''} ${codigo ? 'AND ca.CODIGO = :codigo' : ''}
		ORDER BY ct.FILIAL, ct.NOME, ca.CARTAO`, { codigo: Number(codigo) || 0 }, t);
	return linhas.map((c) => ({ ...c, codigo: Number(c.codigo), conta: Number(c.conta), cartao: Number(c.cartao), taxa: b.r2(c.taxa), filial: Number(c.filial) || 0 }));
}

/**
 * Opções da tela: contas com cartão ativo (cada uma com os cartões), empresas liberadas, a data de hoje e se a
 * conciliação pode usar o plano/centro do título original (só com o parâmetro "Permitir baixa múltipla" = N, como o desktop).
 */
async function opcoes(acesso) {
	const [lista, empresas, [param]] = await Promise.all([
		cartoes(acesso),
		b.consultar(`SELECT E.FILIAL AS filial, COALESCE(NULLIF(TRIM(E.NOME_FANTASIA), ''), NULLIF(TRIM(E.NOME_REDUZ), ''), TRIM(E.RAZAO_SOCIAL)) AS nome
			FROM ${b.PRI()}.empresas E WHERE 1 = 1 ${acesso.empresas || ''} ORDER BY E.FILIAL`),
		b.consultar(`SELECT PERMITIR_BAIXA_MULTIPLA AS multipla FROM ${b.PRI()}.parametros LIMIT 1`),
	]);
	const contas = new Map();
	for (const c of lista) {
		if (!contas.has(c.conta)) contas.set(c.conta, { codigo: c.conta, nome: c.conta_nome, filial: c.filial, cartoes: [] });
		contas.get(c.conta).cartoes.push({ codigo: c.codigo, cartao: c.cartao, nome: c.nome, tipo: c.tipo, financiamento: c.financiamento, taxa: c.taxa,
			intervalo: Number(c.intervalo) || 0, parcelas_padrao: Number(c.parcelas_padrao) || 1 });
	}
	const hoje = b.agora().data;
	return {
		contas: [...contas.values()],
		empresas: empresas.map((e) => ({ filial: Number(e.filial), nome: e.nome || `Empresa ${e.filial}` })),
		usar_titulo_original: String(param && param.multipla || '').trim() === 'N',
		hoje,
		mes: { inicio: `${hoje.slice(0, 8)}01`, fim: new Date(Date.UTC(Number(hoje.slice(0, 4)), Number(hoje.slice(5, 7)), 0)).toISOString().slice(0, 10) },
		limites: regras.LIMITES,
	};
}

module.exports = { LIMITE_LISTA, LIMITE_EXPORTACAO, condicoes, listar, ler, titulosDe, cartoes, opcoes, conciliadoPelaXkey, rastroXkey, contasVisiveis };
