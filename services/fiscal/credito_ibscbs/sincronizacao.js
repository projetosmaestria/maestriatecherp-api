const zlib = require('zlib');
const b = require('../dfe/banco');
const { PRI, PUB, exigir } = require('./estrutura');
const { lerDocumento, soDigitos, r2 } = require('./leitura');
const { classificar, casarItens, CST_SEM_CREDITO } = require('./regras');

/*
 * Leva para credito_ibscbs_documento as notas lançadas no SAX, com o IBS e a CBS do XML do fornecedor. Só trata o que
 * mudou: nota nova, nota sem XML que passou a ter, cancelada ou excluída (e, uma vez, as lidas antes do crédito presumido:
 * PRESUMIDO_CBS nulo). Roda em lotes, com cursor (apos = último
 * cad_nf.CODIGO tratado), ao abrir a tela e na rotina diária. Não altera nada na nota.
 *
 * Entram: entradas com chave de acesso ou de série que gera livro fiscal, e as NF-e de saída ao fornecedor (devolução
 * de compra), que reduzem o crédito da nota de origem.
 */

const LOTE = 100;
const DIG = (c) => `REPLACE(REPLACE(REPLACE(REPLACE(${c}, '.', ''), '-', ''), '/', ''), ' ', '')`;
const BASE = `LEFT(${DIG('EM.CNPJ')}, 8)`;

/** FROM das notas com a linha já gravada (D) e outra nota com a mesma chave (D2). */
const ORIGEM = () => `FROM ${PRI}.cad_nf N
	JOIN ${PRI}.series S ON S.CODIGO = N.SERIE
	JOIN ${PRI}.transacoes T ON T.CODIGO = N.TRANSACAO AND T.FILIAL = N.FILIAL
	JOIN ${PRI}.empresas EM ON EM.FILIAL = N.FILIAL
	LEFT JOIN ${PRI}.credito_ibscbs_documento D ON D.NOTA = N.CODIGO
	LEFT JOIN ${PRI}.credito_ibscbs_documento D2 ON N.CHAVE_NFE <> '' AND D2.CNPJ_BASE = ${BASE} AND D2.CHAVE = N.CHAVE_NFE AND D2.NOTA <> N.CODIGO`;

const temXml = (e) => `(EXISTS (SELECT 1 FROM ${PRI}.xml_fatur X WHERE X.FATUR = N.CODIGO AND LENGTH(X.XML_NFE) > 100)
	OR EXISTS (SELECT 1 FROM ${PRI}.xml_cte XC WHERE XC.LIG_ID_CTE = N.CODIGO AND LENGTH(XC.XML_CTE) > 100)
	${e.dfe ? `OR (N.CHAVE_NFE <> '' AND EXISTS (SELECT 1 FROM ${PRI}.nfe_destinadas ND JOIN ${PRI}.dfe_documento_xml DX ON DX.NFE_DESTINADAS_ID = ND.ID AND DX.TIPO = 'COMPLETO' WHERE ND.CHAVE_NFE = N.CHAVE_NFE))` : ''})`;

const pendente = (e) => `LENGTH(${BASE}) = 8
	AND NOT (D2.ID IS NOT NULL AND (D2.CANCELADO = 'N' OR N.CANCELADA = 'S'))
	AND (D.ID IS NULL OR D.FILIAL <> N.FILIAL OR (N.CHAVE_NFE <> '' AND IFNULL(D.CHAVE, '') <> N.CHAVE_NFE) OR (D.ORIGEM_XML = 'SEM_XML' AND D.LIDO_EM IS NULL AND ${temXml(e)})
		${e.presumido ? "OR (D.ORIGEM_XML <> 'SEM_XML' AND D.PRESUMIDO_CBS IS NULL)" : ''})
	AND ((T.ENT_SAI = 'E' AND (S.GERAR = 'S' OR LENGTH(N.CHAVE_NFE) = 44)) OR (T.ENT_SAI = 'S' AND N.CLI_FOR = 'F' AND LENGTH(N.CHAVE_NFE) = 44 AND ${temXml(e)}))`;

