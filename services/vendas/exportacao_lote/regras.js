const { ErroBaixa } = require('../../financeiro/baixa/banco');
const { texto, inteiro, dataIso, isoLocal } = require('../../../utils/valores');
const t = require('./tabelas');

/*
 * Regras puras da Exportação em Lote (ExportarNFe.pas): filtros, condições das três listas (faturamentos, CT-e e MDF-e),
 * nomes dos arquivos e o título do e-mail. Como o desktop:
 *   - faturamentos das séries 21, 22, 55, 59, 62, 65 e 99 da empresa escolhida, pelas transações do tipo escolhido;
 *   - autorizadas e/ou canceladas (as denegadas sempre entram), "só as não exportadas" marcado ao abrir;
 *   - CT-e próprio (cad_cte) e de terceiro lançado como faturamento (série 57 de terceiro, transação H);
 *   - XML: <chave>-nfe.xml e, na nota cancelada, <chave>-procEventoNFe.xml; CT-e <chave>-cte.xml; MDF-e <chave>-mdfe.xml.
 * Diferenças de propósito em relação ao desktop:
 *   - os arquivos saem num .zip baixado pelo navegador (o desktop gravava numa pasta do computador);
 *   - o XML é o guardado no banco; a nota sem XML vai para a lista de falhas (o desktop consultava a SEFAZ e regerava e
 *     reassinava o XML, apagando o evento de cancelamento guardado);
 *   - a exportação marca a nota como exportada (o desktop só marcava na grade, e o filtro "não exportadas" não
 *     funcionava); a NF-e cancelada em PDF sai com o DANFE marcado como cancelado (o desktop não gerava nada);
 *   - o filtro de série do MDF-e usa a série do MDF-e (o desktop dava erro de SQL) e o de data dos CT-e de terceiro usa
 *     a emissão, como os demais;
 *   - a nota ligada a mais de uma ordem de faturamento aparece uma vez só.
 */

const erro = (status, mensagem, detalhes) => new ErroBaixa(status, mensagem, detalhes || [mensagem]);
const br = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const escolha = (v, mapa, padrao) => (Object.prototype.hasOwnProperty.call(mapa, texto(v)) ? texto(v) : padrao);
const sim = (v) => ['S', 's', '1', 'true', true].includes(v);
const dias = (de, ate) => Math.round((new Date(`${ate}T00:00:00Z`) - new Date(`${de}T00:00:00Z`)) / 86400000);

/** Filtros normalizados. Empresa obrigatória; ao menos um período (emissão ou entrada/saída) de até LIMITES.dias. */
function normalizarFiltros(q = {}, hoje = new Date()) {
	const dia = isoLocal(hoje);
	const f = {
		documento: escolha(q.documento, t.DOCUMENTOS, 'notas'),
		empresa: inteiro(q.empresa),
		movimento: escolha(q.movimento, t.MOVIMENTOS, 'saidas'),
		origem: escolha(q.origem, t.ORIGENS, 'todas'),
		transacao: inteiro(q.transacao), serie: inteiro(q.serie),
		emissao_de: q.emissao_de === undefined ? dia : dataIso(q.emissao_de) || '',
		emissao_ate: q.emissao_ate === undefined ? dia : dataIso(q.emissao_ate) || '',
		saida_de: dataIso(q.saida_de) || '', saida_ate: dataIso(q.saida_ate) || '',
		vendedor: inteiro(q.vendedor), transportadora: inteiro(q.transportadora), expedicao: inteiro(q.expedicao), ordem: inteiro(q.ordem),
		autorizadas: q.autorizadas === undefined ? true : sim(q.autorizadas),
		canceladas: sim(q.canceladas),
		nao_exportadas: q.nao_exportadas === undefined ? true : sim(q.nao_exportadas),
	};
	const problemas = [];
	if (!f.empresa) problemas.push('Escolha a empresa.');
	if (!f.autorizadas && !f.canceladas) problemas.push('Marque autorizadas e/ou canceladas.');
	const periodos = [[f.emissao_de, f.emissao_ate, 'emissão'], [f.saida_de, f.saida_ate, 'entrada/saída']].filter(([de, ate]) => de || ate);
	if (!periodos.length) problemas.push('Informe o período de emissão ou de entrada/saída.');
	for (const [de, ate, nome] of periodos) {
		if (!de || !ate) problemas.push(`Informe o início e o fim do período de ${nome}.`);
		else if (de > ate) problemas.push(`O período de ${nome} começa depois de terminar.`);
		else if (dias(de, ate) > t.LIMITES.dias) problemas.push(`Escolha um período de ${nome} de até ${t.LIMITES.dias} dias.`);
	}
	if (problemas.length) throw erro(422, problemas.join(' '), problemas);
	return f;
}

