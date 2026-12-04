const b = require('../../financeiro/baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const filiaisUsuario = require('../../../utils/filiais_usuario');
const faturamentos = require('../../../controllers/financeiro/faturamento_acoes');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const t = require('./tabelas');
const regras = require('./regras');
const cat = require('./catalogo');

/*
 * Leituras da impressão de faturamentos em lote: listagem com os filtros do desktop (ExibirDados), opções da tela
 * (empresas, transações e séries) e os dados de cada nota para imprimir (XML autorizado e títulos). A visibilidade é a
 * do Gerenciador de faturamentos (empresas liberadas, 033.17 e fornecedores do colaborador).
 */

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000;
const PUB = () => b.PUB();
const PRI = () => b.PRI();
const FIN = () => bancoEmpresa.banco('financeiro');
const escaparLike = (p) => `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const texto = (v) => String(v ?? '').trim();
const dataIso = (v) => {
	if (!v) return '';
	if (v instanceof Date && Number.isNaN(v.getTime())) return '';
	const s = v instanceof Date ? v.toISOString() : String(v);
	return s.startsWith('0000') || s < '1900-01-02' ? '' : s.slice(0, 10);
};

// Séries que o desktop lista nesta tela
const TIPOS = Object.keys(t.TIPOS_IMPRESSAO);
const { SQL_VENCIMENTO } = cat;

const DE_NOTAS = () => `${PRI()}.cad_nf n
	JOIN ${PRI()}.series s ON s.CODIGO = n.SERIE
	LEFT JOIN ${PRI()}.transacoes tr ON tr.FILIAL = n.FILIAL AND tr.CODIGO = n.TRANSACAO
	LEFT JOIN ${PUB()}.cad_clie c ON n.CLI_FOR = 'C' AND c.CODIGO = n.CODIGO_CLI_FOR
	LEFT JOIN ${PUB()}.cad_forn f ON n.CLI_FOR = 'F' AND f.CODIGO = n.CODIGO_CLI_FOR`;

/** Confere a ordem de faturamento (finalizada) ou a expedição (aberta), como o desktop. 422 quando não existe. */
async function conferirOrigem(f) {
	if (f.modo === 'ordem') {
		const [o] = await b.consultar(`SELECT CODIGO FROM ${PRI()}.ordens_fatur WHERE CODIGO = :c AND SITUACAO = 'F'`, { c: f.ordem });
		if (!o) throw regras.erro(422, `Ordem de faturamento ${f.ordem} não encontrada (só as finalizadas têm faturamentos).`);
	}
	if (f.modo === 'expedicao') {
		const [e] = await b.consultar(`SELECT CODIGO FROM ${PRI()}.expedicoes WHERE CODIGO = :c AND SITUACAO = 'A'`, { c: f.expedicao });
		if (!e) throw regras.erro(422, `Expedição ${f.expedicao} não encontrada (só as abertas).`);
	}
}

/* Filtros da tela, como o ExibirDados do desktop (com os valores em parâmetros). */
async function condicoes(req, f, q = {}) {
	const where = [`n.CANCELADA = 'N'`, `n.ERRO_GRAV = 'N'`, 's.TIPO_IMPR IN (:tipos)'];
	const repl = { tipos: TIPOS };
	const visivel = await faturamentos.condicao(req, 'n');
	if (visivel) where.push(visivel.replace(/^ AND /, ''));
	if (f.modo === 'ordem') { where.push(`n.CODIGO IN (SELECT fo.FATUR FROM ${PRI()}.fatur_ordem fo WHERE fo.ORDEM = :ordem)`); repl.ordem = f.ordem; }
	if (f.modo === 'expedicao') { where.push(`n.CODIGO IN (SELECT fe.FATUR FROM ${PRI()}.fatur_exped fe WHERE fe.EXPED = :expedicao)`); repl.expedicao = f.expedicao; }
	if (f.modo === 'filtros') {
		if (f.empresa) { where.push('n.FILIAL = :empresa'); repl.empresa = f.empresa; }
		if (f.de) { where.push('n.DATA_EMISSAO >= :de'); repl.de = f.de; }
		if (f.ate) { where.push('n.DATA_EMISSAO <= :ate'); repl.ate = f.ate; }
		if (f.transacao) { where.push('n.FILIAL = :tr_filial AND n.TRANSACAO = :tr_codigo'); repl.tr_filial = f.transacao.filial; repl.tr_codigo = f.transacao.codigo; }
		if (f.series.length) { where.push('n.SERIE IN (:series)'); repl.series = f.series; }
		if (f.tipo_transacao) { where.push('tr.TIPO = :tipo_transacao'); repl.tipo_transacao = f.tipo_transacao; }
		if (f.vendedor) { where.push('n.VEND1 = :vendedor'); repl.vendedor = f.vendedor; }
	}
	// Localidade do cliente (cadastro), igual ou diferente, como o desktop
	if (f.cidade) {
		repl.cidade = f.cidade;
		repl.uf = f.uf;
		where.push(f.localidade === 'diferente' ? '(c.CIDADE IS NULL OR c.CIDADE <> :cidade OR c.ESTADO <> :uf)' : '(c.CIDADE = :cidade AND c.ESTADO = :uf)');
	}
	if (f.venc_de) { where.push(`${SQL_VENCIMENTO()} >= :venc_de`); repl.venc_de = f.venc_de; }
	if (f.venc_ate) { where.push(`${SQL_VENCIMENTO()} <= :venc_ate`); repl.venc_ate = f.venc_ate; }
	if (f.nao_impressos) where.push(`COALESCE(n.IMPRESSO, 'N') <> 'S'`);
	if (f.nao_transmitidos) where.push(`n.SITUACAO_NFE = 'N'`);
	f.texto.split(/\s+/).filter(Boolean).slice(0, 10).forEach((p, i) => {
		repl[`t${i}`] = escaparLike(p);
		const ou = ['c.NOME', 'c.APELIDO', 'f.RAZAO_SOCIAL', 'f.NOME_FANTASIA'].map((col) => `${col} LIKE :t${i}`);
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`n.NUMERO_NF = :n${i}`, `n.CODIGO_CLI_FOR = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	if (q.avancado) {
		const compilado = compilar(q.avancado, cat.campos(), { permitido: () => true });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => db_financeiro.escape(v)));
	}
	return { where: where.join(' AND '), repl };
}