const SELECAO = () => `SELECT N.CODIGO nota, N.FILIAL filial, ${BASE} base, T.ENT_SAI ent_sai, N.CLI_FOR cli_for, N.CANCELADA cancelada, TRIM(N.CHAVE_NFE) chave, TRIM(S.MODELO) modelo,
	N.NUMERO_NF numero, TRIM(S.NOME) serie, DATE_FORMAT(NULLIF(N.DATA_EMISSAO, '0000-00-00'), '%Y-%m-%d') emissao,
	DATE_FORMAT(NULLIF(N.DATA_SAIDA_ENTRADA, '0000-00-00'), '%Y-%m-%d') entrada, N.TOTAL_NF valor,
	IF(N.CLI_FOR = 'C', C.CPF, F.CNPJ) pessoa_doc, TRIM(IF(N.CLI_FOR = 'C', C.NOME, COALESCE(NULLIF(TRIM(F.RAZAO_SOCIAL), ''), F.NOME_FANTASIA))) pessoa
	${ORIGEM()}
	LEFT JOIN ${PUB}.cad_forn F ON N.CLI_FOR <> 'C' AND F.CODIGO = N.CODIGO_CLI_FOR
	LEFT JOIN ${PUB}.cad_clie C ON N.CLI_FOR = 'C' AND C.CODIGO = N.CODIGO_CLI_FOR`;

/** XML das notas: o da nota lançada e, sem ele, o documento recebido (MD-e). Map(nota → { origem, xml }). */
async function xmls(notas, e) {
	const mapa = new Map();
	const codigos = notas.map((n) => n.nota);
	const guardar = (nota, origem, xml) => { if (xml && !mapa.has(Number(nota))) mapa.set(Number(nota), { origem, xml }); };
	for (const l of await b.consultar(`SELECT FATUR nota, XML_NFE xml FROM ${PRI}.xml_fatur WHERE FATUR IN (:codigos) AND LENGTH(XML_NFE) > 100 ORDER BY CODIGO DESC`, { codigos })) guardar(l.nota, 'NOTA_LANCADA', l.xml);
	for (const l of await b.consultar(`SELECT LIG_ID_CTE nota, XML_CTE xml FROM ${PRI}.xml_cte WHERE LIG_ID_CTE IN (:codigos) AND LENGTH(XML_CTE) > 100 ORDER BY ID DESC`, { codigos })) guardar(l.nota, 'NOTA_LANCADA', l.xml);
	const faltam = notas.filter((n) => n.chave && !mapa.has(Number(n.nota)));
	if (e.dfe && faltam.length) {
		const linhas = await b.consultar(`SELECT ND.CHAVE_NFE chave, DX.XML_GZ gz FROM ${PRI}.nfe_destinadas ND JOIN ${PRI}.dfe_documento_xml DX ON DX.NFE_DESTINADAS_ID = ND.ID AND DX.TIPO = 'COMPLETO'
			WHERE ND.CHAVE_NFE IN (:chaves)`, { chaves: faltam.map((n) => n.chave) });
		for (const l of linhas) {
			let xml = null;
			try { xml = zlib.gunzipSync(Buffer.from(l.gz)).toString('utf8'); } catch (erro) { /* gravado pela metade: fica sem XML */ }
			faltam.filter((n) => n.chave === l.chave).forEach((n) => guardar(n.nota, 'DOCUMENTO_RECEBIDO', xml));
		}
	}
	return mapa;
}

async function itensDasNotas(codigos, e) {
	const mapa = new Map();
	const linhas = await b.consultar(`SELECT MP.CHAVE_MVTO nota, MP.PRODUTO produto, MP.TOTAL total, ${e.pessoal ? "IFNULL(P.USO_CONSUMO_PESSOAL, 'N')" : "'N'"} pessoal
		FROM ${PRI}.mvto_produtos MP LEFT JOIN ${PUB}.cad_prod P ON P.CODIGO = MP.PRODUTO
		WHERE MP.CHAVE_MVTO IN (:codigos) AND MP.TIPO = 'F' ORDER BY MP.CHAVE_MVTO, MP.ITEM`, { codigos });
	for (const l of linhas) {
		if (!mapa.has(Number(l.nota))) mapa.set(Number(l.nota), []);
		mapa.get(Number(l.nota)).push({ produto: Number(l.produto) || null, total: Number(l.total) || 0, pessoal: l.pessoal === 'S' });
	}
	return mapa;
}

