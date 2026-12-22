const c = require('../comum');
const base = require('../relatorios/base_contrato');

/*
 * Editora > Vendas > Contrato (SAX desktop: untPlanoContrato.pas e udmPlanoContrato.dfm): os contratos (cad_orca TIPO 4
 * sem curso) com o que interessa à assinatura: edições enviadas e pendentes, vigência e parcelas vencidas. O fim da
 * vigência é o lançamento da última edição do contrato, quando há; sem edição, o do cadastro.
 */

const PRI = c.PRI;
const PUB = c.PUB;
const FIN = () => c.b.FIN();

const ULTIMA_EDICAO = () => `(SELECT MAX(e.dataLancamento) FROM ${PRI()}.pro_orca i JOIN ${PRI()}.editora_edicao e ON e.id = i.PRODUTO WHERE i.ORCAMENTO = a.CODIGO)`;
const FIM_VIGENCIA = () => `COALESCE(${ULTIMA_EDICAO()}, a.FIM_VIGENCIA)`;
const EDICOES = (condicao = '') => `(SELECT COUNT(*) FROM ${PRI()}.pro_orca i WHERE i.ORCAMENTO = a.CODIGO AND i.PERIODICO_ID > 0${condicao})`;
const PERIODICOS = () => `(SELECT GROUP_CONCAT(DISTINCT TRIM(p.nomePeriodico) ORDER BY p.nomePeriodico SEPARATOR ', ') FROM ${PRI()}.editora_periodico p
	WHERE p.id IN (SELECT i.PERIODICO_ID FROM ${PRI()}.pro_orca i WHERE i.ORCAMENTO = a.CODIGO UNION SELECT s.PERIODICO_ID FROM ${PRI()}.ser_orca s WHERE s.ORCAMENTO = a.CODIGO))`;
const EM_ABERTO = "r.VALOR_PAGO < r.VALOR AND r.DATA_PGTO < '1900-01-01'";
const VENCIDO = () => `(SELECT IFNULL(SUM(r.VALOR - r.VALOR_PAGO), 0) FROM ${PRI()}.cad_nf nf JOIN ${FIN()}.ct_receb r ON r.CHAVE_MVTO = nf.CODIGO
	WHERE nf.PEDIDO = a.CODIGO AND nf.CANCELADA <> 'S' AND ${EM_ABERTO} AND r.VENCIMENTO < CURDATE())`;

const campos = () => ({
	codigo: { rotulo: 'Contrato', grupo: 'Contrato', tipo: 'numero', sql: 'a.CODIGO' },
	cliente: { rotulo: 'Cliente', grupo: 'Contrato', tipo: 'texto', sql: "IFNULL(cl.NOME, '')" },
	situacao: { rotulo: 'Situação', grupo: 'Contrato', tipo: 'lista', sql: 'a.SITUACAO', opcoes: base.SITUACOES },
	status: { rotulo: 'Status', grupo: 'Contrato', tipo: 'lista', sql: 'a.STATUS' },
	data_cadastro: { rotulo: 'Data do contrato', grupo: 'Datas', tipo: 'data', sql: c.DATA('a.DATA_CADASTRO') },
	inicio_vigencia: { rotulo: 'Início da vigência', grupo: 'Datas', tipo: 'data', sql: c.DATA('a.INICIO_VIGENCIA') },
	fim_vigencia: { rotulo: 'Fim da vigência', grupo: 'Datas', tipo: 'data', sql: c.DATA(FIM_VIGENCIA()) },
	vendedor: { rotulo: 'Vendedor', grupo: 'Contrato', tipo: 'texto', sql: `IFNULL(${base.NOME_VENDEDOR('v')}, '')` },
	periodico: { rotulo: 'Periódico', grupo: 'Assinatura', tipo: 'texto', sql: `IFNULL(${PERIODICOS()}, '')` },
	edicoes: { rotulo: 'Edições do contrato', grupo: 'Assinatura', tipo: 'numero', sql: EDICOES() },
	pendentes: { rotulo: 'Edições a enviar', grupo: 'Assinatura', tipo: 'numero', sql: EDICOES(' AND i.QTDE_FATURADA = 0') },
	valor: { rotulo: 'Valor do contrato', grupo: 'Valores', tipo: 'numero', sql: 'a.TOTAL_GERAL' },
	vencido: { rotulo: 'Valor vencido em aberto', grupo: 'Valores', tipo: 'numero', sql: VENCIDO() },
	empresa: { rotulo: 'Empresa', grupo: 'Contrato', tipo: 'lista', sql: 'a.FILIAL' },
});

