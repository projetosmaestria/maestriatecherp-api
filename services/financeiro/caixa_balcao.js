const b = require('./baixa/banco');
const conta = require('./baixa/conta');

/*
 * Caixa/balcão: sessões de caixa (mov_caixa), lançamentos da sessão (mv_caixa), saldos por espécie, abrir, fechar,
 * reabrir, transferências, encerramento, estorno do encerramento e exclusão. Porte do SAX desktop:
 *   Forms And Units/_Shared/CadMov_Caixa.pas (Movimento de caixa: abrir, fechar, reabrir)
 *   Forms And Units/FINANCEIRO/ResumoCaixa.pas (Resumo dos caixas: transferências, encerramento, "reabrir" = estornar o
 *     encerramento, excluir), TransferParcial.pas, Transfer_ContaCaixa.pas, Transfer_CaixaConta.pas, Caixa_Transferencia.pas
 *   Forms And Units/FINANCEIRO/FuncoesFinanceiro.pas (getValor* = saldos; Recalcular_SaldosCaixa)
 *   Forms And Units/_Shared/DADOS.pas (Lanca_Caixa, Lanca_Conta, Saldo_Conta)
 *
 * Saldos: sempre calculados na hora a partir dos lançamentos (mesmas regras do desktop, ver saldosDosComponentes).
 * Os saldos gravados em mov_caixa (SALDO_*) existem para o desktop: são regravados ao fechar, ao encerrar e sempre
 * que um lançamento da sessão muda (baixa, estorno de baixa, transferência), em qualquer situação da sessão.
 * Situações: A aberto, F fechado, E encerrado (o enum do banco só tem essas; B e R do desktop não existem).
 * Toda gravação em mv_caixa é deste arquivo; os vínculos com títulos (caixas_mvtos) e a baixa são de services/financeiro/baixa/.
 */

const SITUACOES = { A: 'Aberto', F: 'Fechado', E: 'Encerrado' };
const ESPECIES = {
	dinheiro: { rotulo: 'Dinheiro', coluna: 'SALDO_DINHEIRO' },
	cheque_recebido: { rotulo: 'Cheques recebidos', coluna: 'SALDO_CHEQUE' },
	cartao: { rotulo: 'Cartão', coluna: 'SALDO_CARTAO' },
	pix: { rotulo: 'Pix', coluna: 'SALDO_PIX' },
	cheque_emitido: { rotulo: 'Cheques emitidos', coluna: 'SALDO_CHEQUE_EMIT' },
	credito_cliente: { rotulo: 'Crédito de clientes', coluna: 'SALDO_CREDITO' },
	credito_fornecedor: { rotulo: 'Crédito com fornecedores', coluna: 'SALDO_FORNECEDOR' },
};
// mv_caixa.TIPO_RECEBIMENTO (comentário da coluna e ExibirDadosMov do desktop)
const TIPOS_LANCAMENTO = {
	C: 'Cartão', D: 'Dinheiro', E: 'Cheque emitido', R: 'Cheque recebido', T: 'Crédito/transferência', S: 'Troco',
	A: 'Acréscimo', O: 'Desconto', J: 'Juros', F: 'Crédito com fornecedor', X: 'Pix',
};

// ---------------------------------------------------------------- saldos

/**
 * Condição "COD_MOVCAIXA IN (...)" para uma lista de sessões ou uma subconsulta { sql, repl } que devolve CODIGO.
 */
function condicaoSessoes(sessoes) {
	if (Array.isArray(sessoes)) {
		const ids = [...new Set(sessoes.map(Number).filter((n) => n > 0))];
		return { cond: ids.length ? 'IN (:sessoesIds)' : 'IN (0)', repl: { sessoesIds: ids.length ? ids : [0] } };
	}
	return { cond: `IN (${sessoes.sql})`, repl: sessoes.repl || {} };
}

/**
 * Componentes dos saldos de dinheiro, cartão, pix e cheque emitido: soma dos lançamentos agrupada por sessão
 * (opcional), tipo, crédito/débito e as marcas que as regras do desktop usam: nf (lançamento em
 * caixa_mvto_credito_cliente_nf) e r (ligado a recebimento em caixas_mvtos).
 */
function sqlComponentes(cond, { banco, porSessao = true } = {}) {
	const F = banco || b.FIN();
	const sessao = porSessao ? 'MC.COD_MOVCAIXA AS sessao, ' : '';
	return `
		SELECT ${sessao}MC.TIPO_RECEBIMENTO AS tipo, IFNULL(MC.CREDITO_DEBITO, '') AS cd,
		       IF(NF.MV_CAIXA_ID IS NULL, 0, 1) AS nf, IF(CM.MVTO_CAIXA IS NULL, 0, 1) AS r, SUM(MC.VALOR) AS valor
		  FROM ${F}.mv_caixa MC
		  LEFT JOIN (SELECT DISTINCT x.MVTO_CAIXA FROM ${F}.caixas_mvtos x JOIN ${F}.mv_caixa y ON y.CODIGO = x.MVTO_CAIXA
		              WHERE x.PAGAR_RECEB = 'R' AND y.TIPO_RECEBIMENTO = 'T' AND y.COD_MOVCAIXA ${cond}) CM ON CM.MVTO_CAIXA = MC.CODIGO
		  LEFT JOIN (SELECT DISTINCT z.MV_CAIXA_ID FROM ${F}.caixa_mvto_credito_cliente_nf z JOIN ${F}.mv_caixa w ON w.CODIGO = z.MV_CAIXA_ID
		              WHERE w.COD_MOVCAIXA ${cond}) NF ON NF.MV_CAIXA_ID = MC.CODIGO
		 WHERE MC.COD_MOVCAIXA ${cond}
		 GROUP BY ${porSessao ? 'MC.COD_MOVCAIXA, ' : ''}MC.TIPO_RECEBIMENTO, IFNULL(MC.CREDITO_DEBITO, ''), nf, r`;
}

/**
 * getValorCreditoCliente / getValorCreditoFornecedor: o desktop agrupa os lançamentos F e T por título
 * (caixas_mvtos.CT_PAGAR_RECEB), soma crédito e débito de cada grupo, tira as linhas repetidas (SELECT DISTINCT de
 * cliente/fornecedor + somas: dois títulos do mesmo cliente com as mesmas somas contam uma vez) e soma crédito − débito.
 *   crédito de cliente:    F/T ligados a recebimento + lançamentos de crédito de cliente em nota (caixa_mvto_credito_cliente_nf)
 *   crédito de fornecedor: F/T ligados a pagamento
 */