/** Nota sem XML: só entra nos créditos a compra de fornecedor emitida por terceiro. */
function tipoSemXml(n) {
	const emitente = n.chave.length === 44 ? n.chave.slice(6, 20) : soDigitos(n.pessoa_doc);
	return n.ent_sai === 'S' || n.cli_for === 'C' || emitente.slice(0, 8) === n.base ? 'NAO_APLICA' : 'AQUISICAO';
}

/** Nota + XML → { documento, itens } prontos para gravar. */
function montar(n, arquivo, itensNota = []) {
	let lido = null;
	if (arquivo) {
		try { lido = lerDocumento(arquivo.xml); } catch (erro) { lido = null; }
		if (lido && n.chave.length === 44 && lido.chave !== n.chave) lido = null; // XML de outra nota
	}
	const documento = {
		CNPJ_BASE: n.base, FILIAL: Number(n.filial), NOTA: Number(n.nota), TIPO: tipoSemXml(n), CHAVE: n.chave || null, CHAVE_REFERENCIADA: null, MODELO: n.modelo || null,
		NUMERO: String(n.numero ?? ''), SERIE: String(n.serie || '').slice(0, 20), EMITENTE_DOC: soDigitos(n.pessoa_doc).slice(0, 14), EMITENTE_NOME: String(n.pessoa || '').slice(0, 150), EMITENTE_REGIME: null,
		FINALIDADE: null, EMISSAO: n.emissao, ENTRADA: n.entrada, VALOR: r2(n.valor), CANCELADO: n.cancelada === 'S' ? 'S' : 'N', ORIGEM_XML: 'SEM_XML', TEM_IBSCBS: 'N', MONOFASICO: 'N',
		DESTACADO_CBS: 0, DESTACADO_IBS_ESTADUAL: 0, DESTACADO_IBS_MUNICIPAL: 0, PRESUMIDO_CBS: 0, PRESUMIDO_IBS: 0, SEM_DIREITO_CBS: 0, SEM_DIREITO_IBS: 0, TENTADO: arquivo ? 1 : 0,
	};
	if (!lido) return { documento, itens: [] };
	const c = classificar(lido, { base: n.base, entSai: n.ent_sai });
	const casados = new Map();
	if (itensNota.length && lido.modelo !== '57') {
		const produtos = casarItens(lido.itens, itensNota.map((i) => ({ produto: i, total: i.total })));
		produtos.forEach((v, k) => casados.set(k, v));
	}
	const itens = lido.itens.filter((i) => i.temGrupo).map((i) => {
		const nota = casados.get(i.item) || null;
		const semCredito = CST_SEM_CREDITO.includes(i.cst) ? 'OPERACAO_SEM_CREDITO' : nota && nota.pessoal ? 'USO_CONSUMO_PESSOAL' : null;
		return {
			ITEM: i.item, DESCRICAO: i.descricao, PRODUTO: nota ? nota.produto : null, CST: i.cst ? i.cst.slice(0, 3) : null, CLASSIFICACAO: i.classificacao ? i.classificacao.slice(0, 6) : null,
			VALOR: i.valor, BASE_CALCULO: i.base, ALIQUOTA_CBS: i.aliquotaCbs, VALOR_CBS: i.cbs, ALIQUOTA_IBS_ESTADUAL: i.aliquotaIbsUf, VALOR_IBS_ESTADUAL: i.ibsUf,
			ALIQUOTA_IBS_MUNICIPAL: i.aliquotaIbsMun, VALOR_IBS_MUNICIPAL: i.ibsMun, SEM_DIREITO: semCredito,
		};
	});
	const sem = itens.filter((i) => i.SEM_DIREITO);
	const estorno = c.tipo === 'ESTORNO';
	// O crédito presumido é de quem emitiu a nota: só conta na compra que a própria empresa emitiu (ex.: entrada de produtor rural)
	const presumido = c.tipo === 'AQUISICAO' && c.propria;
	Object.assign(documento, {
		TIPO: c.tipo, CHAVE: n.chave || lido.chave || null, CHAVE_REFERENCIADA: c.referencia, MODELO: lido.modelo.slice(0, 2), NUMERO: lido.numero || documento.NUMERO, SERIE: lido.serie || documento.SERIE,
		EMITENTE_DOC: lido.emitenteDoc.slice(0, 14), EMITENTE_NOME: lido.emitenteNome || documento.EMITENTE_NOME, EMITENTE_REGIME: lido.regime, FINALIDADE: lido.finalidade, EMISSAO: lido.emissao || n.emissao,
		VALOR: lido.valor || documento.VALOR, ORIGEM_XML: arquivo.origem, TEM_IBSCBS: lido.temIbsCbs ? 'S' : 'N', MONOFASICO: lido.monofasico ? 'S' : 'N',
		DESTACADO_CBS: estorno && lido.estornoCbs ? lido.estornoCbs : lido.cbs,
		DESTACADO_IBS_ESTADUAL: estorno && lido.estornoIbs ? lido.estornoIbs : lido.ibsUf, DESTACADO_IBS_MUNICIPAL: estorno && lido.estornoIbs ? 0 : lido.ibsMun,
		PRESUMIDO_CBS: presumido ? lido.presumidoCbs : 0, PRESUMIDO_IBS: presumido ? lido.presumidoIbs : 0,
		SEM_DIREITO_CBS: r2(sem.reduce((s, i) => s + i.VALOR_CBS, 0)), SEM_DIREITO_IBS: r2(sem.reduce((s, i) => s + i.VALOR_IBS_ESTADUAL + i.VALOR_IBS_MUNICIPAL, 0)),
	});
	return { documento, itens };
}

