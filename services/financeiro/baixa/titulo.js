const b = require('./banco');
const vencimentos = require('../../../utils/vencimento');
// ProJuris: título com vínculo ganha a pendência da baixa/estorno na mesma transação (services/financeiro/projuris/fila.js)
const projuris = () => require('../projuris/fila');

/*
 * Gravações da baixa no título (ct_receb / ct_pagar) e nos vínculos da baixa (contas_mvtos: título ↔ lançamento
 * de conta; caixas_mvtos: título ↔ lançamento de caixa), como o desktop (BaixarRecebimento/BaixarPagamento,
 * Gravar_Contas_Mvtos e Gravar_Caixas_Mvtos). Só este serviço grava valor pago, data de pagamento e COD_CAIXA
 * dos títulos e as tabelas de vínculo (regra "Baixa de títulos" do api/CLAUDE.md).
 */

const TABELA = { R: 'ct_receb', P: 'ct_pagar' };
const tabela = (tipo) => {
	if (!TABELA[tipo]) throw new b.ErroBaixa(422, 'Tipo de título inválido (R = a receber, P = a pagar).');
	return `${b.FIN()}.${TABELA[tipo]}`;
};

/** Título com o que a baixa precisa; `travar` usa FOR UPDATE (dentro da transação). */
async function ler(t, tipo, codigo, { travar = false } = {}) {
	const pessoa = tipo === 'R' ? 'CLIENTE' : 'FORNECEDOR';
	const [linha] = await b.consultar(`
		SELECT CODIGO AS codigo, FILIAL AS filial, TRIM(DOCUMENTO) AS documento, ${pessoa} AS pessoa, VALOR AS valor,
		       IFNULL(VALOR_PAGO, 0) AS valor_pago, DATE_FORMAT(DATA_PGTO, '%Y-%m-%d') AS data_pagamento,
		       IFNULL(DESCONTO, 0) AS desconto, IFNULL(JUROS, 0) AS juros, IFNULL(VALOR_MULTA, 0) AS multa,
		       ${tipo === 'R' ? 'IFNULL(ACRESCIMO, 0)' : '0'} AS acrescimo,
		       CENTRO_CUSTO AS plano, DEPART AS centro, IFNULL(COD_CAIXA, 0) AS cod_caixa,
		       IFNULL(AGRUP_DESTINO, 0) AS agrup_destino, ${tipo === 'R' ? 'TIPO_RECEBIMENTO' : 'TIPO_PAGAMENTO'} AS tipo_recebimento,
		       ${tipo === 'P' ? "IFNULL(LIBERADO_PAGAMENTO, 'S')" : "'S'"} AS liberado, ${tipo === 'R' ? 'VENDEDOR' : '0'} AS vendedor,
		       ID_PROJETO AS projeto, ID_ATIVIDADE AS atividade, IFNULL(CHAVE_MVTO, 0) AS chave_mvto, IFNULL(AGRUP_ORIGEM, 0) AS agrup_origem,
		       DATE_FORMAT(VENCIMENTO, '%Y-%m-%d') AS vencimento, ${tipo === 'P' ? "IFNULL(ACEITE, '')" : "''"} AS aceite
		  FROM ${tabela(tipo)} WHERE CODIGO = :codigo ${travar ? 'FOR UPDATE' : ''}`, { codigo: Number(codigo) || 0 }, t);
	if (!linha) return null;
	return { ...linha, tipo, data_pagamento: b.dataValida(linha.data_pagamento), baixado: baixado(linha) };
}

/** Título baixado: valor pago ou data de pagamento válida (mesma regra do resto da API). */
function baixado(titulo) {
	return (Number(titulo.valor_pago ?? titulo.VALOR_PAGO) || 0) > 0 || !!b.dataValida(titulo.data_pagamento ?? titulo.DATA_PGTO);
}

/**
 * Grava a baixa no título: data e valor pagos, PROVISAO = 'N' e, quando vierem, desconto/juros/multa e o caixa
 * (COD_CAIXA = sessão de mov_caixa em que a baixa entrou).
 */
// Colunas a mais que a baixa de recebimentos do desktop grava no título (BAIXAR_RECEBER.pas: CARTORIO, CAUCAO e
// INADIMPLENCIA zerados, RECEBIMENTO_ANTECIPADO, CLIENTE_CREDITO_ID e VALOR_ORIGINAL)
const EXTRAS_RECEBER = ['RECEBIMENTO_ANTECIPADO', 'CLIENTE_CREDITO_ID', 'CARTORIO', 'CAUCAO', 'INADIMPLENCIA', 'VALOR_ORIGINAL'];
// Baixa de pagamentos (BAIXAR_PAGAR.pas): INADIMPLENCIA zerada, o HISTORICO da janela (um título só) e
// PAGAMENTO_ANTECIPADO (opção "Antecipar")
const EXTRAS_PAGAR = ['INADIMPLENCIA', 'HISTORICO', 'PAGAMENTO_ANTECIPADO', 'FORNECEDOR_CREDITO_ID'];

async function gravarBaixa(t, tipo, codigo, { data, valorPago, desconto, juros, multa, acrescimo, codCaixa, extras = {} }) {
	const dia = b.dataValida(data);
	if (!dia) throw new b.ErroBaixa(422, 'Informe a data do pagamento.');
	const sets = ['DATA_PGTO = :data', 'VALOR_PAGO = :valor', "PROVISAO = 'N'"];
	const repl = { data: dia, valor: b.r2(valorPago), codigo: Number(codigo) || 0 };
	if (desconto !== undefined) { sets.push('DESCONTO = :desconto'); repl.desconto = b.r2(desconto); }
	if (juros !== undefined) { sets.push('JUROS = :juros'); repl.juros = b.r2(juros); }
	// Pagamentos: a multa entra só no valor pago, como o desktop (BAIXAR_PAGAR.pas não grava VALOR_MULTA na baixa)
	if (multa !== undefined && tipo === 'R') { sets.push('VALOR_MULTA = :multa'); repl.multa = b.r2(multa); }
	if (acrescimo !== undefined && tipo === 'R') { sets.push('ACRESCIMO = :acrescimo'); repl.acrescimo = b.r2(acrescimo); }
	if (codCaixa !== undefined) { sets.push('COD_CAIXA = :caixa'); repl.caixa = Number(codCaixa) || 0; }
	for (const c of (tipo === 'R' ? EXTRAS_RECEBER : EXTRAS_PAGAR).filter((x) => extras[x] !== undefined)) { sets.push(`${c} = :x_${c}`); repl[`x_${c}`] = extras[c]; }
	const linhas = await b.executar(`UPDATE ${tabela(tipo)} SET ${sets.join(', ')} WHERE CODIGO = :codigo`, repl, t);
	if (tipo === 'R') await projuris().marcar(t, { codigos: [codigo], evento: 'baixa' });
	return linhas;
}

