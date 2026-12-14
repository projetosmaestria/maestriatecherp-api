const banco = require('../banco');
const { num } = require('../numero');

/*
 * Regra de ICMS do item (levantamento 01_regras.md, seções 1, 3 e 9; fonte uFuncoesRegrasImpostos.pas).
 *
 * - buscar(ctx, item)          → RegraICMS_New (venda, entrada, outras, transferência, importação...)
 * - buscarDevolucao(ctx, item) → RegraICMS_Devolucao (devolução de compra a fornecedor de outro regime)
 * - aliquotaSimples(empresa, data) → getUltimaAliquotaICMS (alíquota mensal do Simples Nacional)
 *
 * Como funciona: o SQL traz as regras da empresa (FILIAL 0 ou a do pedido) do tipo de transação, já com as marcas de
 * vínculo calculadas (UF, localidade, transação, produto/classificação/grupo/CEST, CNAE do cliente e a pauta do
 * produto). A escolha — condições "*" ou valor, ramo "inverter destinatário/emitente" e a ordem de prioridade do
 * desktop — fica na função pura `escolher(linhas, entrada)`, testada sem banco.
 *
 * Diferenças do desktop (erros corrigidos; lista para a equipe do desktop):
 *  1. Itens da regra filtram o TIPO (decisão 11): produto, classificação e grupo só casam com item "P" (CEST com "P" ou
 *     "N"), localidade com "L", transação com "T"; o item de transação também confere a FILIAL (0 ou a do pedido).
 *     O desktop não filtra o TIPO no produto: um código de transação igual ao do produto casava a regra.
 *  2. Pauta da ST lida só do item "P" do produto (o desktop podia ler a linha "T"/"L" com pauta 0).
 *  3. CEST comparado como número só quando o produto tem CEST (o desktop comparava "" com 0).
 *  4. Sem regra, o ICMS recolhido também é zerado (o desktop mantinha o valor do item anterior).
 *  5. Alíquota mensal do Simples: último mês até a data da emissão, nunca um mês futuro.
 *  6. Devolução: ORIGEM_CST com "%<origem>;%" (o desktop usava só a origem e nunca casava), UFs pela lista
 *     itens_regra_icms_uf (o desktop usava o UF_DEST do cabeçalho, "*" quando há várias UFs), filtro de FILIAL, CEST,
 *     CNAE, regime do destinatário e "inverter" iguais aos da regra normal; só o tipo de transação é exato (sem "*").
 *     A ordem de prioridade também é a da regra normal (o desktop não priorizava a transação específica nem o CNAE na
 *     devolução) — decisão 3 da etapa 1, conferida na etapa 4.
 *  7. INVERTER_DESTINATARIO_EMITENTE nulo vale como "N" (no desktop a regra nunca casava). INCIDENCIA_DIFAL nula vale
 *     100 (padrão da coluna; no desktop virava 0).
 *  8. CNAE do cliente também na entrada de cliente (devolução de venda), que repete o sentido da venda; o desktop
 *     mandava cliente 0 na entrada.
 *  9. Monofásico: vale quando o tratamento é 61 com qualquer origem (o NF.pas compara o CST inteiro com 61, então
 *     origem 1 + 61 = "161" perdia o monofásico). A alíquota é em R$ por unidade (decisão 14).
 * 10. Empate total na ordem: menor CODIGO (no MySQL o LIMIT 1 sem desempate é indeterminado).
 *
 * Mantido como o desktop:
 *  - "N" nos campos de aplicação não se aplica (decisão 12): só G, E e C (produto) casam.
 *  - Prioridades do SQL (específica antes de geral na transação, ao contrário do rótulo da tela).
 *  - No ramo "inverter" o consumidor final não é filtrado (linha comentada no desktop; a confirmar com a equipe).
 *  - UF de destino efetiva: consumidor final presencial sem frete = UF da origem (`ctx.ufDestinoEfetiva`).
 *
 * Parâmetro CALCULO_DIFAL_INTERESTADUAL (decisão 6): FIXO vale igual a REGRA — a alíquota do DIFAL é sempre a da regra
 * (não se usa mais aliquota_icms_fixa nem uf_destino_difal_base_dupla para sobrescrever). ZERO só zera o valor do
 * DIFAL, mantendo base e alíquotas: isso é feito no cálculo, não aqui.
 */