function ordem(q, f) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		const ords = cat.ORDENACOES();
		if (pedida && ords[pedida.campo]) return `${ords[pedida.campo].map((c) => `${c} ${direcao}`).join(', ')}, n.CODIGO ${direcao}`;
	} catch (erro) { /* ordem inválida: a do desktop */ }
	// Como o desktop: pelo número, ou por cliente e emissão
	return f.ordenar === 'cliente' ? 'nome_participante, n.DATA_EMISSAO, n.NUMERO_NF' : 'n.NUMERO_NF, n.CODIGO';
}

/** Notas que têm o XML da NF-e guardado (uma consulta para a página toda). */
async function comXml(codigos) {
	if (!codigos.length) return new Set();
	const linhas = await b.consultar(`SELECT DISTINCT FATUR AS c FROM ${PRI()}.xml_fatur WHERE FATUR IN (:codigos) AND XML_NFE IS NOT NULL AND XML_NFE <> ''`, { codigos });
	return new Set(linhas.map((l) => Number(l.c)));
}

const SELECAO = (modo) => `n.CODIGO, n.FILIAL, n.NUMERO_NF, n.DATA_EMISSAO, n.CLI_FOR, n.CODIGO_CLI_FOR, n.TOTAL_NF, n.IMPRESSO, n.SITUACAO_NFE,
	n.VEND1, TRIM(n.CHAVE_NFE) AS CHAVE_NFE, s.NOME AS serie, s.TIPO_IMPR, s.ORIGEM, s.FORMATO, c.CIDADE, c.ESTADO,
	${faturamentos.sqlNome(modo, 'n')} AS nome_participante,
	IF(n.CLI_FOR = 'F', f.RAZAO_SOCIAL, c.NOME) AS razao, IF(n.CLI_FOR = 'F', f.NOME_FANTASIA, c.APELIDO) AS fantasia,
	${SQL_VENCIMENTO()} AS vencimento, (SELECT TRIM(v.NOME) FROM ${PUB()}.cad_vend v WHERE v.CODIGO = n.VEND1) AS nome_vendedor`;

