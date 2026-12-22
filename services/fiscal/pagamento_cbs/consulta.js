const b = require('../dfe/banco');
const filiais = require('../../../utils/filiais_usuario');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const configuracao = require('../credito_ibscbs/configuracao');
const { exigir, ErroPagamento, PRI, PUB, FIN } = require('./estrutura');
const cat = require('./catalogo');
const regras = require('./regras');
const ligacao = require('./ligacao');

/*
 * Leitura dos pagamentos de CBS: listagem com os totais, prévia, títulos sugeridos para a ligação manual e os pagamentos
 * de uma chave (telas Débitos e Créditos). Filiais (decisão 13): o PCONT é da raiz (FILIAL nula) e só aparece para quem
 * tem todas as empresas daquela raiz liberadas; o RAD segue a empresa da nota.
 */

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000;
const r2 = regras.r2;
const ehData = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
const formatarDoc = (v) => {
	const d = regras.digitos(v);
	if (d.length === 14) return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
	if (d.length === 11) return d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
	return d;
};
const mesAno = (iso) => (iso ? `${iso.slice(5, 7)}/${iso.slice(0, 4)}` : null);

/** Condição das empresas liberadas: RAD pela empresa; PCONT (sem empresa) só nas raízes com todas as empresas liberadas. */
async function condicaoFiliais(req, coluna = 'P.FILIAL', colunaBase = 'P.CNPJ_BASE') {
	const lista = await filiais.permitidas(req);
	if (lista === null) return '';
	if (!lista.length) return ' AND 1 = 0';
	const liberadas = new Set(lista);
	const completas = (await configuracao.listar(null)).filter((c) => c.filiais.length && c.filiais.every((f) => liberadas.has(f.filial))).map((c) => c.base);
	const raiz = completas.length ? ` OR (${coluna} IS NULL AND ${colunaBase} IN (${completas.map((x) => b.escape(x)).join(',')}))` : '';
	return ` AND (${coluna} IN (${lista.join(',')})${raiz})`;
}

async function condicoes(req, q) {
	const where = [`1 = 1${await condicaoFiliais(req)}`];
	const repl = {};
	if (ehData(q.de)) { where.push('P.DATA_ARRECADACAO >= :de'); repl.de = q.de; }
	if (ehData(q.ate)) { where.push('P.DATA_ARRECADACAO <= :ate'); repl.ate = q.ate; }
	if (regras.ORIGENS[q.origem]) { where.push('P.ORIGEM = :origem'); repl.origem = q.origem; }
	if (regras.APIS[q.api]) { where.push('P.API = :api'); repl.api = q.api; }
	if (/^\d{8}$/.test(String(q.base || ''))) { where.push('P.CNPJ_BASE = :base'); repl.base = String(q.base); }
	if (Number(q.empresa) > 0) { where.push('P.FILIAL = :empresa'); repl.empresa = Number(q.empresa); }
	const s = String(q.situacao || '');
	if (s === 'PENDENTES') { where.push('P.SITUACAO IN (:pendentes)'); repl.pendentes = regras.PENDENTES; } else if (regras.SITUACOES[s]) { where.push('P.SITUACAO = :situacao'); repl.situacao = s; }
	const x = cat.expressoes();
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10).forEach((p, i) => {
		repl[`t${i}`] = `%${p.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
		const ou = [`${x.nome} LIKE :t${i}`];
		const d = regras.digitos(p);
		if (d.length >= 3) {
			repl[`d${i}`] = `%${d}%`;
			ou.push(`P.NUMERO_DARF LIKE :d${i}`, `P.NI_ADQUIRENTE LIKE :d${i}`, `P.NI_CONTRIBUINTE LIKE :d${i}`,
				`EXISTS (SELECT 1 FROM ${PRI}.cbs_pagamento_item IT WHERE IT.PAGAMENTO_ID = P.ID AND (IT.CHAVE LIKE :d${i} OR IT.NI_FORNECEDOR LIKE :d${i} OR IT.NI_CONTRIBUINTE LIKE :d${i}))`);
		}
		where.push(`(${ou.join(' OR ')})`);
	});
	if (q.avancado) {
		const compilado = compilar(q.avancado, cat.campos(), { permitido: () => true });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => b.escape(v)));
	}
	return { where: where.join(' AND '), repl, x };
}

function ordem(q, extras) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		const sql = pedida && cat.ordenacoes()[pedida.campo];
		if (sql) return `${sql} ${direcao}, P.ID ${direcao}`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, P.ID ${direcao}`;
	} catch (erro) { /* ordem inválida: a padrão */ }
	return 'P.DATA_ARRECADACAO DESC, P.ID DESC';
}

