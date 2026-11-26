const b = require('../../financeiro/baixa/banco');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const t = require('./tabelas');
const regras = require('./regras');
const cat = require('./catalogo');

/*
 * Leituras das regras de contribuição previdenciária: listagem com o resumo de cada parte, a regra completa (com o
 * nome de cada item das listas), as buscas das listas da tela e o código da regra nova. A estrutura é a mesma nos 116
 * bancos que têm a tabela (só ALIQ_CONT é FLOAT em 8, sem efeito aqui); os outros 5 ainda não a têm.
 */

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000;
const PUB = () => b.PUB();
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
const escaparLike = (p) => `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
const num = (v, casas = 2) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
const dois = (n) => String(n).padStart(2, '0');
/** DATE do banco como "AAAA-MM-DD" (Date pelo dia local, sem o fuso); '' quando zerada ou inválida. */
const dataIso = (v) => {
	if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : `${v.getFullYear()}-${dois(v.getMonth() + 1)}-${dois(v.getDate())}`;
	const s = String(v || '').slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
};
const dataValida = (v) => { const s = dataIso(v); return !s || s < '1900-01-01' ? '' : s; };
const dataBr = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '');

/* Busca como a do desktop (descrição, origem, destino e código), mais a alíquota ("2" ou "2,5"). */
function condicoes(q) {
	const where = ['1 = 1'];
	const repl = {};
	if (q.vigente === 'S') where.push(cat.VIGENTE);
	if (q.vigente === 'N') where.push(`NOT ${cat.VIGENTE}`);
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10).forEach((p, i) => {
		repl[`t${i}`] = escaparLike(p);
		const ou = [`r.DESCRICAO LIKE :t${i}`, `r.ORIGEM LIKE :t${i}`, `r.DESTINO LIKE :t${i}`];
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`r.CODIGO = :n${i}`); }
		if (/^\d{1,3}([.,]\d{1,2})?%?$/.test(p)) { repl[`a${i}`] = Number(p.replace('%', '').replace(',', '.')); ou.push(`r.ALIQ_CONT = :a${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	if (q.avancado) {
		const compilado = compilar(q.avancado, cat.campos(), { permitido: () => true });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => db_financeiro.escape(v)));
	}
	return { where: where.join(' AND '), repl };
}

