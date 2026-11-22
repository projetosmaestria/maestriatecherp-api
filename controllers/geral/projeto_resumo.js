const { QueryTypes } = require('sequelize');
const db = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const fornecedorColaborador = require('../../utils/fornecedor_colaborador');

/*
 * Números dos projetos: prévia da listagem (GET /projeto/:id/resumo), realizado do planejamento no cadastro
 * (GET /projeto/:id), tela inicial do módulo Projetos (GET /projeto/painel) e Resumo dos projetos
 * (GET /projeto/resumo_projetos). As quatro usam as MESMAS consultas daqui (agregadas por projeto, sem N+1), então o
 * número de um projeto é igual em todas.
 *
 * Também a Análise do projeto (GET /projeto/:id/analise, ./projeto_analise.js). Decisões em
 * docs/projetos/painel_projeto_proposta.md (11, 12, 13 e 15):
 *   - Realizado (pago/recebido) = VALOR_PAGO dos títulos com pagamento (o valor efetivamente pago, com juros e
 *     descontos), não mais o valor do título; `valor_pagos` guarda o valor dos títulos pagos e `descontos`/`acrescimos`
 *     (juros, multa e acréscimo) vêm à parte. A pagar/receber = valor dos títulos sem pagamento. O desktop e a baixa da
 *     web dividem o título na baixa parcial (o pago fica com o valor pago, PARCIAL = 'S', e o restante vira um título
 *     novo em aberto), então o restante continua "em aberto"; título pago a menos sem divisão (legado) conta pelo pago.
 *   - Orçamentos/pedidos separados: em aberto (EA), reprovados (RE), pedidos aprovados a faturar (AI/AP = "não
 *     faturados"), faturados (FI/FP), baixa manual (BM) e cancelados (CA, só contagem). Vendido = AI/AP/FI/FP/BM;
 *     faturado pelas notas = notas de venda não canceladas (transação com "Gerar BI", como os painéis de vendas) ligadas
 *     aos pedidos do projeto (pedidos_nf), cada nota uma vez por projeto.
 *   - Custo estimado = o do planejamento ou, vazio, a soma do custo estimado das atividades (CUSTO_ESTIMADO_SQL).
 * Orçamentos/pedidos só com os produtos marcados para o resumo quando PRODUTOS_PARA_RESUMO_PROJETOS = S.
 *
 * Diferente do desktop (que não filtrava): só as empresas liberadas ao usuário, as regras de visibilidade de cada tela
 * (contas a receber: vendedor/origem; contas a pagar: lista de fornecedores do colaborador; vendas: empresa/setor e
 * "ver de outros vendedores"; OPs: sem a 400.12 só as do próprio usuário), títulos agrupados contados uma vez (o de
 * origem, com AGRUP_DESTINO, fica fora) e orçamentos/pedidos cancelados fora das quantidades e valores (contados à
 * parte em `cancelados`). O pedido é do projeto por ID_PROJETO ou PROJETO_SERVICO_ID (o mesmo pedido conta uma vez em
 * cada projeto); a OP é do projeto pelos pedidos de origem (ped_prod).
 * Bloco sem a permissão da tela de origem volta { bloqueado: true, mensagem } com o caminho.
 */

const FIN = () => bancoEmpresa.banco('financeiro');
const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const PRO = () => bancoEmpresa.banco('producao');
const consultar = (sql, replacements) => db.query(sql, { replacements, type: QueryTypes.SELECT });

