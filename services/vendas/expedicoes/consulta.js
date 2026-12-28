const b = require('../../financeiro/baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const t = require('./tabelas');
const regras = require('./regras');
const cat = require('./catalogo');

/*
 * Leituras das expedições: estrutura do banco, parâmetros, opções da tela, listagem (com a quantidade de notas, o total e
 * o peso de cada expedição numa consulta só; o desktop fazia uma soma por linha), a expedição completa, a busca de
 * notas para formar a expedição, os veículos da transportadora, as notas da entrega (entregues/pendentes), os dados da
 * impressão e da planilha de roteirização e o relatório de expedições.
 *
 * Região e sub-região do cliente: a primeira ligação em clientes_subregiao (o desktop juntava todas e repetia a nota
 * quando o cliente estava em mais de uma sub-região). A série da nota é a da empresa da nota (o desktop juntava só pelo
 * código da série em três das quatro consultas).
 */

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000;
const LIMITE_BUSCA_NOTAS = 2000;
const LIMITE_RELATORIO = 20000;
const PUB = () => String(b.PUB());
const PRI = () => String(b.PRI());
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
const limpo = (v) => String(v ?? '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').trim();

/* ---------- estrutura e parâmetros ---------- */

const cacheEstrutura = bancoEmpresa.porEmpresa(() => ({ promessa: null }));
async function lerEstrutura(tr) {
	const linhas = await b.consultar(`SELECT TABLE_SCHEMA AS banco, TABLE_NAME AS tabela, COLUMN_NAME AS coluna FROM information_schema.COLUMNS
		WHERE (TABLE_SCHEMA = :pri AND (TABLE_NAME IN ('expedicoes', 'fatur_exped', 'prod_fatur_exped', 'codigo_rastreamento', 'historico_codigo_rastreamento', 'mvto_produtos',
				'expedicoes_volumes', 'caixa_separacao', 'pedidos_nf')
			OR (TABLE_NAME = 'parametros' AND COLUMN_NAME IN ('SEPARAR_CAIXAS_EXPEDICAO', 'CALCULAR_PESO_CARACTERISTICA', 'CALCULAR_VOLUME_CARACTERISTICA'))
			OR (TABLE_NAME = 'empresas' AND COLUMN_NAME IN ('INTEGRACAO_PRECODE', 'SINCRONIZAR_NOTA_FISCAL_PRECODE', 'INTEGRAR_EXPEDICAO_PRECODE'))))
		OR (TABLE_SCHEMA = :pub AND TABLE_NAME = 'cad_clie' AND COLUMN_NAME IN ('HORA_INICIO_JANELA_ENTREGA', 'HORA_TERMINO_JANELA_ENTREGA'))`,
	{ pri: semCrase(PRI()), pub: semCrase(PUB()) }, tr);
	const de = (tabela) => new Set(linhas.filter((l) => l.tabela === tabela).map((l) => l.coluna));
	const expedicoes = de('expedicoes');
	if (!expedicoes.size || !de('fatur_exped').size) throw regras.erro(422, 'Este banco ainda não tem as expedições. Atualize o MaestriaTech desktop e abra a tela de novo.');
	return {
		colunas: expedicoes, sequencia: de('fatur_exped').has('SEQUENCIA'), parametros: [...de('parametros')], rastreio: de('codigo_rastreamento').size > 0,
		historicoRastreio: de('historico_codigo_rastreamento').size > 0, mvto: de('mvto_produtos'), janela: de('cad_clie').size === 2,
		precode: de('empresas').size === 3, volumes: de('expedicoes_volumes').size > 0, caixas: de('caixa_separacao').size > 0 && de('pedidos_nf').size > 0,
	};
}
/** Estrutura do banco (lida uma vez por empresa). */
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

/**
 * Opções da tela: empresas liberadas, transações de saída com expedição (com as séries), séries, regiões, sub-regiões,
 * marcas, características de peso e de volume e os parâmetros. `filiaisEmpresa`: condição das empresas liberadas
 * (utils/filiais_usuario, sobre a coluna FILIAL).
 */
async function opcoes(filiaisEmpresa = '') {
	const [par, empresas, transacoes, series, regioes, subregioes, marcas, caracteristicas] = await Promise.all([
		parametros(),
		b.consultar(`SELECT FILIAL AS codigo, TRIM(NOME_REDUZ) AS nome FROM ${PRI()}.empresas WHERE 1 = 1 ${filiaisEmpresa} ORDER BY FILIAL`),
		b.consultar(`SELECT FILIAL AS filial, CODIGO AS codigo, TRIM(NOME) AS nome, TIPO AS tipo FROM ${PRI()}.transacoes
			WHERE ENT_SAI = 'S' AND EXPEDICAO = 'S' AND PRODUTOS = 'S' ${filiaisEmpresa} ORDER BY FILIAL, CODIGO`),
		b.consultar(`SELECT FILIAL AS filial, CODIGO AS codigo, TRIM(NOME) AS nome FROM ${PRI()}.series WHERE 1 = 1 ${filiaisEmpresa} ORDER BY FILIAL, NOME`),
		b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome FROM ${PUB()}.regioes ORDER BY NOME`).catch(() => []),
		b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome, REGIAO AS regiao FROM ${PUB()}.subregioes ORDER BY NOME`).catch(() => []),
		b.consultar(`SELECT CODIGO AS codigo, TRIM(DESCRICAO) AS nome FROM ${PUB()}.cad_pmar ORDER BY DESCRICAO`).catch(() => []),
		b.consultar(`SELECT CODIGO AS codigo, TRIM(DESCRICAO) AS descricao, TRIM(UNIDADE) AS unidade, UTILIZADA_CALCULO_PESO AS peso, UTILIZADA_CALCULO_VOLUME AS volume
			FROM ${PUB()}.caracteristicas WHERE UTILIZADA_CALCULO_PESO = 'S' OR UTILIZADA_CALCULO_VOLUME = 'S' ORDER BY CODIGO`).catch(() => []),
	]);
	const carac = (tipo) => caracteristicas.filter((c) => c[tipo] === 'S').map((c) => ({ codigo: Number(c.codigo), texto: `${c.codigo} - ${c.descricao}${c.unidade ? ` (${c.unidade})` : ''}` }));
	const empresa = (f) => String(f).padStart(3, '0');
	return {
		parametros: par,
		empresas: empresas.map((x) => ({ codigo: Number(x.codigo), texto: `${empresa(x.codigo)} - ${x.nome || ''}` })),
		transacoes: transacoes.map((x) => ({ filial: Number(x.filial), codigo: Number(x.codigo), tipo: x.tipo || '', texto: `${empresa(x.filial)} · ${x.codigo} - ${x.nome || ''}` })),
		series: series.map((x) => ({ filial: Number(x.filial), codigo: Number(x.codigo), texto: `${empresa(x.filial)} · ${x.nome || x.codigo}` })),
		regioes: regioes.map((x) => ({ codigo: Number(x.codigo), texto: `${x.codigo} - ${x.nome || ''}` })),
		subregioes: subregioes.map((x) => ({ codigo: Number(x.codigo), regiao: Number(x.regiao) || 0, texto: `${x.codigo} - ${x.nome || ''}` })),
		marcas: marcas.map((x) => ({ codigo: Number(x.codigo), texto: `${x.codigo} - ${x.nome || ''}` })),
		caracteristicas_peso: par.caracteristica_peso ? carac('peso') : [], caracteristicas_volume: par.caracteristica_volume ? carac('volume') : [],
	};
}

