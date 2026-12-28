const b = require('../../financeiro/baixa/banco');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const cat = require('./catalogo');
const regras = require('./regras');

/*
 * Leituras das planilhas de emplacamento. `usuario` = { id, total }: supervisor e acesso restrito (total) veem tudo; os demais só
 * os das sub-regiões em que são o vendedor.
 */

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000;

/**
 * O que o usuário vê: tudo (supervisor e acesso restrito) ou as sub-regiões em que ele é o vendedor (Cadastros > Sub-regiões).
 * O emplacamento ainda sem sub-região aparece para os vendedores que atendem a cidade.
 */
function visiveis(usuario) {
	if (usuario.total) return 'TRUE';
	const id = parseInt(usuario.id, 10) || 0;
	if (!id) return 'FALSE';
	const minhas = `SELECT s.CODIGO FROM ${b.PUB()}.subregioes s WHERE s.VENDEDOR_ID = ${id}`;
	return `(t.subregiao_id IN (${minhas}) OR (COALESCE(t.subregiao_id, 0) = 0 AND t.codigo_municipio IN (SELECT c.IBGE FROM ${b.PUB()}.subregiao_cidades c WHERE c.SUBREGIAO_ID IN (${minhas}))))`;
}

function condicoes(q, usuario) {
	const where = [visiveis(usuario)];
	const repl = {};
	for (const [parametro, comparacao, nome] of [['mes_de', '>=', 'de'], ['mes_ate', '<=', 'ate']]) {
		if (/^\d{4}-\d{2}$/.test(q[parametro] || '')) { where.push(`t.mes_emplacamentos ${comparacao} :${nome}`); repl[nome] = `${q[parametro]}-${nome === 'de' ? '01' : '31'}`; }
	}
	if (['0', '1', '2'].includes(String(q.situacao ?? ''))) { where.push(`${cat.SITUACAO} = :situacao`); repl.situacao = Number(q.situacao); }
	if (Number(q.subregiao) > 0) { where.push('t.subregiao_id = :subregiao'); repl.subregiao = Number(q.subregiao); }
	if (/^[A-Za-z]{2}$/.test(q.estado || '')) { where.push('t.estado = :estado'); repl.estado = String(q.estado).toUpperCase(); }
	const chassis = String(q.chassis || '').split(',').map((c) => c.trim()).filter(Boolean).slice(0, 1000);
	if (chassis.length) { where.push('t.chassi IN (:chassis)'); repl.chassis = chassis; }
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10).forEach((p, i) => {
		repl[`t${i}`] = `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		where.push(`(${['chassi', 'placa', 'produto', 'marca_modelo', 'proprietario', 'documento', 'cidade', 'municipio'].map((c) => `t.${c} LIKE :t${i}`).join(' OR ')})`);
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
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		const ords = cat.ORDENACOES();
		if (pedida && Object.prototype.hasOwnProperty.call(ords, pedida.campo)) return `${ords[pedida.campo]} ${direcao}, t.chassi`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, t.chassi`;
	} catch (e) { /* ordem inválida: a padrão */ }
	return 't.mes_emplacamentos DESC, t.chassi';
}

const daLista = (l) => ({
	chassi: l.chassi, mes: String(l.mes_emplacamentos || '').slice(0, 10), placa: l.placa || '', produto: l.produto || '', marca_modelo: l.marca_modelo || '',
	fabricante: l.fabricante || '', proprietario: l.proprietario || '', documento: l.documento || '', cidade: l.cidade || '', estado: l.estado || '',
	situacao: Number(l.situacao) || 0, situacao_nome: regras.SITUACOES[Number(l.situacao) || 0] || 'Pendente', motivo: l.motivo_vendas_perdidas || '',
	subregiao: Number(l.subregiao_id) || null, subregiao_nome: l.subregiao_nome || '',
});

