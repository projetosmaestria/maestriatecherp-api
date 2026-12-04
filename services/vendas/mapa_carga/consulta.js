const b = require('../../financeiro/baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const t = require('./tabelas');
const regras = require('./regras');
const cat = require('./catalogo');

/*
 * Leituras dos mapas de carga: estrutura do banco, parâmetros, listagem (com a quantidade de pedidos, o total e o peso
 * de cada mapa numa consulta só; o desktop fazia uma soma por linha), o mapa completo, a busca de pedidos para formar o
 * mapa, os veículos da transportadora, os dados da impressão (Detalhado/Simples) e do relatório de mapas.
 *
 * Região e sub-região do cliente: a primeira ligação em clientes_subregiao (o desktop juntava todas e repetia o pedido
 * quando o cliente estava em mais de uma sub-região).
 */

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000;
const LIMITE_BUSCA_PEDIDOS = 2000;
const LIMITE_RELATORIO = 20000;
const PUB = () => b.PUB();
const PRI = () => b.PRI();
const semCrase = (banco) => String(banco).replace(/`/g, '');
const escaparLike = (p) => `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
const dataIso = (v) => {
	if (!v) return '';
	if (v instanceof Date && Number.isNaN(v.getTime())) return ''; // 0000-00-00 do MySQL
	const s = v instanceof Date ? v.toISOString() : String(v); // o driver devolve a data gravada (hora local do desktop) como UTC
	return s.startsWith('0000') || s.startsWith('1899') ? '' : s.slice(0, 19).replace('T', ' ');
};
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const nome = (codigo, texto) => (Number(codigo) ? `${codigo} - ${String(texto || '').trim() || '(não encontrado)'}` : '');

/* ---------- estrutura e parâmetros ---------- */

const cacheEstrutura = bancoEmpresa.porEmpresa(() => ({ promessa: null }));
async function lerEstrutura(tr) {
	const linhas = await b.consultar(`SELECT TABLE_NAME AS tabela, COLUMN_NAME AS coluna FROM information_schema.COLUMNS
		WHERE TABLE_SCHEMA = :pri AND (TABLE_NAME IN ('mapa_carga', 'pedido_mapa_carga')
			OR (TABLE_NAME = 'parametros' AND COLUMN_NAME IN ('SEPARAR_CAIXAS_EXPEDICAO', 'CALCULAR_PESO_CARACTERISTICA', 'CALCULAR_VOLUME_CARACTERISTICA')))`,
	{ pri: semCrase(PRI()) }, tr);
	const de = (tabela) => new Set(linhas.filter((l) => l.tabela === tabela).map((l) => l.coluna));
	const mapa = de('mapa_carga');
	if (!mapa.size) throw regras.erro(422, 'Este banco ainda não tem os mapas de carga. Atualize o MaestriaTech desktop e abra a tela de novo.');
	return { colunas: mapa, sequencia: de('pedido_mapa_carga').has('SEQUENCIA'), parametros: [...de('parametros')] };
}
/** Estrutura do banco (lida uma vez por empresa): { colunas, sequencia, parametros }. */
function estrutura(tr = null) {
	const cache = cacheEstrutura();
	if (!cache.promessa) cache.promessa = lerEstrutura(tr).catch((e) => { cache.promessa = null; throw e; });
	return cache.promessa;
}

/**
 * Parâmetros do SAX que mudam a tela (lidos a cada uso): separar caixas antes de entregar e usar as características de
 * peso e de volume. { separar_caixas, caracteristica_peso, caracteristica_volume }
 */
async function parametros(tr = null) {
	const e = await estrutura(tr);
	const vazio = { separar_caixas: false, caracteristica_peso: false, caracteristica_volume: false };
	if (!e.parametros.length) return vazio;
	const [p] = await b.consultar(`SELECT ${e.parametros.join(', ')} FROM ${PRI()}.parametros LIMIT 1`, {}, tr);
	if (!p) return vazio;
	return { separar_caixas: p.SEPARAR_CAIXAS_EXPEDICAO === 'S', caracteristica_peso: p.CALCULAR_PESO_CARACTERISTICA === 'S', caracteristica_volume: p.CALCULAR_VOLUME_CARACTERISTICA === 'S' };
}

/** Opções da tela: empresas, características de peso e de volume e os parâmetros. */
async function opcoes() {
	const [par, empresas, caracteristicas] = await Promise.all([
		parametros(),
		b.consultar(`SELECT FILIAL AS codigo, TRIM(NOME_REDUZ) AS nome FROM ${PRI()}.empresas ORDER BY FILIAL`),
		b.consultar(`SELECT CODIGO AS codigo, TRIM(DESCRICAO) AS descricao, TRIM(UNIDADE) AS unidade, UTILIZADA_CALCULO_PESO AS peso, UTILIZADA_CALCULO_VOLUME AS volume
			FROM ${PUB()}.caracteristicas WHERE UTILIZADA_CALCULO_PESO = 'S' OR UTILIZADA_CALCULO_VOLUME = 'S' ORDER BY CODIGO`).catch(() => []),
	]);
	const carac = (tipo) => caracteristicas.filter((c) => c[tipo] === 'S').map((c) => ({ codigo: Number(c.codigo), texto: `${c.codigo} - ${c.descricao}${c.unidade ? ` (${c.unidade})` : ''}` }));
	return {
		parametros: par, empresas: empresas.map((x) => ({ codigo: Number(x.codigo), texto: `${String(x.codigo).padStart(3, '0')} - ${x.nome || ''}` })),
		caracteristicas_peso: par.caracteristica_peso ? carac('peso') : [], caracteristicas_volume: par.caracteristica_volume ? carac('volume') : [],
	};
}

/* ---------- listagem ---------- */

const DE_MAPAS = () => `${PRI()}.mapa_carga m
	LEFT JOIN ${PUB()}.cad_vend r ON r.CODIGO = m.RESPONSAVEL AND m.RESPONSAVEL > 0
	LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = m.TRANSPORTADORA AND m.TRANSPORTADORA > 0
	LEFT JOIN ${PUB()}.cad_veic v ON v.CODIGO = m.VEICULO AND m.VEICULO > 0
	LEFT JOIN ${PUB()}.cad_vend vd ON vd.CODIGO = m.VENDEDOR AND m.VENDEDOR > 0`;
const SELECAO_MAPA = `m.*, TRIM(r.NOME) AS nome_responsavel, COALESCE(NULLIF(TRIM(f.RAZAO_SOCIAL), ''), TRIM(f.NOME_FANTASIA)) AS nome_transportadora,
	TRIM(v.PLACA) AS placa, TRIM(vd.NOME) AS nome_vendedor`;

/* Busca como a do desktop (código, responsável, transportadora e placa) e as situações marcadas. */
function condicoes(q) {
	const where = ['m.CODIGO <> 0'];
	const repl = {};
	const situacoes = String(q.situacoes || '').split(',').map((s) => s.trim().toUpperCase()).filter((s) => t.SITUACOES[s]);
	if (situacoes.length) { where.push('m.SITUACAO IN (:situacoes)'); repl.situacoes = situacoes; }
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10).forEach((p, i) => {
		repl[`t${i}`] = escaparLike(p);
		const ou = ['r.NOME', 'r.APELIDO', 'f.RAZAO_SOCIAL', 'f.NOME_FANTASIA', 'v.PLACA', "COALESCE(m.OBSERVACAO, '')"].map((c) => `${c} LIKE :t${i}`);
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`m.CODIGO = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	if (q.avancado) {
		const compilado = compilar(q.avancado, cat.campos(), { permitido: () => true });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => db_financeiro.escape(v)));
	}
	return { where: where.join(' AND '), repl };
}

function ordem(q) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		const ords = cat.ORDENACOES();
		if (pedida && ords[pedida.campo]) return `${ords[pedida.campo].map((c) => `${c} ${direcao}`).join(', ')}, m.CODIGO ${direcao}`;
	} catch (e) { /* ordem inválida: a do desktop */ }
	return 'm.CODIGO DESC'; // como o desktop: os mais novos primeiro
}

/** Quantidade de pedidos, total e peso de cada mapa (uma consulta para a página toda): Map código → { qtd, total, peso }. */
async function totaisDos(codigos, tr = null) {
	const mapa = new Map();
	if (!codigos.length) return mapa;
	const linhas = await b.consultar(`SELECT pm.MAPA AS mapa, COUNT(*) AS qtd, SUM(o.TOTAL_GERAL) AS total, SUM(o.PESO_LIQUIDO) AS peso
		FROM ${PRI()}.pedido_mapa_carga pm LEFT JOIN ${PRI()}.cad_orca o ON o.CODIGO = pm.PEDIDO WHERE pm.MAPA IN (:codigos) GROUP BY pm.MAPA`, { codigos }, tr);
	for (const l of linhas) mapa.set(Number(l.mapa), { qtd: Number(l.qtd), total: r2(l.total), peso: r2(l.peso) });
	return mapa;
}

/** Linha do mapa no formato da grid e da prévia. */
function resumo(m, tot = { qtd: 0, total: 0, peso: 0 }) {
	return {
		codigo: Number(m.CODIGO), situacao: m.SITUACAO, texto_situacao: t.SITUACOES[m.SITUACAO] || m.SITUACAO, cadastro: dataIso(m.DATA_HORA_CADASTRO),
		texto_responsavel: nome(m.RESPONSAVEL, m.nome_responsavel), texto_transportadora: nome(m.TRANSPORTADORA, m.nome_transportadora),
		texto_vendedor: nome(m.VENDEDOR, m.nome_vendedor), placa: m.placa || '', observacao: m.OBSERVACAO || '',
		qtd_pedidos: tot.qtd, total: tot.total, peso: tot.peso, acoes: Object.keys(t.ACOES).filter((a) => regras.permite(a, m.SITUACAO)),
	};
}

/** Listagem: { total, data }. */
async function listar(q) {
	await estrutura();
	const cond = condicoes(q);
	const [contagem] = await b.consultar(`SELECT COUNT(*) AS total FROM ${DE_MAPAS()} WHERE ${cond.where}`, cond.repl);
	const total = Number(contagem.total);
	if (q.somente_total === '1') return { total };
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_LISTA) : LIMITE_EXPORTACAO;
	const linhas = await b.consultar(`SELECT ${SELECAO_MAPA} FROM ${DE_MAPAS()} WHERE ${cond.where} ORDER BY ${ordem(q)}
		LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.repl);
	const totais = await totaisDos(linhas.map((l) => Number(l.CODIGO)));
	return { total, data: linhas.map((l) => resumo(l, totais.get(Number(l.CODIGO)))) };
}

/* ---------- mapa e pedidos ---------- */

/** Mapa gravado (linha de mapa_carga). `travar` = FOR UPDATE. null se não existe. */
async function bruta(codigo, tr = null, { travar = false } = {}) {
	const [m] = await b.consultar(`SELECT * FROM ${PRI()}.mapa_carga WHERE CODIGO = :c ${travar ? 'FOR UPDATE' : ''}`, { c: Number(codigo) || 0 }, tr);
	return m || null;
}

// Região e sub-região do cliente (a primeira ligação em clientes_subregiao)
const JUNCOES_REGIAO = (a = 'O') => `LEFT JOIN ${PUB()}.clientes_subregiao CS ON CS.CLIENTE = ${a}.CLIENTE
		AND CS.CODIGO = (SELECT MIN(x.CODIGO) FROM ${PUB()}.clientes_subregiao x WHERE x.CLIENTE = ${a}.CLIENTE)
	LEFT JOIN ${PUB()}.subregioes SR ON SR.CODIGO = CS.SUBREGIAO
	LEFT JOIN ${PUB()}.regioes R ON R.CODIGO = SR.REGIAO`;
const JUNCOES_PEDIDO = (a = 'O') => `LEFT JOIN ${PUB()}.cad_clie C ON C.CODIGO = ${a}.CLIENTE
	LEFT JOIN ${PRI()}.empresas E ON E.FILIAL = ${a}.FILIAL
	${JUNCOES_REGIAO(a)}`;
const SELECAO_PEDIDO = (a = 'O') => `${a}.CODIGO, ${a}.FILIAL, ${a}.TIPO, ${a}.SITUACAO, ${a}.DATA_CADASTRO, ${a}.CLIENTE, ${a}.VENDEDOR, ${a}.TRANSPORTADORA,
	${a}.TOTAL_GERAL, (${a}.TOTAL_PRODUTOS - ${a}.DESC_PROD) AS tot_prod, (${a}.TOTAL_SERVICOS - ${a}.DESC_SERV) AS tot_serv, ${a}.PESO_LIQUIDO, ${a}.QUANTIDADE,
	${a}.CARACTERISTICA_PESO, ${a}.CARACTERISTICA_VOLUME, TRIM(C.NOME) AS nome_cliente, TRIM(E.NOME_REDUZ) AS nome_empresa,
	IF(TRIM(${a}.ENDERECO_CLI) <> '', ${a}.ENDERECO_CLI, C.ENDERECO) AS endereco, IF(TRIM(${a}.ENDERECO_CLI) <> '', ${a}.NUMERO_CLI, C.NUMERO) AS numero,
	SR.REGIAO AS regiao, TRIM(R.NOME) AS nome_regiao, CS.SUBREGIAO AS subregiao, TRIM(SR.NOME) AS nome_subregiao`;
// Como o desktop: por região, sub-região, prioridade do cliente na sub-região e dos mais novos para os mais antigos
const ORDEM_REGIAO = 'SR.REGIAO, CS.SUBREGIAO, CS.PRIOR, O.DATA_CADASTRO DESC, O.CODIGO DESC';

/** Pedido no formato da tela. */
const pedidoDe = (o) => ({
	codigo: Number(o.CODIGO), filial: Number(o.FILIAL) || 0, empresa: o.FILIAL ? `${String(o.FILIAL).padStart(3, '0')} - ${o.nome_empresa || ''}` : '',
	tipo: String(o.TIPO || ''), situacao: o.SITUACAO, texto_situacao: t.SITUACOES_PEDIDO[o.SITUACAO] || o.SITUACAO || '',
	data: dataIso(o.DATA_CADASTRO).slice(0, 10), cliente: nome(o.CLIENTE, o.nome_cliente),
	endereco: [String(o.endereco || '').trim(), String(o.numero || '').trim() ? `nº ${String(o.numero).trim()}` : ''].filter(Boolean).join(', '),
	regiao: nome(o.regiao, o.nome_regiao), subregiao: nome(o.subregiao, o.nome_subregiao),
	total_produtos: r2(o.tot_prod), total_servicos: r2(o.tot_serv), total: r2(o.TOTAL_GERAL), peso: r2(o.PESO_LIQUIDO), volume: r2(o.QUANTIDADE),
	mapa: Number(o.mapa) || 0, sequencia: Number(o.sequencia) || 0,
});

/** Mapa completo no formato da tela (o mesmo que o POST/PUT recebe), com os pedidos na ordem de entrega. */
async function ler(codigo, tr = null) {
	const e = await estrutura(tr);
	const [m] = await b.consultar(`SELECT ${SELECAO_MAPA}, TRIM(v.MARCA) AS marca_veiculo, TRIM(ma.DESCRICAO) AS nome_marca, TRIM(mo.DESCRICAO) AS nome_modelo, v.ANO AS ano_veiculo,
			TRIM(cp.DESCRICAO) AS nome_carac_peso, TRIM(cv.DESCRICAO) AS nome_carac_volume
		FROM ${DE_MAPAS()}
		LEFT JOIN ${PUB()}.cad_marc ma ON ma.CODIGO = v.MARCA LEFT JOIN ${PUB()}.cad_mode mo ON mo.CODIGO = v.MODELO
		LEFT JOIN ${PUB()}.caracteristicas cp ON cp.CODIGO = m.CARACTERISTICA_PESO AND m.CARACTERISTICA_PESO > 0
		LEFT JOIN ${PUB()}.caracteristicas cv ON cv.CODIGO = m.CARACTERISTICA_VOLUME AND m.CARACTERISTICA_VOLUME > 0
		WHERE m.CODIGO = :c`, { c: Number(codigo) || 0 }, tr);
	if (!m) return null;
	const seq = e.sequencia ? 'PM.SEQUENCIA' : '0';
	const pedidos = (await b.consultar(`SELECT ${SELECAO_PEDIDO('O')}, PM.MAPA AS mapa, ${seq} AS sequencia
		FROM ${PRI()}.pedido_mapa_carga PM JOIN ${PRI()}.cad_orca O ON O.CODIGO = PM.PEDIDO ${JUNCOES_PEDIDO('O')}
		WHERE PM.MAPA = :c ORDER BY (${seq} = 0), ${seq}, ${ORDEM_REGIAO}`, { c: m.CODIGO }, tr)).map(pedidoDe);
	const tot = { qtd: pedidos.length, total: r2(pedidos.reduce((s, p) => s + p.total, 0)), peso: r2(pedidos.reduce((s, p) => s + p.peso, 0)) };
	const veiculo = Number(m.VEICULO) ? [m.placa, [m.nome_marca, m.nome_modelo].filter(Boolean).join(' '), Number(m.ano_veiculo) ? `(${m.ano_veiculo})` : ''].filter(Boolean).join(' · ') : '';
	return {
		...resumo(m, tot),
		responsavel: Number(m.RESPONSAVEL) || 0, vendedor: Number(m.VENDEDOR) || 0, transportadora: Number(m.TRANSPORTADORA) || 0, veiculo: Number(m.VEICULO) || 0,
		caracteristica_peso: Number(m.CARACTERISTICA_PESO) || 0, caracteristica_volume: Number(m.CARACTERISTICA_VOLUME) || 0,
		texto_veiculo: veiculo, texto_caracteristica_peso: nome(m.CARACTERISTICA_PESO, m.nome_carac_peso), texto_caracteristica_volume: nome(m.CARACTERISTICA_VOLUME, m.nome_carac_volume),
		separacao: m.SIT_SEPAR || 'N', volume: r2(pedidos.reduce((s, p) => s + p.volume, 0)),
		cadastro_mais_antigo: pedidos.reduce((menor, p) => (p.data && (!menor || p.data < menor) ? p.data : menor), ''),
		pedidos,
	};
}

/**
 * Pedidos para o mapa, com os filtros do desktop (TCad_MapaCarga.ExibirDados): cadastrados no período, de qualquer tipo
 * e situação, que não estão em outro mapa (os do próprio mapa entram). Devolve { total, limite, data }.
 */
async function pedidosDisponiveis(q, hoje) {
	const f = regras.filtrosPedidos(q, hoje);
	const where = ['O.DATA_CADASTRO >= :de', 'O.DATA_CADASTRO <= :ate', `NOT EXISTS (SELECT 1 FROM ${PRI()}.pedido_mapa_carga x WHERE x.PEDIDO = O.CODIGO AND x.MAPA <> :mapa)`];
	const repl = { de: f.cadastro_de, ate: f.cadastro_ate, mapa: f.mapa };
	const iguais = { filial: 'O.FILIAL', regiao: 'SR.REGIAO', subregiao: 'CS.SUBREGIAO', transportadora: 'O.TRANSPORTADORA', vendedor: 'O.VENDEDOR', caracteristica_peso: 'O.CARACTERISTICA_PESO', caracteristica_volume: 'O.CARACTERISTICA_VOLUME' };
	for (const [k, coluna] of Object.entries(iguais)) if (f[k]) { where.push(`${coluna} = :${k}`); repl[k] = f[k]; }
	f.texto.split(/\s+/).filter(Boolean).slice(0, 6).forEach((p, i) => {
		repl[`t${i}`] = escaparLike(p);
		const ou = [`C.NOME LIKE :t${i}`, `R.NOME LIKE :t${i}`, `SR.NOME LIKE :t${i}`];
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`O.CODIGO = :n${i}`, `O.CLIENTE = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	const seq = (await estrutura()).sequencia ? 'PM.SEQUENCIA' : '0';
	const sql = `FROM ${PRI()}.cad_orca O ${JUNCOES_PEDIDO('O')} LEFT JOIN ${PRI()}.pedido_mapa_carga PM ON PM.PEDIDO = O.CODIGO AND PM.MAPA = :mapa AND :mapa > 0
		WHERE ${where.join(' AND ')}`;
	const [n] = await b.consultar(`SELECT COUNT(*) AS n ${sql}`, repl);
	const linhas = await b.consultar(`SELECT ${SELECAO_PEDIDO('O')}, PM.MAPA AS mapa, ${seq} AS sequencia ${sql} ORDER BY ${ORDEM_REGIAO} LIMIT ${LIMITE_BUSCA_PEDIDOS}`, repl);
	return { total: Number(n.n), limite: LIMITE_BUSCA_PEDIDOS, filtros: f, data: linhas.map(pedidoDe) };
}

/** Veículos da transportadora (cad_veic.TRANSPORTADORA), como a consulta de veículos que o desktop abria. */
async function veiculos(transportadora) {
	const codigo = regras.inteiro(transportadora);
	if (!codigo) return [];
	const linhas = await b.consultar(`SELECT V.CODIGO AS codigo, TRIM(V.PLACA) AS placa, V.ANO AS ano, TRIM(MA.DESCRICAO) AS marca, TRIM(MO.DESCRICAO) AS modelo
		FROM ${PUB()}.cad_veic V LEFT JOIN ${PUB()}.cad_marc MA ON MA.CODIGO = V.MARCA LEFT JOIN ${PUB()}.cad_mode MO ON MO.CODIGO = V.MODELO
		WHERE V.TRANSPORTADORA = :codigo ORDER BY V.PLACA`, { codigo });
	return linhas.map((v) => ({
		codigo: Number(v.codigo), placa: v.placa || '', texto: [v.placa, [v.marca, v.modelo].filter(Boolean).join(' '), Number(v.ano) ? `(${v.ano})` : ''].filter(Boolean).join(' · '),
	}));
}

/* ---------- impressão e relatório ---------- */

/**
 * Dados da impressão do mapa (Visualizar/imprimir do desktop). Detalhado: por empresa (com subtotal de peso e volume),
 * ou na sequência de entrega, com os endereços se pedidos. Simples: por região. Devolve { mapa, opcoes, pedidos }.
 */
async function impressao(codigo, q = {}) {
	const opcoes = regras.opcoesImpressao(q);
	const mapa = await ler(codigo);
	if (!mapa) return null;
	const [f] = mapa.transportadora ? await b.consultar(`SELECT TRIM(ENDERECO) AS endereco, TRIM(NUMERO) AS numero FROM ${PUB()}.cad_forn WHERE CODIGO = :c`, { c: mapa.transportadora }) : [];
	const e = await estrutura();
	const seq = e.sequencia ? 'PM.SEQUENCIA' : '0';
	const ordemSql = opcoes.ordenar_sequencia ? `${seq}, O.CODIGO` : `${opcoes.modelo === 'detalhado' ? 'O.FILIAL, ' : ''}${ORDEM_REGIAO}`;
	const pedidos = (await b.consultar(`SELECT ${SELECAO_PEDIDO('O')}, PM.MAPA AS mapa, ${seq} AS sequencia
		FROM ${PRI()}.pedido_mapa_carga PM JOIN ${PRI()}.cad_orca O ON O.CODIGO = PM.PEDIDO ${JUNCOES_PEDIDO('O')}
		WHERE PM.MAPA = :c ORDER BY ${ordemSql}`, { c: mapa.codigo })).map(pedidoDe);
	const endereco = f ? [f.endereco, f.numero ? `nº ${f.numero}` : ''].filter(Boolean).join(', ') : '';
	return { mapa: { ...mapa, endereco_transportadora: endereco }, opcoes, pedidos };
}

/**
 * Relatório de mapas de carga (TRel_MapaCarga): os pedidos dos mapas do período, ou os produtos somados. Diferença de
 * propósito: o filtro de transportadora usa a transportadora do mapa (no desktop a consulta falhava). Devolve
 * { filtros, agrupar, linhas, limite }.
 */
async function relatorio(q = {}) {
	await estrutura();
	const f = regras.filtrosRelatorio(q);
	const where = ['PM.CODIGO <> 0'];
	const repl = {};
	if (f.filial) { where.push('O.FILIAL = :filial'); repl.filial = f.filial; }
	if (f.de) { where.push('M.DATA_HORA_CADASTRO >= :de'); repl.de = f.de; }
	if (f.ate) { where.push('M.DATA_HORA_CADASTRO < DATE_ADD(:ate, INTERVAL 1 DAY)'); repl.ate = f.ate; }
	if (f.situacao) { where.push('M.SITUACAO = :situacao'); repl.situacao = f.situacao; }
	if (f.responsavel) { where.push('M.RESPONSAVEL = :responsavel'); repl.responsavel = f.responsavel; }
	if (f.transportadora) { where.push('M.TRANSPORTADORA = :transportadora'); repl.transportadora = f.transportadora; }
	if (f.regiao) { where.push('SR.REGIAO = :regiao'); repl.regiao = f.regiao; }
	if (f.subregiao) { where.push('CS.SUBREGIAO = :subregiao'); repl.subregiao = f.subregiao; }
	const de = `FROM ${PRI()}.mapa_carga M JOIN ${PRI()}.pedido_mapa_carga PM ON PM.MAPA = M.CODIGO JOIN ${PRI()}.cad_orca O ON O.CODIGO = PM.PEDIDO ${JUNCOES_PEDIDO('O')}`;
	if (f.agrupar === 'produto') {
		const linhas = await b.consultar(`SELECT P.CODIGO AS codigo, TRIM(P.NUM_FABRICANTE) AS fabricante, TRIM(P.DESCRICAO) AS descricao, SUM(MP.QUANTIDADE) AS quantidade,
				MAX(P.PESO) AS peso, SUM(P.PESO * MP.QUANTIDADE) AS peso_total, SUM(MP.TOTAL_LIQ) AS total
			${de} JOIN ${PRI()}.pro_orca MP ON MP.ORCAMENTO = O.CODIGO LEFT JOIN ${PUB()}.cad_prod P ON P.CODIGO = MP.PRODUTO
			WHERE ${where.join(' AND ')} AND MP.PRODUTO > 0 GROUP BY MP.PRODUTO ORDER BY MP.PRODUTO LIMIT ${LIMITE_RELATORIO}`, repl);
		return {
			filtros: f, agrupar: f.agrupar, limite: LIMITE_RELATORIO,
			linhas: linhas.map((x) => ({ codigo: Number(x.codigo) || 0, fabricante: x.fabricante || '', descricao: x.descricao || '', quantidade: Number(x.quantidade) || 0, peso: Number(x.peso) || 0, peso_total: r2(x.peso_total), total: r2(x.total) })),
		};
	}
	const linhas = await b.consultar(`SELECT ${SELECAO_PEDIDO('O')}, PM.MAPA AS mapa, M.RESPONSAVEL AS cod_responsavel, TRIM(V.NOME) AS nome_responsavel, M.SITUACAO AS situacao_mapa
		${de} LEFT JOIN ${PUB()}.cad_vend V ON V.CODIGO = M.RESPONSAVEL
		WHERE ${where.join(' AND ')} ORDER BY ${ORDEM_REGIAO} LIMIT ${LIMITE_RELATORIO}`, repl);
	return {
		filtros: f, agrupar: f.agrupar, limite: LIMITE_RELATORIO,
		linhas: linhas.map((x) => ({ ...pedidoDe(x), responsavel: nome(x.cod_responsavel, x.nome_responsavel), situacao_mapa: t.SITUACOES[x.situacao_mapa] || '' })),
	};
}

module.exports = { LIMITE_LISTA, estrutura, parametros, opcoes, condicoes, listar, bruta, ler, totaisDos, pedidosDisponiveis, veiculos, impressao, relatorio, pedidoDe, resumo };
