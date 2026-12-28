const bancoEmpresa = require('../../../utils/banco_empresa');
const helper = require('../../../utils/helper.util');
const unidades = require('../../../services/estoque/unidades');
const visibilidade = require('../../../utils/visibilidade_producao');
const { mensagem } = require('../../../middlewares/permissao_ppcp');
const ordens = require('../../../controllers/ppcp/ordens_producao_filtros');
const c = require('./comum');

/*
 * Peças comuns das fontes do PPCP (ordens_producao, producao_etapas e producao_apontamentos). A ordem é "p" (producoes)
 * e o produto dela, "pr".
 */

const CUSTOS = '009.11';
const PROD = () => bancoEmpresa.banco('producao');

/**
 * As telas do PPCP rodam no banco de produção e citam as tabelas dele sem o nome do banco; o gerador roda no principal.
 * Põe o banco nas tabelas sem banco ("FROM apontamento a"); "TRIM(',' FROM FORMAT(...))" e "FROM cp.VALOR" não são tabela.
 */
const comBanco = (sql) => String(sql).replace(/\b(FROM|JOIN)\s+([A-Za-z_]\w*)\b(?!\s*[.(])/g, (_, palavra, tabela) => `${palavra} ${PROD()}.${tabela}`);
/** O mesmo num campo do filtro avançado, inclusive nas partes que são função. */
const filtroComBanco = (campo) => Object.fromEntries(Object.entries(campo).map(([k, v]) => {
	if (!['sql', 'semValor', 'emLista', 'algumTexto'].includes(k)) return [k, v];
	return [k, typeof v === 'function' ? (...a) => comBanco(v(...a)) : comBanco(v)];
}));
const filtrosDaTela = (campos) => Object.fromEntries(Object.entries(campos).map(([k, x]) => [k, filtroComBanco(x)]));

/*
 * O produzido da ordem é o apontado na última etapa (maior prioridade do apontamento), a regra da tela e do encerramento.
 * Aqui a última etapa de todas as ordens é resolvida uma vez só; na tela ela é procurada ordem a ordem, o que numa
 * listagem paginada não pesa, mas num relatório levava até 40 s.
 */
const ULTIMAS = () => `(SELECT PRODUCAO, MAX(PRIORIDADE) ULTIMA FROM ${PROD()}.apontamento GROUP BY PRODUCAO)`;
const DA_ULTIMA = () => `JOIN ${ULTIMAS()} um ON um.PRODUCAO = ua.PRODUCAO AND um.ULTIMA = ua.PRIORIDADE`;

/** 'S' se o código de barras é o da última etapa da ordem "p". */
const ultimaEtapa = (barras) => `IF((p.CODIGO, ${barras}) IN (SELECT ua.PRODUCAO, ua.COD_BARRAS FROM ${PROD()}.apontamento ua ${DA_ULTIMA()}), 'S', 'N')`;
/** Tabela com o apontado na última etapa de cada ordem (PRODUCAO, QTDE); `parcial` = só o já encerrado parcialmente. */
const apontadoPorOrdem = (parcial = false) => `(SELECT ua.PRODUCAO, SUM(ud.PRODUZIDO) QTDE FROM ${PROD()}.apontamento_detalhe ud
	JOIN ${PROD()}.apontamento ua ON ua.COD_BARRAS = ud.LIG_ID_OPERACAO ${DA_ULTIMA()}${parcial ? " WHERE ud.ENCERRAMENTO_PARCIAL = 'S'" : ''} GROUP BY ua.PRODUCAO)`;

/**
 * Projetos (obras) por ordem, o mesmo texto da coluna da tela (PROJETOS de ordens_producao_filtros.js). Junção opcional,
 * resolvida uma vez só: na tela o projeto é procurado linha a linha, o que nas etapas levava cerca de 10 s.
 */
const doPedido = (coluna) => `SELECT pp.PRODUCAO, o.${coluna} ID FROM ${PROD()}.ped_prod pp JOIN ${c.PRI()}.cad_orca o ON o.CODIGO = pp.PEDIDO WHERE o.${coluna} > 0`;
const JUNCAO_PROJETOS = () => `LEFT JOIN (SELECT x.PRODUCAO, GROUP_CONCAT(DISTINCT TRIM(pj.DESCRICAO) ORDER BY pj.DESCRICAO SEPARATOR ', ') TEXTO
	FROM (${doPedido('ID_PROJETO')} UNION ${doPedido('PROJETO_SERVICO_ID')}) x JOIN ${c.PUB()}.projeto pj ON pj.ID_PROJETO = x.ID
	GROUP BY x.PRODUCAO) prj ON prj.PRODUCAO = p.CODIGO`;
/** As junções opcionais pedidas pelos campos do relatório. */
const juncoes = (precisa, extras = {}) => Object.entries({ projetos: JUNCAO_PROJETOS, ...extras })
	.filter(([k]) => [...precisa].flat().includes(k)).map(([, sql]) => sql()).join('\n	');

/** Campos da ordem, do produto e do pedido de origem que valem nas três fontes. */
function camposDaOrdem() {
	const o = 'Ordem';
	const p = 'Produto';
	const v = 'Pedidos de origem';
	const { PEDIDOS, CLIENTES, VENDEDORES } = ordens.sql;
	return {
		ordem: { rotulo: 'Número da ordem', grupo: o, tipo: 'numero', sql: 'p.CODIGO', distintos: 'Ordens' },
		cod_producao: c.texto('Código da produção', o, c.limpo('p.COD_PRODUCAO'), { vazio: 'Sem código' }),
		situacao_ordem: c.texto('Situação da ordem', o, c.casos(comBanco(ordens.sql.SITUACAO), ordens.SITUACOES)),
		urgente: c.sn('Urgente', o, "IF(p.URGENTE = 'S', 'S', 'N')"),
		empresa: c.empresa(o, 'p.FILIAL'),
		responsavel: c.vinculo('Responsável', o, 'p.PRODUCAO_USUARIO_ID', comBanco(ordens.sql.RESPONSAVEL()), 'Sem responsável'),
		lote: c.texto('Lote', o, c.limpo('p.LOTE'), { vazio: 'Sem lote' }),
		lote_producao: c.vinculo('Lote de produção', o, 'p.LOTE_PRODUCAO', 'NULLIF(p.LOTE_PRODUCAO, 0)', 'Sem lote de produção'),

		produto: c.texto('Produto', p, "COALESCE(NULLIF(TRIM(pr.DESCRICAO), ''), p.PRODUTO)", { chave: 'p.PRODUTO', distintos: 'Produtos' }),
		produto_codigo: { rotulo: 'Código do produto', grupo: p, tipo: 'numero', sql: 'p.PRODUTO', agrupa: false },
		referencia: c.texto('Referência', p, c.limpo('pr.NUM_ORIGINAL'), { agrupa: false }),
		unidade: c.texto('Unidade base', p, unidades.sql.siglaBase('p.PRODUTO'), { vazio: 'Sem unidade' }),
		grupo: c.vinculo('Grupo do produto', p, 'pr.GRUPO', c.nomeDe(`${c.PUB()}.cad_pgru`, 'pr.GRUPO'), 'Sem grupo'),
		marca: c.vinculo('Marca', p, 'pr.MARCA', c.nomeDe(`${c.PUB()}.cad_pmar`, 'pr.MARCA', { nome: 'DESCRICAO' }), 'Sem marca'),

		// Vários pedidos na mesma ordem ficam juntos num texto só: a ordem não se repete
		pedidos: c.texto('Pedidos de origem', v, comBanco(PEDIDOS()), { agrupa: false }),
		clientes: c.texto('Clientes', v, comBanco(CLIENTES()), { vazio: 'Sem pedido' }),
		vendedores: c.texto('Vendedores', v, comBanco(VENDEDORES()), { vazio: 'Sem pedido' }),
		projetos: c.texto('Projetos (obras)', v, 'prj.TEXTO', { vazio: 'Sem projeto', precisa: 'projetos' }),
	};
}

/** Acesso da tela: a permissão de consulta, as empresas liberadas e, sem a 400.12, só as ordens do próprio usuário. */
const acesso = (codigo) => async (req) => {
	if (!(await helper.verificarPermissao(codigo, req.userId))) return { negado: mensagem(codigo), permissao: codigo };
	await ordens.permitido(req); // confere se a base tem as características de texto
	const onde = c.semAnd(await visibilidade.condicao(req, 'p', { proprias: true }));
	const todas = await helper.verificarPermissao('400.12', req.userId);
	const aviso = (await c.avisoEmpresas(req)) || (todas ? null : 'Pelas suas permissões, o relatório traz só as ordens de produção criadas por você (400.12).');
	return { onde: [onde].filter(Boolean), aviso };
};

/** Listas do filtro, pelo catálogo da própria tela; `extras` = { campo: opções } dos filtros que só a fonte tem. */
async function listasDaTela(req, catalogo, filtros, extras = {}) {
	const resposta = await new Promise((ok, falha) => {
		const res = { status: () => ({ json: (b) => falha(new Error(b.message)) }), json: ok };
		catalogo(req, res).catch(falha);
	});
	const { listas } = c.doCatalogo(resposta.campos);
	return { listas: { ...listas, ...extras }, disponiveis: new Set(Object.keys(filtros)) };
}

const JUNCAO_PRODUTO = () => `LEFT JOIN ${c.PUB()}.cad_prod pr ON pr.CODIGO = p.PRODUTO`;

module.exports = { CUSTOS, PROD, comBanco, filtrosDaTela, ultimaEtapa, apontadoPorOrdem, camposDaOrdem, acesso, listasDaTela, JUNCAO_PRODUTO, juncoes };
