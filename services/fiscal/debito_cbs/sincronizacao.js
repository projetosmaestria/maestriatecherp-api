const b = require('../dfe/banco');
const { PRI, PUB, exigir } = require('./estrutura');
const { lerProprio, soDigitos, r2 } = require('./leitura');

/*
 * Leva para debito_cbs_documento os documentos que a própria empresa emitiu, com a CBS do XML autorizado (é ele que a
 * Receita recebeu): NF-e e NFC-e (cad_nf.CHAVE_NFE com o CNPJ de uma filial como emitente, saídas e entradas próprias),
 * NFS-e nacional (cad_nf.COD_VERIFICACAO_NFSE com 50 posições) e CT-e (cad_cte.CHAVE_CTE). Só trata o que mudou: documento
 * novo, sem XML que passou a ter, cancelado, ou que a Receita informou antes de o SAX ser lido. Não altera nada na nota.
 *
 * Roda em lotes, com cursor ("NF:123", "NFSE:123", "CTE:45": a fonte e o último código tratado), ao abrir a tela e
 * na rotina diária.
 */

const LOTE = 200;
const FONTES = ['NF', 'NFSE', 'CTE'];
const DIG = (c) => `REPLACE(REPLACE(REPLACE(REPLACE(${c}, '.', ''), '-', ''), '/', ''), ' ', '')`;
const BASE = `LEFT(${DIG('EM.CNPJ')}, 8)`;
const CHAVE_NFSE = `REPLACE(REPLACE(TRIM(N.COD_VERIFICACAO_NFSE), 'NFS', ''), ' ', '')`;

function fonte(nome, e) {
	if (nome === 'CTE') {
		if (!e.cte) return null;
		const chave = 'TRIM(C.CHAVE_CTE)';
		return {
			codigo: 'C.ID_CTE', emissao: 'C.DATA_EMISSAO',
			from: `FROM ${PRI}.cad_cte C JOIN ${PRI}.empresas EM ON EM.FILIAL = C.LIG_ID_FILIAL LEFT JOIN ${PRI}.series S ON S.CODIGO = C.LIG_ID_SERIE
				LEFT JOIN ${PRI}.debito_cbs_documento D ON D.CNPJ_BASE = ${BASE} AND D.CHAVE = ${chave}`,
			proprio: `LENGTH(${chave}) = 44 AND SUBSTRING(${chave}, 7, 8) = ${BASE}`,
			cancelada: "IF(C.CANCELADA = 'S', 'S', 'N')",
			temXml: `EXISTS (SELECT 1 FROM ${PRI}.xml_cte X WHERE X.LIG_ID_CTE = C.ID_CTE AND LENGTH(X.XML_CTE) > 100)`,
			vinculo: 'D.CTE <> C.ID_CTE',
			campos: `C.ID_CTE codigo, C.LIG_ID_FILIAL filial, ${BASE} base, ${chave} chave, '57' modelo, CAST(C.NUMERO_CTE AS CHAR) numero, TRIM(S.NOME) serie,
				DATE_FORMAT(NULLIF(C.DATA_EMISSAO, '0000-00-00'), '%Y-%m-%d') emissao, C.TOTAL_PRESTACAO_SERVICO valor, '' pessoa_doc, '' pessoa, IF(C.CANCELADA = 'S', 'S', 'N') cancelada`,
			xml: (codigos) => b.consultar(`SELECT LIG_ID_CTE codigo, XML_CTE xml FROM ${PRI}.xml_cte WHERE LIG_ID_CTE IN (:codigos) AND LENGTH(XML_CTE) > 100 ORDER BY ID DESC`, { codigos }),
		};
	}
	if (nome === 'NFSE' && !e.nfse) return null;
	const nfse = nome === 'NFSE';
	const chave = nfse ? CHAVE_NFSE : 'TRIM(N.CHAVE_NFE)';
	const coluna = nfse ? 'XML_NFSE' : 'XML_NFE';
	return {
		codigo: 'N.CODIGO', emissao: 'N.DATA_EMISSAO',
		from: `FROM ${PRI}.cad_nf N JOIN ${PRI}.empresas EM ON EM.FILIAL = N.FILIAL LEFT JOIN ${PRI}.series S ON S.CODIGO = N.SERIE
			LEFT JOIN ${PUB}.cad_forn F ON N.CLI_FOR <> 'C' AND F.CODIGO = N.CODIGO_CLI_FOR
			LEFT JOIN ${PUB}.cad_clie CL ON N.CLI_FOR = 'C' AND CL.CODIGO = N.CODIGO_CLI_FOR
			LEFT JOIN ${PRI}.debito_cbs_documento D ON D.CNPJ_BASE = ${BASE} AND D.CHAVE = ${chave}`,
		// NFS-e nacional: a inscrição do emitente fica nas posições 10 a 23 da chave
		proprio: nfse ? `LENGTH(${chave}) = 50 AND SUBSTRING(${chave}, 10, 8) = ${BASE}`
			: `LENGTH(${chave}) = 44 AND SUBSTRING(${chave}, 7, 8) = ${BASE} AND SUBSTRING(${chave}, 21, 2) IN ('55', '65')`,
		cancelada: nfse ? "IF(N.CANCELADA = 'S' OR N.SITUACAO_NFSE = 'C', 'S', 'N')" : "IF(N.CANCELADA = 'S', 'S', 'N')",
		temXml: `EXISTS (SELECT 1 FROM ${PRI}.xml_fatur X WHERE X.FATUR = N.CODIGO AND LENGTH(X.${coluna}) > 100)`,
		vinculo: 'D.NOTA <> N.CODIGO',
		campos: `N.CODIGO codigo, N.FILIAL filial, ${BASE} base, ${chave} chave, ${nfse ? "'91'" : `SUBSTRING(${chave}, 21, 2)`} modelo, CAST(N.NUMERO_NF AS CHAR) numero, TRIM(S.NOME) serie,
			DATE_FORMAT(NULLIF(N.DATA_EMISSAO, '0000-00-00'), '%Y-%m-%d') emissao, N.TOTAL_NF valor,
			IF(N.CLI_FOR = 'C', CL.CPF, F.CNPJ) pessoa_doc, TRIM(IF(N.CLI_FOR = 'C', CL.NOME, COALESCE(NULLIF(TRIM(F.RAZAO_SOCIAL), ''), F.NOME_FANTASIA))) pessoa,
			${nfse ? "IF(N.CANCELADA = 'S' OR N.SITUACAO_NFSE = 'C', 'S', 'N')" : "IF(N.CANCELADA = 'S', 'S', 'N')"} cancelada`,
		xml: (codigos) => b.consultar(`SELECT FATUR codigo, ${coluna} xml FROM ${PRI}.xml_fatur WHERE FATUR IN (:codigos) AND LENGTH(${coluna}) > 100 ORDER BY CODIGO DESC`, { codigos }),
	};
}

