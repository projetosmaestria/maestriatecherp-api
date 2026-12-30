const bancoEmpresa = require('../../../utils/banco_empresa');
const { calcular } = require('./calcular');
const foto = require('./foto');
const c = require('./comum');

/*
 * BI > Planejamento estratégico: painel dos indicadores de uma empresa numa competência (GET /bi/planejamento/painel).
 *
 * De onde vem o valor de cada mês:
 *   - mês atual: calculado na hora, do dia 1 até hoje;
 *   - meses anteriores: a última foto do mês (principal.pe_valor_diario, gravada toda madrugada por foto.js). Mês
 *     passado sem foto de um indicador é calculado uma vez, com o mês cheio, e gravado como foto do último dia do
 *     mês: a abertura seguinte só lê;
 *   - meses futuros: sem valor.
 * O histórico são os 12 meses até a competência pedida, do mais antigo para o mais novo.
 *
 * Só entram os indicadores que a empresa acompanha (pe_indicador.ATIVO <> 'N'; sem linha, o indicador está ativo), e
 * as ligações de influência só para indicadores que também estão no painel.
 */

const MESES_HISTORICO = 12;
const ESPERA_APOS_ERRO = 30 * 60 * 1000; // cálculo que falhou num mês fechado só é tentado de novo depois disto

// Por empresa (banco): cálculos de mês fechado em andamento (duas aberturas ao mesmo tempo calculam uma vez só) e
// os que falharam há pouco
const memoria = bancoEmpresa.porEmpresa(() => ({ andamento: new Map(), falhas: new Map() }));

/** Valores de um mês fechado: as fotos que existem e, para o que falta, o cálculo do mês cheio (gravado). */
async function mesFechado({ filial, perfil, competencia, chaves, fotos }) {
	const valores = new Map(fotos || []);
	const { andamento, falhas } = memoria();
	const agora = Date.now();
	const faltam = chaves.filter((k) => !valores.has(k) && !(agora - (falhas.get(`${filial}|${competencia}|${k}`) || 0) < ESPERA_APOS_ERRO));
	if (!faltam.length) return valores;

	const marca = `${filial}|${competencia}|${[...faltam].sort().join(',')}`;
	if (!andamento.has(marca)) {
		andamento.set(marca, foto.gravar({ filial, data: c.ultimoDia(competencia), chaves: faltam, perfil }).finally(() => andamento.delete(marca)));
	}
	try {
		const r = await andamento.get(marca);
		for (const [chave, valor] of r.valores) valores.set(chave, valor);
		for (const e of r.erros) falhas.set(`${filial}|${competencia}|${e.chave}`, agora);
		if (r.erros.length) console.error(`[Planejamento estratégico] Empresa ${filial}, ${competencia}: ${r.erros.map((e) => `${e.chave}: ${e.erro}`).join(' | ').slice(0, 500)}`);
	} catch (erro) {
		// O painel abre mesmo sem conseguir completar o histórico
		console.error(`[Planejamento estratégico] Empresa ${filial}, histórico de ${competencia}:`, erro.message || erro);
	}
	return valores;
}

/** Valores do mês atual, calculados na hora (do dia 1 até hoje). */
async function mesAtual({ filial, perfil, competencia, chaves }) {
	const resultados = await calcular({ perfil, filial, inicio: c.primeiroDia(competencia), fim: c.hoje(), chaves });
	const erros = resultados.filter((r) => r.erro);
	if (erros.length) console.error(`[Planejamento estratégico] Empresa ${filial}, ${competencia}: ${erros.map((e) => `${e.chave}: ${e.erro}`).join(' | ').slice(0, 500)}`);
	return new Map(resultados.filter((r) => !r.erro).map((r) => [r.chave, r.valor]));
}

/** Map competência -> Map chave -> valor, para os meses pedidos (um mês depois do outro, para não pesar no banco). */
async function valoresDosMeses({ filial, perfil, meses, chaves }) {
	const atual = c.hoje().slice(0, 7);
	const porMes = new Map(meses.map((m) => [m, new Map()]));
	if (!chaves.length) return porMes;
	const fechados = meses.filter((m) => m < atual);
	const fotos = fechados.length ? await foto.ultimasPorMes(filial, fechados[0], fechados[fechados.length - 1]) : new Map();
	for (const competencia of meses) {
		if (competencia > atual) continue;
		porMes.set(competencia, competencia === atual
			? await mesAtual({ filial, perfil, competencia, chaves })
			: await mesFechado({ filial, perfil, competencia, chaves, fotos: fotos.get(competencia) }));
	}
	return porMes;
}

