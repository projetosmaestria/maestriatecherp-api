const c = require('../comum');
const regras = require('./regras');
const apuracao = require('./apuracao');
const calculo = require('./comissao_calculo');

/*
 * Editora > Direitos autorais > Comissão (SAX desktop: u_consultaComissaoDireitosAutorais.pas e
 * u_cadastroComissaoDireitosAutorais.pas; permissão 476). Um lote (direitosautorais_lotecomissao) reúne as comissões
 * calculadas de uma vez (direitosautorais_comissao). Enquanto não é finalizado, o lote pode ser excluído; ao finalizar
 * (pagamento.js), cada comissão vira um título a pagar do autor.
 */

const PRI = c.PRI;
const PUB = c.PUB;
const FIN = () => c.b.FIN();
const FINALIZADO = 'l.USUARIO_FINALIZACAO > 0';
const PAGO = 'cp.VALOR_PAGO > 0';
const SITUACAO = `CASE WHEN NOT (${FINALIZADO}) THEN 'ABERTA' WHEN ${PAGO} THEN 'PAGA' ELSE 'A_PAGAR' END`;
// Lote do desktop é gravado sem empresa e o título dele sai na empresa 1
const EMPRESA = 'IF(l.LIG_ID_FILIAL > 0, l.LIG_ID_FILIAL, 1)';
const SITUACOES = [{ valor: 'ABERTA', texto: 'Não finalizada' }, { valor: 'A_PAGAR', texto: 'A pagar' }, { valor: 'PAGA', texto: 'Paga' }];

const campos = () => ({
	codigo: { rotulo: 'Código', grupo: 'Comissão', tipo: 'numero', sql: 'm.ID' },
	lote: { rotulo: 'Lote', grupo: 'Lote', tipo: 'numero', sql: 'm.LIG_ID_LOTE' },
	situacao: { rotulo: 'Situação', grupo: 'Lote', tipo: 'lista', sql: SITUACAO, opcoes: SITUACOES },
	vencimento: { rotulo: 'Vencimento', grupo: 'Lote', tipo: 'data', sql: c.DATA('l.DATA_VENCIMENTO') },
	finalizacao: { rotulo: 'Data da finalização', grupo: 'Lote', tipo: 'data', sql: c.DATA('l.DATA_FINALIZACAO') },
	cadastro: { rotulo: 'Data do cadastro', grupo: 'Lote', tipo: 'data', sql: c.DATA('m.DATA_CADASTRO') },
	competencia: { rotulo: 'Competência', grupo: 'Lote', tipo: 'texto', sql: 'l.COMPETENCIA' },
	empresa: { rotulo: 'Empresa', grupo: 'Lote', tipo: 'lista', sql: EMPRESA },
	autor: { rotulo: 'Autor', grupo: 'Comissão', tipo: 'texto', sql: "IFNULL(f.RAZAO_SOCIAL, '')" },
	produto: { rotulo: 'Produto', grupo: 'Comissão', tipo: 'texto', sql: "IFNULL(p.DESCRICAO, '')" },
	projeto: { rotulo: 'Código do projeto', grupo: 'Comissão', tipo: 'numero', sql: 'm.PROJETO_ID' },
	pagar: { rotulo: 'Valor a pagar', grupo: 'Valores', tipo: 'numero', sql: 'm.VALOR_PAGAR' },
	comissao: { rotulo: 'Comissão apurada', grupo: 'Valores', tipo: 'numero', sql: 'm.VALOR_COMISSAO' },
	pagamento: { rotulo: 'Data do pagamento', grupo: 'Valores', tipo: 'data', sql: c.DATA('cp.DATA_PGTO') },
});