/* ---------- listagem ---------- */

const DE_EXPEDICOES = () => `${PRI()}.expedicoes e
	LEFT JOIN ${PUB()}.cad_vend r ON r.CODIGO = e.RESPONSAVEL AND e.RESPONSAVEL > 0
	LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = e.TRANSPORTADORA AND e.TRANSPORTADORA > 0
	LEFT JOIN ${PUB()}.cad_veic v ON v.CODIGO = e.VEICULO AND e.VEICULO > 0
	LEFT JOIN ${PUB()}.cad_vend vd ON vd.CODIGO = e.VENDEDOR AND e.VENDEDOR > 0`;
const SELECAO_EXPEDICAO = `e.*, TRIM(r.NOME) AS nome_responsavel, COALESCE(NULLIF(TRIM(f.RAZAO_SOCIAL), ''), TRIM(f.NOME_FANTASIA)) AS nome_transportadora,
	TRIM(v.PLACA) AS placa, TRIM(vd.NOME) AS nome_vendedor`;

const LIMITE_POR_NOTAS = 20000;

/**
 * Expedições com alguma nota do cliente (nome ou apelido) ou, para número, com o pedido ou o número da nota. Uma
 * consulta por palavra, antes da listagem: como subconsulta dentro do OR da busca, o MySQL a refazia linha a linha (20 s
 * nos bancos grandes). Devolve os códigos.
 */
async function expedicoesPorNotas(palavra) {
	// Pelo cliente: parte dos clientes que casam (poucos) para as notas deles, e daí para as expedições
	const porCliente = await b.consultar(`SELECT DISTINCT fe.EXPED AS e FROM ${PUB()}.cad_clie c
		JOIN ${PRI()}.cad_nf n ON n.CODIGO_CLI_FOR = c.CODIGO AND n.CLI_FOR = 'C' JOIN ${PRI()}.fatur_exped fe ON fe.FATUR = n.CODIGO
		WHERE c.NOME LIKE :t OR c.APELIDO LIKE :t LIMIT ${LIMITE_POR_NOTAS}`, { t: escaparLike(palavra) });
	const porNumero = /^\d+$/.test(palavra) ? await b.consultar(`SELECT DISTINCT fe.EXPED AS e FROM ${PRI()}.cad_nf n JOIN ${PRI()}.fatur_exped fe ON fe.FATUR = n.CODIGO
		WHERE n.PEDIDO = :n OR n.NUMERO_NF = :n LIMIT ${LIMITE_POR_NOTAS}`, { n: Number(palavra) }) : [];
	return [...new Set([...porCliente, ...porNumero].map((l) => Number(l.e)).filter((n) => n > 0))];
}

/*
 * Busca como a do desktop (código, responsável, transportadora, placa, cliente e pedido das notas), as situações
 * marcadas, o período de cadastro e o responsável.
 */
