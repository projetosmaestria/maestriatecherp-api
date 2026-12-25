const crypto = require('crypto');

/*
 * Alteração segura das regras de imposto (docs/contador/01_decisoes.md, etapa 4): funções puras (vigência, comprovante
 * da simulação, quando exige aprovação ou avisa, comparação das notas). O fluxo está em index.js.
 */

const SITUACOES = {
	AGUARDANDO_APROVACAO: 'Aguardando aprovação', PROGRAMADA: 'Programada', APLICADA: 'Aplicada', RECUSADA: 'Recusada', CANCELADA: 'Cancelada', ERRO: 'Não aplicada',
};
const PENDENTES = ['AGUARDANDO_APROVACAO', 'PROGRAMADA'];
const MAXIMO_DIAS = 730;
const VALIDADE_SIMULACAO_MS = 2 * 60 * 60 * 1000;

const hoje = (agora = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(agora);
const dataBr = (d) => String(d || '').slice(0, 10).split('-').reverse().join('/');
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

function dataValida(v) {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) return false;
	const d = new Date(`${v}T00:00:00Z`);
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** Início da vigência pedido pela tela: { inicio, futura } ou { erro }. Vazio = hoje; data passada é recusada. */
function vigencia(v, dia = hoje()) {
	if (v === null || v === undefined || v === '') return { inicio: dia, futura: false };
	if (!dataValida(v)) return { erro: 'Informe uma data de início válida.' };
	if (v < dia) return { erro: 'A regra não pode começar a valer numa data passada: as notas já lançadas não são recalculadas.' };
	if ((Date.parse(v) - Date.parse(dia)) / 86400000 > MAXIMO_DIAS) return { erro: 'A data de início pode ser de no máximo dois anos à frente.' };
	return { inicio: v, futura: v > dia };
}

/** JSON com as chaves em ordem (o mesmo conteúdo dá sempre o mesmo texto). */
function estavel(v) {
	if (v instanceof Date) return JSON.stringify(v);
	if (Array.isArray(v)) return `[${v.map(estavel).join(',')}]`;
	if (v && typeof v === 'object') return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${estavel(v[k])}`).join(',')}}`;
	return JSON.stringify(v === undefined ? null : v);
}
const resumo = (v) => crypto.createHash('sha256').update(estavel(v)).digest('hex');

const assinar = (texto) => {
	if (!process.env.SECRET) throw new Error('SECRET não configurado.');
	return crypto.createHmac('sha256', `simulacao-regra:${process.env.SECRET}`).update(texto).digest('hex');
};

/**
 * Comprovante de que este usuário simulou exatamente esta regra. `dados` = a regra normalizada: mudar qualquer campo
 * depois de simular invalida o comprovante. Vale por 2 horas; `banco` impede usá-lo em outra empresa.
 */
function comprovante({ usuario, banco, imposto, codigo, dados }, agora = Date.now()) {
	const validade = agora + VALIDADE_SIMULACAO_MS;
	return `${validade}.${assinar([validade, usuario, banco, imposto, codigo || 0, resumo(dados)].join('|'))}`;
}
function comprovanteValido(texto, { usuario, banco, imposto, codigo, dados }, agora = Date.now()) {
	const m = /^(\d{13})\.([0-9a-f]{64})$/.exec(String(texto || ''));
	if (!m || Number(m[1]) < agora) return false;
	const certo = assinar([m[1], usuario, banco, imposto, codigo || 0, resumo(dados)].join('|'));
	return crypto.timingSafeEqual(Buffer.from(certo), Buffer.from(m[2]));
}

/** Quem altera: 'SUPERVISOR' (e acesso restrito), 'CONTADOR' ou 'INTERNO'. */
function perfil(req) {
	if (req.contador) return 'CONTADOR';
	return req.restrito || req.supervisor === 'S' ? 'SUPERVISOR' : 'INTERNO';
}
/** Parâmetro regra_imposto_aprovacao: NAO_EXIGIR, CONTADOR ou TODOS (supervisor nunca precisa). */
const exigeAprovacao = (parametro, quem) => quem !== 'SUPERVISOR' && (parametro === 'TODOS' || (parametro === 'CONTADOR' && quem === 'CONTADOR'));
/** Parâmetro regra_imposto_aviso: CONTADOR (padrão), TODOS ou NENHUM. */
const deveAvisar = (parametro, quem) => parametro === 'TODOS' || (parametro !== 'NENHUM' && quem === 'CONTADOR');

/** A regra gravada, sem o que muda sozinho (data da última gravação e sincronismo). */
function semDatas(bruta) {
	if (!bruta) return null;
	const { DATA_REGRA, DATA_RECADASTRO, SINCRONIZADO, ...colunas } = bruta.colunas || {};
	return { ...bruta, colunas };
}
const mesmaRegra = (a, b) => resumo(semDatas(a)) === resumo(semDatas(b));

/* ------------------------------------------------------------------ comparação das notas */

const IMPOSTOS = {
	icms: 'ICMS', st: 'ICMS-ST', ipi: 'IPI', ii: 'II', fcp: 'FCP', difal: 'DIFAL', pis: 'PIS', cofins: 'Cofins', csll: 'CSLL', iss: 'ISS',
	previdencia: 'Contribuição previdenciária', ibs: 'IBS', cbs: 'CBS', total: 'Total da nota',
};

/** Valores de imposto de uma nota, do resultado de tributacao/calcular. */
function valoresDaNota(resultado) {
	const p = (resultado && resultado.produtos && resultado.produtos.totais) || {};
	const s = (resultado && resultado.servicos && resultado.servicos.totais) || {};
	const total = (resultado && resultado.total) || {};
	const ic = total.ibscbs || {};
	const valor = (x) => Number(x && typeof x === 'object' ? x.valor : x) || 0;
	return {
		icms: r2(p.icms), st: r2(p.icmsSt), ipi: r2(p.ipi), ii: r2(p.ii), fcp: r2(valor(p.fcp) + valor(p.fcpSt)), difal: r2(valor(p.difal) + valor(p.fcpDestino)),
		pis: r2(valor(p.pis) + valor(s.pis)), cofins: r2(valor(p.cofins) + valor(s.cofins)), csll: r2(s.csll), iss: r2(s.iss),
		previdencia: r2(s.contribuicaoPrevidenciaria), ibs: r2(valor(ic.ibsEstadual) + valor(ic.ibsMunicipal)), cbs: r2(valor(ic.cbs)), total: r2(total.total),
	};
}

/** Dados fiscais dos itens (CST, CFOP, alíquotas, bases) sem o código da regra aplicada, para saber se algo mais mudou. */
function dadosDosItens(calculo) {
	const { produtos = [], servicos = [] } = (calculo && calculo.previsto) || {};
	const limpar = (o) => Object.fromEntries(Object.entries(o || {}).filter(([k]) => !/REGRA/i.test(k)));
	return [...produtos, ...servicos].map((i) => ({ item: i.item, colunas: limpar(i.colunas), tributos: limpar(i.tributos) }));
}

/**
 * CFOP que as regras escolhem para cada item. As colunas previstas trazem o CFOP gravado na nota, que prevalece, e por
 * isso não mostram a mudança de uma regra de CFOP.
 */
function cfopsDosItens(calculo) {
	const { produtos, servicos } = (calculo && calculo.resultado) || {};
	const de = (parte) => ((parte && parte.itens) || []).map((i) => (i.regras && i.regras.cfop && i.regras.cfop.cfopFormatado) || '');
	return [...de(produtos), ...de(servicos)];
}
/** Trocas de CFOP entre os dois cálculos, sem repetir: [{ antes: '5.102', depois: '5.405' }]. */
function cfopsMudados(antes, depois) {
	const a = cfopsDosItens(antes);
	const trocas = new Map();
	cfopsDosItens(depois).forEach((novo, i) => { if ((a[i] || '') !== novo) trocas.set(`${a[i]}|${novo}`, { antes: a[i] || '', depois: novo }); });
	return [...trocas.values()];
}

/** Valores arredondados de todos os impostos (os não informados ficam zerados). */
const valores = (v) => Object.fromEntries(Object.keys(IMPOSTOS).map((k) => [k, r2(v[k])]));

/** Compara os valores (e os dados fiscais) de um documento: { mudou, so_dados, antes, depois, diferencas: { pis: 1.5 } }. */
function comparar(a, d, dadosAntes, dadosDepois) {
	const diferencas = {};
	for (const k of Object.keys(IMPOSTOS)) {
		const dif = r2(d[k] - a[k]);
		if (dif) diferencas[k] = dif;
	}
	const temDiferenca = Object.keys(diferencas).length > 0;
	const mudou = temDiferenca || resumo(dadosAntes) !== resumo(dadosDepois);
	return { mudou, so_dados: mudou && !temDiferenca, antes: a, depois: d, diferencas };
}

/** Compara o cálculo de uma nota com a regra atual e com a nova: o de `comparar` e as trocas de CFOP. */
function compararNota(antes, depois) {
	const cfops = cfopsMudados(antes, depois);
	return { ...comparar(valoresDaNota(antes.resultado), valoresDaNota(depois.resultado), [dadosDosItens(antes), []], [dadosDosItens(depois), cfops]), cfops };
}

/** Soma por imposto das notas comparadas; só os que têm valor antes ou depois. */
function totalizar(notas) {
	return Object.entries(IMPOSTOS).map(([imposto, rotulo]) => {
		const antes = r2(notas.reduce((t, n) => t + n.antes[imposto], 0));
		const depois = r2(notas.reduce((t, n) => t + n.depois[imposto], 0));
		return { imposto, rotulo, antes, depois, diferenca: r2(depois - antes) };
	}).filter((x) => x.antes || x.depois);
}

module.exports = {
	SITUACOES, PENDENTES, IMPOSTOS, hoje, dataBr, dataValida, vigencia, resumo, comprovante, comprovanteValido, perfil, exigeAprovacao, deveAvisar,
	mesmaRegra, valores, valoresDaNota, comparar, compararNota, totalizar,
};
