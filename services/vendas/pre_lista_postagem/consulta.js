const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const regras = require('./regras');
const t = require('./tabelas');

/*
 * Leituras da Pré-Lista de Postagem de Objetos: a lista (dm_plp.filtrar do desktop) com o resumo das etiquetas, a
 * pré-lista com as etiquetas (queryEtiquetasPLP), as etiquetas disponíveis (getListaRastreioNotaFiscalDisponivel) e
 * o XML do PLP. ctx: { filiais (condição para nf.FILIAL; '' = todas) }: a pré-lista aparece quando não tem etiqueta
 * ou tem alguma de empresa liberada; as disponíveis são só das empresas liberadas.
 */

const DATA = (col) => `IF(${col} IS NULL OR ${col} = '0000-00-00', '', DATE_FORMAT(${col}, '%Y-%m-%d'))`;
const DATA_HORA = (col) => `IF(${col} IS NULL OR ${col} = '0000-00-00 00:00:00', '', DATE_FORMAT(${col}, '%Y-%m-%d %H:%i'))`;
const comBancos = (sql) => sql.replace(/\{PRI\}/g, b.PRI());

/** Condição de visibilidade da pré-lista pelas empresas das etiquetas. */
const visivel = (ctx) => (ctx.filiais ? ` AND (NOT EXISTS (SELECT 1 FROM ${b.PRI()}.item_pre_lista_postagem_objetos iv WHERE iv.PRE_LISTA_POSTAGEM_OBJETOS_ID = plp.ID)
	OR EXISTS (SELECT 1 FROM ${b.PRI()}.item_pre_lista_postagem_objetos iv JOIN ${b.PRI()}.codigo_rastreamento crv ON crv.CODIGO = iv.CODIGO_RASTREAMENTO_ID
		JOIN ${b.PRI()}.cad_nf nf ON nf.CODIGO = crv.COD_NF WHERE iv.PRE_LISTA_POSTAGEM_OBJETOS_ID = plp.ID ${ctx.filiais}))` : '');

const COLUNAS = () => `plp.ID AS id, ${DATA('plp.DATA_CADASTRO')} AS cadastro, ${DATA_HORA('plp.DATA_FECHAMENTO')} AS data_fechamento, plp.ID_FECHAMENTO_PLP AS id_fechamento,
	${DATA_HORA('plp.DATA_RETORNO')} AS data_retorno, IF(IFNULL(plp.XML_PLP, '') <> '', 1, 0) AS tem_xml,
	(SELECT COUNT(*) FROM ${b.PRI()}.item_pre_lista_postagem_objetos ic WHERE ic.PRE_LISTA_POSTAGEM_OBJETOS_ID = plp.ID) AS etiquetas`;

function paraTela(l) {
	const sit = regras.situacao(l);
	return {
		id: Number(l.id), cadastro: l.cadastro || '', data_fechamento: l.data_fechamento || '', id_fechamento: Number(l.id_fechamento) || 0,
		data_retorno: l.data_retorno || '', tem_xml: Number(l.tem_xml) === 1, etiquetas: Number(l.etiquetas) || 0,
		situacao: sit, situacao_nome: t.SITUACOES[sit], pode_alterar: sit === 'ABERTA',
	};
}

/** Etiquetas (códigos de rastreio) com a nota, o cliente e a empresa. `where` sobre cr/nf. */
async function lerEtiquetas(where, params, tr = null, limite = 0) {
	const l = await b.consultar(`SELECT cr.CODIGO AS id, TRIM(cr.COD_RASTREIO) AS codigo, cr.COD_NF AS nota, nf.FILIAL AS empresa, TRIM(s.NOME) AS serie, nf.NUMERO_NF AS numero,
		${DATA('nf.DATA_EMISSAO')} AS emissao, TRIM(IF(nf.CLI_FOR = 'F', f.RAZAO_SOCIAL, c.NOME)) AS destinatario, TRIM(cr.SERVICO_ECT) AS servico, cr.VALOR_DECLARADO AS valor_declarado,
		cr.INTEGRACAO_CORREIOS AS integracao
		FROM ${b.PRI()}.codigo_rastreamento cr
		LEFT JOIN ${b.PRI()}.cad_nf nf ON nf.CODIGO = cr.COD_NF
		LEFT JOIN ${b.PRI()}.series s ON s.CODIGO = nf.SERIE
		LEFT JOIN ${b.PUB()}.cad_clie c ON nf.CLI_FOR <> 'F' AND c.CODIGO = nf.CODIGO_CLI_FOR
		LEFT JOIN ${b.PUB()}.cad_forn f ON nf.CLI_FOR = 'F' AND f.CODIGO = nf.CODIGO_CLI_FOR
		WHERE ${where} ORDER BY nf.DATA_EMISSAO DESC, cr.CODIGO DESC${limite ? ` LIMIT ${limite}` : ''}`, params, tr);
	return l.map((x) => ({
		id: Number(x.id), codigo: x.codigo || '', nota: Number(x.nota) || 0, empresa: Number(x.empresa) || 0,
		nota_fiscal: x.numero ? `${x.serie || ''}/${x.numero}` : '', emissao: x.emissao || '', destinatario: x.destinatario || '',
		servico: x.servico || '', valor_declarado: b.r2(x.valor_declarado), integracao: x.integracao !== 'N',
	}));
}

/** Etiquetas da pré-lista (item_pre_lista_postagem_objetos). */
const etiquetasDaLista = (id, tr = null) => lerEtiquetas(`cr.CODIGO IN (SELECT i.CODIGO_RASTREAMENTO_ID FROM ${b.PRI()}.item_pre_lista_postagem_objetos i WHERE i.PRE_LISTA_POSTAGEM_OBJETOS_ID = :id)`, { id: Number(id) }, tr);