const PERMISSOES = {
	pagar: { codigo: '115.01', acao: 'consultar o contas a pagar', caminho: 'Aba Financeiro &gt; Pagamentos &gt; Lançamentos/baixas &gt; 115 - Geral &gt; Marcar Consultar (115.01)' },
	receber: { codigo: '102.01', acao: 'consultar o contas a receber', caminho: 'Aba Financeiro &gt; Recebimentos &gt; Lançamentos/baixas &gt; 102 - Geral &gt; Marcar Consultar (102.01)' },
	vendas: {
		codigo: '017.03 ou 019.03', acao: 'consultar orçamentos e pedidos de venda',
		caminho: 'Aba Venda e Faturamento &gt; Venda &gt; 017 - Contratos (em aberto)/Orçamentos/Ordens de serviço &gt; Marcar Consultar Orçamentos (017.03), ou 019 - Contratos (finalizados)/Pedidos &gt; Marcar Consultar Pedidos (orig. de Orçamentos) (019.03)',
	},
	ops: { codigo: '424.01', acao: 'consultar ordens de produção', caminho: 'Aba PPCP &gt; Cadastro &gt; 424 - Ordem de Produção &gt; Marcar Consultar (424.01)' },
	atividades: { codigo: '1033.01', acao: 'consultar as atividades do projeto', caminho: 'Aba Financeiro &gt; Cadastros &gt; 1033 - Atividades do projeto &gt; Marcar Consultar (1033.01)' },
};
const bloqueado = (p) => ({
	bloqueado: true,
	permissao: p.codigo,
	mensagem: `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; ${p.caminho}</small>`,
});
const valor = (v) => Math.round((Number(v) || 0) * 100) / 100;
const inteiro = (v) => Number(v) || 0;
const DATA = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Permissões e condições de visibilidade de cada bloco, calculadas uma vez por requisição.
 * opcoes.empresa: só o movimento dessa empresa (já conferida como liberada por quem chama).
 * opcoes.blocos: quais blocos montar (padrão: todos).
 * Cada bloco: { bloqueado, mensagem } ou { cond } (condição SQL começando com " AND ", sobre o apelido do bloco:
 * x = título, c = orçamento/pedido, p = OP).
 */
async function contexto(req, opcoes = {}) {
	const empresa = Number(opcoes.empresa) || 0;
	const blocos = opcoes.blocos || ['pagar', 'receber', 'vendas', 'ops', 'atividades'];
	const pode = (c) => helper.verificarPermissao(c, req.userId);
	const daEmpresa = (coluna) => (empresa ? ` AND ${coluna} = ${empresa}` : '');
	const ctx = { empresa, usuario: Number(req.userId) || 0 };
	const filialTitulo = blocos.some((b) => b === 'pagar' || b === 'receber') ? (await filiais.condicao(req, 'x.FILIAL')) + daEmpresa('x.FILIAL') : '';

	if (blocos.includes('pagar')) {
		ctx.pagar = (await pode(PERMISSOES.pagar.codigo))
			? { cond: `${filialTitulo}${await fornecedorColaborador.condicao(req, 'x.FORNECEDOR')}` }
			: bloqueado(PERMISSOES.pagar);
	}
	if (blocos.includes('receber')) {
		const receberTela = require('../financeiro/contas_receber');
		const acesso = await receberTela.acessoRecebimentos(req);
		ctx.receber = acesso.permitido
			? { cond: `${filialTitulo}${receberTela.condicaoAcesso(acesso, 'x')}`, so_os_seus: !!acesso.restritoAoProprio }
			: bloqueado(PERMISSOES.receber);
	}
	if (blocos.includes('vendas')) {
		const [orcamentos, pedidos] = await Promise.all([pode('017.03'), pode('019.03')]);
		if (!orcamentos && !pedidos) ctx.vendas = bloqueado(PERMISSOES.vendas);
		else {
			const outros = (await pode('017.13')) || (await pode('019.09'));
			const u = ctx.usuario;
			const partes = ["c.TIPO IN ('1', '2', '3')"];
			if (!outros) partes.push(`(c.VENDEDOR = ${u} OR c.TECNICO_EXECUCAO_OS_ID = ${u} OR c.TECNICO_ORCAMENTO_OS_ID = ${u})`);
			// Só os em aberto (017.03) ou só os pedidos (019.03), conforme a permissão
			if (!orcamentos) partes.push("c.SITUACAO IN ('AI', 'AP', 'FP', 'FI', 'BM', 'CA')");
			if (!pedidos) partes.push("c.SITUACAO IN ('EA', 'RE')");
			const produtosResumo = opcoes.produtosResumo !== undefined ? !!opcoes.produtosResumo : await produtosDoResumo();
			if (produtosResumo) {
				partes.push(`EXISTS (SELECT 1 FROM ${PRI()}.pro_orca po JOIN ${PUB()}.cad_prod pr ON pr.CODIGO = po.PRODUTO AND pr.SELECIONADO_RESUMO_PROJETOS = 'S' WHERE po.ORCAMENTO = c.CODIGO)`);
			}
			const regrasVenda = require('../vendas/pedido_venda_parametros');
			ctx.vendas = {
				cond: ` AND ${partes.join(' AND ')}${await regrasVenda.visibilidade(req, 'c')}${daEmpresa('c.FILIAL')}`,
				so_os_seus: !outros, so_produtos_do_resumo: !!produtosResumo,
			};
		}
	}
	if (blocos.includes('ops')) {
		if (!(await pode(PERMISSOES.ops.codigo))) ctx.ops = bloqueado(PERMISSOES.ops);
		else {
			const visProducao = require('../../utils/visibilidade_producao');
			ctx.ops = { cond: `${await visProducao.condicao(req, 'p', { proprias: true })}${daEmpresa('p.FILIAL')}` };
		}
	}
	if (blocos.includes('atividades')) {
		ctx.atividades = (await pode(PERMISSOES.atividades.codigo)) ? { cond: '' } : bloqueado(PERMISSOES.atividades);
	}
	return ctx;
}

