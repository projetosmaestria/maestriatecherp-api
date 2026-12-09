const b = require('../baixa/banco');
const conta = require('../baixa/conta');
const regras = require('./regras');
const { moedaExtenso } = require('../../documentos/formatar');

/*
 * Financeiro > Movimentação > Efetuar transferência de valores (SAX desktop: FINANCEIRO/TRANSFERENCIAS.pas).
 *
 * A transferência tira o valor de uma conta movimento e põe em outra: um lançamento de saída (D) na origem e um de
 * entrada (C) no destino, com o mesmo valor, data, plano financeiro e centro de custo, e os saldos das duas contas
 * acertados (Lanca_Conta + Saldo_Conta do desktop, aqui por services/financeiro/baixa/conta.js, a rotina única de
 * lançamento em conta). Com "Conciliado", os dois lançamentos já nascem conciliados na data da transferência.
 *
 * Regras (as do desktop e as acrescentadas, marcadas com *):
 *   - contas de origem e destino diferentes, nenhuma do tipo caixa (C) — caixa usa as transferências do Resumo de caixa;
 *   - só contas liberadas ao usuário (conta_vendedor) e das empresas liberadas*; conta inativa não entra*;
 *   - plano financeiro operacional (TIPO 'O') e ativo*; centro de custo opcional, que precisa existir e estar ativo*;
 *   - valor maior que zero e data válida;
 *   - a data do lançamento é a informada* (o Lanca_Conta do desktop grava sempre a data do dia);
 *   - tudo numa transação, com as duas contas travadas na ordem do código* (sem lançamento pela metade).
 *
 *   opcoes()                                   plano padrão (parâmetro TRANSFERENCIAS) e a data de hoje
 *   buscarContas({ texto, offset, limit, condicao })   contas que podem entrar na transferência, com os saldos
 *   lerConta(codigo, { visivel })              uma conta (para mostrar os saldos ao escolher)
 *   buscarHistoricos({ texto, offset, limit }) históricos padrão (tabela historic)
 *   transferir(pedido, { visivel, transacao }) grava e devolve os lançamentos e os saldos novos
 *   recibo({ debito, credito }, { visivel })   dados do recibo de uma transferência já gravada
 */

const ErroTransferencia = b.ErroBaixa;

const COLUNAS_CONTA = `c.CODIGO AS codigo, TRIM(c.NOME) AS nome, c.FILIAL AS filial, c.TIPO_CONTA AS tipo_conta, c.ATIVA AS ativa,
	TRIM(c.BANCO) AS banco, TRIM(c.AGENCIA) AS agencia, TRIM(c.CONTA) AS numero, c.SALDO_SISTEMA AS saldo_sistema, c.SALDO_CONCILIADO AS saldo_conciliado`;
const TIPOS_CONTA = { B: 'Bancária', C: 'Caixa', F: 'Financeiro', T: 'Transição' };

function formatarConta(c) {
	if (!c) return null;
	return {
		codigo: Number(c.codigo), nome: c.nome || '', filial: Number(c.filial) || 0, tipo_conta: c.tipo_conta, tipo_nome: TIPOS_CONTA[c.tipo_conta] || '',
		ativa: c.ativa !== 'N', banco: c.banco || '', agencia: c.agencia || '', numero: c.numero || '',
		saldo_sistema: b.r2(c.saldo_sistema), saldo_conciliado: b.r2(c.saldo_conciliado),
	};
}

/** Motivo para a conta não entrar na transferência (vazio quando pode). */
function motivoInelegivel(c, papel) {
	if (c.tipo_conta === 'C') return `A conta de ${papel} (${c.codigo} - ${c.nome}) é do tipo caixa: use as transferências do Resumo de caixa.`;
	if (!c.ativa) return `A conta de ${papel} (${c.codigo} - ${c.nome}) está inativa.`;
	return '';
}

