const b = require('../../fiscal/dfe/banco');
const filiais = require('../../../utils/filiais_usuario');
const unidades = require('../../estoque/unidades');
const { compilar, sqlComValores, ErroFiltro } = require('../../../utils/filtro_avancado');
const colunasGrid = require('../../../utils/colunas_grid');
const filtros = require('../../../controllers/contabil/estoque_sped_filtros');
const parametrosCliente = require('../../../utils/parametros_cliente');
const { ErroEstoqueSped, fimDoMes } = require('./index');
const { PRI, PUB, dataSql, transmitidas } = require('./leitura');
const { n, TIPOS_ESTOQUE, sugerirLeiaute } = require('./regras');
const { MOTIVOS } = require('./producao');
const { NOMES } = require('../../sped_fiscal/tipo_item');

/*
 * Estoque do bloco K: leitura para a tela (listagem, apuração, saldos e correções). O cálculo e a gravação ficam em
 * index.js.
 */

const { SQL, SITUACOES, ORIGENS } = filtros;
const LEIAUTES = { NAO_GERA: 'Não gera', ...filtros.LEIAUTES };
const texto = (v) => String(v ?? '').trim();
const dataHora = (c) => `DATE_FORMAT(${c}, '%Y-%m-%d %H:%i')`;
const curinga = (t) => `%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const pagina = (q, padrao) => {
	const limite = q.limit === undefined ? padrao : parseInt(q.limit, 10);
	return limite > 0 ? ` LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
};
const lista = (v, validos) => String(v || '').split(',').map((x) => x.trim().toUpperCase()).filter((x) => validos[x]);

const FROM = () => `${PRI}.sped_estoque_apuracao a
	LEFT JOIN ${PRI}.empresas e ON e.FILIAL = a.FILIAL
	LEFT JOIN ${PUB}.cad_vend ua ON ua.CODIGO = a.ID_USUARIO
	LEFT JOIN ${PUB}.cad_vend uf ON uf.CODIGO = a.ID_USUARIO_FECHAMENTO`;
const SELECT = `a.ID codigo, a.FILIAL filial, ${SQL.EMPRESA} empresa, a.ANO ano, a.MES mes, a.ORIGEM origem, a.INVENTARIO inventario, a.SITUACAO situacao, a.ITENS itens, a.NEGATIVOS negativos,
	a.TERCEIROS terceiros, a.CORRECOES correcoes, a.LEIAUTE leiaute, a.PRODUCOES producoes, a.PRODUCOES_FORA producoes_fora, a.AVISOS avisos, ${dataHora('a.DATA_APURACAO')} data_apuracao, TRIM(ua.NOME) apurado_por, ${dataHora('a.DATA_FECHAMENTO')} data_fechamento, TRIM(uf.NOME) fechado_por`;
const ORDENACOES = {
	periodo: SQL.PERIODO, empresa: 'a.FILIAL', origem: 'a.ORIGEM', itens: 'a.ITENS', negativos: 'a.NEGATIVOS', terceiros: 'a.TERCEIROS', correcoes: 'a.CORRECOES', situacao: 'a.SITUACAO', leiaute: 'a.LEIAUTE', producoes: 'a.PRODUCOES', producoes_fora: 'a.PRODUCOES_FORA',
	data_apuracao: 'a.DATA_APURACAO', apurado_por: 'ua.NOME', data_fechamento: 'a.DATA_FECHAMENTO', fechado_por: 'uf.NOME',
};

function formatar(l) {
	return {
		codigo: n(l.codigo), filial: n(l.filial), empresa: l.empresa ? `${l.filial} - ${l.empresa}` : String(l.filial), ano: n(l.ano), mes: n(l.mes), periodo: `${l.ano}-${String(l.mes).padStart(2, '0')}`,
		data_estoque: fimDoMes(n(l.ano), n(l.mes)), origem: l.origem, origem_nome: ORIGENS[l.origem] || '', inventario: n(l.inventario) || null, situacao: l.situacao, situacao_nome: SITUACOES[l.situacao] || '',
		itens: n(l.itens), negativos: n(l.negativos), terceiros: n(l.terceiros), correcoes: n(l.correcoes),
		leiaute: l.leiaute, leiaute_nome: LEIAUTES[l.leiaute] || '', producoes: n(l.producoes), producoes_fora: n(l.producoes_fora),
		data_apuracao: l.data_apuracao || null, apurado_por: texto(l.apurado_por), data_fechamento: l.data_fechamento || null, fechado_por: texto(l.fechado_por),
		...Object.fromEntries(Object.entries(l).filter(([k]) => k.startsWith('col_'))),
	};
}