async function gravar({ documento, itens }, e = {}) {
	const { TENTADO, PRESUMIDO_CBS, PRESUMIDO_IBS, ...d } = documento;
	if (e.presumido) Object.assign(d, { PRESUMIDO_CBS, PRESUMIDO_IBS });
	await b.emTransacao(null, async (t) => {
		// A linha pode existir pela nota ou pela chave (documento que veio da Receita, ou nota cancelada e lançada de novo)
		const linhas = await b.consultar(`SELECT ID, NOTA FROM ${PRI}.credito_ibscbs_documento WHERE NOTA = :nota OR (CNPJ_BASE = :base AND CHAVE = :chave) ORDER BY (CHAVE = :chave) DESC, ID FOR UPDATE`,
			{ nota: d.NOTA, base: d.CNPJ_BASE, chave: d.CHAVE || '' }, t);
		const alvo = linhas[0];
		for (const sobra of linhas.slice(1)) await b.executar(`DELETE FROM ${PRI}.credito_ibscbs_documento WHERE ID = :id`, { id: sobra.ID }, t);
		const campos = Object.keys(d);
		const lido = TENTADO ? 'NOW()' : 'NULL';
		let id;
		if (alvo) {
			id = alvo.ID;
			await b.executar(`UPDATE ${PRI}.credito_ibscbs_documento SET ${campos.map((c) => `${c} = :${c}`).join(', ')}, LIDO_EM = ${lido} WHERE ID = :id`, { ...d, id }, t);
			await b.executar(`DELETE FROM ${PRI}.credito_ibscbs_documento_item WHERE DOCUMENTO_ID = :id`, { id }, t);
		} else {
			id = await b.inserir(`INSERT INTO ${PRI}.credito_ibscbs_documento (${campos.join(', ')}, LIDO_EM) VALUES (${campos.map((c) => `:${c}`).join(', ')}, ${lido})`, d, t);
		}
		if (itens.length) {
			const ci = Object.keys(itens[0]);
			const valores = {};
			const linhasSql = itens.map((item, i) => `(${Number(id)}, ${ci.map((c) => { valores[`${c}_${i}`] = item[c]; return `:${c}_${i}`; }).join(', ')})`);
			await b.executar(`INSERT INTO ${PRI}.credito_ibscbs_documento_item (DOCUMENTO_ID, ${ci.join(', ')}) VALUES ${linhasSql.join(', ')}`, valores, t);
		}
	});
}

async function tratar(notas, e) {
	if (!notas.length) return 0;
	const limpas = notas.map((n) => ({ ...n, chave: soDigitos(n.chave) }));
	const arquivos = await xmls(limpas, e);
	const itens = await itensDasNotas(limpas.map((n) => n.nota), e);
	for (const n of limpas) await gravar(montar(n, arquivos.get(Number(n.nota)), itens.get(Number(n.nota))), e);
	return limpas.length;
}