const texto = (v) => String(v === null || v === undefined ? '' : v).trim();
const maiuscula = (v) => texto(v).toUpperCase();
const sn = (v) => maiuscula(v) === 'S';
const indiferenteOu = (coluna, valor) => {
	const c = maiuscula(coluna);
	return c === '*' || c === maiuscula(valor);
};

const PRIORIDADE = {
	transacao: { E: 1, C: 2, G: 3 },
	produto: { E: 1, C: 2, G: 3 },
	subproduto: { P: 1, C: 2, G: 3, S: 4 },
};
const prioridade = (tabela, valor, padrao) => {
	const p = tabela[maiuscula(valor)];
	return p === undefined ? padrao : p;
};

/** Ordem do desktop: prioridades ascendentes, depois colunas "Desc" (valor específico antes do "*"). */
const ORDEM_TEXTO = ['TIPO_TRANS', 'UF_EMIT', 'REGIME_EMIT', 'SUFR_EMIT', 'ATIV_EMIT', 'UF_DEST', 'REGIME_DEST', 'ORIGEM_CST',
	'CONSUM_FINAL', 'CONTRIB', 'SUFR_DEST', 'ATIV_DEST'];
const ORDEM_NUMERO = ['GRUPO', 'SUBGRUPO', 'MARCA', 'CLASS_FISCAL', 'FILIAL'];

/**
 * Prioridades da ordem do desktop (RegraICMS_New, uFuncoesRegrasImpostos l. 392). A devolução usa a MESMA ordem
 * (decisão 3 da etapa 1: "mesma busca da venda com o tipo de transação exato"); o RegraICMS_Devolucao do desktop
 * (l. 1418) não tinha a prioridade da transação específica nem a do CNAE.
 */
function chaveOrdem(l) {
	return [
		prioridade(PRIORIDADE.transacao, l.APLIC_TRANS, 4),
		prioridade(PRIORIDADE.produto, l.APLIC_PROD, 4),
		prioridade(PRIORIDADE.subproduto, l.SUBAPLIC_PROD, 5),
		maiuscula(l.APLIC_LOCAL) === 'E' ? 1 : 2,
		maiuscula(l.APLIC_ATIVIDADE) === 'E' ? 1 : 2,
	];
}