/** Linha de cad_nf no formato da grid. */
function resumo(l, modo, xmls) {
	const nomes = faturamentos.nomes(modo, l.razao, l.fantasia);
	const nota = { tipo_impressao: l.TIPO_IMPR, origem: l.ORIGEM, situacao_nfe: l.SITUACAO_NFE, tem_xml: xmls.has(Number(l.CODIGO)) };
	const motivo = regras.motivoSemDanfe(nota);
	return {
		codigo: Number(l.CODIGO), filial: Number(l.FILIAL) || 0, serie: texto(l.serie), numero: Number(l.NUMERO_NF) || 0,
		emissao: dataIso(l.DATA_EMISSAO), vencimento: dataIso(l.vencimento), cli_for: l.CLI_FOR, codigo_cli_for: Number(l.CODIGO_CLI_FOR) || 0,
		texto_cliente: `${nomes.nome || '(sem nome)'} (${Number(l.CODIGO_CLI_FOR) || 0})`, nome_secundario: nomes.nome_secundario,
		localidade: [texto(l.CIDADE), texto(l.ESTADO)].filter(Boolean).join(' - '), texto_vendedor: l.VEND1 ? `${l.VEND1} - ${texto(l.nome_vendedor)}` : '',
		total: r2(l.TOTAL_NF), impresso: l.IMPRESSO === 'S', texto_impresso: l.IMPRESSO === 'S' ? 'Sim' : 'Não',
		situacao_nfe: l.SITUACAO_NFE || '', texto_situacao_nfe: l.TIPO_IMPR === 'DN' ? (t.SITUACOES_NFE[l.SITUACAO_NFE] || '') : '',
		tipo_impressao: l.TIPO_IMPR, imprime: !motivo, motivo,
		texto_impressao: motivo ? `No MaestriaTech desktop: ${motivo}` : 'DANFE',
	};
}