const CAMPOS = (x) => `P.ID, P.CNPJ_BASE, P.API, P.ORIGEM, P.NUMERO_DARF, P.TIPO, DATE_FORMAT(P.DATA_ARRECADACAO, '%Y-%m-%d') ARRECADACAO, P.PRINCIPAL, P.MULTA, P.JUROS, P.TOTAL,
	P.FILIAL, TRIM(EM.NOME_REDUZ) EMPRESA_NOME, P.DARF_ID, D.SITUACAO DARF_SITUACAO, P.PAGAR_ID, T.CODIGO TITULO, T.VALOR TITULO_VALOR, ${x.tituloPago} TITULO_PAGO,
	IF(T.DATA_PGTO IS NULL OR T.DATA_PGTO = '0000-00-00', NULL, DATE_FORMAT(T.DATA_PGTO, '%Y-%m-%d')) TITULO_PAGO_EM, P.LIGACAO, P.CANDIDATOS, P.SITUACAO, P.AMBIENTE,
	${x.nome} NOME, ${x.ni} NI, ${x.periodos} PERIODOS, DATE_FORMAT(${x.vencimento}, '%Y-%m-%d') VENCIMENTO, ${x.notas} NOTAS, TRIM(LV.NOME) LIGADO_POR_NOME,
	DATE_FORMAT(P.LIGADO_EM, '%Y-%m-%d %H:%i:%s') LIGADO_EM_TXT, P.LIGACAO_BLOQUEADA`;

function montar(l) {
	return {
		id: Number(l.ID), base: l.CNPJ_BASE, api: l.API, origem: l.ORIGEM, origem_rotulo: regras.ORIGENS[l.ORIGEM] || '', numero_darf: l.NUMERO_DARF, tipo: l.TIPO,
		data_arrecadacao: l.ARRECADACAO, periodos: l.PERIODOS || '', vencimento: l.VENCIMENTO || null, principal: r2(l.PRINCIPAL), multa: r2(l.MULTA), juros: r2(l.JUROS), total: r2(l.TOTAL),
		empresa: l.FILIAL === null ? null : Number(l.FILIAL), empresa_nome: l.FILIAL === null ? '' : `${String(l.FILIAL).padStart(2, '0')} - ${l.EMPRESA_NOME || ''}`,
		nome: l.NOME || (l.ORIGEM === 'PAGO_PELA_EMPRESA' ? 'Receita Federal' : ''), ni: formatarDoc(l.NI), notas: Number(l.NOTAS) || 0,
		darf_id: Number(l.DARF_ID) || null, darf_situacao: l.DARF_SITUACAO || null, pagar_id: l.TITULO ? Number(l.TITULO) : null, titulo_valor: l.TITULO ? r2(l.TITULO_VALOR) : null,
		titulo_pago: l.TITULO_PAGO === 'S', titulo_pago_em: l.TITULO_PAGO === 'S' ? l.TITULO_PAGO_EM : null, ligacao: l.LIGACAO || null, ligacao_rotulo: regras.LIGACOES[l.LIGACAO] || '',
		candidatos: regras.lerCandidatos(l.CANDIDATOS), situacao: l.SITUACAO, situacao_rotulo: regras.SITUACOES[l.SITUACAO] || '', pendente: regras.PENDENTES.includes(l.SITUACAO),
		ambiente: l.AMBIENTE, teste: l.AMBIENTE !== 'PRODUCAO',
	};
}