function ordem(q, extras) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		const ords = cat.ORDENACOES();
		if (pedida && pedida.campo === 'prioridade') return direcao === 'ASC' ? cat.ORDEM_DESKTOP : `${cat.PRIORIDADE_PRODUTO} DESC, ${cat.PRIORIDADE_SERVICO} DESC, r.DESCRICAO`;
		if (pedida && ords[pedida.campo]) return `${ords[pedida.campo].map((c) => `${c} ${direcao}`).join(', ')}, r.CODIGO ${direcao}`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, r.CODIGO ${direcao}`;
	} catch (e) { /* ordem inválida: a do desktop */ }
	return cat.ORDEM_DESKTOP;
}

/** Textos da regra usados na grid, na prévia, na exportação e no log. `qtd` = { prod, serv, cnae }. */
function textos(c, qtd = {}, hoje = new Date().toISOString().slice(0, 10)) {
	const ind = (v, mapa) => (v && v !== '*' ? mapa[v] : '');
	const inicio = dataValida(c.DATA_INICIO);
	const termino = dataValida(c.DATA_TERMINO);
	const vigente = !!inicio && inicio <= hoje && (!termino || termino >= hoje);
	const situacao = vigente ? 'vigente' : inicio && inicio > hoje ? 'futura' : 'encerrada';
	const emitente = [ind(c.ORIGEM, t.PAISES) && `origem ${t.PAISES[c.ORIGEM].toLowerCase()}`, ind(c.REGIME_EMIT, t.REGIMES), ind(c.ATIV_EMIT, t.ATIVIDADES)].filter(Boolean).join(', ') || 'Indiferente';
	const destinatario = [ind(c.DESTINO, t.PAISES) && `destino ${t.PAISES[c.DESTINO].toLowerCase()}`, ind(c.PESSOA_DEST, t.PESSOAS) && `pessoa ${t.PESSOAS[c.PESSOA_DEST].toLowerCase()}`,
		c.CONSUM_FINAL && c.CONSUM_FINAL !== '*' && (c.CONSUM_FINAL === 'S' ? 'consumidor final' : 'não consumidor final'), ind(c.ATIV_DEST, t.ATIVIDADES)].filter(Boolean).join(', ') || 'Indiferente';
	const transacao = ind(c.TIPO_TRANS, t.TRANSACOES);
	const produtos = { E: `${plural(qtd.prod || 0, 'item', 'itens')} em ${(t.LISTAS_PRODUTO[c.SUBAPLIC_PROD] || 'produtos').toLowerCase()}`, C: 'Condicional', G: 'Todos', N: 'Não se aplica' };
	const servicos = { E: `${plural(qtd.serv || 0, 'item', 'itens')} em ${(t.LISTAS_SERVICO[c.SUBAPLIC_SERV] || 'serviços').toLowerCase()}`, G: 'Todos', N: 'Não se aplica' };
	const cnae = { E: plural(qtd.cnae || 0, 'CNAE', 'CNAEs'), G: 'Todos', N: 'Não aplicável: a regra não entra no cálculo' };
	return {
		aliquota: { valor: Number(c.ALIQ_CONT) || 0, texto: `${num(c.ALIQ_CONT)}%` },
		vigencia: {
			inicio, termino, situacao,
			texto: inicio ? `${dataBr(inicio)} ${termino ? `a ${dataBr(termino)}` : 'em diante'}` : 'Sem início',
		},
		condicoes: [transacao, emitente !== 'Indiferente' && `emitente: ${emitente.toLowerCase()}`, destinatario !== 'Indiferente' && `destinatário: ${destinatario.toLowerCase()}`].filter(Boolean).join(' · ') || 'Indiferentes',
		transacao: transacao || 'Indiferente', emitente, destinatario,
		produtos: { tipo: c.APLIC_PROD, texto: produtos[c.APLIC_PROD] || 'Não se aplica' },
		servicos: { tipo: c.APLIC_SERV, texto: servicos[c.APLIC_SERV] || 'Não se aplica' },
		atividades: { tipo: c.APLIC_CNAE, texto: cnae[c.APLIC_CNAE] || cnae.N },
	};
}

/** Listagem: { total, data }. */
async function listar(q, { extras = [] } = {}) {
	const cond = condicoes(q);
	const catalogo = cat.colunas();
	const [contagem] = await b.consultar(`SELECT COUNT(*) AS total FROM ${PUB()}.regras_contribprev r WHERE ${cond.where}`, cond.repl);
	const total = Number(contagem.total);
	if (q.somente_total === '1') return { total };
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_LISTA) : LIMITE_EXPORTACAO;
	const linhas = await b.consultar(`SELECT r.*, ${cat.PRIORIDADE_PRODUTO} AS prioridade ${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
		FROM ${PUB()}.regras_contribprev r
		WHERE ${cond.where} ORDER BY ${ordem(q, extras)} LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.repl);
	const ids = linhas.map((l) => Number(l.CODIGO));
	const qtds = ids.length ? await b.consultar(`SELECT REGRA AS regra, TIPO AS tipo, COUNT(*) AS qtd FROM ${PUB()}.itens_regra_contribprev WHERE REGRA IN (:ids) GROUP BY REGRA, TIPO`, { ids }) : [];
	const data = linhas.map((l) => {
		const id = Number(l.CODIGO);
		const q2 = (tipo) => qtds.filter((x) => Number(x.regra) === id && x.tipo === tipo).reduce((s, x) => s + Number(x.qtd), 0);
		const tx = textos(l, { prod: q2('P'), serv: q2('S'), cnae: q2('C') });
		return {
			codigo: id, descricao: l.DESCRICAO, prioridade: Number(l.prioridade), prioridade_servico: regras.prioridadeServico(l),
			aliquota: tx.aliquota, vigencia: tx.vigencia, condicoes: tx.condicoes, produtos: tx.produtos, servicos: tx.servicos, atividades: tx.atividades,
			texto_emitente: tx.emitente, texto_destinatario: tx.destinatario,
			...Object.fromEntries(extras.map((c) => [`col_${c}`, l[`col_${c}`]])),
		};
	});
	return { total, data };
}

