const b = require('../dfe/banco');
const configuracao = require('../credito_ibscbs/configuracao');
const { PRI, PUB, ErroDarf, exigir } = require('./estrutura');
const regras = require('./regras');
const titulo = require('./titulo');

/*
 * Leitura do DARF da CBS: prévia antes de pedir (saldo do período ou notas do fornecedor, pendências, DARF ainda aberto,
 * empresa e parâmetros do título), a lista dos DARFs pedidos, o detalhe e o PDF.
 * O DARF vale para a raiz do CNPJ inteira: só gera quem tem todas as empresas da raiz liberadas (decisão 3).
 */

const r2 = regras.r2;
const hoje = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

/** Raiz liberada ao usuário, com o aviso quando faltam empresas dela: { c, todas, faltam }. */
async function raiz(req, base) {
	await exigir();
	const c = await configuracao.ler(req, String(base || ''));
	const tudo = (await configuracao.listar(null)).find((x) => x.base === c.base);
	const liberadas = new Set(c.filiais.map((f) => f.filial));
	const faltam = (tudo ? tudo.filiais : []).filter((f) => !liberadas.has(f.filial));
	return { c, todas: !faltam.length, faltam };
}

function exigirTodas(r) {
	if (r.todas) return;
	throw new ErroDarf(403, `O DARF vale para todas as empresas do CNPJ ${r.c.base}, e você não tem liberadas: ${r.faltam.map((f) => `${f.filial} - ${f.nome}`).join(', ')}.<br><br>Peça a liberação em Cadastros &gt; Colaboradores &gt; Liberação de filial.`, { filiais: true });
}

/** DARFs ainda abertos (pedido em andamento ou gerado e não vencido) que impedem outro para o mesmo período ou nota. */
async function abertos(base, { periodo = null, chaves = [] } = {}, t = null) {
	const sit = `D.SITUACAO IN (:abertas) AND (D.VENCIMENTO IS NULL OR D.VENCIMENTO >= CURDATE())`;
	if (periodo) {
		return b.consultar(`SELECT D.ID, D.SITUACAO, D.VALOR_TOTAL, DATE_FORMAT(D.VENCIMENTO, '%Y-%m-%d') VENCIMENTO FROM ${PRI}.cbs_darf D
			WHERE D.CNPJ_BASE = :base AND D.TIPO = 'CONTRIBUINTE' AND D.PERIODO = :periodo AND ${sit}`, { base, periodo, abertas: regras.ABERTAS }, t);
	}
	if (!chaves.length) return [];
	return b.consultar(`SELECT DISTINCT D.ID, D.SITUACAO, D.VALOR_TOTAL, DATE_FORMAT(D.VENCIMENTO, '%Y-%m-%d') VENCIMENTO, X.CHAVE FROM ${PRI}.cbs_darf D
		JOIN ${PRI}.cbs_darf_documento X ON X.DARF_ID = D.ID WHERE D.CNPJ_BASE = :base AND D.TIPO = 'ADQUIRENTE' AND X.CHAVE IN (:chaves) AND ${sit}`,
	{ base, chaves, abertas: regras.ABERTAS }, t);
}

/** Saldo devedor do período segundo a última busca dos débitos (e o apurado e extinto, para a tela). */
async function saldoPeriodo(base, periodoIso, t = null) {
	const [l] = await b.consultar(`SELECT SUM(O.APURADO) APURADO, SUM(O.EXTINTO) EXTINTO, SUM(O.SALDO_DEVEDOR) SALDO, COUNT(DISTINCT O.DOCUMENTO_ID) DOCUMENTOS
		FROM ${PRI}.debito_cbs_oficial O JOIN ${PRI}.debito_cbs_documento D ON D.ID = O.DOCUMENTO_ID WHERE D.CNPJ_BASE = :base AND O.PERIODO = :periodo`, { base, periodo: periodoIso }, t);
	return { apurado: r2(l.APURADO), extinto: r2(l.EXTINTO), saldo: r2(l.SALDO), documentos: Number(l.DOCUMENTOS) || 0 };
}