const coluna = (rotulo, grupo, tipo, dado, mais = {}) => ({ rotulo, grupo, tipo, dado, ordem: dado, ...mais });
const padrao = { padrao: true };
const colunas = () => ({
	codigo: coluna('Cód.', 'Comissão', 'numero', 'codigo', padrao),
	autor: coluna('Autor', 'Comissão', 'comissao', 'autor_nome', { padrao: true, fixa: true }),
	situacao: coluna('Situação', 'Lote', 'situacao', 'situacao', padrao),
	lote: coluna('Lote', 'Lote', 'numero', 'lote', padrao),
	produto: coluna('Produto', 'Comissão', 'texto', 'produto_nome', padrao),
	vencimento: coluna('Vencimento', 'Lote', 'data', 'vencimento', padrao),
	vendas: coluna('Vendas', 'Valores', 'moeda', 'vendas', padrao),
	despesas: coluna('Despesas do projeto', 'Valores', 'moeda', 'despesas'),
	comissao: coluna('Comissão', 'Valores', 'moeda', 'comissao', padrao),
	tributos: coluna('Retenções', 'Valores', 'moeda', 'tributos'),
	pagar: coluna('A pagar', 'Valores', 'moeda', 'pagar', padrao),
	pagamento: coluna('Pago em', 'Pagamento', 'data', 'pagamento'),
	documento: coluna('Documento', 'Pagamento', 'texto', 'documento'),
	finalizacao: coluna('Finalizada em', 'Lote', 'data', 'finalizacao'),
	responsavel: coluna('Finalizada por', 'Lote', 'texto', 'responsavel'),
	cadastro: coluna('Cadastro', 'Lote', 'data', 'cadastro'),
	competencia: coluna('Competência', 'Lote', 'texto', 'competencia'),
	projeto: coluna('Projeto', 'Comissão', 'texto', 'projeto_nome'),
	atividade: coluna('Atividade', 'Comissão', 'texto', 'atividade_nome'),
	plano: coluna('Plano financeiro', 'Pagamento', 'texto', 'plano_nome'),
	tipo_pagamento: coluna('Tipo de pagamento', 'Pagamento', 'texto', 'tipo_pagamento_nome'),
	centro_custo: coluna('Centro de custo', 'Pagamento', 'texto', 'centro_custo_nome'),
	empresa: coluna('Empresa', 'Lote', 'numero', 'empresa'),
	irrf: coluna('IRRF', 'Retenções', 'moeda', 'irrf'),
	pis: coluna('PIS', 'Retenções', 'moeda', 'pis'),
	cofins: coluna('COFINS', 'Retenções', 'moeda', 'cofins'),
	csll: coluna('CSLL', 'Retenções', 'moeda', 'csll'),
});

const VALORES = ['vendas', 'despesas', 'comissao', 'tributos', 'pagar', 'irrf', 'pis', 'cofins', 'csll'];
const ORDENACOES = Object.fromEntries(Object.values(colunas()).map((x) => [x.ordem, x.ordem]));

const ATALHOS = SITUACOES.map((s) => ({ nome: s.texto === 'Paga' ? 'Pagas' : s.texto === 'A pagar' ? 'A pagar' : 'Não finalizadas', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: [s.valor] }] } }));

const basico = (l) => ({
	...l, codigo: Number(l.codigo), lote: Number(l.lote), empresa: Number(l.empresa), autor: Number(l.autor), produto: Number(l.produto), projeto: Number(l.projeto), atividade: Number(l.atividade),
	titulo: Number(l.titulo) || 0, ...Object.fromEntries(VALORES.map((v) => [v, Number(l[v]) || 0])),
	...Object.fromEntries(['autor_nome', 'produto_nome', 'projeto_nome', 'atividade_nome', 'vencimento', 'finalizacao', 'cadastro', 'pagamento', 'documento', 'responsavel', 'plano_nome', 'tipo_pagamento_nome', 'centro_custo_nome'].map((k) => [k, l[k] || ''])),
});

