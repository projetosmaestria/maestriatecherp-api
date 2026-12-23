const banco = require('./banco');
const { num } = require('./numero');
const regraCfop = require('./regras/cfop');
const regraCofins = require('./regras/cofins');
const regraIssqn = require('./regras/issqn');
const regraContribuicao = require('./regras/contribuicao_previdenciaria');
const regraIbsCbs = require('./regras/ibscbs');
const rateio = require('./calculo/rateio');
const servicoCalc = require('./calculo/servico');
const digitados = require('./digitados');

/*
 * Cálculo dos itens de SERVIÇO de uma operação (etapa 3): carrega o cadastro dos serviços, busca as regras de cada
 * linha (CFOP, PIS/COFINS/CSLL família 'S', ISSQN, contribuição previdenciária, IBS/CBS pelo serviço — decisão 10), lê
 * os parâmetros e aplica o cálculo puro de calculo/servico.js. Só leitura no banco; não grava nada. Molde: produtos.js.
 *
 * O endpoint (etapa 5) fica em calcular.js.
 */

const texto = (v) => String(v === null || v === undefined ? '' : v).trim();
const campo = (item, ...nomes) => {
	for (const n of nomes) if (item[n] !== undefined && item[n] !== null && item[n] !== '') return item[n];
	return undefined;
};
const informado = (v) => v !== undefined && v !== null && v !== '';

/**
 * Parâmetros do cálculo de serviços (somente leitura):
 * - `parametros.IRRF` e `parametros.INSS` (alíquotas das retenções da nota; ZCAD_PARAIRRF/ZCAD_PARAINSS do desktop);
 * - `transacoes.CUSTO_CORTESIA_SERV / CUSTO_GARANTIA_SERV / CUSTO_REPASSE_SERV` (linhas de cortesia, garantia e repasse
 *   entram no total e nos tributos).
 * Valores em `informados` têm prioridade (testes, simulação).
 */
async function lerParametros(ctx, informados = {}, transaction = null) {
	const p = { ...informados };
	if (p.aliquotaIrrf === undefined || p.aliquotaInss === undefined) {
		const linha = await banco.primeira(`SELECT IRRF, INSS FROM ${banco.PRI()}.parametros LIMIT 1`, {}, transaction);
		if (p.aliquotaIrrf === undefined) p.aliquotaIrrf = num(linha && linha.IRRF);
		if (p.aliquotaInss === undefined) p.aliquotaInss = num(linha && linha.INSS);
	}
	if (p.custeio === undefined) {
		const t = ctx.transacao || {};
		const linha = t.codigo > 0
			? await banco.primeira(
				`SELECT CUSTO_CORTESIA_SERV, CUSTO_GARANTIA_SERV, CUSTO_REPASSE_SERV FROM ${banco.PRI()}.transacoes WHERE FILIAL = :filial AND CODIGO = :codigo`,
				{ filial: Number(ctx.empresaId) || 0, codigo: t.codigo }, transaction)
			: null;
		const s = (c) => texto(linha && linha[c]).toUpperCase().charAt(0) === 'S';
		p.custeio = { cortesia: s('CUSTO_CORTESIA_SERV'), garantia: s('CUSTO_GARANTIA_SERV'), repasse: s('CUSTO_REPASSE_SERV') };
	}
	return p;
}

/** Cadastro dos serviços (Map código → { codigo, grupo, itemLista }). Serviço inexistente fica fora do Map. */
async function carregarServicos(codigos, { transaction = null } = {}) {
	const lista = [...new Set((codigos || []).map(Number).filter((c) => c > 0))];
	const mapa = new Map();
	if (!lista.length) return mapa;
	const linhas = await banco.consultar(
		`SELECT CODIGO, GRUPO, CODIGO_LISTA_SERVICO FROM ${banco.PUB()}.cad_serv WHERE CODIGO IN (:lista)`, { lista }, transaction);
	for (const l of linhas) {
		mapa.set(Number(l.CODIGO), { codigo: Number(l.CODIGO), grupo: Number(l.GRUPO) || 0, itemLista: Number(l.CODIGO_LISTA_SERVICO) || 0 });
	}
	return mapa;
}

