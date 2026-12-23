const c = require('../comum');
const base = require('./base_contrato');

/*
 * Editora > Relatórios gerenciais > Relatórios de contrato (SAX desktop: u_relatorioContratos.pas aberto pela Editora e
 * os layouts relatorioContratosEditora, relatorioContratosSinteticoData e relatorioContratosSinteticoCliente.fr3).
 * Modelos:
 *   ANALITICO          um contrato por linha, com as listas que o usuário marcar (o desktop não imprimia nada aqui)
 *   PRIMEIRO_ENVIO     contratos com a edição inicial, para o primeiro envio da assinatura
 *   SINTETICO_DATA     quantidade e valor por periódico e data de cadastro
 *   SINTETICO_CLIENTE  contratos por cliente e periódico
 */

const PRI = c.PRI;
const PUB = c.PUB;
const FIN = () => c.b.FIN();
const MODELOS = [{ valor: 'ANALITICO', texto: 'Analítico' }, { valor: 'PRIMEIRO_ENVIO', texto: 'Primeiro envio' }, { valor: 'SINTETICO_DATA', texto: 'Sintético por data' }, { valor: 'SINTETICO_CLIENTE', texto: 'Sintético por cliente' }];
const EXIBIR = [
	{ valor: 'observacoes', texto: 'Observações' }, { valor: 'produtos', texto: 'Produtos' }, { valor: 'servicos', texto: 'Serviços' }, { valor: 'parcelas', texto: 'Parcelas' },
	{ valor: 'edicoes', texto: 'Edições' }, { valor: 'assinaturas', texto: 'Assinaturas' }, { valor: 'vencidos', texto: 'Parcelas vencidas' },
];
const PERIODOS = [['cadastro', 'Período de cadastro'], ['aprovacao', 'Período de aprovação'], ['cancelamento', 'Período de cancelamento'], ['vigencia', 'Vigência'], ['assinatura', 'Assinaturas']];
const ORDENS = { codigo: 'a.CODIGO', cliente: 'a.CLIENTE, a.CODIGO', nome: 'cl.NOME, a.CODIGO' };
const LIMITE = 5000;

// Agrupamento: coluna de ordem e o texto do grupo
const AGRUPAMENTOS = {
	nenhum: { rotulo: 'Nenhum' },
	vendedor: { rotulo: 'Vendedor', ordem: 'vendedor_nome', texto: (l) => l.vendedor_nome || 'Sem vendedor' },
	status: { rotulo: 'Status', ordem: 'status_nome', texto: (l) => l.status_nome || 'Sem status' },
	captador: { rotulo: 'Captador', ordem: 'captador_nome', texto: (l) => l.captador_nome || 'Sem captador' },
	operador: { rotulo: 'Operador', ordem: 'operador_nome', texto: (l) => l.operador_nome || 'Sem operador' },
	periodico: { rotulo: 'Periódico', ordem: 'periodicos', texto: (l) => l.periodicos || 'Sem periódico' },
	motivo: { rotulo: 'Motivo do cancelamento', ordem: 'motivo_nome', texto: (l) => l.motivo_nome || 'Sem cancelamento' },
	cliente: { rotulo: 'Cliente', ordem: 'cl.NOME, a.CLIENTE', texto: (l) => `${l.cliente} - ${l.cliente_nome}` },
};

/** Cancelamento mais recente do contrato (motivo_can_contrato). */
const CANCELAMENTO = () => `LEFT JOIN (SELECT mc.LIG_ID_CONTRATO AS contrato, MAX(mc.ID_MOTIVO_CAN_CONTRATO) AS id FROM ${PRI()}.motivo_can_contrato mc GROUP BY mc.LIG_ID_CONTRATO) ult ON ult.contrato = a.CODIGO
	LEFT JOIN ${PRI()}.motivo_can_contrato can ON can.ID_MOTIVO_CAN_CONTRATO = ult.id
	LEFT JOIN ${PRI()}.motivo_cancelamento_contrato mot ON mot.id_motivo_cancelamento_contrato = can.LIG_ID_MOTIVO_CANCELAMENTO_CONTRATO`;