/** PRODUTOS_PARA_RESUMO_PROJETOS = S: só os orçamentos/pedidos com produto marcado para o resumo. */
async function produtosDoResumo() {
	const s = await require('../../utils/parametros_cliente').sistema();
	return String((s && s.PRODUTOS_PARA_RESUMO_PROJETOS) || '').toUpperCase() === 'S';
}

/*
 * ---------- Consultas agregadas por projeto ----------
 * Cada função devolve um SELECT agrupado por projeto (coluna `projeto`), para usar sozinho (prévia: alvo = um projeto)
 * ou como tabela derivada ligada a publico.projeto (painel e resumo: alvo = todos). Com `periodos`
 * ({ atual: { ini, fim }, anterior: { ini, fim } }) acrescenta as colunas do período (sufixo _p) e do período anterior
 * (sufixo _a). Datas de hoje no fuso de São Paulo.
 */
const alvoTitulo = (codigo) => (codigo ? `x.ID_PROJETO = ${Number(codigo)}` : 'x.ID_PROJETO > 0');
const ABERTO = 'x.VALOR_PAGO <= 0';
const PAGO = 'x.VALOR_PAGO > 0';
// Datas entram na consulta como texto conferido (AAAA-MM-DD), sem parâmetros nomeados: o filtro avançado acrescenta
// texto digitado pelo usuário (já escapado), e um ":nome" dentro dele não pode ser tomado por parâmetro
const lit = (d) => { if (!DATA.test(String(d))) throw new Error('Data inválida.'); return `'${d}'`; };
const HOJE = () => lit(hoje());
/** Data preenchida (o desktop grava NULL, '0000-00-00' ou '1899-12-30' para "sem data"); nunca NULL, para o NOT funcionar. */
const preenchida = (coluna) => `(${coluna} IS NOT NULL AND ${coluna} > '1900-01-01')`;
const VENCIDO = () => `${ABERTO} AND x.VENCIMENTO > '1900-01-01' AND x.VENCIMENTO < ${HOJE()}`;
const PER = (periodos, s) => (s === 'p' ? periodos.atual : periodos.anterior);
const entre = (coluna, periodos, s) => `${coluna} BETWEEN ${lit(PER(periodos, s).ini)} AND ${lit(PER(periodos, s).fim)}`;

/** Juros, multa e acréscimo do título (ct_pagar não tem ACRESCIMO). */
const ACRESCIMOS = (receber) => `IFNULL(x.JUROS, 0) + IFNULL(x.VALOR_MULTA, 0)${receber ? ' + IFNULL(x.ACRESCIMO, 0)' : ''}`;