/** Filtro de texto das buscas: "12," (ou "12.") = código exato; senão, parte do nome (e de banco/agência/conta). */
function filtroTexto(texto, colunas) {
	const s = String(texto || '').trim();
	if (!s) return { sql: '', repl: {} };
	const exato = /^(\d{1,10})[",.+\-*]$/.exec(s);
	if (exato) return { sql: ` AND ${colunas[0]} = :codigo_exato`, repl: { codigo_exato: Number(exato[1]) } };
	const numero = /^\d{1,10}$/.test(s) ? ` OR ${colunas[0]} = :codigo_exato` : '';
	return { sql: ` AND (${colunas.slice(1).map((c) => `${c} LIKE :texto`).join(' OR ')}${numero})`, repl: { texto: `%${s}%`, codigo_exato: Number(s) || 0 } };
}

const paginacao = ({ offset, limit }, maximo = 100) => ({
	offset: Math.max(0, Number(offset) || 0),
	limit: Math.min(maximo, Math.max(1, Number(limit) || 30)),
});

/** Plano financeiro padrão (parâmetro TRANSFERENCIAS), só se for operacional e ativo; e a data de hoje. */
async function opcoes(transacao = null) {
	const [p] = await b.consultar(`SELECT f.CODIGO AS codigo, TRIM(f.NOME) AS nome FROM ${b.PRI()}.parametros p
		JOIN ${b.PRI()}.plano_financeiro f ON f.CODIGO = p.TRANSFERENCIAS AND f.TIPO = 'O' AND f.ATIVO = 'S' LIMIT 1`, {}, transacao).catch(() => []);
	return { plano_padrao: p ? { codigo: Number(p.codigo), nome: p.nome || '' } : null, hoje: b.agora().data, limites: regras.LIMITES };
}

/** Contas que podem entrar na transferência: não caixa, ativas e dentro de `condicao` (contas/empresas liberadas). */
async function buscarContas({ texto = '', offset, limit, condicao = '' } = {}) {
	const pg = paginacao({ offset, limit });
	const f = filtroTexto(texto, ['c.CODIGO', 'c.NOME', 'c.BANCO', 'c.AGENCIA', 'c.CONTA', 'c.TITULAR']);
	const where = `WHERE c.TIPO_CONTA <> 'C' AND IFNULL(c.ATIVA, 'S') <> 'N' ${condicao || ''}${f.sql}`;
	const [[n], linhas] = await Promise.all([
		b.consultar(`SELECT COUNT(*) AS total FROM ${b.FIN()}.ct_mvto c ${where}`, f.repl),
		b.consultar(`SELECT ${COLUNAS_CONTA} FROM ${b.FIN()}.ct_mvto c ${where} ORDER BY c.NOME, c.CODIGO LIMIT ${pg.limit} OFFSET ${pg.offset}`, f.repl),
	]);
	return { total: Number(n.total) || 0, data: linhas.map(formatarConta) };
}

/** Uma conta movimento (null quando não existe ou o usuário não a vê). `travar` lê com FOR UPDATE. */
async function lerConta(codigo, { visivel = null, transacao = null, travar = false } = {}) {
	const [c] = await b.consultar(`SELECT ${COLUNAS_CONTA} FROM ${b.FIN()}.ct_mvto c WHERE c.CODIGO = :codigo${travar ? ' FOR UPDATE' : ''}`,
		{ codigo: Number(codigo) || 0 }, transacao);
	const conta = formatarConta(c);
	if (!conta) return null;
	if (visivel && !(await visivel({ codigo: conta.codigo, filial: conta.filial }))) return null;
	return conta;
}

/** Históricos padrão (financeiro.historic), como o F8 do campo Histórico do desktop (ConsultaHistorico). */
async function buscarHistoricos({ texto = '', offset, limit } = {}) {
	const pg = paginacao({ offset, limit });
	const f = filtroTexto(texto, ['h.CODIGO', 'h.DESCRICAO']);
	const where = `WHERE TRIM(IFNULL(h.DESCRICAO, '')) <> ''${f.sql}`;
	const [[n], linhas] = await Promise.all([
		b.consultar(`SELECT COUNT(*) AS total FROM ${b.FIN()}.historic h ${where}`, f.repl),
		b.consultar(`SELECT h.CODIGO AS codigo, TRIM(h.DESCRICAO) AS descricao FROM ${b.FIN()}.historic h ${where} ORDER BY h.DESCRICAO LIMIT ${pg.limit} OFFSET ${pg.offset}`, f.repl),
	]);
	return { total: Number(n.total) || 0, data: linhas.map((h) => ({ codigo: Number(h.codigo), descricao: h.descricao || '' })) };
}

async function lerPlano(codigo, transacao) {
	const [p] = await b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome, TIPO AS tipo, ATIVO AS ativo FROM ${b.PRI()}.plano_financeiro WHERE CODIGO = :codigo`,
		{ codigo: Number(codigo) || 0 }, transacao);
	return p ? { codigo: Number(p.codigo), nome: p.nome || '', operacional: p.tipo === 'O', ativo: p.ativo !== 'N' } : null;
}

async function lerCentro(codigo, transacao) {
	if (!Number(codigo)) return null;
	const [c] = await b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome, ATIVO AS ativo FROM ${b.PRI()}.centro_custo WHERE CODIGO = :codigo`,
		{ codigo: Number(codigo) }, transacao);
	return c ? { codigo: Number(c.codigo), nome: c.nome || '', ativo: c.ativo !== 'N' } : null;
}