const FROM = () => `${PRI()}.cad_orca a
	LEFT JOIN ${PUB()}.cad_clie cl ON cl.CODIGO = a.CLIENTE
	LEFT JOIN ${PUB()}.cad_status st ON st.CODIGO = a.STATUS
	LEFT JOIN ${PUB()}.cad_vend ve ON ve.CODIGO = a.VENDEDOR
	LEFT JOIN ${PUB()}.cad_vend cap ON cap.CODIGO = a.USUARIO_CAPTADOR_ID
	LEFT JOIN ${PUB()}.cad_vend ope ON ope.CODIGO = a.USUARIO_OPERADOR_ID
	${CANCELAMENTO()}`;

const DADOS = () => `a.CODIGO AS codigo, a.FILIAL AS empresa, ${c.DATA('a.DATA_CADASTRO')} AS data_cadastro, ${c.DATA('a.DATA_APROV')} AS data_aprovacao, ${c.DATA('a.INICIO_VIGENCIA')} AS inicio_vigencia,
	${c.DATA('a.FIM_VIGENCIA')} AS fim_vigencia, a.SITUACAO AS situacao, a.CLIENTE AS cliente, TRIM(cl.NOME) AS cliente_nome, TRIM(st.DESCRICAO) AS status_nome, ${base.NOME_VENDEDOR('ve')} AS vendedor_nome,
	${base.NOME_VENDEDOR('cap')} AS captador_nome, ${base.NOME_VENDEDOR('ope')} AS operador_nome, TRIM(mot.motivo) AS motivo_nome, ${c.DATA('can.DATA')} AS data_cancelamento, a.TOTAL_GERAL AS valor`;

/** Vencido em aberto dos títulos das notas do contrato. */
const VENCIDO = () => `(SELECT IFNULL(SUM(r.VALOR - r.VALOR_PAGO), 0) FROM ${PRI()}.cad_nf nf JOIN ${FIN()}.ct_receb r ON r.CHAVE_MVTO = nf.CODIGO
	WHERE nf.PEDIDO = a.CODIGO AND nf.CANCELADA <> 'S' AND r.VALOR_PAGO < r.VALOR AND r.DATA_PGTO < '1900-01-01' AND r.VENCIMENTO < CURDATE())`;

/** WHERE do relatório; `proprio`: código do vendedor quando ele só pode ver os contratos dele. */
function montarFiltro(q, { restricao = '', proprio = 0 } = {}) {
	base.conferirPeriodos(q, PERIODOS);
	const where = [`a.TIPO = '4' AND ${base.CURSO} = 0`];
	const repl = {};
	if (restricao) where.push(restricao.replace(/^\s*AND\s+/, ''));
	if (proprio) { where.push('a.VENDEDOR = :proprio'); repl.proprio = proprio; }
	for (const [chave, coluna] of [['cadastro', 'a.DATA_CADASTRO'], ['aprovacao', 'a.DATA_APROV'], ['cancelamento', 'can.DATA']]) {
		c.periodo(where, repl, coluna, chave, { de: q[`${chave}_inicio`], ate: q[`${chave}_fim`] });
	}
	if (c.data(q.vigencia_inicio)) { where.push('a.INICIO_VIGENCIA >= :vigencia_de'); repl.vigencia_de = c.data(q.vigencia_inicio); }
	if (c.data(q.vigencia_fim)) { where.push("a.FIM_VIGENCIA <= :vigencia_ate AND a.FIM_VIGENCIA > '1900-01-01'"); repl.vigencia_ate = c.data(q.vigencia_fim); }
	for (const [chave, coluna] of [['empresa', 'a.FILIAL'], ['cliente', 'a.CLIENTE'], ['responsavel', 'a.CODIGO_RESPONSAVEL_FINANCEIRO'], ['vendedor', 'a.VENDEDOR'], ['captador', 'a.USUARIO_CAPTADOR_ID'], ['operador', 'a.USUARIO_OPERADOR_ID']]) {
		if (Number(q[chave]) > 0) { where.push(`${coluna} = :${chave}`); repl[chave] = Number(q[chave]); }
	}
	const situacoes = base.textos(q.situacoes, base.SITUACOES.map((s) => s.valor));
	if (situacoes.length) { where.push('a.SITUACAO IN (:situacoes)'); repl.situacoes = situacoes; }
	const status = base.lista(q.status);
	if (status.length) { where.push('a.STATUS IN (:status)'); repl.status = status; }
	if (Number(q.periodico) > 0) { where.push(base.comPeriodico('= :periodico')); repl.periodico = Number(q.periodico); }
	if (c.data(q.assinatura_inicio) || c.data(q.assinatura_fim)) {
		// Data do periódico (início e fim), como o filtro "data da assinatura" do desktop
		const datas = [];
		if (c.data(q.assinatura_inicio)) { datas.push('per.dataInicio >= :assinatura_de'); repl.assinatura_de = c.data(q.assinatura_inicio); }
		if (c.data(q.assinatura_fim)) { datas.push("per.dataFim <= :assinatura_ate AND per.dataFim > '1900-01-01'"); repl.assinatura_ate = c.data(q.assinatura_fim); }
		where.push(`EXISTS (SELECT 1 FROM ${PRI()}.pro_orca pa JOIN ${PRI()}.editora_periodico per ON per.id = pa.PERIODICO_ID WHERE pa.ORCAMENTO = a.CODIGO AND ${datas.join(' AND ')})`);
	}
	if (q.inadimplentes === 'S') where.push(`${VENCIDO()} > 0`);
	return { where: where.join(' AND '), repl };
}