function ordenacao(pedida, mapa, extras, padrao) {
	try {
		const [o] = JSON.parse(pedida || '[]');
		const direcao = o && String(o.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (o && Object.prototype.hasOwnProperty.call(mapa, o.campo)) return `${mapa[o.campo]} ${direcao}, ${padrao}`;
		if (o && extras.includes(o.campo)) return `\`col_${o.campo}\` ${direcao}, ${padrao}`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return padrao;
}

/** Mês 'AAAA-MM' → 202601; null se inválido. */
function lerPeriodo(v) {
	const [, a, m] = /^(\d{4})-(\d{2})$/.exec(texto(v)) || [];
	return a && +m >= 1 && +m <= 12 ? +a * 100 + +m : null;
}

/** Busca por código ou descrição do produto, no apelido "p" e na coluna do código. */
function buscaProduto(t, coluna, repl) {
	repl.busca = curinga(t);
	repl.numero = /^\d{1,9}$/.test(t) ? Number(t) : -1;
	return `(${coluna} = :numero OR p.DESCRICAO LIKE :busca)`;
}

/** Listagem das apurações das empresas liberadas; totais soma o filtro. */
async function listar(req, q = {}) {
	const where = [`1 = 1${await filiais.condicao(req, 'a.FILIAL')}`];
	const repl = {};
	if (n(q.filial) > 0) { where.push('a.FILIAL = :filial'); repl.filial = n(q.filial); }
	const situacoes = lista(q.situacao, SITUACOES);
	if (situacoes.length) { where.push('a.SITUACAO IN (:situacoes)'); repl.situacoes = situacoes; }
	const de = lerPeriodo(q.mes_inicial);
	const ate = lerPeriodo(q.mes_final);
	if (de) { where.push(`${SQL.PERIODO} >= :de`); repl.de = de; }
	if (ate) { where.push(`${SQL.PERIODO} <= :ate`); repl.ate = ate; }
	const t = texto(q.texto);
	if (t) where.push(`EXISTS (SELECT 1 FROM ${PRI}.sped_estoque_saldo s LEFT JOIN ${PUB}.cad_prod p ON p.CODIGO = s.PRODUTO WHERE s.ID_APURACAO = a.ID AND ${buscaProduto(t, 's.PRODUTO', repl)})`);
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido: await filtros.permitido(req) });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => b.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroEstoqueSped('invalido', erro.message);
			throw erro;
		}
	}
	const condicao = where.join(' AND ');
	const [s] = await b.consultar(`SELECT COUNT(*) total, COALESCE(SUM(a.NEGATIVOS), 0) negativos, COALESCE(SUM(a.SITUACAO = 'ABERTA'), 0) abertas FROM ${FROM()} WHERE ${condicao}`, repl);
	const total = n(s.total);
	if (String(q.somente_total) === '1') return { total };
	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const linhas = await b.consultar(`SELECT ${SELECT}${colunasGrid.selectExtra(catalogo, extras)} FROM ${FROM()} WHERE ${condicao}
		ORDER BY ${ordenacao(q.ordem, ORDENACOES, extras, `${SQL.PERIODO} DESC, a.FILIAL`)}${pagina(q, 100)}`, repl);
	return { total, totais: { negativos: n(s.negativos), abertas: n(s.abertas) }, data: linhas.map(formatar) };
}

async function linhaOuFalhar(req, id) {
	const [l] = await b.consultar(`SELECT ${SELECT} FROM ${FROM()} WHERE a.ID = :id`, { id: n(id) });
	if (!l || !(await filiais.liberada(req, n(l.filial)))) throw new ErroEstoqueSped('nao_encontrado', 'Apuração não encontrada ou de empresa não liberada para você.');
	return l;
}
const lerOuFalhar = async (req, id) => formatar(await linhaOuFalhar(req, id));