function sqlCreditos(cond, { banco, porSessao = true } = {}) {
	const F = banco || b.FIN();
	const grupo = (qual, onde) => `
			SELECT MV.COD_MOVCAIXA AS sessao, '${qual}' AS qual,
			       MIN(IF(CM.PAGAR_RECEB = 'R', CR.CLIENTE, CP.FORNECEDOR)) AS cli_for, MIN(IF(CM.PAGAR_RECEB = 'R', 'C', 'F')) AS tipo,
			       SUM(IF(MV.CREDITO_DEBITO = 'C', MV.VALOR, 0)) AS c, SUM(IF(MV.CREDITO_DEBITO = 'D', MV.VALOR, 0)) AS d
			  FROM ${F}.mv_caixa MV
			  LEFT JOIN (SELECT x.CT_PAGAR_RECEB, x.PAGAR_RECEB, x.MVTO_CAIXA FROM ${F}.caixas_mvtos x JOIN ${F}.mv_caixa y ON y.CODIGO = x.MVTO_CAIXA
			              WHERE y.COD_MOVCAIXA ${cond} AND y.TIPO_RECEBIMENTO IN ('F', 'T')
			              UNION ALL
			             SELECT x.CT_PAGAR_RECEB, x.PAGAR_RECEB, x.MVTO_CAIXA FROM ${F}.caixas_mvtos x JOIN ${F}.mv_caixa y ON y.CODIGO = x.MVTO_CAIXA
			              WHERE y.COD_MOVCAIXA ${cond} AND y.TIPO_RECEBIMENTO NOT IN ('F', 'T')
			                AND y.CODIGO IN (SELECT MV_CAIXA_ID FROM ${F}.caixa_mvto_credito_cliente_nf)) CM ON CM.MVTO_CAIXA = MV.CODIGO
			  LEFT JOIN ${F}.ct_receb CR ON CR.CODIGO = CM.CT_PAGAR_RECEB AND CM.PAGAR_RECEB = 'R'
			  LEFT JOIN ${F}.ct_pagar CP ON CP.CODIGO = CM.CT_PAGAR_RECEB AND CM.PAGAR_RECEB = 'P'
			 WHERE MV.COD_MOVCAIXA ${cond} AND ${onde}
			 GROUP BY MV.COD_MOVCAIXA, CM.CT_PAGAR_RECEB`;
	return `
		SELECT ${porSessao ? 'x.sessao, ' : ''}IFNULL(SUM(IF(x.qual = 'C', x.c - x.d, 0)), 0) AS credito_cliente,
		       IFNULL(SUM(IF(x.qual = 'F', x.c - x.d, 0)), 0) AS credito_fornecedor
		  FROM (SELECT DISTINCT g.sessao, g.qual, g.cli_for, g.tipo, g.c, g.d FROM (
		${grupo('C', `((MV.TIPO_RECEBIMENTO IN ('F', 'T') AND CM.PAGAR_RECEB = 'R') OR MV.CODIGO IN (SELECT MV_CAIXA_ID FROM ${F}.caixa_mvto_credito_cliente_nf))`)}
			UNION ALL
		${grupo('F', "MV.TIPO_RECEBIMENTO IN ('F', 'T') AND CM.PAGAR_RECEB = 'P'")}
		  ) g) x ${porSessao ? 'GROUP BY x.sessao' : ''}`;
}

/**
 * getValorChequesRecebidos: cheques (cada um uma vez por sessão) ligados, por contas_cheques ('R'), ao título do
 * lançamento de cheque recebido (tipo R) da sessão. O desktop pega um título por lançamento (GROUP BY MVTO_CAIXA
 * sem agregação); aqui é o de menor código.
 */
function sqlChequesRecebidos(cond, { banco, porSessao = true } = {}) {
	const F = banco || b.FIN();
	return `
		SELECT ${porSessao ? 't.sessao, ' : ''}IFNULL(SUM(t.valor), 0) AS valor FROM (
			SELECT DISTINCT MC.COD_MOVCAIXA AS sessao, CH.CODIGO AS cheque, CH.VALOR AS valor
			  FROM ${F}.mv_caixa MC
			  JOIN (SELECT x.MVTO_CAIXA, MIN(x.CT_PAGAR_RECEB) AS titulo FROM ${F}.caixas_mvtos x JOIN ${F}.mv_caixa y ON y.CODIGO = x.MVTO_CAIXA
			         WHERE x.PAGAR_RECEB = 'R' AND y.TIPO_RECEBIMENTO = 'R' AND y.COD_MOVCAIXA ${cond} GROUP BY x.MVTO_CAIXA) CM ON CM.MVTO_CAIXA = MC.CODIGO
			  JOIN ${F}.contas_cheques CC ON CC.CT_PAGAR_RECEB = CM.titulo AND CC.EMIT_RECEB = 'R'
			  JOIN ${F}.cheques CH ON CH.CODIGO = CC.CHEQ_EMIT_RECEB
			 WHERE MC.COD_MOVCAIXA ${cond} AND MC.TIPO_RECEBIMENTO = 'R'
		) t ${porSessao ? 'GROUP BY t.sessao' : ''}`;
}

const SALDOS_ZERADOS = () => Object.fromEntries(Object.keys(ESPECIES).map((e) => [e, 0]));

/**
 * Saldos a partir dos componentes (sqlComponentes), dos créditos (sqlCreditos) e dos cheques recebidos
 * (sqlChequesRecebidos) de uma sessão. Regras de FuncoesFinanceiro.pas:
 *   dinheiro = D e S (crédito +, o resto −) + T que não vem de recebimento nem de crédito de cliente em nota (C +, D −)
 *   cartão / pix / cheque emitido = C / X / E (crédito +, o resto −)
 *   crédito de cliente / de fornecedor e cheques recebidos: já somados pelas consultas próprias
 */