async function condicoes(q) {
	const where = ['e.CODIGO <> 0'];
	const repl = {};
	const situacoes = String(q.situacoes || '').split(',').map((s) => s.trim().toUpperCase()).filter((s) => t.SITUACOES[s]);
	if (situacoes.length) { where.push('e.SITUACAO IN (:situacoes)'); repl.situacoes = situacoes; }
	const de = regras.data(q.de);
	const ate = regras.data(q.ate);
	if (de) { where.push('e.DATA_HORA_CADASTRO >= :de'); repl.de = de; }
	if (ate) { where.push('e.DATA_HORA_CADASTRO < DATE_ADD(:ate, INTERVAL 1 DAY)'); repl.ate = ate; }
	const responsavel = regras.inteiro(q.responsavel);
	if (responsavel) { where.push('e.RESPONSAVEL = :responsavel'); repl.responsavel = responsavel; }
	const palavras = String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10);
	for (const [i, p] of palavras.entries()) {
		repl[`t${i}`] = escaparLike(p);
		const ou = ['r.NOME', 'r.APELIDO', 'f.RAZAO_SOCIAL', 'f.NOME_FANTASIA', 'v.PLACA'].map((c) => `${c} LIKE :t${i}`);
		const porNotas = await expedicoesPorNotas(p);
		if (porNotas.length) { repl[`e${i}`] = porNotas; ou.push(`e.CODIGO IN (:e${i})`); }
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`e.CODIGO = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	}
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
		if (pedida && ords[pedida.campo]) return `${ords[pedida.campo].map((c) => `${c} ${direcao}`).join(', ')}, e.CODIGO ${direcao}`;
	} catch (e) { /* ordem inválida: a do desktop */ }
	return 'e.CODIGO DESC'; // como o desktop: as mais novas primeiro
}

/** Quantidade de notas, total e peso de cada expedição (uma consulta para a página toda): Map código → { qtd, total, peso }. */
async function totaisDas(codigos, tr = null) {
	const mapa = new Map();
	if (!codigos.length) return mapa;
	const linhas = await b.consultar(`SELECT fe.EXPED AS expedicao, COUNT(*) AS qtd, SUM(n.TOTAL_NF) AS total, SUM(n.PESO_LIQUIDO) AS peso
		FROM ${PRI()}.fatur_exped fe LEFT JOIN ${PRI()}.cad_nf n ON n.CODIGO = fe.FATUR WHERE fe.EXPED IN (:codigos) GROUP BY fe.EXPED`, { codigos }, tr);
	for (const l of linhas) mapa.set(Number(l.expedicao), { qtd: Number(l.qtd), total: r2(l.total), peso: r2(l.peso) });
	return mapa;
}

/** Linha da expedição no formato da grid e da prévia. */
function resumo(x, tot = { qtd: 0, total: 0, peso: 0 }) {
	return {
		codigo: Number(x.CODIGO), situacao: x.SITUACAO, texto_situacao: t.SITUACOES[x.SITUACAO] || x.SITUACAO, cadastro: dataIso(x.DATA_HORA_CADASTRO),
		texto_responsavel: nome(x.RESPONSAVEL, x.nome_responsavel), texto_transportadora: nome(x.TRANSPORTADORA, x.nome_transportadora),
		texto_vendedor: nome(x.VENDEDOR, x.nome_vendedor), placa: x.placa || '', separacao: x.SIT_SEPAR || 'N',
		qtd_notas: tot.qtd, total: tot.total, peso: tot.peso, acoes: Object.keys(t.ACOES).filter((a) => regras.permite(a, x.SITUACAO)),
	};
}

/** Listagem: { total, data }. */
async function listar(q) {
	await estrutura();
	const cond = await condicoes(q);
	const [contagem] = await b.consultar(`SELECT COUNT(*) AS total FROM ${DE_EXPEDICOES()} WHERE ${cond.where}`, cond.repl);
	const total = Number(contagem.total);
	if (q.somente_total === '1') return { total };
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_LISTA) : LIMITE_EXPORTACAO;
	const linhas = await b.consultar(`SELECT ${SELECAO_EXPEDICAO} FROM ${DE_EXPEDICOES()} WHERE ${cond.where} ORDER BY ${ordem(q)}
		LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.repl);
	const totais = await totaisDas(linhas.map((l) => Number(l.CODIGO)));
	return { total, data: linhas.map((l) => resumo(l, totais.get(Number(l.CODIGO)))) };
}

/* ---------- expedição e notas ---------- */

/** Expedição gravada (linha de expedicoes). `travar` = FOR UPDATE. null se não existe. */
async function bruta(codigo, tr = null, { travar = false } = {}) {
	const [x] = await b.consultar(`SELECT * FROM ${PRI()}.expedicoes WHERE CODIGO = :c ${travar ? 'FOR UPDATE' : ''}`, { c: Number(codigo) || 0 }, tr);
	return x || null;
}

// Região e sub-região do cliente da nota (a primeira ligação em clientes_subregiao)
const JUNCOES_REGIAO = () => `LEFT JOIN ${PUB()}.clientes_subregiao CS ON N.CLI_FOR = 'C' AND CS.CLIENTE = N.CODIGO_CLI_FOR
		AND CS.CODIGO = (SELECT MIN(x.CODIGO) FROM ${PUB()}.clientes_subregiao x WHERE x.CLIENTE = N.CODIGO_CLI_FOR)
	LEFT JOIN ${PUB()}.subregioes SR ON SR.CODIGO = CS.SUBREGIAO
	LEFT JOIN ${PUB()}.regioes R ON R.CODIGO = SR.REGIAO`;
const JUNCOES_NOTA = () => `LEFT JOIN ${PRI()}.series S ON S.FILIAL = N.FILIAL AND S.CODIGO = N.SERIE
	LEFT JOIN ${PRI()}.transacoes T ON T.FILIAL = N.FILIAL AND T.CODIGO = N.TRANSACAO
	LEFT JOIN ${PRI()}.empresas E ON E.FILIAL = N.FILIAL
	LEFT JOIN ${PUB()}.cad_clie C ON N.CLI_FOR = 'C' AND C.CODIGO = N.CODIGO_CLI_FOR
	LEFT JOIN ${PUB()}.cad_forn F ON N.CLI_FOR <> 'C' AND F.CODIGO = N.CODIGO_CLI_FOR
	LEFT JOIN ${PUB()}.cad_forn TRANS ON TRANS.CODIGO = N.TRANSPORTADORA AND N.TRANSPORTADORA > 0
	LEFT JOIN ${PRI()}.cad_orca P ON P.CODIGO = N.PEDIDO AND N.PEDIDO > 0
	${JUNCOES_REGIAO()}`;