/** Documentos emitidos no mês do período ainda pendentes na tela Débitos de CBS (aviso antes de pagar). */
async function pendenciasPeriodo(base, periodoIso) {
	const cat = require('../debito_cbs/catalogo');
	const x = cat.expressoes();
	const ate = new Date(Number(periodoIso.slice(0, 4)), Number(periodoIso.slice(5, 7)), 0).getDate();
	const [l] = await b.consultar(`SELECT COUNT(*) n ${cat.origem()} WHERE D.CNPJ_BASE = :base AND D.EMISSAO BETWEEN :de AND :ate AND ${x.pendente} = 'S'`,
		{ base, de: periodoIso, ate: `${periodoIso.slice(0, 8)}${String(ate).padStart(2, '0')}` });
	return Number(l.n) || 0;
}

/** Empresa sugerida para o título: a matriz (0001) da raiz, senão a de menor código. */
async function empresasDaRaiz(c) {
	const linhas = await b.consultar(`SELECT FILIAL, TRIM(NOME_REDUZ) NOME, CNPJ FROM ${PRI}.empresas WHERE FILIAL IN (:lista) ORDER BY FILIAL`, { lista: c.filiais.map((f) => f.filial).concat(0) });
	const lista = linhas.map((l) => ({ filial: Number(l.FILIAL), nome: l.NOME || '', matriz: regras.digitos(l.CNPJ).slice(8, 12) === '0001' }));
	const sugerida = (lista.find((f) => f.matriz) || lista[0] || {}).filial || null;
	return { lista, sugerida };
}

async function parteDoTitulo(c, ambiente, filial) {
	const empresas = await empresasDaRaiz(c);
	const escolhida = empresas.lista.some((e) => e.filial === Number(filial)) ? Number(filial) : empresas.sugerida;
	const problemas = ambiente === 'PRODUCAO' && escolhida ? await titulo.problemasTitulo(escolhida) : [];
	return {
		empresas: empresas.lista, filial: escolhida, teste: ambiente !== 'PRODUCAO',
		titulo_possivel: ambiente === 'PRODUCAO' && !problemas.length, problemas_titulo: problemas,
	};
}

/** Prévia do DARF do saldo do período (tela Débitos de CBS). */
async function previaContribuinte(req, { base, periodo, filial }) {
	const r = await raiz(req, base);
	const p = regras.periodo(periodo);
	if (!p) throw new ErroDarf(422, 'Informe o período de apuração (MM/AAAA).');
	const t = configuracao.paraTela(r.c);
	const saldo = await saldoPeriodo(r.c.base, p.iso);
	const aberto = (await abertos(r.c.base, { periodo: p.iso }))[0] || null;
	return {
		tipo: 'CONTRIBUINTE', base: r.c.base, nome: r.c.nome, periodo: p.receita, ambiente: t.ambiente, ambiente_rotulo: t.ambiente_rotulo, possui_credencial: t.possui_credencial,
		todas_filiais: r.todas, filiais_faltando: r.faltam, ...saldo, pendencias: await pendenciasPeriodo(r.c.base, p.iso),
		aberto: aberto && { id: Number(aberto.ID), situacao: aberto.SITUACAO, valor_total: r2(aberto.VALOR_TOTAL), vencimento: aberto.VENCIMENTO },
		...(await parteDoTitulo(r.c, t.ambiente, filial)),
	};
}

/** Notas do crédito escolhidas (CBS a apropriar = o que depende do pagamento do fornecedor). */
async function notasCredito(ids, t = null) {
	const lista = [...new Set((ids || []).map(Number).filter((n) => n > 0))].slice(0, 500);
	if (!lista.length) return [];
	const linhas = await b.consultar(`SELECT D.ID, D.CNPJ_BASE, D.FILIAL, D.NOTA, D.CHAVE, D.NUMERO, D.SERIE, D.EMITENTE_DOC, D.EMITENTE_NOME, DATE_FORMAT(D.EMISSAO, '%Y-%m-%d') EMISSAO,
			D.CANCELADO, D.TIPO, IFNULL(SUM(O.A_APROPRIAR), 0) A_APROPRIAR
		FROM ${PRI}.credito_ibscbs_documento D LEFT JOIN ${PRI}.credito_ibscbs_oficial O ON O.DOCUMENTO_ID = D.ID AND O.TRIBUTO = 'CBS'
		WHERE D.ID IN (:lista) GROUP BY D.ID`, { lista }, t);
	const porId = new Map(linhas.map((l) => [Number(l.ID), l]));
	return lista.map((id) => porId.get(id)).filter(Boolean).map((l) => ({
		id: Number(l.ID), base: l.CNPJ_BASE, filial: l.FILIAL === null ? null : Number(l.FILIAL), nota: Number(l.NOTA) || null, chave: regras.digitos(l.CHAVE),
		numero: [l.NUMERO, l.SERIE].filter(Boolean).join('/'), fornecedor_doc: l.EMITENTE_DOC, fornecedor: l.EMITENTE_NOME, emissao: l.EMISSAO,
		aApropriar: l.CANCELADO === 'S' || l.TIPO !== 'AQUISICAO' ? 0 : r2(l.A_APROPRIAR),
	}));
}