function saldosDosComponentes(linhas, { creditos = null, chequesRecebidos = 0 } = {}) {
	const s = SALDOS_ZERADOS();
	for (const l of linhas || []) {
		const v = Number(l.valor) || 0;
		const credito = l.cd === 'C';
		const debito = l.cd === 'D';
		const sinal = credito ? 1 : -1;
		if (l.tipo === 'D' || l.tipo === 'S') s.dinheiro += sinal * v;
		else if (l.tipo === 'C') s.cartao += sinal * v;
		else if (l.tipo === 'X') s.pix += sinal * v;
		else if (l.tipo === 'E') s.cheque_emitido += sinal * v;
		else if (l.tipo === 'T' && Number(l.r) !== 1 && Number(l.nf) !== 1) s.dinheiro += credito ? v : debito ? -v : 0;
	}
	if (creditos) {
		s.credito_cliente = Number(creditos.credito_cliente) || 0;
		s.credito_fornecedor = Number(creditos.credito_fornecedor) || 0;
	}
	s.cheque_recebido = Number(chequesRecebidos) || 0;
	for (const k of Object.keys(s)) s[k] = b.r2(s[k]);
	return s;
}

/** Saldos calculados de várias sessões: Map(sessao → saldos). */
async function saldos(t, sessoes, { banco } = {}) {
	const { cond, repl } = condicaoSessoes(sessoes);
	const [componentes, creditos, cheques] = await Promise.all([
		b.consultar(sqlComponentes(cond, { banco }), repl, t),
		b.consultar(sqlCreditos(cond, { banco }), repl, t),
		b.consultar(sqlChequesRecebidos(cond, { banco }), repl, t),
	]);
	const porSessao = new Map();
	for (const l of componentes) {
		if (!porSessao.has(Number(l.sessao))) porSessao.set(Number(l.sessao), []);
		porSessao.get(Number(l.sessao)).push(l);
	}
	const cred = new Map(creditos.map((c) => [Number(c.sessao), c]));
	const cheq = new Map(cheques.map((c) => [Number(c.sessao), c.valor]));
	const ids = Array.isArray(sessoes) ? sessoes.map(Number) : [...new Set([...porSessao.keys(), ...cred.keys(), ...cheq.keys()])];
	const resultado = new Map();
	for (const id of ids) {
		resultado.set(id, saldosDosComponentes(porSessao.get(id) || [], { creditos: cred.get(id), chequesRecebidos: cheq.get(id) }));
	}
	return resultado;
}

/** Saldos de uma sessão. */
async function saldosDaSessao(t, sessao) {
	return (await saldos(t, [sessao])).get(Number(sessao)) || SALDOS_ZERADOS();
}

/**
 * Totais por espécie de um conjunto de sessões (lista de códigos ou subconsulta { sql, repl } com os CODIGO das
 * sessões), com o dinheiro das encerradas já descontado do transferido no encerramento (ver descontarEncerramento):
 * { ...espécies, transferido_encerramento, dinheiro_antes_encerramento }.
 */
async function totais(t, sessoes) {
	const { cond, repl } = condicaoSessoes(sessoes);
	const [componentes, [creditos], [cheques], [transferido]] = await Promise.all([
		b.consultar(sqlComponentes(cond, { porSessao: false }), repl, t),
		b.consultar(sqlCreditos(cond, { porSessao: false }), repl, t),
		b.consultar(sqlChequesRecebidos(cond, { porSessao: false }), repl, t),
		b.consultar(sqlTransferidoEncerramento(cond, { porSessao: false }), repl, t),
	]);
	const e = descontarEncerramento(saldosDosComponentes(componentes, { creditos, chequesRecebidos: cheques && cheques.valor }), transferido && transferido.valor);
	return { ...e.saldos, transferido_encerramento: e.transferido_encerramento, dinheiro_antes_encerramento: e.dinheiro_antes_encerramento };
}

/**
 * Dinheiro transferido no encerramento: o lançamento na conta gravado em CHAVE_CONTA das sessões encerradas (E).
 * Crédito na conta = dinheiro que saiu do caixa (+); débito (encerramento de caixa negativo no desktop) = (−).
 */
function sqlTransferidoEncerramento(cond, { banco, porSessao = true } = {}) {
	const F = banco || b.FIN();
	return `
		SELECT ${porSessao ? 'ME.CODIGO AS sessao, ' : ''}IFNULL(SUM(IF(MTE.CREDITO_DEBITO = 'D', -MTE.VALOR, MTE.VALOR)), 0) AS valor
		  FROM ${F}.mov_caixa ME
		  JOIN ${F}.mv_conta MTE ON MTE.CODIGO = ME.CHAVE_CONTA
		 WHERE ME.STATUS = 'E' AND ME.CHAVE_CONTA > 0 AND ME.CODIGO ${cond} ${porSessao ? 'GROUP BY ME.CODIGO' : ''}`;
}

/**
 * Saldos para exibir (listagem, prévia, detalhe e relatórios): na sessão encerrada o dinheiro sai já descontado do
 * valor transferido no encerramento (zero quando foi tudo), com o transferido e o dinheiro de antes à parte. Os
 * SALDO_* gravados e as regras do serviço (transferências, encerramento) seguem com o saldo calculado sem desconto,
 * como o desktop, que grava e mostra o dinheiro de antes da transferência. Estornado o encerramento (F, CHAVE_CONTA 0),
 * volta o saldo anterior.
 */
function descontarEncerramento(s, transferido) {
	const v = b.r2(transferido);
	return {
		saldos: v ? { ...s, dinheiro: b.r2(s.dinheiro - v) } : s,
		transferido_encerramento: v,
		dinheiro_antes_encerramento: s.dinheiro,
	};
}

/** Map(sessao → valor transferido no encerramento) das sessões encerradas da lista. */
async function transferidoNoEncerramento(t, sessoes) {
	const { cond, repl } = condicaoSessoes(sessoes);
	const linhas = await b.consultar(sqlTransferidoEncerramento(cond), repl, t);
	return new Map(linhas.map((l) => [Number(l.sessao), b.r2(l.valor)]));
}

/** Saldos para exibir de várias sessões: Map(sessao → { saldos, transferido_encerramento, dinheiro_antes_encerramento }). */
async function saldosExibidos(t, sessoes) {
	const [calc, transf] = await Promise.all([saldos(t, sessoes), transferidoNoEncerramento(t, sessoes)]);
	const r = new Map();
	for (const [id, s] of calc) r.set(id, descontarEncerramento(s, transf.get(id) || 0));
	return r;
}