/** Listagem: { total, total_geral, data }. ?somente_codigos=1 devolve os códigos que o SAX Web imprime. */
async function listar(req, q = {}) {
	const f = regras.filtros(q, b.agora().data);
	await conferirOrigem(f);
	const cond = await condicoes(req, f, q);
	const modo = await faturamentos.modoNome(req);
	const [soma] = await b.consultar(`SELECT COUNT(*) AS total, SUM(n.TOTAL_NF) AS total_geral FROM ${DE_NOTAS()} WHERE ${cond.where}`, cond.repl);
	const total = Number(soma.total);
	if (q.somente_total === '1') return { total };
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_LISTA) : LIMITE_EXPORTACAO;
	const linhas = await b.consultar(`SELECT ${SELECAO(modo)} FROM ${DE_NOTAS()} WHERE ${cond.where} ORDER BY ${ordem(q, f)}
		LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.repl);
	const xmls = await comXml(linhas.filter((l) => l.TIPO_IMPR === 'DN').map((l) => Number(l.CODIGO)));
	return { total, total_geral: r2(soma.total_geral), data: linhas.map((l) => resumo(l, modo, xmls)) };
}

/** Opções da tela: empresas liberadas, transações (com as séries de cada uma) e as séries que a tela lista. */
async function opcoes(req) {
	const permitidas = await filiaisUsuario.permitidas(req);
	const liberada = (filial) => !permitidas || permitidas.includes(Number(filial));
	const [empresas, transacoes, series] = await Promise.all([
		b.consultar(`SELECT FILIAL AS filial, TRIM(NOME_REDUZ) AS nome FROM ${PRI()}.empresas ORDER BY FILIAL`).catch(() => []),
		b.consultar(`SELECT FILIAL AS filial, CODIGO AS codigo, TRIM(NOME) AS nome, TIPO AS tipo, SERIE1 s1, SERIE2 s2, SERIE3 s3, SERIE4 s4, SERIE5 s5
			FROM ${PRI()}.transacoes WHERE CODIGO <> 0 ORDER BY FILIAL, NOME`).catch(() => []),
		b.consultar(`SELECT CODIGO AS codigo, FILIAL AS filial, TRIM(NOME) AS nome, TIPO_IMPR AS tipo FROM ${PRI()}.series WHERE TIPO_IMPR IN (:tipos) ORDER BY FILIAL, NOME`, { tipos: TIPOS }).catch(() => []),
	]);
	const pad = (v, n) => String(Number(v) || 0).padStart(n, '0');
	return {
		empresas: empresas.filter((e) => liberada(e.filial)).map((e) => ({ valor: Number(e.filial), texto: `${pad(e.filial, 2)} - ${e.nome}` })),
		transacoes: transacoes.filter((x) => liberada(x.filial)).map((x) => ({
			valor: `${Number(x.filial)}/${Number(x.codigo)}`, texto: `${pad(x.filial, 2)}/${pad(x.codigo, 3)} - ${x.nome}`, filial: Number(x.filial), tipo: x.tipo,
			series: [x.s1, x.s2, x.s3, x.s4, x.s5].map(Number).filter((n) => n > 0),
		})),
		series: series.filter((s) => liberada(s.filial)).map((s) => ({ valor: Number(s.codigo), texto: `${pad(s.filial, 2)}/${s.nome} - ${t.TIPOS_IMPRESSAO[s.tipo].rotulo}`, filial: Number(s.filial), tipo: s.tipo })),
	};
}

/**
 * Dados de cada nota para imprimir, na ordem pedida: { codigo, numero, serie, tipo_impressao, origem, situacao_nfe,
 * cancelada, impresso, xml, titulos: [códigos de ct_receb] }. 404 com as que não existem ou estão fora da visibilidade.
 */
async function notasParaImprimir(req, codigos) {
	const visivel = await faturamentos.condicao(req, 'n');
	const linhas = await b.consultar(`SELECT n.CODIGO, n.FILIAL, n.NUMERO_NF, n.SITUACAO_NFE, n.CANCELADA, n.IMPRESSO, s.NOME AS serie, s.TIPO_IMPR, s.ORIGEM
		FROM ${PRI()}.cad_nf n JOIN ${PRI()}.series s ON s.CODIGO = n.SERIE WHERE n.CODIGO IN (:codigos)${visivel}`, { codigos });
	const porCodigo = new Map(linhas.map((l) => [Number(l.CODIGO), l]));
	const fora = codigos.filter((c) => !porCodigo.has(c));
	if (fora.length) throw regras.erro(404, `Faturamento(s) não encontrado(s) ou fora do que você pode ver: ${fora.slice(0, 20).join(', ')}.`);
	const comDanfe = linhas.filter((l) => l.TIPO_IMPR === 'DN').map((l) => Number(l.CODIGO));
	const [xmls, titulos] = await Promise.all([
		comDanfe.length ? b.consultar(`SELECT x.FATUR AS nota, x.XML_NFE AS xml FROM ${PRI()}.xml_fatur x
			JOIN (SELECT FATUR, MAX(CODIGO) AS ultimo FROM ${PRI()}.xml_fatur WHERE FATUR IN (:comDanfe) AND XML_NFE IS NOT NULL AND XML_NFE <> '' GROUP BY FATUR) u ON u.ultimo = x.CODIGO`, { comDanfe }) : [],
		b.consultar(`SELECT CHAVE_MVTO AS nota, CODIGO AS codigo FROM ${FIN()}.ct_receb WHERE CHAVE_MVTO IN (:codigos) ORDER BY CHAVE_MVTO, VENCIMENTO, PARCELA, CODIGO`, { codigos }),
	]);
	const xmlDe = new Map(xmls.map((x) => [Number(x.nota), Buffer.isBuffer(x.xml) ? x.xml.toString('utf8') : String(x.xml || '')]));
	return codigos.map((c) => {
		const l = porCodigo.get(c);
		return {
			codigo: c, numero: Number(l.NUMERO_NF) || 0, serie: texto(l.serie), tipo_impressao: l.TIPO_IMPR, origem: l.ORIGEM, situacao_nfe: l.SITUACAO_NFE || '',
			cancelada: l.CANCELADA === 'S' || l.SITUACAO_NFE === 'C', impresso: l.IMPRESSO === 'S', xml: xmlDe.get(c) || '', tem_xml: xmlDe.has(c),
			titulos: titulos.filter((x) => Number(x.nota) === c).map((x) => Number(x.codigo)),
		};
	});
}

module.exports = { listar, opcoes, notasParaImprimir, LIMITE_LISTA };