function comparar(a, b) {
	const pa = chaveOrdem(a);
	const pb = chaveOrdem(b);
	for (let i = 0; i < pa.length; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
	for (const c of ORDEM_TEXTO) {
		const va = maiuscula(a[c]);
		const vb = maiuscula(b[c]);
		if (va !== vb) return va < vb ? 1 : -1; // Desc
	}
	for (const c of ORDEM_NUMERO) {
		const d = num(b[c]) - num(a[c]); // Desc
		if (d !== 0) return d;
	}
	return num(a.CODIGO) - num(b.CODIGO);
}

const marca = (v) => Number(v) > 0;

/** A linha casa com a operação? (filtro do WHERE do desktop, com as correções do cabeçalho deste arquivo) */
function casa(l, e) {
	// Origem da mercadoria: "*" ou a origem na lista "0;1;2;"
	const origemCst = maiuscula(l.ORIGEM_CST);
	if (origemCst !== '*' && !(e.origem !== '' && origemCst.includes(`${e.origem};`))) return false;

	// Tipo de transação: "*" ou o tipo; na devolução só o tipo exato
	if (e.devolucao ? maiuscula(l.TIPO_TRANS) !== maiuscula(e.tipoTransacao) : !indiferenteOu(l.TIPO_TRANS, e.tipoTransacao)) return false;

	// Empresa da regra
	if (num(l.FILIAL) !== 0 && num(l.FILIAL) !== e.empresaId) return false;

	// Emitente × destinatário (ramo normal ou invertido)
	const invertida = maiuscula(l.INVERTER_DESTINATARIO_EMITENTE) === 'S';
	if (!invertida) {
		if (!(indiferenteOu(l.UF_EMIT, e.ufOrigem) && indiferenteOu(l.REGIME_EMIT, e.regimeOrigem)
			&& indiferenteOu(l.SUFR_EMIT, e.suframaOrigem) && indiferenteOu(l.ATIV_EMIT, e.atividadeOrigem)
			&& indiferenteOu(l.CONTRIB, e.contribuinte) && indiferenteOu(l.CONSUM_FINAL, e.consumidorFinal)
			&& indiferenteOu(l.REGIME_DEST, e.regimeDestino) && indiferenteOu(l.SUFR_DEST, e.suframaDestino)
			&& indiferenteOu(l.ATIV_DEST, e.atividadeDestino) && marca(l.UF_DESTINO_OK))) return false;
	} else if (!(indiferenteOu(l.UF_EMIT, e.ufDestino) && indiferenteOu(l.REGIME_EMIT, e.regimeDestino)
		&& indiferenteOu(l.SUFR_EMIT, e.suframaDestino) && indiferenteOu(l.ATIV_EMIT, e.atividadeDestino)
		&& indiferenteOu(l.CONTRIB, e.contribuinte)
		&& indiferenteOu(l.REGIME_DEST, e.regimeOrigem) && indiferenteOu(l.SUFR_DEST, e.suframaOrigem)
		&& indiferenteOu(l.ATIV_DEST, e.atividadeOrigem) && marca(l.UF_ORIGEM_OK))) return false;

	// Localidade (cidade do destinatário)
	const local = maiuscula(l.APLIC_LOCAL);
	if (!(local === 'G' || (local === 'E' && marca(l.LOCAL_OK)))) return false;

	// Transação específica
	const trans = maiuscula(l.APLIC_TRANS);
	if (!(trans === 'G' || (trans === 'E' && marca(l.TRANSACAO_OK)))) return false;

	// Produto: geral, condicional (cabeçalho) ou específica (itens)
	const prod = maiuscula(l.APLIC_PROD);
	if (prod === 'C') {
		const tipoProd = maiuscula(l.TIPO_PROD).charAt(e.tipoProduto);
		if (!([0, e.grupo].includes(num(l.GRUPO)) && [0, e.subgrupo].includes(num(l.SUBGRUPO)) && [0, e.marca].includes(num(l.MARCA))
			&& [0, e.classFiscal].includes(num(l.CLASS_FISCAL)) && tipoProd === 'S')) return false;
	} else if (prod === 'E') {
		const sub = maiuscula(l.SUBAPLIC_PROD);
		const ok = (sub === 'P' && marca(l.PRODUTO_OK)) || (sub === 'C' && marca(l.CLASSIFICACAO_OK))
			|| (sub === 'N' && marca(l.CEST_OK)) || (sub === 'G' && marca(l.GRUPO_OK));
		if (!ok) return false;
	} else if (prod !== 'G') return false;

	// CNAE do cliente
	const ativ = maiuscula(l.APLIC_ATIVIDADE);
	if (!(ativ === 'G' || (ativ === 'E' && marca(l.ATIVIDADE_OK)))) return false;

	return true;
}

/**
 * Escolhe a regra entre as linhas candidatas (pura). `linhas` = linhas de regras_icms com as marcas UF_DESTINO_OK,
 * UF_ORIGEM_OK, LOCAL_OK, TRANSACAO_OK, PRODUTO_OK, CLASSIFICACAO_OK, CEST_OK, GRUPO_OK, ATIVIDADE_OK e PAUTA_ITEM.
 * @returns a linha escolhida ou null
 */
function escolher(linhas, entrada) {
	const candidatas = (linhas || []).filter((l) => casa(l, entrada));
	if (!candidatas.length) return null;
	candidatas.sort(comparar);
	return candidatas[0];
}

/** Dados da operação usados na escolha, a partir do cabeçalho fiscal e do produto. */
function montarEntrada(ctx, item, { devolucao = false } = {}) {
	const p = (item && item.produto) || {};
	const origem = ctx.origem || {};
	const destino = ctx.destino || {};
	const cest = texto(p.cest).replace(/\D/g, '');
	return {
		devolucao,
		empresaId: Number(ctx.empresaId) || 0,
		tipoTransacao: maiuscula(ctx.transacao && ctx.transacao.tipo) || 'V',
		codigoTransacao: Number(ctx.transacao && ctx.transacao.codigo) || 0,
		clienteId: Number(ctx.clienteId) || 0,
		ufOrigem: maiuscula(origem.uf),
		ufDestino: maiuscula(ctx.ufDestinoEfetiva !== undefined ? ctx.ufDestinoEfetiva : destino.uf),
		regimeOrigem: maiuscula(origem.regime),
		regimeDestino: maiuscula(destino.regime),
		suframaOrigem: texto(origem.suframa) ? 'S' : 'N',
		suframaDestino: texto(destino.suframa) ? 'S' : 'N',
		atividadeOrigem: maiuscula(origem.atividade) || 'U',
		atividadeDestino: maiuscula(destino.atividade) || 'U',
		contribuinte: maiuscula(destino.contribuinte) || 'N',
		consumidorFinal: maiuscula(ctx.consumidorFinal) || 'N',
		localDestino: Number(destino.ibge) || 0,
		produto: Number(p.codigo) || 0,
		grupo: Number(p.grupo) || 0,
		subgrupo: Number(p.subgrupo) || 0,
		marca: Number(p.marca) || 0,
		classFiscal: Number(p.classFiscal) || 0,
		// Tipo do produto 0 a 11 (cad_prod.TIPO); TIPO_PROD da regra tem 10 posições: tipo 10/11 não casa a regra condicional,
		// como o desktop (SubStr(TIPO_PROD, Tipo + 1, 1) vazio). Antes era limitado a 9 e caía na posição de "locação".
		tipoProduto: Math.max(Number(p.tipo) || 0, 0),
		origem: texto(p.origem).charAt(0),
		cest: cest ? Number(cest) : null,
		ppb: texto(p.ppb),
	};
}

/**
 * Troca a marca »A0 da justificativa pelo PPB do produto (CAD.EncSubst('»A0', PPB, 'E', ...), DADOS.pas:19847):
 * "»A0[NN]" vira o PPB alinhado à esquerda em NN posições; "»A0" sem largura remove 8 caracteres a partir da marca
 * (e um "]" logo depois) e insere o PPB.
 */
function trocarPpb(justificativa, ppb) {
	let t = texto(justificativa) === '' ? '' : String(justificativa);
	const p = String(ppb || '');
	for (let i = 0; i < 50; i++) {
		const pos = t.indexOf('»A0');
		if (pos < 0) break;
		const largura = /^»A0\[(\d{1,2})\]/.exec(t.slice(pos));
		if (largura && Number(largura[1]) > 0) {
			const n = Number(largura[1]);
			t = t.slice(0, pos) + p.padEnd(n, ' ').slice(0, n) + t.slice(pos + largura[0].length);
		} else {
			let resto = t.slice(pos + 8);
			if (resto.charAt(0) === ']') resto = resto.slice(1);
			t = t.slice(0, pos) + p + resto;
		}
	}
	return t;
}

/** Valores de "sem regra" (uFuncoesRegrasImpostos.pas:502-531), com o recolhimento zerado. */
function semRegra(origem = '') {
	return {
		regraId: 0,
		descricao: '',
		origem,
		tratamento: '',
		cst: '',
		indiceEcf: '',
		creditoIcms: 'S',
		creditoIcmsSt: 'S',
		aliquota: 0,
		aliquotaSimplesMensal: false,
		recolhimento: 0,
		incidencia: 0,
		diferimento: 0,
		justificativa: '',
		aliquotaSt: 0,
		incidenciaSt: 0,
		margemSt: 0,
		aplicacaoMva: 'A',
		pautaSt: 0,
		aliquotaSubtracao: 0,
		incidenciaSubtracao: 0,
		justificativaSt: '',
		calcularDifal: false,
		aliquotaDifal: 0,
		incidenciaDifal: 100,
		baseDifal: 'UNICA',
		baseCalculoSt: 'UNICA',
		somarFcpBaseSt: false,
		somarIpiBaseSt: false,
		somarPisBaseIcms: false,
		somarCofinsBaseIcms: false,
		somarIiBaseIcms: false,
		importacaoBaseIcms: false,
		importacaoTotalNfIgualBaseIcms: false,
		somarFreteBaseIcms: true,
		subtrairDescontoBaseIcms: false,
		somarIpiBaseIcmsPresumido: false,
		usarDesoneracao: false,
		monofasico: { aplica: false, aliquota: 0 },
		ctm: '',
		dadosAdicionais: '',
	};
}

/** Converte a linha escolhida no resultado (uFuncoesRegrasImpostos.pas:425-496 e TRegraICMS). */
function resultado(l, entrada, aliquotaMensal) {
	const tratamento = texto(l.TRAT_TRIBUT);
	const r = {
		regraId: Number(l.CODIGO),
		descricao: texto(l.DESCRICAO),
		origem: entrada.origem,
		tratamento,
		cst: entrada.origem + tratamento,
		indiceEcf: texto(l.IND_ALIQ_ECF),
		creditoIcms: maiuscula(l.CREDITAR_ICMS).charAt(0) || 'S',
		creditoIcmsSt: maiuscula(l.CREDITAR_ICMSST).charAt(0) || 'S',
		aliquota: aliquotaMensal !== null ? aliquotaMensal : num(l.ALIQ_ICMS),
		aliquotaSimplesMensal: aliquotaMensal !== null,
		recolhimento: num(l.REC_ICMS),
		incidencia: num(l.INCID_ICMS),
		diferimento: num(l.DIFER),
		justificativa: trocarPpb(l.JUST_ICMS, entrada.ppb),
		aliquotaSt: num(l.ALIQ_SUBST),
		incidenciaSt: num(l.INCID_SUBST),
		margemSt: num(l.MARG_SUBST),
		aplicacaoMva: maiuscula(l.APLIC_MVA).charAt(0) || 'A',
		pautaSt: 0,
		aliquotaSubtracao: num(l.ALIQ_SUBTR),
		incidenciaSubtracao: num(l.INCID_SUBTR),
		justificativaSt: trocarPpb(l.JUST_SUBST, entrada.ppb),
		calcularDifal: sn(l.CALCULAR_ALIQUOTA_DIFAL),
		aliquotaDifal: num(l.ALIQUOTA_DIFAL),
		incidenciaDifal: l.INCIDENCIA_DIFAL === null || l.INCIDENCIA_DIFAL === undefined ? 100 : num(l.INCIDENCIA_DIFAL),
		baseDifal: maiuscula(l.BASE_CALCULO_ALIQUOTA_DIFAL) === 'DUPLA' ? 'DUPLA' : 'UNICA',
		baseCalculoSt: ['DUPLA_1', 'DUPLA_2', 'DUPLA_3', 'DUPLA_4'].includes(maiuscula(l.BASE_CALCULO_ALIQUOTA_ICMSST)) ? maiuscula(l.BASE_CALCULO_ALIQUOTA_ICMSST) : 'UNICA',
		somarFcpBaseSt: sn(l.SOMAR_FCP_BASE_CALCULO_ICMSST),
		somarIpiBaseSt: sn(l.SOMAR_TOTAL_IPI_BASE_ICMSST),
		somarPisBaseIcms: sn(l.SOMA_PIS_BASE_ICMS),
		somarCofinsBaseIcms: sn(l.SOMA_COFINS_BASE_ICMS),
		somarIiBaseIcms: sn(l.SOMA_II_BASE_ICMS),
		importacaoBaseIcms: sn(l.CALCULO_IMPORTACAO_BASE_ICMS),
		importacaoTotalNfIgualBaseIcms: sn(l.CALCULO_IMPORTACAO_TOTAL_NF),
		somarFreteBaseIcms: sn(l.SOMA_FRETE_BASE_ICMS),
		subtrairDescontoBaseIcms: sn(l.SUBTRAI_DESCONTO_BASE_ICMS),
		somarIpiBaseIcmsPresumido: sn(l.SOMAR_IPI_BASE_ICMS_PRESUMIDO),
		usarDesoneracao: entrada.devolucao ? false : sn(l.USAR_DESONERACAO),
		monofasico: { aplica: tratamento === '61', aliquota: tratamento === '61' ? num(l.ALIQUOTA_ICMS_MONOFASICO) : 0 },
		ctm: maiuscula(l.CTM),
		dadosAdicionais: texto(l.DADOS_ADICIONAIS),
	};
	// Pauta só na regra específica por produto, com ST (desktop :481-496), lida do item "P" do produto
	if (r.aliquotaSt > 0 && maiuscula(l.APLIC_PROD) === 'E' && maiuscula(l.SUBAPLIC_PROD) === 'P') r.pautaSt = num(l.PAUTA_ITEM);
	return r;
}

/** Regra mensal do Simples: emitente do Simples na regra (não "*") e USAR_REGRA_MESAL = 1. */
const usaAliquotaMensal = (l) => maiuscula(l.REGIME_EMIT) === 'S' && Number(l.USAR_REGRA_MESAL) === 1;

const SQL_REGRAS = (devolucao) => `
	SELECT ri.*,
		EXISTS (SELECT 1 FROM ${banco.PUB()}.itens_regra_icms_uf u WHERE u.REGRA = ri.CODIGO AND u.UF_DEST IN ('*', :ufDestino)) AS UF_DESTINO_OK,
		EXISTS (SELECT 1 FROM ${banco.PUB()}.itens_regra_icms_uf u WHERE u.REGRA = ri.CODIGO AND u.UF_DEST IN ('*', :ufOrigem)) AS UF_ORIGEM_OK,
		EXISTS (SELECT 1 FROM ${banco.PUB()}.itens_regra_icms i WHERE i.REGRA = ri.CODIGO AND i.TIPO = 'L' AND i.COD_ITEM = :local) AS LOCAL_OK,
		EXISTS (SELECT 1 FROM ${banco.PUB()}.itens_regra_icms i WHERE i.REGRA = ri.CODIGO AND i.TIPO = 'T' AND i.COD_ITEM = :codigoTransacao AND i.FILIAL IN (0, :empresa)) AS TRANSACAO_OK,
		EXISTS (SELECT 1 FROM ${banco.PUB()}.itens_regra_icms i WHERE i.REGRA = ri.CODIGO AND i.TIPO = 'P' AND i.COD_ITEM = :produto) AS PRODUTO_OK,
		EXISTS (SELECT 1 FROM ${banco.PUB()}.itens_regra_icms i WHERE i.REGRA = ri.CODIGO AND i.TIPO = 'P' AND i.COD_ITEM = :classe) AS CLASSIFICACAO_OK,
		EXISTS (SELECT 1 FROM ${banco.PUB()}.itens_regra_icms i WHERE i.REGRA = ri.CODIGO AND i.TIPO = 'P' AND i.COD_ITEM = :grupo) AS GRUPO_OK,
		EXISTS (SELECT 1 FROM ${banco.PUB()}.itens_regra_icms i WHERE i.REGRA = ri.CODIGO AND i.TIPO IN ('P', 'N') AND :cest IS NOT NULL AND i.COD_ITEM = :cest) AS CEST_OK,
		EXISTS (SELECT 1 FROM ${banco.PUB()}.regras_ativ ra JOIN ${banco.PUB()}.cli_ativ ca ON ca.ATIVIDADE = ra.CNAE
			WHERE ra.REGRA = ri.CODIGO AND ca.CLIENTE = :cliente) AS ATIVIDADE_OK,
		(SELECT i.PAUTA_SUBST FROM ${banco.PUB()}.itens_regra_icms i WHERE i.REGRA = ri.CODIGO AND i.TIPO = 'P' AND i.COD_ITEM = :produto LIMIT 1) AS PAUTA_ITEM
	FROM ${banco.PUB()}.regras_icms ri
	WHERE ri.FILIAL IN (0, :empresa)
		AND ${devolucao ? 'ri.TIPO_TRANS = :tipoTransacao' : "ri.TIPO_TRANS IN ('*', :tipoTransacao)"}`;

async function buscarComum(ctx, item, { transaction = null, data = null, devolucao = false } = {}) {
	const entrada = montarEntrada(ctx, item, { devolucao });
	const linhas = await banco.consultar(SQL_REGRAS(devolucao), {
		ufDestino: entrada.ufDestino,
		ufOrigem: entrada.ufOrigem,
		local: entrada.localDestino,
		codigoTransacao: entrada.codigoTransacao,
		empresa: entrada.empresaId,
		produto: entrada.produto,
		classe: entrada.classFiscal,
		grupo: entrada.grupo,
		cest: entrada.cest,
		cliente: entrada.clienteId,
		tipoTransacao: entrada.tipoTransacao,
	}, transaction);
	const linha = escolher(linhas, entrada);
	if (!linha) return semRegra(entrada.origem);
	let mensal = null;
	if (usaAliquotaMensal(linha)) {
		const filial = num(linha.FILIAL) || entrada.empresaId;
		mensal = await aliquotaSimples(filial, data || ctx.dataEmissao || null, { transaction });
	}
	return resultado(linha, entrada, mensal);
}

/**
 * Regra de ICMS do item (RegraICMS_New, uFuncoesRegrasImpostos.pas:264).
 * @param {object} ctx cabeçalho de contexto.montarCabecalho
 * @param {object} item { produto } (linha de contexto.carregarProdutos)
 * @param {object} [opcoes] { transaction, data } — data da emissão para a alíquota mensal do Simples (padrão: hoje)
 */
function buscar(ctx, item, opcoes = {}) {
	return buscarComum(ctx, item, { ...opcoes, devolucao: false });
}

/**
 * Regra de ICMS da devolução (RegraICMS_Devolucao, uFuncoesRegrasImpostos.pas:1352): mesma busca da regra normal,
 * só com o tipo de transação exato (sem "*"); desoneração sempre desligada (NF.pas l. 6922). Usada quando
 * `usaRegraDevolucao(ctx)`.
 */
function buscarDevolucao(ctx, item, opcoes = {}) {
	return buscarComum(ctx, item, { ...opcoes, devolucao: true });
}

/**
 * O desktop usa a regra de devolução na devolução de saída (devolução de compra) entre regimes diferentes
 * (NF.pas: bRecalcDevolucao = ENT_SAI = 'S' e TRAN_TIPO = 'D' e REGIME_ORIG <> REGIME_DEST).
 */
function usaRegraDevolucao(ctx) {
	return !!ctx && ctx.transacao && ctx.transacao.entSai === 'S' && ctx.transacao.tipo === 'D'
		&& maiuscula(ctx.origem && ctx.origem.regime) !== maiuscula(ctx.destino && ctx.destino.regime);
}

/** Ano×100+mês da data (Date, 'AAAA-MM-DD' ou nula = hoje). */
function anoMes(data) {
	if (data instanceof Date && !Number.isNaN(data.getTime())) return data.getFullYear() * 100 + data.getMonth() + 1;
	const m = /^(\d{4})-(\d{2})/.exec(texto(data));
	if (m) return Number(m[1]) * 100 + Number(m[2]);
	const hoje = new Date();
	return hoje.getFullYear() * 100 + hoje.getMonth() + 1;
}

/**
 * Alíquota mensal do Simples Nacional (getUltimaAliquotaICMS, uFuncoesRegrasImpostos.pas:110): a do último mês
 * cadastrado até o mês da emissão (MES é um enum JANEIRO..DEZEMBRO: MES + 0 é o número do mês). Sem registro → 0.
 * Diferença do desktop: o desktop pegava o último mês cadastrado, mesmo futuro.
 */
async function aliquotaSimples(empresaId, data = null, { transaction = null } = {}) {
	const linha = await banco.primeira(
		`SELECT ALIQUOTA FROM ${banco.PRI()}.aliquota_simples_nacional
		WHERE FILIAL = :filial AND (CAST(ANO AS UNSIGNED) * 100 + (MES + 0)) <= :anoMes
		ORDER BY CAST(ANO AS UNSIGNED) DESC, (MES + 0) DESC LIMIT 1`,
		{ filial: Number(empresaId) || 0, anoMes: anoMes(data) }, transaction);
	return linha ? num(linha.ALIQUOTA) : 0;
}

module.exports = { buscar, buscarDevolucao, aliquotaSimples, usaRegraDevolucao, escolher, montarEntrada, semRegra, trocarPpb, anoMes };