/** Saldos para exibir de uma sessão: { saldos, transferido_encerramento, dinheiro_antes_encerramento }. */
async function saldosExibidosDaSessao(t, sessao) {
	return (await saldosExibidos(t, [sessao])).get(Number(sessao)) || descontarEncerramento(SALDOS_ZERADOS(), 0);
}

/** Total geral do caixa (o "valor do caixa" do desktop na abertura/fechamento: soma das 7 espécies). */
const totalGeral = (s) => b.r2(Object.keys(ESPECIES).reduce((soma, e) => soma + (Number(s[e]) || 0), 0));

/** Recalcular_SaldosCaixa: grava em mov_caixa os saldos calculados (para o desktop). Devolve os saldos. */
async function gravarSaldos(t, sessao) {
	const s = await saldosDaSessao(t, sessao);
	await b.executar(`UPDATE ${b.FIN()}.mov_caixa SET ${Object.values(ESPECIES).map((e, i) => `${e.coluna} = :s${i}`).join(', ')} WHERE CODIGO = :sessao`,
		{ sessao: Number(sessao), ...Object.fromEntries(Object.keys(ESPECIES).map((e, i) => [`s${i}`, s[e]])) }, t);
	return s;
}

// ---------------------------------------------------------------- sessões

const SQL_SESSAO = () => `
	SELECT MC.CODIGO AS id, MC.COD_CX AS caixa, TRIM(C.NOME) AS caixa_nome, IFNULL(C.FILIAL, 0) AS filial, MC.COD_VEND AS operador,
	       COALESCE(NULLIF(TRIM(V.NOME), ''), TRIM(V.APELIDO)) AS operador_nome, MC.STATUS AS situacao,
	       IF(MC.DT_ABERTURA > '1900-01-01', DATE_FORMAT(MC.DT_ABERTURA, '%Y-%m-%d'), NULL) AS data_abertura, IF(MC.DT_ABERTURA > '1900-01-01', TIME_FORMAT(MC.HR_ABERTURA, '%H:%i:%s'), NULL) AS hora_abertura,
	       IF(MC.DT_FECHAMENTO > '1900-01-01', DATE_FORMAT(MC.DT_FECHAMENTO, '%Y-%m-%d'), NULL) AS data_fechamento, IF(MC.DT_FECHAMENTO > '1900-01-01', TIME_FORMAT(MC.HR_FECHAMENTO, '%H:%i:%s'), NULL) AS hora_fechamento,
	       IF(MC.DT_ENCERRAMENTO > '1900-01-01', DATE_FORMAT(MC.DT_ENCERRAMENTO, '%Y-%m-%d'), NULL) AS data_encerramento, IF(MC.DT_ENCERRAMENTO > '1900-01-01', TIME_FORMAT(MC.HR_ENCERRAMENTO, '%H:%i:%s'), NULL) AS hora_encerramento,
	       MC.CHAVE_CONTA AS chave_conta, ${Object.entries(ESPECIES).map(([k, e]) => `MC.${e.coluna} AS gravado_${k}`).join(', ')}
	  FROM ${b.FIN()}.mov_caixa MC
	  LEFT JOIN ${b.FIN()}.ct_mvto C ON C.CODIGO = MC.COD_CX
	  LEFT JOIN ${b.PUB()}.cad_vend V ON V.CODIGO = MC.COD_VEND`;

function montarSessao(l) {
	if (!l) return null;
	const gravados = {};
	for (const k of Object.keys(ESPECIES)) { gravados[k] = b.r2(l[`gravado_${k}`]); delete l[`gravado_${k}`]; }
	return { ...l, situacao_nome: SITUACOES[l.situacao] || l.situacao, saldos_gravados: gravados };
}

/** Sessão de caixa (com `travar`, FOR UPDATE). */
async function ler(t, sessao, { travar = false } = {}) {
	const [l] = await b.consultar(`${SQL_SESSAO()} WHERE MC.CODIGO = :sessao ${travar ? 'FOR UPDATE' : ''}`, { sessao: Number(sessao) || 0 }, t);
	return montarSessao(l);
}

/** Sessão aberta do usuário (VerificaCaixaAberto do desktop: STATUS A do COD_VEND); null sem caixa aberto. */
async function abertaDoUsuario(t, usuario, { travar = false } = {}) {
	const [l] = await b.consultar(`${SQL_SESSAO()} WHERE MC.COD_VEND = :usuario AND MC.STATUS = 'A' ORDER BY MC.CODIGO DESC LIMIT 1 ${travar ? 'FOR UPDATE' : ''}`,
		{ usuario: Number(usuario) || 0 }, t);
	return montarSessao(l);
}

/**
 * Contas do tipo caixa disponíveis para abrir: ativas, sem sessão aberta e, para quem não é supervisor, só as
 * liberadas ao colaborador em conta_vendedor (como o desktop). `condicaoFilial`: trecho " AND C.FILIAL IN (...)".
 */
async function caixasDisponiveis(t, { usuario, todos = false, condicaoFilial = '' }) {
	return b.consultar(`
		SELECT C.CODIGO AS codigo, TRIM(C.NOME) AS nome, C.FILIAL AS filial, COALESCE(NULLIF(TRIM(E.NOME_FANTASIA), ''), E.NOME_REDUZ) AS empresa,
		       IF(CV.PADRAO = 'S', 'S', 'N') AS padrao
		  FROM ${b.FIN()}.ct_mvto C
		  LEFT JOIN ${b.PRI()}.empresas E ON E.FILIAL = C.FILIAL
		  LEFT JOIN ${b.FIN()}.conta_vendedor CV ON CV.CONTA = C.CODIGO AND CV.VENDEDOR = :usuario
		 WHERE C.TIPO_CONTA = 'C' AND COALESCE(C.ATIVA, 'S') <> 'N'
		   AND NOT EXISTS (SELECT 1 FROM ${b.FIN()}.mov_caixa M WHERE M.COD_CX = C.CODIGO AND M.STATUS = 'A')
		   ${todos ? '' : 'AND CV.CODIGO IS NOT NULL'} ${condicaoFilial}
		 ORDER BY padrao DESC, C.NOME`, { usuario: Number(usuario) || 0 }, t);
}