const SELECAO_NOTA = `N.CODIGO, N.FILIAL, N.TRANSACAO, N.DATA_EMISSAO, N.NUMERO_NF, N.PEDIDO, N.TOTAL_NF, N.PESO_LIQUIDO, N.SITUACAO_NFE, N.SIT_SEPAR, N.SIT_EXPED,
	N.CODIGO_CLI_FOR, N.CLI_FOR, N.TRANSPORTADORA, N.CARACTERISTICA_PESO, N.CARACTERISTICA_VOLUME,
	(N.TOTAL_PRODUTOS - N.DESC_PROD) AS tot_prod, (N.TOTAL_SERVICOS - N.DESC_SERV) AS tot_serv,
	IF(N.CLI_FOR = 'C', TRIM(C.NOME), TRIM(F.RAZAO_SOCIAL)) AS nome_cliente, TRIM(TRANS.RAZAO_SOCIAL) AS nome_transportadora,
	TRIM(S.NOME) AS nome_serie, TRIM(E.NOME_REDUZ) AS nome_empresa, T.TIPO AS tipo_transacao, TRIM(P.ID_INTERNA) AS id_interna,
	TRIM(N.CIDADE_CLI_FOR) AS cidade, TRIM(N.ESTADO_CLI_FOR) AS uf,
	SR.REGIAO AS regiao, TRIM(R.NOME) AS nome_regiao, CS.SUBREGIAO AS subregiao, TRIM(SR.NOME) AS nome_subregiao`;
// Como o desktop: por região, sub-região, prioridade do cliente na sub-região e das mais novas para as mais antigas
const ORDEM_REGIAO = 'SR.REGIAO, CS.SUBREGIAO, CS.PRIOR, N.DATA_EMISSAO DESC, N.CODIGO DESC';

/** "SÉRIE-000000123" como o desktop mostra a nota. */
const numeroNota = (serie, numero) => `${serie ? `${serie}-` : ''}${String(numero ?? '').padStart(9, '0')}`;

/** Nota no formato da tela. */
const notaDe = (n) => ({
	codigo: Number(n.CODIGO), filial: Number(n.FILIAL) || 0, empresa: n.FILIAL ? `${String(n.FILIAL).padStart(3, '0')} - ${n.nome_empresa || ''}` : '',
	numero: numeroNota(n.nome_serie, n.NUMERO_NF), emissao: dataIso(n.DATA_EMISSAO).slice(0, 10), pedido: Number(n.PEDIDO) || 0,
	cliente: nome(n.CODIGO_CLI_FOR, n.nome_cliente), cidade: [n.cidade, n.uf].filter(Boolean).join('/'), transportadora: nome(n.TRANSPORTADORA, n.nome_transportadora),
	situacao_nfe: n.SITUACAO_NFE || '', texto_situacao_nfe: t.SITUACOES_NFE[n.SITUACAO_NFE] || '', separacao: n.SIT_SEPAR || 'N', expedicao_nota: n.SIT_EXPED || 'N',
	regiao: nome(n.regiao, n.nome_regiao), subregiao: nome(n.subregiao, n.nome_subregiao), codigo_interno: n.id_interna || '',
	total_produtos: r2(n.tot_prod), total_servicos: r2(n.tot_serv), total: r2(n.TOTAL_NF), peso: r2(n.PESO_LIQUIDO),
	expedicao: Number(n.expedicao) || 0, sequencia: Number(n.sequencia) || 0,
});

const totaisDasNotas = (notas) => ({ qtd: notas.length, total: r2(notas.reduce((s, n) => s + n.total, 0)), peso: r2(notas.reduce((s, n) => s + n.peso, 0)) });

/** Notas da expedição na ordem de entrega. */
async function notasDa(codigo, tr = null) {
	const seq = (await estrutura(tr)).sequencia ? 'FE.SEQUENCIA' : '0';
	return (await b.consultar(`SELECT ${SELECAO_NOTA}, FE.EXPED AS expedicao, ${seq} AS sequencia
		FROM ${PRI()}.fatur_exped FE JOIN ${PRI()}.cad_nf N ON N.CODIGO = FE.FATUR ${JUNCOES_NOTA()}
		WHERE FE.EXPED = :c ORDER BY (${seq} = 0), ${seq}, ${ORDEM_REGIAO}`, { c: Number(codigo) || 0 }, tr)).map(notaDe);
}