/** Apuração com o resumo por tipo de estoque e por tipo do item, os avisos e se o arquivo dela já foi transmitido. */
async function ler(req, id) {
	const l = await linhaOuFalhar(req, id);
	const a = formatar(l);
	const grupos = await b.consultar(`SELECT TIPO_ESTOQUE tipo_estoque, TIPO_ITEM tipo_item, SUM(QUANTIDADE > 0) itens, SUM(QUANTIDADE < 0) negativos FROM ${PRI}.sped_estoque_saldo WHERE ID_APURACAO = :id GROUP BY TIPO_ESTOQUE, TIPO_ITEM ORDER BY TIPO_ITEM`, { id: a.codigo });
	const [c] = await b.consultar(`SELECT COUNT(*) total FROM ${PRI}.sped_estoque_correcao WHERE ID_APURACAO = :id AND INCLUIR = 'S'`, { id: a.codigo });
	const [r] = await b.consultar(`SELECT COUNT(*) total FROM ${PRI}.sped_estoque_reclassificacao WHERE ID_APURACAO = :id`, { id: a.codigo });
	const agrupar = (campo, nomes) => [...new Set(grupos.map((g) => g[campo]))].map((v) => {
		const doGrupo = grupos.filter((g) => g[campo] === v);
		return { valor: v, nome: nomes[v] || v, itens: doGrupo.reduce((t, g) => t + n(g.itens), 0), negativos: doGrupo.reduce((t, g) => t + n(g.negativos), 0) };
	});
	let avisos = [];
	try { avisos = JSON.parse(l.avisos || '[]'); } catch (e) { /* sem avisos */ }
	return { ...a, correcoes_incluidas: n(c.total), reclassificacoes: n(r.total), avisos, transmitida: a.situacao === 'FECHADA' && (await transmitidas(a.filial)).has(a.codigo), tipos_estoque: agrupar('tipo_estoque', TIPOS_ESTOQUE), tipos_item: agrupar('tipo_item', NOMES) };
}

const PRODUTO = () => `TRIM(p.DESCRICAO) produto_nome, COALESCE(${unidades.sql.siglaBase('x.PRODUTO')}, '') unidade, x.PARTICIPANTE participante, COALESCE(NULLIF(TRIM(cl.NOME), ''), NULLIF(TRIM(f.RAZAO_SOCIAL), '')) participante_nome`;
const JUNCOES = () => `LEFT JOIN ${PUB}.cad_prod p ON p.CODIGO = x.PRODUTO
	LEFT JOIN ${PUB}.cad_clie cl ON x.PARTICIPANTE LIKE 'C%' AND cl.CODIGO = SUBSTRING(x.PARTICIPANTE, 2) + 0
	LEFT JOIN ${PUB}.cad_forn f ON x.PARTICIPANTE LIKE 'F%' AND f.CODIGO = SUBSTRING(x.PARTICIPANTE, 2) + 0`;
const comuns = (l) => ({
	codigo: n(l.codigo), produto: n(l.produto), produto_nome: texto(l.produto_nome) || `Produto ${l.produto}`, unidade: texto(l.unidade), tipo_item: l.tipo_item, tipo_item_nome: NOMES[l.tipo_item] || l.tipo_item,
	tipo_estoque: l.tipo_estoque, tipo_estoque_nome: TIPOS_ESTOQUE[l.tipo_estoque], participante: l.participante, participante_nome: texto(l.participante_nome),
});
/** Condições comuns dos saldos e das correções: texto, tipo de estoque e tipo do item. */
function condicoes(q, repl) {
	const where = ['x.ID_APURACAO = :id'];
	const t = texto(q.texto);
	if (t) where.push(buscaProduto(t, 'x.PRODUTO', repl));
	const estoque = lista(q.tipo_estoque, TIPOS_ESTOQUE);
	if (estoque.length) { where.push('x.TIPO_ESTOQUE IN (:estoque)'); repl.estoque = estoque; }
	const item = lista(q.tipo_item, NOMES);
	if (item.length) { where.push('x.TIPO_ITEM IN (:item)'); repl.item = item; }
	return where;
}
const ORDENACOES_SALDOS = { produto: 'p.DESCRICAO', codigo: 'x.PRODUTO', quantidade: 'x.QUANTIDADE', tipo_item: 'x.TIPO_ITEM', tipo_estoque: 'x.TIPO_ESTOQUE' };

/** Saldos da apuração. situacao = ARQUIVO (vão no arquivo) | NEGATIVO | vazio (todos). */
async function saldos(req, id, q = {}) {
	const a = await lerOuFalhar(req, id);
	const repl = { id: a.codigo };
	const where = condicoes(q, repl);
	if (q.situacao === 'ARQUIVO') where.push('x.QUANTIDADE > 0');
	if (q.situacao === 'NEGATIVO') where.push('x.QUANTIDADE < 0');
	const from = `${PRI}.sped_estoque_saldo x ${JUNCOES()} WHERE ${where.join(' AND ')}`;
	const [s] = await b.consultar(`SELECT COUNT(*) total FROM ${from}`, repl);
	const linhas = await b.consultar(`SELECT x.ID codigo, x.PRODUTO produto, x.TIPO_ITEM tipo_item, x.TIPO_ESTOQUE tipo_estoque, x.QUANTIDADE quantidade, ${PRODUTO()}
		FROM ${from} ORDER BY ${ordenacao(q.ordem, ORDENACOES_SALDOS, [], 'p.DESCRICAO, x.PRODUTO, x.TIPO_ESTOQUE, x.PARTICIPANTE, x.ID')}${pagina(q, 50)}`, repl);
	return { total: n(s.total), apuracao: a, data: linhas.map((l) => ({ ...comuns(l), quantidade: n(l.quantidade), no_arquivo: n(l.quantidade) > 0 })) };
}

