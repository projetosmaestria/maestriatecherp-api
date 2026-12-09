const b = require('../../financeiro/baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const t = require('./tabelas');
const regras = require('./regras');
const cat = require('./catalogo');

/*
 * Leituras dos lotes de pedidos de venda: estrutura do banco, listagem (com a quantidade de pedidos, o total e o peso
 * de cada lote numa consulta só: cad_orca.LOTE_PED não tem índice em boa parte dos bancos e o desktop fazia uma soma por
 * linha), o lote completo (pedidos com a confirmação e os itens), a busca de pedidos para formar o lote e os dados do
 * relatório.
 */

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000;
const LIMITE_BUSCA_PEDIDOS = 2000;
const PUB = () => b.PUB();
const PRI = () => b.PRI();
const semCrase = (banco) => String(banco).replace(/`/g, '');
const escaparLike = (p) => `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
const dataIso = (v) => {
	if (!v) return '';
	if (v instanceof Date && Number.isNaN(v.getTime())) return ''; // 0000-00-00 do MySQL
	const s = v instanceof Date ? v.toISOString() : String(v);
	return s.startsWith('0000') || s.startsWith('1899') ? '' : s.slice(0, 19).replace('T', ' ');
};
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

const cacheEstrutura = bancoEmpresa.porEmpresa(() => ({ promessa: null }));
async function lerEstrutura(tr) {
	const linhas = await b.consultar(`SELECT TABLE_NAME AS tabela, COLUMN_NAME AS coluna FROM information_schema.COLUMNS
		WHERE TABLE_SCHEMA = :pri AND (TABLE_NAME IN ('lotes_ped', 'confirmacao_lote_pedido', 'lote_separacao_volumes', 'amz_endereco_lotes_ped')
			OR (TABLE_NAME = 'importacao_planilha_servicos' AND COLUMN_NAME = 'ID_LOTE_PED'))`, { pri: semCrase(PRI()) }, tr);
	const de = (tabela) => new Set(linhas.filter((l) => l.tabela === tabela).map((l) => l.coluna));
	const lote = de('lotes_ped');
	if (!lote.size) throw regras.erro(422, 'Este banco ainda não tem os lotes de pedidos. Atualize o MaestriaTech desktop e abra a tela de novo.');
	// Regiões e sub-regiões (banco público): bancos antigos não têm as tabelas
	const regiao = await b.consultar(`SELECT COUNT(DISTINCT TABLE_NAME) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = :pub
		AND TABLE_NAME IN ('regioes', 'subregioes', 'clientes_subregiao')`, { pub: semCrase(PUB()) }, tr);
	return {
		colunas: lote, filtros: lote.has('FILTRO_ORCAPED'), confirmacao: de('confirmacao_lote_pedido').size > 0,
		volumes: de('lote_separacao_volumes').size > 0, wms: de('amz_endereco_lotes_ped').size > 0, planilha: de('importacao_planilha_servicos').size > 0,
		regioes: Number(regiao[0].n) === 3, subregioes: lote.has('FILTRO_SUBREGIOES'),
	};
}
/** Estrutura do banco (lida uma vez por empresa): { colunas, filtros, confirmacao, volumes, wms, planilha, regioes, subregioes }. */
function estrutura(tr = null) {
	const cache = cacheEstrutura();
	if (!cache.promessa) cache.promessa = lerEstrutura(tr).catch((e) => { cache.promessa = null; throw e; });
	return cache.promessa;
}

const DE_LOTES = () => `${PRI()}.lotes_ped l
	LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = l.ENTREGADOR
	LEFT JOIN ${PUB()}.cad_vend m ON m.CODIGO = l.MOTORISTA AND l.MOTORISTA > 0
	LEFT JOIN ${PUB()}.cad_vend r ON r.CODIGO = l.RESPONSAVEL AND l.RESPONSAVEL > 0`;

/*
 * Região do pedido: a sub-região do cliente (clientes_subregiao; quando o cliente está em mais de uma, a de menor
 * PRIOR, como a ordem do cadastro do desktop) e a região dessa sub-região. A mesma regra vale para agrupar, filtrar e
 * mostrar, para o pedido aparecer sempre no mesmo lugar.
 */
const SUBREGIAO_CLIENTE = (a = 'O') => `(SELECT cs.SUBREGIAO FROM ${PUB()}.clientes_subregiao cs WHERE cs.CLIENTE = ${a}.CLIENTE ORDER BY cs.PRIOR, cs.CODIGO LIMIT 1)`;
const REGIAO_CLIENTE = (a = 'O') => `(SELECT sr.REGIAO FROM ${PUB()}.subregioes sr WHERE sr.CODIGO = ${SUBREGIAO_CLIENTE(a)})`;

/** Regiões e sub-regiões cadastradas: { regioes: Map código → nome, subregioes: Map código → { nome, regiao } }. */
async function mapaRegioes(tr = null) {
	const e = await estrutura(tr);
	const mapa = { regioes: new Map(), subregioes: new Map() };
	if (!e.regioes) return mapa;
	const [regs, subs] = await Promise.all([
		b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome FROM ${PUB()}.regioes`, {}, tr),
		b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome, REGIAO AS regiao FROM ${PUB()}.subregioes`, {}, tr),
	]);
	regs.forEach((r) => mapa.regioes.set(Number(r.codigo), r.nome || ''));
	subs.forEach((r) => mapa.subregioes.set(Number(r.codigo), { nome: r.nome || '', regiao: Number(r.regiao) || 0 }));
	return mapa;
}
const nomeRegiao = (mapa, c) => (c ? `${c} - ${mapa.regioes.get(c) ?? '(não encontrada)'}` : '');
const nomeSubregiao = (mapa, c) => (c ? `${c} - ${(mapa.subregioes.get(c) || {}).nome ?? '(não encontrada)'}` : '');

/**
 * Filtro de região com que o lote foi formado. O desktop grava um código só (FILTRO_REGIAO ou FILTRO_SUBREGIAO); a
 * lista das sub-regiões escolhidas no SAX Web fica em FILTRO_SUBREGIOES. Se o desktop alterou o lote depois, a lista
 * deixa de bater com o código dele e vale o do desktop.
 * Devolve { regiao, subregioes: [códigos], texto }.
 */
function filtroRegiao(l, mapa) {
	const lista = String(l.FILTRO_SUBREGIOES || '').split(',').map((x) => Number(x) || 0).filter((x) => x > 0);
	const sub = Number(l.FILTRO_SUBREGIAO) || 0;
	let regiao = Number(l.FILTRO_REGIAO) || 0;
	let subregioes = [];
	if (sub) {
		subregioes = [sub];
		regiao = (mapa.subregioes.get(sub) || {}).regiao || 0;
	} else if (regiao) {
		subregioes = lista.length > 1 && lista.every((c) => (mapa.subregioes.get(c) || {}).regiao === regiao) ? lista : [];
	} else if (lista.length > 1) {
		subregioes = lista; // sub-regiões de regiões diferentes, sem região escolhida
	}
	const partes = [regiao && `região ${nomeRegiao(mapa, regiao)}`, subregioes.length && `${subregioes.length > 1 ? 'sub-regiões' : 'sub-região'} ${subregioes.map((c) => nomeSubregiao(mapa, c)).join(', ')}`];
	return { regiao, subregioes, texto: partes.filter(Boolean).join(': ') };
}

/** Regiões e sub-regiões dos pedidos de cada lote: Map lote → { regioes: [nomes], subregioes: [nomes] }. */
async function regioesDos(codigos, tr = null) {
	const mapa = new Map();
	const e = await estrutura(tr);
	if (!codigos.length || !e.regioes) return mapa;
	const [nomes, linhas] = await Promise.all([mapaRegioes(tr),
		b.consultar(`SELECT DISTINCT LOTE_PED AS lote, ${SUBREGIAO_CLIENTE('O')} AS sub FROM ${PRI()}.cad_orca O WHERE O.LOTE_PED IN (:codigos)`, { codigos }, tr)]);
	for (const l of linhas) {
		const sub = Number(l.sub) || 0;
		if (!sub) continue;
		const s = nomes.subregioes.get(sub) || { nome: '', regiao: 0 };
		const item = mapa.get(Number(l.lote)) || { regioes: new Set(), subregioes: new Set() };
		if (s.regiao) item.regioes.add(nomes.regioes.get(s.regiao) || String(s.regiao));
		item.subregioes.add(s.nome || String(sub));
		mapa.set(Number(l.lote), item);
	}
	const ordenar = (set) => [...set].sort((x, y) => x.localeCompare(y, 'pt-BR'));
	for (const [k, v] of mapa) mapa.set(k, { regioes: ordenar(v.regioes), subregioes: ordenar(v.subregioes) });
	return mapa;
}

/* Busca como a do desktop (código, descrição, entregador, marca, modelo e placa do veículo) e as situações marcadas. */
function condicoes(q, e = {}) {
	const where = ['l.CODIGO <> 0'];
	const repl = {};
	const situacoes = String(q.situacoes || '').split(',').map((s) => s.trim().toUpperCase()).filter((s) => t.SITUACOES[s]);
	if (situacoes.length) { where.push('l.SITUACAO IN (:situacoes)'); repl.situacoes = situacoes; }
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10).forEach((p, i) => {
		repl[`t${i}`] = escaparLike(p);
		const ou = ['l.DESCRICAO', 'f.RAZAO_SOCIAL', 'f.NOME_FANTASIA', 'l.MARCA_VEIC', 'l.MODELO_VEIC', 'l.PLACA_VEIC', 'm.NOME', 'r.NOME'].map((c) => `${c} LIKE :t${i}`);
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`l.CODIGO = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	if (q.avancado) {
		const compilado = compilar(q.avancado, cat.campos(), { permitido: (chave, c) => cat.disponivel(c, e) });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => db_financeiro.escape(v)));
	}
	return { where: where.join(' AND '), repl };
}

function ordem(q) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		const ords = cat.ORDENACOES();
		if (pedida && ords[pedida.campo]) return `${ords[pedida.campo].map((c) => `${c} ${direcao}`).join(', ')}, l.CODIGO ${direcao}`;
	} catch (e) { /* ordem inválida: a do desktop */ }
	return 'l.CODIGO DESC'; // como o desktop: os mais novos primeiro
}

const nome = (codigo, texto) => (Number(codigo) ? `${codigo} - ${texto || '(não encontrado)'}` : '');
const veiculo = (l) => [l.TIPO_VEIC, [l.MARCA_VEIC, l.MODELO_VEIC].filter((x) => String(x || '').trim()).join(' '), l.PLACA_VEIC].map((x) => String(x || '').trim()).filter(Boolean).join(' · ');

/** Quantidade de pedidos, total (devolução subtrai, como o desktop) e peso de cada lote: Map código → { qtd, total, peso }. */
async function totaisDos(codigos, tr = null) {
	const mapa = new Map();
	if (!codigos.length) return mapa;
	const linhas = await b.consultar(`SELECT LOTE_PED AS lote, COUNT(*) AS qtd, SUM(TOTAL_GERAL * IF(TIPO = '5', -1, 1)) AS total, SUM(PESO_LIQUIDO) AS peso
		FROM ${PRI()}.cad_orca WHERE LOTE_PED IN (:codigos) GROUP BY LOTE_PED`, { codigos }, tr);
	for (const l of linhas) mapa.set(Number(l.lote), { qtd: Number(l.qtd), total: r2(l.total), peso: r2(l.peso) });
	return mapa;
}

/** Linha do lote no formato da grid e da prévia. */
function resumo(l, tot = { qtd: 0, total: 0, peso: 0 }, reg = { regioes: [], subregioes: [] }, filtro = { texto: '' }) {
	return {
		codigo: Number(l.CODIGO), descricao: l.DESCRICAO || '', situacao: l.SITUACAO, texto_situacao: t.SITUACOES[l.SITUACAO] || l.SITUACAO,
		cadastro: dataIso(l.CADASTRO), fechamento: dataIso(l.FECHAMENTO),
		texto_entregador: nome(l.ENTREGADOR, l.nome_entregador), texto_motorista: nome(l.MOTORISTA, l.nome_motorista), texto_responsavel: nome(l.RESPONSAVEL, l.nome_responsavel),
		texto_veiculo: veiculo(l), qtd_pedidos: tot.qtd, total: tot.total, peso: tot.peso,
		texto_regioes: reg.regioes.join(', '), texto_subregioes: reg.subregioes.join(', '), texto_filtro_regiao: filtro.texto,
		acoes: Object.keys(t.ACOES).filter((a) => regras.permite(a, l.SITUACAO)),
	};
}

const SELECAO_LOTE = `l.*, COALESCE(NULLIF(TRIM(f.RAZAO_SOCIAL), ''), TRIM(f.NOME_FANTASIA)) AS nome_entregador, TRIM(m.NOME) AS nome_motorista, TRIM(r.NOME) AS nome_responsavel`;

/** Listagem: { total, data }. */
async function listar(q) {
	const e = await estrutura();
	const cond = condicoes(q, e);
	const [contagem] = await b.consultar(`SELECT COUNT(*) AS total FROM ${DE_LOTES()} WHERE ${cond.where}`, cond.repl);
	const total = Number(contagem.total);
	if (q.somente_total === '1') return { total };
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_LISTA) : LIMITE_EXPORTACAO;
	const linhas = await b.consultar(`SELECT ${SELECAO_LOTE} FROM ${DE_LOTES()} WHERE ${cond.where} ORDER BY ${ordem(q)}
		LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.repl);
	const codigos = linhas.map((l) => Number(l.CODIGO));
	const [totais, regioes, mapa] = await Promise.all([totaisDos(codigos), regioesDos(codigos), mapaRegioes()]);
	return { total, data: linhas.map((l) => resumo(l, totais.get(Number(l.CODIGO)), regioes.get(Number(l.CODIGO)), filtroRegiao(l, mapa))) };
}

/** Lote gravado (linha de lotes_ped). `travar` = FOR UPDATE. null se não existe. */
async function bruta(codigo, tr = null, { travar = false } = {}) {
	const [l] = await b.consultar(`SELECT * FROM ${PRI()}.lotes_ped WHERE CODIGO = :c ${travar ? 'FOR UPDATE' : ''}`, { c: Number(codigo) || 0 }, tr);
	return l || null;
}

/** Última nota de cada pedido (uma consulta para a página toda): Map pedido → { nota, data_nota }. */
async function notasDos(pedidos, tr = null) {
	if (!pedidos.length) return new Map();
	const linhas = await b.consultar(`SELECT PEDIDO AS pedido, NUMERO_NF AS nota, DATA_EMISSAO AS data FROM ${PRI()}.cad_nf WHERE PEDIDO IN (:pedidos) ORDER BY PEDIDO, DATA_EMISSAO, CODIGO`, { pedidos }, tr);
	return new Map(linhas.map((l) => [Number(l.pedido), { nota: l.nota, data_nota: l.data }]));
}
/** Linhas de cad_orca no formato da tela, com a última nota de cada uma e a região e sub-região do cliente. */
async function comNotas(linhas, tr = null) {
	const [notas, mapa] = await Promise.all([notasDos(linhas.map((l) => Number(l.CODIGO)), tr), mapaRegioes(tr)]);
	return linhas.map((l) => {
		const p = pedidoDe({ ...l, ...(notas.get(Number(l.CODIGO)) || {}) });
		const s = mapa.subregioes.get(p.subregiao);
		p.regiao = s ? s.regiao : 0;
		p.texto_subregiao = p.subregiao ? (s ? s.nome : `${p.subregiao} (não encontrada)`) : '';
		p.texto_regiao = p.regiao ? (mapa.regioes.get(p.regiao) ?? `${p.regiao} (não encontrada)`) : '';
		return p;
	});
}

/** Pedido no formato da tela. */
const pedidoDe = (o) => ({
	codigo: Number(o.CODIGO), filial: Number(o.FILIAL) || 0, tipo: String(o.TIPO || ''), situacao: o.SITUACAO, texto_situacao: t.SITUACOES_PEDIDO[o.SITUACAO] || o.SITUACAO,
	data: dataIso(o.SITUACAO === 'EA' ? o.DATA_CADASTRO : o.DATA_PEDIDO).slice(0, 10), cliente: nome(o.CLIENTE, o.nome_cliente), uf: o.ESTADO || '',
	vendedor: Number(o.VENDEDOR) || 0, setor: Number(o.SETOR) || 0, total_produtos: r2(o.tot_prod), total_servicos: r2(o.tot_serv), total: r2(o.TOTAL_GERAL),
	peso: r2(o.PESO_LIQUIDO), pronta_entrega: o.PRONTA_ENTREGA === 'S', destacado: o.DESTACAR === 'S', transportadora: nome(o.TRANSPORTADORA, o.nome_transportadora),
	nota: o.nota ? String(o.nota) : '', data_nota: dataIso(o.data_nota).slice(0, 10), lote: Number(o.LOTE_PED) || 0,
	subregiao: Number(o.subregiao_cliente) || 0,
});
const SELECAO_PEDIDO = (a = 'O', e = {}) => `${e.regioes ? `${SUBREGIAO_CLIENTE(a)} AS subregiao_cliente, ` : ''}${a}.CODIGO, ${a}.FILIAL, ${a}.TIPO, ${a}.SITUACAO, ${a}.DATA_CADASTRO, ${a}.DATA_PEDIDO, ${a}.CLIENTE, ${a}.VENDEDOR, ${a}.SETOR,
	${a}.TOTAL_GERAL, (${a}.TOTAL_PRODUTOS - ${a}.DESC_PROD) AS tot_prod, (${a}.TOTAL_SERVICOS - ${a}.DESC_SERV) AS tot_serv, ${a}.PESO_LIQUIDO, ${a}.PRONTA_ENTREGA,
	${a}.DESTACAR, ${a}.TRANSPORTADORA, ${a}.LOTE_PED, TRIM(C.NOME) AS nome_cliente, C.ESTADO, TRIM(F.RAZAO_SOCIAL) AS nome_transportadora`;
const JUNCOES_PEDIDO = (a = 'O') => `LEFT JOIN ${PUB()}.cad_clie C ON C.CODIGO = ${a}.CLIENTE LEFT JOIN ${PUB()}.cad_forn F ON F.CODIGO = ${a}.TRANSPORTADORA AND ${a}.TRANSPORTADORA > 0`;

/** Itens (produtos e serviços) dos pedidos do lote, como a grade de detalhes do desktop: Map pedido → [itens]. */
async function itensDos(pedidos, tr = null) {
	const mapa = new Map(pedidos.map((p) => [p, []]));
	if (!pedidos.length) return mapa;
	const prod = await b.consultar(`SELECT PO.ORCAMENTO AS pedido, 'P' AS tipo, PO.SEQUENCIA AS sequencia, PO.PRODUTO AS codigo, PO.UNIDADE AS unidade, PO.QUANTIDADE AS quantidade,
			PO.QTDE_SEPARADA AS separada, TRIM(CP.DESCRICAO) AS descricao
		FROM ${PRI()}.pro_orca PO LEFT JOIN ${PUB()}.cad_prod CP ON CP.CODIGO = PO.PRODUTO WHERE PO.ORCAMENTO IN (:pedidos) AND PO.PRODUTO > 0 ORDER BY PO.ORCAMENTO, PO.SEQUENCIA`, { pedidos }, tr);
	const serv = await b.consultar(`SELECT SE.ORCAMENTO AS pedido, 'S' AS tipo, SE.SEQUENCIA AS sequencia, SE.SERVICO AS codigo, 'UND' AS unidade, SE.QUANTIDADE AS quantidade,
			SE.QUANTIDADE AS separada, TRIM(S.APLICACAO) AS descricao
		FROM ${PRI()}.ser_orca SE LEFT JOIN ${PUB()}.cad_serv S ON S.CODIGO = SE.SERVICO WHERE SE.ORCAMENTO IN (:pedidos) AND SE.SERVICO > 0 ORDER BY SE.ORCAMENTO, SE.SEQUENCIA`, { pedidos }, tr);
	for (const i of [...prod, ...serv]) {
		(mapa.get(Number(i.pedido)) || []).push({
			tipo: i.tipo, sequencia: Number(i.sequencia), codigo: Number(i.codigo), unidade: i.unidade || '', quantidade: Number(i.quantidade) || 0,
			separada: Number(i.separada) || 0, descricao: i.descricao || '',
		});
	}
	return mapa;
}

/** Confirmação de cada pedido do lote: Map pedido → { confirmado, data, descricao, usuario }. */
async function confirmacoesDo(codigo, tr = null) {
	const e = await estrutura(tr);
	if (!e.confirmacao) return new Map();
	const linhas = await b.consultar(`SELECT c.PEDIDO_ID AS pedido, c.STATUS AS status, c.DATA AS data, c.DESCRICAO AS descricao, c.USUARIO_ID AS usuario, TRIM(v.NOME) AS nome_usuario
		FROM ${PRI()}.confirmacao_lote_pedido c LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = c.USUARIO_ID WHERE c.LOTE_PEDIDO_ID = :codigo ORDER BY c.ID`, { codigo }, tr);
	return new Map(linhas.map((l) => [Number(l.pedido), {
		confirmado: l.status === 'CONFIRMADO', data: l.status === 'CONFIRMADO' ? dataIso(l.data) : '', descricao: l.descricao || '', usuario: nome(l.usuario, l.nome_usuario),
	}]));
}

/** Lote completo no formato da tela (o mesmo que o POST/PUT recebe), com os pedidos, a confirmação e os itens. */
async function ler(codigo, tr = null, { itens = true } = {}) {
	const e = await estrutura(tr);
	const [l] = await b.consultar(`SELECT ${SELECAO_LOTE} FROM ${DE_LOTES()} WHERE l.CODIGO = :c`, { c: Number(codigo) || 0 }, tr);
	if (!l) return null;
	const pedidos = await comNotas(await b.consultar(`SELECT ${SELECAO_PEDIDO('O', e)} FROM ${PRI()}.cad_orca O ${JUNCOES_PEDIDO('O')} WHERE O.LOTE_PED = :c ORDER BY O.CODIGO`, { c: l.CODIGO }, tr), tr);
	const conf = await confirmacoesDo(Number(l.CODIGO), tr);
	const itensMapa = itens ? await itensDos(pedidos.map((p) => p.codigo), tr) : new Map();
	const tot = { qtd: pedidos.length, total: r2(pedidos.reduce((s, p) => s + (p.tipo === '5' ? -p.total : p.total), 0)), peso: r2(pedidos.reduce((s, p) => s + p.peso, 0)) };
	const mapa = await mapaRegioes(tr);
	const filtro = filtroRegiao(l, mapa);
	const reg = { regioes: [...new Set(pedidos.map((p) => p.texto_regiao).filter(Boolean))].sort(), subregioes: [...new Set(pedidos.map((p) => p.texto_subregiao).filter(Boolean))].sort() };
	return {
		...resumo(l, tot, reg, filtro),
		entregador: Number(l.ENTREGADOR) || 0, motorista: Number(l.MOTORISTA) || 0, responsavel: Number(l.RESPONSAVEL) || 0,
		nomes: { entregador: l.nome_entregador || '', motorista: l.nome_motorista || '', responsavel: l.nome_responsavel || '' },
		veiculo: { tipo: l.TIPO_VEIC || '', marca: l.MARCA_VEIC || '', modelo: l.MODELO_VEIC || '', placa: l.PLACA_VEIC || '' },
		filtros: e.filtros ? {
			documentos: l.FILTRO_ORCAPED === 'O' ? 'O' : 'P', vendedor: Number(l.FILTRO_VENDEDOR) || 0, setor: Number(l.FILTRO_SETOR) || 0,
			regiao: filtro.regiao, subregioes: filtro.subregioes.map((c) => ({ codigo: c, nome: (mapa.subregioes.get(c) || {}).nome || '(não encontrada)' })),
			texto_regiao: filtro.regiao ? nomeRegiao(mapa, filtro.regiao) : '', texto: filtro.texto,
		} : { documentos: 'P', vendedor: 0, setor: 0, regiao: 0, subregioes: [], texto_regiao: '', texto: '' },
		pedidos: pedidos.map((p) => ({ ...p, confirmacao: conf.get(p.codigo) || { confirmado: false, data: '', descricao: '', usuario: '' }, itens: itensMapa.get(p.codigo) || [] })),
		confirmados: pedidos.filter((p) => (conf.get(p.codigo) || {}).confirmado).length,
		separacao: pedidos.some((p) => (itensMapa.get(p.codigo) || []).some((i) => i.tipo === 'P' && i.separada > 0)),
	};
}

/**
 * Pedidos para formar o lote, com os filtros do desktop (TCad_LotePedVenda.ExibirDados): orçamentos em aberto ou pedidos
 * (vendas e orçamentos, TIPO 1 e 2) sem lote e aprovados (mais em aberto, faturados parcial e integral quando marcados),
 * e os que já estão no lote. Devolve { total, limite, data }.
 */
async function pedidosDisponiveis(q) {
	const f = regras.filtrosPedidos(q);
	const e = await estrutura();
	const where = ["O.TIPO IN ('1', '2')", f.documentos === 'O' ? "O.SITUACAO = 'EA'" : "O.SITUACAO <> 'EA'"];
	const repl = { situacoes: ['AI', 'AP', ...f.situacoes] };
	const livres = ['(O.LOTE_PED <= 0 OR O.LOTE_PED IS NULL)', 'O.SITUACAO IN (:situacoes)'];
	if (f.pronta_entrega) livres.push("O.PRONTA_ENTREGA = 'S'");
	if (f.destacados) livres.push("O.DESTACAR = 'S'");
	where.push(f.lote ? `((${livres.join(' AND ')}) OR O.LOTE_PED = :lote)` : `(${livres.join(' AND ')})`);
	if (f.lote) repl.lote = f.lote;
	if (f.cadastro_de) { where.push('O.DATA_CADASTRO >= :cadastro_de'); repl.cadastro_de = f.cadastro_de; }
	if (f.cadastro_ate) { where.push('O.DATA_CADASTRO <= :cadastro_ate'); repl.cadastro_ate = f.cadastro_ate; }
	if (f.faturamento_de || f.faturamento_ate) {
		const nf = [];
		if (f.faturamento_de) { nf.push('n.DATA_EMISSAO >= :faturamento_de'); repl.faturamento_de = f.faturamento_de; }
		if (f.faturamento_ate) { nf.push('n.DATA_EMISSAO <= :faturamento_ate'); repl.faturamento_ate = f.faturamento_ate; }
		where.push(`EXISTS (SELECT 1 FROM ${PRI()}.cad_nf n WHERE n.PEDIDO = O.CODIGO AND ${nf.join(' AND ')})`);
	}
	if (f.vendedor) { where.push('O.VENDEDOR = :vendedor'); repl.vendedor = f.vendedor; }
	if (f.setor) { where.push('O.SETOR = :setor'); repl.setor = f.setor; }
	// Região e sub-regiões: pela sub-região do cliente (SUBREGIAO_CLIENTE), a mesma usada para agrupar a lista
	if (e.regioes && f.subregioes.length) {
		where.push(`${SUBREGIAO_CLIENTE('O')} IN (:subregioes)`);
		repl.subregioes = f.subregioes;
	} else if (e.regioes && f.regiao) {
		where.push(`${REGIAO_CLIENTE('O')} = :regiao`);
		repl.regiao = f.regiao;
	}
	if (f.uf) { where.push('C.ESTADO = :uf'); repl.uf = f.uf; }
	f.texto.split(/\s+/).filter(Boolean).slice(0, 6).forEach((p, i) => {
		repl[`t${i}`] = escaparLike(p);
		const ou = [`C.NOME LIKE :t${i}`, `F.RAZAO_SOCIAL LIKE :t${i}`];
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`O.CODIGO = :n${i}`, `O.CLIENTE = :n${i}`, `O.TRANSPORTADORA = :n${i}`, `O.FILIAL = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	const sql = `FROM ${PRI()}.cad_orca O ${JUNCOES_PEDIDO('O')} WHERE ${where.join(' AND ')}`;
	const [n] = await b.consultar(`SELECT COUNT(*) AS n ${sql}`, repl);
	// Como o desktop: por data e cliente (os do lote primeiro)
	const linhas = await b.consultar(`SELECT ${SELECAO_PEDIDO('O', e)} ${sql} ORDER BY (O.LOTE_PED = ${f.lote || -1}) DESC, IF(O.SITUACAO = 'EA', O.DATA_CADASTRO, O.DATA_PEDIDO), C.NOME, O.CODIGO
		LIMIT ${LIMITE_BUSCA_PEDIDOS}`, repl);
	return { total: Number(n.n), limite: LIMITE_BUSCA_PEDIDOS, data: await comNotas(linhas) };
}

/**
 * Dados do relatório do lote (TRel_LotePedVenda): por pedido, por produto ou por serviço. `quantidade` = 'pedida' ou
 * 'separada' (a dos produtos). Devolve { lote, linhas }.
 */
async function relatorio(codigo, { por = 'pedido', quantidade = 'pedida' } = {}) {
	const lote = await ler(codigo, null, { itens: por === 'pedido' });
	if (!lote) return null;
	const qtd = quantidade === 'separada' ? 'PO.QTDE_SEPARADA' : 'PO.QUANTIDADE';
	if (por === 'produto') {
		const linhas = await b.consultar(`SELECT PO.PRODUTO AS codigo, TRIM(P.NUM_FABRICANTE) AS fabricante, TRIM(P.DESCRICAO) AS descricao, PO.UNIDADE AS unidade,
				SUM(${qtd}) AS quantidade, SUM((${qtd} * PO.UNITARIO) - IF(PO.QUANTIDADE > 0, (PO.DESCONTO / PO.QUANTIDADE) * ${qtd}, 0)) AS total,
				SUM(${qtd} * (P.PESO * IF(PO.FATOR_QTDE > 0, PO.FATOR_QTDE, 1))) AS peso
			FROM ${PRI()}.pro_orca PO JOIN ${PRI()}.cad_orca O ON O.CODIGO = PO.ORCAMENTO LEFT JOIN ${PUB()}.cad_prod P ON P.CODIGO = PO.PRODUTO
			WHERE O.LOTE_PED = :c AND PO.APROVADO IN ('A', 'C', 'G', 'P', 'D') GROUP BY PO.PRODUTO, PO.ITEM_UNID ORDER BY P.DESCRICAO`, { c: lote.codigo });
		return { lote, linhas: linhas.map((x) => ({ ...x, codigo: Number(x.codigo), quantidade: Number(x.quantidade) || 0, total: r2(x.total), peso: r2(x.peso) })) };
	}
	if (por === 'servico') {
		const linhas = await b.consultar(`SELECT SE.SERVICO AS codigo, TRIM(S.APLICACAO) AS descricao, SUM(SE.QUANTIDADE) AS quantidade, SUM((SE.QUANTIDADE * SE.UNITARIO) - SE.DESCONTO) AS total
			FROM ${PRI()}.ser_orca SE JOIN ${PRI()}.cad_orca O ON O.CODIGO = SE.ORCAMENTO LEFT JOIN ${PUB()}.cad_serv S ON S.CODIGO = SE.SERVICO
			WHERE O.LOTE_PED = :c AND SE.SERVICO > 0 AND SE.APROVADO IN ('A', 'C', 'G', 'P', 'D') GROUP BY SE.SERVICO ORDER BY S.APLICACAO`, { c: lote.codigo });
		return { lote, linhas: linhas.map((x) => ({ ...x, codigo: Number(x.codigo), quantidade: Number(x.quantidade) || 0, total: r2(x.total) })) };
	}
	// Por pedido: agrupados por região e sub-região (sem região por último), como a tela de formar o lote
	const chave = (x) => [x ? 0 : 1, x || ''];
	const comparar = (x, y) => {
		for (const [ka, kb] of [[chave(x.texto_regiao), chave(y.texto_regiao)], [chave(x.texto_subregiao), chave(y.texto_subregiao)]]) {
			if (ka[0] !== kb[0]) return ka[0] - kb[0];
			const c = ka[1].localeCompare(kb[1], 'pt-BR');
			if (c) return c;
		}
		return x.codigo - y.codigo;
	};
	return { lote, linhas: [...lote.pedidos].sort(comparar) };
}

module.exports = { LIMITE_LISTA, SUBREGIAO_CLIENTE, REGIAO_CLIENTE, estrutura, mapaRegioes, filtroRegiao, condicoes, listar, bruta, ler, totaisDos, pedidosDisponiveis, confirmacoesDo, relatorio, pedidoDe };
