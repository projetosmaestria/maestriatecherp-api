const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const compras = require('../../utils/compras_cliente');
const parametrosCliente = require('../../utils/parametros_cliente');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const { comum } = require('./painel_vendas');
const filtrosCliente = require('../geral/cliente_filtros');

/*
 * CRM e BI > Vendas e Faturamento > Reativação de clientes (SAX Web). Decisões de 23/11/2026 em
 * docs/clientes/reativacao.md.
 *
 *   GET /clientes_reativacao/opcoes   empresas liberadas, vendedores da carteira, redes, segmentos e os dias de risco/inativo
 *   GET /clientes_reativacao          indicadores, faixas de dias, evolução mensal e inativos por vendedor/UF/cidade/rede/segmento
 *   GET /clientes_reativacao/lista    "Clientes para reativar" (offset, limit, ordem, somente_total; todos com limit=-1 para a exportação)
 *
 * Compra = regra única de utils/compras_cliente.js (notas de saída não canceladas até hoje, só nas empresas
 * liberadas e na escolhida). A carteira é o cadastro do cliente: ativos no cadastro, sem os "cliente contato"
 * (prospects); bloqueados só com o filtro de situação. Vendedor da carteira = cad_clie.VENDEDOR: o vendedor (TIPO V)
 * sem 001.18 vê só os próprios clientes, como nas Alterações dinâmicas.
 *
 * Situação pelos dias sem comprar (parâmetros da empresa "Dias para cliente em risco", padrão 90, e "Dias para cliente
 * inativo", padrão 180, em principal.empresa_parametros): ativo até o risco; em risco até o inativo; inativo acima;
 * nunca comprou sem nota. Faixas dos gráficos fixas: 0–30, 31–90, 91–180, 181–365, mais de 365 e nunca.
 *
 * Filtros: filial, vendedor ('' todos, '0' sem vendedor), estado, cidade, rede ('' todas, '0' sem), segmento
 * (ativ:<letra> | cnae:<código> | midia:<id> | campanha:<id>), situacao (ativos | todos | bloqueados), avancado
 * (filtro avançado de clientes) e, só na lista e nas ações sobre ela, faixa ('' = em risco e inativos, 0_30, 31_90,
 * 91_180, 181_365, 365, nunca, todos) e valor_minimo (valor histórico). periodo_reativados (30, 90, 180, 365 dias).
 *
 * Permissões: 394.01 (Dashboard de Vendas) para acessar; valores com 394.04 (sem ela, null e `bloqueado` — a tela
 * mostra o cadeado); data e dias da última compra de clientes de outros vendedores com 477.02 (vendedor que vê
 * outros vendedores). XKEYchat (1032.03) e Alterações dinâmicas (1012.01) são conferidos nas próprias rotas.
 */

const { permissoes, CAMINHO, PERMISSAO } = comum;
const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements) => publico.query(sql, { replacements, type: QueryTypes.SELECT });
const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round(n(v) * 100) / 100;

const PADRAO_RISCO = 90;
const PADRAO_INATIVO = 180;
const DIAS_MES = 30.4375;
// Teto dos meses parado no valor que deixou de comprar (aprovado em 24/11/2026: no máximo um ano de compras)
const MESES_PARADO_MAX = 12;
const CACHE_MS = 3 * 60 * 1000;
const cache = new Map();

const FAIXAS = [
	{ chave: '0_30', rotulo: '0 a 30 dias', de: 0, ate: 30 },
	{ chave: '31_90', rotulo: '31 a 90 dias', de: 31, ate: 90 },
	{ chave: '91_180', rotulo: '91 a 180 dias', de: 91, ate: 180 },
	{ chave: '181_365', rotulo: '181 a 365 dias', de: 181, ate: 365 },
	{ chave: '365', rotulo: 'Mais de 365 dias', de: 366, ate: null },
	{ chave: 'nunca', rotulo: 'Nunca compraram', nunca: true },
];
const ATIVIDADES = {
	D: 'Distribuidora', I: 'Indústria', R: 'Revendedora', P: 'Prestadora de serviços', O: 'O.N.G.',
	M: 'Órgão público municipal', E: 'Órgão público estadual', F: 'Órgão público federal', U: 'Outro',
};
const SITUACOES = {
	ativos: "cad_clie.ATIVO = 'S' AND IFNULL(cad_clie.BLOQUEADO, 'N') <> 'S'",
	todos: "cad_clie.ATIVO = 'S'",
	bloqueados: "cad_clie.ATIVO = 'S' AND cad_clie.BLOQUEADO = 'S'",
};
const ORDENS = {
	valor: 'valor_historico', dias: 'dias_ordem', ultima: 'a.ultima', notas: 'notas', cliente: 'nome_ordem', vendedor: 'vendedor_nome', cidade: 'cad_clie.CIDADE', ticket: 'ticket',
};