const SITUACOES = { NA_META: 'na_meta', ATENCAO: 'atencao', FORA_DA_META: 'fora_da_meta', SEM_META: 'sem_meta', SEM_DADOS: 'sem_dados', PENDENTE: 'pendentes' };

/** Contagem das situações por nível de gestão, na ordem dos níveis. */
function resumir(indicadores) {
	return c.NIVEIS.map(({ chave: nivel }) => {
		const linha = { nivel, total: 0, na_meta: 0, atencao: 0, fora_da_meta: 0, sem_meta: 0, sem_dados: 0, pendentes: 0 };
		for (const i of indicadores) {
			if (i.nivel !== nivel) continue;
			linha.total++;
			linha[SITUACOES[i.situacao]]++;
		}
		return linha;
	});
}

/** Painel da empresa na competência ('AAAA-MM'; padrão: o mês atual). Erros de validação e de acesso vêm com `status`. */
async function painel(req, { filial: filialPedida, competencia: pedida } = {}) {
	const filial = c.lerFilial(filialPedida);
	const competencia = pedida === undefined || pedida === null || pedida === '' ? c.hoje().slice(0, 7) : pedida;
	if (!c.competenciaValida(competencia)) throw new c.ErroValidacao('Competência inválida: use o formato AAAA-MM.');
	await c.conferirEmpresa(req, filial);

	const { perfil, disponivel, modelo } = await c.perfilDaEmpresa(filial);
	const atual = c.hoje().slice(0, 7);
	const resposta = {
		filial, competencia,
		inicio: c.primeiroDia(competencia),
		fim: competencia === atual ? c.hoje() : c.ultimoDia(competencia),
		perfil, perfil_disponivel: disponivel,
		niveis: c.NIVEIS, perspectivas: c.PERSPECTIVAS,
		indicadores: [], resumo: resumir([]),
	};
	if (!disponivel) return resposta;

	const [config, metas, pesos] = await Promise.all([c.lerIndicadores(filial), c.lerMetas(filial, competencia, competencia), c.lerPesos(filial)]);
	const ativos = modelo.filter((i) => (config.get(i.chave) || {}).ativo !== 'N');
	const noPainel = new Set(ativos.map((i) => i.chave));
	const meses = Array.from({ length: MESES_HISTORICO }, (_, k) => c.somarCompetencia(competencia, k - (MESES_HISTORICO - 1)));
	const chaves = ativos.filter((i) => typeof i.calculo === 'function').map((i) => i.chave);
	const porMes = await valoresDosMeses({ filial, perfil: perfil.chave, meses, chaves });
	const valorDe = (mes, chave) => { const v = porMes.get(mes).get(chave); return v === undefined ? null : v; };

	resposta.indicadores = ativos.map((i) => {
		const valor = valorDe(competencia, i.chave);
		const meta = c.numero((metas.get(i.chave) || {})[competencia]);
		return {
			chave: i.chave, nome: i.nome, nivel: i.nivel, perspectiva: i.perspectiva, unidade: i.unidade, sentido: i.sentido,
			area: i.area, origem: i.origem, formula: i.formula, modulo: i.modulo || null,
			responsavel: (config.get(i.chave) || {}).responsavel || null,
			valor, meta,
			atingimento: c.atingimento(valor, meta, i.sentido),
			situacao: c.situacao(i, valor, meta),
			pendente: typeof i.calculo === 'function' ? null : (i.pendente || null),
			influencia: Object.entries(i.influencia || {}).filter(([destino]) => noPainel.has(destino)).map(([destino, padrao]) => {
				const daEmpresa = pesos.get(`${i.chave}>${destino}`);
				return { destino, peso: daEmpresa === undefined ? padrao : daEmpresa, padrao: daEmpresa === undefined };
			}),
			historico: meses.map((mes) => ({ competencia: mes, valor: valorDe(mes, i.chave) })),
		};
	});
	resposta.resumo = resumir(resposta.indicadores);
	return resposta;
}

module.exports = { painel, resumir, valoresDosMeses, MESES_HISTORICO };