const numeros = (l, chaves) => ({ ...l, ...Object.fromEntries(chaves.map((k) => [k, Number(l[k]) || 0])) });

/* ---------- Listas do analítico ---------- */

const ASSINATURAS = () => `SELECT DISTINCT x.ORCAMENTO AS contrato, TRIM(per.nomePeriodico) AS periodico, x.QUANTIDADE_EDICOES AS edicoes, TRIM(ed.DESCRICAO) AS edicao_inicial FROM ${PRI()}.pro_orca x
	JOIN ${PRI()}.editora_periodico per ON per.id = x.PERIODICO_ID LEFT JOIN ${PUB()}.cad_prod ed ON ed.CODIGO = x.EDICAO_INICIAL_ID AND x.EDICAO_INICIAL_ID > 0
	WHERE x.ORCAMENTO IN (:contratos) AND x.PERIODICO_ID > 0`;
const PRODUTOS = (condicao) => `SELECT x.ORCAMENTO AS contrato, x.PRODUTO AS produto, TRIM(p.DESCRICAO) AS nome, x.QUANTIDADE AS quantidade, x.UNITARIO AS unitario, x.DESCONTO AS desconto,
	ROUND(x.QUANTIDADE * x.UNITARIO - x.DESCONTO, 2) AS total, IF(x.QTDE_FATURADA > 0, 'ENVIADA', 'PENDENTE') AS envio
	FROM ${PRI()}.pro_orca x LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = x.PRODUTO WHERE x.ORCAMENTO IN (:contratos) AND ${condicao} ORDER BY x.ORCAMENTO, x.SEQUENCIA`;
