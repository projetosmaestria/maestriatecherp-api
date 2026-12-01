/**
 * Teto de gastos (parâmetro do sistema ATIVAR_TETO_GASTOS), como o desktop (FuncoesFinanceiro.pas
 * getTetoGastosEstabelecido/getTetoGastosConsumido, conferido em CADPAGAR.pas e NF.pas): o teto vem do cenário com
 * TETO_GASTOS = 'S' do ano da competência, do centro de custo, do projeto e da atividade do lançamento
 * (principal.cenarios), no valor do mês para o plano financeiro (principal.cenario_previsao). O consumido é a soma
 * dos títulos a pagar da competência com o mesmo plano, centro, projeto e atividade (o rateio do título, quando
 * existe, vale no lugar dos dados do título), só da empresa do cenário quando ele tem empresa. Lançamento que passa
 * do teto exige a permissão 115.22 ("Lançamentos acima do teto de gastos"); supervisor passa.
 *
 * Diferenças em relação ao desktop: na alteração, o próprio título não entra no consumido (o desktop somava o
 * valor antigo e o novo), e o pagamento parcelado confere cada competência (o "Parcelar" do desktop não conferia).
 */
const { QueryTypes } = require('sequelize');
const db = require('../../databases/sq_financeiro');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');

const PERMISSAO = '115.22';
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Pagamentos &gt; Lançamentos/baixas &gt; 115 - Geral &gt; Marcar "Lançamentos acima do teto de gastos" (115.22)';
const MESES = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'];