/** Listagem: { total, data } (com os totais por situação quando `resumo=1`). */
async function listar(q, usuario, { extras = [] } = {}) {
	const cond = condicoes(q, usuario);
	const [c] = await b.consultar(`SELECT COUNT(*) AS total, COALESCE(SUM(${cat.SITUACAO} = 1), 0) AS vendidos, COALESCE(SUM(${cat.SITUACAO} = 2), 0) AS perdidos
		FROM ${cat.TABELA()} t WHERE ${cond.where}`, cond.repl);
	const total = Number(c.total);
	if (q.somente_total === '1') return { total };
	const catalogo = cat.colunas();
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_LISTA) : LIMITE_EXPORTACAO;
	const extrasValidos = extras.filter((e) => catalogo[e] && catalogo[e].sql);
	const linhas = await b.consultar(`SELECT t.*, ${cat.SUBREGIAO()} AS subregiao_nome ${extrasValidos.map((e) => `, ${catalogo[e].sql} AS col_${e}`).join('')}
		FROM ${cat.TABELA()} t WHERE ${cond.where} ORDER BY ${ordem(q, extrasValidos)} LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.repl);
	const vendidos = Number(c.vendidos);
	const perdidos = Number(c.perdidos);
	return {
		total, situacoes: { pendentes: total - vendidos - perdidos, vendidos, perdidos },
		data: linhas.map((l) => ({ ...daLista(l), ...Object.fromEntries(extrasValidos.map((e) => [`col_${e}`, l[`col_${e}`]])) })),
	};
}

/** Registros gravados que o usuário pode ver, com trava opcional: Map chassi → linha. */
async function brutos(chassis, usuario, t = null, { travar = false } = {}) {
	const linhas = await b.consultar(`SELECT t.*, ${cat.SUBREGIAO()} AS subregiao_nome FROM ${cat.TABELA()} t WHERE t.chassi IN (:chassis) AND ${visiveis(usuario)} ${travar ? 'FOR UPDATE' : ''}`, { chassis }, t);
	return new Map(linhas.map((l) => [String(l.chassi).toUpperCase(), l]));
}

/** Emplacamento completo para a tela. null se não existe ou é da sub-região de outro vendedor. */
async function ler(chassi, usuario, t = null) {
	const l = (await brutos([String(chassi)], usuario, t)).get(String(chassi).toUpperCase());
	if (!l) return null;
	const limpos = (...campos) => campos.map((c) => regras.texto(l[c])).filter((v) => /[1-9a-z]/i.test(v));
	return {
		...daLista(l), codigo_municipio: l.codigo_municipio || null, regiao: l.regiao || '', uf: l.regiao_estado || '', municipio: l.municipio || '',
		familia: l.familia_produtos || '', tipo_veiculo: l.tipo_veiculo || '', quantidade: l.quant === null ? null : Number(l.quant), distribuidor: l.distribuidores || '',
		atividade: l.atividade_economica || '', endereco: l.endereco || '', bairro: l.bairro || '', cep: regras.cepDe(l.cep) || l.cep || '',
		telefones: [...new Set(limpos('cel_1', 'cel_2', 'cel_3', 'tel_1', 'tel_2', 'tel_3', 'tel_4', 'tel_5'))], emails: [...new Set(limpos('email_1', 'email_2'))],
		observacoes: l.observacoes || '',
	};
}

/** Listas dos filtros e do acompanhamento. */
async function opcoes(usuario) {
	const onde = visiveis(usuario);
	const [meses, estados, subregioes, minhas] = await Promise.all([
		b.consultar(`SELECT LEFT(t.mes_emplacamentos, 7) AS mes, COUNT(*) AS qtd FROM ${cat.TABELA()} t WHERE t.mes_emplacamentos <> '' AND ${onde} GROUP BY 1 ORDER BY 1 DESC`),
		b.consultar(`SELECT DISTINCT UPPER(TRIM(t.estado)) AS uf FROM ${cat.TABELA()} t WHERE TRIM(t.estado) <> '' AND ${onde} ORDER BY 1`),
		b.consultar(`SELECT s.CODIGO AS codigo, s.NOME AS nome, r.NOME AS regiao FROM ${b.PUB()}.subregioes s LEFT JOIN ${b.PUB()}.regioes r ON r.CODIGO = s.REGIAO ORDER BY r.NOME, s.NOME`),
		usuario.total ? [{ qtd: 1 }] : b.consultar(`SELECT COUNT(*) AS qtd FROM ${b.PUB()}.subregioes WHERE VENDEDOR_ID = :id`, { id: Number(usuario.id) || 0 }),
	]);
	return {
		meses: meses.map((m) => ({ mes: m.mes, quantidade: Number(m.qtd) })), estados: estados.map((e) => e.uf),
		subregioes: subregioes.map((s) => ({ codigo: Number(s.codigo), nome: s.nome, regiao: s.regiao || '' })),
		tem_subregiao: Number(minhas[0].qtd) > 0,
		situacoes: Object.entries(regras.SITUACOES).map(([codigo, nome]) => ({ codigo: Number(codigo), nome })), motivos: regras.MOTIVOS, ve_tudo: usuario.total,
	};
}

module.exports = { listar, ler, brutos, opcoes, visiveis };