const LISTAS = {
	produtos: () => PRODUTOS('IFNULL(x.PERIODICO_ID, 0) = 0'),
	edicoes: () => PRODUTOS('x.PERIODICO_ID > 0'),
	servicos: () => `SELECT x.ORCAMENTO AS contrato, x.SERVICO AS servico, TRIM(s.APLICACAO) AS nome, x.QUANTIDADE AS quantidade, x.UNITARIO AS unitario, x.DESCONTO AS desconto, ROUND(x.QUANTIDADE * x.UNITARIO - x.DESCONTO, 2) AS total
		FROM ${PRI()}.ser_orca x LEFT JOIN ${PUB()}.cad_serv s ON s.CODIGO = x.SERVICO WHERE x.ORCAMENTO IN (:contratos) ORDER BY x.ORCAMENTO, x.SEQUENCIA`,
	parcelas: () => `SELECT x.ORCAMENTO AS contrato, x.PARCELA AS parcela, ${c.DATA('x.VENCIMENTO')} AS vencimento, x.VALOR AS total, x.FATURADO AS faturado FROM ${PRI()}.par_orca x WHERE x.ORCAMENTO IN (:contratos) ORDER BY x.ORCAMENTO, x.VENCIMENTO, x.PARCELA`,
	assinaturas: ASSINATURAS,
	vencidos: () => `SELECT nf.PEDIDO AS contrato, TRIM(r.DOCUMENTO) AS documento, r.PARCELA AS parcela, ${c.DATA('r.VENCIMENTO')} AS vencimento, r.VALOR - r.VALOR_PAGO AS total, DATEDIFF(CURDATE(), r.VENCIMENTO) AS dias
		FROM ${PRI()}.cad_nf nf JOIN ${FIN()}.ct_receb r ON r.CHAVE_MVTO = nf.CODIGO WHERE nf.PEDIDO IN (:contratos) AND nf.CANCELADA <> 'S' AND r.VALOR_PAGO < r.VALOR AND r.DATA_PGTO < '1900-01-01' AND r.VENCIMENTO < CURDATE() ORDER BY nf.PEDIDO, r.VENCIMENTO`,
};
const NUMEROS = ['quantidade', 'unitario', 'desconto', 'total', 'edicoes', 'parcela', 'dias'];
const limparNumeros = (l) => Object.fromEntries(Object.entries(l).map(([k, v]) => [k, NUMEROS.includes(k) ? Number(v) || 0 : v]));

/** Nomes dos periódicos de cada contrato. Tabela derivada: calcular contrato a contrato levava 10 s numa base com 29 mil deles. */
const NOMES_PERIODICOS = () => `(SELECT x.ORCAMENTO, GROUP_CONCAT(DISTINCT TRIM(per.nomePeriodico) ORDER BY per.nomePeriodico SEPARATOR ', ') AS periodicos
		FROM (SELECT ORCAMENTO, PERIODICO_ID FROM ${PRI()}.pro_orca WHERE PERIODICO_ID > 0 UNION SELECT ORCAMENTO, PERIODICO_ID FROM ${PRI()}.ser_orca WHERE PERIODICO_ID > 0) x
		JOIN ${PRI()}.editora_periodico per ON per.id = x.PERIODICO_ID GROUP BY x.ORCAMENTO)`;

async function analitico(q, filtro) {
	const agrupar = AGRUPAMENTOS[q.agrupar] ? q.agrupar : 'nenhum';
	const g = AGRUPAMENTOS[agrupar];
	const linhas = await c.b.consultar(`SELECT ${DADOS()}, ${VENCIDO()} AS vencido, a.OBSERVACOES AS observacoes,
			nomes.periodicos
		FROM ${FROM()} LEFT JOIN ${NOMES_PERIODICOS()} nomes ON nomes.ORCAMENTO = a.CODIGO WHERE ${filtro.where} ORDER BY ${g.ordem ? `${g.ordem}, ` : ''}${ORDENS[q.ordenar] || ORDENS.codigo} LIMIT ${LIMITE + 1}`, filtro.repl);
	const exibir = base.textos(q.exibir, EXIBIR.map((x) => x.valor));
	const contratos = linhas.slice(0, LIMITE).map((l) => Number(l.codigo));
	const listas = await Promise.all(exibir.filter((x) => LISTAS[x]).map(async (x) => [x, await base.porContrato(LISTAS[x](), contratos)]));
	return linhas.map(({ observacoes, ...l }) => ({
		...numeros(l, ['codigo', 'empresa', 'cliente', 'valor', 'vencido']), situacao_nome: base.nomeSituacao(l.situacao), grupo: g.texto ? g.texto(l) : '',
		...(exibir.includes('observacoes') ? { observacoes: String(observacoes || '').trim() } : {}),
		...Object.fromEntries(listas.map(([nome, mapa]) => [nome, (mapa.get(Number(l.codigo)) || []).map(limparNumeros)])),
	}));
}

