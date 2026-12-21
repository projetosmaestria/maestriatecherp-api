const b = require('../../financeiro/baixa/banco');
const filiais = require('../../../utils/filiais_usuario');
const { compilar, ErroFiltro } = require('../../../utils/filtro_avancado');
const colunasGrid = require('../../../utils/colunas_grid');
const regras = require('./regras');
const parametros = require('./parametros');
const catalogo = require('./catalogo');
const emissao = require('./emissao');

/*
 * Consulta da tela Vendas > Notas de débito de antecipações: lista (filtros simples, filtro avançado, colunas
 * escolhidas, somente_total), detalhe com a prévia dos itens da nota e resumo para a prévia lateral. Só as empresas
 * liberadas ao usuário (Colaboradores > Liberação de filial): registro de outra empresa responde 404.
 */

const banco = () => ({ PRI: b.PRI(), PUB: b.PUB(), FIN: b.FIN() });
const DATA = (c) => `DATE_FORMAT(NULLIF(${c}, '0000-00-00'), '%Y-%m-%d')`;

const FROM = (bd) => `FROM ${bd.PRI}.nota_debito_antecipacao nd
	LEFT JOIN ${bd.PUB}.cad_clie cc ON cc.CODIGO = nd.CLIENTE
	LEFT JOIN ${bd.PRI}.cad_orca o ON o.CODIGO = nd.ORCAMENTO_ID
	LEFT JOIN ${bd.PRI}.cad_nf nfd ON nfd.CODIGO = nd.NOTA_DEBITO_ID
	LEFT JOIN ${bd.PRI}.cad_nf nfv ON nfv.CODIGO = nd.NOTA_VENDA_ID`;

const SELECT = (bd) => `nd.ID AS id, nd.FILIAL AS filial, TRIM(COALESCE(NULLIF(TRIM(e.NOME_REDUZ), ''), e.NOME_FANTASIA)) AS empresa_nome,
	nd.CLIENTE AS cliente, ${catalogo.NOME_CLIENTE} AS cliente_nome, TRIM(cc.CPF) AS cliente_documento, TRIM(cc.CIDADE) AS cliente_cidade, TRIM(cc.ESTADO) AS cliente_uf,
	nd.ORCAMENTO_ID AS pedido, o.SITUACAO AS pedido_situacao, nd.CRED_CLIE_ID AS credito, nd.CT_RECEB_ID AS titulo,
	${DATA('nd.DATA_RECEBIMENTO')} AS data_recebimento, nd.VALOR AS valor, nd.VALOR_DISPENSADO AS valor_dispensado, (nd.VALOR - nd.VALOR_DISPENSADO) AS valor_nota, ${DATA('nd.PRAZO_EMISSAO')} AS prazo_emissao, ${catalogo.SQL_PRAZO} AS prazo,
	nd.SITUACAO AS situacao, nd.MOTIVO AS motivo,
	nd.NOTA_DEBITO_ID AS nota_debito, nfd.NUMERO_NF AS nota_debito_numero, TRIM(sd.NOME) AS nota_debito_serie, nfd.SITUACAO_NFE AS nota_debito_situacao_nfe,
	IFNULL(nfd.CANCELADA, 'N') AS nota_debito_cancelada, nfd.CHAVE_NFE AS nota_debito_chave,
	nd.NOTA_VENDA_ID AS nota_venda, nfv.NUMERO_NF AS nota_venda_numero, TRIM(sv.NOME) AS nota_venda_serie, ${DATA('nfv.DATA_EMISSAO')} AS nota_venda_emissao,
	nd.USUARIO_ID AS usuario, (SELECT TRIM(v.APELIDO) FROM ${bd.PUB}.cad_vend v WHERE v.CODIGO = nd.USUARIO_ID) AS usuario_nome,
	DATE_FORMAT(nd.CRIADO_EM, '%Y-%m-%d %H:%i') AS criado_em, DATE_FORMAT(nd.ATUALIZADO_EM, '%Y-%m-%d %H:%i') AS atualizado_em`;
const JOINS = (bd) => `LEFT JOIN ${bd.PRI}.empresas e ON e.FILIAL = nd.FILIAL
	LEFT JOIN ${bd.PRI}.series sd ON sd.CODIGO = nfd.SERIE
	LEFT JOIN ${bd.PRI}.series sv ON sv.CODIGO = nfv.SERIE`;

const notaTexto = (serie, numero) => (numero ? `${serie ? `${serie}-` : ''}${numero}` : '');