const CAMINHO_394 = (codigo, funcao) => `Você não tem permissão para acessar a reativação de clientes.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${funcao} (${codigo})</small>`;

/** Faixa fixa de um cliente pelos dias sem comprar (null/undefined = nunca comprou). */
function faixaDe(dias) {
	if (dias === null || dias === undefined || dias === '') return 'nunca';
	const d = Number(dias);
	return (FAIXAS.find((f) => !f.nunca && d >= f.de && (f.ate === null || d <= f.ate)) || FAIXAS[0]).chave;
}

/** Situação pelos dias sem comprar e os parâmetros da empresa. */
function situacaoDe(dias, { risco, inativo }) {
	if (dias === null || dias === undefined || dias === '') return 'nunca';
	const d = Number(dias);
	if (d <= risco) return 'ativo';
	if (d <= inativo) return 'risco';
	return 'inativo';
}

/** Meses de base da média mensal (12 meses antes da última compra, ou desde a primeira, se ela é mais recente). */
function mesesBase(primeira, ultima) {
	if (!primeira || !ultima) return 12;
	const a = new Date(`${String(primeira).slice(0, 10)}T12:00:00`);
	const b = new Date(`${String(ultima).slice(0, 10)}T12:00:00`);
	const meses = (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth()) + 1;
	return Math.min(12, Math.max(1, meses));
}

/**
 * Valor que o cliente deixou de comprar: média mensal dos 12 meses antes da última compra × meses parado, com teto
 * de 12 meses (dias sem comprar ÷ 30,44, no máximo 12). Só para os inativos (acima dos dias de inativo).
 */
function valorParado({ valor_historico: historico, primeira, ultima, dias }) {
	const media = n(historico) / mesesBase(primeira, ultima);
	return r2(media * Math.min(n(dias) / DIAS_MES, MESES_PARADO_MAX));
}

/** Dias de risco e de inativo da empresa (escolhida ou a do login); valores inválidos voltam ao padrão. */
async function parametros(filial) {
	let empresa = n(filial);
	if (!empresa) {
		const e = await parametrosCliente.empresaDoLogin().catch(() => null);
		empresa = e ? n(e.filial) : 0;
	}
	let risco = PADRAO_RISCO;
	let inativo = PADRAO_INATIVO;
	const colunas = await parametrosCliente.colunasExistentes('empresa_parametros', ['reativacao_dias_risco', 'reativacao_dias_inativo']).catch(() => []);
	if (empresa && colunas.length === 2) {
		const [p] = await consultar(`SELECT reativacao_dias_risco risco, reativacao_dias_inativo inativo FROM ${bancoEmpresa.banco('principal')}.empresa_parametros WHERE empresa_id = :e`, { e: empresa });
		if (p) { risco = n(p.risco) || PADRAO_RISCO; inativo = n(p.inativo) || PADRAO_INATIVO; }
	}
	if (!(risco >= 1 && inativo > risco)) { risco = PADRAO_RISCO; inativo = PADRAO_INATIVO; }
	return { empresa, risco, inativo };
}

/** Permissões e contexto da requisição (403 sem 394.01; 403 com empresa não liberada). */
async function contexto(req) {
	const perm = await permissoes(req);
	if (!perm.acessar) return { erro: { status: 403, corpo: { message: CAMINHO_394(PERMISSAO.acessar, 'Acessar') } } };
	const filial = n(req.query.filial);
	const ctx = await compras.contexto(req, { filial });
	if (ctx.filialNegada) return { erro: { status: 403, corpo: { message: 'Esta empresa não está liberada para você.' } } };
	// No painel, a 394.01 libera as datas; vale só a 477.02 para clientes de outros vendedores
	ctx.verData = true;
	return { perm, ctx, filial, valores: !!perm.financeiro };
}

