const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const bancoEmpresa = require('../../../utils/banco_empresa');
const leitura = require('../relatorio_cte/consulta');
const regras = require('./regras');
const campos = require('../../fiscal/sysnf/cte_campos');
const t = require('./tabelas');
const travaFiscal = require('../../contabil/fechamento_fiscal/trava_documentos');

/*
 * Leituras da Consulta CTE: opções, a lista dos CT-e emitidos (principal.cad_cte) e o detalhe com as abas do desktop
 * (transmissão, tomador, serviços, documentos, itens da carga, eventos e parcelas). A fonte (cad_cte com os
 * cadastros e as colunas que faltam em bancos antigos) é a mesma do Relatório CTE (relatorio_cte/consulta).
 * ctx: { filiais (condição para c.LIG_ID_FILIAL), filiaisEmpresa (para e.FILIAL) }.
 */

const semCrase = (banco) => String(banco).replace(/`/g, '');
const DATA = leitura.DATA;
const cache = bancoEmpresa.porEmpresa(() => ({ tabelas: null }));

/** Tabelas ligadas ao CT-e que o banco tem (cte_eventos, cte_complementar e cte_ibscbs não existem em todos). */
function tabelas() {
	const c = cache();
	if (!c.tabelas) {
		c.tabelas = b.consultar(`SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = :banco AND TABLE_NAME IN
			('cte_parcelas', 'cte_documentos_anexos', 'cte_composicao_servico', 'cte_itens_carga', 'cte_complementar', 'cte_eventos', 'xml_cte', 'cte_ibscbs')`, { banco: semCrase(b.PRI()) })
			.then((l) => new Set(l.map((x) => x.t))).catch((e) => { c.tabelas = null; throw e; });
	}
	return c.tabelas;
}

/** Empresas liberadas, séries e transações usadas nos CT-e, filtros fixos e o período inicial. */
async function opcoes({ filiaisEmpresa, filiais }) {
	const [empresas, series, transacoes, faltam] = await Promise.all([
		b.consultar(`SELECT e.FILIAL AS codigo, TRIM(COALESCE(NULLIF(TRIM(e.NOME_REDUZ), ''), e.NOME_FANTASIA)) AS nome FROM ${b.PRI()}.empresas e WHERE 1 = 1 ${filiaisEmpresa} ORDER BY e.FILIAL`),
		b.consultar(`SELECT DISTINCT s.CODIGO AS codigo, s.FILIAL AS empresa, TRIM(s.NOME) AS nome FROM ${b.PRI()}.cad_cte c JOIN ${b.PRI()}.series s ON s.CODIGO = c.LIG_ID_SERIE
			WHERE c.ID_CTE <> 0 ${filiais} ORDER BY s.FILIAL, s.NOME`),
		b.consultar(`SELECT DISTINCT tr.FILIAL AS empresa, tr.CODIGO AS codigo, TRIM(tr.NOME) AS nome FROM ${b.PRI()}.cad_cte c
			JOIN ${b.PRI()}.transacoes tr ON tr.FILIAL = c.LIG_ID_FILIAL AND tr.CODIGO = c.LIG_ID_TRANSACAO WHERE c.ID_CTE <> 0 ${filiais} ORDER BY tr.FILIAL, tr.NOME`),
		leitura.indisponiveis(),
	]);
	const f = regras.normalizarFiltros({});
	return {
		empresas: empresas.map((e) => ({ codigo: Number(e.codigo), texto: `${String(e.codigo).padStart(2, '0')} - ${e.nome || ''}` })),
		series: series.map((s) => ({ codigo: Number(s.codigo), empresa: Number(s.empresa), texto: `${String(s.empresa).padStart(2, '0')}/${s.nome}` })),
		transacoes: transacoes.map((x) => ({ valor: `${x.empresa}-${x.codigo}`, empresa: Number(x.empresa), texto: `${String(x.empresa).padStart(2, '0')}/${String(x.codigo).padStart(3, '0')} - ${x.nome}` })),
		situacoes: t.SITUACOES_FILTRO, cancelamento: t.CANCELAMENTO, periodo: { de: f.de, ate: f.ate }, indisponiveis: faltam,
	};
}

/** Códigos IBGE dos municípios com o texto no nome (a busca do desktop também olhava o município de envio e o de fim). */
async function municipiosComNome(textoBusca) {
	if (!textoBusca || textoBusca.length < 3) return [];
	const alvo = textoBusca.toUpperCase();
	const nomes = await leitura.municipios();
	const codigos = [];
	for (const [ibge, nome] of nomes) if (String(nome).toUpperCase().includes(alvo)) codigos.push(ibge);
	return codigos.slice(0, 500);
}

/** Lista paginada (ou até LIMITE_EXPORTACAO com limit -1) e o total. */
async function listar(q, ctx) {
	const f = regras.normalizarFiltros(q);
	const e = await leitura.estrutura();
	f.municipios = await municipiosComNome(f.texto);
	const { where, params } = regras.condicoes(f);
	const fonte = leitura.fonte(e);
	const [cont] = await b.consultar(`SELECT COUNT(*) AS total ${fonte} WHERE ${where} ${ctx.filiais}`, params);
	const pagina = f.limit === -1 ? `LIMIT ${t.LIMITE_EXPORTACAO}` : `LIMIT ${f.limit} OFFSET ${f.offset}`;
	const [linhas, nomes] = await Promise.all([
		b.consultar(`SELECT ${leitura.colunas(e)}, ${DATA('c.DATA_SAIDA_ENTRADA')} AS saida, c.CANCELADA AS cancelada, TRIM(c.ULT_MOTIVO_CTE) AS ultimo_motivo
			${fonte} WHERE ${where} ${ctx.filiais} ORDER BY ${regras.ordenacao(f)} ${pagina}`, params),
		leitura.municipios(),
	]);
	return {
		total: Number(cont.total) || 0,
		data: linhas.map((l) => ({
			...leitura.paraTela(l, nomes), saida: l.saida || '', cancelada: l.cancelada === 'S',
			ultimo_motivo: l.ultimo_motivo && l.ultimo_motivo !== '0' ? l.ultimo_motivo : '',
		})),
		filtros: { de: f.de, ate: f.ate },
	};
}

/** Cabeçalho do CT-e com os dados da transmissão (404 quando não existe ou é de empresa não liberada). */
async function lerCte(id, ctx, tr) {
	const e = await leitura.estrutura();
	const [l] = await b.consultar(`
		SELECT ${leitura.colunas(e)}, ${DATA('c.DATA_SAIDA_ENTRADA')} AS saida, c.HORA_EMISSAO AS hora_emissao, c.CANCELADA AS cancelada,
		       TRIM(c.PROTOCOLO_CTE) AS protocolo, TRIM(c.ULT_MOTIVO_CTE) AS ultimo_motivo, c.LOTE_CTE AS lote, c.RECIBO_LOTE_CTE AS recibo,
		       c.AMBIENTE_CTE AS ambiente, c.EMISSAO_CTE AS forma_emissao, ${DATA('c.DATA_ENVIO_EMAIL_CTE')} AS envio_email,
		       c.IND_IE_TOMADOR AS ind_ie_tomador, c.RETIRA AS retira, TRIM(c.PRODUTO_PREDOMINANTE) AS produto_predominante,
		       TRIM(c.OUTRAS_CARAC_CARGA) AS outras_caracteristicas, ${DATA('c.DATA_PREVISAO_ENTREGA')} AS previsao_entrega,
		       c.COD_MUN_ENVIO AS municipio_envio, c.UF_ENVIO AS uf_envio, TRIM(c.JUST_CONT) AS justificativa_contingencia
		${leitura.fonte(e)} WHERE c.ID_CTE = :id AND c.ID_CTE <> 0 ${ctx.filiais}`, { id: Number(id) || 0 }, tr);
	if (!l) throw new ErroBaixa(404, 'CT-e não encontrado (ou de uma empresa não liberada para você).');
	const nomes = await leitura.municipios();
	const limpo = (v) => (v && v !== '0' ? v : '');
	return {
		...leitura.paraTela(l, nomes), saida: l.saida || '', hora_emissao: l.hora_emissao || '', cancelada: l.cancelada === 'S',
		protocolo: limpo(l.protocolo), ultimo_motivo: limpo(l.ultimo_motivo), lote: Number(l.lote) || 0, recibo: limpo(String(l.recibo || '')),
		ambiente_nome: t.AMBIENTES[l.ambiente] || '', forma_emissao_nome: t.EMISSOES[l.forma_emissao] || 'Não emitido', envio_email: l.envio_email || '',
		ind_ie_tomador_nome: t.IND_IE_TOMADOR[l.ind_ie_tomador] || 'Isento', retira: l.retira === 'S',
		produto_predominante: l.produto_predominante || '', outras_caracteristicas: l.outras_caracteristicas || '', previsao_entrega: l.previsao_entrega || '',
		municipio_envio_nome: nomes.get(Number(l.municipio_envio)) || '', uf_envio: l.uf_envio || '', justificativa_contingencia: l.justificativa_contingencia || '',
	};
}

/** Parcelas (cte_parcelas) com o título a receber gerado e se ele está baixado. */
async function lerParcelas(id, tr) {
	const tabs = await tabelas();
	if (!tabs.has('cte_parcelas')) return [];
	// baixas-somente-leitura: só confere se o título está baixado
	const linhas = await b.consultar(`
		SELECT p.ID AS id, p.PARCELA AS parcela, p.VALOR AS valor, ${DATA('p.DATA_VENCIMENTO')} AS vencimento, p.LIG_CODIGO_CT_RECEB AS titulo,
		       TRIM(tp.NOME) AS tipo_recebimento, TRIM(r.DOCUMENTO) AS documento, r.VALOR_PAGO AS valor_pago, ${DATA('r.DATA_PGTO')} AS data_pagamento,
		       IF(r.CODIGO IS NULL, 0, 1) AS titulo_existe
		FROM ${b.PRI()}.cte_parcelas p
		LEFT JOIN ${b.FIN()}.ct_receb r ON r.CODIGO = p.LIG_CODIGO_CT_RECEB AND p.LIG_CODIGO_CT_RECEB <> 0
		LEFT JOIN ${b.FIN()}.tip_rece tp ON tp.CODIGO = p.LIG_ID_TIPRECE AND tp.FILIAL = r.FILIAL
		WHERE p.LIG_ID_CTE = :id ORDER BY p.PARCELA, p.ID`, { id }, tr);
	return linhas.map((l) => ({
		...l, valor: b.r2(l.valor), titulo: Number(l.titulo) || 0, tipo_recebimento: l.tipo_recebimento || '', documento: l.documento || '',
		valor_pago: b.r2(l.valor_pago), data_pagamento: l.data_pagamento || '', titulo_existe: Number(l.titulo_existe) === 1,
		baixado: Number(l.valor_pago) > 0 || Boolean(l.data_pagamento),
	}));
}

/** As abas de detalhe do desktop (só as tabelas que o banco tem). */
async function lerAbas(id) {
	const tabs = await tabelas();
	const se = (tab, sql) => (tabs.has(tab) ? b.consultar(sql, { id }) : Promise.resolve([]));
	const [servicos, documentos, itens, eventos] = await Promise.all([
		se('cte_composicao_servico', `SELECT a.LIG_ID_SERVICO AS servico, a.VALOR AS valor, TRIM(COALESCE(a.DESCRICAO, s.APLICACAO)) AS nome
			FROM ${b.PRI()}.cte_composicao_servico a LEFT JOIN ${b.PUB()}.cad_serv s ON s.CODIGO = a.LIG_ID_SERVICO WHERE a.LIG_ID_CTE = :id`),
		se('cte_documentos_anexos', `SELECT a.LIG_ID_NOTA AS nota, TRIM(a.TIPO_DOC) AS tipo, TRIM(COALESCE(n.CHAVE_NFE, a.CHAVE_NFE)) AS chave,
			COALESCE(n.NUMERO_NF, a.NUMERO_DOC) AS numero FROM ${b.PRI()}.cte_documentos_anexos a LEFT JOIN ${b.PRI()}.cad_nf n ON n.CODIGO = a.LIG_ID_NOTA
			WHERE a.LIG_ID_CTE = :id ORDER BY a.ID`),
		se('cte_itens_carga', `SELECT QUANTIDADE AS quantidade, TRIM(UNIDADE) AS unidade, TRIM(TIPO_MEDIDA) AS tipo_medida FROM ${b.PRI()}.cte_itens_carga WHERE LIG_ID_CTE = :id`),
		se('cte_eventos', `SELECT TRIM(TIPO_EVENTO) AS tipo, SEQUENCIA AS sequencia, TRIM(PROTOCOLO) AS protocolo, ${DATA('DATA_ENVIO')} AS data, HORA_ENVIO AS hora,
			TRIM(MOTIVO) AS motivo, TRIM(TAG_GRUPO) AS grupo, TRIM(TAG_CAMPO) AS campo, TRIM(CORRECAO_ENVIADA) AS correcao
			FROM ${b.PRI()}.cte_eventos WHERE LIG_ID_CTE = :id ORDER BY SEQUENCIA`),
	]);
	return {
		servicos: servicos.map((s) => ({ ...s, valor: b.r2(s.valor), nome: s.nome || '' })),
		documentos: documentos.map((d) => ({ ...d, nota: Number(d.nota) || 0, chave: d.chave || '', numero: d.numero ? String(d.numero) : '' })),
		itens: itens.map((i) => ({ ...i, quantidade: Number(i.quantidade) || 0 })),
		eventos: eventos.map((e) => ({ ...e, campo_nome: (campos.encontrar(e.grupo, e.campo) || {}).nome || [e.grupo, e.campo].filter(Boolean).join(' · ') })),
	};
}

/** Se o CT-e tem o XML e o XML da carta de correção guardados (xml_cte, o registro mais recente). */
async function arquivosXml(id) {
	const tabs = await tabelas();
	if (!tabs.has('xml_cte')) return { xml: false, xml_completo: false, carta: false };
	const [l] = await b.consultar(`SELECT IF(IFNULL(XML_CTE, '') <> '', 1, 0) AS xml, IF(XML_CTE LIKE '%<nProt>%', 1, 0) AS completo, IF(IFNULL(XML_CARTA, '') <> '', 1, 0) AS carta
		FROM ${b.PRI()}.xml_cte WHERE LIG_ID_CTE = :id ORDER BY ID DESC LIMIT 1`, { id });
	return { xml: Boolean(l && Number(l.xml)), xml_completo: Boolean(l && Number(l.completo)), carta: Boolean(l && Number(l.carta)) };
}

/** Detalhe para a prévia: o CT-e, as abas, as parcelas, os XML disponíveis e o que impede excluir. */
async function detalhe(id, ctx) {
	const cte = await lerCte(id, ctx);
	const [abas, parcelas, arquivos, mesFechado] = await Promise.all([lerAbas(cte.id), lerParcelas(cte.id), arquivosXml(cte.id), travaFiscal.motivosCtes(cte.id)]);
	return {
		...cte, ...abas, parcelas, arquivos,
		bloqueios_exclusao: [...regras.bloqueiosExclusao(cte, parcelas.filter((p) => p.titulo_existe).map((p) => ({ codigo: p.titulo, baixado: p.baixado }))), ...mesFechado.values()],
	};
}

/** XML guardado do CT-e (tipo 'cte') ou da carta de correção (tipo 'carta'), como o "Exportar CT-e"/"Exportar carta" do desktop. */
async function xml(id, tipo, ctx) {
	const cte = await lerCte(id, ctx);
	const tabs = await tabelas();
	const coluna = tipo === 'carta' ? 'XML_CARTA' : 'XML_CTE';
	const [l] = tabs.has('xml_cte') ? await b.consultar(`SELECT ${coluna} AS conteudo FROM ${b.PRI()}.xml_cte WHERE LIG_ID_CTE = :id AND IFNULL(${coluna}, '') <> '' ORDER BY ID DESC LIMIT 1`, { id: cte.id }) : [];
	if (!l) throw new ErroBaixa(404, tipo === 'carta' ? 'Este CT-e não tem o XML de carta de correção guardado.' : 'Este CT-e não tem o XML guardado no MaestriaTech (ainda não foi gerado ou foi transmitido por outro sistema).');
	const nome = `${cte.chave || `cte-${cte.id}`}${tipo === 'carta' ? '-carta-correcao' : '-cte'}.xml`;
	return { nome, conteudo: Buffer.isBuffer(l.conteudo) ? l.conteudo.toString('utf8') : String(l.conteudo) };
}

module.exports = { opcoes, listar, lerCte, lerParcelas, lerAbas, detalhe, xml, tabelas };
