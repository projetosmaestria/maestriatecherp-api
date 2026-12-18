const baixa = require('./baixa');

const b = baixa.banco;

/*
 * Financeiro > Pagamentos > Transação com recebimentos (encontro de contas): o TFRM_ConsultaTransacaoContaPagarComContaReceber
 * e o TFRM_CadastroTransacaoPagamentoComRecebimento do SAX desktop (FINANCEIRO/forms_consulta e forms_cadastro,
 * dm u_dm_transacao_pagamento_recebimento). Uma transação junta títulos a receber de um cliente e títulos a pagar de um
 * fornecedor (normalmente a mesma pessoa) e, ao ser efetuada, um lado baixa o outro até o menor dos dois totais.
 *
 * Tabelas (banco financeiro): transacao_pgto (cabeçalho; efetuada = CODIGO_BAIXA_CONTA ou CODIGO_BAIXA_CAIXA gravado),
 * recebimento_transacao_pgto e pagamento_transacao_pgto (vínculos com ct_receb / ct_pagar).
 * A baixa e o estorno dos títulos ficam no serviço único de baixa (baixa/transacao_titulos.js); aqui ficam a consulta, o
 * cadastro e a orquestração (mesma transação de banco e trava do COD_BAIXA).
 *
 * `filiais`: null (todas) ou a lista de empresas liberadas ao usuário; uma transação com título de outra empresa fica
 * fora da listagem e não pode ser aberta.
 */

const T = () => `${b.FIN()}.transacao_pgto`;
const VR = () => `${b.FIN()}.recebimento_transacao_pgto`;
const VP = () => `${b.FIN()}.pagamento_transacao_pgto`;
const MAX_TITULOS = 300;
const MAX_LIMITE = 500;
const DATA_VAZIA = (col) => `(${col} IS NULL OR ${col} <= '1899-12-31')`;

/** Erro de regra com status HTTP (o controller devolve a mensagem). */
class ErroTransacao extends Error {
	constructor(status, message, detalhes) {
		super(message);
		this.status = status;
		this.detalhes = detalhes;
	}
}

const LADO = {
	R: {
		tabela: () => `${b.FIN()}.ct_receb`, vinculo: VR, coluna: 'RECEBIMENTO_ID', pessoa: 'CLIENTE',
		nome: () => `(SELECT TRIM(P.NOME) FROM ${b.PUB()}.cad_clie P WHERE P.CODIGO = C.CLIENTE)`,
		devido: 'ROUND(C.VALOR - IFNULL(C.DESCONTO, 0) + IFNULL(C.JUROS, 0) + IFNULL(C.VALOR_MULTA, 0) + IFNULL(C.ACRESCIMO, 0), 2)',
		// Como o desktop (getContasReceberDoCliente): não pago e fora de inadimplência, caução e cartório; e não agrupado
		aberto: `IFNULL(C.VALOR_PAGO, 0) = 0 AND ${DATA_VAZIA('C.DATA_PGTO')} AND ${DATA_VAZIA('C.INADIMPLENCIA')} AND ${DATA_VAZIA('C.CAUCAO')}
			AND ${DATA_VAZIA('C.CARTORIO')} AND IFNULL(C.AGRUP_DESTINO, 0) = 0`,
	},
	P: {
		tabela: () => `${b.FIN()}.ct_pagar`, vinculo: VP, coluna: 'PAGAMENTO_ID', pessoa: 'FORNECEDOR',
		nome: () => `(SELECT TRIM(P.RAZAO_SOCIAL) FROM ${b.PUB()}.cad_forn P WHERE P.CODIGO = C.FORNECEDOR)`,
		devido: 'ROUND(C.VALOR - IFNULL(C.DESCONTO, 0) + IFNULL(C.JUROS, 0) + IFNULL(C.VALOR_MULTA, 0), 2)',
		// Como o desktop (getContasPagarDoFornecedor): não pago, desconto diferente do valor, fora de inadimplência; e não agrupado
		aberto: `IFNULL(C.VALOR_PAGO, 0) = 0 AND IFNULL(C.DESCONTO, 0) <> C.VALOR AND ${DATA_VAZIA('C.DATA_PGTO')} AND ${DATA_VAZIA('C.INADIMPLENCIA')}
			AND IFNULL(C.AGRUP_DESTINO, 0) = 0`,
	},
};