/* ---------- Outros modelos ---------- */

async function primeiroEnvio(q, filtro) {
	const linhas = await c.b.consultar(`SELECT ${DADOS()}, po.EDICAO_INICIAL_ID AS edicao, TRIM(ed.DESCRICAO) AS edicao_nome, TRIM(per.nomePeriodico) AS periodico_nome, TRIM(fp.DESCRICAO) AS forma_pagamento,
			TRIM(tr.RAZAO_SOCIAL) AS transportadora, SUM(ROUND(po.QUANTIDADE * po.UNITARIO - po.DESCONTO, 2)) AS valor_assinatura
		FROM ${FROM()} JOIN ${PRI()}.pro_orca po ON po.ORCAMENTO = a.CODIGO AND po.PERIODICO_ID > 0
		LEFT JOIN ${PRI()}.editora_periodico per ON per.id = po.PERIODICO_ID
		LEFT JOIN ${PUB()}.cad_prod ed ON ed.CODIGO = po.EDICAO_INICIAL_ID AND po.EDICAO_INICIAL_ID > 0
		LEFT JOIN ${PUB()}.cad_fpgt fp ON fp.CODIGO = a.FORMA_PAGAMENTO
		LEFT JOIN ${PUB()}.cad_forn tr ON tr.CODIGO = a.TRANSPORTADORA
		WHERE ${filtro.where} GROUP BY a.CODIGO, po.EDICAO_INICIAL_ID, po.PERIODICO_ID ORDER BY ${ORDENS[q.ordenar] || ORDENS.codigo} LIMIT ${LIMITE + 1}`, filtro.repl);
	return linhas.map((l) => ({ ...numeros(l, ['codigo', 'empresa', 'cliente', 'edicao', 'valor_assinatura']), valor: Number(l.valor_assinatura) || 0, situacao_nome: base.nomeSituacao(l.situacao), grupo: '' }));
}

/** Contratos distintos por periódico (itens de produto e de serviço). */
const PERIODICOS_DO_CONTRATO = () => `JOIN (SELECT x.ORCAMENTO, x.PERIODICO_ID, SUM(x.QUANTIDADE * x.UNITARIO - x.DESCONTO) AS valor FROM
		(SELECT ORCAMENTO, PERIODICO_ID, QUANTIDADE, UNITARIO, DESCONTO FROM ${PRI()}.pro_orca WHERE PERIODICO_ID > 0 UNION ALL SELECT ORCAMENTO, PERIODICO_ID, QUANTIDADE, UNITARIO, DESCONTO FROM ${PRI()}.ser_orca WHERE PERIODICO_ID > 0) x
		GROUP BY x.ORCAMENTO, x.PERIODICO_ID) it ON it.ORCAMENTO = a.CODIGO
	JOIN ${PRI()}.editora_periodico per ON per.id = it.PERIODICO_ID`;

async function sinteticoData(q, filtro) {
	const linhas = await c.b.consultar(`SELECT per.id AS periodico, TRIM(per.nomePeriodico) AS periodico_nome, ${c.DATA('a.DATA_CADASTRO')} AS data_cadastro, COUNT(DISTINCT a.CODIGO) AS contratos, ROUND(SUM(it.valor), 2) AS valor
		FROM ${FROM()} ${PERIODICOS_DO_CONTRATO()} WHERE ${filtro.where} GROUP BY per.id, a.DATA_CADASTRO ORDER BY per.nomePeriodico, per.id, a.DATA_CADASTRO LIMIT ${LIMITE + 1}`, filtro.repl);
	return linhas.map((l) => ({ ...numeros(l, ['periodico', 'contratos', 'valor']), grupo: l.periodico_nome }));
}