const coluna = (rotulo, grupo, tipo, dado, mais = {}) => ({ rotulo, grupo, tipo, dado, ordem: dado, ...mais });
const padrao = { padrao: true };
const colunas = () => ({
	codigo: coluna('Contrato', 'Contrato', 'numero', 'codigo', padrao),
	cliente: coluna('Cliente', 'Contrato', 'contrato', 'cliente_nome', { padrao: true, fixa: true }),
	situacao: coluna('Situação', 'Contrato', 'situacao', 'situacao', padrao),
	status: coluna('Status', 'Contrato', 'status', 'status_nome', padrao),
	data_cadastro: coluna('Data', 'Datas', 'data', 'data_cadastro', padrao),
	inicio_vigencia: coluna('Início', 'Datas', 'data', 'inicio_vigencia', padrao),
	fim_vigencia: coluna('Fim', 'Datas', 'data', 'fim_vigencia', padrao),
	edicoes: coluna('Edições', 'Assinatura', 'edicoes', 'edicoes', padrao),
	valor: coluna('Valor', 'Valores', 'moeda', 'valor', padrao),
	periodicos: coluna('Periódico', 'Assinatura', 'texto', 'periodicos'),
	vencido: coluna('Vencido', 'Valores', 'moeda', 'vencido'),
	vendedor: coluna('Vendedor', 'Contrato', 'texto', 'vendedor_nome'),
	empresa: coluna('Empresa', 'Contrato', 'numero', 'empresa'),
});
const ORDENACOES = Object.fromEntries(Object.values(colunas()).map((x) => [x.ordem, x.ordem === 'codigo' ? 'a.CODIGO' : x.ordem]));

const ATALHOS = [
	{ nome: 'Com edições a enviar', definicao: { op: 'E', itens: [{ campo: 'pendentes', operador: 'maior', valor: 0 }] } },
	{ nome: 'Com parcelas vencidas', definicao: { op: 'E', itens: [{ campo: 'vencido', operador: 'maior', valor: 0 }] } },
	{ nome: 'Aprovados a faturar', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['AI', 'AP'] }] } },
];

const NUMERICOS = ['codigo', 'empresa', 'cliente', 'status', 'status_cor', 'vendedor', 'edicoes', 'enviadas', 'valor', 'vencido'];
const basico = (l) => ({
	...l, ...Object.fromEntries(NUMERICOS.map((k) => [k, Number(l[k]) || 0])), situacao_nome: base.nomeSituacao(l.situacao), da_editora: Number(l.da_editora) === 1 ? 'S' : 'N',
	...Object.fromEntries(['cliente_nome', 'status_nome', 'vendedor_nome', 'periodicos', 'data_cadastro', 'inicio_vigencia', 'fim_vigencia'].map((k) => [k, l[k] || ''])),
});

