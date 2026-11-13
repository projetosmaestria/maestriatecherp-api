const b = require('../../financeiro/baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const cat = require('./catalogo');

/*
 * Leituras dos tipos de veículo: a listagem com o uso de cada tipo e o tipo com os veículos que o usam. O ID 0 é o
 * "sem tipo" e não aparece (como no desktop).
 */

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000;
const MAX_VEICULOS = 20;
const PUB = () => b.PUB();

/**
 * O que o banco tem: { valorKm, veiculos, previsoes, cargas }. Bancos sem a atualização do desktop não têm a coluna
 * VALOR_KM, a coluna TIPO_VEICULO_ID dos veículos ou as tabelas da previsão de viagem e da carga do produto por tipo.
 * Conferido uma vez por empresa.
 */
const cacheEstrutura = bancoEmpresa.porEmpresa(() => ({}));
async function estrutura() {
	const cache = cacheEstrutura();
	if (!cache.est) {
		const prefixo = bancoEmpresa.prefixo();
		const colunas = await b.consultar(`SELECT TABLE_SCHEMA AS s, TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS
			WHERE (TABLE_SCHEMA = :pub AND ((TABLE_NAME = 'cad_tipoveiculo' AND COLUMN_NAME = 'VALOR_KM') OR (TABLE_NAME = 'cad_veic' AND COLUMN_NAME = 'TIPO_VEICULO_ID')))
			   OR (TABLE_SCHEMA = :pri AND TABLE_NAME IN ('previsao_viagem_orcamento', 'carga_produto_tipoveiculo') AND COLUMN_NAME = 'TIPO_VEICULO_ID')`,
		{ pub: `${prefixo}_publico`, pri: `${prefixo}_principal` });
		const tem = (t, c) => colunas.some((x) => x.t === t && x.c === c);
		cache.est = {
			valorKm: tem('cad_tipoveiculo', 'VALOR_KM'), veiculos: tem('cad_veic', 'TIPO_VEICULO_ID'),
			previsoes: tem('previsao_viagem_orcamento', 'TIPO_VEICULO_ID'), cargas: tem('carga_produto_tipoveiculo', 'TIPO_VEICULO_ID'),
		};
	}
	return cache.est;
}
const temValorKm = async () => (await estrutura()).valorKm;
const selecaoUsos = (est) => cat.USOS(est).map((u) => `, ${u.sql} AS ${u.chave}`).join('');

async function condicoes(q) {
	const where = ['t.ID <> 0'];
	const repl = {};
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10).forEach((p, i) => {
		repl[`t${i}`] = `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		const ou = [`t.DESCRICAO LIKE :t${i}`];
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`t.ID = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	if (q.avancado) {
		const compilado = compilar(q.avancado, cat.campos(await estrutura()), { permitido: () => true });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => db_financeiro.escape(v)));
	}
	return { where: where.join(' AND '), repl };
}