const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? Number(String(v).trim()) : 0);
const listaFiliais = (filiais) => (filiais === null || filiais === undefined ? null : filiais.map(Number).filter(Number.isInteger));

/** Condição " AND NOT EXISTS ..." que tira transações com título fora das empresas liberadas (A = transacao_pgto). */
function condicaoFiliais(filiais, repl) {
	const lista = listaFiliais(filiais);
	if (lista === null) return '';
	repl.filiais = lista.length ? lista : [-1];
	return ['R', 'P'].map((tipo) => ` AND NOT EXISTS (SELECT 1 FROM ${LADO[tipo].vinculo()} X JOIN ${LADO[tipo].tabela()} C ON C.CODIGO = X.${LADO[tipo].coluna}
		WHERE X.TRANSACAO_PGTO_ID = A.ID AND C.FILIAL NOT IN (:filiais))`).join('');
}

const somaLado = (tipo) => `(SELECT IFNULL(SUM(${LADO[tipo].devido}), 0) FROM ${LADO[tipo].vinculo()} X JOIN ${LADO[tipo].tabela()} C ON C.CODIGO = X.${LADO[tipo].coluna} WHERE X.TRANSACAO_PGTO_ID = A.ID)`;
const contaLado = (tipo) => `(SELECT COUNT(*) FROM ${LADO[tipo].vinculo()} X WHERE X.TRANSACAO_PGTO_ID = A.ID)`;
const EFETUADA = '(IFNULL(A.CODIGO_BAIXA_CONTA, 0) <> 0 OR IFNULL(A.CODIGO_BAIXA_CAIXA, 0) <> 0)';

const COLUNAS = () => `A.ID AS id, TRIM(A.DESCRICAO) AS descricao, DATE_FORMAT(A.DATA_CADASTRO, '%Y-%m-%d') AS data_cadastro,
	DATE_FORMAT(A.DATA_BAIXA, '%Y-%m-%d') AS data_baixa, IFNULL(A.CLIENTE_ID, 0) AS cliente, TRIM(CL.NOME) AS cliente_nome,
	IFNULL(A.FORNECEDOR_ID, 0) AS fornecedor, TRIM(FO.RAZAO_SOCIAL) AS fornecedor_nome,
	IFNULL(A.CODIGO_BAIXA_CONTA, 0) AS cod_baixa_conta, IFNULL(A.CODIGO_BAIXA_CAIXA, 0) AS cod_baixa_caixa,
	IFNULL(A.CONTA_RECEBER_GERADO_ID, 0) AS receber_gerado, IFNULL(A.CONTA_PAGAR_GERADO_ID, 0) AS pagar_gerado,
	${somaLado('R')} AS total_receber, ${somaLado('P')} AS total_pagar, ${contaLado('R')} AS qtd_receber, ${contaLado('P')} AS qtd_pagar`;
const FROM = () => `FROM ${T()} A LEFT JOIN ${b.PUB()}.cad_clie CL ON CL.CODIGO = A.CLIENTE_ID LEFT JOIN ${b.PUB()}.cad_forn FO ON FO.CODIGO = A.FORNECEDOR_ID`;

/** Linha do banco → transação da API (situação e diferença calculadas). */
function montar(l) {
	const efetuada = Number(l.cod_baixa_conta) > 0 || Number(l.cod_baixa_caixa) > 0;
	const totalReceber = b.r2(l.total_receber);
	const totalPagar = b.r2(l.total_pagar);
	return {
		id: Number(l.id), descricao: l.descricao || '', data_cadastro: b.dataValida(l.data_cadastro) || '', data_baixa: b.dataValida(l.data_baixa) || '',
		cliente: { codigo: Number(l.cliente) || 0, nome: l.cliente_nome || '' }, fornecedor: { codigo: Number(l.fornecedor) || 0, nome: l.fornecedor_nome || '' },
		situacao: efetuada ? 'EFETUADA' : 'PENDENTE',
		destino: Number(l.cod_baixa_caixa) > 0 ? 'CAIXA' : Number(l.cod_baixa_conta) > 0 ? 'CONTA' : '',
		cod_baixa: Number(l.cod_baixa_caixa) || Number(l.cod_baixa_conta) || 0,
		receber_gerado: Number(l.receber_gerado) || 0, pagar_gerado: Number(l.pagar_gerado) || 0,
		total_receber: totalReceber, total_pagar: totalPagar, diferenca: b.r2(totalReceber - totalPagar),
		qtd_receber: Number(l.qtd_receber) || 0, qtd_pagar: Number(l.qtd_pagar) || 0,
	};
}