/** Situações aceitas: as denegadas sempre; autorizadas e canceladas conforme os filtros. */
const situacoes = (f) => ['D', ...(f.autorizadas ? ['A'] : []), ...(f.canceladas ? ['C'] : [])];

/** WHERE da lista de faturamentos (N = cad_nf, S = series, T = transacoes). */
function condicoesNotas(f, { pri }) {
	const sql = [
		'N.FILIAL = :empresa', 'T.TIPO IN (:tipos)', 'S.MODELO IN (:modelos)',
		`(N.SITUACAO_NFE IN (:situacoes) OR N.SITUACAO_NFSE IN (:situacoesNfse) OR (N.SITUACAO_NFSE = 'N' AND S.MODELO IN ('21', '22', '62')))`,
	];
	const params = { empresa: f.empresa, tipos: t.TIPOS_TRANSACAO[f.movimento], modelos: t.MODELOS_NOTA, situacoes: situacoes(f), situacoesNfse: ['D', ...(f.autorizadas ? ['A'] : [])] };
	if (f.origem !== 'todas') sql.push(`S.ORIGEM = '${f.origem === 'propria' ? 'P' : 'T'}'`);
	if (f.transacao) { sql.push('N.TRANSACAO = :transacao'); params.transacao = f.transacao; }
	if (f.serie) { sql.push('N.SERIE = :serie'); params.serie = f.serie; }
	periodo(sql, params, 'N.DATA_EMISSAO', f.emissao_de, f.emissao_ate, 'em');
	periodo(sql, params, 'N.DATA_SAIDA_ENTRADA', f.saida_de, f.saida_ate, 'sa');
	if (f.nao_exportadas) sql.push("IFNULL(N.EXPORTADO, 'N') <> 'S'");
	if (f.vendedor) { sql.push('N.VEND1 = :vendedor'); params.vendedor = f.vendedor; }
	if (f.transportadora) { sql.push('N.TRANSPORTADORA = :transportadora'); params.transportadora = f.transportadora; }
	if (f.expedicao) { sql.push(`N.CODIGO IN (SELECT x.FATUR FROM ${pri}.fatur_exped x WHERE x.EXPED = :expedicao)`); params.expedicao = f.expedicao; }
	if (f.ordem) { sql.push(`N.CODIGO IN (SELECT o.FATUR FROM ${pri}.fatur_ordem o WHERE o.ORDEM = :ordem)`); params.ordem = f.ordem; }
	if (!f.canceladas) sql.push("N.CANCELADA <> 'S'");
	return { sql: sql.join(' AND '), params };
}

function periodo(sql, params, coluna, de, ate, prefixo) {
	if (de) { sql.push(`${coluna} >= :${prefixo}_de`); params[`${prefixo}_de`] = de; }
	if (ate) { sql.push(`${coluna} <= :${prefixo}_ate`); params[`${prefixo}_ate`] = ate; }
}

/** WHERE do CT-e próprio (N = cad_cte). Só a emissão vale (o CT-e não tem data de entrada/saída). */
function condicoesCteProprio(f) {
	const sql = ["T.TIPO = 'V'", "S.MODELO = '57'", "S.ORIGEM = 'P'", 'N.LIG_ID_FILIAL = :empresa', 'N.SITUACAO_CTE IN (:situacoes)'];
	const params = { empresa: f.empresa, situacoes: situacoes(f) };
	if (f.transacao) { sql.push('N.LIG_ID_TRANSACAO = :transacao'); params.transacao = f.transacao; }
	if (f.serie) { sql.push('N.LIG_ID_SERIE = :serie'); params.serie = f.serie; }
	periodo(sql, params, 'N.DATA_EMISSAO', f.emissao_de || f.saida_de, f.emissao_ate || f.saida_ate, 'em');
	if (f.vendedor) { sql.push('N.LIG_ID_VENDEDOR = :vendedor'); params.vendedor = f.vendedor; }
	if (!f.canceladas) sql.push("N.CANCELADA <> 'S'");
	return { sql: sql.join(' AND '), params };
}

