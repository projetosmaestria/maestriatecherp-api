const bancoEmpresa = require('./banco_empresa');
const helper = require('./helper.util');
const filiais = require('./filiais_usuario');

/*
 * Compras do cliente: regra ÚNICA usada pelo catálogo de clientes (filtro avançado e colunas), pelas Alterações
 * dinâmicas de clientes e pelo dashboard Reativação de clientes (decisões de 23/11/2026 em
 * docs/clientes/reativacao.md). Não copie esta regra em outro lugar: importe daqui.
 *
 * "Compra" = nota fiscal de cliente (cad_nf.CLI_FOR = 'C') não cancelada, de transação de saída
 * (transacoes.ENT_SAI = 'S'), pela data de emissão (DATA_EMISSAO), sem datas futuras (até hoje) nem datas vazias.
 * Conta também as saídas de transações sem "Gerar BI" (como o "Exibir dados de faturamento" do desktop,
 * AlteraVendCli.pas). Devolução não anula a compra nesta etapa. Só entram as notas das empresas liberadas para o
 * usuário (Colaboradores > Liberação de filial; supervisor e acesso restrito veem todas) e, quando a tela escolhe,
 * só as da empresa escolhida: cliente que comprou só em empresa não liberada aparece sem compra "nas suas empresas".
 *
 * Diferente de cad_clie.ULTIMA_COMPRA ("Última compra (cadastro)"), gravada pelo desktop ao faturar (data do dia,
 * não desfeita no cancelamento; com ATUALIZA_DATA_COMPRA_REDE_GRUPO copiada para toda a rede/grupo) e que a API web
 * não atualiza.
 *
 * Permissões da data da última compra (como o desktop, AlteraVendCli.pas / u_consultaClientes.pas):
 *   477.01 Consultar data da última compra: sem ela, as datas e os dias sem comprar ficam com cadeado;
 *   477.02 Visualizar data da última compra de outros vendedores: para o vendedor (TIPO V) que vê clientes de
 *          outros vendedores (001.18), a data dos clientes dos outros fica com cadeado (regra já usada pela web
 *          na prévia do cliente, nas Alterações dinâmicas e em Aniversariantes).
 * Supervisor e acesso restrito veem tudo. Quantidade de notas e valor comprado seguem o desktop (sem a 477).
 */

const PRI = () => bancoEmpresa.banco('principal');

// Valor das colunas bloqueadas por permissão (a tela mostra o cadeado)
const BLOQUEADO = '-';

/** Condição da nota que conta como compra (apelido da nota; a transação entra pela junção). */
const CONDICAO = (nf = 'nf') => `${nf}.CLI_FOR = 'C' AND IFNULL(${nf}.CANCELADA, 'N') <> 'S' AND ${nf}.DATA_EMISSAO > '1900-01-01' AND ${nf}.DATA_EMISSAO <= CURDATE()`;

/** Junção com a transação de saída. */
const TRANSACAO = (nf = 'nf', t = 't') => `JOIN ${PRI()}.transacoes ${t} ON ${t}.CODIGO = ${nf}.TRANSACAO AND ${t}.FILIAL = ${nf}.FILIAL AND ${t}.ENT_SAI = 'S'`;

/** FROM/WHERE das notas de compra; `filial` é o trecho " AND nf.FILIAL IN (...)" (filiais.condicao). */
const DE = (filial = '', nf = 'nf', t = 't') => `FROM ${PRI()}.cad_nf ${nf} ${TRANSACAO(nf, t)} WHERE ${CONDICAO(nf)}${filial || ''}`;

/** Subconsulta correlacionada de um cliente (coluna do código do cliente na consulta de fora). */
const doCliente = (expr, colCliente, filial = '', extra = '') => `(SELECT ${expr} ${DE(filial)} AND nf.CODIGO_CLI_FOR = ${colCliente}${extra})`;

const ultima = (colCliente, filial) => doCliente('MAX(nf.DATA_EMISSAO)', colCliente, filial);
const primeira = (colCliente, filial) => doCliente('MIN(nf.DATA_EMISSAO)', colCliente, filial);
const quantidade = (colCliente, filial) => doCliente('COUNT(*)', colCliente, filial);
const valor = (colCliente, filial) => doCliente('COALESCE(SUM(nf.TOTAL_NF), 0)', colCliente, filial);
const valor12Meses = (colCliente, filial) => doCliente('COALESCE(SUM(nf.TOTAL_NF), 0)', colCliente, filial, ' AND nf.DATA_EMISSAO > CURDATE() - INTERVAL 12 MONTH');
const diasSemComprar = (colCliente, filial) => `DATEDIFF(CURDATE(), ${ultima(colCliente, filial)})`;
/** Valor comprado nos 12 meses anteriores à última compra (inclusive): o "valor histórico" da reativação. */
const valorAntesDaUltima = (colCliente, filial) => doCliente('COALESCE(SUM(nf.TOTAL_NF), 0)', colCliente, filial, ` AND nf.DATA_EMISSAO > ${ultima(colCliente, filial)} - INTERVAL 12 MONTH`);
const dataIso = (expr) => `DATE_FORMAT(${expr}, '%Y-%m-%d')`;

