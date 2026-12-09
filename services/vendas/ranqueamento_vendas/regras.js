const { ErroBaixa } = require('../../financeiro/baixa/banco');
const t = require('./tabelas');

/*
 * Regras puras do Ranqueamento de Vendas: filtros (com as travas das permissões 394), parâmetros, cor do
 * departamento, dias úteis, o mínimo esperado de cada vendedor e a montagem do ranking.
 *
 * Correções em relação ao desktop:
 *   - Score: o desktop mostrava sempre 0; aqui é a posição no ranking (1º = maior venda líquida);
 *   - vendedores sem venda respeitam os filtros de vendedor e departamento (o desktop listava todos os vendedores sem
 *     venda mesmo com um vendedor escolhido, e o filtro de departamento nessa parte dava erro de SQL);
 *   - mínimo proporcional à meta: meta × dias úteis decorridos / dias úteis do período (o desktop multiplicava o
 *     valor por dia útil pelos dias corridos do mês de hoje, mesmo olhando um mês passado);
 *   - meta de "todas as empresas" vale também quando uma empresa é escolhida;
 *   - com "Todas" as empresas, só as liberadas ao usuário entram nas somas (o desktop somava todas);
 *   - com transações nos parâmetros, as devoluções só ficam restritas à lista quando ela tem alguma transação de
 *     devolução (o desktop deixava de descontar todas as devoluções quando a lista só tinha as de venda).
 */

const texto = (v) => String(v ?? '').trim();
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const p2 = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const dataIso = (v) => {
	const s = texto(v).slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) ? s : '';
};
const exigir = (c, msg) => { if (!c) throw new ErroBaixa(422, msg); };
const dataLocal = (s) => { const [a, m, d] = s.split('-').map(Number); return new Date(a, m - 1, d); };

/** Mês corrente (o período inicial do desktop). */
function mesAtual(hoje = new Date()) {
	return { de: iso(new Date(hoje.getFullYear(), hoje.getMonth(), 1)), ate: iso(new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0)) };
}

/**
 * Filtros com as travas das permissões, como o desktop (FormShow): sem "Filtrar período" vale o mês corrente; sem
 * "Visualizar outros vendedores" só o próprio vendedor; sem "Visualizar outros departamentos" só o departamento do
 * usuário. `pode` = { outros_vendedores, outros_departamentos, periodo }; `usuario` = { codigo, departamento }.
 */
function normalizarFiltros(q = {}, { pode, usuario }, hoje = new Date()) {
	const visao = t.VISOES[q.visao] ? q.visao : 'vendedor';
	let { de, ate } = mesAtual(hoje);
	if (pode.periodo) {
		de = dataIso(q.de) || de;
		ate = dataIso(q.ate) || ate;
	}
	exigir(de <= ate, 'A data inicial é maior que a final.');
	exigir((dataLocal(ate) - dataLocal(de)) / 86400000 < t.MAX_DIAS, 'Escolha um período de até um ano.');
	const vendedor = pode.outros_vendedores ? Number(q.vendedor) || 0 : Number(usuario.codigo) || 0;
	const departamento = pode.outros_departamentos ? Number(q.departamento) || 0 : Number(usuario.departamento) || 0;
	return { visao, de, ate, empresa: Number(q.empresa) || 0, vendedor, departamento };
}

/**
 * Linha de parametros_ranquevendas → parâmetros (valor mínimo já dividido pelo divisor, como o desktop).
 * temTransacoes: a lista de transações tem alguma; temDevolucoes: alguma delas é de devolução (sem nenhuma, todas as
 * devoluções de venda descontam).
 */
function parametros(linha, temTransacoes, temDevolucoes = temTransacoes) {
	const lista = { com_transacoes: Boolean(temTransacoes), devolucoes_da_lista: Boolean(temTransacoes && temDevolucoes) };
	if (!linha) return { ...t.PARAMETROS_PADRAO, ...lista };
	const divisor = Number(linha.DIVISOR_EXIBICAO_VALORES) > 0 ? Number(linha.DIVISOR_EXIBICAO_VALORES) : 1;
	const casas = Number.isInteger(Number(linha.QTDE_CASAS_DECIMAIS)) && Number(linha.QTDE_CASAS_DECIMAIS) >= 0 ? Math.min(Number(linha.QTDE_CASAS_DECIMAIS), 4) : 2;
	return {
		casas_decimais: casas, divisor, valor_minimo: (Number(linha.VALOR_MINIMO_VENDA) || 0) / divisor,
		tipo_minimo: t.TIPOS_MINIMO[texto(linha.TIPO_VENDA_PROPORCIONAL)] ? texto(linha.TIPO_VENDA_PROPORCIONAL) : 'FIXO',
		exibir_apelido: linha.EXIBIR_APELIDO_VENDEDOR === 'S', descontar_devolucoes: linha.DESCONTAR_DEVOLUCOES === 'S', somar_frete: linha.SOMAR_FRETE === 'S',
		...lista,
	};
}