/** Abre o caixa (btnAbrirCaixaClick, opção "Abrir"). */
async function abrir(t, { usuario, caixa, data, todos = false }) {
	const atual = await abertaDoUsuario(t, usuario, { travar: true });
	if (atual) throw new b.ErroBaixa(409, `Você já está com o caixa ${atual.id} (${atual.caixa_nome}) aberto. Feche-o antes de abrir outro.`, { sessao: atual.id });
	const c = await conta.dados(t, caixa);
	if (!c || c.tipo !== 'C') throw new b.ErroBaixa(422, 'Escolha uma conta do tipo caixa.');
	if (c.ativa === 'N') throw new b.ErroBaixa(422, `O caixa ${c.nome} está inativo.`);
	if (!todos) {
		const [lib] = await b.consultar(`SELECT 1 AS ok FROM ${b.FIN()}.conta_vendedor WHERE VENDEDOR = :usuario AND CONTA = :caixa`, { usuario, caixa: c.codigo }, t);
		if (!lib) throw new b.ErroBaixa(422, `O caixa ${c.nome} não está liberado para você (Colaboradores > Contas do colaborador).`);
	}
	const [ocupado] = await b.consultar(`SELECT CODIGO AS id, COD_VEND AS operador FROM ${b.FIN()}.mov_caixa WHERE COD_CX = :caixa AND STATUS = 'A' LIMIT 1 FOR UPDATE`, { caixa: c.codigo }, t);
	if (ocupado) throw new b.ErroBaixa(409, `O caixa ${c.nome} já está aberto na sessão ${ocupado.id}.`, { sessao: ocupado.id });
	const { data: hoje, hora } = b.agora();
	const id = await b.inserir(`INSERT INTO ${b.FIN()}.mov_caixa (COD_CX, COD_VEND, DT_ABERTURA, HR_ABERTURA, STATUS, IMPRESSORA_A4_ID, IMPRESSORA_80_COLUNAS_ID)
		VALUES (:caixa, :usuario, :data, :hora, 'A', 0, 0)`, { caixa: c.codigo, usuario: Number(usuario), data: b.dataValida(data) || hoje, hora }, t);
	return ler(t, id);
}

/** Fecha o caixa (FechaCaixa): grava os 7 saldos calculados, a data/hora e STATUS F. */
async function fechar(t, { sessao }) {
	const s = await ler(t, sessao, { travar: true });
	if (!s) throw new b.ErroBaixa(404, `Caixa ${sessao} não encontrado.`);
	if (s.situacao !== 'A') throw new b.ErroBaixa(409, `O caixa ${s.id} não está aberto (${s.situacao_nome.toLowerCase()}).`);
	const saldosAtuais = await gravarSaldos(t, s.id);
	const { data, hora } = b.agora();
	await b.executar(`UPDATE ${b.FIN()}.mov_caixa SET DT_FECHAMENTO = :data, HR_FECHAMENTO = :hora, STATUS = 'F' WHERE CODIGO = :sessao`, { data, hora, sessao: s.id }, t);
	return { antes: s, depois: await ler(t, s.id), saldos: saldosAtuais };
}

/**
 * Reabre um caixa fechado (btnAbrirCaixaClick, opção "Reabrir"): só o mesmo operador; o supervisor reabre
 * qualquer um e passa a ser o operador (COD_VEND), como o desktop. Encerrado não reabre (estorne o encerramento).
 * Diferente do desktop, limpa DT_FECHAMENTO/HR_FECHAMENTO (o fechamento anterior não vale mais).
 */
async function reabrir(t, { sessao, usuario, supervisor = false }) {
	const s = await ler(t, sessao, { travar: true });
	if (!s) throw new b.ErroBaixa(404, `Caixa ${sessao} não encontrado.`);
	if (s.situacao === 'A') throw new b.ErroBaixa(409, `O caixa ${s.id} já está aberto.`);
	if (s.situacao === 'E') throw new b.ErroBaixa(409, `O caixa ${s.id} está encerrado: estorne o encerramento no Resumo de caixa antes de reabrir.`);
	if (!supervisor && Number(s.operador) !== Number(usuario)) {
		throw new b.ErroBaixa(403, 'Só é possível reabrir um caixa fechado pelo mesmo usuário que o abriu.');
	}
	const atual = await abertaDoUsuario(t, usuario, { travar: true });
	if (atual) throw new b.ErroBaixa(409, `Você já está com o caixa ${atual.id} (${atual.caixa_nome}) aberto. Feche-o antes de reabrir outro.`, { sessao: atual.id });
	const [ocupado] = await b.consultar(`SELECT CODIGO AS id FROM ${b.FIN()}.mov_caixa WHERE COD_CX = :caixa AND STATUS = 'A' AND CODIGO <> :sessao LIMIT 1`, { caixa: s.caixa, sessao: s.id }, t);
	if (ocupado) throw new b.ErroBaixa(409, `O caixa ${s.caixa_nome} está aberto na sessão ${ocupado.id}.`, { sessao: ocupado.id });
	// Limpa a data/hora do fechamento anterior (o desktop as mantém; aqui o caixa aberto não tem fechamento): as colunas
	// não aceitam nulo, o vazio é a data zero, como no estorno do encerramento. Os saldos são regravados ao fechar de novo.
	await b.executar(`UPDATE ${b.FIN()}.mov_caixa SET STATUS = 'A', COD_VEND = :usuario, DT_FECHAMENTO = '0000-00-00', HR_FECHAMENTO = '00:00:00'
		WHERE CODIGO = :sessao`, { usuario: Number(usuario), sessao: s.id }, t);
	return { antes: s, depois: await ler(t, s.id) };
}

// ---------------------------------------------------------------- lançamentos