const lerSegmento = (v) => {
	const m = /^(ativ|cnae|midia|campanha):([A-Za-z0-9]{1,10})$/.exec(String(v || '').trim());
	return m ? { tipo: m[1], valor: m[2] } : null;
};

/**
 * Condição SQL (sobre cad_clie, apelido "cad_clie") dos filtros do painel. Com `lista`, também a faixa e o valor
 * mínimo da lista "Clientes para reativar". Usada pelo painel, pela lista, pela exportação e pelas Alterações
 * dinâmicas (filtro "reativacao"). Lança ErroFiltro com filtro inválido.
 */
async function condicaoClientes(req, f = {}, { lista = true, ctx = null, param = null } = {}) {
	const c = ctx || (await compras.contexto(req, { filial: n(f.filial) }));
	if (c.filialNegada) throw new ErroFiltro('Esta empresa não está liberada para você.');
	const p = param || await parametros(n(f.filial));
	const partes = ["IFNULL(cad_clie.CLIENTE_CONTATO, 'N') <> 'S'", SITUACOES[f.situacao] || SITUACOES.ativos];
	const repl = {};
	if (!c.veOutrosClientes) { partes.push('cad_clie.VENDEDOR = :reUsuario'); repl.reUsuario = c.userId; }
	const vendedor = String(f.vendedor ?? '').trim();
	if (vendedor !== '') { partes.push('cad_clie.VENDEDOR = :reVendedor'); repl.reVendedor = n(helper.verificarDecodificarPk(vendedor)); }
	if (/^[A-Z]{2}$/.test(String(f.estado || ''))) { partes.push('cad_clie.ESTADO = :reEstado'); repl.reEstado = f.estado; }
	const cidade = String(f.cidade || '').trim().slice(0, 60);
	if (cidade) { partes.push('cad_clie.CIDADE LIKE :reCidade'); repl.reCidade = `%${cidade.replace(/[\\%_]/g, '\\$&')}%`; }
	const rede = String(f.rede ?? '').trim();
	if (rede !== '') { partes.push('cad_clie.REDE_GRUPO = :reRede'); repl.reRede = n(rede); }
	const seg = lerSegmento(f.segmento);
	if (f.segmento && !seg) throw new ErroFiltro('Segmento inválido.');
	if (seg) {
		repl.reSegmento = seg.tipo === 'ativ' ? seg.valor.toUpperCase().slice(0, 1) : n(seg.valor);
		partes.push({
			ativ: 'cad_clie.ATIV_EMPR = :reSegmento',
			cnae: 'EXISTS (SELECT 1 FROM cli_ativ ca WHERE ca.CLIENTE = cad_clie.CODIGO AND ca.ATIVIDADE = :reSegmento)',
			midia: 'cad_clie.MIDIA_CRM_ID = :reSegmento',
			campanha: 'cad_clie.CAMPANHA_CRM_ID = :reSegmento',
		}[seg.tipo]);
	}
	if (lista) {
		const fil = c.filialNf;
		const ultima = compras.ultima('cad_clie.CODIGO', fil);
		const faixa = String(f.faixa ?? '').trim();
		const dias = `DATEDIFF(CURDATE(), ${ultima})`;
		if (faixa === '') { partes.push(`${dias} > :reRisco`); repl.reRisco = p.risco; }
		else if (faixa === 'nunca') partes.push(`NOT EXISTS (SELECT 1 ${compras.DE(fil)} AND nf.CODIGO_CLI_FOR = cad_clie.CODIGO)`);
		else if (faixa !== 'todos') {
			const fx = FAIXAS.find((x) => x.chave === faixa && !x.nunca);
			if (!fx) throw new ErroFiltro('Faixa de dias inválida.');
			partes.push(fx.ate === null ? `${dias} >= ${fx.de}` : `${dias} BETWEEN ${fx.de} AND ${fx.ate}`);
		}
		const minimo = Number(String(f.valor_minimo ?? '').replace(',', '.'));
		if (f.valor_minimo !== undefined && f.valor_minimo !== '' && minimo > 0) {
			// Pela tabela derivada (uma passada nas notas), não por subconsulta por cliente
			partes.push(`cad_clie.CODIGO IN (SELECT h.cliente FROM (${compras.HISTORICO(fil)}) h WHERE h.valor >= :reMinimo)`);
			repl.reMinimo = minimo;
		}
	}
	if (f.avancado) {
		const compilado = compilar(f.avancado, filtrosCliente.campos(c), { permitido: await filtrosCliente.permitido(req) });
		if (compilado.sql) partes.push(`(${sqlComValores(compilado, (v) => publico.escape(v))})`);
	}
	return { where: partes.map((x) => `(${x})`).join(' AND '), repl };
}