/** Cor do departamento (TColor do Delphi, $00BBGGRR) em #rrggbb; '' para cor do sistema/sem cor. */
function corDelphi(v) {
	const n = Number(v);
	if (!Number.isInteger(n) || n <= 0 || n > 0xFFFFFF) return '';
	const hex = (x) => x.toString(16).padStart(2, '0');
	return `#${hex(n & 0xFF)}${hex((n >> 8) & 0xFF)}${hex((n >> 16) & 0xFF)}`;
}

/** Dias úteis (segunda a sexta) de `de` até `ate`, inclusive (getQuantidadeDiasUteisNoIntervalo do desktop). */
function diasUteis(de, ate) {
	let n = 0;
	for (let d = dataLocal(de); d <= dataLocal(ate); d.setDate(d.getDate() + 1)) if (d.getDay() !== 0 && d.getDay() !== 6) n += 1;
	return n;
}

/**
 * Fração do período já decorrida em dias úteis (1 para período encerrado, 0 para período que ainda não começou):
 * o mínimo esperado até hoje é meta × fração.
 */
function fracaoDecorrida(de, ate, hoje = new Date()) {
	const h = iso(hoje);
	if (h >= ate) return 1;
	if (h < de) return 0;
	const total = diasUteis(de, ate);
	return total ? diasUteis(de, h) / total : 1;
}

/**
 * Monta o ranking. vendas: [{ chave, nome, apelido, departamento, cor, bruto, desconto }] (já com o divisor),
 * devolucoes: Map(chave → valor), semVenda: as mesmas chaves sem venda, minimos: Map(chave → mínimo esperado).
 * Devolve as linhas ordenadas pela venda líquida (maior primeiro), com a posição e se ficou abaixo do mínimo.
 */
function montarRanking({ vendas, devolucoes = new Map(), semVenda = [], minimos = new Map(), minimoFixo = 0 }) {
	const linhas = new Map();
	for (const v of vendas) {
		const devolucao = r2(devolucoes.get(v.chave) || 0);
		linhas.set(v.chave, { ...v, bruto: r2(v.bruto), desconto: r2(v.desconto), devolucao, liquido: r2(v.bruto - v.desconto - devolucao) });
	}
	for (const v of semVenda) if (!linhas.has(v.chave)) linhas.set(v.chave, { ...v, bruto: 0, desconto: 0, devolucao: 0, liquido: 0 });
	const lista = [...linhas.values()].sort((a, b) => b.liquido - a.liquido || texto(a.nome).localeCompare(texto(b.nome), 'pt-BR'));
	return lista.map((l, i) => {
		const temMeta = minimos.has(l.chave);
		const minimo = r2(temMeta ? minimos.get(l.chave) : minimoFixo);
		return { ...l, posicao: i + 1, minimo, minimo_pela_meta: temMeta, abaixo_minimo: minimo > 0 && l.liquido < minimo };
	});
}

/** Totais do ranking. */
function totais(linhas) {
	const soma = (k) => r2(linhas.reduce((s, l) => s + (Number(l[k]) || 0), 0));
	return { bruto: soma('bruto'), desconto: soma('desconto'), devolucao: soma('devolucao'), liquido: soma('liquido'), abaixo_minimo: linhas.filter((l) => l.abaixo_minimo).length };
}

/** Sem "Visualizar valores financeiros": só a posição, os nomes e se ficou abaixo do mínimo. */
function semValores(linhas) {
	return linhas.map(({ bruto, desconto, devolucao, liquido, minimo, ...resto }) => resto);
}

module.exports = { normalizarFiltros, parametros, corDelphi, diasUteis, fracaoDecorrida, montarRanking, totais, semValores, mesAtual, r2 };