const PRI = () => `${bancoEmpresa.prefixo()}_principal`;
const FIN = () => `${bancoEmpresa.prefixo()}_financeiro`;
const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round(n(v) * 100) / 100;
const moeda = (v) => r2(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const consultar = (sql, replacements, transaction) => db.query(sql, { replacements, type: QueryTypes.SELECT, transaction });

class ErroTetoGastos extends Error {
	constructor(bloqueios) {
		super(bloqueios.join('<br>'));
		this.bloqueios = bloqueios;
		this.status = 403;
	}
	get mensagem() {
		return `${this.bloqueios.join('<br>')}<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO}</small>`;
	}
}

async function ativo(transaction) {
	const [p] = await consultar(`SELECT ATIVAR_TETO_GASTOS v FROM ${PRI()}.parametros LIMIT 1`, {}, transaction).catch(() => []);
	return String((p && p.v) || '').toUpperCase() === 'S';
}

/** Teto do mês: { valor, filial do cenário } ou null sem cenário/teto. */
async function tetoEstabelecido({ plano, centro, projeto, atividade, ano, mes }, transaction) {
	const [cenario] = await consultar(`SELECT CODIGO, FILIAL FROM ${PRI()}.cenarios
		WHERE TETO_GASTOS = 'S' AND ANO = :ano AND LIG_ID_CENTROCUSTO = :centro AND ID_PROJETO = :projeto AND ID_ATIVIDADE = :atividade
		ORDER BY CODIGO LIMIT 1`, { ano, centro, projeto, atividade }, transaction);
	if (!cenario) return null;
	const coluna = `VALOR_${MESES[mes - 1]}`;
	const [previsao] = await consultar(`SELECT ${coluna} v FROM ${PRI()}.cenario_previsao WHERE CENARIO = :cenario AND ID_CONTA = :plano ORDER BY ID LIMIT 1`,
		{ cenario: cenario.CODIGO, plano }, transaction);
	const valor = r2(previsao && previsao.v);
	return valor > 0 ? { valor, filial: n(cenario.FILIAL) } : null;
}

/** Soma dos títulos a pagar da competência nas mesmas dimensões (rateio no lugar do título), sem os títulos ignorados. */
async function tetoConsumido({ plano, centro, projeto, atividade, competencia, filial, ignorar }, transaction) {
	const condicoes = ['p.COMPETENCIA = :competencia'];
	if (filial > 0) condicoes.push('p.FILIAL = :filial');
	if (plano > 0) condicoes.push('IF(rat.PLANO_ID > 0, rat.PLANO_ID, p.CENTRO_CUSTO) = :plano');
	if (centro > 0) condicoes.push('IF(rat.CENTROCUSTO_ID > 0, rat.CENTROCUSTO_ID, p.DEPART) = :centro');
	if (projeto > 0) condicoes.push('IF(rat.PROJETO_ID > 0, rat.PROJETO_ID, p.ID_PROJETO) = :projeto');
	if (atividade > 0) condicoes.push('IF(rat.ATIVIDADE_ID > 0, rat.ATIVIDADE_ID, p.ID_ATIVIDADE) = :atividade');
	if (ignorar.length) condicoes.push('p.CODIGO NOT IN (:ignorar)');
	const [s] = await consultar(`SELECT COALESCE(SUM(IF(rat.VALOR > 0, rat.VALOR, p.VALOR)), 0) v
		FROM ${FIN()}.ct_pagar p LEFT JOIN ${FIN()}.ct_rateio rat ON rat.PAGAR_ID = p.CODIGO
		WHERE ${condicoes.join(' AND ')}`, { competencia, filial, plano, centro, projeto, atividade, ignorar }, transaction);
	return r2(s && s.v);
}

async function nomes(plano, centro, transaction) {
	const [p] = plano ? await consultar(`SELECT NOME FROM ${PRI()}.plano_financeiro WHERE CODIGO = :plano`, { plano }, transaction).catch(() => []) : [];
	const [c] = centro ? await consultar(`SELECT NOME FROM ${PRI()}.centro_custo WHERE CODIGO = :centro`, { centro }, transaction).catch(() => []) : [];
	return { plano: p ? `${plano} - ${p.NOME}` : String(plano), centro: c ? `${centro} - ${c.NOME}` : '' };
}

/**
 * Confere os lançamentos ({ plano, centro, projeto, atividade, competencia 'MM/AAAA', valor }); lançamentos com as
 * mesmas dimensões e competência são somados (parcelas). Devolve a lista de bloqueios (vazia quando pode gravar).
 * `ignorar`: códigos de títulos que não entram no consumido (o próprio título numa alteração).
 */
async function conferir(req, lancamentos, { ignorar = [], transaction } = {}) {
	const lista = (lancamentos || []).filter((l) => n(l.valor) > 0 && /^(0[1-9]|1[0-2])\/\d{4}$/.test(String(l.competencia || '')));
	if (!lista.length || !(await ativo(transaction))) return [];
	if (req && (await helper.verificarPermissao(PERMISSAO, req.userId))) return [];

	const grupos = new Map();
	for (const l of lista) {
		const d = { plano: n(l.plano), centro: n(l.centro), projeto: n(l.projeto), atividade: n(l.atividade), competencia: String(l.competencia) };
		const chave = `${d.plano}|${d.centro}|${d.projeto}|${d.atividade}|${d.competencia}`;
		const g = grupos.get(chave) || { ...d, valor: 0 };
		g.valor = r2(g.valor + n(l.valor));
		grupos.set(chave, g);
	}

	const ignorarCodigos = (ignorar || []).map(n).filter((c) => c > 0);
	const bloqueios = [];
	for (const g of grupos.values()) {
		const mes = Number(g.competencia.substring(0, 2));
		const ano = Number(g.competencia.substring(3, 7));
		const teto = await tetoEstabelecido({ ...g, ano, mes }, transaction);
		if (!teto) continue;
		const consumido = await tetoConsumido({ ...g, filial: teto.filial, ignorar: ignorarCodigos }, transaction);
		if (r2(consumido + g.valor) <= teto.valor) continue;
		const nome = await nomes(g.plano, g.centro, transaction);
		const onde = [`plano financeiro ${nome.plano}`, nome.centro ? `centro de custo ${nome.centro}` : '', g.projeto ? `projeto ${g.projeto}` : '', g.atividade ? `atividade ${g.atividade}` : '']
			.filter(Boolean).join(', ');
		bloqueios.push(`Competência ${g.competencia} (${onde}): teto de gastos ${moeda(teto.valor)}, já lançado ${moeda(consumido)}; `
			+ `este lançamento (${moeda(g.valor)}) passaria do teto em ${moeda(consumido + g.valor - teto.valor)}.`);
	}
	if (bloqueios.length) bloqueios.unshift('Você não tem permissão para lançar valor acima do teto de gastos estabelecido.');
	return bloqueios;
}

/** Como conferir(), mas lança ErroTetoGastos (status 403) quando há bloqueio. */
async function exigir(req, lancamentos, opcoes) {
	const bloqueios = await conferir(req, lancamentos, opcoes);
	if (bloqueios.length) throw new ErroTetoGastos(bloqueios);
}

/** Lançamento a partir de um título a pagar (campos do model: centro_custo = plano, depart = centro de custo). */
const doTitulo = (t) => ({
	plano: t.centro_custo, centro: t.depart, projeto: t.id_projeto, atividade: t.id_atividade, competencia: t.competencia, valor: t.valor,
});

module.exports = { conferir, exigir, doTitulo, ErroTetoGastos, PERMISSAO, CAMINHO };