function somasTitulo(periodos, receber = false) {
	let sql = `COUNT(*) titulos, COALESCE(SUM(x.VALOR), 0) total,
		COALESCE(SUM(IF(${PAGO}, x.VALOR_PAGO, 0)), 0) pago, COALESCE(SUM(IF(${PAGO}, x.VALOR, 0)), 0) valor_pagos, SUM(${PAGO}) titulos_pagos,
		COALESCE(SUM(IF(${PAGO}, IFNULL(x.DESCONTO, 0), 0)), 0) descontos, COALESCE(SUM(IF(${PAGO}, ${ACRESCIMOS(receber)}, 0)), 0) acrescimos,
		COALESCE(SUM(IF(${PAGO}, 0, x.VALOR)), 0) aberto,
		COALESCE(SUM(IF(${VENCIDO()}, x.VALOR, 0)), 0) vencido, SUM(${ABERTO}) titulos_abertos, SUM(${VENCIDO()}) titulos_vencidos`;
	if (periodos) {
		for (const s of ['p', 'a']) {
			// Pago/recebido no período: valor pago dos títulos com data do pagamento no período (decisão 11);
			// a vencer no período: em aberto com vencimento no período
			sql += `, COALESCE(SUM(IF(${PAGO} AND ${entre('x.DATA_PGTO', periodos, s)}, x.VALOR_PAGO, 0)), 0) pago_${s},
				SUM(${PAGO} AND ${entre('x.DATA_PGTO', periodos, s)}) titulos_pagos_${s},
				COALESCE(SUM(IF(${ABERTO} AND ${entre('x.VENCIMENTO', periodos, s)}, x.VALOR, 0)), 0) vence_${s}`;
		}
	}
	return sql;
}

/** Contas a pagar por projeto (ct_pagar). bloco: ctx.pagar (com cond). */
const sqlPagar = (bloco, { codigo, periodos } = {}) => `SELECT x.ID_PROJETO projeto, ${somasTitulo(periodos)}
	FROM ${FIN()}.ct_pagar x WHERE ${alvoTitulo(codigo)} AND IFNULL(x.AGRUP_DESTINO, 0) = 0${bloco.cond} GROUP BY x.ID_PROJETO`; // baixas-somente-leitura

/** Contas a receber por projeto (ct_receb). bloco: ctx.receber (com cond). */
const sqlReceber = (bloco, { codigo, periodos } = {}) => `SELECT x.ID_PROJETO projeto, ${somasTitulo(periodos, true)}
	FROM ${FIN()}.ct_receb x WHERE ${alvoTitulo(codigo)} AND IFNULL(x.AGRUP_DESTINO, 0) = 0${bloco.cond} GROUP BY x.ID_PROJETO`; // baixas-somente-leitura

/** Pedido → projeto (ID_PROJETO ou PROJETO_SERVICO_ID; UNION: o mesmo pedido conta uma vez em cada projeto). */
const pedidoProjeto = (codigo) => {
	const filtro = (coluna) => (codigo ? `${coluna} = ${Number(codigo)}` : `${coluna} > 0`);
	return `(SELECT CODIGO orc, ID_PROJETO projeto FROM ${PRI()}.cad_orca WHERE ${filtro('ID_PROJETO')}
		UNION SELECT CODIGO orc, PROJETO_SERVICO_ID projeto FROM ${PRI()}.cad_orca WHERE ${filtro('PROJETO_SERVICO_ID')})`;
};

const VALIDO = "c.SITUACAO <> 'CA'";
const FATURADO = "c.SITUACAO IN ('FI', 'FP')";
// Pedido vendido: aprovado (a faturar), faturado ou com baixa manual (decisão 12)
const VENDIDO = "c.SITUACAO IN ('AI', 'AP', 'FI', 'FP', 'BM')";
const SITUACOES_VENDA = { em_aberto: "c.SITUACAO = 'EA'", reprovados: "c.SITUACAO = 'RE'", aprovados: "c.SITUACAO IN ('AI', 'AP')", baixa_manual: "c.SITUACAO = 'BM'" };
/** Nota de venda: não cancelada, de transação com "Gerar BI" (regra dos painéis de vendas). Apelido nf. */
const NOTA_VENDA = () => `IFNULL(nf.CANCELADA, 'N') <> 'S'
	AND EXISTS (SELECT 1 FROM ${PRI()}.transacoes tv WHERE tv.CODIGO = nf.TRANSACAO AND tv.FILIAL = nf.FILIAL AND tv.GERAR_BI = 'S')`;

/**
 * Notas de venda por projeto (cada nota uma vez por projeto, ligada a pedidos não cancelados do projeto por
 * pedidos_nf), com a visibilidade de Vendas do pedido. Nota de pedidos de dois projetos conta inteira em cada um.
 */