const def = {
	alias: 'm', chave: 'ID', busca: ['f.RAZAO_SOCIAL', 'p.DESCRICAO', 'cp.DOCUMENTO'], campos, colunas, ORDENACOES, basico, ordemPadrao: 'm.ID DESC',
	filtros: (q, where, repl) => {
		c.periodo(where, repl, 'l.DATA_VENCIMENTO', 'vencimento', { de: q.data_inicio, ate: q.data_fim });
		if (Number(q.lote) > 0) { where.push('m.LIG_ID_LOTE = :lote'); repl.lote = Number(q.lote); }
		if (Number(q.empresa) > 0) { where.push(`${EMPRESA} = :empresa`); repl.empresa = Number(q.empresa); }
		if (Number(q.autor) > 0) { where.push('m.AUTOR_ID = :autor'); repl.autor = Number(q.autor); }
		if (SITUACOES.some((s) => s.valor === q.situacao)) { where.push(`${SITUACAO} = :situacao`); repl.situacao = q.situacao; }
	},
	from: () => `${PRI()}.direitosautorais_comissao m
		JOIN ${PRI()}.direitosautorais_lotecomissao l ON l.ID_LOTE = m.LIG_ID_LOTE
		LEFT JOIN ${FIN()}.ct_pagar cp ON cp.CODIGO = m.LIG_ID_PAGAR AND m.LIG_ID_PAGAR > 0
		LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = m.AUTOR_ID
		LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = m.PRODUTO_ID
		LEFT JOIN ${PUB()}.projeto pj ON pj.ID_PROJETO = m.PROJETO_ID AND m.PROJETO_ID > 0
		LEFT JOIN ${PUB()}.projeto_atividades pa ON pa.ID_ATIVIDADE = m.ATIVIDADE_ID AND m.ATIVIDADE_ID > 0
		LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = l.USUARIO_FINALIZACAO
		LEFT JOIN ${PRI()}.plano_financeiro pf ON pf.CODIGO = l.LIG_ID_PLANO
		LEFT JOIN ${PRI()}.centro_custo cc ON cc.CODIGO = l.LIG_ID_CENTROCUSTO
		LEFT JOIN ${FIN()}.tip_rece tr ON tr.CODIGO = l.LIG_ID_TIPOPAGAMENTO`,
	select: () => `m.ID AS codigo, m.LIG_ID_LOTE AS lote, ${EMPRESA} AS empresa, ${SITUACAO} AS situacao, m.AUTOR_ID AS autor, TRIM(f.RAZAO_SOCIAL) AS autor_nome, m.PRODUTO_ID AS produto,
		TRIM(p.DESCRICAO) AS produto_nome, m.PROJETO_ID AS projeto, TRIM(pj.DESCRICAO) AS projeto_nome, m.ATIVIDADE_ID AS atividade, TRIM(pa.DESCRICAO) AS atividade_nome,
		m.VALOR_VENDAS_RECEBIDAS AS vendas, m.VALOR_DESPESA_PROJETO AS despesas, m.VALOR_COMISSAO AS comissao, m.VALOR_IRRF AS irrf, m.VALOR_PIS AS pis, m.VALOR_COFINS AS cofins, m.VALOR_CSLL AS csll,
		m.VALOR_IRRF + m.VALOR_PIS + m.VALOR_COFINS + m.VALOR_CSLL AS tributos, m.VALOR_PAGAR AS pagar, m.LIG_ID_PAGAR AS titulo, TRIM(cp.DOCUMENTO) AS documento, ${c.DATA('cp.DATA_PGTO')} AS pagamento,
		${c.DATA('l.DATA_VENCIMENTO')} AS vencimento, ${c.DATA('l.DATA_FINALIZACAO')} AS finalizacao, ${c.DATA('m.DATA_CADASTRO')} AS cadastro, l.COMPETENCIA AS competencia, TRIM(v.NOME) AS responsavel,
		TRIM(pf.NOME) AS plano_nome, TRIM(tr.NOME) AS tipo_pagamento_nome, TRIM(cc.NOME) AS centro_custo_nome`,
};

/** Listagem com os totais do filtro inteiro (não só da página). */
async function listar(q, { extras, restricao }) {
	const d = c.comRestricao(def, restricao);
	const lista = await c.listar(q, d, { extras });
	if (q.somente_total === '1' || q.totais === '0') return lista;
	const cond = c.condicoes(q, d);
	const [t] = await c.b.consultar(`SELECT SUM(m.VALOR_VENDAS_RECEBIDAS) AS vendas, SUM(m.VALOR_COMISSAO) AS comissao, SUM(m.VALOR_PAGAR) AS pagar, SUM(IF(${PAGO}, m.VALOR_PAGAR, 0)) AS pago FROM ${d.from()} WHERE ${cond.where}`, cond.repl);
	return { ...lista, totais: Object.fromEntries(Object.entries(t).map(([k, v]) => [k, regras.r2(v)])) };
}