function paraLinha(l) {
	return {
		...l, id: Number(l.id), filial: Number(l.filial) || 0, cliente: Number(l.cliente) || 0, pedido: Number(l.pedido) || 0, credito: Number(l.credito) || 0,
		titulo: Number(l.titulo) || 0, valor: b.r2(l.valor), nota_debito: Number(l.nota_debito) || 0, nota_venda: Number(l.nota_venda) || 0,
		usuario: Number(l.usuario) || 0, motivo: l.motivo || '', usuario_nome: l.usuario_nome || '',
		situacao_nome: regras.SITUACOES[l.situacao] || l.situacao, prazo_nome: catalogo.PRAZOS[l.prazo] || '',
		nota_debito_texto: notaTexto(l.nota_debito_serie, l.nota_debito_numero), nota_venda_texto: notaTexto(l.nota_venda_serie, l.nota_venda_numero),
		nota_debito_cancelada: String(l.nota_debito_cancelada || '').toUpperCase() === 'S',
		pode: {
			emitir: l.situacao === 'PENDENTE', dispensar: l.situacao === 'PENDENTE',
			cancelar: ['PENDENTE', 'DISPENSADA'].includes(l.situacao) || (l.situacao === 'EMITIDA' && String(l.nota_debito_cancelada || '').toUpperCase() === 'S'),
		},
	};
}

const lista = (v) => (Array.isArray(v) ? v : String(v ?? '').split(',')).map((x) => String(x).trim()).filter(Boolean);

/** Condições dos filtros simples (parâmetros nomeados). */
async function condicoes(q, req) {
	const c = ['1 = 1'];
	const p = {};
	const sits = lista(q.situacao).map((s) => s.toUpperCase()).filter((s) => regras.SITUACOES[s]);
	if (sits.length) { c.push('nd.SITUACAO IN (:sits)'); p.sits = sits; }
	const fils = lista(q.filial || q.empresa).map(Number).filter((n) => n > 0);
	if (fils.length) { c.push('nd.FILIAL IN (:fils)'); p.fils = fils; }
	if (Number(q.cliente) > 0) { c.push('nd.CLIENTE = :cliente'); p.cliente = Number(q.cliente); }
	if (Number(q.pedido) > 0) { c.push('nd.ORCAMENTO_ID = :pedido'); p.pedido = Number(q.pedido); }
	const de = regras.dataIso(q.de || q.data_inicio);
	const ate = regras.dataIso(q.ate || q.data_fim);
	if (de) { c.push('nd.DATA_RECEBIMENTO >= :de'); p.de = de; }
	if (ate) { c.push('nd.DATA_RECEBIMENTO <= :ate'); p.ate = ate; }
	// prazo: vencido | vencendo (hoje ou amanhã) | no_prazo — só pendentes
	const prazo = String(q.prazo || '').toLowerCase();
	if (prazo === 'vencido') c.push("nd.SITUACAO = 'PENDENTE' AND nd.PRAZO_EMISSAO < CURDATE()");
	else if (prazo === 'vencendo') c.push("nd.SITUACAO = 'PENDENTE' AND nd.PRAZO_EMISSAO BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL 1 DAY)");
	else if (prazo === 'no_prazo') c.push("nd.SITUACAO = 'PENDENTE' AND nd.PRAZO_EMISSAO > DATE_ADD(CURDATE(), INTERVAL 1 DAY)");
	const texto = String(q.texto ?? q.busca ?? '').trim().slice(0, 80);
	if (texto) {
		c.push(`(${catalogo.NOME_CLIENTE} LIKE :t OR nd.ORCAMENTO_ID = :tn OR nd.CLIENTE = :tn OR nfd.NUMERO_NF = :tn OR nfv.NUMERO_NF = :tn
			OR REPLACE(REPLACE(REPLACE(cc.CPF, '.', ''), '/', ''), '-', '') LIKE :td)`);
		p.t = `%${texto}%`;
		p.tn = Number(texto.replace(/\D/g, '')) || -1;
		p.td = `%${texto.replace(/[^0-9A-Za-z]/g, '') || '-'}%`;
	}
	return { sql: `${c.join(' AND ')}${await filiais.condicao(req, 'nd.FILIAL')}`, params: p };
}

const ORDENS = {
	id: 'nd.ID', cliente: catalogo.NOME_CLIENTE, pedido: 'nd.ORCAMENTO_ID', data_recebimento: 'nd.DATA_RECEBIMENTO', valor: 'nd.VALOR',
	prazo_emissao: 'nd.PRAZO_EMISSAO', situacao: "FIELD(nd.SITUACAO, 'PENDENTE', 'EMITIDA', 'DISPENSADA', 'CANCELADA')", filial: 'nd.FILIAL', criado_em: 'nd.CRIADO_EM',
};

/**
 * Lista. q: situacao (lista), filial, cliente, pedido, de, ate (recebimento), prazo (vencido|vencendo|no_prazo), texto,
 * avancado (JSON), colunas (a,b,c), ordem/direcao, somente_total=1, offset, limit (-1 = todos, para a exportação).
 */