const def = {
	alias: 'a', chave: 'CODIGO', busca: ['cl.NOME', 'cl.APELIDO'], campos, colunas, ORDENACOES, basico, ordemPadrao: 'a.CODIGO DESC',
	filtros: (q, where, repl) => {
		where.push(`a.TIPO = '4' AND ${base.CURSO} = 0`);
		c.periodo(where, repl, { inicio_vigencia: 'a.INICIO_VIGENCIA', fim_vigencia: FIM_VIGENCIA() }[q.data_tipo] || 'a.DATA_CADASTRO', 'data', { de: q.data_inicio, ate: q.data_fim });
		const situacoes = base.textos(q.situacao, base.SITUACOES.map((s) => s.valor));
		if (situacoes.length) { where.push('a.SITUACAO IN (:situacoes)'); repl.situacoes = situacoes; }
		for (const [chave, col] of [['status', 'a.STATUS'], ['cliente', 'a.CLIENTE'], ['empresa', 'a.FILIAL']]) {
			if (Number(q[chave]) > 0) { where.push(`${col} = :${chave}`); repl[chave] = Number(q[chave]); }
		}
		if (Number(q.periodico) > 0) { where.push(base.comPeriodico('= :periodico')); repl.periodico = Number(q.periodico); }
	},
	from: () => `${PRI()}.cad_orca a
		LEFT JOIN ${PUB()}.cad_clie cl ON cl.CODIGO = a.CLIENTE
		LEFT JOIN ${PUB()}.cad_status st ON st.CODIGO = a.STATUS
		LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = a.VENDEDOR`,
	select: () => `a.CODIGO AS codigo, a.FILIAL AS empresa, a.CLIENTE AS cliente, TRIM(cl.NOME) AS cliente_nome, a.SITUACAO AS situacao, a.STATUS AS status, TRIM(st.DESCRICAO) AS status_nome, st.COR AS status_cor,
		a.VENDEDOR AS vendedor, ${base.NOME_VENDEDOR('v')} AS vendedor_nome, ${c.DATA('a.DATA_CADASTRO')} AS data_cadastro, ${c.DATA('a.INICIO_VIGENCIA')} AS inicio_vigencia, ${c.DATA(FIM_VIGENCIA())} AS fim_vigencia,
		${EDICOES()} AS edicoes, ${EDICOES(' AND i.QTDE_FATURADA > 0')} AS enviadas, ${PERIODICOS()} AS periodicos, a.TOTAL_GERAL AS valor, ${VENCIDO()} AS vencido, ${base.comPeriodico()} AS da_editora`,
};

async function listar(q, { extras, restricao }) {
	await base.exigirEstrutura();
	return c.listar(q, c.comRestricao(def, restricao), { extras });
}

/** Contrato visível ao usuário (404 fora disso). */
async function ler(id, { restricao = '', transaction = null } = {}) {
	await base.exigirEstrutura();
	const [l] = await c.b.consultar(`SELECT ${def.select()}, a.SIT_SEPAR AS separacao, a.OBSERVACOES AS observacoes, a.TOTAL_PRODUTOS AS total_produtos, a.TOTAL_SERVICOS AS total_servicos, a.TIPO AS tipo, a.TRANSACAO AS transacao
		FROM ${def.from()} WHERE a.CODIGO = :id AND a.TIPO = '4' AND ${base.CURSO} = 0${restricao}`, { id: Number(id) || 0 }, transaction);
	if (!l) throw c.erro(404, 'Contrato não encontrado.');
	return { ...basico(l), observacoes: String(l.observacoes || '').trim(), total_produtos: Number(l.total_produtos) || 0, total_servicos: Number(l.total_servicos) || 0, transacao: Number(l.transacao) || 0 };
}

async function opcoes() {
	const [status, empresa, periodico] = await Promise.all([
		c.b.consultar(`SELECT CODIGO AS valor, TRIM(DESCRICAO) AS texto FROM ${PUB()}.cad_status WHERE MOSTRAR_CONTRATO = 'True' ORDER BY DESCRICAO`),
		c.b.consultar(`SELECT FILIAL AS valor, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), TRIM(RAZAO_SOCIAL)) AS texto FROM ${PRI()}.empresas ORDER BY FILIAL`),
		c.b.consultar(`SELECT id AS valor, TRIM(nomePeriodico) AS texto FROM ${PRI()}.editora_periodico WHERE TRIM(IFNULL(nomePeriodico, '')) <> '' ORDER BY nomePeriodico`),
	]);
	return { status, empresa, periodico };
}

module.exports = { campos, colunas, ATALHOS, opcoes, listar, ler };
