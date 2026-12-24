const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const { prefixo } = require('../../utils/banco_empresa');
const taxa = require('./taxa_inadimplencia');

/*
 * Contábil > Condomínio e publicidade a receber (SAX desktop: CONTABIL/u_CondominioPublicidadeReceber.pas). Decisões e
 * regras em docs/contabil/condominio_publicidade_receber.
 *
 * Posição dos títulos a receber no fim do mês escolhido (hoje, no mês corrente), uma coluna por empresa mais o total:
 *   total        em aberto: vencido + a vencer;
 *   vencido      a regra da Taxa de inadimplência (VENCIDO_NO_MES): é o "Vencido total" daquela tela;
 *   a_vencer     vence depois da posição, sem pagamento até ela e já lançado nela;
 *   antecipado   vence depois da posição e já estava pago nela (fora do total em aberto);
 *   vencido_12m  a parte do vencido com competência nos 12 meses que terminam no mês (o "Vencido 12 meses" da Taxa).
 * Pagamento em parte: a baixa divide o título (o pago fica com o valor recebido e o que falta vira um título novo), então
 * o saldo é o título novo. Ele é lançado no dia da baixa; por isso, num mês anterior, ele vale desde o título de origem.
 * O mesmo vale para o título gerado por agrupamento, porque os agrupados (AGRUP_DESTINO) ficam de fora.
 */

const { ErroLote } = taxa;
const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const fin = () => `${prefixo() || 'homologacao'}_financeiro`;

const LINHAS = [
	['total', 'Total em aberto'],
	['vencido', 'Vencido'],
	['a_vencer', 'A vencer'],
	['antecipado', 'Recebido antecipado'],
	['vencido_12m', 'Vencido dos últimos 12 meses'],
];

const BASE = "cr.FILIAL IN (:filiais) AND IFNULL(cr.AGRUP_DESTINO, 0) = 0 AND cr.VENCIMENTO > '1900-01-01'";
const SEM_PAGAMENTO = "(cr.DATA_PGTO IS NULL OR cr.DATA_PGTO <= '1900-01-01' OR cr.DATA_PGTO > :fim_mes)";
/** Já existia no fim do mês: lançado até ele, gerado por agrupamento ou o restante de um título lançado até ele. */
const JA_LANCADO = () => `(cr.DATA_LANCAMENTO IS NULL OR cr.DATA_LANCAMENTO <= :fim_mes OR cr.AGRUP_ORIGEM > 0
	OR EXISTS (SELECT 1 FROM ${fin()}.ct_receb o WHERE o.DOCUMENTO = cr.DOCUMENTO AND o.DOCUMENTO <> '' AND o.CLIENTE = cr.CLIENTE
		AND o.FILIAL = cr.FILIAL AND o.PARCELA = cr.PARCELA AND o.PARCIAL = 'S' AND o.CODIGO <> cr.CODIGO AND o.DATA_LANCAMENTO <= :fim_mes))`;

/** Condição SQL de cada linha (alias cr; replacements de `posicaoDo`). */
function condicao(tipo) {
	const vencido = `${SEM_PAGAMENTO} AND cr.VENCIMENTO <= :limite`;
	const aVencer = `${SEM_PAGAMENTO} AND cr.VENCIMENTO > :limite AND ${JA_LANCADO()}`;
	return {
		total: `((${vencido}) OR (${aVencer}))`,
		vencido: `(${vencido})`,
		a_vencer: `(${aVencer})`,
		antecipado: "(cr.VENCIMENTO > :posicao AND cr.DATA_PGTO > '1900-01-01' AND cr.DATA_PGTO <= :fim_mes)",
		vencido_12m: `(${vencido} AND ${taxa.COMPETENCIA_TITULO} BETWEEN :de AND :p)`,
	}[tipo];
}

/** Datas da posição do mês aaaamm. */
function posicaoDo(p, hoje) {
	const fim = taxa.fimDoMes(p);
	return { p, de: taxa.somarMeses(p, -11), fim_mes: fim, limite: taxa.limiteVencimento(p, hoje), posicao: fim < hoje ? fim : hoje };
}