/** O documento precisa ser lido: novo, informado antes pela Receita, cancelado depois, sem XML que passou a ter. */
const pendente = (f) => `(D.ID IS NULL OR D.ORIGEM_LINHA = 'RECEITA' OR ${f.vinculo} OR D.CANCELADO <> ${f.cancelada} OR (D.ORIGEM_XML = 'SEM_XML' AND ${f.temXml}))`;

/** Linha do SAX + XML → linha de debito_cbs_documento. Função pura. */
function montar(n, nome, xml, saxCbs = null) {
	let lido = null;
	if (xml) {
		try { lido = lerProprio(xml); } catch (erro) { lido = null; }
		// XML de outro documento (xml_cte.LIG_ID_CTE também liga CT-e de compra a cad_nf)
		if (lido && lido.chave !== n.chave) lido = null;
	}
	const linha = {
		CNPJ_BASE: n.base, ORIGEM_LINHA: 'SAX', FILIAL: Number(n.filial), NOTA: nome === 'CTE' ? null : Number(n.codigo), CTE: nome === 'CTE' ? Number(n.codigo) : null,
		CHAVE: n.chave, MODELO: String(n.modelo || '').slice(0, 2) || null, NUMERO: String(n.numero ?? '').slice(0, 20), SERIE: String(n.serie || '').slice(0, 20),
		DESTINATARIO_DOC: soDigitos(n.pessoa_doc).slice(0, 14), DESTINATARIO_NOME: String(n.pessoa || '').slice(0, 150), FINALIDADE: null, EMISSAO: n.emissao, VALOR: r2(n.valor),
		CANCELADO: n.cancelada === 'S' ? 'S' : 'N', ORIGEM_XML: 'SEM_XML', TEM_IBSCBS: 'N', DESTACADO_CBS: 0, SAX_CBS: saxCbs === null || saxCbs === undefined ? null : r2(saxCbs),
	};
	if (!lido) return linha;
	return Object.assign(linha, {
		MODELO: String(lido.modelo || linha.MODELO || '').slice(0, 2) || null, NUMERO: String(lido.numero || linha.NUMERO).slice(0, 20), SERIE: String(lido.serie || linha.SERIE).slice(0, 20),
		DESTINATARIO_DOC: lido.destinatarioDoc || linha.DESTINATARIO_DOC, DESTINATARIO_NOME: lido.destinatarioNome || linha.DESTINATARIO_NOME, FINALIDADE: lido.finalidade,
		EMISSAO: lido.emissao || linha.EMISSAO, VALOR: lido.valor ? r2(lido.valor) : linha.VALOR, ORIGEM_XML: 'NOTA_LANCADA', TEM_IBSCBS: lido.temIbsCbs ? 'S' : 'N', DESTACADO_CBS: r2(lido.cbs),
	});
}