/** Regras "sem regra" de todos os impostos do serviço. */
function semRegras() {
	return {
		cfop: { ...regraCfop.SEM_CFOP }, cofins: regraCofins.semRegra(), issqn: regraIssqn.semRegra(),
		contribuicao: regraContribuicao.semRegra(), ibscbs: { ...regraIbsCbs.SEM_REGRA },
	};
}

/**
 * Busca as regras da linha: CFOP → PIS/COFINS/CSLL (com o CFOP) → ISSQN (com o município de incidência) → contribuição
 * previdenciária → IBS/CBS (serviço, item da lista do cadastro ou do cabeçalho, NBS do item ou do cabeçalho).
 */
async function buscarRegras(ctx, servico, { transaction = null, municipioIncidencia = 0, itemListaServico = 0, nbs = 0, cnae = 0, data = null, cache = null } = {}) {
	const s = { codigo: servico.codigo, grupo: servico.grupo };
	const cfop = await regraCfop.buscar(ctx, { servico: s }, { transaction });
	const cofins = await regraCofins.buscar(ctx, { servico: s, cfopId: cfop.regraId }, { transaction });
	const issqn = await regraIssqn.buscar(ctx, { servico: s, municipioIncidencia }, { transaction });
	const contribuicao = await regraContribuicao.buscar(ctx, { servico: s }, { transaction, cnae, dataEmissao: data });
	const ibscbs = await regraIbsCbs.buscar(ctx, {
		servico: { codigo: servico.codigo, itemLista: servico.itemLista || Number(itemListaServico) || 0, nbs: Number(nbs) || 0 },
	}, { transaction, cache });
	return { cfop, cofins, issqn, contribuicao, ibscbs };
}

/**
 * Calcula os impostos dos itens de serviço e as retenções da nota.
 * @param {object} ctx cabeçalho de contexto.montarCabecalho / carregarCabecalho
 * @param {object[]} itens `{ servico (código), quantidade, valorUnitario | valor_unitario, valor? | total?, desconto?,
 *   status? (A, C, G, D, P; padrão A), percentualServico? (percentual que forma a base do ISS), nbs?,
 *   tributosDigitados? (ISS e/ou PIS/COFINS digitados: digitados.servicoDigitado) }`
 * @param {object} [opcoes]
 * @param {object} [opcoes.transaction] transação do Sequelize (só leitura)
 * @param {object} [opcoes.parametros] `{ aliquotaIrrf, aliquotaInss, custeio: { cortesia, garantia, repasse } }`; os
 *   que faltarem são lidos do banco
 * @param {object} [opcoes.cabecalho] `{ desconto, deducoesIss }` do cabeçalho: o desconto é rateado entre as linhas
 *   consideradas (como o dos produtos); a dedução do ISS entre as linhas com ISS
 * @param {number} [opcoes.municipioIncidenciaIss] IBGE do município de incidência do ISS (D10: só ISS e percentual)
 * @param {'P'|'T'} [opcoes.responsavelRetencaoIss] PRESTADOR / TOMADOR (prevalece sobre a regra, D9)
 * @param {object} [opcoes.subtrair] caixas `{ iss, inss, irrf, csll }` (decisão 8: só decidem o que sai do total)
 * @param {object} [opcoes.valores] `{ inss, irrf }` retidos digitados na nota (R$), no lugar das alíquotas dos parâmetros
 * @param {boolean} [opcoes.tributos] false = caixa "Tributos" desmarcada (sem ISS, PIS/COFINS/CSLL e retenções; o IBS/CBS
 *   continua pela regra — ponto 14 do fiscal)
 * @param {number} [opcoes.itemListaServico] item da lista do cabeçalho (vale para o serviço sem item no cadastro)
 * @param {number} [opcoes.nbs] NBS do cabeçalho (`lista_servicos_nbs.ID`; vale para a linha sem NBS)
 * @param {number} [opcoes.cnae] CNAE para a regra de contribuição previdenciária
 * @param {boolean} [opcoes.manterPercentualComMunicipioIncidencia] D7 / ponto 10 do fiscal: percentual do cliente no
 *   município de incidência (padrão true); false = zera, como o desktop
 * @param {string|Date} [opcoes.data] data da emissão (vigência da contribuição previdenciária)
 * @param {object} [opcoes.regras] Map código do serviço → regras já buscadas (pula a busca; testes e conferência)
 * @param {object} [opcoes.percentuais] Map código do cliente|IBGE → percentual (pula a leitura de cidades_cliente)
 * @returns {Promise<{ itens: object[], totais: object, avisos: string[] }>}
 */