/** WHERE do CT-e de terceiro lançado como faturamento (N = cad_nf, série 57 de terceiro, transação H). */
function condicoesCteTerceiro(f) {
	const sql = ["S.MODELO = '57'", "S.ORIGEM = 'T'", "T.TIPO = 'H'", 'N.FILIAL = :empresa', 'N.SITUACAO_NFE IN (:situacoes)'];
	const params = { empresa: f.empresa, situacoes: situacoes(f) };
	if (f.transacao) { sql.push('N.TRANSACAO = :transacao'); params.transacao = f.transacao; }
	if (f.serie) { sql.push('N.SERIE = :serie'); params.serie = f.serie; }
	periodo(sql, params, 'N.DATA_EMISSAO', f.emissao_de, f.emissao_ate, 'em');
	periodo(sql, params, 'N.DATA_SAIDA_ENTRADA', f.saida_de, f.saida_ate, 'sa');
	if (f.vendedor) { sql.push('N.VEND1 = :vendedor'); params.vendedor = f.vendedor; }
	if (!f.canceladas) sql.push("N.CANCELADA <> 'S'");
	return { sql: sql.join(' AND '), params };
}

/** WHERE do MDF-e (N = cad_mdfe). As situações do MDF-e: encerrado sempre, autorizado e cancelado pelos filtros. */
function condicoesMdfe(f) {
	const sql = ['N.codigo <> 0', 'N.filial = :empresa', 'N.situacao_mdfe IN (:situacoes)'];
	const params = { empresa: f.empresa, situacoes: ['E', ...(f.autorizadas ? ['A'] : []), ...(f.canceladas ? ['C'] : [])] };
	if (f.transacao) { sql.push('N.transacao = :transacao'); params.transacao = f.transacao; }
	if (f.serie) { sql.push('N.serie = :serie'); params.serie = f.serie; }
	periodo(sql, params, 'N.data_emissao', f.emissao_de || f.saida_de, f.emissao_ate || f.saida_ate, 'em');
	if (!f.canceladas) sql.push("IFNULL(N.CANCELADA, 'N') <> 'S'");
	return { sql: sql.join(' AND '), params };
}

/** Nome base do arquivo: a chave de acesso ou, sem ela, o modelo, a série e o número. */
function baseArquivo(doc) {
	const chave = texto(doc.chave).toUpperCase().replace(/[^0-9A-Z]/g, ''); // a chave pode ter o CNPJ alfanumérico
	if (chave.length === 44) return chave;
	return `${texto(doc.prefixo) || 'documento'}-${texto(doc.serie_nome) || doc.serie || 0}-${String(doc.numero || doc.codigo).padStart(9, '0')}`.replace(/[^\w.-]+/g, '_');
}

/** Título do e-mail (getTituloEmail do desktop, com "NF-e <chave>" no lugar da chave, como a exportação em lote). */
function tituloEmail({ opcao, personalizado, fantasia }, doc) {
	const numero = `${texto(doc.serie_nome) || doc.serie}-${doc.numero}`;
	switch (texto(opcao).toUpperCase()) {
	case 'NF': return `Nota Fiscal ${numero}`;
	case 'FANTASIA': return `Nota Fiscal ${texto(fantasia)}`.trim();
	case 'PERSONALIZADO': return texto(personalizado) || `NF-e ${doc.chave || numero}`;
	default: return `NF-e ${doc.chave || numero}`;
	}
}

/** Texto dos filtros (para a planilha e o log). */
function descricaoFiltros(f, nomes = {}) {
	const partes = [`Empresa: ${nomes.empresa || f.empresa}`, t.DOCUMENTOS[f.documento]];
	if (f.emissao_de) partes.push(`Emissão: ${br(f.emissao_de)} a ${br(f.emissao_ate)}`);
	if (f.saida_de) partes.push(`Entrada/saída: ${br(f.saida_de)} a ${br(f.saida_ate)}`);
	if (f.documento === 'notas') partes.push(t.MOVIMENTOS[f.movimento], `Origem: ${t.ORIGENS[f.origem].toLowerCase()}`);
	partes.push([f.autorizadas && 'autorizadas', f.canceladas && 'canceladas'].filter(Boolean).join(' e '));
	if (f.nao_exportadas && f.documento === 'notas') partes.push('só as não exportadas');
	return partes.join(' · ');
}

module.exports = {
	erro, br, normalizarFiltros, situacoes, condicoesNotas, condicoesCteProprio, condicoesCteTerceiro, condicoesMdfe, baseArquivo, tituloEmail, descricaoFiltros,
};