const ORDENS = {
	id: 'A.ID', descricao: 'A.DESCRICAO', data_cadastro: 'A.DATA_CADASTRO', data_baixa: 'A.DATA_BAIXA', cliente: 'CL.NOME', fornecedor: 'FO.RAZAO_SOCIAL',
	total_receber: 'total_receber', total_pagar: 'total_pagar', situacao: EFETUADA,
};
const SITUACOES = ['TODAS', 'PENDENTES', 'EFETUADAS'];
const TIPOS_DATA = { CADASTRO: 'A.DATA_CADASTRO', BAIXA: 'A.DATA_BAIXA' };

/**
 * Filtros da listagem (regra pura): situacao (TODAS | PENDENTES | EFETUADAS), tipo_data (CADASTRO | BAIXA) com
 * data_inicial/data_final, cliente, fornecedor e texto (código ou parte da descrição). Devolve { where, repl } ou lança 422.
 */
function filtrosDaListagem(q = {}) {
	const where = [];
	const repl = {};
	const situacao = String(q.situacao || 'TODAS').toUpperCase();
	if (!SITUACOES.includes(situacao)) throw new ErroTransacao(422, 'Situação inválida: use TODAS, PENDENTES ou EFETUADAS.');
	if (situacao === 'PENDENTES') where.push(`NOT ${EFETUADA}`);
	if (situacao === 'EFETUADAS') where.push(EFETUADA);
	const tipoData = String(q.tipo_data || 'CADASTRO').toUpperCase();
	if (!TIPOS_DATA[tipoData]) throw new ErroTransacao(422, 'Tipo de data inválido: use CADASTRO ou BAIXA.');
	const ini = q.data_inicial ? b.dataValida(q.data_inicial) : '';
	const fim = q.data_final ? b.dataValida(q.data_final) : '';
	if ((q.data_inicial && !ini) || (q.data_final && !fim)) throw new ErroTransacao(422, 'Informe datas válidas no período.');
	if (ini && fim && ini > fim) throw new ErroTransacao(422, 'A data inicial é maior que a final.');
	if (ini) { where.push(`${TIPOS_DATA[tipoData]} >= :ini`); repl.ini = ini; }
	if (fim) { where.push(`${TIPOS_DATA[tipoData]} <= :fim`); repl.fim = fim; }
	if (inteiro(q.cliente)) { where.push('A.CLIENTE_ID = :cliente'); repl.cliente = inteiro(q.cliente); }
	if (inteiro(q.fornecedor)) { where.push('A.FORNECEDOR_ID = :fornecedor'); repl.fornecedor = inteiro(q.fornecedor); }
	const texto = String(q.texto || '').trim().slice(0, 100);
	if (texto) {
		where.push(inteiro(texto) ? '(A.ID = :id OR A.DESCRICAO LIKE :texto)' : 'A.DESCRICAO LIKE :texto');
		repl.id = inteiro(texto);
		repl.texto = `%${texto.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
	}
	return { where, repl };
}

/** Listagem paginada: { data, total }. ordem = chave de ORDENS, direcao = asc | desc. */
async function listar(q = {}, { filiais = null } = {}) {
	const { where, repl } = filtrosDaListagem(q);
	const sqlWhere = `WHERE 1 = 1 ${where.map((w) => `AND ${w}`).join(' ')}${condicaoFiliais(filiais, repl)}`;
	const ordem = ORDENS[q.ordem] || 'A.ID';
	const direcao = String(q.direcao || 'desc').toLowerCase() === 'asc' ? 'ASC' : 'DESC';
	const limite = Math.min(Math.max(inteiro(q.limit) || 50, 1), MAX_LIMITE);
	const inicio = inteiro(q.offset);
	const [linhas, [{ total }]] = await Promise.all([
		b.consultar(`SELECT ${COLUNAS()} ${FROM()} ${sqlWhere} ORDER BY ${ordem} ${direcao}, A.ID DESC LIMIT ${inicio}, ${limite}`, repl),
		b.consultar(`SELECT COUNT(*) AS total ${FROM()} ${sqlWhere}`, repl),
	]);
	return { data: linhas.map(montar), total: Number(total) || 0 };
}

/** Cabeçalho de uma transação (null se não existe ou está fora das empresas liberadas); `travar`: FOR UPDATE. */
async function cabecalho(t, id, { filiais = null, travar = false } = {}) {
	const repl = { id: inteiro(id) };
	// Trava só a linha do cabeçalho (o SELECT completo leria com FOR UPDATE também clientes, fornecedores e títulos)
	if (travar) await b.consultar(`SELECT ID FROM ${T()} WHERE ID = :id FOR UPDATE`, repl, t);
	const [l] = await b.consultar(`SELECT ${COLUNAS()} ${FROM()} WHERE A.ID = :id${condicaoFiliais(filiais, repl)}`, repl, t);
	return l ? montar(l) : null;
}

/** Títulos de um lado ligados à transação, com o que a tela mostra. */
async function titulosDaTransacao(t, tipo, id) {
	const L = LADO[tipo];
	const linhas = await b.consultar(`SELECT C.CODIGO AS codigo, C.FILIAL AS filial, TRIM(C.DOCUMENTO) AS documento, ${L.devido} AS valor,
		DATE_FORMAT(C.VENCIMENTO, '%Y-%m-%d') AS vencimento, DATE_FORMAT(C.DATA_PGTO, '%Y-%m-%d') AS data_pagamento, IFNULL(C.VALOR_PAGO, 0) AS valor_pago,
		IFNULL(C.PARCIAL, 'N') AS parcial, ${L.nome()} AS nome
		FROM ${L.vinculo()} X JOIN ${L.tabela()} C ON C.CODIGO = X.${L.coluna} WHERE X.TRANSACAO_PGTO_ID = :id ORDER BY C.VENCIMENTO, C.CODIGO`, { id: inteiro(id) }, t);
	return linhas.map((x) => ({
		codigo: Number(x.codigo), filial: Number(x.filial) || 0, documento: x.documento || '', valor: b.r2(x.valor), vencimento: b.dataValida(x.vencimento) || '',
		data_pagamento: b.dataValida(x.data_pagamento) || '', valor_pago: b.r2(x.valor_pago), parcial: x.parcial === 'S' ? 'S' : 'N', nome: x.nome || '',
	}));
}

/** Transação com os títulos dos dois lados (null quando não existe ou está fora das empresas liberadas). */
async function detalhe(id, { filiais = null } = {}) {
	const cab = await cabecalho(null, id, { filiais });
	if (!cab) return null;
	const [receber, pagar] = await Promise.all([titulosDaTransacao(null, 'R', cab.id), titulosDaTransacao(null, 'P', cab.id)]);
	return { ...cab, receber, pagar };
}

/**
 * Títulos em aberto de um cliente (R) ou fornecedor (P) que podem entrar na transação: os do desktop, menos os que já
 * estão em outra transação; com `transacao`, os já ligados a ela vêm marcados (selecionado) mesmo fora da regra.
 * Em ordem de vencimento. Até MAX_TITULOS (mais = true acima disso).
 */
async function titulosEmAberto(tipo, { pessoa, transacao = 0, filiais = null } = {}) {
	const L = LADO[tipo];
	if (!L) throw new ErroTransacao(422, 'Tipo inválido: use R (a receber) ou P (a pagar).');
	if (!inteiro(pessoa)) throw new ErroTransacao(422, `Informe o ${tipo === 'R' ? 'cliente' : 'fornecedor'}.`);
	const repl = { pessoa: inteiro(pessoa), transacao: inteiro(transacao) };
	const lista = listaFiliais(filiais);
	let condFilial = '';
	if (lista !== null) { repl.filiais = lista.length ? lista : [-1]; condFilial = ' AND C.FILIAL IN (:filiais)'; }
	const linhas = await b.consultar(`SELECT C.CODIGO AS codigo, C.FILIAL AS filial, TRIM(C.DOCUMENTO) AS documento, ${L.devido} AS valor,
		DATE_FORMAT(C.DATA_LANCAMENTO, '%Y-%m-%d') AS lancamento, DATE_FORMAT(C.VENCIMENTO, '%Y-%m-%d') AS vencimento,
		IF(EXISTS (SELECT 1 FROM ${L.vinculo()} X WHERE X.${L.coluna} = C.CODIGO AND X.TRANSACAO_PGTO_ID = :transacao), 'S', 'N') AS selecionado
		FROM ${L.tabela()} C
		WHERE C.${L.pessoa} = :pessoa${condFilial}
		  AND ((${L.aberto}
		        AND NOT EXISTS (SELECT 1 FROM ${L.vinculo()} X WHERE X.${L.coluna} = C.CODIGO AND X.TRANSACAO_PGTO_ID <> :transacao))
		       OR EXISTS (SELECT 1 FROM ${L.vinculo()} X WHERE X.${L.coluna} = C.CODIGO AND X.TRANSACAO_PGTO_ID = :transacao))
		ORDER BY C.VENCIMENTO, C.CODIGO LIMIT ${MAX_TITULOS + 1}`, repl);
	return {
		data: linhas.slice(0, MAX_TITULOS).map((x) => ({
			codigo: Number(x.codigo), filial: Number(x.filial) || 0, documento: x.documento || '', valor: b.r2(x.valor),
			lancamento: b.dataValida(x.lancamento) || '', vencimento: b.dataValida(x.vencimento) || '', selecionado: x.selecionado === 'S' ? 'S' : 'N',
		})),
		mais: linhas.length > MAX_TITULOS,
	};
}

/** Códigos únicos e positivos de uma lista. */
const codigos = (v) => [...new Set((Array.isArray(v) ? v : []).map(inteiro).filter((c) => c > 0))];

/**
 * Confere o corpo do cadastro (regra pura). Devolve { descricao, data_baixa, cliente, fornecedor, receber, pagar } ou
 * lança 422 com a lista de problemas (como o Gravar do desktop: descrição, cliente, fornecedor e pelo menos um título de cada lado).
 */
function validarCadastro(d = {}) {
	const erros = [];
	const descricao = String(d.descricao || '').trim();
	if (!descricao) erros.push('Informe a descrição.');
	else if (descricao.length > 200) erros.push('A descrição tem no máximo 200 caracteres.');
	const dataBaixa = b.dataValida(d.data_baixa);
	if (!dataBaixa) erros.push('Informe a data da baixa.');
	const cliente = inteiro(d.cliente);
	const fornecedor = inteiro(d.fornecedor);
	if (!cliente) erros.push('Informe o cliente.');
	if (!fornecedor) erros.push('Informe o fornecedor.');
	const receber = codigos(d.receber);
	const pagar = codigos(d.pagar);
	if (!receber.length) erros.push('Selecione pelo menos um título a receber.');
	if (!pagar.length) erros.push('Selecione pelo menos um título a pagar.');
	if (receber.length > MAX_TITULOS || pagar.length > MAX_TITULOS) erros.push(`Selecione no máximo ${MAX_TITULOS} títulos de cada lado.`);
	if (erros.length) throw new ErroTransacao(422, erros.join(' '), erros);
	return { descricao, data_baixa: dataBaixa, cliente, fornecedor, receber, pagar };
}

/** Confere, na transação, que cada título pode entrar (existe, é da pessoa, está em aberto ou já é desta transação). */
async function conferirTitulos(t, tipo, lista, { pessoa, transacao, filiais }) {
	const L = LADO[tipo];
	const nome = tipo === 'R' ? 'título a receber' : 'título a pagar';
	const linhas = await b.consultar(`SELECT C.CODIGO AS codigo, C.${L.pessoa} AS pessoa, C.FILIAL AS filial, TRIM(C.DOCUMENTO) AS documento,
		IF(${L.aberto}, 'S', 'N') AS aberto,
		(SELECT MIN(X.TRANSACAO_PGTO_ID) FROM ${L.vinculo()} X WHERE X.${L.coluna} = C.CODIGO AND X.TRANSACAO_PGTO_ID <> :transacao) AS outra,
		IF(EXISTS (SELECT 1 FROM ${L.vinculo()} X WHERE X.${L.coluna} = C.CODIGO AND X.TRANSACAO_PGTO_ID = :transacao), 'S', 'N') AS desta
		FROM ${L.tabela()} C WHERE C.CODIGO IN (:lista) FOR UPDATE`, { lista, transacao: inteiro(transacao) }, t);
	const porCodigo = new Map(linhas.map((l) => [Number(l.codigo), l]));
	const filiaisOk = listaFiliais(filiais);
	const erros = [];
	for (const c of lista) {
		const l = porCodigo.get(c);
		const ident = `O ${nome} ${c}${l && l.documento ? ` (doc. ${l.documento})` : ''}`;
		if (!l || (filiaisOk !== null && !filiaisOk.includes(Number(l.filial)))) erros.push(`${ident} não foi encontrado.`);
		else if (Number(l.pessoa) !== pessoa) erros.push(`${ident} não é do ${tipo === 'R' ? 'cliente' : 'fornecedor'} informado.`);
		else if (l.outra) erros.push(`${ident} já está na transação ${l.outra}.`);
		else if (l.aberto !== 'S' && l.desta !== 'S') erros.push(`${ident} não está em aberto.`);
	}
	if (erros.length) throw new ErroTransacao(422, erros.join(' '), erros);
}

async function existePessoa(t, tipo, codigo) {
	const [l] = await b.consultar(`SELECT CODIGO FROM ${b.PUB()}.${tipo === 'R' ? 'cad_clie' : 'cad_forn'} WHERE CODIGO = :codigo`, { codigo }, t);
	return !!l;
}

/** Regrava os vínculos de um lado (o desktop apagava e inseria de novo, cdsRegistroAfterPost). */
async function gravarVinculos(t, tipo, id, lista) {
	const L = LADO[tipo];
	await b.executar(`DELETE FROM ${L.vinculo()} WHERE TRANSACAO_PGTO_ID = :id`, { id }, t);
	for (const c of lista) await b.inserir(`INSERT INTO ${L.vinculo()} (TRANSACAO_PGTO_ID, ${L.coluna}) VALUES (:id, :c)`, { id, c }, t);
}

/**
 * Inclui (sem id) ou altera uma transação pendente. Devolve { id, antes, depois } (antes = null na inclusão).
 * 404 se não existe/fora das empresas; 409 se já foi efetuada; 422 com a lista de problemas.
 */
async function gravar(corpo, { id = 0, filiais = null } = {}) {
	const d = validarCadastro(corpo);
	return b.emTransacao(null, async (t) => {
		let antes = null;
		if (inteiro(id)) {
			antes = await cabecalho(t, id, { filiais, travar: true });
			if (!antes) throw new ErroTransacao(404, 'Transação não encontrada.');
			if (antes.situacao === 'EFETUADA') throw new ErroTransacao(409, 'Esta transação já foi efetuada: estorne-a antes de alterar.');
		}
		const problemas = [];
		if (!(await existePessoa(t, 'R', d.cliente))) problemas.push(`Cliente ${d.cliente} não encontrado.`);
		if (!(await existePessoa(t, 'P', d.fornecedor))) problemas.push(`Fornecedor ${d.fornecedor} não encontrado.`);
		if (problemas.length) throw new ErroTransacao(422, problemas.join(' '), problemas);
		await conferirTitulos(t, 'R', d.receber, { pessoa: d.cliente, transacao: inteiro(id), filiais });
		await conferirTitulos(t, 'P', d.pagar, { pessoa: d.fornecedor, transacao: inteiro(id), filiais });
		const repl = { descricao: d.descricao, data: d.data_baixa, cliente: d.cliente, fornecedor: d.fornecedor, hoje: b.agora().data };
		let codigo = inteiro(id);
		if (codigo) {
			await b.executar(`UPDATE ${T()} SET DESCRICAO = :descricao, DATA_BAIXA = :data, CLIENTE_ID = :cliente, FORNECEDOR_ID = :fornecedor WHERE ID = :id`, { ...repl, id: codigo }, t);
		} else {
			codigo = await b.inserir(`INSERT INTO ${T()} (DESCRICAO, DATA_CADASTRO, DATA_BAIXA, CLIENTE_ID, FORNECEDOR_ID) VALUES (:descricao, :hoje, :data, :cliente, :fornecedor)`, repl, t);
		}
		await gravarVinculos(t, 'R', codigo, d.receber);
		await gravarVinculos(t, 'P', codigo, d.pagar);
		const depois = await cabecalho(t, codigo);
		return { id: codigo, antes, depois };
	});
}

/** Exclui uma transação pendente (409 se efetuada: o desktop pede o estorno antes). Devolve o cabeçalho excluído. */
async function excluir(id, { filiais = null } = {}) {
	return b.emTransacao(null, async (t) => {
		const cab = await cabecalho(t, id, { filiais, travar: true });
		if (!cab) throw new ErroTransacao(404, 'Transação não encontrada.');
		if (cab.situacao === 'EFETUADA') throw new ErroTransacao(409, 'Para excluir uma transação efetuada é necessário estorná-la antes.');
		await b.executar(`DELETE FROM ${VR()} WHERE TRANSACAO_PGTO_ID = :id`, { id: cab.id }, t);
		await b.executar(`DELETE FROM ${VP()} WHERE TRANSACAO_PGTO_ID = :id`, { id: cab.id }, t);
		await b.executar(`DELETE FROM ${T()} WHERE ID = :id`, { id: cab.id }, t);
		return cab;
	});
}

/**
 * Contas em que a efetivação pode ser lançada sem caixa aberto: ativas, que não são caixa nem cartão, com a condição de
 * acesso do usuário (contas_acesso.condicaoCompleta, sobre o apelido C).
 */
async function contasDaBaixa(condicaoAcesso = '') {
	const linhas = await b.consultar(`SELECT C.CODIGO AS codigo, TRIM(C.NOME) AS nome FROM ${b.FIN()}.ct_mvto C
		WHERE IFNULL(C.ATIVA, 'S') = 'S' AND C.TIPO_CONTA NOT IN ('C', 'T') ${condicaoAcesso} ORDER BY C.NOME`);
	return linhas.map((c) => ({ codigo: Number(c.codigo), nome: c.nome || '' }));
}

/**
 * Prévia da efetivação (sem gravar): o plano da baixa (o que cada título paga, o parcial com o restante e os que ficam
 * de fora), onde a baixa entra (caixa aberto do usuário ou conta a escolher) e os títulos dos dois lados.
 */
async function previa(id, { usuario, filiais = null } = {}) {
	const d = await detalhe(id, { filiais });
	if (!d) throw new ErroTransacao(404, 'Transação não encontrada.');
	if (d.situacao === 'EFETUADA') throw new ErroTransacao(409, 'Esta transação já foi efetuada.');
	const plano = baixa.transacaoTitulos.planejar(d.receber, d.pagar);
	const sessao = await baixa.caixa.abertaDoUsuario(null, usuario);
	return {
		transacao: d, plano,
		destino: sessao ? { tipo: 'caixa', sessao: sessao.id, caixa_nome: sessao.caixa_nome } : { tipo: 'conta' },
	};
}

/**
 * Efetua a transação (trava do COD_BAIXA + uma transação de banco): baixa os títulos (baixa/transacao_titulos.js),
 * tira da transação os títulos que não entraram (ConferirUtilizacaoContas do desktop) e grava no cabeçalho o COD_BAIXA
 * (de caixa ou de conta) e o título gerado pela diferença. { usuario, conta, vencimento_restante, filiais }.
 */
async function efetuar(id, { usuario, conta = 0, vencimentoRestante = '', filiais = null } = {}) {
	return b.comTravaCodBaixa(() => b.emTransacao(null, async (t) => {
		const cab = await cabecalho(t, id, { filiais, travar: true });
		if (!cab) throw new ErroTransacao(404, 'Transação não encontrada.');
		if (cab.situacao === 'EFETUADA') throw new ErroTransacao(409, 'Esta transação já foi efetuada.');
		const [receber, pagar] = [await titulosDaTransacao(t, 'R', cab.id), await titulosDaTransacao(t, 'P', cab.id)];
		const r = await baixa.transacaoTitulos.compensar(t, {
			transacao: cab.id, receber: receber.map((x) => x.codigo), pagar: pagar.map((x) => x.codigo), cliente: cab.cliente.codigo, fornecedor: cab.fornecedor.codigo,
			data: cab.data_baixa, usuario, conta, vencimentoRestante,
		});
		for (const [tipo, lista] of Object.entries(r.fora)) {
			if (lista.length) await b.executar(`DELETE FROM ${LADO[tipo].vinculo()} WHERE TRANSACAO_PGTO_ID = :id AND ${LADO[tipo].coluna} IN (:lista)`, { id: cab.id, lista }, t);
		}
		const caixa = r.destino.tipo === 'caixa';
		await b.executar(`UPDATE ${T()} SET CODIGO_BAIXA_CAIXA = :caixa, CODIGO_BAIXA_CONTA = :conta, CONTA_RECEBER_GERADO_ID = :receber, CONTA_PAGAR_GERADO_ID = :pagar,
			SALDO_CREDITO_CLIENTE = 0, SALDO_CREDITO_FORNECEDOR = 0 WHERE ID = :id`, {
			caixa: caixa ? r.cod_baixa : null, conta: caixa ? null : r.cod_baixa,
			receber: r.gerado && r.gerado.tipo === 'R' ? r.gerado.codigo : null, pagar: r.gerado && r.gerado.tipo === 'P' ? r.gerado.codigo : null, id: cab.id,
		}, t);
		return { antes: cab, depois: await cabecalho(t, cab.id), ...r };
	}));
}

/**
 * Estorna uma transação efetuada: desfaz as baixas (baixa/transacao_titulos.js; 409 se o título gerado pela diferença
 * já foi baixado, se um lançamento está conciliado ou o caixa foi encerrado) e limpa no cabeçalho o COD_BAIXA e o
 * título gerado. A transação volta a ficar pendente, com os títulos que entraram na baixa.
 */
async function estornar(id, { filiais = null } = {}) {
	return b.comTravaCodBaixa(() => b.emTransacao(null, async (t) => {
		const cab = await cabecalho(t, id, { filiais, travar: true });
		if (!cab) throw new ErroTransacao(404, 'Transação não encontrada.');
		if (cab.situacao !== 'EFETUADA') throw new ErroTransacao(409, 'Esta transação ainda não foi efetuada.');
		const [receber, pagar] = [await titulosDaTransacao(t, 'R', cab.id), await titulosDaTransacao(t, 'P', cab.id)];
		const gerado = cab.receber_gerado ? { tipo: 'R', codigo: cab.receber_gerado } : cab.pagar_gerado ? { tipo: 'P', codigo: cab.pagar_gerado } : null;
		const r = await baixa.transacaoTitulos.desfazer(t, { receber: receber.map((x) => x.codigo), pagar: pagar.map((x) => x.codigo), gerado, estornarTitulo: baixa.estornar });
		await b.executar(`UPDATE ${T()} SET CODIGO_BAIXA_CAIXA = NULL, CODIGO_BAIXA_CONTA = NULL, CONTA_RECEBER_GERADO_ID = NULL, CONTA_PAGAR_GERADO_ID = NULL WHERE ID = :id`, { id: cab.id }, t);
		return { antes: cab, depois: await cabecalho(t, cab.id), ...r };
	}));
}

module.exports = {
	ErroTransacao, ErroBaixa: b.ErroBaixa, MAX_TITULOS, SITUACOES, TIPOS_DATA: Object.keys(TIPOS_DATA),
	filtrosDaListagem, validarCadastro, montar, listar, detalhe, titulosEmAberto, contasDaBaixa, gravar, excluir, previa, efetuar, estornar,
};