/** Desfaz a baixa no título: volta a ficar em aberto (e sai do caixa). */
async function limparBaixa(t, tipo, codigo, { ajustes = false } = {}) {
	const linhas = await b.executar(`UPDATE ${tabela(tipo)} SET DATA_PGTO = '0000-00-00', VALOR_PAGO = 0, COD_CAIXA = 0
		${ajustes ? ', DESCONTO = 0, JUROS = 0, VALOR_MULTA = 0' : ''}${!ajustes && tipo === 'P' ? ', DESCONTO = 0, JUROS = 0' : ''} WHERE CODIGO = :codigo`, { codigo: Number(codigo) || 0 }, t);
	if (tipo === 'R') await projuris().marcar(t, { codigos: [codigo], evento: 'estorno' });
	return linhas;
}

/**
 * Volta desconto, juros, multa e acréscimo do título aos valores de antes da baixa (estorno de uma rotina que gravou
 * esses ajustes na baixa, ex.: diferença da conciliação marketplace). Só os campos informados.
 */
async function restaurarAjustes(t, tipo, codigo, { desconto, juros, multa, acrescimo } = {}) {
	const sets = [];
	const repl = { codigo: Number(codigo) || 0 };
	if (desconto !== undefined) { sets.push('DESCONTO = :desconto'); repl.desconto = b.r2(desconto); }
	if (juros !== undefined) { sets.push('JUROS = :juros'); repl.juros = b.r2(juros); }
	if (multa !== undefined) { sets.push('VALOR_MULTA = :multa'); repl.multa = b.r2(multa); }
	if (acrescimo !== undefined && tipo === 'R') { sets.push('ACRESCIMO = :acrescimo'); repl.acrescimo = b.r2(acrescimo); }
	if (!sets.length) return 0;
	return b.executar(`UPDATE ${tabela(tipo)} SET ${sets.join(', ')} WHERE CODIGO = :codigo`, repl, t);
}

/** Tira de títulos o vínculo com uma sessão de caixa (exclusão de sessão do desktop). */
async function soltarDoCaixa(t, tipo, sessao) {
	return b.executar(`UPDATE ${tabela(tipo)} SET COD_CAIXA = 0 WHERE COD_CAIXA = :sessao`, { sessao: Number(sessao) || 0 }, t);
}

// ---------- vínculos da baixa ----------

/**
 * Gravar_Contas_Mvtos: título ↔ lançamento de conta. Com `rateio` (valor baixado do título neste lançamento), o título
 * rateado ganha o rateio do lançamento em mv_conta_rateio (services/financeiro/rateio.js, gerarMovimentoBaixa), como
 * o BAIXAR_PAGAR/BAIXAR_RECEBER do desktop. Lançamentos que não são a baixa do título (troco, juros/desconto à parte,
 * título gerado já pago) não passam `rateio`.
 */
async function vincularConta(t, { tipo, titulo, lancamento, codBaixa = 0, rateio }) {
	if (!(Number(lancamento) > 0)) return 0;
	const id = await b.inserir(`INSERT INTO ${b.FIN()}.contas_mvtos (CT_PAGAR_RECEB, MVTO_CONTA, PAGAR_RECEB, COD_BAIXA) VALUES (:titulo, :lancamento, :tipo, :codBaixa)`,
		{ titulo: Number(titulo) || 0, lancamento: Number(lancamento), tipo, codBaixa: Number(codBaixa) || 0 }, t);
	if (rateio !== undefined && rateio !== null) await require('../rateio').gerarMovimentoBaixa(t, { tipo, titulo, lancamento, valor: rateio });
	return id;
}

/** Gravar_Caixas_Mvtos: título ↔ lançamento de caixa. */
async function vincularCaixa(t, { tipo, titulo, lancamento, codBaixa = 0 }) {
	if (!(Number(lancamento) > 0)) return 0;
	return b.inserir(`INSERT INTO ${b.FIN()}.caixas_mvtos (CT_PAGAR_RECEB, MVTO_CAIXA, PAGAR_RECEB, COD_BAIXA) VALUES (:titulo, :lancamento, :tipo, :codBaixa)`,
		{ titulo: Number(titulo) || 0, lancamento: Number(lancamento), tipo, codBaixa: Number(codBaixa) || 0 }, t);
}

/** Vínculos de conta de um título (ou só os de um COD_BAIXA). */
function vinculosConta(t, tipo, titulo, { codBaixa } = {}) {
	return b.consultar(`SELECT CODIGO AS id, MVTO_CONTA AS lancamento, COD_BAIXA AS cod_baixa FROM ${b.FIN()}.contas_mvtos
		WHERE PAGAR_RECEB = :tipo AND CT_PAGAR_RECEB = :titulo ${codBaixa !== undefined ? 'AND COD_BAIXA = :codBaixa' : ''}`,
	{ tipo, titulo: Number(titulo) || 0, codBaixa }, t);
}

/** Vínculos de caixa de um título, com a sessão de cada lançamento. */
function vinculosCaixa(t, tipo, titulo) {
	return b.consultar(`SELECT x.CODIGO AS id, x.MVTO_CAIXA AS lancamento, x.COD_BAIXA AS cod_baixa, IFNULL(m.COD_MOVCAIXA, 0) AS sessao
		FROM ${b.FIN()}.caixas_mvtos x LEFT JOIN ${b.FIN()}.mv_caixa m ON m.CODIGO = x.MVTO_CAIXA
		WHERE x.PAGAR_RECEB = :tipo AND x.CT_PAGAR_RECEB = :titulo`, { tipo, titulo: Number(titulo) || 0 }, t);
}

/** Outros vínculos (de qualquer título) que usam o mesmo lançamento. */
async function outrosUsos(t, qual, lancamento, excetoId) {
	const tab = qual === 'caixa' ? 'caixas_mvtos' : 'contas_mvtos';
	const col = qual === 'caixa' ? 'MVTO_CAIXA' : 'MVTO_CONTA';
	const [r] = await b.consultar(`SELECT COUNT(*) AS qtd FROM ${b.FIN()}.${tab} WHERE ${col} = :lancamento AND CODIGO <> :exceto`,
		{ lancamento: Number(lancamento) || 0, exceto: Number(excetoId) || 0 }, t);
	return Number(r && r.qtd) || 0;
}

