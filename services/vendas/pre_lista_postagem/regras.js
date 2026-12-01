const t = require('./tabelas');

/*
 * Regras puras da Pré-Lista de Postagem de Objetos (sem banco): filtros da lista (os do u_filtroPLP do desktop),
 * situação da pré-lista e a escolha das etiquetas no cadastro.
 *
 * Tabelas: pre_lista_postagem_objetos (a pré-lista), item_pre_lista_postagem_objetos (as etiquetas, com chave para
 * codigo_rastreamento e exclusão em cascata). Etiqueta disponível = código de rastreio de nota com embalagem dos
 * Correios, transportadora da integração da empresa, INTEGRACAO_CORREIOS = 'S' e sem pré-lista.
 *
 * Diferenças do desktop (erros corrigidos):
 * - a pré-lista fechada nos Correios não tem as etiquetas alteradas (o desktop deixava gravar e apagava os itens);
 * - a etiqueta escolhida precisa ser desta pré-lista ou estar disponível (não vai para duas pré-listas ao mesmo tempo
 *   quando duas pessoas gravam juntas).
 */

const p2 = (n) => String(n).padStart(2, '0');
const dataIso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) ? String(v) : '');
const inteiro = (v) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : 0);

function diasAtras(hoje, dias) {
	const d = new Date(`${hoje}T12:00:00`);
	d.setDate(d.getDate() - dias);
	return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
}

/** Situação pela pré-lista (fechada = tem o ID de fechamento dos Correios; XML = tem o XML do PLP). */
function situacao(p) {
	if (p.data_retorno || p.tem_xml) return 'XML';
	if (Number(p.id_fechamento) > 0 || p.data_fechamento) return 'FECHADA';
	return 'ABERTA';
}

const ORDENACOES = { codigo: 'plp.ID', cadastro: 'plp.DATA_CADASTRO', fechamento: 'plp.DATA_FECHAMENTO', etiquetas: 'etiquetas' };

/** Filtros da lista. Sem datas de cadastro, os últimos 30 dias. */
function normalizarFiltros(q = {}, hoje) {
	const semPeriodo = q.sem_periodo === 'S';
	const semDatas = q.de === undefined && q.ate === undefined;
	const situacoes = [...new Set(String(q.situacoes || '').split(',').map((s) => s.trim().toUpperCase()).filter((s) => t.SITUACOES[s]))];
	let ordem = { campo: 'codigo', direcao: 'desc' };
	try {
		const o = typeof q.ordem === 'string' && q.ordem.startsWith('[') ? JSON.parse(q.ordem)[0] : null;
		if (o && ORDENACOES[o.campo]) ordem = { campo: o.campo, direcao: o.ordem === 'asc' ? 'asc' : 'desc' };
	} catch (e) { /* ordem inválida: a do desktop (ID decrescente) */ }
	return {
		texto: String(q.texto || '').trim().slice(0, 40),
		de: semPeriodo ? '' : (dataIso(q.de) || (semDatas ? diasAtras(hoje, t.DIAS_PERIODO) : '')), ate: semPeriodo ? '' : dataIso(q.ate),
		fechamentoDe: dataIso(q.fechamento_de), fechamentoAte: dataIso(q.fechamento_ate),
		retornoDe: dataIso(q.retorno_de), retornoAte: dataIso(q.retorno_ate),
		emissaoDe: dataIso(q.emissao_de), emissaoAte: dataIso(q.emissao_ate),
		idFechamento: inteiro(q.id_fechamento),
		situacoes: situacoes.length ? situacoes : Object.keys(t.SITUACOES),
		ordem, offset: Math.max(parseInt(q.offset, 10) || 0, 0),
		limit: Number(q.limit) === -1 ? -1 : Math.min(Math.max(parseInt(q.limit, 10) || 50, 1), 500),
	};
}

/** Subconsulta das pré-listas que têm etiqueta com a condição (alias i = item, cr = rastreio, nf = nota, s = série). */
const comEtiqueta = (cond) => `plp.ID IN (SELECT i.PRE_LISTA_POSTAGEM_OBJETOS_ID FROM {PRI}.item_pre_lista_postagem_objetos i
	JOIN {PRI}.codigo_rastreamento cr ON cr.CODIGO = i.CODIGO_RASTREAMENTO_ID LEFT JOIN {PRI}.cad_nf nf ON nf.CODIGO = cr.COD_NF
	LEFT JOIN {PRI}.series s ON s.CODIGO = nf.SERIE WHERE ${cond})`;