async function listar(q, req) {
	if (!(await parametros.instalado())) return String(q.somente_total) === '1' ? { total: 0 } : { total: 0, data: [], instalado: false };
	const bd = banco();
	const cond = await condicoes(q, req);
	let { sql } = cond;
	const params = { ...cond.params };
	if (q.avancado) {
		let compilado;
		try {
			compilado = compilar(q.avancado, catalogo.campos(bd));
		} catch (e) {
			if (e instanceof ErroFiltro) throw new b.ErroBaixa(422, e.message);
			throw e;
		}
		if (compilado.sql) { sql += ` AND ${compilado.sql}`; Object.assign(params, compilado.repl); }
	}
	const [n] = await b.consultar(`SELECT COUNT(*) AS n ${FROM(bd)} WHERE ${sql}`, params);
	const total = Number(n && n.n) || 0;
	if (String(q.somente_total) === '1') return { total };
	const [soma] = await b.consultar(`SELECT COALESCE(SUM(nd.VALOR), 0) AS valor, COALESCE(SUM(nd.SITUACAO = 'PENDENTE'), 0) AS pendentes,
		COALESCE(SUM(nd.SITUACAO = 'PENDENTE' AND nd.PRAZO_EMISSAO < CURDATE()), 0) AS vencidas ${FROM(bd)} WHERE ${sql}`, params);
	const cat = catalogo.colunas();
	const escolhidas = q.colunas ? colunasGrid.colunasValidas(cat, q.colunas) : colunasGrid.colunasPadrao(cat);
	const direcao = String(q.direcao || q.dir || '').toLowerCase() === 'desc' ? 'DESC' : 'ASC';
	const ordem = ORDENS[q.ordem] ? `${ORDENS[q.ordem]} ${direcao}, nd.ID DESC`
		: "(nd.SITUACAO = 'PENDENTE') DESC, nd.PRAZO_EMISSAO ASC, nd.ID DESC";
	const limit = Number(q.limit) === -1 ? -1 : Math.min(Math.max(Number(q.limit) || 50, 1), 500);
	const offset = Math.max(0, Number(q.offset) || 0);
	const linhas = await b.consultar(`SELECT ${SELECT(bd)}${colunasGrid.selectExtra(cat, escolhidas)} ${FROM(bd)} ${JOINS(bd)} WHERE ${sql}
		ORDER BY ${ordem}${limit === -1 ? '' : ` LIMIT ${limit} OFFSET ${offset}`}`, params);
	return {
		total, data: linhas.map(paraLinha), colunas: escolhidas,
		totais: { valor: b.r2(soma && soma.valor), pendentes: Number(soma && soma.pendentes) || 0, vencidas: Number(soma && soma.vencidas) || 0 },
	};
}

/** Uma antecipação (empresa liberada; senão 404). */
async function linha(id, req) {
	const r = await emissao.ler(id, { req });
	const bd = banco();
	const [l] = await b.consultar(`SELECT ${SELECT(bd)} ${FROM(bd)} ${JOINS(bd)} WHERE nd.ID = :id`, { id: Number(r.ID) });
	return paraLinha(l);
}

/** Detalhe: a antecipação e, se pendente, a prévia da nota de débito (itens rateados e o que falta configurar). */
async function detalhe(id, req) {
	const l = await linha(id, req);
	let previa = null;
	if (l.situacao === 'PENDENTE') {
		const r = await emissao.ler(id, { req });
		const m = await emissao.montarNota(r);
		previa = { itens: m.itens || [], problemas: m.problemas, transacao: m.corpo ? m.corpo.transacao : 0, serie: m.corpo ? m.corpo.serie : 0 };
	}
	return { ...l, previa };
}

/** Resumo leve para a prévia lateral da listagem. */
async function resumo(id, req) {
	const l = await linha(id, req);
	return {
		id: l.id, situacao: l.situacao, situacao_nome: l.situacao_nome, prazo: l.prazo, prazo_nome: l.prazo_nome, prazo_emissao: l.prazo_emissao,
		cliente: { codigo: l.cliente, nome: l.cliente_nome, documento: l.cliente_documento, cidade: l.cliente_cidade, uf: l.cliente_uf },
		pedido: { codigo: l.pedido, situacao: l.pedido_situacao }, empresa: { codigo: l.filial, nome: l.empresa_nome },
		recebimento: { data: l.data_recebimento, valor: l.valor, titulo: l.titulo, credito: l.credito },
		nota_debito: l.nota_debito ? { codigo: l.nota_debito, texto: l.nota_debito_texto, situacao_nfe: l.nota_debito_situacao_nfe, cancelada: l.nota_debito_cancelada } : null,
		nota_venda: l.nota_venda ? { codigo: l.nota_venda, texto: l.nota_venda_texto, emissao: l.nota_venda_emissao } : null,
		motivo: l.motivo, pode: l.pode,
	};
}

/** Empresas liberadas ao usuário (filtro de empresa da tela). */
async function empresas(req) {
	const linhas = await b.consultar(`SELECT FILIAL AS codigo, TRIM(COALESCE(NULLIF(TRIM(NOME_REDUZ), ''), NOME_FANTASIA)) AS nome FROM ${b.PRI()}.empresas
		WHERE 1 = 1${await filiais.condicao(req, 'FILIAL')} ORDER BY FILIAL`);
	return linhas.map((e) => ({ codigo: Number(e.codigo), nome: e.nome || '' }));
}

module.exports = { listar, detalhe, resumo, empresas, condicoes, paraLinha };