function sqlNotas(bloco, { codigo, periodos } = {}) {
	let somas = 'COUNT(*) notas, COALESCE(SUM(nf.TOTAL_NF), 0) valor_faturado_nf';
	if (periodos) for (const s of ['p', 'a']) somas += `, COALESCE(SUM(IF(${entre('DATE(nf.DATA_EMISSAO)', periodos, s)}, nf.TOTAL_NF, 0)), 0) valor_faturado_nf_${s}`;
	return `SELECT z.projeto, ${somas}
		FROM (SELECT DISTINCT vp.projeto, pn.NF FROM ${pedidoProjeto(codigo)} vp JOIN ${PRI()}.cad_orca c ON c.CODIGO = vp.orc
			JOIN ${PRI()}.pedidos_nf pn ON pn.PEDIDO = c.CODIGO AND pn.COMP_VEND = 'V' WHERE ${VALIDO}${bloco.cond}) z
		JOIN ${PRI()}.cad_nf nf ON nf.CODIGO = z.NF AND ${NOTA_VENDA()} GROUP BY z.projeto`;
}

/**
 * Orçamentos/pedidos por projeto (cad_orca), separados por situação (decisão 12), com o valor faturado pelas notas.
 * Cancelados fora das quantidades e valores (contados em `cancelados`). bloco: ctx.vendas.
 */
function sqlVendas(bloco, { codigo, periodos } = {}) {
	let somas = `SUM(${VALIDO}) quantidade, COALESCE(SUM(IF(${VALIDO}, c.TOTAL_GERAL, 0)), 0) valor_total,
		SUM(${VENDIDO}) pedidos, COALESCE(SUM(IF(${VENDIDO}, c.TOTAL_GERAL, 0)), 0) valor_vendido,
		SUM(${FATURADO}) faturados, COALESCE(SUM(IF(${FATURADO}, c.TOTAL_GERAL, 0)), 0) valor_faturados,
		${Object.entries(SITUACOES_VENDA).map(([k, cond]) => `SUM(${cond}) ${k}, COALESCE(SUM(IF(${cond}, c.TOTAL_GERAL, 0)), 0) valor_${k}`).join(',\n\t\t')},
		SUM(c.SITUACAO = 'CA') cancelados`;
	if (periodos) {
		for (const s of ['p', 'a']) {
			somas += `, SUM(${VALIDO} AND ${entre('c.DATA_CADASTRO', periodos, s)}) lancados_${s},
				COALESCE(SUM(IF(${VALIDO} AND ${entre('c.DATA_CADASTRO', periodos, s)}, c.TOTAL_GERAL, 0)), 0) valor_lancados_${s},
				SUM(${FATURADO} AND ${entre('c.DATA_CADASTRO', periodos, s)}) faturados_${s},
				COALESCE(SUM(IF(${FATURADO} AND ${entre('c.DATA_CADASTRO', periodos, s)}, c.TOTAL_GERAL, 0)), 0) valor_faturados_${s}`;
		}
	}
	// Prévia (um projeto): consulta direta; painel/resumo (todos): pelo vínculo pedido → projeto
	const pedidos = codigo
		? `SELECT ${Number(codigo)} projeto, ${somas} FROM ${PRI()}.cad_orca c
			WHERE (c.ID_PROJETO = ${Number(codigo)} OR c.PROJETO_SERVICO_ID = ${Number(codigo)})${bloco.cond}`
		: `SELECT vp.projeto, ${somas} FROM ${pedidoProjeto()} vp JOIN ${PRI()}.cad_orca c ON c.CODIGO = vp.orc
		WHERE 1 = 1${bloco.cond} GROUP BY vp.projeto`;
	const nfP = periodos ? ['p', 'a'].map((s) => `, COALESCE(n.valor_faturado_nf_${s}, 0) valor_faturado_nf_${s}`).join('') : '';
	return `SELECT v.*, COALESCE(n.notas, 0) notas, COALESCE(n.valor_faturado_nf, 0) valor_faturado_nf${nfP}
		FROM (${pedidos}) v LEFT JOIN (${sqlNotas(bloco, { codigo, periodos })}) n ON n.projeto = v.projeto`;
}