async function desvincularConta(t, id) {
	return b.executar(`DELETE FROM ${b.FIN()}.contas_mvtos WHERE CODIGO = :id`, { id: Number(id) || 0 }, t);
}
async function desvincularCaixa(t, id) {
	return b.executar(`DELETE FROM ${b.FIN()}.caixas_mvtos WHERE CODIGO = :id`, { id: Number(id) || 0 }, t);
}

/** Exclui um título a pagar gerado pela própria rotina (taxa/antecipação da conciliadora), já sem vínculos. */
async function excluirPagarGerado(t, codigo) {
	return b.executar(`DELETE FROM ${b.FIN()}.ct_pagar WHERE CODIGO = :codigo`, { codigo: Number(codigo) || 0 }, t);
}

/**
 * Exclui um título a receber gerado pela própria rotina (venda do Full sem título, na conciliação marketplace), já
 * estornado e sem vínculos de baixa. Recusa (409) o que estiver baixado ou com baixa ligada.
 */
async function excluirReceberGerado(t, codigo) {
	const tit = await ler(t, 'R', codigo, { travar: true });
	if (!tit) return 0;
	const [v] = await b.consultar(`SELECT (SELECT COUNT(*) FROM ${b.FIN()}.contas_mvtos WHERE PAGAR_RECEB = 'R' AND CT_PAGAR_RECEB = :c)
		+ (SELECT COUNT(*) FROM ${b.FIN()}.caixas_mvtos WHERE PAGAR_RECEB = 'R' AND CT_PAGAR_RECEB = :c) AS qtd`, { c: tit.codigo }, t);
	if (tit.baixado || Number(v && v.qtd) > 0) throw new b.ErroBaixa(409, `O título a receber ${tit.codigo} está baixado: estorne a baixa antes de excluí-lo.`);
	return b.executar(`DELETE FROM ${b.FIN()}.ct_receb WHERE CODIGO = :codigo`, { codigo: tit.codigo }, t);
}

/**
 * INSERT de um título a pagar (GerarPagamento do desktop); devolve o CODIGO. Em aberto, ou já pago com `pago: true`
 * (valor pago = valor, na data, PROVISAO 'N'): o título que nasce pago fica fora da aprovação por alçada (gatilho de
 * ct_pagar), o que não acontece quando ele é inserido em aberto e baixado em seguida.
 */
async function inserirPagar(t, { filial, documento, fornecedor, valor, data, historico, plano, centro, tipoPagamento, projeto = 0, atividade = 0, pago = false, idApontamento = 0,
	lancamento = null, competencia = null, serie = 0, parcela = 0, comprador = 0 }) {
	// lancamento/competencia/serie/parcela: pagamento de comissões (services/vendas/comissao_pagamento.js); sem eles, como sempre
	// (lançamento = vencimento = data, competência do mês da data, sem série e parcela 0)
	// idApontamento: título do fornecedor gerado pelo apontamento de produção (célula externa, services/ppcp/apontamento.js)
	// comprador: usuário que gerou o título (pagamento de holerites em lote, services/financeiro/holerite/pagamento.js)
	const comApontamento = Number(idApontamento) > 0;
	const comComprador = Number(comprador) > 0;
	// baixas-somente-leitura: só a baixa (gerarPagamentoBaixado) insere o título já pago
	return b.inserir(`
		INSERT INTO ${b.FIN()}.ct_pagar (FILIAL, DOCUMENTO, FORNECEDOR, VALOR, VENCIMENTO, HISTORICO, CENTRO_CUSTO, SERIE, DEPART, VALOR_PAGO,
		       DATA_PGTO, PARCIAL, PERC_MULTA, PERC_JUROS, DATA_LANCAMENTO, DESCONTO, JUROS, CHAVE_MVTO, PARCELA, ACEITE, TIPO_PAGAMENTO,
		       COMPETENCIA, IMPRESSO, AGRUP_ORIGEM, AGRUP_DESTINO, PROVISAO, ID_PROJETO, ID_ATIVIDADE${comApontamento ? ', ID_APONTAMENTO' : ''}${comComprador ? ', COMPRADOR' : ''})
		VALUES (:filial, :documento, :fornecedor, :valor, :data, :historico, :plano, :serie, :centro, :valorPago, :dataPgto, 'N', 0, 0, :lancamento, 0, 0, 0, :parcela, ' ',
		       :tipoPagamento, :competencia, 'N', 0, 0, 'N', :projeto, :atividade${comApontamento ? ', :idApontamento' : ''}${comComprador ? ', :comprador' : ''})
	`, {
		idApontamento: Number(idApontamento) || 0, comprador: Number(comprador) || 0,
		filial, documento: String(documento || '').slice(0, 30), fornecedor, valor: b.r2(valor), data, historico: b.ascii(historico), plano: plano || 0,
		centro: centro || 0, tipoPagamento: tipoPagamento || 0, competencia: competencia || b.competencia(data),
		lancamento: lancamento || data, serie: Number(serie) || 0, parcela: Number(parcela) || 0,
		valorPago: pago ? b.r2(valor) : 0, dataPgto: pago ? data : '0000-00-00', projeto: Number(projeto) || null, atividade: Number(atividade) || null,
	}, t);
}

/**
 * INSERT de um título a receber ainda em aberto (título novo criado pela conciliação do extrato); devolve o CODIGO.
 * tamanhoDocumento: o documento é cortado nesse tamanho (20 cabe em todos os bancos; a pesagem usa o da coluna).
 */
async function inserirReceber(t, { filial, documento, cliente, valor, data, historico, plano, centro, tipoRecebimento, vendedor, projeto = 0, atividade = 0, tamanhoDocumento = 20, lancamento = data }) {
	return b.inserir(`
		INSERT INTO ${b.FIN()}.ct_receb (FILIAL, DOCUMENTO, CLIENTE, VALOR, VENCIMENTO, HISTORICO, CENTRO_CUSTO, SERIE, DEPART, VALOR_PAGO, DATA_PGTO,
		       TIPO_RECEBIMENTO, COMPETENCIA, IMPRESSO, EM_REMESSA, PARCIAL, VENDEDOR, DATA_LANCAMENTO, DESCONTO, JUROS, ACRESCIMO, CHAVE_MVTO, PARCELA,
		       PROVISAO, AGRUP_ORIGEM, AGRUP_DESTINO, COD_CAIXA, ID_PROJETO, ID_ATIVIDADE)
		VALUES (:filial, :documento, :cliente, :valor, :data, :historico, :plano, 0, :centro, 0, '0000-00-00',
		       :tipoRecebimento, :competencia, 'N', 'N', 'N', :vendedor, :lancamento, 0, 0, 0, 0, 1, 'N', 0, 0, 0, :projeto, :atividade)
	`, {
		filial, documento: String(documento || '').slice(0, tamanhoDocumento), cliente, valor: b.r2(valor), data, lancamento, historico: b.ascii(historico), plano: plano || 0,
		centro: centro || 0, tipoRecebimento: tipoRecebimento || 0, competencia: b.competencia(data), vendedor: vendedor || 0,
		projeto: Number(projeto) || null, atividade: Number(atividade) || null,
	}, t);
}