const COLUNAS = ['CNPJ_BASE', 'ORIGEM_LINHA', 'FILIAL', 'NOTA', 'CTE', 'CHAVE', 'MODELO', 'NUMERO', 'SERIE', 'DESTINATARIO_DOC', 'DESTINATARIO_NOME', 'FINALIDADE', 'EMISSAO', 'VALOR', 'CANCELADO',
	'ORIGEM_XML', 'TEM_IBSCBS', 'DESTACADO_CBS', 'SAX_CBS'];

/** Grava as linhas (a chave única é a raiz do CNPJ + a chave de acesso). */
async function gravar(linhas) {
	if (!linhas.length) return;
	const valores = {};
	const sql = linhas.map((l, i) => `(${COLUNAS.map((c) => { valores[`${c}_${i}`] = l[c]; return `:${c}_${i}`; }).join(', ')}, NOW())`);
	await b.executar(`INSERT INTO ${PRI}.debito_cbs_documento (${COLUNAS.join(', ')}, LIDO_EM) VALUES ${sql.join(', ')}
		ON DUPLICATE KEY UPDATE ${COLUNAS.filter((c) => !['CNPJ_BASE', 'CHAVE'].includes(c)).map((c) => `${c} = VALUES(${c})`).join(', ')}, LIDO_EM = NOW()`, valores);
}

/** CBS gravada nos itens das notas (mvto_produtos_ibscbs). Map(nota → valor). */
async function cbsDoSax(codigos, e) {
	const mapa = new Map();
	if (!e.nota || !codigos.length) return mapa;
	const linhas = await b.consultar(`SELECT MP.CHAVE_MVTO nota, SUM(IFNULL(I.VALOR_CBS, 0)) cbs FROM ${PRI}.mvto_produtos MP JOIN ${PRI}.mvto_produtos_ibscbs I ON I.MOVIMENTO_PRODUTO_ID = MP.CODIGO
		WHERE MP.CHAVE_MVTO IN (:codigos) AND MP.TIPO = 'F' GROUP BY MP.CHAVE_MVTO`, { codigos });
	linhas.forEach((l) => mapa.set(Number(l.nota), Number(l.cbs)));
	return mapa;
}

async function tratar(nome, f, docs, e) {
	if (!docs.length) return;
	const codigos = docs.map((d) => Number(d.codigo));
	const xmls = new Map();
	for (const l of await f.xml(codigos)) if (!xmls.has(Number(l.codigo))) xmls.set(Number(l.codigo), l.xml);
	const sax = nome === 'NF' ? await cbsDoSax(codigos, e) : new Map();
	await gravar(docs.map((d) => montar({ ...d, chave: soDigitos(d.chave) }, nome, xmls.get(Number(d.codigo)), sax.has(Number(d.codigo)) ? sax.get(Number(d.codigo)) : null)));
}

/** Cancelamentos e exclusões feitos depois da leitura (o desktop altera cad_nf e cad_cte direto). */
async function conferirGravados(e) {
	const cancelada = e.nfse ? "IF(N.CANCELADA = 'S' OR (D.MODELO = '91' AND N.SITUACAO_NFSE = 'C'), 'S', 'N')" : "IF(N.CANCELADA = 'S', 'S', 'N')";
	await b.executar(`UPDATE ${PRI}.debito_cbs_documento D JOIN ${PRI}.cad_nf N ON N.CODIGO = D.NOTA SET D.CANCELADO = ${cancelada} WHERE D.ORIGEM_LINHA = 'MaestriaTech' AND D.CANCELADO <> ${cancelada}`);
	if (e.cte) await b.executar(`UPDATE ${PRI}.debito_cbs_documento D JOIN ${PRI}.cad_cte C ON C.ID_CTE = D.CTE SET D.CANCELADO = IF(C.CANCELADA = 'S', 'S', 'N') WHERE D.CANCELADO <> IF(C.CANCELADA = 'S', 'S', 'N')`);
	// Documento excluído do SAX: sai se a Receita não o informou e ninguém o justificou; senão passa a ser "só da Receita"
	const ligacoes = [['NOTA', 'cad_nf', 'CODIGO'], ...(e.cte ? [['CTE', 'cad_cte', 'ID_CTE']] : [])];
	for (const [campo, tabela, codigo] of ligacoes) {
		await b.executar(`DELETE D FROM ${PRI}.debito_cbs_documento D LEFT JOIN ${PRI}.${tabela} X ON X.${codigo} = D.${campo} LEFT JOIN ${PRI}.debito_cbs_oficial O ON O.DOCUMENTO_ID = D.ID
			WHERE D.ORIGEM_LINHA = 'MaestriaTech' AND D.${campo} IS NOT NULL AND X.${codigo} IS NULL AND O.ID IS NULL AND D.JUSTIFICADO = 'N'`);
		await b.executar(`UPDATE ${PRI}.debito_cbs_documento D LEFT JOIN ${PRI}.${tabela} X ON X.${codigo} = D.${campo} SET D.${campo} = NULL, D.ORIGEM_LINHA = 'RECEITA'
			WHERE D.${campo} IS NOT NULL AND X.${codigo} IS NULL`);
	}
}