function responderErro(res, erro, rotulo) {
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	if (erro instanceof SyntaxError) return res.status(422).json({ message: 'Filtro inválido.' });
	console.error(`Erro em clientes_reativacao (${rotulo}):`, erro);
	return res.status(500).json({ message: 'Erro ao montar a reativação de clientes.' });
}

const nomeCliente = (l) => (/[\p{L}\p{N}]/u.test(String(l.apelido || '')) ? String(l.apelido).trim() : String(l.nome || '').trim());
const iso = (d) => (d ? String(d instanceof Date ? d.toISOString() : d).slice(0, 10) : null);
const p2 = (x) => String(x).padStart(2, '0');
const isoLocal = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;

/** Fim de cada um dos últimos 12 meses (o atual até hoje). */
function fimDosMeses(hoje = new Date()) {
	const lista = [];
	for (let i = 11; i >= 0; i--) {
		const fim = i === 0 ? hoje : new Date(hoje.getFullYear(), hoje.getMonth() - i + 1, 0);
		lista.push(isoLocal(fim));
	}
	return lista;
}

/** Junta as linhas por cliente nos indicadores, faixas e quebras (função pura, testada sem banco). */
function resumir(linhas, p, { valores = true, rotulos = {} } = {}) {
	const ind = { carteira: linhas.length, ativos: 0, risco: 0, inativos: 0, nunca: 0, valor_parado: 0, valor_parado_clientes: 0 };
	// Map (e não objeto): a chave '365' viraria a primeira de um objeto
	const faixas = new Map(FAIXAS.map((f) => [f.chave, { chave: f.chave, rotulo: f.rotulo, clientes: 0 }]));
	const quebras = { vendedor: {}, estado: {}, cidade: {}, rede: {}, ativ: {}, cnae: {}, midia: {}, campanha: {} };
	const somar = (grupo, chave, rotulo) => {
		const k = chave === null || chave === undefined || chave === '' || chave === 0 ? '' : String(chave);
		if (!grupo[k]) grupo[k] = { chave: k, rotulo: rotulo || '', clientes: 0 };
		grupo[k].clientes++;
	};
	for (const l of linhas) {
		const dias = l.ultima ? n(l.dias) : null;
		const sit = situacaoDe(dias, p);
		ind[{ ativo: 'ativos', risco: 'risco', inativo: 'inativos', nunca: 'nunca' }[sit]]++;
		faixas.get(faixaDe(dias)).clientes++;
		if (sit === 'inativo') {
			ind.valor_parado += valorParado({ ...l, dias });
			ind.valor_parado_clientes++;
			somar(quebras.vendedor, l.vendedor, l.vendedor_nome || '');
			somar(quebras.estado, l.estado, l.estado);
			somar(quebras.cidade, l.cidade ? `${l.cidade} - ${l.estado || ''}` : '', l.cidade ? `${l.cidade}${l.estado ? ` - ${l.estado}` : ''}` : '');
			somar(quebras.rede, l.rede, l.rede_nome || '');
			somar(quebras.ativ, l.ativ_empr, ATIVIDADES[l.ativ_empr] || l.ativ_empr || '');
			somar(quebras.cnae, l.cnae, l.cnae_nome || '');
			somar(quebras.midia, l.midia, l.midia_nome || '');
			somar(quebras.campanha, l.campanha, l.campanha_nome || '');
		}
	}
	ind.valor_parado = valores ? r2(ind.valor_parado) : null;
	const SEM = { vendedor: 'Sem vendedor', estado: 'Sem UF', cidade: 'Sem cidade', rede: 'Sem rede/grupo', ativ: 'Sem atividade', cnae: 'Sem atividade/CNAE', midia: 'Sem mídia', campanha: 'Sem campanha' };
	const lista = (grupo, nome) => Object.values(grupo)
		.map((g) => ({ ...g, rotulo: g.chave === '' ? SEM[nome] : (g.rotulo || (rotulos[nome] && rotulos[nome][g.chave]) || g.chave) }))
		.sort((a, b) => b.clientes - a.clientes || String(a.rotulo).localeCompare(String(b.rotulo)));
	return {
		indicadores: ind,
		faixas: [...faixas.values()],
		quebras: Object.fromEntries(Object.keys(quebras).map((k) => [k, lista(quebras[k], k).slice(0, 15)])),
	};
}