/** Prévia do DARF das notas do fornecedor (tela Créditos de CBS/IBS). */
async function previaAdquirente(req, { ids, filial }) {
	await exigir();
	const notas = await notasCredito(ids);
	if (!notas.length) throw new ErroDarf(422, 'Escolha pelo menos uma nota em "Aguardando o fornecedor".');
	const bases = [...new Set(notas.map((n) => n.base))];
	if (bases.length > 1) throw new ErroDarf(422, 'Escolha notas de um mesmo CNPJ (o DARF é de uma raiz de CNPJ).');
	const r = await raiz(req, bases[0]);
	const t = configuracao.paraTela(r.c);
	const emDarf = await abertos(r.c.base, { chaves: notas.map((n) => n.chave).filter(Boolean) });
	for (const n of notas) {
		const a = emDarf.find((x) => regras.digitos(x.CHAVE) === n.chave);
		n.darf_aberto = a ? { id: Number(a.ID), situacao: a.SITUACAO, vencimento: a.VENCIMENTO } : null;
		n.titulos = (await titulo.abertosDaNota(n.nota)).map((x) => ({ codigo: x.codigo, documento: x.documento, vencimento: x.vencimento, saldo: x.saldo }));
	}
	return {
		tipo: 'ADQUIRENTE', base: r.c.base, nome: r.c.nome, ambiente: t.ambiente, ambiente_rotulo: t.ambiente_rotulo, possui_credencial: t.possui_credencial,
		todas_filiais: r.todas, filiais_faltando: r.faltam, notas, total: r2(notas.reduce((s, n) => s + n.aApropriar, 0)), minimo: regras.MINIMO_ADQUIRENTE, maximo: regras.MAX_CHAVES,
		...(await parteDoTitulo(r.c, t.ambiente, filial)),
	};
}

/** Campos do DARF. e: estrutura (com o script dos pagamentos, o número do DARF e o pagamento ligado). */
const CAMPOS = (e = {}) => `D.ID, D.CNPJ_BASE, D.TIPO, D.AMBIENTE, DATE_FORMAT(D.PERIODO, '%Y-%m-%d') PERIODO_ISO, D.OPCAO, D.VALOR_PEDIDO, D.SALDO_NA_GERACAO, D.SITUACAO,
	DATE_FORMAT(D.SOLICITADO_EM, '%Y-%m-%d %H:%i:%s') SOLICITADO, DATE_FORMAT(D.GERADO_EM, '%Y-%m-%d %H:%i:%s') GERADO, DATE_FORMAT(D.VENCIMENTO, '%Y-%m-%d') VENCIMENTO_ISO,
	D.VALOR_PRINCIPAL, D.VALOR_MULTA, D.VALOR_JUROS, D.VALOR_TOTAL, D.CODIGO_BARRAS, D.CHAVE_PIX, D.PDF IS NOT NULL TEM_PDF, D.CONFERIDO_CONTADOR, D.PENDENCIAS, D.ABATER,
	D.CRIAR_TITULO, D.FILIAL, D.PAGAR_ID, D.SUBSTITUI_ID, D.MOTIVO_SUBSTITUICAO, DATE_FORMAT(D.PAGO_RECEITA_EM, '%Y-%m-%d %H:%i:%s') PAGO_RECEITA, D.CODIGO_ERRO, D.MENSAGEM,
	D.USUARIO_ID, TRIM(V.NOME) USUARIO, (SELECT COUNT(*) FROM ${PRI}.cbs_darf_documento X WHERE X.DARF_ID = D.ID) NOTAS,
	(SELECT N.ID FROM ${PRI}.cbs_darf N WHERE N.SUBSTITUI_ID = D.ID ORDER BY N.ID DESC LIMIT 1) SUBSTITUIDO_POR,
	${e.numeroDarf ? 'D.NUMERO_DARF' : 'NULL'} NUMERO_DARF, ${e.pagamentos ? `(SELECT MIN(PG.ID) FROM ${PRI}.cbs_pagamento PG WHERE PG.DARF_ID = D.ID)` : 'NULL'} PAGAMENTO_ID`;

