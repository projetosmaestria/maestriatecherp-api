const b = require('../baixa/banco');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const cat = require('./catalogo');
const regras = require('./regras');

/*
 * Leituras da Solicitação de viagem (SolicitacaoViagem.pas e CadSolicitacaoViagem.pas do desktop): listagem com o
 * resumo por situação, uma solicitação com as despesas e as opções do cadastro (empresas e despesas ativas).
 *
 * `acesso` = { usuario, verTodas, filiais }:
 *   - sem verTodas (201.01 Aprova ou 201.02 Solicita para outros), só as solicitações do próprio usuário (solicitante
 *     ou quem cadastrou); o desktop mostrava todas para qualquer um;
 *   - `filiais` = condição SQL das empresas liberadas (utils/filiais_usuario.condicao com 'S.FILIAL_ID').
 */

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000;
const STATUS = Object.keys(regras.STATUS);

const n = (v) => Number(v) || 0;
const escaparLike = (p) => p.replace(/[\\%_]/g, (c) => '\\' + c);
const dataSql = (coluna) => `DATE_FORMAT(${cat.data(coluna)}, '%Y-%m-%d')`;

/** Restrição de visibilidade (própria / empresas liberadas). */
function visibilidade(acesso = {}) {
	const where = [];
	const repl = {};
	if (!acesso.verTodas) {
		where.push('(S.VENDEDOR_ID = :usuario_visao OR S.CADASTRO_SOLICITANTE_ID = :usuario_visao)');
		repl.usuario_visao = n(acesso.usuario);
	}
	const filiais = String(acesso.filiais || '').trim().replace(/^AND\s+/i, '');
	if (filiais) where.push(filiais);
	return { where, repl };
}

/** Condições da listagem (filtros da consulta do desktop e os novos do SAX Web). */
function condicoes(q, acesso, { permitido = () => true } = {}) {
	const vis = visibilidade(acesso);
	const where = ['S.ID > 0', ...vis.where];
	const repl = { ...vis.repl };
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 8).forEach((p, i) => {
		repl[`t${i}`] = `%${escaparLike(p)}%`;
		const ou = [`V.NOME LIKE :t${i}`, `V.APELIDO LIKE :t${i}`, `S.DESTINO LIKE :t${i}`];
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`S.ID = :n${i}`, `S.FILIAL_ID = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	const status = String(q.status || '').split(',').map((s) => s.trim().toUpperCase()).filter((s) => STATUS.includes(s));
	if (status.length) { where.push('S.STATUS IN (:status)'); repl.status = status; }
	if (n(q.empresa) > 0) { where.push('S.FILIAL_ID = :empresa'); repl.empresa = n(q.empresa); }
	if (n(q.solicitante) > 0) { where.push('S.VENDEDOR_ID = :solicitante'); repl.solicitante = n(q.solicitante); }
	if (q.visao === 'minhas') {
		where.push('(S.VENDEDOR_ID = :usuario_minhas OR S.CADASTRO_SOLICITANTE_ID = :usuario_minhas)');
		repl.usuario_minhas = n(acesso.usuario);
	}
	const de = regras.data(q.saida_de);
	const ate = regras.data(q.saida_ate);
	if (de) { where.push('S.DATA_SAIDA >= :saida_de'); repl.saida_de = de; }
	if (ate) { where.push('S.DATA_SAIDA <= :saida_ate'); repl.saida_ate = ate; }
	if (['S', 'N'].includes(q.adiantamento)) { where.push("IF(S.SOLICITA_ADIANTAMENTO = 'S', 'S', 'N') = :adiantamento"); repl.adiantamento = q.adiantamento; }
	if (['S', 'N'].includes(q.veiculo)) { where.push("IF(S.SOLICITA_VEICULO = 'S', 'S', 'N') = :veiculo"); repl.veiculo = q.veiculo; }
	if (q.avancado) {
		const compilado = compilar(q.avancado, cat.campos(), { permitido });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => db_financeiro.escape(v)));
	}
	return { where: where.join(' AND '), repl };
}

const COLUNAS_LINHA = () => `S.ID AS codigo, S.FILIAL_ID AS empresa, ${cat.EMPRESA} AS empresa_nome,
	S.VENDEDOR_ID AS colaborador, TRIM(V.NOME) AS colaborador_nome, TRIM(V.APELIDO) AS colaborador_apelido,
	S.CADASTRO_SOLICITANTE_ID AS cadastrado_por, TRIM(C.NOME) AS cadastrado_por_nome,
	S.ALTERACAO_SOLICITANTE_ID AS alterado_por, TRIM(A.NOME) AS alterado_por_nome,
	${dataSql('S.DATA_CADASTRO')} AS cadastro, ${dataSql('S.DATA_ALTERACAO')} AS alteracao,
	${dataSql('S.DATA_SAIDA')} AS data_saida, TRIM(S.HORA_SAIDA) AS hora_saida, ${dataSql('S.DATA_RETORNO')} AS data_retorno, TRIM(S.HORA_RETORNO) AS hora_retorno,
	${cat.DIAS} AS dias, TRIM(S.DESTINO) AS destino, S.SOLICITA_ADIANTAMENTO AS solicita_adiantamento, S.SOLICITA_VEICULO AS solicita_veiculo,
	S.VEICULO_ID AS veiculo, ${cat.VEICULO} AS veiculo_descricao, S.VALOR_ADIANTAMENTO AS valor_total,
	S.OBSERVACAO AS observacao, S.MOTIVO_REJEICAO AS motivo_rejeicao, S.STATUS AS status, IFNULL(S.CONTAS_PAGAR_ID, 0) AS pagamento,
	S.CENTRO_CUSTO AS plano, TRIM(P.NOME) AS plano_nome, S.LIG_ID_CENTROCUSTO AS centro, TRIM(CC.NOME) AS centro_nome,
	S.RECEBIMENTO_ID AS tipo_pagamento, S.CONTA_ID AS conta`;

const sn = (v) => (v === 'S' ? 'S' : 'N');

/** Linha da API a partir do SQL. */
function linha(l) {
	const r = {
		...l, codigo: n(l.codigo), empresa: n(l.empresa), empresa_nome: l.empresa_nome || '',
		colaborador: n(l.colaborador), colaborador_nome: l.colaborador_nome || '', colaborador_apelido: l.colaborador_apelido || '',
		cadastrado_por: n(l.cadastrado_por), cadastrado_por_nome: l.cadastrado_por_nome || '',
		alterado_por: n(l.alterado_por), alterado_por_nome: l.alterado_por_nome || '',
		cadastro: l.cadastro || '', alteracao: l.alteracao || '',
		data_saida: l.data_saida || '', hora_saida: regras.hora(l.hora_saida), data_retorno: l.data_retorno || '', hora_retorno: regras.hora(l.hora_retorno),
		dias: n(l.dias), destino: l.destino || '', solicita_adiantamento: sn(l.solicita_adiantamento), solicita_veiculo: sn(l.solicita_veiculo),
		veiculo: n(l.veiculo), veiculo_descricao: l.veiculo_descricao || '', valor_total: regras.r2(l.valor_total),
		observacao: String(l.observacao || ''), motivo_rejeicao: String(l.motivo_rejeicao || ''),
		status: STATUS.includes(l.status) ? l.status : 'AGUARDANDO', pagamento: n(l.pagamento),
		plano: n(l.plano), plano_nome: l.plano_nome || '', centro: n(l.centro), centro_nome: l.centro_nome || '',
		tipo_pagamento: n(l.tipo_pagamento), conta: n(l.conta),
	};
	r.status_texto = regras.textoStatus(r.status);
	return r;
}

/** Ordem pedida pela grid (`[{campo, ordem}]`); padrão: as mais recentes primeiro. */
function ordem(q, extras) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && cat.ORDENACOES[pedida.campo]) return `${cat.ORDENACOES[pedida.campo]} ${direcao}, S.ID ${direcao}`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, S.ID ${direcao}`;
	} catch (e) { /* ordem inválida: a padrão */ }
	return 'S.ID DESC';
}