/** Condição das etiquetas disponíveis (getListaRastreioNotaFiscalDisponivel do desktop), só das empresas liberadas. */
const CONDICAO_DISPONIVEL = (ctx) => `nf.TIPO_EMBALAGEM_CORREIOS IS NOT NULL AND cr.INTEGRACAO_CORREIOS = 'S'
	AND EXISTS (SELECT 1 FROM ${b.PRI()}.empresa_transportadora_correios etc WHERE etc.EMPRESA_ID = nf.FILIAL AND etc.TRANSPORTADORA_ID = nf.TRANSPORTADORA)
	AND NOT EXISTS (SELECT 1 FROM ${b.PRI()}.item_pre_lista_postagem_objetos i WHERE i.CODIGO_RASTREAMENTO_ID = cr.CODIGO) ${ctx.filiais}`;

/** Etiquetas disponíveis para uma pré-lista (as mais recentes primeiro, até LIMITE_DISPONIVEIS). */
const disponiveis = (ctx, tr = null) => lerEtiquetas(CONDICAO_DISPONIVEL(ctx), {}, tr, t.LIMITE_DISPONIVEIS);

/** Lista paginada (ou até LIMITE_EXPORTACAO com limit -1) e o total. */
async function listar(q, ctx) {
	const f = regras.normalizarFiltros(q, b.agora().data);
	const { where, params } = regras.condicoes(f);
	const w = `${comBancos(where)}${visivel(ctx)}`;
	const pagina = f.limit === -1 ? `LIMIT ${t.LIMITE_EXPORTACAO}` : `LIMIT ${f.limit} OFFSET ${f.offset}`;
	const [[cont], linhas] = await Promise.all([
		b.consultar(`SELECT COUNT(*) AS total FROM ${b.PRI()}.pre_lista_postagem_objetos plp WHERE ${w}`, params),
		b.consultar(`SELECT ${COLUNAS()} FROM ${b.PRI()}.pre_lista_postagem_objetos plp WHERE ${w} ORDER BY ${regras.ordenacao(f)} ${pagina}`, params),
	]);
	const data = linhas.map(paraTela);
	// Resumo das etiquetas de cada pré-lista da página (código e nota das primeiras), numa consulta só
	if (data.length) {
		const etq = await b.consultar(`SELECT i.PRE_LISTA_POSTAGEM_OBJETOS_ID AS plp, TRIM(cr.COD_RASTREIO) AS codigo, TRIM(s.NOME) AS serie, nf.NUMERO_NF AS numero,
			TRIM(IF(nf.CLI_FOR = 'F', f.RAZAO_SOCIAL, c.NOME)) AS destinatario
			FROM ${b.PRI()}.item_pre_lista_postagem_objetos i JOIN ${b.PRI()}.codigo_rastreamento cr ON cr.CODIGO = i.CODIGO_RASTREAMENTO_ID
			LEFT JOIN ${b.PRI()}.cad_nf nf ON nf.CODIGO = cr.COD_NF LEFT JOIN ${b.PRI()}.series s ON s.CODIGO = nf.SERIE
			LEFT JOIN ${b.PUB()}.cad_clie c ON nf.CLI_FOR <> 'F' AND c.CODIGO = nf.CODIGO_CLI_FOR LEFT JOIN ${b.PUB()}.cad_forn f ON nf.CLI_FOR = 'F' AND f.CODIGO = nf.CODIGO_CLI_FOR
			WHERE i.PRE_LISTA_POSTAGEM_OBJETOS_ID IN (:ids) ORDER BY i.ID`, { ids: data.map((d) => d.id) });
		for (const d of data) {
			const minhas = etq.filter((e) => Number(e.plp) === d.id);
			d.resumo = minhas.slice(0, 3).map((e) => ({ codigo: e.codigo || '', nota_fiscal: e.numero ? `${e.serie || ''}/${e.numero}` : '', destinatario: e.destinatario || '' }));
		}
	}
	return { total: Number(cont.total) || 0, data, filtros: { de: f.de, ate: f.ate } };
}

/** A pré-lista (404 quando não existe ou não é visível). `travar` = FOR UPDATE na transação da gravação. */
async function ler(id, ctx, { tr = null, travar = false } = {}) {
	const [l] = await b.consultar(`SELECT ${COLUNAS()} FROM ${b.PRI()}.pre_lista_postagem_objetos plp WHERE plp.ID = :id${visivel(ctx)}${travar ? ' FOR UPDATE' : ''}`, { id: Number(id) || 0 }, tr);
	if (!l) throw new ErroBaixa(404, 'Pré-lista não encontrada (ou com etiquetas de empresas não liberadas para você).');
	return paraTela(l);
}

/** Detalhe: a pré-lista com as etiquetas. */
async function detalhe(id, ctx) {
	const p = await ler(id, ctx);
	return { ...p, itens: await etiquetasDaLista(p.id) };
}

/** XML do PLP devolvido pelos Correios (solicitaXmlPlp do desktop). */
async function xml(id, ctx) {
	const p = await ler(id, ctx);
	const [l] = await b.consultar(`SELECT XML_PLP AS xml FROM ${b.PRI()}.pre_lista_postagem_objetos WHERE ID = :id`, { id: p.id });
	const conteudo = Buffer.isBuffer(l.xml) ? l.xml.toString('utf8') : String(l.xml || '');
	if (!conteudo.trim()) throw new ErroBaixa(404, 'Esta pré-lista não tem o XML do PLP.');
	return { nome: `plp-${p.id_fechamento || p.id}.xml`, conteudo };
}

module.exports = { CONDICAO_DISPONIVEL, lerEtiquetas, etiquetasDaLista, disponiveis, listar, ler, detalhe, xml };