/** Cancelamentos e exclusões feitos depois da leitura (o desktop altera cad_nf direto). */
async function conferirGravados() {
	await b.executar(`UPDATE ${PRI}.credito_ibscbs_documento D JOIN ${PRI}.cad_nf N ON N.CODIGO = D.NOTA SET D.CANCELADO = IF(N.CANCELADA = 'S', 'S', 'N')
		WHERE D.CANCELADO <> IF(N.CANCELADA = 'S', 'S', 'N')`);
	// Nota excluída: a linha fica só se a Receita ou o Comitê Gestor informou o documento, ou se o usuário a marcou
	await b.executar(`DELETE D FROM ${PRI}.credito_ibscbs_documento D LEFT JOIN ${PRI}.cad_nf N ON N.CODIGO = D.NOTA LEFT JOIN ${PRI}.credito_ibscbs_oficial O ON O.DOCUMENTO_ID = D.ID
		WHERE D.NOTA IS NOT NULL AND N.CODIGO IS NULL AND O.ID IS NULL AND D.SEM_DIREITO_MANUAL = 'N'`);
	await b.executar(`UPDATE ${PRI}.credito_ibscbs_documento D LEFT JOIN ${PRI}.cad_nf N ON N.CODIGO = D.NOTA SET D.NOTA = NULL WHERE D.NOTA IS NOT NULL AND N.CODIGO IS NULL`);
}

/**
 * Um lote das notas emitidas no período [de, ate] (devoluções: de "de" em diante).
 * Devolve { processadas, restantes, apos }; chame de novo com "apos" até restantes = 0.
 */
async function sincronizar({ de, ate, apos = 0, lote = LOTE }) {
	const e = await exigir();
	if (!Number(apos)) await conferirGravados();
	const repl = { de, ate, apos: Number(apos) || 0, limite: Math.min(Number(lote) || LOTE, 500) };
	const where = `WHERE N.CODIGO > :apos AND N.DATA_EMISSAO >= :de AND (N.DATA_EMISSAO <= :ate OR T.ENT_SAI = 'S') AND ${pendente(e)}`;
	const notas = await b.consultar(`${SELECAO()} ${where} ORDER BY N.CODIGO LIMIT :limite`, repl);
	await tratar(notas, e);
	const ultimo = notas.length ? Number(notas[notas.length - 1].nota) : repl.apos;
	let restantes = 0;
	if (notas.length === repl.limite) {
		const [c] = await b.consultar(`SELECT COUNT(*) n ${ORIGEM()} ${where}`, { ...repl, apos: ultimo });
		restantes = Number(c.n);
	}
	return { processadas: notas.length, restantes, apos: ultimo };
}

/** Todos os lotes do período (rotina diária). */
async function sincronizarTudo(periodo) {
	let total = 0;
	for (let apos = 0; ;) {
		const r = await sincronizar({ ...periodo, apos });
		total += r.processadas;
		if (!r.restantes) return total;
		apos = r.apos;
	}
}

/** Lê de novo notas específicas (botão "Ler o XML de novo") ou as de chaves que vieram da Receita e ainda não foram lidas. */
async function relerNotas(codigos) {
	const e = await exigir();
	const lista = [...new Set(codigos.map(Number).filter(Boolean))];
	let total = 0;
	for (let i = 0; i < lista.length; i += LOTE) total += await tratar(await b.consultar(`${SELECAO()} WHERE N.CODIGO IN (:lista)`, { lista: lista.slice(i, i + LOTE) }), e);
	return total;
}

async function lerPorChaves(base, chaves) {
	const e = await exigir();
	for (let i = 0; i < chaves.length; i += 500) {
		const notas = await b.consultar(`${SELECAO()} WHERE N.CHAVE_NFE IN (:chaves) AND ${BASE} = :base AND ${pendente(e)}`, { chaves: chaves.slice(i, i + 500), base });
		for (let j = 0; j < notas.length; j += LOTE) await tratar(notas.slice(j, j + LOTE), e);
	}
}

module.exports = { sincronizar, sincronizarTudo, relerNotas, lerPorChaves, montar, tipoSemXml, LOTE };