/** Classificação por mês (ativos × em risco × inativos × nunca) a partir das contagens da consulta. */
function evolucaoMensal(meses, contagens, linhas) {
	return meses.map((fim) => {
		const c = contagens.find((x) => iso(x.fim) === fim) || {};
		// Na carteira do mês: cadastrado até o fim do mês ou que já tinha comprado (a data de cadastro pode faltar ou ser posterior)
		const carteira = linhas.filter((l) => !l.cadastro || iso(l.cadastro) <= fim || (l.primeira && iso(l.primeira) <= fim));
		const compradores = carteira.filter((l) => l.primeira && iso(l.primeira) <= fim).length;
		const ativos = n(c.ativos);
		const recentes = n(c.recentes);
		return { mes: fim.slice(0, 7), fim, ativos, risco: Math.max(0, recentes - ativos), inativos: Math.max(0, compradores - recentes), nunca: Math.max(0, carteira.length - compradores) };
	});
}

const DE_CLIENTES = () => `FROM ${PUB()}.cad_clie cad_clie`;

/** GET /clientes_reativacao — painel. */
module.exports.painel = async function (req, res) {
	try {
		const base = await contexto(req);
		if (base.erro) return res.status(base.erro.status).json(base.erro.corpo);
		const { ctx, filial, valores } = base;
		const q = req.query;
		const p = await parametros(filial);
		const periodo = [30, 90, 180, 365].includes(n(q.periodo_reativados)) ? n(q.periodo_reativados) : 90;
		const chave = `${bancoEmpresa.chave()}|${req.userId}|${JSON.stringify(ctx)}|${valores}|${p.risco}|${p.inativo}|${periodo}|${['vendedor', 'estado', 'cidade', 'rede', 'segmento', 'situacao', 'avancado'].map((k) => q[k] || '').join('|')}`;
		const guardado = cache.get(chave);
		if (guardado && Date.now() - guardado.quando < CACHE_MS && q.atualizar !== '1') return res.json(guardado.dados);

		const cond = await condicaoClientes(req, { ...q, filial }, { lista: false, ctx, param: p });
		const fil = ctx.filialNf;
		const pri = bancoEmpresa.banco('principal');
		const linhas = await consultar(`
			SELECT cad_clie.CODIGO codigo, cad_clie.VENDEDOR vendedor, COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) vendedor_nome,
			       TRIM(cad_clie.ESTADO) estado, TRIM(cad_clie.CIDADE) cidade, cad_clie.REDE_GRUPO rede, TRIM(r.NOME) rede_nome,
			       cad_clie.ATIV_EMPR ativ_empr, cad_clie.MIDIA_CRM_ID midia, cad_clie.CAMPANHA_CRM_ID campanha,
			       (SELECT ca.ATIVIDADE FROM cli_ativ ca WHERE ca.CLIENTE = cad_clie.CODIGO ORDER BY ca.SEQUENCIA LIMIT 1) cnae,
			       IF(cad_clie.DATA_CADASTRO > '1900-01-01', cad_clie.DATA_CADASTRO, NULL) cadastro,
			       a.primeira, a.ultima, a.notas, a.total, DATEDIFF(CURDATE(), a.ultima) dias, IFNULL(h.valor, 0) valor_historico
			  ${DE_CLIENTES()}
			  LEFT JOIN cad_vend v ON v.CODIGO = cad_clie.VENDEDOR AND cad_clie.VENDEDOR > 0
			  LEFT JOIN redes_grupos r ON r.CODIGO = cad_clie.REDE_GRUPO AND cad_clie.REDE_GRUPO > 0
			  LEFT JOIN (${compras.AGREGADO(fil)}) a ON a.cliente = cad_clie.CODIGO
			  LEFT JOIN (${compras.HISTORICO(fil)}) h ON h.cliente = cad_clie.CODIGO
			 WHERE ${cond.where}`, cond.repl);

		// Nomes de atividade/CNAE, mídias e campanhas
		const nomes = async (sql) => Object.fromEntries((await consultar(sql).catch(() => [])).map((l) => [String(l.k), String(l.v || '').trim()]));
		const [cnaes, midias, campanhas] = await Promise.all([
			nomes('SELECT CODIGO k, DESCRICAO v FROM cad_ativ'),
			nomes(`SELECT id k, descricao v FROM ${pri}.crm_midias`),
			nomes(`SELECT id k, descricao v FROM ${pri}.crm_campanhas`),
		]);
		const resumo = resumir(linhas, p, { valores, rotulos: { cnae: cnaes, midia: midias, campanha: campanhas } });

		// Evolução mensal: quem comprou dentro do limite de risco (ativos) e do de inativo, no fim de cada mês
		const meses = fimDosMeses();
		const tabelaMeses = meses.map((m) => `SELECT DATE('${m}') fim`).join(' UNION ALL ');
		const contagens = await consultar(`
			SELECT m.fim, COUNT(DISTINCT IF(nf.DATA_EMISSAO > m.fim - INTERVAL :risco DAY, nf.CODIGO_CLI_FOR, NULL)) ativos, COUNT(DISTINCT nf.CODIGO_CLI_FOR) recentes
			  FROM (${tabelaMeses}) m
			  JOIN ${pri}.cad_nf nf ON nf.DATA_EMISSAO > m.fim - INTERVAL :inativo DAY AND nf.DATA_EMISSAO <= m.fim
			  ${compras.TRANSACAO()}
			  JOIN ${PUB()}.cad_clie cad_clie ON cad_clie.CODIGO = nf.CODIGO_CLI_FOR
			 WHERE ${compras.CONDICAO()}${fil} AND ${cond.where}
			 GROUP BY m.fim`, { ...cond.repl, risco: p.risco, inativo: p.inativo });
		const evolucao = evolucaoMensal(meses, contagens, linhas);

		// Reativados no período: compraram de novo depois de mais que os dias de inativo parados
		const [reat] = await consultar(`
			SELECT COUNT(DISTINCT x.cliente) clientes, COALESCE(SUM(x.valor), 0) valor
			  FROM (SELECT nf.CODIGO_CLI_FOR cliente, nf.TOTAL_NF valor, nf.DATA_EMISSAO data,
			               (SELECT MAX(u.DATA_EMISSAO) ${compras.DE(fil.replace(/\bnf\./g, 'u.'), 'u', 'tu')} AND u.CODIGO_CLI_FOR = nf.CODIGO_CLI_FOR AND u.DATA_EMISSAO < nf.DATA_EMISSAO) anterior
			          ${compras.DE(fil)} AND nf.DATA_EMISSAO > CURDATE() - INTERVAL :periodo DAY
			           AND nf.CODIGO_CLI_FOR IN (SELECT cad_clie.CODIGO ${DE_CLIENTES()} WHERE ${cond.where})) x
			 WHERE x.anterior IS NOT NULL AND DATEDIFF(x.data, x.anterior) > :inativo`, { ...cond.repl, periodo, inativo: p.inativo });

		const dados = {
			parametros: { dias_risco: p.risco, dias_inativo: p.inativo, empresa: p.empresa },
			periodo_reativados: periodo,
			permissoes: { valores, ve_outros_clientes: ctx.veOutrosClientes, ve_datas_outros: ctx.verOutros },
			indicadores: {
				...resumo.indicadores,
				reativados: n(reat && reat.clientes),
				reativados_valor: valores ? r2(reat && reat.valor) : null,
			},
			faixas: resumo.faixas,
			evolucao,
			quebras: resumo.quebras,
			gerado_em: new Date().toISOString(),
		};
		cache.set(chave, { quando: Date.now(), dados });
		if (cache.size > 200) cache.delete(cache.keys().next().value);
		res.json(dados);
	} catch (erro) {
		responderErro(res, erro, 'painel');
	}
};