/** Custo estimado do projeto (apelido projeto): o do planejamento ou, vazio, a soma do das atividades (decisão 13). */
const CUSTO_ESTIMADO_SQL = () => `IF(projeto.CUST_ESTIMADO > 0, projeto.CUST_ESTIMADO,
	(SELECT NULLIF(SUM(ae.CUSTO_ESTIMADO), 0) FROM ${PUB()}.projeto_atividades ae WHERE ae.LIG_ID_PROJETO = projeto.ID_PROJETO))`;

/**
 * Estimados do projeto (decisão 13): custo = planejamento ou Σ custo estimado das atividades; receita (R$) = faturamento
 * estimado ou Σ receita estimada das atividades (a "Receita %" do planejamento é percentual e fica à parte).
 * p: projeto de controllers/geral/projeto.js carregar(); ativ: { custo_estimado, receita_estimada } das atividades.
 */
function estimados(p, ativ = {}) {
	const custoPl = Number(p.custo_estimado) || 0;
	const custoAt = valor(ativ.custo_estimado);
	const recPl = Number(p.faturamento_estimado) || 0;
	const recAt = valor(ativ.receita_estimada);
	return {
		custo: custoPl > 0 ? { valor: valor(custoPl), origem: 'planejamento' } : custoAt > 0 ? { valor: custoAt, origem: 'atividades' } : { valor: null, origem: null },
		receita: recPl > 0 ? { valor: valor(recPl), origem: 'faturamento_estimado' } : recAt > 0 ? { valor: recAt, origem: 'atividades' } : { valor: null, origem: null },
		receita_percentual: Number(p.receita_estimada) || null,
	};
}

/** Ordens de produção por projeto (producoes ligadas a pedidos do projeto por ped_prod). bloco: ctx.ops. */
function sqlOps(bloco, { codigo, periodos } = {}) {
	const ABERTA = "p.SITUACAO = 'A'";
	let somas = `COUNT(*) total, SUM(${ABERTA}) abertas, SUM(p.SITUACAO = 'E') encerradas,
		SUM(${ABERTA} AND p.PREVISAO > '1900-01-01' AND DATE(p.PREVISAO) < ${HOJE()}) atrasadas`;
	if (periodos) {
		for (const s of ['p', 'a']) {
			somas += `, SUM(${entre('DATE(p.INICIO)', periodos, s)}) iniciadas_${s},
				SUM(p.SITUACAO = 'E' AND ${entre('DATE(p.TERMINO)', periodos, s)}) encerradas_${s}`;
		}
	}
	return `SELECT op.projeto, ${somas}
		FROM (SELECT DISTINCT vp.projeto, pp.PRODUCAO FROM ${PRO()}.ped_prod pp JOIN ${pedidoProjeto(codigo)} vp ON vp.orc = pp.PEDIDO) op
		JOIN ${PRO()}.producoes p ON p.CODIGO = op.PRODUCAO WHERE 1 = 1${bloco.cond} GROUP BY op.projeto`;
}

/** Atividades por projeto (cadastro compartilhado, sem empresa): andamento e vencidas. */
function sqlAtividades({ codigo, periodos } = {}) {
	const FIM = preenchida('a.DATA_FIM_REAL');
	const INICIO = preenchida('a.DATA_INICIO_REAL');
	let somas = `COUNT(*) total, SUM(${FIM}) concluidas, SUM(${INICIO} AND NOT ${FIM}) em_andamento,
		SUM(NOT ${INICIO} AND NOT ${FIM}) nao_iniciadas,
		SUM(NOT ${FIM} AND ${preenchida('a.DATA_FIM_ESTIMADO')} AND a.DATA_FIM_ESTIMADO < ${HOJE()}) vencidas,
		COALESCE(SUM(a.CUSTO_ESTIMADO), 0) custo_estimado, COALESCE(SUM(a.RECEBIMENTO_ESTIMADO), 0) receita_estimada`;
	if (periodos) for (const s of ['p', 'a']) somas += `, SUM(${FIM} AND ${entre('a.DATA_FIM_REAL', periodos, s)}) concluidas_${s}`;
	return `SELECT a.LIG_ID_PROJETO projeto, ${somas} FROM ${PUB()}.projeto_atividades a
		WHERE ${codigo ? `a.LIG_ID_PROJETO = ${Number(codigo)}` : 'a.LIG_ID_PROJETO > 0'} GROUP BY a.LIG_ID_PROJETO`;
}