/** Listagem: { total, totais, data }. extras: colunas escolhidas com SQL. */
async function listar(req, q = {}, { extras = [] } = {}) {
	await exigir();
	const c = await condicoes(req, q);
	const from = cat.origem();
	if (String(q.somente_total) === '1') {
		const [n] = await b.consultar(`SELECT COUNT(*) total ${from} WHERE ${c.where}`, c.repl);
		return { total: Number(n.total) };
	}
	const catalogo = cat.colunas();
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_LISTA) : LIMITE_EXPORTACAO;
	const [resumo, linhas] = await Promise.all([
		totais(from, c),
		b.consultar(`SELECT ${CAMPOS(c.x)} ${extras.map((k) => `, ${catalogo[k].sql} AS col_${k}`).join('')} ${from} WHERE ${c.where}
			ORDER BY ${ordem(q, extras)} LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, c.repl),
	]);
	return { ...resumo, data: linhas.map((l) => ({ ...montar(l), ...Object.fromEntries(extras.map((k) => [`col_${k}`, l[`col_${k}`]])) })) };
}

/** Totais do filtro: { total, totais: { arrecadado, pendentes, situacoes: { K: { quantidade, total } }, por_origem } }. */
async function totais(from, { where, repl }) {
	const linhas = await b.consultar(`SELECT P.SITUACAO, P.ORIGEM, COUNT(*) QTD, SUM(P.TOTAL) TOTAL ${from} WHERE ${where} GROUP BY P.SITUACAO, P.ORIGEM`, repl);
	const situacoes = {};
	const porOrigem = {};
	let qtd = 0;
	let arrecadado = 0;
	let pendentes = 0;
	for (const l of linhas) {
		const n = Number(l.QTD);
		const v = r2(l.TOTAL);
		qtd += n;
		arrecadado = r2(arrecadado + v);
		if (regras.PENDENTES.includes(l.SITUACAO)) pendentes += n;
		situacoes[l.SITUACAO] = { quantidade: (situacoes[l.SITUACAO] ? situacoes[l.SITUACAO].quantidade : 0) + n, total: r2((situacoes[l.SITUACAO] ? situacoes[l.SITUACAO].total : 0) + v) };
		porOrigem[l.ORIGEM] = { quantidade: (porOrigem[l.ORIGEM] ? porOrigem[l.ORIGEM].quantidade : 0) + n, total: r2((porOrigem[l.ORIGEM] ? porOrigem[l.ORIGEM].total : 0) + v) };
	}
	return { total: qtd, totais: { arrecadado, pendentes, situacoes, por_origem: porOrigem } };
}

/** Linha do pagamento, só se o usuário pode ver (404 senão). */
async function lerPagamento(req, id) {
	await exigir();
	const x = cat.expressoes();
	const [l] = await b.consultar(`SELECT ${CAMPOS(x)} ${cat.origem()} WHERE P.ID = :id${await condicaoFiliais(req)}`, { id: Number(id) || 0 });
	if (!l) throw new ErroPagamento(404, 'Pagamento não encontrado (ou de uma empresa que não está liberada para você).');
	return { linha: l, p: montar(l) };
}

const brl = (v) => `R$ ${r2(v).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
const dataBr = (iso) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '');

/** Avisos da prévia, em frases para o usuário ("segundo a Receita": decisão 17). */
function avisos(p, { darf, titulo, itens, candidatos }) {
	const a = [];
	if (p.situacao === 'TITULO_EM_ABERTO') a.push(`Segundo a Receita, o DARF foi pago em ${dataBr(p.data_arrecadacao)}, mas o título ${titulo ? titulo.codigo : ''} continua em aberto no contas a pagar. O MaestriaTech não baixa o título: confira o comprovante e faça a baixa.`);
	if (p.situacao === 'SEM_TITULO') a.push('Segundo a Receita, o DARF foi pago, mas ele não tem título no contas a pagar (gerado sem título ou em produção restrita). Ligue o pagamento ao título, se houver.');
	if (p.situacao === 'SEM_DARF_NO_SAX') a.push('O DARF deste pagamento não foi gerado pelo MaestriaTech (ou o MaestriaTech não o reconheceu). Ligue o pagamento ao título do contas a pagar ou a um dos DARFs.');
	if (p.situacao === 'A_CONFERIR') a.push(`${candidatos.length} DARFs do MaestriaTech servem para este pagamento. Escolha o certo para ligar.`);
	if (p.situacao === 'VALOR_DIFERENTE') a.push(`Foram pagos ${brl(p.total)}, e o ${darf ? `DARF nº ${darf.id}` : 'título'} é de ${brl(darf ? darf.total : (titulo ? titulo.valor : 0))}. Confira o comprovante (multa e juros pagos depois do vencimento entram aqui).`);
	if (p.situacao === 'NAO_ABATIDO') a.push('O valor recolhido não foi abatido (inteiro) do título do fornecedor. Abata o valor no título a pagar da nota ou peça o desconto ao fornecedor.');
	if (p.situacao === 'CLIENTE_RECEBER_ABERTO') a.push('O cliente recolheu a CBS desta nota direto à Receita, e o título a receber da nota está em aberto sem o desconto desse valor. Dê o desconto no título (o MaestriaTech não faz sozinho).');
	if (p.situacao === 'CLIENTE_CONFERIDO') a.push('O cliente recolheu a CBS desta nota direto à Receita. O valor deixa de ser cobrado da empresa.');
	if (darf && darf.substituido) a.push(`O DARF pago (nº ${darf.id}) tinha sido substituído por outro. Confira se o DARF novo não foi pago também.`);
	if (itens.some((i) => i.chave && !i.nota_id)) a.push('Há nota deste pagamento que não está no MaestriaTech.');
	if (p.multa || p.juros) a.push(`Pago com ${brl(p.multa)} de multa e ${brl(p.juros)} de juros.`);
	if (p.teste) a.push('Pagamento da produção restrita (testes da Receita).');
	return a;
}

/** Prévia: itens, DARF ligado, título, candidatos, avisos e histórico. */
async function detalhe(req, id) {
	const { linha, p } = await lerPagamento(req, id);
	const [itens, historico, darfs, [d], [t]] = await Promise.all([
		b.consultar(`SELECT I.*, DATE_FORMAT(I.PERIODO, '%Y-%m-%d') PERIODO_ISO, DATE_FORMAT(I.VENCIMENTO, '%Y-%m-%d') VENCIMENTO_ISO, DD.NUMERO DEB_NUMERO, DD.DESTINATARIO_NOME, DD.DESTINATARIO_DOC,
				CD.NUMERO CRED_NUMERO, CD.EMITENTE_NOME, CD.EMITENTE_DOC, NF.NUMERO_NF,
				(SELECT SUM(X.VALOR_ABATIDO) FROM ${PRI}.cbs_darf_documento X WHERE X.DARF_ID = :darf AND X.CHAVE = I.CHAVE) ABATIDO
			FROM ${PRI}.cbs_pagamento_item I LEFT JOIN ${PRI}.debito_cbs_documento DD ON DD.ID = I.DEBITO_DOCUMENTO_ID
			LEFT JOIN ${PRI}.credito_ibscbs_documento CD ON CD.ID = I.CREDITO_DOCUMENTO_ID LEFT JOIN ${PRI}.cad_nf NF ON NF.CODIGO = I.NOTA
			WHERE I.PAGAMENTO_ID = :id ORDER BY I.SEQUENCIAL`, { id: p.id, darf: p.darf_id || 0 }),
		b.consultar(`SELECT TOTAL, ITENS, DATE_FORMAT(GRAVADO_EM, '%Y-%m-%d %H:%i:%s') GRAVADO FROM ${PRI}.cbs_pagamento_historico WHERE PAGAMENTO_ID = :id ORDER BY ID DESC LIMIT 50`, { id: p.id }),
		regras.TIPO_DARF[p.origem] ? ligacao.ler(p.id).then((cru) => ligacao.darfsPossiveis(cru)) : [],
		p.darf_id ? b.consultar(`SELECT ID, TIPO, SITUACAO, DATE_FORMAT(PERIODO, '%Y-%m-%d') PERIODO, VALOR_TOTAL, DATE_FORMAT(VENCIMENTO, '%Y-%m-%d') VENCIMENTO, NUMERO_DARF FROM ${PRI}.cbs_darf WHERE ID = :id`, { id: p.darf_id }) : [],
		// baixas-somente-leitura: só mostra o título ligado
		p.pagar_id ? b.consultar(`SELECT CODIGO, DOCUMENTO, FILIAL, VALOR, DATE_FORMAT(VENCIMENTO, '%Y-%m-%d') VENCIMENTO, VALOR_PAGO,
			IF(DATA_PGTO IS NULL OR DATA_PGTO = '0000-00-00', NULL, DATE_FORMAT(DATA_PGTO, '%Y-%m-%d')) DATA_PGTO FROM ${FIN}.ct_pagar WHERE CODIGO = :c`, { c: p.pagar_id }) : [],
	]);
	const receber = p.origem === 'RECOLHIDO_POR_CLIENTE' ? await ligacao.receberDasNotas(itens.map((i) => i.NOTA)) : new Map();
	const itensTela = itens.map((i) => ({
		sequencial: Number(i.SEQUENCIAL), periodo: mesAno(i.PERIODO_ISO), vencimento: i.VENCIMENTO_ISO, chave: i.CHAVE || '',
		numero_nota: i.NUMERO_NF ? String(i.NUMERO_NF) : (i.DEB_NUMERO || i.CRED_NUMERO || ''), nome: i.DESTINATARIO_NOME || i.EMITENTE_NOME || '',
		ni: formatarDoc(i.NI_FORNECEDOR || i.DESTINATARIO_DOC || i.EMITENTE_DOC || i.NI_CONTRIBUINTE || ''),
		principal: r2(i.PRINCIPAL), multa: r2(i.MULTA), juros: r2(i.JUROS), total: r2(i.TOTAL), nota_id: Number(i.NOTA) || null,
		debito_documento_id: Number(i.DEBITO_DOCUMENTO_ID) || null, credito_documento_id: Number(i.CREDITO_DOCUMENTO_ID) || null,
		receber: p.origem === 'RECOLHIDO_POR_CLIENTE' && i.NOTA ? (receber.get(Number(i.NOTA)) || { abertos: 0, valor: 0, desconto: 0 }) : null,
		abatido: p.origem === 'RECOLHIDO_PELA_EMPRESA' ? r2(i.ABATIDO) : null,
	}));
	const darf = d ? {
		id: Number(d.ID), tipo: d.TIPO, situacao: d.SITUACAO, situacao_rotulo: ligacao.SITUACOES_DARF[d.SITUACAO] || d.SITUACAO, periodo: mesAno(d.PERIODO), total: r2(d.VALOR_TOTAL),
		vencimento: d.VENCIMENTO, numero: d.NUMERO_DARF || null, substituido: d.SITUACAO === 'SUBSTITUIDO',
	} : null;
	const titulo = t ? {
		codigo: Number(t.CODIGO), documento: t.DOCUMENTO || '', filial: Number(t.FILIAL), valor: r2(t.VALOR), vencimento: t.VENCIMENTO,
		pago: Number(t.VALOR_PAGO) > 0 && !!t.DATA_PGTO, valor_pago: r2(t.VALOR_PAGO), data_pgto: t.DATA_PGTO,
	} : null;
	const candidatos = darfs.map((c) => ({
		id: c.id, tipo: c.tipo, periodo: mesAno(c.periodo), total: c.total, vencimento: c.vencimento, situacao: c.situacao, situacao_rotulo: ligacao.SITUACOES_DARF[c.situacao] || c.situacao,
		numero: c.numero || null, sugerido: p.candidatos.includes(c.id),
	}));
	return {
		...p, itens: itensTela, darf, titulo, candidatos_darf: candidatos,
		avisos: avisos(p, { darf, titulo, itens: itensTela, candidatos: p.candidatos }),
		historico: historico.map((h) => {
			let lista = [];
			try { lista = JSON.parse(h.ITENS || '[]'); } catch (e) { lista = []; }
			return { gravado_em: h.GRAVADO, total: r2(h.TOTAL), itens: Array.isArray(lista) ? lista : [] };
		}),
		ligado_por: linha.LIGADO_POR_NOME || '', ligado_em: linha.LIGADO_EM_TXT || null, ligacao_bloqueada: linha.LIGACAO_BLOQUEADA === 'S',
	};
}

/**
 * Títulos sugeridos para a ligação manual (decisão 8): fornecedor do parâmetro do DARF (a Receita Federal) das empresas
 * da raiz, valor ± R$ 1,00, vencimento ± 45 dias da arrecadação, abertos ou baixados e não ligados a outro pagamento.
 */
async function titulosSugeridos(req, id) {
	const { p } = await lerPagamento(req, id);
	const raiz = (await configuracao.listar(req)).find((c) => c.base === p.base);
	const empresas = raiz ? raiz.filiais.map((f) => f.filial) : [];
	if (!empresas.length) return [];
	const parametros = await b.consultar(`SELECT DISTINCT darf_cbs_fornecedor f FROM ${PRI}.empresa_parametros WHERE empresa_id IN (:empresas) AND darf_cbs_fornecedor > 0`, { empresas }).catch(() => []);
	const fornecedores = parametros.map((l) => Number(l.f)).filter((n) => n > 0);
	// baixas-somente-leitura: só lista os títulos
	const linhas = await b.consultar(`SELECT T.CODIGO, T.DOCUMENTO, T.FILIAL, T.VALOR, DATE_FORMAT(T.VENCIMENTO, '%Y-%m-%d') VENCIMENTO, T.VALOR_PAGO,
			IF(T.DATA_PGTO IS NULL OR T.DATA_PGTO = '0000-00-00', NULL, DATE_FORMAT(T.DATA_PGTO, '%Y-%m-%d')) DATA_PGTO, TRIM(IFNULL(NULLIF(F.NOME_FANTASIA, ''), F.RAZAO_SOCIAL)) FORNECEDOR
		FROM ${FIN}.ct_pagar T LEFT JOIN ${PUB}.cad_forn F ON F.CODIGO = T.FORNECEDOR
		WHERE T.FILIAL IN (:empresas) ${fornecedores.length ? 'AND T.FORNECEDOR IN (:fornecedores)' : ''} AND T.VALOR BETWEEN :min AND :max
			AND T.VENCIMENTO BETWEEN DATE_SUB(:data, INTERVAL 45 DAY) AND DATE_ADD(:data, INTERVAL 45 DAY)
			AND NOT EXISTS (SELECT 1 FROM ${PRI}.cbs_pagamento X WHERE X.PAGAR_ID = T.CODIGO AND X.ID <> :id)
		ORDER BY ABS(T.VALOR - :valor), ABS(DATEDIFF(T.VENCIMENTO, :data)) LIMIT 50`,
	{ empresas, fornecedores, min: r2(p.total - 1), max: r2(p.total + 1), data: p.data_arrecadacao, id: p.id, valor: p.total });
	return linhas.map((l) => ({
		codigo: Number(l.CODIGO), documento: l.DOCUMENTO || '', fornecedor: l.FORNECEDOR || '', valor: r2(l.VALOR), vencimento: l.VENCIMENTO,
		pago: Number(l.VALOR_PAGO) > 0 && !!l.DATA_PGTO, data_pgto: l.DATA_PGTO, filial: Number(l.FILIAL),
	}));
}

/** Pagamentos e recolhimentos de uma chave (prévias de Débitos e Créditos). req nulo: sem filtro de empresas. */
async function porChave(req, chave) {
	await exigir();
	const c = regras.digitos(chave);
	if (!c) return [];
	const linhas = await b.consultar(`SELECT DISTINCT P.ID, P.ORIGEM, P.NUMERO_DARF, DATE_FORMAT(P.DATA_ARRECADACAO, '%Y-%m-%d') ARRECADACAO, P.PRINCIPAL, P.TOTAL, P.SITUACAO
		FROM ${PRI}.cbs_pagamento P JOIN ${PRI}.cbs_pagamento_item I ON I.PAGAMENTO_ID = P.ID WHERE I.CHAVE = :c${req ? await condicaoFiliais(req) : ''} ORDER BY P.DATA_ARRECADACAO, P.ID`, { c });
	return linhas.map((l) => ({
		id: Number(l.ID), origem: l.ORIGEM, origem_rotulo: regras.ORIGENS[l.ORIGEM] || '', numero_darf: l.NUMERO_DARF, data_arrecadacao: l.ARRECADACAO,
		principal: r2(l.PRINCIPAL), total: r2(l.TOTAL), situacao: l.SITUACAO, situacao_rotulo: regras.SITUACOES[l.SITUACAO] || '',
	}));
}

/** Empresas liberadas para o filtro. */
async function empresas(req) {
	await exigir();
	const linhas = await b.consultar(`SELECT FILIAL, TRIM(NOME_REDUZ) NOME, CNPJ FROM ${PRI}.empresas WHERE 1 = 1${await filiais.condicao(req, 'FILIAL')} ORDER BY FILIAL`);
	return linhas.map((l) => ({ filial: Number(l.FILIAL), nome: l.NOME || '', cnpj: regras.digitos(l.CNPJ), base: regras.digitos(l.CNPJ).slice(0, 8) })).filter((l) => l.base.length === 8);
}

module.exports = { listar, detalhe, lerPagamento, titulosSugeridos, porChave, empresas, condicaoFiliais, avisos, montar };