async function ler(id, { restricao = '', transaction = null } = {}) {
	const [l] = await c.b.consultar(`SELECT ${def.select()} FROM ${def.from()} WHERE m.ID = :id${restricao}`, { id: Number(id) || 0 }, transaction);
	if (!l) throw c.erro(404, 'Comissão não encontrada.');
	return basico(l);
}

/** Comissão com os itens apurados e as despesas que entraram na conta. */
async function detalhe(id, { restricao } = {}) {
	const comissao = await ler(id, { restricao });
	const [itens, despesas] = await Promise.all([
		apuracao.itens('a.LIG_ID_COMIS = :id', { id: comissao.codigo }),
		// O título da própria comissão entra na tabela de despesas ao finalizar: não é uma despesa do projeto
		c.b.consultar(`SELECT cp.CODIGO AS titulo, TRIM(cp.DOCUMENTO) AS documento, ${c.DATA('cp.VENCIMENTO')} AS vencimento, ${c.DATA('cp.DATA_PGTO')} AS pagamento, cp.VALOR AS valor, TRIM(f.RAZAO_SOCIAL) AS fornecedor
			FROM ${PRI()}.direitosautorais_despesas d JOIN ${PRI()}.direitosautorais_comissao m ON m.LIG_ID_LOTEDESPESAS = d.LIG_ID_LOTEDESPESAS
			JOIN ${FIN()}.ct_pagar cp ON cp.CODIGO = d.LIG_ID_PAGAR LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = cp.FORNECEDOR
			WHERE m.ID = :id AND m.LIG_ID_LOTEDESPESAS > 0 AND d.LIG_ID_PAGAR <> m.LIG_ID_PAGAR ORDER BY cp.VENCIMENTO`, { id: comissao.codigo }),
	]);
	return { ...comissao, itens, totais: apuracao.totais(itens), despesas_projeto: despesas.map((d) => ({ ...d, valor: Number(d.valor) })) };
}

/** Lote com os dados do pagamento, para finalizar. */
async function lerLote(id, { restricao = '', transaction = null } = {}) {
	const [l] = await c.b.consultar(`SELECT l.ID_LOTE AS lote, ${EMPRESA} AS empresa, l.USUARIO_FINALIZACAO AS usuario_finalizacao, ${c.DATA('l.DATA_FINALIZACAO')} AS finalizacao, ${c.DATA('l.DATA_VENCIMENTO')} AS vencimento,
			l.COMPETENCIA AS competencia, l.LIG_ID_PLANO AS plano, TRIM(pf.NOME) AS plano_nome, l.LIG_ID_TIPOPAGAMENTO AS tipo_pagamento, TRIM(tr.NOME) AS tipo_pagamento_nome,
			l.LIG_ID_CENTROCUSTO AS centro_custo, TRIM(cc.NOME) AS centro_custo_nome, ${c.DATA('l.FILTRO_DATA_INICIAL')} AS inicio, ${c.DATA('l.FILTRO_DATA_FINAL')} AS fim,
			(SELECT COUNT(*) FROM ${PRI()}.direitosautorais_comissao m WHERE m.LIG_ID_LOTE = l.ID_LOTE) AS comissoes, (SELECT IFNULL(SUM(m.VALOR_PAGAR), 0) FROM ${PRI()}.direitosautorais_comissao m WHERE m.LIG_ID_LOTE = l.ID_LOTE) AS pagar
		FROM ${PRI()}.direitosautorais_lotecomissao l LEFT JOIN ${PRI()}.plano_financeiro pf ON pf.CODIGO = l.LIG_ID_PLANO
		LEFT JOIN ${FIN()}.tip_rece tr ON tr.CODIGO = l.LIG_ID_TIPOPAGAMENTO LEFT JOIN ${PRI()}.centro_custo cc ON cc.CODIGO = l.LIG_ID_CENTROCUSTO
		WHERE l.ID_LOTE = :id${restricao} ${transaction ? 'FOR UPDATE' : ''}`, { id: Number(id) || 0 }, transaction);
	if (!l) throw c.erro(404, 'Lote de comissões não encontrado.');
	return { ...l, ...Object.fromEntries(['lote', 'empresa', 'usuario_finalizacao', 'plano', 'tipo_pagamento', 'centro_custo', 'comissoes', 'pagar'].map((k) => [k, Number(l[k]) || 0])) };
}