/** Confere no banco (com as contas travadas) e devolve { origem, destino, plano, centro } ou lança 422 com a lista. */
async function conferirNoBanco(t, d, visivel) {
	const problemas = [];
	// Trava as duas contas sempre na mesma ordem: duas transferências cruzadas (A→B e B→A) não se bloqueiam
	const [primeira, segunda] = [d.origem, d.destino].sort((x, y) => x - y);
	const lidas = {};
	for (const codigo of [primeira, segunda]) lidas[codigo] = await lerConta(codigo, { visivel, transacao: t, travar: true });
	const origem = lidas[d.origem];
	const destino = lidas[d.destino];
	if (!origem) problemas.push(`Conta de origem ${d.origem} não encontrada ou não liberada para você.`);
	else if (motivoInelegivel(origem, 'origem')) problemas.push(motivoInelegivel(origem, 'origem'));
	if (!destino) problemas.push(`Conta de destino ${d.destino} não encontrada ou não liberada para você.`);
	else if (motivoInelegivel(destino, 'destino')) problemas.push(motivoInelegivel(destino, 'destino'));

	const plano = await lerPlano(d.plano, t);
	if (!plano) problemas.push(`Plano financeiro ${d.plano} não encontrado.`);
	else if (!plano.operacional) problemas.push(`O plano financeiro ${plano.codigo} - ${plano.nome} não é operacional.`);
	else if (!plano.ativo) problemas.push(`O plano financeiro ${plano.codigo} - ${plano.nome} está inativo.`);

	const centro = d.centro ? await lerCentro(d.centro, t) : null;
	if (d.centro && !centro) problemas.push(`Centro de custo ${d.centro} não encontrado.`);
	else if (centro && !centro.ativo) problemas.push(`O centro de custo ${centro.codigo} - ${centro.nome} está inativo.`);

	if (problemas.length) throw new ErroTransferencia(422, problemas.join('<br>'), { erros: problemas });
	return { origem, destino, plano, centro };
}

/**
 * Grava a transferência. `visivel(conta)` confere conta e empresa liberadas (contasAcesso.visivel); `transacao`
 * opcional (a de quem chama; sem ela, abre uma). Devolve { debito, credito, valor, data, conciliado, origem, destino,
 * plano, centro, historico, log } com os saldos das contas já atualizados.
 */