async function calcularServicos(ctx, itens, opcoes = {}) {
	const { transaction = null, cabecalho = {}, data = null } = opcoes;
	const avisos = [];
	const avisar = (m) => { if (!avisos.includes(m)) avisos.push(m); };
	const lista = itens || [];
	const parametros = await lerParametros(ctx, opcoes.parametros || {}, transaction);
	const calculaTributos = (!ctx.transacao || ctx.transacao.calculaTributos !== false) && opcoes.tributos !== false;
	if (ctx.transacao && ctx.transacao.calculaTributos === false) avisar(`A transação ${ctx.transacao.codigo} não calcula tributos`);
	const saida = !ctx.transacao || ctx.transacao.entSai !== 'E';
	const municipioIncidencia = Number(opcoes.municipioIncidenciaIss) || 0;

	const codigos = lista.map((it) => Number(campo(it, 'servico', 'servico_id', 'servicoId')) || 0);
	const servicos = await carregarServicos(codigos, { transaction });

	// Valores da linha e rateio do desconto do cabeçalho entre as consideradas
	const base = lista.map((it) => {
		const quantidade = num(campo(it, 'quantidade'));
		const valorUnitario = num(campo(it, 'valorUnitario', 'valor_unitario'));
		const v = campo(it, 'valor', 'total');
		return {
			quantidade, valorUnitario, valor: v !== undefined ? num(v) : quantidade * valorUnitario,
			desconto: num(campo(it, 'desconto', 'valor_desconto')),
			considerado: servicoCalc.linhaConsiderada(campo(it, 'status', 'aprovacao'), parametros.custeio),
		};
	});
	if (informado(cabecalho.desconto)) {
		const partes = rateio.ratearDesconto(base.map((b) => (b.considerado ? b.valor : 0)), cabecalho.desconto);
		partes.forEach((p, i) => { base[i].desconto = p; });
	}

	// Regras de cada linha (uma busca por serviço)
	const cache = opcoes.regras instanceof Map ? opcoes.regras : new Map();
	const cacheIbsCbs = new Map();
	const regrasLinhas = [];
	for (let i = 0; i < lista.length; i += 1) {
		const servico = servicos.get(codigos[i]);
		if (!servico) {
			avisar(`Serviço ${codigos[i]} não encontrado: item ${i + 1} sem impostos`);
			regrasLinhas.push(semRegras());
			continue;
		}
		if (!base[i].considerado) {
			regrasLinhas.push(semRegras());
			continue;
		}
		const nbs = Number(campo(lista[i], 'nbs')) || Number(opcoes.nbs) || 0;
		if (!calculaTributos) {
			// Ponto 14 do fiscal: sem tributos, só a regra de IBS/CBS (o grupo vai no XML de toda NF-e)
			const doMapa = cache.get(`${codigos[i]}|${nbs}`) || cache.get(codigos[i]);
			const ibscbs = doMapa ? (doMapa.ibscbs || { ...regraIbsCbs.SEM_REGRA }) : await regraIbsCbs.buscar(ctx, {
				servico: { codigo: servico.codigo, itemLista: servico.itemLista || Number(opcoes.itemListaServico) || 0, nbs },
			}, { transaction, cache: cacheIbsCbs });
			regrasLinhas.push({ ...semRegras(), ibscbs });
			continue;
		}
		const chave = `${codigos[i]}|${nbs}`;
		if (!cache.has(chave) && !cache.has(codigos[i])) {
			cache.set(chave, await buscarRegras(ctx, servico, {
				transaction, municipioIncidencia, itemListaServico: opcoes.itemListaServico, nbs, cnae: opcoes.cnae, data, cache: cacheIbsCbs,
			}));
		}
		regrasLinhas.push(cache.get(chave) || cache.get(codigos[i]));
	}

	// Impostos digitados na linha (ISS e/ou PIS/COFINS): por cima da regra, só nas linhas que calculam tributos
	lista.forEach((it, i) => {
		if (!it.tributosDigitados || !base[i].considerado) return;
		if (calculaTributos) regrasLinhas[i] = digitados.regrasDoServico(regrasLinhas[i], it.tributosDigitados);
		// O IBS/CBS é calculado mesmo sem tributos (ponto 14 do fiscal)
		if (it.tributosDigitados.ibscbs) regrasLinhas[i] = { ...regrasLinhas[i], ibscbs: it.tributosDigitados.ibscbs };
	});

	// Percentual de serviço (base do ISS): informado, ou o do cliente no município de destino (cidades_cliente)
	const percentuais = [];
	for (let i = 0; i < lista.length; i += 1) {
		const issDigitado = lista[i].tributosDigitados && lista[i].tributosDigitados.iss;
		const informadoLinha = (issDigitado && num(issDigitado.percentualBase)) || num(campo(lista[i], 'percentualServico', 'percentual_servico'));
		let cadastro = 0;
		// Ponto 10 do fiscal: o padrão é usar o percentual do cliente no município de incidência (false = como o desktop)
		const manter = opcoes.manterPercentualComMunicipioIncidencia !== false;
		const ibge = (manter && municipioIncidencia) || Number(ctx.destino && ctx.destino.ibge) || 0;
		if (saida && !(informadoLinha > 0) && (!municipioIncidencia || manter) && calculaTributos && base[i].considerado && ctx.clienteId > 0 && ibge > 0) {
			const chave = `${ctx.clienteId}|${ibge}`;
			if (opcoes.percentuais instanceof Map && opcoes.percentuais.has(chave)) cadastro = num(opcoes.percentuais.get(chave));
			else cadastro = (await regraIssqn.percentualServico(ctx.clienteId, ibge, { transaction })).percentualServico;
		}
		percentuais.push(servicoCalc.percentualDaLinha({
			informado: informadoLinha, cadastro, saida, municipioIncidencia,
			manterComMunicipioIncidencia: manter,
		}));
	}

	// Dedução do ISS do cabeçalho: rateada entre as linhas com ISS, pela base do ISS
	const basesIss = base.map((b, i) => (b.considerado && calculaTributos
		? servicoCalc.baseIssAntesDeducao(b.valor - b.desconto, percentuais[i]) : 0));
	const deducoes = servicoCalc.ratearDeducao(basesIss, regrasLinhas.map((r) => num(r.issqn && r.issqn.aliquota)), cabecalho.deducoesIss);

	const resultados = lista.map((it, i) => ({
		item: i + 1,
		servico: codigos[i],
		...servicoCalc.calcularServicoItem(
			{ ...base[i], percentualServico: percentuais[i], deducaoIss: deducoes[i] },
			regrasLinhas[i],
			{ calculaTributos, responsavelRetencaoIss: opcoes.responsavelRetencaoIss },
		),
		...(opcoes.incluirRegras ? { regras: regrasLinhas[i] } : {}),
	}));
	for (const r of resultados) for (const a of r.ibscbs.avisos) avisar(`Serviço ${r.item}: ${a}`);

	const totais = servicoCalc.calcularTotaisServicos(resultados, {
		ctx, calculaTributos, aliquotaIrrf: parametros.aliquotaIrrf, aliquotaInss: parametros.aliquotaInss, subtrair: opcoes.subtrair, valores: opcoes.valores,
	});
	for (const a of totais.avisos) avisar(a);
	// Cabeçalho do ISS (um por nota, da 1ª linha considerada, como o desktop): NFS-e
	const primeira = resultados.find((r) => r.considerado && (r.iss.regraId > 0 || r.iss.itemListaServico > 0));
	totais.issCabecalho = {
		responsavelRetencao: primeira ? primeira.iss.responsavelRetencao : (String(opcoes.responsavelRetencaoIss || 'P').charAt(0).toUpperCase()),
		itemListaServico: primeira ? primeira.iss.itemListaServico : 0,
		tributacaoMunicipioId: primeira ? primeira.iss.tributacaoMunicipioId : 0,
		situacaoIssLondrina: primeira ? primeira.iss.situacaoIssLondrina : 'TP',
		municipioIncidencia,
	};
	return { itens: resultados, totais, avisos };
}

module.exports = { calcularServicos, buscarRegras, lerParametros, carregarServicos, semRegras };