async function sinteticoCliente(q, filtro) {
	const porPeriodico = q.agrupar === 'periodico';
	const linhas = await c.b.consultar(`SELECT ${DADOS()}, per.id AS periodico, TRIM(per.nomePeriodico) AS periodico_nome, ROUND(it.valor, 2) AS valor_periodico
		FROM ${FROM()} ${PERIODICOS_DO_CONTRATO()} WHERE ${filtro.where}
		ORDER BY ${porPeriodico ? 'per.nomePeriodico, cl.NOME' : 'cl.NOME, a.CLIENTE, per.nomePeriodico'}, a.CODIGO LIMIT ${LIMITE + 1}`, filtro.repl);
	return linhas.map((l) => ({
		...numeros(l, ['codigo', 'empresa', 'cliente', 'periodico']), valor: Number(l.valor_periodico) || 0, situacao_nome: base.nomeSituacao(l.situacao),
		grupo: porPeriodico ? l.periodico_nome : `${l.cliente} - ${l.cliente_nome || ''}`,
	}));
}

const GERAR = { ANALITICO: analitico, PRIMEIRO_ENVIO: primeiroEnvio, SINTETICO_DATA: sinteticoData, SINTETICO_CLIENTE: sinteticoCliente };

async function relatorio(q, acesso) {
	await base.exigirEstrutura();
	const modelo = GERAR[q.modelo] ? q.modelo : 'ANALITICO';
	const linhas = await GERAR[modelo](q, montarFiltro(q, acesso));
	const data = linhas.slice(0, LIMITE);
	const contratos = modelo === 'SINTETICO_DATA' ? data.reduce((s, l) => s + l.contratos, 0) : new Set(data.map((l) => l.codigo)).size;
	return { modelo, total: data.length, cortado: linhas.length > LIMITE, limite: LIMITE, data, totais: { contratos, valor: c.b.r2(data.reduce((s, l) => s + l.valor, 0)), vencido: c.b.r2(data.reduce((s, l) => s + (l.vencido || 0), 0)) } };
}

/** Listas da tela: modelos, agrupamentos, o que exibir, situações, status, periódicos e empresas liberadas. */
async function opcoes(condicaoEmpresa = '') {
	const [status, periodicos, empresas] = await Promise.all([
		c.b.consultar(`SELECT CODIGO AS codigo, TRIM(DESCRICAO) AS nome FROM ${PUB()}.cad_status WHERE MOSTRAR_CONTRATO = 'True' ORDER BY DESCRICAO`),
		c.b.consultar(`SELECT id AS codigo, TRIM(nomePeriodico) AS nome FROM ${PRI()}.editora_periodico WHERE TRIM(IFNULL(nomePeriodico, '')) <> '' ORDER BY nomePeriodico`),
		c.b.consultar(`SELECT e.FILIAL AS codigo, COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), TRIM(e.RAZAO_SOCIAL)) AS nome FROM ${PRI()}.empresas e WHERE 1 = 1${condicaoEmpresa} ORDER BY e.FILIAL`),
	]);
	return { modelos: MODELOS, exibir: EXIBIR, situacoes: base.SITUACOES, agrupamentos: Object.entries(AGRUPAMENTOS).map(([valor, g]) => ({ valor, texto: g.rotulo })), status, periodicos, empresas };
}

/**
 * Empresa que já vem escolhida no filtro: com o parâmetro do sistema "Exigir empresa" (EXIGIR_EMPRESA), a do login, como o
 * desktop; senão, 0 (todas). Só vale se estiver entre as liberadas ao usuário.
 */
async function empresaInicial(empresas) {
	const [p] = await c.b.consultar(`SELECT EXIGIR_EMPRESA AS exigir FROM ${PRI()}.parametros LIMIT 1`).catch(() => []);
	if (!p || p.exigir !== 'S') return 0;
	const login = await require('../../../utils/parametros_cliente').empresaDoLogin().catch(() => null);
	const filial = login ? Number(login.filial) || 0 : 0;
	return empresas.some((e) => Number(e.codigo) === filial) ? filial : 0;
}

module.exports = { MODELOS, EXIBIR, AGRUPAMENTOS, montarFiltro, relatorio, opcoes, empresaInicial };