/*
 * De onde vêm os itens de cada lista (P produto, C classificação fiscal, G grupo de produtos, Z padronizado, S serviço,
 * GS grupo de serviços, A CNAE) e o fornecedor da condicional (F). Todos do banco público, como no desktop.
 */
const FONTES = () => ({
	P: { de: `${PUB()}.cad_prod x`, cod: 'x.CODIGO', nome: 'TRIM(x.DESCRICAO)', detalhe: "NULLIF(TRIM(x.NUM_FABRICANTE), '')", texto: ['x.DESCRICAO', 'x.NUM_FABRICANTE', 'x.NUM_ORIGINAL'] },
	C: { de: `${PUB()}.class_fiscal x`, cod: 'x.CODIGO', nome: 'TRIM(x.NCM)', detalhe: "TRIM(SUBSTRING_INDEX(x.DESCRICAO, ';', -1))", texto: ['x.NCM', 'x.DESCRICAO'] },
	G: { de: `${PUB()}.cad_pgru x`, cod: 'x.CODIGO', nome: 'TRIM(x.NOME)', detalhe: 'NULL', texto: ['x.NOME'] },
	Z: { de: `${PUB()}.cad_padr x`, cod: 'x.CODIGO', nome: 'TRIM(x.DESCRICAO)', detalhe: "NULLIF(TRIM(x.NUM_FABRICANTE), '')", texto: ['x.DESCRICAO', 'x.NUM_FABRICANTE'] },
	S: { de: `${PUB()}.cad_serv x LEFT JOIN ${PUB()}.cad_sgru g ON g.CODIGO = x.GRUPO`, cod: 'x.CODIGO', nome: 'TRIM(x.APLICACAO)', detalhe: "NULLIF(TRIM(g.NOME), '')", texto: ['x.APLICACAO', 'g.NOME'] },
	GS: { de: `${PUB()}.cad_sgru x`, cod: 'x.CODIGO', nome: 'TRIM(x.NOME)', detalhe: 'NULL', texto: ['x.NOME'] },
	A: { de: `${PUB()}.cad_ativ x`, cod: 'x.CODIGO', nome: "CONCAT(TRIM(x.CNAE), ' - ', TRIM(x.NOME))", detalhe: 'NULL', texto: ['x.CNAE', 'x.NOME'] },
	F: {
		de: `${PUB()}.cad_forn x`, cod: 'x.CODIGO', nome: "COALESCE(NULLIF(TRIM(x.RAZAO_SOCIAL), ''), TRIM(x.NOME_FANTASIA))", detalhe: "NULLIF(TRIM(x.NOME_FANTASIA), '')",
		texto: ['x.RAZAO_SOCIAL', 'x.NOME_FANTASIA', 'x.CNPJ'],
	},
});
/** Fonte dos nomes de cada TIPO de item da regra, pela lista escolhida. */
const fonteDaLista = (tipo, lista) => ({ P: lista, S: lista === 'G' ? 'GS' : 'S', C: 'A' })[tipo];
const selecao = (f) => `SELECT ${f.cod} AS codigo, ${f.nome} AS nome, ${f.detalhe} AS detalhe FROM ${f.de}`;

/** Nomes dos itens de uma fonte: Map código → { nome, detalhe }. */
async function nomes(fonte, codigos, tr = null) {
	const f = FONTES()[fonte];
	if (!codigos.length || !f) return new Map();
	const linhas = await b.consultar(`${selecao(f)} WHERE ${f.cod} IN (:cods)`, { cods: [...new Set(codigos)] }, tr);
	return new Map(linhas.map((l) => [Number(l.codigo), { nome: l.nome || '', detalhe: l.detalhe || '' }]));
}