/** Expedição completa no formato da tela (o mesmo que o POST/PUT recebe), com as notas na ordem de entrega. */
async function ler(codigo, tr = null) {
	await estrutura(tr);
	const [x] = await b.consultar(`SELECT ${SELECAO_EXPEDICAO}, TRIM(ma.DESCRICAO) AS nome_marca, TRIM(mo.DESCRICAO) AS nome_modelo, v.ANO AS ano_veiculo,
			TRIM(cp.DESCRICAO) AS nome_carac_peso, TRIM(cv.DESCRICAO) AS nome_carac_volume
		FROM ${DE_EXPEDICOES()}
		LEFT JOIN ${PUB()}.cad_marc ma ON ma.CODIGO = v.MARCA LEFT JOIN ${PUB()}.cad_mode mo ON mo.CODIGO = v.MODELO
		LEFT JOIN ${PUB()}.caracteristicas cp ON cp.CODIGO = e.CARACTERISTICA_PESO AND e.CARACTERISTICA_PESO > 0
		LEFT JOIN ${PUB()}.caracteristicas cv ON cv.CODIGO = e.CARACTERISTICA_VOLUME AND e.CARACTERISTICA_VOLUME > 0
		WHERE e.CODIGO = :c`, { c: Number(codigo) || 0 }, tr);
	if (!x) return null;
	const notas = await notasDa(x.CODIGO, tr);
	const veiculo = Number(x.VEICULO) ? [x.placa, [x.nome_marca, x.nome_modelo].filter(Boolean).join(' '), Number(x.ano_veiculo) ? `(${x.ano_veiculo})` : ''].filter(Boolean).join(' · ') : '';
	return {
		...resumo(x, totaisDasNotas(notas)),
		responsavel: Number(x.RESPONSAVEL) || 0, vendedor: Number(x.VENDEDOR) || 0, transportadora: Number(x.TRANSPORTADORA) || 0, veiculo: Number(x.VEICULO) || 0,
		caracteristica_peso: Number(x.CARACTERISTICA_PESO) || 0, caracteristica_volume: Number(x.CARACTERISTICA_VOLUME) || 0,
		texto_veiculo: veiculo, texto_caracteristica_peso: nome(x.CARACTERISTICA_PESO, x.nome_carac_peso), texto_caracteristica_volume: nome(x.CARACTERISTICA_VOLUME, x.nome_carac_volume),
		emissao_mais_antiga: notas.reduce((menor, n) => (n.emissao && (!menor || n.emissao < menor) ? n.emissao : menor), ''),
		notas,
	};
}

/**
 * Notas para a expedição, com os filtros do desktop (TCad_Expedicao.ExibirDados): emitidas no período, não canceladas,
 * sem erro de gravação, de transação de saída com produtos e que gera expedição, e que não estão em outra expedição
 * (as da própria expedição entram). Só das empresas liberadas para o usuário. Devolve { total, limite, filtros, data }.
 */