/** Diferenças nos meses já transmitidos. incluir = S | N | vazio (todas). */
async function correcoes(req, id, q = {}) {
	const a = await lerOuFalhar(req, id);
	const repl = { id: a.codigo };
	const where = condicoes(q, repl);
	if (['S', 'N'].includes(q.incluir)) { where.push('x.INCLUIR = :incluir'); repl.incluir = q.incluir; }
	const from = `${PRI}.sped_estoque_correcao x ${JUNCOES()} WHERE ${where.join(' AND ')}`;
	const [s] = await b.consultar(`SELECT COUNT(*) total FROM ${from}`, repl);
	const linhas = await b.consultar(`SELECT x.ID codigo, x.PRODUTO produto, x.TIPO_ITEM tipo_item, x.TIPO_ESTOQUE tipo_estoque, ${dataSql('x.DATA_ESTOQUE')} data, x.QUANTIDADE_INFORMADA informada, x.QUANTIDADE_ATUAL atual, x.INCLUIR incluir, ${PRODUTO()}
		FROM ${from} ORDER BY x.DATA_ESTOQUE, p.DESCRICAO, x.PRODUTO, x.ID${pagina(q, 50)}`, repl);
	return {
		total: n(s.total), apuracao: a,
		data: linhas.map((l) => ({ ...comuns(l), data: l.data, informada: n(l.informada), atual: n(l.atual), diferenca: Math.round((n(l.atual) - n(l.informada)) * 1000) / 1000, incluir: l.incluir })),
	};
}

const NOME_PRODUTO = (campo, apelido) => `TRIM(${apelido}.DESCRICAO) ${campo}_nome, COALESCE(${unidades.sql.siglaBase(`x.${campo.toUpperCase()}`)}, '') ${campo}_unidade`;

/** Ordens do mês (K230), cada uma com o consumo (K235). situacao = ARQUIVO | FORA | vazio (todas). */
async function producao(req, id, q = {}) {
	const a = await lerOuFalhar(req, id);
	const repl = { id: a.codigo };
	const where = ['x.ID_APURACAO = :id'];
	const t = texto(q.texto);
	if (t) { where.push(`(${buscaProduto(t, 'x.PRODUTO', repl)} OR x.DOCUMENTO = :documento)`); repl.documento = t; }
	if (q.situacao === 'ARQUIVO') where.push('x.MOTIVO IS NULL');
	if (q.situacao === 'FORA') where.push('x.MOTIVO IS NOT NULL');
	const from = `${PRI}.sped_estoque_producao x LEFT JOIN ${PUB}.cad_prod p ON p.CODIGO = x.PRODUTO WHERE ${where.join(' AND ')}`;
	const [s] = await b.consultar(`SELECT COUNT(*) total FROM ${from}`, repl);
	const linhas = await b.consultar(`SELECT x.ID codigo, x.ORIGEM origem, x.DOCUMENTO documento, x.PRODUTO produto, x.TIPO_ITEM tipo_item, ${dataSql('x.DATA_INICIO')} inicio, ${dataSql('x.DATA_CONCLUSAO')} conclusao, x.QUANTIDADE quantidade, x.MOTIVO motivo, ${NOME_PRODUTO('produto', 'p')}
		FROM ${from} ORDER BY x.DATA_INICIO, x.ID${pagina(q, 50)}`, repl);
	const consumos = new Map(linhas.map((l) => [n(l.codigo), []]));
	const ids = [...consumos.keys()];
	for (let i = 0; i < ids.length; i += 1000) {
		const parte = await b.consultar(`SELECT x.ID_PRODUCAO producao, ${dataSql('x.DATA')} data, x.PRODUTO produto, x.TIPO_ITEM tipo_item, x.QUANTIDADE quantidade, ${NOME_PRODUTO('produto', 'p')}
			FROM ${PRI}.sped_estoque_consumo x LEFT JOIN ${PUB}.cad_prod p ON p.CODIGO = x.PRODUTO WHERE x.ID_PRODUCAO IN (:ids) ORDER BY x.DATA, x.PRODUTO`, { ids: ids.slice(i, i + 1000) });
		parte.forEach((c) => consumos.get(n(c.producao)).push(c));
	}
	const item = (l) => ({ produto: n(l.produto), produto_nome: texto(l.produto_nome) || `Produto ${l.produto}`, unidade: texto(l.produto_unidade), tipo_item: l.tipo_item, tipo_item_nome: NOMES[l.tipo_item] || l.tipo_item, quantidade: n(l.quantidade) });
	return {
		total: n(s.total), apuracao: a,
		data: linhas.map((l) => ({
			codigo: n(l.codigo), origem: l.origem, documento: l.documento, ...item(l), inicio: l.inicio, conclusao: l.conclusao || null, no_arquivo: !l.motivo, motivo: l.motivo || '', motivo_nome: MOTIVOS[l.motivo] || '',
			consumos: consumos.get(n(l.codigo)).map((c) => ({ data: c.data, ...item(c) })),
		})),
	};
}