function montar(l, pagar = null) {
	const vencido = l.SITUACAO === 'GERADO' && l.VENCIMENTO_ISO && l.VENCIMENTO_ISO < hoje();
	const situacao = vencido ? 'VENCIDO' : l.SITUACAO;
	const linha = regras.linhaDigitavel(l.CODIGO_BARRAS);
	return {
		id: Number(l.ID), base: l.CNPJ_BASE, tipo: l.TIPO, tipo_rotulo: regras.TIPOS[l.TIPO], ambiente: l.AMBIENTE, teste: l.AMBIENTE !== 'PRODUCAO',
		periodo: l.PERIODO_ISO ? `${l.PERIODO_ISO.slice(5, 7)}/${l.PERIODO_ISO.slice(0, 4)}` : null, opcao: l.OPCAO, valor_pedido: r2(l.VALOR_PEDIDO), saldo_na_geracao: r2(l.SALDO_NA_GERACAO),
		situacao, situacao_rotulo: regras.SITUACOES[situacao], solicitado_em: l.SOLICITADO, gerado_em: l.GERADO, vencimento: l.VENCIMENTO_ISO,
		principal: r2(l.VALOR_PRINCIPAL), multa: r2(l.VALOR_MULTA), juros: r2(l.VALOR_JUROS), total: r2(l.VALOR_TOTAL),
		linha_digitavel: linha, linha_formatada: regras.linhaFormatada(linha), pix: l.CHAVE_PIX || null, tem_pdf: Number(l.TEM_PDF) === 1,
		conferido_contador: l.CONFERIDO_CONTADOR === 'S', pendencias: Number(l.PENDENCIAS) || 0, abater: l.ABATER === 'S', criar_titulo: l.CRIAR_TITULO === 'S',
		filial: l.FILIAL === null ? null : Number(l.FILIAL), titulo: pagar, substitui: Number(l.SUBSTITUI_ID) || null, substituido_por: Number(l.SUBSTITUIDO_POR) || null,
		motivo_substituicao: l.MOTIVO_SUBSTITUICAO || '', pago_receita_em: l.PAGO_RECEITA, mensagem: l.MENSAGEM || '', codigo_erro: l.CODIGO_ERRO || '',
		usuario: l.USUARIO || '', notas: Number(l.NOTAS) || 0,
		// Pagamento informado pela Receita e ligado ao DARF (Pagamentos de CBS): "Pago em dd/mm (Receita)"
		numero_darf: l.NUMERO_DARF || null, pagamento_id: Number(l.PAGAMENTO_ID) || null, pago_em: l.PAGAMENTO_ID && l.PAGO_RECEITA ? l.PAGO_RECEITA.slice(0, 10) : null,
	};
}