/** Os filtros da Taxa com um mês só; os avisos falam em "mês", sem "inicial" e "final", que a tela não tem. */
async function lerFiltros(req, q) {
	try {
		return await taxa.lerFiltros(req, { filiais: q.filiais, inicio: q.mes, fim: q.mes });
	} catch (e) {
		if (!(e instanceof ErroLote) || !e.detalhes.erros) throw e;
		const erros = [...new Set(e.detalhes.erros.map((m) => m.replace(/ (inicial|final)\b/g, '')))];
		throw new ErroLote(e.tipo, erros.join(' '), { ...e.detalhes, erros });
	}
}

/** GET /contabil_condominio_publicidade: as cinco linhas, com o valor e a quantidade por empresa (filiais, mes). */
async function consultarPosicao(req, q) {
	const f = await lerFiltros(req, q);
	const pos = posicaoDo(f.fim, f.hoje);
	const somas = LINHAS.map(([k]) => `IFNULL(SUM(IF(${condicao(k)}, cr.VALOR, 0)), 0) ${k}, IFNULL(SUM(${condicao(k)}), 0) ${k}_qtd`).join(',\n\t\t');
	const [nomes, dados] = await Promise.all([
		taxa.nomesDasEmpresas(f.filiais),
		consultar(`SELECT cr.FILIAL f, ${somas}
		FROM ${fin()}.ct_receb cr WHERE ${BASE} AND (${SEM_PAGAMENTO} OR cr.VENCIMENTO > :posicao) GROUP BY cr.FILIAL`, { filiais: f.filiais, ...pos }),
	]);
	const porEmpresa = new Map(dados.map((l) => [Number(l.f), l]));
	const doBanco = (x, campo) => Number((porEmpresa.get(x) || {})[campo]) || 0;
	const soma = (campo) => Math.round(f.filiais.reduce((a, x) => a + doBanco(x, campo), 0) * 100) / 100;
	return {
		filtros: { filiais: f.filiais, mes: taxa.isoPeriodo(f.fim) },
		rotulo: taxa.textoPeriodo(f.fim),
		data_posicao: pos.posicao,
		hoje: f.hoje,
		empresas: f.filiais.map((x) => ({ filial: x, nome: nomes.get(x) || `Empresa ${x}` })),
		linhas: LINHAS.map(([tipo, rotulo]) => ({
			tipo,
			rotulo,
			valores: Object.fromEntries(f.filiais.map((x) => [x, doBanco(x, tipo)])),
			total: soma(tipo),
			titulos: soma(`${tipo}_qtd`),
		})),
	};
}

/** GET /contabil_condominio_publicidade/titulos: os títulos de um valor (filiais, mes, tipo), até 2.000. */
async function titulos(req, q, condicaoAcesso = '') {
	const linha = LINHAS.find(([k]) => k === q.tipo);
	if (!linha) throw new ErroLote('invalido', 'Escolha uma das linhas da tela.', { erros: ['Escolha uma das linhas da tela.'] });
	const f = await lerFiltros(req, q);
	const pos = posicaoDo(f.fim, f.hoje);
	const lista = await taxa.listarTitulos({ condicao: `${BASE} AND ${condicao(linha[0])}`, repl: { filiais: f.filiais, ...pos }, condicaoAcesso });
	return { mes: taxa.isoPeriodo(f.fim), rotulo: taxa.textoPeriodo(f.fim), tipo: linha[0], tipo_texto: linha[1], data_posicao: pos.posicao, ...lista };
}

/** GET /contabil_condominio_publicidade/opcoes: empresas liberadas, as do início e o mês atual (as mesmas da Taxa). */
async function opcoes(req) {
	const o = await taxa.opcoes(req);
	return { empresas: o.empresas.map(({ valor, texto }) => ({ valor, texto })), filiais_iniciais: o.filiais_iniciais, mes: o.fim, hoje: o.hoje };
}

module.exports = { LINHAS, ErroLote, posicaoDo, condicao, consultarPosicao, titulos, opcoes };
