const catalogo = require('./catalogo');
const { calcular } = require('./calcular');
const c = require('./comum');

/*
 * BI > Planejamento estratégico: foto diária do valor de cada indicador (principal.pe_valor_diario).
 *
 * A foto de um dia é o acumulado do mês até aquele dia (do dia 1 até `data`), para o perfil de negócio da empresa.
 * É dela que sai o histórico do painel: a última foto de cada mês é o valor do mês.
 *
 *   gravar({ filial, data, chaves? })   calcula e grava (ou regrava) a foto de uma empresa num dia;
 *   gravarTodas({ data? })              todas as empresas ativas com perfil que tem modelo (padrão: o dia de ontem,
 *                                       que já fechou). É a rotina agendada (cron.js), uma vez por madrugada;
 *   ultimasPorMes(filial, de, ate)      última foto de cada mês, por indicador (leitura do painel).
 *
 * Só os indicadores com cálculo são fotografados (os pendentes não têm valor), ativos ou não na empresa: reativar um
 * indicador não deixa buraco no histórico. Indicador cujo cálculo deu erro não é gravado (fica para a próxima vez).
 * Valor vazio (sem base no período) é gravado como NULL.
 */

/** Chaves dos indicadores do perfil que têm cálculo. */
const calculaveis = (perfil) => catalogo.doPerfil(perfil).filter((i) => typeof i.calculo === 'function').map((i) => i.chave);

/** Grava (upsert) os valores de um dia. `resultados` é a lista de calcular(); os com erro ficam de fora. */
async function gravarValores({ filial, data, resultados }) {
	const bons = resultados.filter((r) => !r.erro);
	if (!bons.length) return 0;
	const replacements = { filial, data };
	const linhas = bons.map((r, i) => {
		replacements[`c${i}`] = r.chave;
		replacements[`v${i}`] = r.valor;
		return `(:filial, :c${i}, :data, :v${i}, NOW())`;
	});
	await c.executar(`
		INSERT INTO ${c.PRI}.pe_valor_diario (FILIAL, INDICADOR, DATA, VALOR, CALCULADO_EM) VALUES ${linhas.join(', ')}
		ON DUPLICATE KEY UPDATE VALOR = VALUES(VALOR), CALCULADO_EM = VALUES(CALCULADO_EM)`, replacements);
	return bons.length;
}

/**
 * Foto de uma empresa num dia: o acumulado do mês até `data`.
 * Devolve { filial, data, perfil, gravados, valores: Map chave -> valor, erros: [{ chave, erro }] }.
 * Empresa sem perfil, ou com perfil ainda sem modelo, não grava nada (perfil null ou gravados 0).
 */
async function gravar({ filial, data, chaves, perfil } = {}) {
	const empresa = c.lerFilial(filial);
	if (!c.dataValida(data)) throw new c.ErroValidacao('Informe o dia da foto (AAAA-MM-DD).');
	const chavePerfil = perfil || (await c.perfilDaEmpresa(empresa)).perfil?.chave || null;
	const vazio = { filial: empresa, data, perfil: chavePerfil, gravados: 0, valores: new Map(), erros: [] };
	if (!chavePerfil || !catalogo.PERFIS_DISPONIVEIS.includes(chavePerfil)) return vazio;
	const pedidas = calculaveis(chavePerfil).filter((k) => !Array.isArray(chaves) || chaves.includes(k));
	if (!pedidas.length) return vazio;

	const resultados = await calcular({ perfil: chavePerfil, filial: empresa, inicio: c.primeiroDia(data.slice(0, 7)), fim: data, chaves: pedidas });
	const gravados = await gravarValores({ filial: empresa, data, resultados });
	return {
		...vazio,
		gravados,
		valores: new Map(resultados.filter((r) => !r.erro).map((r) => [r.chave, r.valor])),
		erros: resultados.filter((r) => r.erro).map((r) => ({ chave: r.chave, erro: r.erro })),
	};
}

/** Dia anterior a hoje ('AAAA-MM-DD'). */
function ontem() {
	const d = new Date(`${c.hoje()}T12:00:00`);
	d.setDate(d.getDate() - 1);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Foto de todas as empresas ativas do banco cujo perfil tem modelo de indicadores. O erro de uma empresa não impede
 * as outras. Base sem a coluna do perfil (script ainda não aplicado): nada a fazer.
 */
async function gravarTodas({ data = ontem() } = {}) {
	if (!(await require('../../parametro/perfil_negocio').existe())) return [];
	const empresas = await c.consultar(`
		SELECT FILIAL filial, PERFIL_NEGOCIO perfil FROM ${c.PRI}.empresas
		 WHERE PERFIL_NEGOCIO IN (:perfis) AND IFNULL(SITUACAO, 'A') <> 'I' ORDER BY FILIAL`, { perfis: catalogo.PERFIS_DISPONIVEIS });
	const feitas = [];
	for (const e of empresas) {
		try {
			const r = await gravar({ filial: Number(e.filial), data, perfil: e.perfil });
			if (r.erros.length) console.error(`[Planejamento estratégico] Foto de ${data}, empresa ${e.filial}: ${r.erros.length} indicador(es) com erro (${r.erros.map((x) => `${x.chave}: ${x.erro}`).join(' | ').slice(0, 500)})`);
			feitas.push({ filial: r.filial, data, perfil: r.perfil, gravados: r.gravados, erros: r.erros.length });
		} catch (erro) {
			console.error(`[Planejamento estratégico] Foto de ${data}, empresa ${e.filial}:`, erro.message || erro);
			feitas.push({ filial: Number(e.filial), data, perfil: e.perfil, gravados: 0, erros: 1 });
		}
	}
	return feitas;
}

/**
 * Última foto de cada mês entre duas competências, por indicador: Map 'AAAA-MM' -> Map chave -> valor | null.
 * Indicador sem foto no mês não aparece no Map do mês.
 */
async function ultimasPorMes(filial, de, ate) {
	const periodo = { filial, de: c.primeiroDia(de), ate: c.ultimoDia(ate) };
	const linhas = await c.consultar(`
		SELECT v.INDICADOR chave, DATE_FORMAT(v.DATA, '%Y-%m') competencia, v.VALOR valor
		  FROM ${c.PRI}.pe_valor_diario v
		  JOIN (SELECT INDICADOR, MAX(DATA) DATA FROM ${c.PRI}.pe_valor_diario
		         WHERE FILIAL = :filial AND DATA BETWEEN :de AND :ate
		         GROUP BY INDICADOR, DATE_FORMAT(DATA, '%Y-%m')) u ON u.INDICADOR = v.INDICADOR AND u.DATA = v.DATA
		 WHERE v.FILIAL = :filial AND v.DATA BETWEEN :de AND :ate`, periodo);
	const meses = new Map();
	for (const l of linhas) {
		if (!meses.has(l.competencia)) meses.set(l.competencia, new Map());
		meses.get(l.competencia).set(l.chave, c.numero(l.valor));
	}
	return meses;
}

module.exports = { calculaveis, gravarValores, gravar, gravarTodas, ultimasPorMes, ontem };