async function transferir(pedido, { visivel = null, transacao = null } = {}) {
	const { dados: d, problemas } = regras.normalizar(pedido);
	if (problemas.length) throw new ErroTransferencia(422, problemas.join('<br>'), { erros: problemas });
	return b.emTransacao(transacao, async (t) => {
		const { origem, destino, plano, centro } = await conferirNoBanco(t, d, visivel);
		const historico = regras.historicos({ historico: d.historico, origem, destino });
		const comum = { valor: d.valor, plano: plano.codigo, centro: centro ? centro.codigo : 0, data: d.data, conciliacao: d.conciliar ? d.data : '' };
		const debito = await conta.lancar(t, { ...comum, conta: origem.codigo, tipo: 'D', historico: historico.debito });
		const credito = await conta.lancar(t, { ...comum, conta: destino.codigo, tipo: 'C', historico: historico.credito });
		const [origemDepois, destinoDepois] = await Promise.all([lerConta(origem.codigo, { transacao: t }), lerConta(destino.codigo, { transacao: t })]);
		return {
			debito, credito, valor: d.valor, data: d.data, conciliado: d.conciliar,
			origem: origemDepois, destino: destinoDepois, plano, centro, historico,
			// Mesmo texto do Cad.Log('5', ...) do desktop
			log: `TRANSFERÊNCIA ENTRE CONTAS - Conta origem: ${origem.codigo}/${origem.nome}; Conta destino: ${destino.codigo}/${destino.nome}; Valor: R$ ${b.moeda(d.valor)}`,
		};
	});
}

/**
 * Recibo de uma transferência gravada (relatorioReciboTransferenciaContas.fr3): confere que os dois lançamentos
 * formam uma transferência (saída e entrada com o mesmo valor, data e plano, em contas diferentes) e que o usuário vê
 * as duas contas. 404 quando não forma ou não vê.
 */
async function recibo({ debito, credito }, { visivel = null } = {}) {
	const [d, c] = await Promise.all([conta.ler(null, debito), conta.ler(null, credito)]);
	const par = d && c && d.tipo === 'D' && c.tipo === 'C' && Number(d.conta) !== Number(c.conta)
		&& b.r2(d.valor) === b.r2(c.valor) && d.data === c.data && Number(d.plano) === Number(c.plano);
	if (!par) throw new ErroTransferencia(404, 'Transferência não encontrada.');
	const [origem, destino, plano, centro] = await Promise.all([
		lerConta(d.conta, { visivel }), lerConta(c.conta, { visivel }), lerPlano(d.plano), lerCentro(d.centro),
	]);
	if (!origem || !destino) throw new ErroTransferencia(404, 'Transferência não encontrada.');
	const [empresa] = await b.consultar(`SELECT FILIAL AS filial, TRIM(RAZAO_SOCIAL) AS razao_social, TRIM(NOME_FANTASIA) AS fantasia, TRIM(CNPJ) AS cnpj,
		TRIM(CIDADE) AS cidade, TRIM(ESTADO) AS uf FROM ${b.PRI()}.empresas WHERE FILIAL = :filial`, { filial: origem.filial });
	const valor = b.r2(d.valor);
	return {
		debito: d.id, credito: c.id, valor, extenso: moedaExtenso(valor), data: d.data,
		conciliado: d.conciliado === 'S' && c.conciliado === 'S',
		historico: d.historico || '',
		origem: { codigo: origem.codigo, nome: origem.nome }, destino: { codigo: destino.codigo, nome: destino.nome },
		plano: plano ? { codigo: plano.codigo, nome: plano.nome } : { codigo: Number(d.plano) || 0, nome: '' },
		centro: centro ? { codigo: centro.codigo, nome: centro.nome } : null,
		empresa: empresa ? { filial: Number(empresa.filial), razao_social: empresa.razao_social || empresa.fantasia || '', cnpj: empresa.cnpj || '', cidade: empresa.cidade || '', uf: empresa.uf || '' } : null,
	};
}

module.exports = { ErroTransferencia, TIPOS_CONTA, opcoes, buscarContas, lerConta, lerPlano, lerCentro, buscarHistoricos, transferir, recibo, regras, _interno: { motivoInelegivel, filtroTexto, conferirNoBanco } };