/** GET /clientes_reativacao/lista — "Clientes para reativar" (paginada; limit=-1 traz todos, para a exportação). */
module.exports.lista = async function (req, res) {
	try {
		const base = await contexto(req);
		if (base.erro) return res.status(base.erro.status).json(base.erro.corpo);
		const { ctx, filial, valores } = base;
		const q = req.query;
		const p = await parametros(filial);
		const cond = await condicaoClientes(req, { ...q, filial }, { lista: true, ctx, param: p });
		const [{ total }] = await consultar(`SELECT COUNT(*) total ${DE_CLIENTES()} WHERE ${cond.where}`, cond.repl);
		if (q.somente_total === '1') return res.json({ total: n(total) });

		let campo = valores ? 'valor' : 'notas';
		let direcao = 'DESC';
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			if (pedida && ORDENS[pedida.campo] && (valores || !['valor', 'ticket'].includes(pedida.campo))) {
				campo = pedida.campo;
				direcao = String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
			}
		} catch (e) { /* ordem inválida: padrão */ }
		const limit = n(q.limit) === -1 ? 100000 : Math.min(Math.max(n(q.limit) || 25, 1), 1000);
		const offset = Math.max(n(q.offset), 0);
		const fil = ctx.filialNf;
		// Datas de clientes de outros vendedores só com 477.02: sem ela, a ordem por dias/última compra não os revela
		const veData = ctx.verOutros ? '1 = 1' : `cad_clie.VENDEDOR = ${n(ctx.userId)}`;
		const linhas = await consultar(`
			SELECT cad_clie.CODIGO codigo, TRIM(cad_clie.NOME) nome, TRIM(cad_clie.APELIDO) apelido, TRIM(cad_clie.CIDADE) cidade, TRIM(cad_clie.ESTADO) estado,
			       cad_clie.VENDEDOR vendedor_id, COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) vendedor_nome,
			       TRIM(cad_clie.CELULAR) celular, TRIM(cad_clie.TELEFONE_COM) telefone, TRIM(cad_clie.TELEFONE_RES) telefone_res,
			       IF(cad_clie.BLOQUEADO = 'S', 'S', 'N') bloqueado, IF(cad_clie.NAO_RECEBER_WHATSAPP = 'S', 'S', 'N') nao_receber_whatsapp,
			       a.primeira, a.ultima, IFNULL(a.notas, 0) notas, IFNULL(a.total, 0) total, DATEDIFF(CURDATE(), a.ultima) dias,
			       IFNULL(h.valor, 0) valor_historico, IF(a.notas > 0, a.total / a.notas, 0) ticket,
			       IF(${veData}, IFNULL(DATEDIFF(CURDATE(), a.ultima), 999999), -1) dias_ordem,
			       COALESCE(NULLIF(TRIM(cad_clie.APELIDO), ''), TRIM(cad_clie.NOME)) nome_ordem
			  ${DE_CLIENTES()}
			  LEFT JOIN cad_vend v ON v.CODIGO = cad_clie.VENDEDOR AND cad_clie.VENDEDOR > 0
			  LEFT JOIN (${compras.AGREGADO(fil)}) a ON a.cliente = cad_clie.CODIGO
			  LEFT JOIN (${compras.HISTORICO(fil)}) h ON h.cliente = cad_clie.CODIGO
			 WHERE ${cond.where}
			 ORDER BY ${campo === 'ultima' ? `IF(${veData}, a.ultima, NULL)` : ORDENS[campo]} ${direcao}, cad_clie.CODIGO
			 LIMIT ${offset}, ${limit}`, cond.repl);

		const data = linhas.map((l) => {
			const veDataCliente = compras.veDataDo(ctx, l.vendedor_id);
			const dias = l.ultima ? n(l.dias) : null;
			return {
				codigo: helper.verificarCodificarPk(l.codigo), nome: l.nome, apelido: l.apelido, titulo: nomeCliente(l),
				cidade: l.cidade, estado: l.estado, vendedor_id: helper.verificarCodificarPk(l.vendedor_id), vendedor_nome: l.vendedor_nome || '',
				celular: l.celular, telefone: l.telefone, telefone_res: l.telefone_res, bloqueado: l.bloqueado, nao_receber_whatsapp: l.nao_receber_whatsapp,
				ultima: veDataCliente ? iso(l.ultima) : null, dias: veDataCliente ? dias : null, data_bloqueada: !veDataCliente,
				faixa: veDataCliente ? faixaDe(dias) : null, situacao: veDataCliente ? situacaoDe(dias, p) : null,
				notas: n(l.notas),
				valor_historico: valores ? r2(l.valor_historico) : null, ticket: valores ? r2(l.ticket) : null, total: valores ? r2(l.total) : null,
				valor_parado: valores && veDataCliente && situacaoDe(dias, p) === 'inativo' ? valorParado({ ...l, dias }) : null,
			};
		});
		res.json({ total: n(total), data, parametros: { dias_risco: p.risco, dias_inativo: p.inativo }, permissoes: { valores, ve_datas_outros: ctx.verOutros } });
	} catch (erro) {
		responderErro(res, erro, 'lista');
	}
};