async function notasDisponiveis(q, filiaisNota = '', hoje) {
	const f = regras.filtrosNotas(q, hoje);
	// Transações que geram expedição (saída com produtos), já com o tipo escolhido: poucas, viram uma lista de pares
	// (empresa, transação). Filtrar pela transação juntada fazia o MySQL trocar de plano e levar 12 s nos bancos grandes.
	const transacoes = await b.consultar(`SELECT FILIAL AS f, CODIGO AS c FROM ${PRI()}.transacoes WHERE ENT_SAI = 'S' AND PRODUTOS = 'S' AND EXPEDICAO = 'S'
		${f.tipo ? 'AND TIPO = :tipo' : ''} ${f.transacao ? 'AND CODIGO = :transacao' : ''} ${f.filial ? 'AND FILIAL = :filial' : ''}`, f);
	if (!transacoes.length) return { total: 0, limite: LIMITE_BUSCA_NOTAS, filtros: f, data: [] };
	const where = [
		'N.DATA_EMISSAO >= :de', 'N.DATA_EMISSAO <= :ate', "N.CANCELADA = 'N'", "N.ERRO_GRAV = 'N'",
		`(N.FILIAL, N.TRANSACAO) IN (${transacoes.map((x) => `(${Number(x.f)}, ${Number(x.c)})`).join(', ')})`,
		`NOT EXISTS (SELECT 1 FROM ${PRI()}.fatur_exped x WHERE x.FATUR = N.CODIGO AND x.EXPED <> :expedicao)`,
	];
	const repl = { de: f.emissao_de, ate: f.emissao_ate, expedicao: f.expedicao };
	const iguais = {
		serie: 'N.SERIE', regiao: 'SR.REGIAO', subregiao: 'CS.SUBREGIAO', transportadora: 'N.TRANSPORTADORA',
		vendedor: 'N.VEND1', caracteristica_peso: 'N.CARACTERISTICA_PESO', caracteristica_volume: 'N.CARACTERISTICA_VOLUME',
	};
	for (const [k, coluna] of Object.entries(iguais)) if (f[k]) { where.push(`${coluna} = :${k}`); repl[k] = f[k]; }
	if (f.marca) {
		where.push(`EXISTS (SELECT 1 FROM ${PRI()}.mvto_produtos MP JOIN ${PUB()}.cad_prod CP ON CP.CODIGO = MP.PRODUTO WHERE MP.CHAVE_MVTO = N.CODIGO AND MP.TIPO = 'F' AND CP.MARCA = :marca)`);
		repl.marca = f.marca;
	}
	if (f.codigo_interno) {
		where.push(`EXISTS (SELECT 1 FROM ${PRI()}.cad_orca P2 WHERE P2.CODIGO = N.PEDIDO AND P2.ID_INTERNA LIKE :interno)`);
		repl.interno = escaparLike(f.codigo_interno);
	}
	f.texto.split(/\s+/).filter(Boolean).slice(0, 6).forEach((p, i) => {
		repl[`t${i}`] = escaparLike(p);
		const ou = [`C.NOME LIKE :t${i}`, `C.APELIDO LIKE :t${i}`, `F.RAZAO_SOCIAL LIKE :t${i}`, `N.CIDADE_CLI_FOR LIKE :t${i}`];
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`N.NUMERO_NF = :n${i}`, `N.PEDIDO = :n${i}`, `N.CODIGO_CLI_FOR = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	const seq = (await estrutura()).sequencia ? 'FE.SEQUENCIA' : '0';
	const sql = `FROM ${PRI()}.cad_nf N ${JUNCOES_NOTA()} LEFT JOIN ${PRI()}.fatur_exped FE ON FE.FATUR = N.CODIGO AND FE.EXPED = :expedicao AND :expedicao > 0
		WHERE ${where.join(' AND ')} ${filiaisNota}`;
	const linhas = await b.consultar(`SELECT ${SELECAO_NOTA}, FE.EXPED AS expedicao, ${seq} AS sequencia ${sql} ORDER BY ${ORDEM_REGIAO} LIMIT ${LIMITE_BUSCA_NOTAS}`, repl);
	// A contagem só é refeita quando a busca bateu no limite
	const total = linhas.length < LIMITE_BUSCA_NOTAS ? linhas.length : Number((await b.consultar(`SELECT COUNT(*) AS n ${sql}`, repl))[0].n);
	return { total, limite: LIMITE_BUSCA_NOTAS, filtros: f, data: linhas.map(notaDe) };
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

/* ---------- entrega ---------- */

/** Rastreio atual de cada nota (o de maior código, como o desktop): Map nota → { codigo, entrega, cod_rastreio }. */
async function rastreiosDas(notas, tr = null) {
	const mapa = new Map();
	if (!notas.length || !(await estrutura(tr)).rastreio) return mapa;
	const linhas = await b.consultar(`SELECT r.COD_NF AS nota, r.CODIGO AS codigo, TRIM(r.COD_RASTREIO) AS cod_rastreio,
			IF(r.DATA_ENTREGA IS NULL OR r.DATA_ENTREGA < '1900-01-01', NULL, DATE_FORMAT(r.DATA_ENTREGA, '%Y-%m-%d %H:%i:%s')) AS entrega
		FROM ${PRI()}.codigo_rastreamento r
		WHERE r.COD_NF IN (:notas) AND r.CODIGO = (SELECT MAX(x.CODIGO) FROM ${PRI()}.codigo_rastreamento x WHERE x.COD_NF = r.COD_NF)`, { notas }, tr);
	for (const l of linhas) mapa.set(Number(l.nota), { codigo: Number(l.codigo), entrega: l.entrega || '', cod_rastreio: l.cod_rastreio || '' });
	return mapa;
}

/**
 * Caixas da separação (caixa_separacao, criadas na separação com leitor do SAX desktop) dos pedidos das notas da
 * expedição: { total, pendentes }. Pendente = ainda não conferida em "Separar caixas" do desktop. Sem caixa nenhuma não há o
 * que separar, e a entrega fica liberada (o desktop a bloqueava para sempre).
 */
async function caixasDa(codigo, tr = null) {
	if (!(await estrutura(tr)).caixas) return { total: 0, pendentes: 0 };
	const [r] = await b.consultar(`SELECT COUNT(*) AS total, SUM(IFNULL(cs.QTDE_SEPARADA, 0) < 1) AS pendentes FROM ${PRI()}.caixa_separacao cs
		WHERE cs.ORCAMENTO > 0 AND cs.ORCAMENTO IN (SELECT p.PEDIDO FROM ${PRI()}.fatur_exped fe JOIN ${PRI()}.pedidos_nf p ON p.NF = fe.FATUR AND p.COMP_VEND <> 'C'
			WHERE fe.EXPED = :c)`, { c: Number(codigo) || 0 }, tr);
	return { total: Number(r.total) || 0, pendentes: Number(r.pendentes) || 0 };
}

/**
 * Notas da entrega (TForm_ExpedicoesPendentes do desktop): as que já têm a entrega informada no rastreio e as pendentes.
 * Devolve { expedicao, entregues, pendentes, separar_caixas, caixas } (separar_caixas: há caixa por separar e o parâmetro exige).
 */
async function entrega(codigo) {
	const x = await ler(codigo);
	if (!x) return null;
	const rastreios = await rastreiosDas(x.notas.map((n) => n.codigo));
	const notas = x.notas.map((n) => {
		const r = rastreios.get(n.codigo);
		return { ...n, entrega: r ? r.entrega : '', codigo_rastreio: r ? r.cod_rastreio : '' };
	});
	const exige = (await parametros()).separar_caixas;
	const caixas = exige ? await caixasDa(x.codigo) : { total: 0, pendentes: 0 };
	return {
		expedicao: { codigo: x.codigo, situacao: x.situacao, texto_responsavel: x.texto_responsavel, texto_transportadora: x.texto_transportadora, separacao: x.separacao },
		entregues: notas.filter((n) => n.entrega), pendentes: notas.filter((n) => !n.entrega),
		separar_caixas: caixas.pendentes > 0, caixas: { exige, ...caixas },
	};
}

/* ---------- impressão, roteirização e relatório ---------- */

/**
 * Dados da impressão (romaneio) e da planilha de roteirização (Exportar Excel do desktop): a expedição e as notas na
 * ordem de entrega, com o endereço da nota, o telefone, as observações e a janela de entrega do cliente.
 */
async function impressao(codigo) {
	const x = await ler(codigo);
	if (!x) return null;
	const e = await estrutura();
	const janela = e.janela
		? "IF(N.CLI_FOR = 'C', CONCAT_WS(' - ', TIME_FORMAT(C.HORA_INICIO_JANELA_ENTREGA, '%H:%i'), TIME_FORMAT(C.HORA_TERMINO_JANELA_ENTREGA, '%H:%i')), '')"
		: "''";
	const extras = x.notas.length ? await b.consultar(`SELECT N.CODIGO AS codigo, TRIM(N.ENDERECO_CLI_FOR) AS endereco, TRIM(N.NUMERO_CLI_FOR) AS numero,
			TRIM(N.COMPLEMENTO_CLI_FOR) AS complemento, TRIM(N.BAIRRO_CLI_FOR) AS bairro, TRIM(N.CIDADE_CLI_FOR) AS cidade, TRIM(N.ESTADO_CLI_FOR) AS uf, TRIM(N.CEP_CLI_FOR) AS cep,
			IF(N.CLI_FOR = 'C', TRIM(C.APELIDO), TRIM(F.NOME_FANTASIA)) AS fantasia, IF(N.CLI_FOR = 'C', TRIM(C.TELEFONE_COM), TRIM(F.TELEFONE)) AS telefone,
			CONVERT(N.OBSERVACOES USING latin1) AS observacoes, ${janela} AS janela
		FROM ${PRI()}.cad_nf N LEFT JOIN ${PUB()}.cad_clie C ON N.CLI_FOR = 'C' AND C.CODIGO = N.CODIGO_CLI_FOR
		LEFT JOIN ${PUB()}.cad_forn F ON N.CLI_FOR <> 'C' AND F.CODIGO = N.CODIGO_CLI_FOR
		WHERE N.CODIGO IN (:notas)`, { notas: x.notas.map((n) => n.codigo) }) : [];
	const porNota = new Map(extras.map((l) => [Number(l.codigo), l]));
	const [transp] = x.transportadora ? await b.consultar(`SELECT TRIM(ENDERECO) AS endereco, TRIM(NUMERO) AS numero, TRIM(CIDADE) AS cidade, TRIM(ESTADO) AS uf
		FROM ${PUB()}.cad_forn WHERE CODIGO = :c`, { c: x.transportadora }) : [];
	const notas = x.notas.map((n, i) => {
		const l = porNota.get(n.codigo) || {};
		return {
			...n, ordem: i + 1, fantasia: limpo(l.fantasia) || n.cliente.replace(/^\d+ - /, ''), telefone: limpo(l.telefone),
			endereco: [limpo(l.endereco), limpo(l.numero)].filter(Boolean).join(', '), complemento: limpo(l.complemento), bairro: limpo(l.bairro),
			cidade_nota: limpo(l.cidade), uf: limpo(l.uf), cep: limpo(l.cep), observacoes: limpo(l.observacoes).replace(/\s+/g, ' ').slice(0, 1000), janela: limpo(l.janela) === '00:00 - 00:00' ? '' : limpo(l.janela),
		};
	});
	const enderecoTransp = transp ? [transp.endereco, transp.numero ? `nº ${transp.numero}` : '', [transp.cidade, transp.uf].filter(Boolean).join('/')].filter(Boolean).join(', ') : '';
	return { expedicao: { ...x, notas: undefined, endereco_transportadora: enderecoTransp }, notas };
}

/**
 * Canhotos das notas da expedição, na ordem de entrega (Visualizar/imprimir > Canhotos das NFs do desktop, canhoto.fr3):
 * o emitente (empresa da nota), o destinatário, o número, a série, a emissão e o valor. Notas canceladas não entram.
 */
async function canhotos(codigo) {
	const x = await ler(codigo);
	if (!x) return null;
	const linhas = x.notas.length ? await b.consultar(`SELECT N.CODIGO AS codigo, N.NUMERO_NF AS numero, TRIM(S.NOME) AS serie, TRIM(S.SERIE) AS serie_fiscal, S.MOD_SINTEGRA AS modelo, N.CANCELADA AS cancelada,
			TRIM(N.ENDERECO_CLI_FOR) AS endereco, TRIM(N.NUMERO_CLI_FOR) AS numero_endereco, TRIM(N.BAIRRO_CLI_FOR) AS bairro, TRIM(N.CIDADE_CLI_FOR) AS cidade, TRIM(N.ESTADO_CLI_FOR) AS uf,
			TRIM(E.RAZAO_SOCIAL) AS emitente, TRIM(E.CNPJ) AS cnpj
		FROM ${PRI()}.cad_nf N LEFT JOIN ${PRI()}.series S ON S.FILIAL = N.FILIAL AND S.CODIGO = N.SERIE LEFT JOIN ${PRI()}.empresas E ON E.FILIAL = N.FILIAL
		WHERE N.CODIGO IN (:notas)`, { notas: x.notas.map((n) => n.codigo) }) : [];
	const porNota = new Map(linhas.map((l) => [Number(l.codigo), l]));
	const validas = x.notas.filter((n) => n.situacao_nfe !== 'C' && (porNota.get(n.codigo) || {}).cancelada !== 'S');
	return {
		expedicao: { codigo: x.codigo, texto_responsavel: x.texto_responsavel, texto_transportadora: x.texto_transportadora }, canceladas: x.notas.length - validas.length,
		notas: validas.map((n) => {
			const l = porNota.get(n.codigo) || {};
			const documento = t.DOCUMENTOS[String(l.modelo || '').trim()];
			return {
				codigo: n.codigo, numero: String(Number(l.numero) || 0).padStart(9, '0'), documento: documento || 'Nota fiscal',
				// Na NF-e e na NFC-e, a série do DANFE (3 dígitos); nas outras, o nome da série
				serie: documento ? String(Number(l.serie_fiscal) || 0).padStart(3, '0') : limpo(l.serie),
				emitente: limpo(l.emitente), cnpj: limpo(l.cnpj), destinatario: limpo(n.cliente.replace(/^\d+ - /, '')),
				endereco: [[limpo(l.endereco), limpo(l.numero_endereco)].filter(Boolean).join(', '), limpo(l.bairro), [limpo(l.cidade), limpo(l.uf)].filter(Boolean).join('/')].filter(Boolean).join(' - '),
				emissao: n.emissao, total: n.total, pedido: n.pedido,
			};
		}),
	};
}

/**
 * Relatório de expedições (TRel_Expedicoes): as notas das expedições, ou os produtos somados. Diferenças de propósito
 * (erros do desktop corrigidos): o filtro de transportadora usa a transportadora da expedição (o desktop usava o
 * cliente/fornecedor da nota); os serviços descontam o desconto de serviços; no agrupamento por produto só entram os
 * itens do faturamento (TIPO F; o desktop somava também as linhas de expedição e de origem e multiplicava as
 * quantidades) e o peso unitário não é somado. Só notas das empresas liberadas. Devolve { filtros, agrupar, linhas, limite }.
 */
async function relatorio(q = {}, filiaisNota = '') {
	await estrutura();
	const f = regras.filtrosRelatorio(q);
	const where = ["N.SITUACAO_NFE <> 'C'"];
	const repl = {};
	if (f.filial) { where.push('N.FILIAL = :filial'); repl.filial = f.filial; }
	if (f.de) { where.push('X.DATA_HORA_CADASTRO >= :de'); repl.de = f.de; }
	if (f.ate) { where.push('X.DATA_HORA_CADASTRO < DATE_ADD(:ate, INTERVAL 1 DAY)'); repl.ate = f.ate; }
	if (f.situacao) { where.push('X.SITUACAO = :situacao'); repl.situacao = f.situacao; }
	if (f.responsavel) { where.push('X.RESPONSAVEL = :responsavel'); repl.responsavel = f.responsavel; }
	if (f.transportadora) { where.push('X.TRANSPORTADORA = :transportadora'); repl.transportadora = f.transportadora; }
	if (f.regiao) { where.push('SR.REGIAO = :regiao'); repl.regiao = f.regiao; }
	if (f.subregiao) { where.push('CS.SUBREGIAO = :subregiao'); repl.subregiao = f.subregiao; }
	if (f.expedicao) { where.push('X.CODIGO = :expedicao'); repl.expedicao = f.expedicao; }
	const de = `FROM ${PRI()}.expedicoes X JOIN ${PRI()}.fatur_exped FE ON FE.EXPED = X.CODIGO JOIN ${PRI()}.cad_nf N ON N.CODIGO = FE.FATUR ${JUNCOES_NOTA()}`;
	const condicao = `${where.join(' AND ')} ${filiaisNota}`;
	if (f.agrupar === 'produto') {
		const linhas = await b.consultar(`SELECT CP.CODIGO AS codigo, TRIM(CP.NUM_FABRICANTE) AS fabricante, TRIM(CP.DESCRICAO) AS descricao, SUM(MP.QUANTIDADE) AS quantidade,
				MAX(CP.PESO) AS peso, SUM(CP.PESO * MP.QUANTIDADE) AS peso_total, SUM(MP.TOTAL - MP.VALOR_DESCONTO) AS total
			${de} JOIN ${PRI()}.mvto_produtos MP ON MP.CHAVE_MVTO = N.CODIGO AND MP.TIPO = 'F' LEFT JOIN ${PUB()}.cad_prod CP ON CP.CODIGO = MP.PRODUTO
			WHERE ${condicao} AND MP.PRODUTO > 0 GROUP BY CP.CODIGO, CP.NUM_FABRICANTE, CP.DESCRICAO ORDER BY CP.CODIGO LIMIT ${LIMITE_RELATORIO}`, repl);
		return {
			filtros: f, agrupar: f.agrupar, limite: LIMITE_RELATORIO,
			linhas: linhas.map((x) => ({
				codigo: Number(x.codigo) || 0, fabricante: x.fabricante || '', descricao: x.descricao || '', quantidade: Number(x.quantidade) || 0, peso: Number(x.peso) || 0,
				peso_total: r2(x.peso_total), total: r2(x.total),
			})),
		};
	}
	const linhas = await b.consultar(`SELECT ${SELECAO_NOTA}, FE.EXPED AS expedicao, 0 AS sequencia, X.RESPONSAVEL AS cod_responsavel, X.SITUACAO AS situacao_expedicao,
			(SELECT CONCAT(tr.CODIGO, ' - ', TRIM(tr.NOME)) FROM ${b.FIN()}.ct_receb cr JOIN ${b.FIN()}.tip_rece tr ON tr.CODIGO = cr.TIPO_RECEBIMENTO
				WHERE cr.CHAVE_MVTO = N.CODIGO ORDER BY cr.PARCELA, cr.CODIGO LIMIT 1) AS tipo_recebimento
		${de} WHERE ${condicao} ORDER BY ${ORDEM_REGIAO} LIMIT ${LIMITE_RELATORIO}`, repl);
	return {
		filtros: f, agrupar: f.agrupar, limite: LIMITE_RELATORIO,
		linhas: linhas.map((x) => ({ ...notaDe(x), tipo_recebimento: x.tipo_recebimento || '', situacao_expedicao: t.SITUACOES[x.situacao_expedicao] || '' })),
	};
}

module.exports = {
	LIMITE_LISTA, estrutura, parametros, opcoes, condicoes, listar, bruta, ler, notasDa, totaisDas, notasDisponiveis, veiculos, rastreiosDas, caixasDa, entrega,
	impressao, canhotos, relatorio, notaDe, resumo, numeroNota,
};