const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const dias = (de, ate) => Math.round((Date.parse(ate) - Date.parse(de)) / 86400000);

// ---------- Leitura das linhas ----------
// pago = valor efetivamente pago (VALOR_PAGO); valor_pagos = valor dos títulos pagos; descontos e acrescimos dos pagos
const numerosTitulo = (l = {}) => ({
	titulos: inteiro(l.titulos), total: valor(l.total), pago: valor(l.pago), aberto: valor(l.aberto), vencido: valor(l.vencido),
	titulos_abertos: inteiro(l.titulos_abertos), titulos_vencidos: inteiro(l.titulos_vencidos),
	titulos_pagos: inteiro(l.titulos_pagos), valor_pagos: valor(l.valor_pagos), descontos: valor(l.descontos), acrescimos: valor(l.acrescimos),
});
/*
 * quantidade/valor_total: todos menos os cancelados (orçamentos e pedidos lançados); pedidos/valor_vendido: AI/AP/FI/FP/BM;
 * nao_faturados = aprovados (AI/AP, pedidos a faturar); em_aberto = orçamentos EA; reprovados = RE; baixa_manual = BM;
 * valor_faturado_nf = notas de venda dos pedidos.
 */
const numerosVendas = (l = {}) => ({
	quantidade: inteiro(l.quantidade), valor_total: valor(l.valor_total),
	pedidos: inteiro(l.pedidos), valor_vendido: valor(l.valor_vendido),
	faturados: inteiro(l.faturados), valor_faturados: valor(l.valor_faturados),
	nao_faturados: inteiro(l.aprovados), valor_nao_faturados: valor(l.valor_aprovados),
	em_aberto: inteiro(l.em_aberto), valor_em_aberto: valor(l.valor_em_aberto),
	reprovados: inteiro(l.reprovados), valor_reprovados: valor(l.valor_reprovados),
	aprovados: inteiro(l.aprovados), valor_aprovados: valor(l.valor_aprovados),
	baixa_manual: inteiro(l.baixa_manual), valor_baixa_manual: valor(l.valor_baixa_manual),
	cancelados: inteiro(l.cancelados), notas: inteiro(l.notas), valor_faturado_nf: valor(l.valor_faturado_nf),
});
const numerosOps = (l = {}) => ({ total: inteiro(l.total), abertas: inteiro(l.abertas), encerradas: inteiro(l.encerradas), atrasadas: inteiro(l.atrasadas) });
const numerosAtividades = (l = {}) => Object.fromEntries(['total', 'concluidas', 'em_andamento', 'nao_iniciadas', 'vencidas'].map((k) => [k, inteiro(l[k])]));

/** Contas a pagar e a receber do projeto (realizado do planejamento): { pagar, receber, saldo }. */
async function financeiro(req, codigo, ctxPronto) {
	const ctx = ctxPronto || await contexto(req, { blocos: ['pagar', 'receber'] });
		const pagar = ctx.pagar.bloqueado ? ctx.pagar : numerosTitulo((await consultar(sqlPagar(ctx.pagar, { codigo })))[0]);
	const receber = ctx.receber.bloqueado ? ctx.receber
		: { ...numerosTitulo((await consultar(sqlReceber(ctx.receber, { codigo })))[0]), so_os_seus: ctx.receber.so_os_seus };
	const saldo = pagar.bloqueado || receber.bloqueado ? null : valor(receber.pago - pagar.pago);
	return { pagar, receber, saldo };
}

/** Orçamentos/pedidos do projeto (cad_orca.ID_PROJETO ou PROJETO_SERVICO_ID), com a visibilidade de Vendas. */
async function vendas(req, codigo, produtosResumo, ctxPronto) {
	const ctx = ctxPronto || await contexto(req, { blocos: ['vendas'], produtosResumo });
	if (ctx.vendas.bloqueado) return ctx.vendas;
	const [l] = await consultar(sqlVendas(ctx.vendas, { codigo }));
	return { ...numerosVendas(l), so_os_seus: ctx.vendas.so_os_seus, so_produtos_do_resumo: ctx.vendas.so_produtos_do_resumo };
}