function ordem(q, extras, est) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		const ords = cat.ORDENACOES();
		if (!est.veiculos) delete ords.veiculos;
		if (!est.valorKm) delete ords.valor_km;
		if (pedida && ords[pedida.campo]) return `${ords[pedida.campo].map((c) => `${c} ${direcao}`).join(', ')}, t.ID ${direcao}`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, t.ID ${direcao}`;
	} catch (e) { /* ordem inválida: a do desktop */ }
	return 't.DESCRICAO, t.ID';
}

/** Uso do tipo: { veiculos, previsoes, cargas, texto }. */
function uso(l) {
	const n = (k) => Number(l[k]) || 0;
	const partes = cat.USOS().filter((u) => n(u.chave)).map((u) => `${n(u.chave).toLocaleString('pt-BR')} ${u.rotulo}`);
	return { veiculos: n('veiculos'), previsoes: n('previsoes'), cargas: n('cargas'), texto: partes.join(', ') || 'Sem uso' };
}

/** Listagem: { total, valor_km (o banco tem o campo?), data }. */
async function listar(q, { extras = [] } = {}) {
	const est = await estrutura();
	const comKm = est.valorKm;
	const cond = await condicoes(q);
	const catalogo = cat.colunas(est);
	const [contagem] = await b.consultar(`SELECT COUNT(*) AS total FROM ${PUB()}.cad_tipoveiculo t WHERE ${cond.where}`, cond.repl);
	const total = Number(contagem.total);
	if (q.somente_total === '1') return { total };
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_LISTA) : LIMITE_EXPORTACAO;
	const extrasValidos = extras.filter((c) => catalogo[c] && catalogo[c].sql);
	const linhas = await b.consultar(`SELECT t.ID, t.DESCRICAO, ${comKm ? 'COALESCE(t.VALOR_KM, 0)' : '0'} AS VALOR_KM ${selecaoUsos(est)}
			${extrasValidos.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
		FROM ${PUB()}.cad_tipoveiculo t WHERE ${cond.where} ORDER BY ${ordem(q, extrasValidos, est)}
		LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.repl);
	return {
		total, valor_km: comKm,
		data: linhas.map((l) => ({
			codigo: Number(l.ID), descricao: l.DESCRICAO, valor_km: comKm ? b.r2(l.VALOR_KM) : null, uso: uso(l),
			...Object.fromEntries(extrasValidos.map((c) => [`col_${c}`, l[`col_${c}`]])),
		})),
	};
}

/** Tipo gravado (para a gravação e o log). null se não existe. */
async function bruto(id, t = null, { travar = false } = {}) {
	const comKm = await temValorKm();
	const [l] = await b.consultar(`SELECT ID, DESCRICAO, ${comKm ? 'COALESCE(VALOR_KM, 0)' : '0'} AS VALOR_KM FROM ${PUB()}.cad_tipoveiculo
		WHERE ID = :id AND ID <> 0 ${travar ? 'FOR UPDATE' : ''}`, { id: Number(id) || 0 }, t);
	return l || null;
}

/** Tipo completo para a tela: dados, uso e os primeiros veículos que o usam. */
async function ler(id, t = null) {
	const est = await estrutura();
	const comKm = est.valorKm;
	const [l] = await b.consultar(`SELECT t.ID, t.DESCRICAO, ${comKm ? 'COALESCE(t.VALOR_KM, 0)' : '0'} AS VALOR_KM ${selecaoUsos(est)}
		FROM ${PUB()}.cad_tipoveiculo t WHERE t.ID = :id AND t.ID <> 0`, { id: Number(id) || 0 }, t);
	if (!l) return null;
	const veiculos = Number(l.veiculos) ? await b.consultar(`SELECT v.CODIGO AS codigo, TRIM(v.PLACA) AS placa,
		CONCAT_WS(' · ', CONCAT('Frota ', NULLIF(TRIM(v.FROTA), '')), NULLIF(TRIM(v.ANO), '')) AS detalhe FROM ${PUB()}.cad_veic v
		WHERE v.TIPO_VEICULO_ID = :id ORDER BY v.PLACA, v.CODIGO LIMIT ${MAX_VEICULOS}`, { id: l.ID }, t) : [];
	return {
		codigo: Number(l.ID), descricao: l.DESCRICAO, valor_km: comKm ? b.r2(l.VALOR_KM) : null, tem_valor_km: comKm, uso: uso(l),
		veiculos: veiculos.map((v) => ({ codigo: Number(v.codigo), placa: v.placa || '', detalhe: v.detalhe || '' })),
	};
}

/** Uso de cada tipo: Map código → ['2 veículo(s)', ...] (só os em uso). */
async function usos(ids, t = null) {
	const linhas = await b.consultar(`SELECT t.ID ${selecaoUsos(await estrutura())} FROM ${PUB()}.cad_tipoveiculo t WHERE t.ID IN (:ids)`, { ids }, t);
	const mapa = new Map();
	for (const l of linhas) {
		const u = uso(l);
		if (u.veiculos || u.previsoes || u.cargas) mapa.set(Number(l.ID), u.texto);
	}
	return mapa;
}

module.exports = { LIMITE_LISTA, estrutura, temValorKm, listar, bruto, ler, usos };