/** Lanca_Caixa: lançamento na sessão (só valores > 0, como o desktop). Devolve o CODIGO do mv_caixa (0 sem valor). */
async function lancar(t, { sessao, tipo, especie, valor, historico, contaPix = 0 }) {
	const v = b.r2(valor);
	if (!(v > 0)) return 0;
	if (!['C', 'D'].includes(tipo)) throw new b.ErroBaixa(422, 'Tipo do lançamento de caixa inválido.');
	if (!TIPOS_LANCAMENTO[especie]) throw new b.ErroBaixa(422, 'Espécie do lançamento de caixa inválida.');
	return b.inserir(`INSERT INTO ${b.FIN()}.mv_caixa (COD_MOVCAIXA, CREDITO_DEBITO, VALOR, TIPO_RECEBIMENTO, HISTORICO, ID_CONTA_PIX)
		VALUES (:sessao, :tipo, :valor, :especie, :historico, :pix)`,
	{ sessao: Number(sessao), tipo, valor: v, especie, historico: String(historico || '').slice(0, 1000), pix: Number(contaPix) || 0 }, t);
}

/** Exclui um lançamento de caixa (estorno de baixa). */
async function excluirLancamento(t, id) {
	return b.executar(`DELETE FROM ${b.FIN()}.mv_caixa WHERE CODIGO = :id`, { id: Number(id) || 0 }, t);
}

// ---------------------------------------------------------------- transferências, encerramento, exclusão

async function exigirSessao(t, sessao, situacoes, acao) {
	const s = await ler(t, sessao, { travar: true });
	if (!s) throw new b.ErroBaixa(404, `Caixa ${sessao} não encontrado.`);
	if (!situacoes.includes(s.situacao)) {
		const motivo = { A: 'aberto', F: 'fechado', E: 'encerrado' }[s.situacao] || s.situacao;
		throw new b.ErroBaixa(409, `Não é possível ${acao}: o caixa ${s.id} está ${motivo}.`);
	}
	return s;
}

/** Conta movimento válida para transferir (não pode ser caixa); `permitida(conta)` confere conta_vendedor/empresa. */
async function contaDestino(t, codigo, permitida) {
	const c = await conta.dados(t, codigo);
	if (!c) throw new b.ErroBaixa(422, 'Informe uma conta movimento válida.');
	if (c.tipo === 'C') throw new b.ErroBaixa(422, 'Não é possível transferir de/para contas do tipo caixa por aqui; use a transferência entre caixas.');
	if (permitida && !(await permitida(c))) throw new b.ErroBaixa(422, `A conta ${c.nome} não está liberada para você.`);
	return c;
}