/* ---------- Gravação ---------- */

const COMPETENCIA = /^(0[1-9]|1[0-2])\/\d{4}$/;

/** Dados do pagamento, pedidos ao gravar o lote e de novo ao finalizar. */
async function validarPagamento(corpo, t = null) {
	const p = { vencimento: c.data(corpo.vencimento), plano: Number(corpo.plano) || 0, tipo_pagamento: Number(corpo.tipo_pagamento) || 0, centro_custo: Number(corpo.centro_custo) || 0 };
	p.competencia = c.texto(corpo.competencia) || (p.vencimento ? c.b.competencia(p.vencimento) : '');
	const erros = [];
	if (!p.vencimento) erros.push('Informe o vencimento dos pagamentos.');
	if (p.vencimento && !COMPETENCIA.test(p.competencia)) erros.push('Informe a competência no formato mm/aaaa.');
	for (const [campo, rotulo, tabela] of [['plano', 'o plano financeiro', `${PRI()}.plano_financeiro`], ['tipo_pagamento', 'o tipo de pagamento', `${FIN()}.tip_rece`], ['centro_custo', 'o centro de custo', `${PRI()}.centro_custo`]]) {
		const [existe] = p[campo] ? await c.b.consultar(`SELECT 1 AS n FROM ${tabela} WHERE CODIGO = :codigo`, { codigo: p[campo] }, t) : [];
		if (!existe) erros.push(p[campo] ? `Não encontramos ${rotulo} ${p[campo]}.` : `Informe ${rotulo}.`);
	}
	if (erros.length) throw c.erro(422, erros.join(' '), erros);
	return p;
}

async function gravarDespesas(t, comissao, autor, titulos) {
	const hoje = c.b.agora().data;
	const lote = await c.b.inserir(`INSERT INTO ${PRI()}.direitosautorais_lotedespesas (DATA_CADASTRO, DATA_ALTERACAO) VALUES (:hoje, :hoje)`, { hoje }, t);
	await c.b.executar(`INSERT INTO ${PRI()}.direitosautorais_despesas (LIG_ID_LOTEDESPESAS, LIG_ID_AUTOR, LIG_ID_PAGAR) VALUES :linhas`, { linhas: titulos.map((x) => [lote, autor, x]) }, t);
	await c.b.executar(`UPDATE ${PRI()}.direitosautorais_comissao SET LIG_ID_LOTEDESPESAS = :lote WHERE ID = :comissao`, { lote, comissao }, t);
	return Number(lote);
}

/**
 * Grava o lote com as comissões calculadas na hora (as que têm valor a pagar). `corpo.total` é o total que o usuário viu:
 * se a conta mudou (nota nova, título recebido), responde 409 para ele conferir de novo.
 */