/**
 * Compras agregadas por cliente (tabela derivada: cliente, primeira, ultima, notas, total). `ate` limita a data
 * (padrão: hoje). Usada pelo dashboard; com o índice (CLI_FOR, CODIGO_CLI_FOR, DATA_EMISSAO) de cad_nf.
 */
const AGREGADO = (filial = '') => `SELECT nf.CODIGO_CLI_FOR cliente, MIN(nf.DATA_EMISSAO) primeira, MAX(nf.DATA_EMISSAO) ultima,
	COUNT(*) notas, COALESCE(SUM(nf.TOTAL_NF), 0) total ${DE(filial)} GROUP BY nf.CODIGO_CLI_FOR`;

/** Por cliente: valor das compras nos 12 meses até a última compra (tabela derivada: cliente, valor). */
const HISTORICO = (filial = '') => `SELECT nf.CODIGO_CLI_FOR cliente, COALESCE(SUM(nf.TOTAL_NF), 0) valor
	FROM (SELECT nf.CODIGO_CLI_FOR cliente, MAX(nf.DATA_EMISSAO) ultima ${DE(filial)} GROUP BY nf.CODIGO_CLI_FOR) u
	JOIN ${PRI()}.cad_nf nf ON nf.CLI_FOR = 'C' AND nf.CODIGO_CLI_FOR = u.cliente AND nf.DATA_EMISSAO > u.ultima - INTERVAL 12 MONTH
	${TRANSACAO()} WHERE ${CONDICAO()}${filial || ''}
	GROUP BY nf.CODIGO_CLI_FOR`;

/**
 * Permissões e empresas do usuário para as compras (guardado no req). Sem req (validação de filtro salvo,
 * catálogo para metadados), tudo liberado e sem restrição de empresa: nunca use assim para consultar dados.
 */
async function contexto(req, { filial = 0 } = {}) {
	if (!req) return { verData: true, verOutros: true, veOutrosClientes: true, userId: 0, filialNf: '' };
	if (!req._comprasCliente) {
		const tudo = helper.ehSupervisor(req.supervisor) || !!req.restrito;
		const vendedor = String(req.tipo || '').trim().toUpperCase() === 'V';
		const tem = async (codigo) => tudo || helper.verificarPermissao(codigo, req.userId);
		const verData = await tem('477.01');
		const veOutrosClientes = tudo || !vendedor || await tem('001.18');
		// Só o vendedor fica restrito à data dos próprios clientes (sem 001.18 ele só vê os próprios, então nada a esconder)
		const verOutros = !vendedor || !veOutrosClientes || await tem('477.02');
		req._comprasCliente = { verData, verOutros, veOutrosClientes, userId: Number(req.userId) || 0, filialNf: await filiais.condicao(req, 'nf.FILIAL') };
	}
	const ctx = { ...req._comprasCliente };
	const f = Number(filial) || 0;
	if (f > 0) {
		// Empresa escolhida na tela: só entre as liberadas (a tela trata filialNegada com 403)
		if (!await filiais.liberada(req, f)) ctx.filialNegada = true;
		ctx.filialNf = `${ctx.filialNf} AND nf.FILIAL = ${f}`;
	}
	return ctx;
}

/** O usuário pode filtrar pela data/dias da última compra de qualquer cliente que ele vê? */
const podeFiltrarData = (ctx) => !!(ctx && ctx.verData && ctx.verOutros);

/**
 * Expressão que devolve o valor só para quem pode ver a data do cliente da linha (colVendedor = vendedor do
 * cliente) e '-' (BLOQUEADO) para os demais.
 */
function comPermissaoData(expr, ctx, colVendedor) {
	if (!ctx.verData) return `'${BLOQUEADO}'`;
	if (ctx.verOutros) return expr;
	return `IF(${colVendedor} = ${Number(ctx.userId) || 0}, ${expr}, '${BLOQUEADO}')`;
}

/** Vê a data da última compra deste cliente (vendedor do cliente)? Para montar respostas em JS. */
function veDataDo(ctx, vendedorCliente) {
	if (!ctx.verData) return false;
	return ctx.verOutros || Number(vendedorCliente) === Number(ctx.userId);
}

module.exports = {
	BLOQUEADO, CONDICAO, TRANSACAO, DE, AGREGADO, HISTORICO, doCliente,
	ultima, primeira, quantidade, valor, valor12Meses, valorAntesDaUltima, diasSemComprar, dataIso,
	contexto, podeFiltrarData, comPermissaoData, veDataDo,
};