/** GET /clientes_reativacao/opcoes — listas dos filtros e os parâmetros da empresa. */
module.exports.opcoes = async function (req, res) {
	try {
		const base = await contexto(req);
		if (base.erro) return res.status(base.erro.status).json(base.erro.corpo);
		const { ctx, filial, valores } = base;
		const pri = bancoEmpresa.banco('principal');
		const liberadas = await filiais.permitidas(req);
		const crm = (tabela) => consultar(`SELECT id valor, IF(COALESCE(ativo, 1) = 0, CONCAT(TRIM(descricao), ' (inativo)'), TRIM(descricao)) texto
			FROM ${pri}.${tabela} WHERE TRIM(descricao) <> '' ORDER BY COALESCE(ativo, 1) = 0, descricao`).catch(() => []);
		const [empresas, vendedores, redes, cnaes, midias, campanhas, p] = await Promise.all([
			consultar(`SELECT FILIAL codigo, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NULLIF(TRIM(NOME_REDUZ), ''), TRIM(RAZAO_SOCIAL)) nome FROM ${pri}.empresas
				WHERE COALESCE(ATIVO, 'S') <> 'N'${liberadas === null ? '' : liberadas.length ? ` AND FILIAL IN (${liberadas.join(',')})` : ' AND 1 = 0'} ORDER BY FILIAL`).catch(() => []),
			ctx.veOutrosClientes
				? consultar(`SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(COALESCE(NULLIF(TRIM(APELIDO), ''), TRIM(NOME)), ' (inativo)'), COALESCE(NULLIF(TRIM(APELIDO), ''), TRIM(NOME))) texto
					FROM cad_vend WHERE COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO)) <> '' ORDER BY ATIVO = 'N', 2`).catch(() => [])
				: [],
			consultar(`SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(TRIM(NOME), ' (inativa)'), TRIM(NOME)) texto FROM redes_grupos WHERE TRIM(NOME) <> '' ORDER BY ATIVO = 'N', NOME`).catch(() => []),
			// Só as atividades/CNAE usadas por algum cliente (a tabela tem milhares)
			consultar('SELECT a.CODIGO valor, TRIM(a.DESCRICAO) texto FROM cad_ativ a WHERE EXISTS (SELECT 1 FROM cli_ativ ca WHERE ca.ATIVIDADE = a.CODIGO) ORDER BY a.DESCRICAO').catch(() => []),
			crm('crm_midias'), crm('crm_campanhas'),
			parametros(filial),
		]);
		res.json({
			empresas,
			vendedores: vendedores.map((v) => ({ ...v, valor: helper.verificarCodificarPk(v.valor) })),
			redes,
			segmentos: {
				ativ: Object.entries(ATIVIDADES).map(([valor, texto]) => ({ valor, texto })),
				cnae: cnaes, midia: midias, campanha: campanhas,
			},
			faixas: FAIXAS.map(({ chave, rotulo }) => ({ chave, rotulo })),
			parametros: { dias_risco: p.risco, dias_inativo: p.inativo, empresa: p.empresa },
			permissoes: { valores, ve_outros_clientes: ctx.veOutrosClientes, ve_datas_outros: ctx.verOutros },
		});
	} catch (erro) {
		responderErro(res, erro, 'opções');
	}
};

module.exports.condicaoClientes = condicaoClientes;
module.exports.FAIXAS = FAIXAS;
module.exports.faixaDe = faixaDe;
module.exports.situacaoDe = situacaoDe;
module.exports.mesesBase = mesesBase;
module.exports.valorParado = valorParado;
module.exports.MESES_PARADO_MAX = MESES_PARADO_MAX;
module.exports.resumir = resumir;
module.exports.evolucaoMensal = evolucaoMensal;
module.exports.fimDosMeses = fimDosMeses;
module.exports.parametros = parametros;