async function criar(corpo) {
	const f = calculo.validarFiltros(corpo);
	const pagamento = await validarPagamento(corpo);
	return c.b.emTransacao(null, async (t) => {
		// Trava os itens pendentes: dois lotes ao mesmo tempo não pagam o mesmo item
		await c.b.consultar(`SELECT ID FROM ${PRI()}.direitosautorais_apurados WHERE LIG_ID_COMIS = 0 AND AUTOR_ID > 0 FOR UPDATE`, {}, t);
		const comissoes = (await calculo.calcular(f, t)).comissoes.filter((x) => x.pagar > 0);
		if (!comissoes.length) throw c.erro(422, 'Não há comissão a pagar com esses filtros.');
		const total = calculo.totalizar(comissoes).pagar;
		if (corpo.total !== undefined && Math.abs(Number(corpo.total) - total) > 0.005) throw c.erro(409, 'Os valores mudaram desde o cálculo. Calcule de novo e confira antes de gravar.');
		const hoje = c.b.agora().data;
		const lote = await c.b.inserir(`INSERT INTO ${PRI()}.direitosautorais_lotecomissao (DESCRICAO, DATA_CADASTRO, LIG_ID_PLANO, LIG_ID_TIPOPAGAMENTO, DATA_VENCIMENTO, COMPETENCIA, LIG_ID_FILIAL, FILTRO_DATA_INICIAL, FILTRO_DATA_FINAL,
				OPCAO_FILTRO_DATA, FILTRO_PRODUTO, FILTRO_AUTOR, FILTRO_PROJETO, FILTRO_ATIVIDADE, OPCAO_FILTRO_RECEBIDOS, LIG_ID_CENTROCUSTO)
			VALUES (:descricao, :hoje, :plano, :tipo_pagamento, :vencimento, :competencia, :empresa, :inicio, :fim, 'V', :produto, :autor, :projeto, :atividade, :opcao, :centro_custo)`, {
			...f, ...pagamento, hoje, opcao: f.recebidos ? 'R' : 'T', inicio: f.inicio || '0000-00-00',
			descricao: `Vencimento ${f.inicio ? `de ${c.dataLog(f.inicio)} ` : ''}até ${c.dataLog(f.fim)}, ${f.recebidos ? 'só parcelas recebidas' : 'todas as parcelas'}`,
		}, t);
		for (const x of comissoes) {
			const id = await c.b.inserir(`INSERT INTO ${PRI()}.direitosautorais_comissao (PROJETO_ID, ATIVIDADE_ID, PRODUTO_ID, AUTOR_ID, VALOR_COMISSAO, VALOR_DESPESA_PROJETO, VALOR_PAGAR, DATA_CADASTRO, LIG_ID_LOTE,
					VALOR_IRRF, VALOR_PIS, VALOR_COFINS, VALOR_CSLL, VALOR_VENDAS_RECEBIDAS)
				VALUES (:projeto_id, :atividade_id, :produto_id, :autor_id, :comissao, :despesas, :pagar, :hoje, :lote, :irrf, :pis, :cofins, :csll, :vendas)`, {
				projeto_id: x.projeto_id, atividade_id: x.atividade_id, produto_id: x.produto_id, autor_id: x.autor_id, comissao: x.comissao, despesas: x.despesas, pagar: x.pagar, hoje, lote,
				irrf: x.irrf, pis: x.pis, cofins: x.cofins, csll: x.csll, vendas: x.vendas,
			}, t);
			await c.b.executar(`UPDATE ${PRI()}.direitosautorais_apurados SET LIG_ID_COMIS = :id, GEROU_COMISSAO = 'S' WHERE ID IN (:itens)`, { id, itens: x.itens }, t);
			if (x.titulos_despesa.length) await gravarDespesas(t, id, x.autor_id, x.titulos_despesa.map((d) => Number(d.codigo)));
		}
		return { ...await lerLote(lote, { transaction: t }), comissoes: comissoes.length, pagar: total };
	});
}

/* ---------- Exclusão ---------- */

async function comissoesDoLote(t, lote) {
	return c.b.consultar(`SELECT ID AS id, AUTOR_ID AS autor, PRODUTO_ID AS produto, PROJETO_ID AS projeto, ATIVIDADE_ID AS atividade, VALOR_PAGAR AS pagar, LIG_ID_PAGAR AS titulo, LIG_ID_LOTEDESPESAS AS lote_despesas
		FROM ${PRI()}.direitosautorais_comissao WHERE LIG_ID_LOTE = :lote ORDER BY PROJETO_ID, ATIVIDADE_ID, PRODUTO_ID, AUTOR_ID FOR UPDATE`, { lote }, t);
}

const LOTE_FINALIZADO = 'O lote já foi finalizado e tem títulos a pagar. Estorne a finalização antes de excluir.';