/** Lista: { data, total }. tipos: os que o usuário pode ver (1060.01 → CONTRIBUINTE, 1052.01 → ADQUIRENTE). */
async function listar(req, q = {}, tipos = []) {
	const e = await exigir();
	const bases = (await configuracao.listar(req)).map((c) => c.base);
	const pedidos = q.tipo ? [String(q.tipo)].filter((x) => tipos.includes(x)) : tipos;
	if (!bases.length || !pedidos.length) return { data: [], total: 0 };
	const where = ['D.CNPJ_BASE IN (:bases)', 'D.TIPO IN (:tipos)'];
	const repl = { bases, tipos: pedidos };
	const p = regras.periodo(q.periodo);
	if (p) { where.push('D.PERIODO = :periodo'); repl.periodo = p.iso; }
	if (regras.digitos(q.chave)) { where.push(`D.ID IN (SELECT DARF_ID FROM ${PRI}.cbs_darf_documento WHERE CHAVE = :chave)`); repl.chave = regras.digitos(q.chave); }
	if (q.situacao === 'ABERTOS') where.push("D.SITUACAO = 'GERADO' AND D.VENCIMENTO >= CURDATE()");
	else if (q.situacao === 'VENCIDO') where.push("(D.SITUACAO = 'VENCIDO' OR (D.SITUACAO = 'GERADO' AND D.VENCIMENTO < CURDATE()))");
	else if (regras.SITUACOES[q.situacao]) { where.push('D.SITUACAO = :situacao'); repl.situacao = q.situacao; }
	const limite = Math.min(Math.max(parseInt(q.limit, 10) || 50, 1), 5000);
	const [linhas, [t]] = await Promise.all([
		b.consultar(`SELECT ${CAMPOS(e)} FROM ${PRI}.cbs_darf D LEFT JOIN ${PUB}.cad_vend V ON V.CODIGO = D.USUARIO_ID WHERE ${where.join(' AND ')}
			ORDER BY D.ID DESC LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, repl),
		b.consultar(`SELECT COUNT(*) n FROM ${PRI}.cbs_darf D WHERE ${where.join(' AND ')}`, repl),
	]);
	const data = [];
	for (const l of linhas) data.push(montar(l, await titulo.situacao(l.PAGAR_ID)));
	return { data, total: Number(t.n) };
}

/** Linha crua do DARF (com o PDF), só de raiz liberada ao usuário e de tipo que ele pode ver. */
async function linha(req, id, tipos, { comPdf = false, t = null } = {}) {
	const e = await exigir();
	const [l] = await b.consultar(`SELECT ${CAMPOS(e)}${comPdf ? ', D.PDF' : ''} FROM ${PRI}.cbs_darf D LEFT JOIN ${PUB}.cad_vend V ON V.CODIGO = D.USUARIO_ID WHERE D.ID = :id`, { id: Number(id) || 0 }, t);
	const bases = req ? (await configuracao.listar(req)).map((c) => c.base) : null;
	if (!l || (bases && !bases.includes(l.CNPJ_BASE)) || (tipos && !tipos.includes(l.TIPO))) throw new ErroDarf(404, 'DARF não encontrado.');
	return l;
}

async function detalhe(req, id, tipos) {
	const l = await linha(req, id, tipos);
	const d = montar(l, await titulo.situacao(l.PAGAR_ID));
	const notas = await b.consultar(`SELECT X.ID, X.CHAVE, X.NOTA, X.VALOR_INFORMADO, X.VALOR_ESTIMADO, X.ABATIDO_PAGAR_ID, X.VALOR_ABATIDO, C.NUMERO, C.SERIE, C.EMITENTE_NOME, C.EMITENTE_DOC
		FROM ${PRI}.cbs_darf_documento X LEFT JOIN ${PRI}.credito_ibscbs_documento C ON C.ID = X.CREDITO_DOCUMENTO_ID WHERE X.DARF_ID = :id ORDER BY X.ID`, { id: d.id });
	d.documentos = notas.map((n) => ({
		chave: n.CHAVE, nota: Number(n.NOTA) || null, numero: [n.NUMERO, n.SERIE].filter(Boolean).join('/'), fornecedor: n.EMITENTE_NOME || '', fornecedor_doc: n.EMITENTE_DOC || '',
		valor_informado: n.VALOR_INFORMADO === null ? null : r2(n.VALOR_INFORMADO), valor_estimado: r2(n.VALOR_ESTIMADO), abatido_titulo: Number(n.ABATIDO_PAGAR_ID) || null, valor_abatido: r2(n.VALOR_ABATIDO),
	}));
	return d;
}

/** PDF do DARF: { nome, pdf } ou 404. */
async function pdf(req, id, tipos) {
	const l = await linha(req, id, tipos, { comPdf: true });
	if (!l.PDF || !l.PDF.length) throw new ErroDarf(404, 'O PDF deste DARF não está no MaestriaTech (a Receita ainda não gerou ou o download falhou).');
	const nome = l.TIPO === 'CONTRIBUINTE' && l.PERIODO_ISO ? `DARF-CBS-${l.PERIODO_ISO.slice(0, 7)}.pdf` : `DARF-CBS-${l.ID}.pdf`;
	return { nome, pdf: l.PDF };
}

module.exports = { raiz, exigirTodas, abertos, saldoPeriodo, pendenciasPeriodo, notasCredito, previaContribuinte, previaAdquirente, listar, linha, detalhe, pdf, montar, CAMPOS };