const cursor = (apos) => {
	const m = String(apos || '').match(/^(NF|NFSE|CTE):(\d+)$/);
	return m ? { nome: m[1], codigo: Number(m[2]) } : { nome: FONTES[0], codigo: 0 };
};

/**
 * Um lote dos documentos emitidos no período [de, ate]. Devolve { processadas, restantes, apos }; chame de novo com
 * "apos" até restantes = 0. "restantes" é o que falta na fonte atual mais 1 por fonte ainda não começada.
 */
async function sincronizar({ de, ate, apos = '', lote = LOTE }) {
	const e = await exigir();
	let { nome, codigo } = cursor(apos);
	if (!apos) await conferirGravados(e);
	const limite = Math.min(Number(lote) || LOTE, 500);
	for (;;) {
		const f = fonte(nome, e);
		const proxima = FONTES[FONTES.indexOf(nome) + 1];
		if (f) {
			const where = `WHERE ${f.codigo} > :apos AND ${f.emissao} BETWEEN :de AND :ate AND ${f.proprio} AND ${pendente(f)}`;
			const repl = { de, ate, apos: codigo };
			const docs = await b.consultar(`SELECT ${f.campos} ${f.from} ${where} ORDER BY ${f.codigo} LIMIT ${limite}`, repl);
			await tratar(nome, f, docs, e);
			if (docs.length === limite) {
				const ultimo = Number(docs[docs.length - 1].codigo);
				const [c] = await b.consultar(`SELECT COUNT(*) n ${f.from} ${where}`, { ...repl, apos: ultimo });
				const faltam = FONTES.length - FONTES.indexOf(nome) - 1;
				if (Number(c.n) || faltam) return { processadas: docs.length, restantes: Number(c.n) + faltam, apos: Number(c.n) ? `${nome}:${ultimo}` : `${proxima}:0` };
			}
			if (docs.length) return { processadas: docs.length, restantes: proxima ? FONTES.length - FONTES.indexOf(proxima) : 0, apos: proxima ? `${proxima}:0` : `${nome}:0` };
		}
		if (!proxima) return { processadas: 0, restantes: 0, apos: `${nome}:0` };
		nome = proxima;
		codigo = 0;
	}
}

/** Todos os lotes do período (rotina diária). */
async function sincronizarTudo(periodo) {
	let total = 0;
	for (let apos = ''; ;) {
		const r = await sincronizar({ ...periodo, apos });
		total += r.processadas;
		if (!r.restantes) return total;
		apos = r.apos;
	}
}

/** Lê os documentos do SAX das chaves que a Receita informou (antes de gravar o que veio dela). */
async function lerPorChaves(base, chaves) {
	const e = await exigir();
	const lista = [...new Set(chaves.map(soDigitos).filter((c) => c.length === 44 || c.length === 50))];
	for (const nome of FONTES) {
		const f = fonte(nome, e);
		if (!f) continue;
		const coluna = nome === 'CTE' ? 'TRIM(C.CHAVE_CTE)' : nome === 'NFSE' ? CHAVE_NFSE : 'TRIM(N.CHAVE_NFE)';
		for (let i = 0; i < lista.length; i += 500) {
			const docs = await b.consultar(`SELECT ${f.campos} ${f.from} WHERE ${coluna} IN (:chaves) AND ${BASE} = :base AND ${f.proprio} AND ${pendente(f)}`, { chaves: lista.slice(i, i + 500), base });
			for (let j = 0; j < docs.length; j += LOTE) await tratar(nome, f, docs.slice(j, j + LOTE), e);
		}
	}
}

module.exports = { sincronizar, sincronizarTudo, lerPorChaves, montar, fonte, LOTE, FONTES };