/**
 * WHERE da lista (alias plp). A busca acha pelo número da pré-lista, pelo código de rastreio ou pela nota
 * (série/número ou só o número), como os campos ID, Código de Rastreio e Número da Nota Fiscal do filtro do desktop.
 */
function condicoes(f) {
	const partes = ['plp.ID > 0'];
	const params = {};
	if (f.texto) {
		params.texto = `%${f.texto}%`;
		const porNumero = /^\d+$/.test(f.texto);
		if (porNumero) params.numero = Number(f.texto);
		partes.push(`(${porNumero ? 'plp.ID = :numero OR ' : ''}${comEtiqueta(`cr.COD_RASTREIO LIKE :texto OR CONCAT(s.NOME, '/', nf.NUMERO_NF) LIKE :texto${porNumero ? ' OR nf.NUMERO_NF = :numero' : ''}`)})`);
	}
	if (f.de) { partes.push('plp.DATA_CADASTRO >= :de'); params.de = f.de; }
	if (f.ate) { partes.push('plp.DATA_CADASTRO <= :ate'); params.ate = f.ate; }
	if (f.fechamentoDe) { partes.push('plp.DATA_FECHAMENTO >= :fechamentoDe'); params.fechamentoDe = `${f.fechamentoDe} 00:00:00`; }
	if (f.fechamentoAte) { partes.push('plp.DATA_FECHAMENTO <= :fechamentoAte'); params.fechamentoAte = `${f.fechamentoAte} 23:59:59`; }
	if (f.retornoDe) { partes.push('plp.DATA_RETORNO >= :retornoDe'); params.retornoDe = `${f.retornoDe} 00:00:00`; }
	if (f.retornoAte) { partes.push('plp.DATA_RETORNO <= :retornoAte'); params.retornoAte = `${f.retornoAte} 23:59:59`; }
	if (f.idFechamento) { partes.push('plp.ID_FECHAMENTO_PLP = :idFechamento'); params.idFechamento = f.idFechamento; }
	if (f.emissaoDe) { partes.push(comEtiqueta('nf.DATA_EMISSAO >= :emissaoDe')); params.emissaoDe = f.emissaoDe; }
	if (f.emissaoAte) { partes.push(comEtiqueta('nf.DATA_EMISSAO <= :emissaoAte')); params.emissaoAte = f.emissaoAte; }
	if (f.situacoes.length < Object.keys(t.SITUACOES).length) {
		const sql = {
			XML: "(plp.DATA_RETORNO IS NOT NULL OR IFNULL(plp.XML_PLP, '') <> '')",
			FECHADA: "(plp.DATA_RETORNO IS NULL AND IFNULL(plp.XML_PLP, '') = '' AND (IFNULL(plp.ID_FECHAMENTO_PLP, 0) > 0 OR plp.DATA_FECHAMENTO IS NOT NULL))",
			ABERTA: "(plp.DATA_RETORNO IS NULL AND IFNULL(plp.XML_PLP, '') = '' AND IFNULL(plp.ID_FECHAMENTO_PLP, 0) = 0 AND plp.DATA_FECHAMENTO IS NULL)",
		};
		partes.push(`(${f.situacoes.map((s) => sql[s]).join(' OR ')})`);
	}
	return { where: partes.join(' AND '), params };
}

const ordenacao = (f) => {
	const dir = f.ordem.direcao === 'asc' ? 'ASC' : 'DESC';
	return `${ORDENACOES[f.ordem.campo]} ${dir}${f.ordem.campo === 'codigo' ? '' : `, plp.ID ${dir}`}`;
};

/**
 * Etiquetas escolhidas no cadastro: códigos de rastreamento (codigo_rastreamento.CODIGO) sem repetição. `daLista` =
 * as que já são desta pré-lista; `disponiveis` = as livres. Devolve as válidas e as recusadas.
 */
function conferirEtiquetas(pedidas, { daLista, disponiveis }) {
	const ids = [...new Set((Array.isArray(pedidas) ? pedidas : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
	const aceitas = new Set([...daLista, ...disponiveis].map(Number));
	return { validas: ids.filter((i) => aceitas.has(i)), recusadas: ids.filter((i) => !aceitas.has(i)) };
}

module.exports = { diasAtras, situacao, ORDENACOES, normalizarFiltros, condicoes, ordenacao, conferirEtiquetas };