/** Atividades do projeto (cadastro compartilhado, sem empresa): andamento, vencidas e os valores estimados. */
async function atividades(codigo, comValores = false) {
	const [l] = await consultar(sqlAtividades({ codigo }));
	const n = numerosAtividades(l);
	return comValores ? { ...n, custo_estimado: valor(l && l.custo_estimado), receita_estimada: valor(l && l.receita_estimada) } : n;
}

/** Resposta do GET /projeto/:id/resumo a partir do projeto já carregado (controllers/geral/projeto.js). */
async function montar(req, p, regras) {
	const h = hoje();
	const atrasado = !!(p.data_fim_estimado && !p.data_fim_real && p.data_fim_estimado < h);
	const ctx = await contexto(req, { blocos: ['pagar', 'receber', 'vendas'], produtosResumo: regras.produtos_resumo });
	const [fin, vend, ativValores] = await Promise.all([financeiro(req, p.id_projeto, ctx), vendas(req, p.id_projeto, regras.produtos_resumo, ctx), atividades(p.id_projeto, true)]);
	const { custo_estimado: custoAtiv, receita_estimada: receitaAtiv, ...ativ } = ativValores;
	return {
		codigo: p.id_projeto, descricao: p.descricao, ativo: p.ativo,
		status: p.lig_id_status ? { codigo: p.lig_id_status, nome: p.nome_status || null } : null,
		cliente: p.lig_id_cliente > 0 ? { codigo: p.lig_id_cliente, nome: p.nome_cliente || null } : null,
		responsavel: p.lig_id_responsavel > 0 ? { codigo: p.lig_id_responsavel, nome: p.nome_responsavel || null } : null,
		centro_custo: p.id_centrocusto > 0 ? { codigo: p.id_centrocusto, nome: p.nome_centro_custo || null } : null,
		fornecedor: p.fornecedor_id > 0 ? { codigo: p.fornecedor_id, nome: p.nome_fornecedor || null } : null,
		data_cadastro: p.data_cadastro, data_aprovacao: p.data_aprovacao,
		prazos: {
			inicio_estimado: p.data_inicio_estimado, fim_estimado: p.data_fim_estimado, inicio_real: p.data_inicio_real, fim_real: p.data_fim_real,
			atrasado, dias_atraso: atrasado ? dias(p.data_fim_estimado, h) : 0,
			andamento: p.data_fim_real ? 'concluido' : p.data_inicio_real ? 'em_andamento' : 'nao_iniciado',
		},
		implantacao: { visita_tecnica: p.data_visita_tecnica, survey: p.data_survey, projeto: p.data_projeto },
		planejamento: {
			esforco_estimado: p.esforco_estimado, esforco_real: p.esforco_real, custo_estimado: p.custo_estimado, custo_real: p.custo_real,
			receita_estimada: p.receita_estimada, receita_real: p.receita_real,
		},
		// Custo e receita estimados em R$ (planejamento ou atividades) com a origem; o custo comparado com o pago
		estimado: estimados(p, { custo_estimado: custoAtiv, receita_estimada: receitaAtiv }),
		financeiro: fin,
		vendas: vend,
		atividades: ativ,
		interessados: p.interessados,
		clientes_vinculados: p.clientes_vinculados,
		cidades: p.cidades,
	};
}

module.exports = {
	financeiro, vendas, atividades, montar, PERMISSOES, contexto, bloqueado, estimados, produtosDoResumo,
	sqlPagar, sqlReceber, sqlVendas, sqlNotas, sqlOps, sqlAtividades, lit, preenchida, entre: (coluna, ini, fim) => `${coluna} BETWEEN ${lit(ini)} AND ${lit(fim)}`,
	pedidoProjeto, CUSTO_ESTIMADO_SQL, NOTA_VENDA, VENDIDO, FATURADO, VALIDO, ABERTO, PAGO, VENCIDO, ACRESCIMOS,
	numerosTitulo, numerosVendas, numerosOps, numerosAtividades, hoje, dias, valor, inteiro,
};