/** Apaga comissões abertas e devolve os itens à apuração; lote que ficou vazio sai junto. */
async function apagar(t, lote, comissoes) {
	const ids = comissoes.map((x) => Number(x.id));
	const despesas = comissoes.map((x) => Number(x.lote_despesas)).filter(Boolean);
	if (ids.length) {
		await c.b.executar(`UPDATE ${PRI()}.direitosautorais_apurados SET LIG_ID_COMIS = 0, GEROU_COMISSAO = 'N' WHERE LIG_ID_COMIS IN (:ids)`, { ids }, t);
		await c.b.executar(`DELETE FROM ${PRI()}.direitosautorais_comissao WHERE ID IN (:ids)`, { ids }, t);
	}
	if (despesas.length) {
		await c.b.executar(`DELETE FROM ${PRI()}.direitosautorais_despesas WHERE LIG_ID_LOTEDESPESAS IN (:despesas)`, { despesas }, t);
		await c.b.executar(`DELETE FROM ${PRI()}.direitosautorais_lotedespesas WHERE ID_LOTEDESPESAS IN (:despesas)`, { despesas }, t);
	}
	await c.b.executar(`DELETE FROM ${PRI()}.direitosautorais_lotecomissao WHERE ID_LOTE = :lote AND NOT EXISTS (SELECT 1 FROM ${PRI()}.direitosautorais_comissao m WHERE m.LIG_ID_LOTE = :lote)`, { lote }, t);
}

async function excluirLote(id, { restricao } = {}) {
	return c.b.emTransacao(null, async (t) => {
		const lote = await lerLote(id, { restricao, transaction: t });
		if (lote.usuario_finalizacao) throw c.erro(409, LOTE_FINALIZADO);
		await apagar(t, lote.lote, await comissoesDoLote(t, lote.lote));
		return lote;
	});
}

async function excluir(id, { restricao } = {}) {
	return c.b.emTransacao(null, async (t) => {
		const comissao = await ler(id, { restricao, transaction: t });
		const lote = await lerLote(comissao.lote, { transaction: t });
		if (lote.usuario_finalizacao) throw c.erro(409, LOTE_FINALIZADO);
		await apagar(t, lote.lote, (await comissoesDoLote(t, lote.lote)).filter((x) => Number(x.id) === comissao.codigo));
		return comissao;
	});
}

/** Relatório de comissões: as linhas do filtro e, com `detalhes`, os itens apurados de cada uma. */
async function relatorio(q, { restricao }) {
	const lista = await listar({ ...q, limit: 0, offset: 0 }, { extras: [], restricao });
	const ids = lista.data.map((x) => x.codigo);
	const itens = q.detalhes === 'S' && ids.length ? await apuracao.itens('a.LIG_ID_COMIS IN (:ids)', { ids }, { ordem: 'a.LIG_ID_COMIS, n.DATA_EMISSAO, a.PARCELA' }) : [];
	const porComissao = new Map();
	for (const i of itens) porComissao.set(i.comissao, [...(porComissao.get(i.comissao) || []), i]);
	return { ...lista, data: lista.data.map((x) => ({ ...x, itens: porComissao.get(x.codigo) || [] })) };
}

const ROTULOS = {
	lote: 'Lote', empresa: 'Empresa', vencimento: 'Vencimento', competencia: 'Competência', plano_nome: 'Plano financeiro', tipo_pagamento_nome: 'Tipo de pagamento', centro_custo_nome: 'Centro de custo',
	comissoes: 'Comissões', autor_nome: 'Autor', produto_nome: 'Produto', pagar: 'Valor a pagar', finalizacao: 'Finalizado em',
};
function paraLog(x) {
	if (!x) return null;
	const linha = Object.fromEntries(Object.keys(ROTULOS).filter((k) => x[k] !== undefined).map((k) => [k, x[k] || '']));
	return { ...linha, vencimento: c.dataLog(x.vencimento), finalizacao: c.dataLog(x.finalizacao), pagar: c.moedaLog(x.pagar) };
}

const opcoes = apuracao.opcoes;

module.exports = {
	EMPRESA, SITUACOES, campos, colunas, ATALHOS, ROTULOS, opcoes, listar, ler, detalhe, lerLote, validarPagamento, comissoesDoLote, gravarDespesas, criar, excluir, excluirLote, relatorio, paraLog, previa: calculo.previa,
};