/** Plano financeiro operacional e ativo (LocalizaPlanoContas do desktop). */
async function planoValido(t, plano) {
	const [p] = await b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome FROM ${b.PRI()}.plano_financeiro WHERE CODIGO = :plano AND TIPO = 'O' AND ATIVO = 'S'`,
		{ plano: Number(plano) || 0 }, t);
	if (!p) throw new b.ErroBaixa(422, 'Informe um plano financeiro operacional e ativo.');
	return p;
}

/** Plano financeiro padrão das transferências (parâmetro do sistema TRANSFERENCIAS). */
async function planoPadraoTransferencias(t) {
	const [p] = await b.consultar(`SELECT TRANSFERENCIAS AS plano FROM ${b.PRI()}.parametros LIMIT 1`, {}, t).catch(() => []);
	return Number(p && p.plano) || 0;
}

function valorPositivo(valor) {
	const v = b.r2(valor);
	if (!(v > 0)) throw new b.ErroBaixa(422, 'Informe um valor maior que zero.');
	return v;
}

/** Transferência de conta para o caixa (Transfer_ContaCaixa): saída na conta (conciliada) e crédito 'T' no caixa aberto. */
async function transferirContaParaCaixa(t, { sessao, conta: origem, valor, plano, centro = 0, data, historico = '', permitida }) {
	const s = await exigirSessao(t, sessao, ['A'], 'transferir para este caixa');
	const c = await contaDestino(t, origem, permitida);
	const p = await planoValido(t, plano);
	const v = valorPositivo(valor);
	const dia = b.dataValida(data) || b.agora().data;
	const memo = String(historico || '').trim();
	const mv = await conta.lancar(t, {
		conta: c.codigo, tipo: 'D', valor: v, plano: p.codigo, centro, data: dia, conciliacao: dia,
		historico: `Saída - Transferência da Conta: ${c.codigo}/${c.nome} Valor: ${b.moeda(v)}. ${memo}`.trim(),
	});
	const mc = await lancar(t, { sessao: s.id, tipo: 'C', especie: 'T', valor: v, historico: `Transferência da Conta: ${c.codigo}/${c.nome}. ${memo}`.trim() });
	const saldosAtuais = await gravarSaldos(t, s.id);
	return { sessao: s, conta: c, valor: v, lancamento_conta: mv, lancamento_caixa: mc, saldos: saldosAtuais,
		log: `TRANSFERÊNCIA DE CONTA PARA CAIXA - Conta origem: ${c.codigo}/${c.nome}; Caixa destino: ${s.id}/${s.caixa_nome}; Valor: R$ ${b.moeda(v)}` };
}

/** Transferência parcial do caixa para uma conta (TransferParcial): limitada ao dinheiro do caixa aberto. */
async function transferirCaixaParaConta(t, { sessao, conta: destino, valor, plano, centro = 0, data, historico = '', permitida }) {
	const s = await exigirSessao(t, sessao, ['A'], 'transferir deste caixa');
	const c = await contaDestino(t, destino, permitida);
	const p = await planoValido(t, plano);
	const v = valorPositivo(valor);
	const atuais = await saldosDaSessao(t, s.id);
	if (!(atuais.dinheiro > 0)) throw new b.ErroBaixa(422, 'Não existe saldo em dinheiro para transferência.');
	if (v > atuais.dinheiro) throw new b.ErroBaixa(422, `O valor passa do saldo em dinheiro do caixa (R$ ${b.moeda(atuais.dinheiro)}).`);
	const dia = b.dataValida(data) || b.agora().data;
	const memo = String(historico || '').trim();
	const mc = await lancar(t, { sessao: s.id, tipo: 'D', especie: 'T', valor: v, historico: `Transferência para a conta: ${c.codigo}/${c.nome}. ${memo}`.trim() });
	const mv = await conta.lancar(t, {
		conta: c.codigo, tipo: 'C', valor: v, plano: p.codigo, centro, data: dia, conciliacao: dia,
		historico: `Transferência do caixa: ${s.id}-${s.caixa_nome}. ${memo}`.trim(),
	});
	const saldosAtuais = await gravarSaldos(t, s.id);
	return { sessao: s, conta: c, valor: v, lancamento_conta: mv, lancamento_caixa: mc, saldos: saldosAtuais,
		log: `TRANSFERÊNCIA DE CAIXAS PARA CONTA - Caixa origem: ${s.id}/${s.caixa_nome}; Conta destino: ${c.codigo}/${c.nome}; Valor: R$ ${b.moeda(v)}` };
}

/** Transferência entre caixas abertos (Caixa_Transferencia): limitada ao dinheiro da origem. */
async function transferirCaixaParaCaixa(t, { sessao, destino, valor, historico = '' }) {
	if (Number(sessao) === Number(destino)) throw new b.ErroBaixa(422, 'O caixa de destino deve ser diferente do caixa de origem.');
	const [primeiro, segundo] = [Number(sessao), Number(destino)].sort((x, y) => x - y);
	await b.consultar(`SELECT CODIGO FROM ${b.FIN()}.mov_caixa WHERE CODIGO IN (:a, :b2) ORDER BY CODIGO FOR UPDATE`, { a: primeiro, b2: segundo }, t);
	const s = await exigirSessao(t, sessao, ['A'], 'transferir deste caixa');
	const d = await ler(t, destino);
	if (!d || d.situacao !== 'A') throw new b.ErroBaixa(422, 'Só é possível transferir para caixas abertos.');
	const v = valorPositivo(valor);
	const atuais = await saldosDaSessao(t, s.id);
	if (!(atuais.dinheiro > 0)) throw new b.ErroBaixa(422, 'Não existe saldo em dinheiro para transferência.');
	if (v > atuais.dinheiro) throw new b.ErroBaixa(422, `O valor passa do saldo em dinheiro do caixa (R$ ${b.moeda(atuais.dinheiro)}).`);
	const memo = String(historico || '').trim();
	const saida = await lancar(t, { sessao: s.id, tipo: 'D', especie: 'T', valor: v,
		historico: `Saída - Transferência para o caixa: ${d.id}/${d.caixa_nome} Valor: ${b.moeda(v)}. ${memo}`.trim() });
	const entrada = await lancar(t, { sessao: d.id, tipo: 'C', especie: 'T', valor: v,
		historico: `Entrada - Transferência do caixa: ${s.id}/${s.caixa_nome} Valor: ${b.moeda(v)}. ${memo}`.trim() });
	const saldosOrigem = await gravarSaldos(t, s.id);
	await gravarSaldos(t, d.id);
	return { sessao: s, destino: d, valor: v, lancamento_saida: saida, lancamento_entrada: entrada, saldos: saldosOrigem,
		log: `TRANSFERÊNCIA ENTRE CAIXAS - Caixa origem: ${s.id}/${s.caixa_nome}; Caixa destino: ${d.id}/${d.caixa_nome}; Valor: R$ ${b.moeda(v)}` };
}

/** Há lançamento na sessão (existeMovimentoNoCaixa). */
async function temMovimento(t, sessao) {
	const [r] = await b.consultar(`SELECT COUNT(*) AS qtd FROM ${b.FIN()}.mv_caixa WHERE COD_MOVCAIXA = :sessao`, { sessao: Number(sessao) }, t);
	return Number(r.qtd) > 0;
}

/** LiberaCheque do desktop: cheques "bloqueados no caixa" (X) da sessão voltam para a carteira (C). */
async function liberarCheques(t, sessao) {
	const porTitulo = await b.executar(`
		UPDATE ${b.FIN()}.cheques CH
		  JOIN ${b.FIN()}.contas_cheques CC ON CC.CHEQ_EMIT_RECEB = CH.CODIGO AND CC.EMIT_RECEB = 'R' AND CC.PAGAR_RECEB = 'R'
		  JOIN ${b.FIN()}.ct_receb CR ON CR.CODIGO = CC.CT_PAGAR_RECEB
		   SET CH.SITUACAO = 'C'
		 WHERE CH.SITUACAO = 'X' AND CR.COD_CAIXA = :sessao`, { sessao: Number(sessao) }, t);
	const manuais = await b.executar(`UPDATE ${b.FIN()}.cheques SET SITUACAO = 'C' WHERE SITUACAO = 'X' AND COD_CAIXA = :sessao`, { sessao: Number(sessao) }, t);
	return porTitulo + manuais;
}

/**
 * Encerra um caixa fechado (ransfdeCaixapConta1Click + Transfer_CaixaConta): regrava os saldos, transfere o dinheiro
 * (se positivo) para a conta escolhida — lançamento já conciliado, plano do parâmetro TRANSFERENCIAS quando não
 * informado — e grava CHAVE_CONTA; libera os cheques bloqueados (X → C) e passa a sessão a E.
 * Com dinheiro zero ou negativo encerra sem transferir (como o desktop).
 */
async function encerrar(t, { sessao, conta: destino, plano, centro = 0, data, historico = '', permitida }) {
	const s = await exigirSessao(t, sessao, ['F'], 'encerrar');
	const atuais = await gravarSaldos(t, s.id);
	const algumSaldo = Object.values(atuais).some((v) => v > 0);
	if (!algumSaldo && !(await temMovimento(t, s.id))) throw new b.ErroBaixa(409, 'Não existe movimentação neste caixa: exclua-o em vez de encerrar.');
	let transferencia = null;
	if (atuais.dinheiro > 0) {
		if (!(Number(destino) > 0)) throw new b.ErroBaixa(422, 'Informe a conta que vai receber o dinheiro do caixa.');
		const c = await contaDestino(t, destino, permitida);
		const p = await planoValido(t, Number(plano) > 0 ? plano : await planoPadraoTransferencias(t));
		const dia = b.dataValida(data) || b.agora().data;
		const memo = String(historico || '').trim();
		const mv = await conta.lancar(t, {
			conta: c.codigo, tipo: 'C', valor: atuais.dinheiro, plano: p.codigo, centro, data: dia, conciliacao: dia,
			historico: `Encerramento do caixa: ${s.id}-${s.caixa_nome} p/ a conta cod.: ${c.codigo}.${memo}`,
		});
		await b.executar(`UPDATE ${b.FIN()}.mov_caixa SET CHAVE_CONTA = :mv WHERE CODIGO = :sessao`, { mv, sessao: s.id }, t);
		transferencia = { conta: c, plano: p, valor: atuais.dinheiro, lancamento_conta: mv };
	}
	const cheques = await liberarCheques(t, s.id);
	const { data: hoje, hora } = b.agora();
	await b.executar(`UPDATE ${b.FIN()}.mov_caixa SET STATUS = 'E', DT_ENCERRAMENTO = :hoje, HR_ENCERRAMENTO = :hora WHERE CODIGO = :sessao`, { hoje, hora, sessao: s.id }, t);
	return { antes: s, depois: await ler(t, s.id), saldos: atuais, transferencia, cheques_liberados: cheques };
}

/**
 * Estorna o encerramento (Reabrircaixa1Click do Resumo): volta a sessão para F e lança na conta o contrário do
 * lançamento do encerramento (mesmo valor, plano e centro, já conciliado). Diferenças de propósito: usa o valor
 * lançado no encerramento (o desktop usa o SALDO_DINHEIRO gravado) e zera CHAVE_CONTA, para um novo encerramento
 * gravar o seu; não estorna nada quando o encerramento não transferiu (CHAVE_CONTA = 0). Os cheques liberados
 * no encerramento continuam em carteira, como no desktop.
 */
async function estornarEncerramento(t, { sessao, data }) {
	const s = await exigirSessao(t, sessao, ['E'], 'estornar o encerramento');
	let estorno = null;
	if (Number(s.chave_conta) > 0) {
		const mv = await conta.ler(t, s.chave_conta);
		if (mv) {
			const dia = b.dataValida(data) || b.agora().data;
			const inverso = mv.tipo === 'C' ? 'D' : 'C';
			const id = await conta.lancar(t, {
				conta: mv.conta, tipo: inverso, valor: mv.valor, plano: mv.plano, centro: mv.centro, data: dia, conciliacao: dia,
				historico: `${inverso === 'D' ? 'Saída' : 'Entrada'} referente a Reabertura do Caixa: ${s.caixa_nome}`,
			});
			estorno = { conta: mv.conta, valor: b.r2(mv.valor), tipo: inverso, lancamento_conta: id, lancamento_encerramento: mv.id };
		}
	}
	await b.executar(`UPDATE ${b.FIN()}.mov_caixa SET STATUS = 'F', CHAVE_CONTA = 0, DT_ENCERRAMENTO = '0000-00-00', HR_ENCERRAMENTO = '00:00:00' WHERE CODIGO = :sessao`, { sessao: s.id }, t);
	await gravarSaldos(t, s.id);
	return { antes: s, depois: await ler(t, s.id), estorno };
}

/** O que impede excluir a sessão: lançamentos, parcelas (a receber/pagar), notas e cheques ligados a ela. */
async function vinculosDaSessao(t, sessao) {
	const id = Number(sessao);
	const contar = async (sql) => Number(((await b.consultar(sql, { id }, t))[0] || {}).qtd) || 0;
	const usos = [
		{ nome: 'lançamento(s) de caixa', qtd: await contar(`SELECT COUNT(*) AS qtd FROM ${b.FIN()}.mv_caixa WHERE COD_MOVCAIXA = :id`) },
		{ nome: 'título(s) a receber', qtd: await contar(`SELECT COUNT(*) AS qtd FROM ${b.FIN()}.ct_receb WHERE COD_CAIXA = :id`) },
		{ nome: 'título(s) a pagar', qtd: await contar(`SELECT COUNT(*) AS qtd FROM ${b.FIN()}.ct_pagar WHERE COD_CAIXA = :id`) },
		{ nome: 'nota(s) fiscal(is)', qtd: await contar(`SELECT COUNT(*) AS qtd FROM ${b.PRI()}.cad_nf WHERE COD_CAIXA = :id`) },
		{ nome: 'cheque(s)', qtd: await contar(`SELECT COUNT(*) AS qtd FROM ${b.FIN()}.cheques WHERE COD_CAIXA = :id`) },
	];
	return usos.filter((u) => u.qtd > 0);
}

/** Exclui a sessão (SpeedButton6Click): tudo ou nada — com qualquer vínculo responde 409 com a lista. */
async function excluir(t, { sessao }) {
	const s = await ler(t, sessao, { travar: true });
	if (!s) throw new b.ErroBaixa(404, `Caixa ${sessao} não encontrado.`);
	const usos = await vinculosDaSessao(t, s.id);
	if (usos.length) {
		throw new b.ErroBaixa(409, `O caixa ${s.id} não pode ser excluído: tem ${usos.map((u) => `${u.qtd} ${u.nome}`).join(', ')}.`, { vinculos: usos });
	}
	await b.executar(`DELETE FROM ${b.FIN()}.mov_caixa WHERE CODIGO = :sessao`, { sessao: s.id }, t);
	return s;
}

/** "Caixa Nextop" da sessão (mov_caixa.NEXTOP_ID, do desktop): gravado na abertura pelo SAX PDV (services/vendas/pdv/nextop.js). */
async function gravarCaixaNextop(t, sessao, caixaNextop) {
	await b.executar(`UPDATE ${b.FIN()}.mov_caixa SET NEXTOP_ID = :n WHERE CODIGO = :sessao`, { n: caixaNextop || null, sessao: Number(sessao) }, t);
}

module.exports = {
	SITUACOES, ESPECIES, TIPOS_LANCAMENTO, SALDOS_ZERADOS,
	condicaoSessoes, sqlComponentes, sqlCreditos, sqlChequesRecebidos, saldosDosComponentes, saldos, saldosDaSessao, totais, totalGeral, gravarSaldos,
	sqlTransferidoEncerramento, descontarEncerramento, transferidoNoEncerramento, saldosExibidos, saldosExibidosDaSessao,
	SQL_SESSAO, montarSessao, ler, abertaDoUsuario, caixasDisponiveis, abrir, fechar, reabrir,
	lancar, excluirLancamento, transferirContaParaCaixa, transferirCaixaParaConta, transferirCaixaParaCaixa,
	planoValido, planoPadraoTransferencias, temMovimento, liberarCheques, encerrar, estornarEncerramento, vinculosDaSessao, excluir,
	gravarCaixaNextop,
};