/** Reclassificações de produto informadas no mês (K220). */
async function reclassificacoes(req, id) {
	const a = await lerOuFalhar(req, id);
	const linhas = await b.consultar(`SELECT x.ID codigo, ${dataSql('x.DATA')} data, x.PRODUTO_ORIGEM produto_origem, x.PRODUTO_DESTINO produto_destino, x.QUANTIDADE_ORIGEM quantidade_origem, x.QUANTIDADE_DESTINO quantidade_destino,
			${NOME_PRODUTO('produto_origem', 'po')}, ${NOME_PRODUTO('produto_destino', 'pd')}
		FROM ${PRI}.sped_estoque_reclassificacao x LEFT JOIN ${PUB}.cad_prod po ON po.CODIGO = x.PRODUTO_ORIGEM LEFT JOIN ${PUB}.cad_prod pd ON pd.CODIGO = x.PRODUTO_DESTINO
		WHERE x.ID_APURACAO = :id ORDER BY x.DATA, x.ID`, { id: a.codigo });
	const lado = (l, c) => ({ produto: n(l[`produto_${c}`]), nome: texto(l[`produto_${c}_nome`]), unidade: texto(l[`produto_${c}_unidade`]), quantidade: n(l[`quantidade_${c}`]) });
	return { total: linhas.length, apuracao: a, data: linhas.map((l) => ({ codigo: n(l.codigo), data: l.data, origem: lado(l, 'origem'), destino: lado(l, 'destino') })) };
}

/** Empresas liberadas, com o leiaute do parâmetro, o sugerido pelo CNAE e os inventários encerrados em fim de mês. */
async function opcoes(req) {
	const [coluna] = await parametrosCliente.colunasExistentes('empresa_parametros', ['sped_bloco_k']).catch(() => []);
	const linhas = await b.consultar(`SELECT e.FILIAL valor, ${SQL.EMPRESA} nome, e.CNAE cnae, e.REGIME_TRIBUT regime${coluna ? `, (SELECT ep.sped_bloco_k FROM ${PRI}.empresa_parametros ep WHERE ep.empresa_id = e.FILIAL LIMIT 1) leiaute` : ''}
		FROM ${PRI}.empresas e WHERE e.FILIAL > 0${await filiais.condicao(req, 'e.FILIAL')} ORDER BY e.FILIAL`);
	const inventarios = await b.consultar(`SELECT DISTINCT i.FILIAL filial, i.CODIGO codigo, ${dataSql('i.DATA_FINAL')} data FROM ${PRI}.inventarios i
		WHERE i.SITUACAO = 'E' AND i.CODIGO > 0 AND i.DATA_FINAL = LAST_DAY(i.DATA_FINAL) AND i.DATA_FINAL >= '2009-01-01'${await filiais.condicao(req, 'i.FILIAL')} ORDER BY i.DATA_FINAL DESC`);
	return {
		empresas: linhas.map((l) => {
			const simples = ['S', 'SE'].includes(texto(l.regime).toUpperCase());
			const leiaute = LEIAUTES[l.leiaute] ? l.leiaute : 'NAO_GERA';
			return {
				valor: n(l.valor), texto: `${l.valor} - ${l.nome || ''}`, simples, leiaute, leiaute_nome: LEIAUTES[leiaute], sugestao: sugerirLeiaute({ cnae: texto(l.cnae), simples }),
				inventarios: inventarios.filter((i) => n(i.filial) === n(l.valor)).map((i) => ({ codigo: n(i.codigo), data: i.data })),
			};
		}),
	};
}

module.exports = { listar, ler, saldos, correcoes, producao, reclassificacoes, opcoes };