/** Busca da tela para incluir itens numa lista ou escolher o fornecedor: texto (palavras; número também no código), paginada. */
async function buscar(fonte, q = {}) {
	const f = FONTES()[fonte];
	if (!f) throw regras.erro(422, 'Lista inválida.');
	const where = ['1 = 1'];
	const repl = {};
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 6).forEach((p, i) => {
		repl[`t${i}`] = escaparLike(p);
		const ou = f.texto.map((c) => `${c} LIKE :t${i}`);
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`${f.cod} = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	const limit = Math.min(Number(q.limit) || 20, 100);
	const offset = Math.max(Number(q.offset) || 0, 0);
	const [tot] = await b.consultar(`SELECT COUNT(*) AS n FROM ${f.de} WHERE ${where.join(' AND ')}`, repl);
	const data = await b.consultar(`${selecao(f)} WHERE ${where.join(' AND ')} ORDER BY ${f.nome}, ${f.cod} LIMIT ${limit} OFFSET ${offset}`, repl);
	return { total: Number(tot.n), data: data.map((l) => ({ codigo: Number(l.codigo), nome: l.nome || '', detalhe: l.detalhe || '' })) };
}

/** Regra gravada: colunas (datas como texto) + itens. null se não existe. `travar` = FOR UPDATE (alteração). */
async function bruta(codigo, tr = null, { travar = false } = {}) {
	const [c] = await b.consultar(`SELECT * FROM ${PUB()}.regras_contribprev WHERE CODIGO = :codigo${travar ? ' FOR UPDATE' : ''}`, { codigo: Number(codigo) || 0 }, tr);
	if (!c) return null;
	const itens = await b.consultar(`SELECT TIPO AS tipo, COD_ITEM AS codigo FROM ${PUB()}.itens_regra_contribprev WHERE REGRA = :codigo ORDER BY TIPO, CODIGO`, { codigo: c.CODIGO }, tr);
	return {
		colunas: { ...c, DATA_INICIO: dataIso(c.DATA_INICIO), DATA_TERMINO: dataIso(c.DATA_TERMINO) || regras.SEM_TERMINO },
		itens: itens.map((x) => ({ tipo: x.tipo, codigo: Number(x.codigo) })),
	};
}

/** Regra completa no formato da tela (o mesmo que o POST/PUT recebe), com o nome de cada item. */
async function ler(codigo, tr = null) {
	const g = await bruta(codigo, tr);
	if (!g) return null;
	const c = g.colunas;
	const listaProd = t.LISTAS_PRODUTO[c.SUBAPLIC_PROD] ? c.SUBAPLIC_PROD : 'P';
	const listaServ = t.LISTAS_SERVICO[c.SUBAPLIC_SERV] ? c.SUBAPLIC_SERV : 'S';
	const comNomes = async (tipo, lista) => {
		const proprios = g.itens.filter((x) => x.tipo === tipo).map((x) => x.codigo);
		const mapa = await nomes(fonteDaLista(tipo, lista), proprios, tr);
		return proprios.map((cod) => {
			const n = mapa.get(cod);
			return { codigo: cod, nome: n ? n.nome : '(não encontrado)', detalhe: n ? n.detalhe : '' };
		});
	};
	const tipos = String(c.TIPO_PROD || '').padEnd(10, 'N');
	const condicional = {
		grupo: Number(c.GRUPO) || 0, subgrupo: Number(c.SUBGRUPO) || 0, marca: Number(c.MARCA) || 0, classificacao_fiscal: Number(c.CLASS_FISCAL) || 0,
		fornecedor: Number(c.FORNECEDOR) || 0, tipos: t.TIPOS_PRODUTO.map((_, i) => tipos[i] === 'S'),
	};
	if (c.APLIC_PROD === 'C') {
		const [n] = await b.consultar(`SELECT (SELECT TRIM(NOME) FROM ${PUB()}.cad_pgru WHERE CODIGO = :g) AS grupo,
			(SELECT TRIM(DESCRICAO) FROM ${PUB()}.subgrupos WHERE COD_GRUPO = :g AND CODIGO = :s) AS subgrupo, (SELECT TRIM(DESCRICAO) FROM ${PUB()}.cad_pmar WHERE CODIGO = :m) AS marca,
			(SELECT TRIM(NCM) FROM ${PUB()}.class_fiscal WHERE CODIGO = :c) AS classificacao_fiscal,
			(SELECT COALESCE(NULLIF(TRIM(RAZAO_SOCIAL), ''), TRIM(NOME_FANTASIA)) FROM ${PUB()}.cad_forn WHERE CODIGO = :f) AS fornecedor`,
		{ g: condicional.grupo, s: condicional.subgrupo, m: condicional.marca, c: condicional.classificacao_fiscal, f: condicional.fornecedor }, tr);
		condicional.nomes = n;
	}
	const itensProd = c.APLIC_PROD === 'E' ? await comNomes('P', listaProd) : [];
	const itensServ = c.APLIC_SERV === 'E' ? await comNomes('S', listaServ) : [];
	const itensCnae = c.APLIC_CNAE === 'E' ? await comNomes('C') : [];
	const tx = textos(c, { prod: itensProd.length, serv: itensServ.length, cnae: itensCnae.length });
	return {
		codigo: Number(c.CODIGO), descricao: c.DESCRICAO || '', aliquota: Number(c.ALIQ_CONT) || 0,
		vigencia: { inicio: tx.vigencia.inicio, termino: tx.vigencia.termino },
		prioridade: regras.prioridadeProduto(c), prioridade_servico: regras.prioridadeServico(c),
		tipo_transacao: c.TIPO_TRANS,
		emitente: { origem: c.ORIGEM, regime: c.REGIME_EMIT, atividade: c.ATIV_EMIT },
		destinatario: { destino: c.DESTINO, pessoa: c.PESSOA_DEST, consumidor_final: c.CONSUM_FINAL, atividade: c.ATIV_DEST },
		produtos: { tipo: c.APLIC_PROD, lista: listaProd, itens: itensProd, condicional },
		servicos: { tipo: c.APLIC_SERV, lista: listaServ, itens: itensServ },
		// "N" no CNAE (padrão da coluna) faz a regra nunca entrar no cálculo: a tela mostra e pede geral ou específica
		atividades: { tipo: c.APLIC_CNAE, itens: itensCnae },
		textos: tx,
	};
}

/** Candidatas a conflito: mesmas condições principais, sem a própria. */
function candidatas(tr, colunas, codigo) {
	const filtro = regras.CHAVE_CONFLITO.map((k) => `\`${k}\` = :${k}`).join(' AND ');
	return b.consultar(`SELECT CODIGO AS codigo, DESCRICAO AS descricao FROM ${PUB()}.regras_contribprev WHERE ${filtro} AND CODIGO <> :codigo ORDER BY CODIGO`,
		{ ...Object.fromEntries(regras.CHAVE_CONFLITO.map((k) => [k, colunas[k]])), codigo: Number(codigo) || 0 }, tr);
}

/** Código da regra nova (a regra não é gravada em documentos; o FOR UPDATE no MAX enfileira duas inclusões ao mesmo tempo). */
async function proximoCodigo(tr) {
	const [r] = await b.consultar(`SELECT COALESCE(MAX(CODIGO), 0) AS maior FROM ${PUB()}.regras_contribprev FOR UPDATE`, {}, tr);
	return (Number(r.maior) || 0) + 1;
}

module.exports = { LIMITE_LISTA, condicoes, listar, textos, nomes, buscar, bruta, ler, candidatas, proximoCodigo, fonteDaLista, FONTES };