/** Listagem: { total, data, resumo: { quantidade, aguardando, aprovada, rejeitada, valor } }. */
async function listar(q, acesso, { extras = [], permitido = () => true, limiteMaximo = LIMITE_LISTA } = {}) {
	const cond = condicoes(q, acesso, { permitido });
	const catalogo = cat.colunas();
	const [contagem] = await b.consultar(`SELECT COUNT(*) AS total,
			COALESCE(SUM(S.STATUS = 'AGUARDANDO'), 0) AS aguardando, COALESCE(SUM(S.STATUS = 'APROVADA'), 0) AS aprovada,
			COALESCE(SUM(S.STATUS = 'REJEITADA'), 0) AS rejeitada, COALESCE(SUM(S.VALOR_ADIANTAMENTO), 0) AS valor
		${cat.FROM()} WHERE ${cond.where}`, cond.repl);
	const total = n(contagem.total);
	if (q.somente_total === '1') return { total };
	const pedidoLimite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedidoLimite > 0 ? Math.min(pedidoLimite, limiteMaximo) : LIMITE_EXPORTACAO;
	const pedidas = extras.filter((c) => catalogo[c] && catalogo[c].sql);
	const linhas = await b.consultar(`SELECT ${COLUNAS_LINHA()} ${pedidas.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
		${cat.FROM()} WHERE ${cond.where} ORDER BY ${ordem(q, pedidas)} LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.repl);
	return {
		total,
		data: linhas.map(linha),
		resumo: {
			quantidade: total, aguardando: n(contagem.aguardando), aprovada: n(contagem.aprovada), rejeitada: n(contagem.rejeitada),
			valor: regras.r2(contagem.valor),
		},
	};
}

/** Cabeçalho de uma solicitação (sem conferir visibilidade), ou null. */
async function cabecalho(codigo, transaction = null) {
	const [l] = await b.consultar(`SELECT ${COLUNAS_LINHA()} ${cat.FROM()} WHERE S.ID = :codigo`, { codigo: n(codigo) }, transaction);
	return l ? linha(l) : null;
}

/** Despesas da solicitação, na ordem em que foram lançadas. */
async function itens(codigo, transaction = null) {
	const linhas = await b.consultar(`SELECT I.ID AS id, I.DESPESAS_VIAGEM_ID AS despesa, TRIM(D.DESCRICAO) AS descricao, I.QUANTIDADE AS quantidade,
			I.VALOR_UNITARIO AS valor_unitario, I.VALOR_TOTAL AS valor_total
		FROM ${cat.FIN()}.item_solicitacao_viagem I LEFT JOIN ${cat.FIN()}.despesas_viagem D ON D.ID = I.DESPESAS_VIAGEM_ID
		WHERE I.SOLICITACAO_VIAGEM_ID = :codigo ORDER BY I.ID`, { codigo: n(codigo) }, transaction);
	return linhas.map((i) => ({
		despesa: n(i.despesa), descricao: i.descricao || `Despesa ${i.despesa}`, quantidade: n(i.quantidade),
		valor_unitario: regras.r2(i.valor_unitario), valor_total: regras.r2(i.valor_total),
	}));
}

/** A solicitação está visível para quem consulta? */
async function visivel(codigo, acesso, transaction = null) {
	const vis = visibilidade(acesso);
	const where = ['S.ID = :codigo', ...vis.where].join(' AND ');
	const [l] = await b.consultar(`SELECT S.ID FROM ${cat.FIN()}.cad_solicitacao_viagem S WHERE ${where}`, { ...vis.repl, codigo: n(codigo) }, transaction);
	return !!l;
}

/** Nomes do tipo de pagamento, da conta e do pagamento gerado (para a prévia e a tela de aprovação). */
async function complementos(s, transaction = null) {
	const [tipo] = s.tipo_pagamento ? await b.consultar(`SELECT TRIM(NOME) AS nome FROM ${cat.FIN()}.tip_rece WHERE CODIGO = :c`, { c: s.tipo_pagamento }, transaction) : [];
	const [conta] = s.conta ? await b.consultar(`SELECT TRIM(NOME) AS nome FROM ${cat.FIN()}.ct_mvto WHERE CODIGO = :c`, { c: s.conta }, transaction) : [];
	const [pag] = s.pagamento ? await b.consultar(`SELECT CODIGO AS codigo, TRIM(DOCUMENTO) AS documento, VALOR AS valor, IFNULL(VALOR_PAGO, 0) AS valor_pago,
			${dataSql('DATA_PGTO')} AS data_pagamento, FORNECEDOR AS fornecedor
		FROM ${cat.FIN()}.ct_pagar WHERE CODIGO = :c`, { c: s.pagamento }, transaction) : [];
	return {
		tipo_pagamento_nome: (tipo && tipo.nome) || '',
		conta_nome: (conta && conta.nome) || '',
		pagamento_dados: pag ? {
			codigo: n(pag.codigo), documento: pag.documento || '', valor: regras.r2(pag.valor), valor_pago: regras.r2(pag.valor_pago),
			data_pagamento: pag.data_pagamento || '', fornecedor: n(pag.fornecedor),
		} : null,
	};
}

/** Solicitação com as despesas, se visível para quem consulta; senão null. */
async function ler(codigo, acesso) {
	if (!(await visivel(codigo, acesso))) return null;
	const s = await cabecalho(codigo);
	if (!s) return null;
	return { ...s, ...(await complementos(s)), itens: await itens(s.codigo) };
}

/** Opções do cadastro: despesas ativas (com o valor padrão). As empresas vêm de /empresa do front. */
async function despesas() {
	const linhas = await b.consultar(`SELECT ID AS codigo, TRIM(DESCRICAO) AS descricao, IFNULL(VALOR, 0) AS valor
		FROM ${cat.FIN()}.despesas_viagem WHERE IFNULL(ATIVO, 'S') <> 'N' ORDER BY DESCRICAO, ID`);
	return linhas.map((d) => ({ codigo: n(d.codigo), descricao: d.descricao || '', valor: regras.r2(d.valor) }));
}

/** Empresas liberadas para quem usa (`filiais` = condição SQL com a coluna 'E.FILIAL'). */
async function empresas(filiais = '') {
	const linhas = await b.consultar(`SELECT E.FILIAL AS codigo, ${cat.EMPRESA} AS nome FROM ${cat.PRI()}.empresas E
		WHERE E.FILIAL > 0 ${filiais} ORDER BY E.FILIAL`);
	return linhas.map((e) => ({ codigo: n(e.codigo), nome: e.nome || '' }));
}

module.exports = {
	LIMITE_EXPORTACAO, STATUS, visibilidade, condicoes, linha, listar, cabecalho, itens, visivel, complementos, ler, despesas, empresas,
};
