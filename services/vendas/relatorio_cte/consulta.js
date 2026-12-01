const b = require('../../financeiro/baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const { inteiro, r2 } = require('../../../utils/valores');
const regras = require('./regras');
const t = require('./tabelas');

/*
 * Leituras do Relatório CTE: opções da tela, a lista paginada com os totais, o relatório completo (agrupado por
 * empresa, como o relatorioCTE.fr3) e o detalhe de um CT-e para a prévia.
 *
 * Estrutura do banco: cad_cte existe em 115 bancos, mas colunas entraram aos poucos. 16 bancos não têm motorista e
 * veículo (a planilha do desktop dava erro neles) e 1 não tem emitente, remetente, destinatário e "importou XML" (o
 * desktop dava erro nos dois relatórios); um banco antigo não tem empresas.ATIVO (a tela lista todas). Aqui as colunas que faltam valem o padrão da tabela, e a tela esconde o que
 * o banco não tem.
 */

const LIMITE_PAGINA = 500;
const LIMITE_RELATORIO = 20000;
const semCrase = (banco) => String(banco).replace(/`/g, '');
const DATA = (c) => `DATE_FORMAT(NULLIF(${c}, '0000-00-00'), '%Y-%m-%d')`;

// Colunas que entraram depois e o valor que valem quando o banco não tem
const PADROES = {
	ID_EMITENTE: '0', ID_REMETENTE: '0', ID_DESTINATARIO_CLIENTE: '0', IMPORTOU_XML: "'N'", ID_MOTORISTA: 'NULL', ID_VEICULO: 'NULL',
};
// O que a tela esconde quando falta a coluna
const RECURSOS = { remetente: 'ID_REMETENTE', destinatario: 'ID_DESTINATARIO_CLIENTE', emitente: 'ID_EMITENTE', origem_cte: 'IMPORTOU_XML', motorista: 'ID_MOTORISTA' };

const cache = bancoEmpresa.porEmpresa(() => ({ estrutura: null, municipios: null }));

async function lerEstrutura() {
	const banco = semCrase(b.PRI());
	const [colunas, tabelas, ativo] = await Promise.all([
		b.consultar(`SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'cad_cte'`, { banco }),
		b.consultar(`SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'cte_documentos_anexos'`, { banco }),
		b.consultar(`SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'empresas' AND COLUMN_NAME = 'ATIVO'`, { banco }),
	]);
	if (!colunas.length) throw regras.erro(422, 'Este banco não tem a tabela de conhecimentos de transporte (CT-e).');
	return { colunas: new Set(colunas.map((l) => l.c)), anexos: tabelas.length > 0, empresaAtivo: ativo.length > 0 };
}
/** { colunas, anexos }, lida uma vez por empresa. */
function estrutura() {
	const c = cache();
	if (!c.estrutura) c.estrutura = lerEstrutura().catch((e) => { c.estrutura = null; throw e; });
	return c.estrutura;
}

/** Código IBGE -> nome do município (cad_cte guarda o código; a tabela não tem índice por ele). */
function municipios() {
	const c = cache();
	if (!c.municipios) {
		c.municipios = b.consultar(`SELECT CODIGO_IBGE AS ibge, TRIM(NOME) AS nome FROM ${b.PUB()}.municipios WHERE CODIGO_IBGE <> ''`)
			.then((l) => new Map(l.filter((m) => Number(m.ibge) > 0).map((m) => [Number(m.ibge), m.nome]))) // código 0 (linha avulsa da tabela) = sem município
			.catch((e) => { c.municipios = null; throw e; });
	}
	return c.municipios;
}

/** FROM com os cadastros: cad_cte (com as colunas que faltam no padrão), clientes, empresa, série, transação, motorista e veículo. */
function fonte(e) {
	const faltam = Object.entries(PADROES).filter(([col]) => !e.colunas.has(col)).map(([col, v]) => `${v} AS ${col}`);
	const cte = faltam.length ? `(SELECT x.*, ${faltam.join(', ')} FROM ${b.PRI()}.cad_cte x)` : `${b.PRI()}.cad_cte`;
	return `FROM ${cte} c
		LEFT JOIN ${b.PRI()}.empresas emp ON emp.FILIAL = c.LIG_ID_FILIAL
		LEFT JOIN ${b.PRI()}.series s ON s.CODIGO = c.LIG_ID_SERIE
		LEFT JOIN ${b.PRI()}.transacoes tr ON tr.CODIGO = c.LIG_ID_TRANSACAO AND tr.FILIAL = c.LIG_ID_FILIAL
		LEFT JOIN ${b.PUB()}.cad_clie toma ON toma.CODIGO = c.LIG_ID_TOMADOR
		LEFT JOIN ${b.PUB()}.cad_clie emit ON emit.CODIGO = c.ID_EMITENTE
		LEFT JOIN ${b.PUB()}.cad_clie reme ON reme.CODIGO = c.ID_REMETENTE
		LEFT JOIN ${b.PUB()}.cad_clie dest ON dest.CODIGO = c.ID_DESTINATARIO_CLIENTE
		LEFT JOIN ${b.PUB()}.cad_vend mot ON mot.CODIGO = c.ID_MOTORISTA
		LEFT JOIN ${b.PUB()}.cad_veic vei ON vei.CODIGO = c.ID_VEICULO`;
}

const colunas = (e) => `c.ID_CTE AS id, c.LIG_ID_FILIAL AS empresa, TRIM(emp.NOME_REDUZ) AS empresa_nome, TRIM(emp.RAZAO_SOCIAL) AS empresa_razao,
	TRIM(s.NOME) AS serie, c.NUMERO_CTE AS numero, ${DATA('c.DATA_EMISSAO')} AS emissao, TRIM(c.CFOP) AS cfop, TRIM(tr.NOME) AS transacao,
	c.SITUACAO_CTE AS situacao, c.TIPO_CTE AS tipo, c.TIPO_MODAL AS modal, c.TIPO_SERV AS servico, c.TOMADOR_RESPONSAVEL AS tomador_papel,
	c.LIG_ID_TOMADOR AS tomador, TRIM(toma.NOME) AS tomador_nome, TRIM(toma.CPF) AS tomador_documento,
	c.ID_EMITENTE AS emitente, TRIM(emit.NOME) AS emitente_nome, c.ID_REMETENTE AS remetente, TRIM(reme.NOME) AS remetente_nome,
	c.ID_DESTINATARIO_CLIENTE AS destinatario, TRIM(dest.NOME) AS destinatario_nome,
	c.COD_MUN_INI AS municipio_inicio, c.UF_INI AS uf_inicio, c.COD_MUN_FIM AS municipio_fim, c.UF_FIM AS uf_fim,
	c.TOTAL_PRESTACAO_SERVICO AS total_prestacao, c.TOTAL_CARGA AS total_carga, c.TOTAL_RECEBER AS total_receber,
	c.IMPORTOU_XML AS importado, ${regras.MESMO_DOCUMENTO} AS tomador_interno,
	TRIM(mot.NOME) AS motorista, TRIM(vei.PLACA) AS placa, TRIM(vei.RENAVAN) AS renavan, TRIM(c.CHAVE_CTE) AS chave, TRIM(c.OBSERVACOES) AS observacao,
	${e.anexos ? `(SELECT TRIM(da.NUMERO_DOC) FROM ${b.PRI()}.cte_documentos_anexos da WHERE da.LIG_ID_CTE = c.ID_CTE ORDER BY da.ID LIMIT 1)` : 'NULL'} AS nota`;

function paraTela(l, nomes) {
	const nome = (v) => v || '';
	return {
		...l, id: Number(l.id), empresa: Number(l.empresa) || 0, empresa_nome: nome(l.empresa_nome) || nome(l.empresa_razao), numero: Number(l.numero) || 0,
		situacao_nome: t.SITUACOES[l.situacao] || 'Não emitida', tipo_nome: t.TIPOS_CTE[l.tipo] || '', modal_nome: t.MODAIS[l.modal] || '',
		servico_nome: t.TIPOS_SERVICO[l.servico] || '', tomador_papel_nome: t.TOMADORES[l.tomador_papel] || 'Outro',
		tomador: Number(l.tomador) || 0, emitente: Number(l.emitente) || 0, remetente: Number(l.remetente) || 0, destinatario: Number(l.destinatario) || 0,
		municipio_inicio_nome: nomes.get(Number(l.municipio_inicio)) || '', municipio_fim_nome: nomes.get(Number(l.municipio_fim)) || '',
		total_prestacao: r2(l.total_prestacao), total_carga: r2(l.total_carga), total_receber: r2(l.total_receber),
		importado: l.importado === 'S', tomador_interno: Number(l.tomador_interno) === 1,
		motorista: l.motorista || '', placa: l.placa || '', renavan: l.renavan || '', chave: l.chave || '', observacao: l.observacao || '', nota: l.nota || '',
	};
}

const ORDENS = {
	numero: 'c.NUMERO_CTE', emissao: 'c.DATA_EMISSAO', empresa: 'c.LIG_ID_FILIAL', tomador: 'toma.NOME', remetente: 'reme.NOME', destinatario: 'dest.NOME',
	situacao: 'c.SITUACAO_CTE', total_prestacao: 'c.TOTAL_PRESTACAO_SERVICO', total_receber: 'c.TOTAL_RECEBER', total_carga: 'c.TOTAL_CARGA', cfop: 'c.CFOP',
};
const ORDEM_DESKTOP = 'c.LIG_ID_FILIAL, c.DATA_EMISSAO, c.NUMERO_CTE, c.ID_CTE';
function ordem(q) {
	try {
		const o = JSON.parse(q.ordem || '[]')[0];
		const dir = o && String(o.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (o && ORDENS[o.campo]) return `${ORDENS[o.campo]} ${dir}, c.ID_CTE ${dir}`;
	} catch (e) { /* ordem inválida: a do desktop */ }
	return ORDEM_DESKTOP;
}

/** Recursos que o banco não tem (a tela esconde): ['motorista', ...]. */
async function indisponiveis() {
	const e = await estrutura();
	return Object.entries(RECURSOS).filter(([, col]) => !e.colunas.has(col)).map(([k]) => k);
}

/** Filtros normalizados, conferindo o papel do cliente com a estrutura do banco. */
async function filtrosDaConsulta(q) {
	const f = regras.normalizarFiltros(q);
	const faltam = await indisponiveis();
	if (f.cliente && faltam.includes(f.papel)) throw regras.erro(422, `Este banco não guarda o ${t.PAPEIS[f.papel].rotulo.toLowerCase()} do CT-e: filtre pelo tomador.`);
	if (f.origem_cte !== 'todos' && faltam.includes('origem_cte')) f.origem_cte = 'todos';
	return f;
}

/** Empresas ativas (como o desktop; banco antigo sem a coluna: todas), as opções fixas e o que o banco não tem. */
async function opcoes() {
	const e = await estrutura();
	const [empresas, faltam] = await Promise.all([
		b.consultar(`SELECT FILIAL AS codigo, TRIM(NOME_REDUZ) AS nome FROM ${b.PRI()}.empresas ${e.empresaAtivo ? "WHERE ATIVO = 'S'" : ''} ORDER BY FILIAL`),
		indisponiveis(),
	]);
	return {
		empresas: empresas.map((e) => ({ codigo: Number(e.codigo), texto: `${String(e.codigo).padStart(3, '0')}/${e.nome || ''}` })),
		situacoes: t.SITUACOES, papeis: Object.fromEntries(Object.entries(t.PAPEIS).map(([k, v]) => [k, v.rotulo])),
		origens_tomador: t.ORIGENS_TOMADOR, origens_cte: t.ORIGENS_CTE, indisponiveis: faltam,
	};
}

/** Lista paginada: { total, totais: { quantidade, prestacao, receber, carga }, data, filtros }. limit -1 = até 20.000. */
async function listar(q = {}) {
	const f = await filtrosDaConsulta(q);
	const e = await estrutura();
	const { sql, params } = regras.condicoes(f, b.PRI());
	const [cont] = await b.consultar(`SELECT COUNT(*) AS quantidade, COALESCE(SUM(c.TOTAL_PRESTACAO_SERVICO), 0) AS prestacao, COALESCE(SUM(c.TOTAL_RECEBER), 0) AS receber,
		COALESCE(SUM(c.TOTAL_CARGA), 0) AS carga ${fonte(e)} WHERE ${sql}`, params);
	const totais = { quantidade: Number(cont.quantidade), prestacao: r2(cont.prestacao), receber: r2(cont.receber), carga: r2(cont.carga) };
	const pedido = Number(q.limit);
	const limite = pedido === -1 ? LIMITE_RELATORIO : Math.min(Math.max(pedido || 50, 1), LIMITE_PAGINA);
	const offset = pedido === -1 ? 0 : Math.max(Number(q.offset) || 0, 0);
	const [linhas, nomes] = await Promise.all([
		b.consultar(`SELECT ${colunas(e)} ${fonte(e)} WHERE ${sql} ORDER BY ${ordem(q)} LIMIT ${limite} OFFSET ${offset}`, params),
		municipios(),
	]);
	return { total: totais.quantidade, totais, data: linhas.map((l) => paraTela(l, nomes)), filtros: f };
}

/**
 * Relatório completo na ordem do desktop (empresa, emissão e número), com os totais por empresa e a descrição dos
 * filtros: { linhas, grupos, geral, descricao, limitado }.
 */
async function relatorio(q = {}) {
	const r = await listar({ ...q, ordem: '', limit: -1 });
	const f = r.filtros;
	const nomes = {};
	if (f.empresa) nomes.empresa = ((await b.consultar(`SELECT CONCAT(LPAD(FILIAL, 3, '0'), '/', TRIM(NOME_REDUZ)) AS n FROM ${b.PRI()}.empresas WHERE FILIAL = :e`, { e: f.empresa }))[0] || {}).n;
	if (f.cliente) nomes.cliente = ((await b.consultar(`SELECT CONCAT(CODIGO, ' - ', TRIM(NOME)) AS n FROM ${b.PUB()}.cad_clie WHERE CODIGO = :c`, { c: f.cliente }))[0] || {}).n;
	const { empresas, geral } = regras.totalizar(r.data);
	return { linhas: r.data, grupos: empresas, geral, descricao: regras.descricaoFiltros(f, nomes), limitado: r.total > r.data.length, total: r.total };
}

/** CT-e para a prévia: os dados da lista, as notas (documentos anexos) e os dados da SEFAZ; null quando não existe. */
async function detalhe(id) {
	const e = await estrutura();
	const codigo = inteiro(id);
	const [l] = await b.consultar(`SELECT ${colunas(e)}, TRIM(c.PROTOCOLO_CTE) AS protocolo, TRIM(c.ULT_MOTIVO_CTE) AS ultimo_motivo, TRIM(c.PRODUTO_PREDOMINANTE) AS produto_predominante
		${fonte(e)} WHERE c.ID_CTE = :id AND c.ID_CTE <> 0`, { id: codigo });
	if (!l) return null;
	const [nomes, notas] = await Promise.all([
		municipios(),
		e.anexos ? b.consultar(`SELECT TRIM(TIPO_DOC) AS tipo, TRIM(NUMERO_DOC) AS numero, TRIM(CHAVE_NFE) AS chave, ${DATA('DATA_EMISSAO')} AS emissao, TOTAL_NOTA AS total,
			TRIM(NOME_EMISSOR) AS emissor FROM ${b.PRI()}.cte_documentos_anexos WHERE LIG_ID_CTE = :id ORDER BY ID`, { id: codigo }) : [],
	]);
	return {
		...paraTela(l, nomes), protocolo: l.protocolo && l.protocolo !== '0' ? l.protocolo : '', ultimo_motivo: l.ultimo_motivo && l.ultimo_motivo !== '0' ? l.ultimo_motivo : '',
		produto_predominante: l.produto_predominante || '',
		notas: notas.map((n) => ({ ...n, emissor: n.emissor || '', chave: n.chave || '', total: r2(n.total) })),
	};
}

// fonte, colunas, paraTela, municipios e DATA também servem a Consulta CTE (services/vendas/consulta_cte), que lê o mesmo cad_cte
module.exports = { estrutura, indisponiveis, opcoes, listar, relatorio, detalhe, LIMITE_RELATORIO, fonte, colunas, paraTela, municipios, DATA };