async function colunas(t, tipo) {
	const linhas = await b.consultar(`SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = :tabela ORDER BY ORDINAL_POSITION`,
		{ banco: String(b.FIN()).replace(/`/g, ''), tabela: TABELA[tipo] }, t);
	return linhas.map((l) => l.c);
}

/**
 * Baixa parcial como o desktop (BAIXAR_RECEBER.pas / BAIXAR_PAGAR.pas, Situacao = 'PARCIAL'): o título fica com o
 * valor recebido/pago (PARCIAL = 'S') e o restante vira um título novo em aberto, cópia do original, com o vencimento
 * informado. Só para título sem rateio e (a receber) sem comissão lançada: nesses casos o desktop também refaz o
 * rateio e divide a comissão, o que a conciliação do SAX Web ainda não faz (409). Devolve o código do título novo.
 * fatorRestante: título corrigido pelo índice financeiro cujo restante mantém o vencimento original: o restante é gravado
 * sem a correção (a baixa dele corrige de novo desde o vencimento). Título em moeda: o valor na moeda é dividido junto.
 */
async function dividirParcial(t, tipo, tit, { pago, vencimentoRestante, agrupado = false, cartao = false, refazerRateio = false, fatorRestante = 1 }) {
	const ident = `O título ${tipo === 'R' ? 'a receber' : 'a pagar'} ${tit.codigo}${tit.documento ? ` (doc. ${tit.documento})` : ''}`;
	const devido = b.r2((Number(tit.valor) || 0) - (Number(tit.desconto) || 0) + (Number(tit.juros) || 0) + (Number(tit.multa) || 0) + (Number(tit.acrescimo) || 0));
	const falta = b.r2(devido - b.r2(pago));
	const restante = b.r2(falta * fatorRestante);
	if (!(restante > 0) || !(b.r2(pago) > 0)) throw new b.ErroBaixa(422, `${ident}: a baixa parcial precisa de um valor menor que o total (R$ ${b.moeda(devido)}).`);
	// Título gerado por agrupamento: só pela baixa de recebimentos (agrupado = true), que também baixa os originadores;
	// o restante continua no grupo antigo (AGRUP_ORIGEM copiado), como o desktop
	// Fatura do cartão corporativo (título gerado pelo agrupamento da fatura, com rateio): divide também o rateio, como
	// o desktop (services/financeiro/cartao_corporativo); só para o título que é de fato o de uma fatura
	if (cartao) {
		const [fatura] = tipo === 'P' ? await b.consultar(`SELECT ID AS id FROM ${b.FIN()}.cartao_fatura WHERE TITULO_ID = :c`, { c: tit.codigo }, t) : [];
		if (!fatura) throw new b.ErroBaixa(409, `${ident} não é o título de uma fatura de cartão corporativo.`);
	}
	if (Number(tit.agrup_origem) > 0 && !agrupado && !cartao) throw new b.ErroBaixa(409, `${ident} foi gerado por agrupamento: a baixa parcial dele é feita pela baixa de recebimentos.`);
	const [rateio] = await b.consultar(`SELECT COUNT(*) AS qtd FROM ${b.FIN()}.ct_rateio WHERE ${tipo === 'R' ? 'RECEBER_ID' : 'PAGAR_ID'} = :c`, { c: tit.codigo }, t);
	// Baixa de pagamentos pela janela (refazerRateio): divide o rateio como o desktop (BAIXAR_PAGAR.pas, "Rateio")
	if (Number(rateio && rateio.qtd) > 0 && !cartao && !(refazerRateio && tipo === 'P')) throw new b.ErroBaixa(409, `${ident} é rateado: a baixa parcial dele é feita no MaestriaTech desktop (que refaz o rateio). Use desconto ou baixe no desktop.`);
	if (tipo === 'R') {
		const [comis] = await b.consultar(`SELECT COUNT(*) AS qtd FROM ${b.PRI()}.comis_pgto WHERE COD_REC = :c`, { c: tit.codigo }, t);
		if (Number(comis && comis.qtd) > 0) throw new b.ErroBaixa(409, `${ident} tem comissão lançada: a baixa parcial dele é feita no MaestriaTech desktop (que divide a comissão). Use desconto ou baixe no desktop.`);
	}
	const erroVencimento = vencimentos.erro(b.dataValida(vencimentoRestante), tit.vencimento);
	if (erroVencimento) throw new b.ErroBaixa(422, `Título com o restante da baixa: ${erroVencimento}`);
	const venc = b.dataValida(vencimentoRestante) || b.dataValida(tit.vencimento) || b.agora().data;
	const cols = (await colunas(t, tipo)).filter((c) => c !== 'CODIGO');
	const emMoeda = cols.includes('VALOR_MOEDA_CONVERTIDO') && Number(tit.valor) > 0;
	const sobrescrever = {
		...(emMoeda ? { VALOR_MOEDA_CONVERTIDO: 'VALOR_MOEDA_CONVERTIDO * :parteRestante' } : {}), VALOR_SEM_ATUALIZACAO: 'NULL',
		VALOR: ':restante', VENCIMENTO: ':venc', VALOR_PAGO: '0', DATA_PGTO: "'0000-00-00'", DESCONTO: '0', JUROS: '0', VALOR_MULTA: '0', ACRESCIMO: '0',
		COD_CAIXA: '0', PARCIAL: "'N'", NUM_BLOQUETO: "''", LINHA_DIGITAVEL: "''", DATA_LANCAMENTO: ':hoje', SAXWEB_ID: 'NULL', MERCOS_ID: 'NULL', IMPRESSO: "'N'", EM_REMESSA: "'N'",
		// O boleto do banco fica com o título original: o restante não nasce com boleto registrado
		DATA_REGISTRO_BOLETO_API: 'NULL', BOLETO_API_ID: 'NULL', CRESOL_ID: 'NULL', BAIXADO_API: "'N'",
	};
	// A pagar com aprovação por alçada: a divisão não reabre a aprovação (conexão do motor) e o restante herda a
	// autorização do título original (services/financeiro/alcada/motor.js)
	const dividir = async () => {
		const id = await b.inserir(`INSERT INTO ${tabela(tipo)} (${cols.map((c) => `\`${c}\``).join(', ')})
			SELECT ${cols.map((c) => sobrescrever[c] || `\`${c}\``).join(', ')} FROM ${tabela(tipo)} WHERE CODIGO = :codigo`,
		{ restante, venc, hoje: b.agora().data, codigo: tit.codigo, ...(emMoeda ? { parteRestante: falta / Number(tit.valor) } : {}) }, t);
		// O título original fica com o valor pago (mais desconto, menos juros/multa/acréscimo já gravados nele)
		const valor = b.r2(b.r2(pago) + (Number(tit.desconto) || 0) - (Number(tit.juros) || 0) - (Number(tit.multa) || 0) - (Number(tit.acrescimo) || 0));
		await b.executar(`UPDATE ${tabela(tipo)} SET VALOR = :valor, PARCIAL = 'S'${emMoeda ? ', VALOR_MOEDA_CONVERTIDO = VALOR_MOEDA_CONVERTIDO * :parte' : ''} WHERE CODIGO = :codigo`,
			{ valor, codigo: tit.codigo, ...(emMoeda ? { parte: valor / Number(tit.valor) } : {}) }, t);
		return { id, valor };
	};
	let feito;
	if (tipo === 'P') {
		const alcada = require('../alcada/motor');
		feito = await alcada.comMotor(t, dividir);
		await alcada.herdarAutorizacao(tit.codigo, feito.id, t);
	} else {
		feito = await dividir();
	}
	const novo = feito.id;
	const valorOriginal = feito.valor;
	if ((cartao || (refazerRateio && tipo === 'P')) && Number(rateio && rateio.qtd) > 0) await dividirRateio(t, tit.codigo, novo, { valorOriginal, restante });
	// ProJuris: anota o título do restante (o ProJuris cria uma parcela nova com ele, que é ligada a este título)
	if (tipo === 'R') await projuris().marcar(t, { codigos: [tit.codigo], evento: 'baixa', residual: novo });
	return { novo, restante, vencimento: venc, valor_original: valorOriginal };
}

/** Valores das linhas pelos percentuais, somando exatamente o total (a última fecha a diferença). */
function valoresPorPercentual(linhas, total) {
	let soma = 0;
	return linhas.map((l, i) => {
		const v = i < linhas.length - 1 ? b.r2((Number(l.percentual) || 0) * total / 100) : b.r2(total - soma);
		soma = b.r2(soma + v);
		return v;
	});
}

/**
 * Rateio da baixa parcial (fatura do cartão e baixa de pagamentos; como o desktop refaz o rateio): o título pago fica com as linhas
 * recalculadas sobre o valor dele e o título do restante ganha a cópia das linhas (mesmos percentuais) sobre o restante.
 */
async function dividirRateio(t, original, novo, { valorOriginal, restante }) {
	const linhas = await b.consultar(`SELECT ID AS id, PERCENTUAL AS percentual FROM ${b.FIN()}.ct_rateio WHERE PAGAR_ID = :c ORDER BY ID`, { c: original }, t);
	if (!linhas.length) return;
	const doRestante = valoresPorPercentual(linhas, restante);
	const doOriginal = valoresPorPercentual(linhas, valorOriginal);
	for (let i = 0; i < linhas.length; i++) {
		await b.executar(`INSERT INTO ${b.FIN()}.ct_rateio (PAGAR_ID, PLANO_ID, CENTROCUSTO_ID, PROJETO_ID, ATIVIDADE_ID, VALOR, PERCENTUAL, RECEBER_ID, PARCELA_PAGAR,
				USUARIO_ID, ORDEM_COMPRA_ID, BASE_CALCULO, FATURA_ID, AGRUP_DESTINO, AGRUP_ORIGEM)
			SELECT :novo, PLANO_ID, CENTROCUSTO_ID, PROJETO_ID, ATIVIDADE_ID, :valor, PERCENTUAL, 0, PARCELA_PAGAR, USUARIO_ID, ORDEM_COMPRA_ID, :base, FATURA_ID, 0, AGRUP_ORIGEM
			  FROM ${b.FIN()}.ct_rateio WHERE ID = :id`, { novo, valor: doRestante[i], base: b.r2(restante), id: linhas[i].id }, t);
		await b.executar(`UPDATE ${b.FIN()}.ct_rateio SET VALOR = :valor, BASE_CALCULO = :base WHERE ID = :id`, { valor: doOriginal[i], base: b.r2(valorOriginal), id: linhas[i].id }, t);
	}
}

/**
 * Desfaz uma baixa parcial (estorno): o título original volta a ter o valor inteiro (o dele + o do restante,
 * PARCIAL = 'N'), com o rateio recalculado, e o título do restante sai com o rateio (e, no pagar, a aprovação dele).
 * O restante precisa estar em aberto e fora de agrupamento. `tipo`: 'P' (padrão: fatura do cartão corporativo, quem
 * chama confere a fatura seguinte) ou 'R' (transação de pagamentos com recebimentos).
 */
async function juntarParcial(t, original, restanteId, { tipo = 'P' } = {}) {
	const tab = tabela(tipo);
	const colRateio = tipo === 'R' ? 'RECEBER_ID' : 'PAGAR_ID';
	const [r] = await b.consultar(`SELECT CODIGO AS codigo, VALOR AS valor, IFNULL(VALOR_PAGO, 0) AS valor_pago, IFNULL(AGRUP_DESTINO, 0) AS agrup_destino
		FROM ${tab} WHERE CODIGO = :c FOR UPDATE`, { c: Number(restanteId) || 0 }, t);
	if (!r) return null;
	if (Number(r.valor_pago) > 0 || Number(r.agrup_destino) > 0) {
		throw new b.ErroBaixa(409, tipo === 'R'
			? `O restante da baixa parcial (título a receber ${r.codigo}) já foi recebido ou agrupado: estorne-o antes.`
			: `O saldo levado (título ${r.codigo}) já foi pago ou entrou numa fatura fechada: reabra a fatura seguinte antes de estornar este pagamento.`);
	}
	const [o] = await b.consultar(`SELECT VALOR AS valor FROM ${tab} WHERE CODIGO = :c FOR UPDATE`, { c: Number(original) || 0 }, t);
	const total = b.r2(Number(o && o.valor) + Number(r.valor));
	// Título em moeda: o valor na moeda, dividido na baixa parcial, também volta a ser um só
	if ((await colunas(t, tipo)).includes('VALOR_MOEDA_CONVERTIDO')) {
		await b.executar(`UPDATE ${tab} O JOIN ${tab} R ON R.CODIGO = :r SET O.VALOR_MOEDA_CONVERTIDO = O.VALOR_MOEDA_CONVERTIDO + R.VALOR_MOEDA_CONVERTIDO
			WHERE O.CODIGO = :c AND R.VALOR_MOEDA_CONVERTIDO IS NOT NULL`, { r: r.codigo, c: Number(original) }, t);
	}
	const voltarValor = () => b.executar(`UPDATE ${tab} SET VALOR = :total, PARCIAL = 'N' WHERE CODIGO = :c`, { total, c: Number(original) }, t);
	// Pela conexão do motor da alçada: voltar ao valor de antes não reabre a aprovação do título (já autorizado)
	if (tipo === 'P') await require('../alcada/motor').comMotor(t, voltarValor);
	else await voltarValor();
	const linhas = await b.consultar(`SELECT ID AS id, PERCENTUAL AS percentual FROM ${b.FIN()}.ct_rateio WHERE ${colRateio} = :c ORDER BY ID`, { c: Number(original) }, t);
	const valores = valoresPorPercentual(linhas, total);
	for (let i = 0; i < linhas.length; i++) {
		await b.executar(`UPDATE ${b.FIN()}.ct_rateio SET VALOR = :valor, BASE_CALCULO = :base WHERE ID = :id`, { valor: valores[i], base: total, id: linhas[i].id }, t);
	}
	await b.executar(`DELETE FROM ${b.FIN()}.ct_rateio WHERE ${colRateio} = :c`, { c: r.codigo }, t);
	if (tipo === 'P') await b.executar(`DELETE FROM ${b.FIN()}.aprovacao_titulo WHERE PAGAR_ID = :c`, { c: r.codigo }, t).catch((erro) => { if (!/doesn't exist/i.test(erro.message)) throw erro; });
	await b.executar(`DELETE FROM ${tab} WHERE CODIGO = :c`, { c: r.codigo }, t);
	return { original: Number(original), valor: total, restante: r.codigo, valor_restante: b.r2(r.valor) };
}

// ---------- agrupamento / desmembramento ----------
// Desktop: BAIXAR_RECEBER.pas / BAIXAR_PAGAR.pas (btnBaixarClick, "if AGRUP > 0"), u_consultaReceber.pas
// (popEstornarBaixaClick) e PAGAR.pas (estorno). Originadores: os títulos que foram agrupados/desmembrados
// (AGRUP_DESTINO = grupo); o título gerado tem AGRUP_ORIGEM = grupo. `tipo` 'R' (padrão) ou 'P'.

const COLUNAS_ORIGINADOR = (tipo) => `CODIGO AS codigo, FILIAL AS filial, TRIM(DOCUMENTO) AS documento, ${tipo === 'P' ? 'FORNECEDOR' : 'CLIENTE'} AS pessoa, VALOR AS valor,
	IFNULL(VALOR_PAGO, 0) AS valor_pago, DATE_FORMAT(DATA_PGTO, '%Y-%m-%d') AS data_pagamento, IFNULL(DESCONTO, 0) AS desconto, IFNULL(JUROS, 0) AS juros,
	${tipo === 'P' ? '0' : 'IFNULL(ACRESCIMO, 0)'} AS acrescimo, IFNULL(CHAVE_MVTO, 0) AS chave_mvto, IFNULL(PARCELA, 0) AS parcela, ${tipo === 'P' ? '0' : 'VENDEDOR'} AS vendedor,
	IFNULL(AGRUP_ORIGEM, 0) AS agrup_origem, IFNULL(AGRUP_DESTINO, 0) AS agrup_destino, DATE_FORMAT(VENCIMENTO, '%Y-%m-%d') AS vencimento,
	IFNULL(PARCIAL, 'N') AS parcial, IFNULL(COD_CAIXA, 0) AS cod_caixa`;

/** Títulos originadores de um grupo (AGRUP_DESTINO = grupo), em ordem de código; `travar`: FOR UPDATE. */
async function originadores(t, grupo, { travar = false, tipo = 'R' } = {}) {
	if (!(Number(grupo) > 0)) return [];
	const linhas = await b.consultar(`SELECT ${COLUNAS_ORIGINADOR(tipo)} FROM ${tabela(tipo)} WHERE AGRUP_DESTINO = :grupo ORDER BY CODIGO ${travar ? 'FOR UPDATE' : ''}`,
		{ grupo: Number(grupo) }, t);
	return linhas.map((l) => ({ ...l, data_pagamento: b.dataValida(l.data_pagamento) }));
}

/** Próximo número de grupo (MAX(AGRUP_DESTINO) + 1, como o desktop); use dentro da trava do COD_BAIXA. */
async function proximoGrupo(t, tipo = 'R') {
	const [r] = await b.consultar(`SELECT IFNULL(MAX(AGRUP_DESTINO), 0) + 1 AS grupo FROM ${tabela(tipo)}`, {}, t);
	return Number(r && r.grupo) || 1;
}

/**
 * Regra bContinue do desktop: outro título do mesmo grupo que foi agrupado de novo (segundo agrupamento) e já está pago
 * impede gerar o título com o restante dos originadores.
 */
async function segundoAgrupamentoPago(t, grupo, exceto, tipo = 'R') {
	const [r] = await b.consultar(`SELECT COUNT(*) AS qtd FROM ${tabela(tipo)} WHERE AGRUP_ORIGEM = :grupo AND AGRUP_DESTINO > 0 AND CODIGO <> :exceto
		AND IFNULL(VALOR_PAGO, 0) > 0`, { grupo: Number(grupo), exceto: Number(exceto) || 0 }, t);
	return Number(r && r.qtd) > 0;
}

/** Muda o grupo do título gerado (AGRUP_ORIGEM). */
async function mudarAgrupOrigem(t, codigo, grupo, tipo = 'R') {
	return b.executar(`UPDATE ${tabela(tipo)} SET AGRUP_ORIGEM = :grupo WHERE CODIGO = :codigo`, { grupo: Number(grupo), codigo: Number(codigo) }, t);
}

/** Baixa proporcional de um originador (VALOR, VALOR_PAGO, DESCONTO e JUROS da parte; PARCIAL = 'S'; vai para o grupo novo). */
async function baixarOriginador(t, codigo, { valor, valorPago, desconto, juros, data, grupo, idInterna, valorOriginal }) {
	const linhas = await b.executar(`UPDATE ${b.FIN()}.ct_receb SET VALOR = :valor, VALOR_PAGO = :pago, DATA_PGTO = :data, PROVISAO = 'N', DESCONTO = :desconto, JUROS = :juros,
		ACRESCIMO = 0, PARCIAL = 'S', AGRUP_DESTINO = :grupo, ID_INTERNA = :interna, VALOR_ORIGINAL = :original WHERE CODIGO = :codigo`, {
		valor: b.r2(valor), pago: b.r2(valorPago), data, desconto: b.r2(desconto), juros: b.r2(juros), grupo: Number(grupo), interna: Number(idInterna) || 0,
		original: b.r2(valorOriginal), codigo: Number(codigo),
	}, t);
	await projuris().marcar(t, { codigos: [codigo], evento: 'baixa' });
	return linhas;
}

/** Título com o restante de um originador (Insert do desktop): em aberto, no grupo antigo, vencimento informado. */
async function inserirRestanteOriginador(t, codigo, { valor, vencimento, grupo, idInterna }) {
	return b.inserir(`INSERT INTO ${b.FIN()}.ct_receb (FILIAL, DOCUMENTO, CLIENTE, VALOR, VENCIMENTO, TIPO_EQUIFAX, HISTORICO, CENTRO_CUSTO, SERIE, DEPART,
			VALOR_PAGO, DATA_PGTO, TIPO_RECEBIMENTO, IMPRESSO, EM_REMESSA, PARCIAL, VENDEDOR, DATA_LANCAMENTO, DESCONTO, JUROS, ACRESCIMO, CHAVE_MVTO,
			PARCELA, NUM_BLOQUETO, CONTA_DESCONTO, DATA_DESCONTO, SITUACAO, INADIMPLENCIA, CARTORIO, CAUCAO, COMPETENCIA, OBS_PERDIDO, AGRUP_ORIGEM,
			AGRUP_DESTINO, BOX, ID_INTERNA, PARCELA_ID)
		SELECT FILIAL, DOCUMENTO, CLIENTE, :valor, :vencimento, TIPO_EQUIFAX, HISTORICO, CENTRO_CUSTO, SERIE, DEPART,
			0, '0000-00-00', TIPO_RECEBIMENTO, 'N', 'N', 'N', VENDEDOR, DATA_LANCAMENTO, 0, 0, 0, CHAVE_MVTO,
			PARCELA, '', 0, '0000-00-00', '', 0, 0, 0, COMPETENCIA, '', 0,
			:grupo, BOX, :interna, NULLIF(PARCELA_ID, 0)
		FROM ${b.FIN()}.ct_receb WHERE CODIGO = :codigo`, { valor: b.r2(valor), vencimento, grupo: Number(grupo), interna: Number(idInterna) || 0, codigo: Number(codigo) }, t); // baixas-somente-leitura: título novo em aberto (VALOR_PAGO 0)
}

/**
 * Liga os originadores do grupo aos mesmos lançamentos, cheques, cartões e créditos da baixa do título gerado (como o
 * desktop, que grava os vínculos também nos originadores, com o mesmo COD_BAIXA).
 */
async function vincularOriginadores(t, { titulo, grupo, codBaixa, tipo = 'R' }) {
	const p = { titulo: Number(titulo), grupo: Number(grupo), cod: Number(codBaixa) || 0, tipo };
	const orig = `JOIN ${tabela(tipo)} O ON O.AGRUP_DESTINO = :grupo AND O.CODIGO <> :titulo`;
	await b.executar(`INSERT INTO ${b.FIN()}.caixas_mvtos (CT_PAGAR_RECEB, MVTO_CAIXA, PAGAR_RECEB, COD_BAIXA)
		SELECT O.CODIGO, X.MVTO_CAIXA, :tipo, X.COD_BAIXA FROM ${b.FIN()}.caixas_mvtos X ${orig} WHERE X.PAGAR_RECEB = :tipo AND X.CT_PAGAR_RECEB = :titulo AND X.COD_BAIXA = :cod`, p, t);
	await b.executar(`INSERT INTO ${b.FIN()}.contas_mvtos (CT_PAGAR_RECEB, MVTO_CONTA, PAGAR_RECEB, COD_BAIXA)
		SELECT O.CODIGO, X.MVTO_CONTA, :tipo, X.COD_BAIXA FROM ${b.FIN()}.contas_mvtos X ${orig} WHERE X.PAGAR_RECEB = :tipo AND X.CT_PAGAR_RECEB = :titulo AND X.COD_BAIXA = :cod`, p, t);
	await b.executar(`INSERT INTO ${b.FIN()}.contas_cheques (CT_PAGAR_RECEB, CHEQ_EMIT_RECEB, PAGAR_RECEB, EMIT_RECEB, COD_BAIXA)
		SELECT O.CODIGO, X.CHEQ_EMIT_RECEB, :tipo, X.EMIT_RECEB, X.COD_BAIXA FROM ${b.FIN()}.contas_cheques X ${orig} WHERE X.PAGAR_RECEB = :tipo AND X.CT_PAGAR_RECEB = :titulo AND X.COD_BAIXA = :cod`, p, t);
	await b.executar(`INSERT INTO ${b.FIN()}.contas_cred (CT_PAGAR_RECEB, CREDITO, PAGAR_RECEB, COD_BAIXA)
		SELECT O.CODIGO, X.CREDITO, :tipo, X.COD_BAIXA FROM ${b.FIN()}.contas_cred X ${orig} WHERE X.PAGAR_RECEB = :tipo AND X.CT_PAGAR_RECEB = :titulo AND X.COD_BAIXA = :cod`, p, t);
	await b.executar(`INSERT INTO ${b.FIN()}.caixas_cred (CT_PAGAR_RECEB, CREDITO, PAGAR_RECEB, COD_BAIXA)
		SELECT O.CODIGO, X.CREDITO, :tipo, X.COD_BAIXA FROM ${b.FIN()}.caixas_cred X ${orig} WHERE X.PAGAR_RECEB = :tipo AND X.CT_PAGAR_RECEB = :titulo AND X.COD_BAIXA = :cod`, p, t);
	if (tipo !== 'R') return;
	await b.executar(`INSERT INTO ${b.FIN()}.contas_cartoes (CT_RECEB, CARTAO)
		SELECT O.CODIGO, X.CARTAO FROM ${b.FIN()}.contas_cartoes X ${orig} WHERE X.CT_RECEB = :titulo`, p, t);
}

/**
 * Baixa proporcional de um originador a pagar (BAIXAR_PAGAR.pas, "Baixo a conta a pagar"): VALOR, VALOR_PAGO, DESCONTO e
 * JUROS da parte, PROVISAO = 'N', PARCIAL = 'S' e o grupo novo. O originador já agrupado tem a aprovação por alçada
 * cancelada ("X"): o gatilho de ct_pagar não recusa a baixa dele.
 */
async function baixarOriginadorPagar(t, codigo, { valor, valorPago, desconto, juros, data, grupo, idInterna = 0 }) {
	return b.executar(`UPDATE ${b.FIN()}.ct_pagar SET VALOR = :valor, VALOR_PAGO = :pago, DATA_PGTO = :data, PROVISAO = 'N', DESCONTO = :desconto, JUROS = :juros,
		PARCIAL = 'S', AGRUP_DESTINO = :grupo, ID_INTERNA = :interna WHERE CODIGO = :codigo`, {
		valor: b.r2(valor), pago: b.r2(valorPago), data, desconto: b.r2(desconto), juros: b.r2(juros), grupo: Number(grupo), interna: Number(idInterna) || 0,
		codigo: Number(codigo),
	}, t);
}

/**
 * Título a pagar com o restante de um originador (Insert do BAIXAR_PAGAR.pas): em aberto, no grupo antigo (AGRUP_DESTINO),
 * com o vencimento informado. Fica fora da alçada (o gatilho só abre aprovação para título sem agrupamento).
 */
async function inserirRestanteOriginadorPagar(t, codigo, { valor, vencimento, grupo, idInterna = 0 }) {
	return b.inserir(`INSERT INTO ${b.FIN()}.ct_pagar (FILIAL, DOCUMENTO, FORNECEDOR, VALOR, VENCIMENTO, HISTORICO, CENTRO_CUSTO, SERIE, DEPART,
			VALOR_PAGO, DATA_PGTO, PARCIAL, PERC_MULTA, PERC_JUROS, DATA_LANCAMENTO, DESCONTO, JUROS, CHAVE_MVTO, PARCELA, ACEITE, TIPO_PAGAMENTO,
			COMPETENCIA, IMPRESSO, AGRUP_ORIGEM, INADIMPLENCIA, COMPRADOR, AGRUP_DESTINO, ID_INTERNA, ID_PROJETO, ID_ATIVIDADE, RETRABALHO_ID)
		SELECT FILIAL, DOCUMENTO, FORNECEDOR, :valor, :vencimento, HISTORICO, CENTRO_CUSTO, SERIE, DEPART,
			0, '0000-00-00', 'N', 0, 0, DATA_LANCAMENTO, 0, 0, CHAVE_MVTO, PARCELA, ' ', TIPO_PAGAMENTO,
			COMPETENCIA, 'N', 0, 0, COMPRADOR, :grupo, :interna, ID_PROJETO, ID_ATIVIDADE, RETRABALHO_ID
		FROM ${b.FIN()}.ct_pagar WHERE CODIGO = :codigo`, { valor: b.r2(valor), vencimento, grupo: Number(grupo), interna: Number(idInterna) || 0, codigo: Number(codigo) }, t); // baixas-somente-leitura: título novo em aberto (VALOR_PAGO 0)
}

/** Estorno (PAGAR.pas): os originadores do grupo voltam a ficar em aberto e continuam no grupo do título gerado. */
async function limparOriginadoresPagar(t, grupo) {
	if (!(Number(grupo) > 0)) return 0;
	return b.executar(`UPDATE ${b.FIN()}.ct_pagar SET VALOR_PAGO = 0, DATA_PGTO = '0000-00-00', DESCONTO = 0, JUROS = 0, COD_CAIXA = 0
		WHERE AGRUP_DESTINO = :grupo`, { grupo: Number(grupo) }, t);
}

/** Tira dos originadores do grupo os vínculos da baixa do título gerado (mesmo COD_BAIXA), antes de excluir os lançamentos. */
async function desvincularOriginadores(t, { tipo, grupo, codBaixas = [] }) {
	const cods = [...new Set(codBaixas.map(Number).filter((n) => n > 0))];
	if (!(Number(grupo) > 0) || !cods.length) return;
	const p = { grupo: Number(grupo), tipo, cods };
	for (const tab of ['caixas_mvtos', 'contas_mvtos', 'contas_cred', 'caixas_cred', 'contas_cheques']) {
		await b.executar(`DELETE X FROM ${b.FIN()}.${tab} X JOIN ${tabela(tipo)} O ON O.CODIGO = X.CT_PAGAR_RECEB AND O.AGRUP_DESTINO = :grupo
			WHERE X.PAGAR_RECEB = :tipo AND X.COD_BAIXA IN (:cods)`, p, t);
	}
}

/**
 * Estorno da baixa de títulos a receber como o desktop: zera valor pago, data, desconto, juros e caixa e volta o VALOR
 * de antes da atualização por índice (VALOR_SEM_ATUALIZACAO), apagando o cálculo gravado. Com `grupo`, faz o mesmo nos originadores do grupo
 * (eles continuam no grupo do título gerado, como no desktop).
 */
async function limparBaixaReceber(t, { codigos = [], grupo = 0 }) {
	const sets = `VALOR_PAGO = 0, DATA_PGTO = '0000-00-00', DESCONTO = 0, JUROS = 0, COD_CAIXA = 0, VALOR = COALESCE(VALOR_SEM_ATUALIZACAO, VALOR), VALOR_SEM_ATUALIZACAO = NULL`;
	const lista = [...new Set(codigos.map(Number).filter((n) => n > 0))];
	if (lista.length) await b.executar(`UPDATE ${b.FIN()}.ct_receb SET ${sets} WHERE CODIGO IN (:lista)`, { lista }, t);
	await require('../indice_titulo').apagar(t, lista);
	if (Number(grupo) > 0) await b.executar(`UPDATE ${b.FIN()}.ct_receb SET ${sets} WHERE AGRUP_DESTINO = :grupo`, { grupo: Number(grupo) }, t);
	await projuris().marcar(t, { codigos: lista, grupo: Number(grupo) || 0, evento: 'estorno' });
}

module.exports = {
	originadores, proximoGrupo, segundoAgrupamentoPago, mudarAgrupOrigem, baixarOriginador, inserirRestanteOriginador, vincularOriginadores, limparBaixaReceber,
	baixarOriginadorPagar, inserirRestanteOriginadorPagar, limparOriginadoresPagar, desvincularOriginadores,
	inserirReceber, dividirParcial, juntarParcial,
	TABELA, ler, baixado, gravarBaixa, limparBaixa, soltarDoCaixa, vincularConta, vincularCaixa, vinculosConta, vinculosCaixa,
	outrosUsos, desvincularConta, desvincularCaixa, excluirPagarGerado, inserirPagar, restaurarAjustes, excluirReceberGerado,
};
