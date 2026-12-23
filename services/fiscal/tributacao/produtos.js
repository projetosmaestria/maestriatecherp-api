const banco = require('./banco');
const contexto = require('./contexto');
const { num, arred } = require('./numero');
const regraIcms = require('./regras/icms');
const regraIpi = require('./regras/ipi');
const regraFcp = require('./regras/fcp');
const regraCofins = require('./regras/cofins');
const regraCfop = require('./regras/cfop');
const regraIbsCbs = require('./regras/ibscbs');
const { regrasComGrupos } = require('./digitados');
const rateio = require('./calculo/rateio');
const { calcularItem } = require('./calculo/item');
const { calcularTotais } = require('./calculo/totais');
const devolucaoCalc = require('./calculo/devolucao');
const importacaoCalc = require('./calculo/importacao');
const devolucaoBanco = require('./devolucao');
const difalCalc = require('./calculo/difal');

/** Chave do parâmetro do sistema do SAX Web (utils/parametros_catalogo.js, assunto fiscal). */
const CHAVE_UFS_FCP_DIVISOR = 'difal_ufs_fcp_divisor';
/** UFs da empresa em que o IBS e a CBS entram na base do ICMS a partir de INICIO_IBSCBS_BASE_ICMS (parametros_web). */
const CHAVE_UFS_IBSCBS_BASE_ICMS = 'ibscbs_base_icms_ufs';
/** Notas emitidas a partir desta data têm o IBS/CBS na base do ICMS (chamado 52439; Consulta 48/2026 da SEFA-PR). */
const INICIO_IBSCBS_BASE_ICMS = '2027-01-01';

/** Data (texto AAAA-MM-DD, Date ou data e hora) em AAAA-MM-DD; vazia ou inválida = ''. */
function dataIso(v) {
	if (v === null || v === undefined || v === '') return '';
	if (v instanceof Date) {
		if (Number.isNaN(v.getTime())) return '';
		return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
	}
	const m = String(v).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
	if (m) return `${m[1]}-${m[2]}-${m[3]}`;
	const br = String(v).trim().match(/^(\d{2})\/(\d{2})\/(\d{4})/);
	return br ? `${br[3]}-${br[2]}-${br[1]}` : '';
}

/**
 * IBS/CBS na base do ICMS (chamado 52439): a UF da empresa está em `parametros_web.ibscbs_base_icms_ufs` e a data de
 * referência é a partir de 01/01/2027. Data de referência: a da emissão (sem ela, hoje); na devolução com a nota de origem,
 * a emissão da nota de origem (a devolução repete a tributação da origem: nota de 2026 devolvida em 2027 fica sem). Pura.
 * @param {object} ctx cabeçalho (empresa.uf)
 * @param {string[]} ufs UFs do parâmetro
 * @param {string|Date|null} data data de referência
 */
function ibsCbsNaBaseIcms(ctx, ufs, data) {
	const uf = texto(ctx && ctx.empresa && ctx.empresa.uf).toUpperCase();
	if (!uf || !(ufs || []).includes(uf)) return false;
	const d = dataIso(data) || dataIso(new Date());
	return d >= INICIO_IBSCBS_BASE_ICMS;
}

/*
 * Cálculo dos itens de PRODUTO de uma operação (etapa 2): carrega o cadastro dos produtos, busca as regras de cada
 * item (CFOP, ICMS, IPI/II, FCP, PIS/COFINS), lê os parâmetros e aplica o cálculo puro de `calculo/`. Só leitura no
 * banco; não grava nada.
 *
 * IBS/CBS (etapa 3): regra de regras/ibscbs.js por produto e cálculo de calculo/ibscbs.js com a base total − desconto
 * − ICMS (decisão 5), no item (`ibscbs`) e nos totais (`totais.ibscbs`). Serviços: servicos.js.
 *
 * Etapa 4: devolução/retorno com a nota de origem (item `origem` ou `opcoes.devolucao.notaOrigem`: regras copiadas do
 * item de origem; devolucao.js e calculo/devolucao.js), importação completa (reajuste pela TEC, despesas aduaneiras, IOF,
 * Siscomex e AFRMM; calculo/importacao.js) e permuta (permuta.js). O endpoint (etapa 5) fica em calcular.js.
 *
 * Decisão 1 da etapa 1: sem nenhuma regra de ICMS para o item, o ICMS fica zerado e `avisos` traz
 * "Sem regra de ICMS para a transação <código>" (sem erro).
 */

const texto = (v) => String(v === null || v === undefined ? '' : v).trim();
/** Primeiro campo definido do item, aceitando camelCase e o nome com sublinhado. */
const campo = (item, ...nomes) => {
	for (const n of nomes) if (item[n] !== undefined && item[n] !== null && item[n] !== '') return item[n];
	return undefined;
};

/**
 * Parâmetros do cálculo de produtos (somente leitura):
 * - `parametros.CALCULO_DIFAL_INTERESTADUAL` (REGRA | FIXO | ZERO; padrão REGRA);
 * - `param_nfe.VENDA_ESTADUAL_OP_PRESENCIAL` da empresa (sem DIFAL na venda presencial);
 * - `empresas.TIPO_DESC_TRIBUT` quando o cabeçalho não o trouxer;
 * - `parametros_web.difal_ufs_fcp_divisor` (UFs que somam o FCP no divisor da base dupla do DIFAL, ponto 4 do fiscal;
 *   sem a tabela ou sem a linha = nenhuma);
 * - `parametros_web.ibscbs_base_icms_ufs` (UFs da empresa com o IBS/CBS na base do ICMS a partir de 01/01/2027;
 *   chamado 52439; sem a tabela ou sem a linha = nenhuma).
 * Valores informados em `informados` têm prioridade (testes, simulação).
 */
async function lerParametros(ctx, informados = {}, transaction = null) {
	const p = { ...informados };
	if (p.calculoDifal === undefined) {
		const linha = await banco.primeira(`SELECT CALCULO_DIFAL_INTERESTADUAL FROM ${banco.PRI()}.parametros LIMIT 1`, {}, transaction);
		p.calculoDifal = texto(linha && linha.CALCULO_DIFAL_INTERESTADUAL).toUpperCase() || 'REGRA';
	}
	if (p.vendaEstadualPresencial === undefined) {
		const linha = await banco.primeira(`SELECT VENDA_ESTADUAL_OP_PRESENCIAL FROM ${banco.PRI()}.param_nfe WHERE FILIAL = :filial LIMIT 1`,
			{ filial: Number(ctx.empresaId) || 0 }, transaction);
		p.vendaEstadualPresencial = texto(linha && linha.VENDA_ESTADUAL_OP_PRESENCIAL).toUpperCase() === 'S';
	}
	if (p.ufsFcpDivisorDifal === undefined) {
		let linha = null;
		try {
			linha = await banco.primeira(`SELECT VALOR FROM ${banco.PRI()}.parametros_web WHERE CHAVE = :chave`, { chave: CHAVE_UFS_FCP_DIVISOR }, transaction);
		} catch (erro) {
			if ((erro && (erro.original || erro).errno) !== 1146) throw erro; // base sem a tabela parametros_web: nenhuma UF
		}
		p.ufsFcpDivisorDifal = [...difalCalc.listaUfs(linha && linha.VALOR)];
	}
	if (p.ufsIbsCbsBaseIcms === undefined) {
		let linha = null;
		try {
			linha = await banco.primeira(`SELECT VALOR FROM ${banco.PRI()}.parametros_web WHERE CHAVE = :chave`, { chave: CHAVE_UFS_IBSCBS_BASE_ICMS }, transaction);
		} catch (erro) {
			if ((erro && (erro.original || erro).errno) !== 1146) throw erro; // base sem a tabela parametros_web: nenhuma UF
		}
		p.ufsIbsCbsBaseIcms = [...difalCalc.listaUfs(linha && linha.VALOR)];
	}
	if (p.tipoDescontoTributos === undefined) {
		if (ctx.empresa && ctx.empresa.tipoDescontoTributos) p.tipoDescontoTributos = ctx.empresa.tipoDescontoTributos;
		else {
			const linha = await banco.primeira(`SELECT TIPO_DESC_TRIBUT FROM ${banco.PRI()}.empresas WHERE FILIAL = :filial`,
				{ filial: Number(ctx.empresaId) || 0 }, transaction);
			p.tipoDescontoTributos = texto(linha && linha.TIPO_DESC_TRIBUT).toUpperCase().charAt(0) || 'E';
		}
	}
	return p;
}

/**
 * Percentual do CTM (regras_ativ.CTM) para a regra de ICMS com CTM (UTributos.pas:1282-1300).
 * Saída: CNAE principal do cliente (cli_ativ, sequência 1); entrada: CNAE da empresa (empresas.CNAE → cad_ativ).
 * Diferença do desktop (defeito 9): na entrada também filtra a regra de ICMS (o desktop pegava qualquer linha).
 */
async function percentualCtm(ctx, regraId, transaction) {
	if (!(regraId > 0)) return 0;
	let linha;
	if (ctx.transacao && ctx.transacao.entSai === 'S') {
		if (!(ctx.clienteId > 0)) return 0;
		linha = await banco.primeira(
			`SELECT ra.CTM FROM ${banco.PUB()}.cli_ativ ca JOIN ${banco.PUB()}.regras_ativ ra ON ra.CNAE = ca.ATIVIDADE
			WHERE ca.SEQUENCIA = 1 AND ca.CLIENTE = :cliente AND ra.REGRA = :regra ORDER BY ra.CODIGO LIMIT 1`,
			{ cliente: ctx.clienteId, regra: regraId }, transaction);
	} else {
		linha = await banco.primeira(
			`SELECT ra.CTM FROM ${banco.PRI()}.empresas e JOIN ${banco.PUB()}.cad_ativ a ON a.CNAE = e.CNAE
			JOIN ${banco.PUB()}.regras_ativ ra ON ra.CNAE = a.CODIGO
			WHERE e.FILIAL = :filial AND ra.REGRA = :regra ORDER BY ra.CODIGO LIMIT 1`,
			{ filial: Number(ctx.empresaId) || 0, regra: regraId }, transaction);
	}
	return num(linha && linha.CTM);
}

/**
 * ICMS-ST unitário da última nota de entrada do produto na empresa (getValorUnitarioICMSSTUltimaNotaEntrada,
 * FuncoesVendas.pas:1503): VALOR_SUBST ÷ QUANTIDADE do item, nota mais recente por emissão e código.
 */
async function icmsStUltimaEntrada(ctx, produto, transaction) {
	const linha = await banco.primeira(
		`SELECT mt.VALOR_SUBST, mp.QUANTIDADE FROM ${banco.PRI()}.mvto_tributos mt
		JOIN ${banco.PRI()}.mvto_produtos mp ON mp.CHAVE_MVTO = mt.CHAVE_MVTO AND mp.ITEM = mt.ITEM AND mp.PRODUTO = mt.PRODUTO
		JOIN ${banco.PRI()}.cad_nf nf ON nf.CODIGO = mp.CHAVE_MVTO
		JOIN ${banco.PRI()}.transacoes t ON t.FILIAL = nf.FILIAL AND t.CODIGO = nf.TRANSACAO
		WHERE nf.FILIAL = :filial AND t.ENT_SAI = 'E' AND mt.PRODUTO = :produto
		ORDER BY nf.DATA_EMISSAO DESC, nf.CODIGO DESC LIMIT 1`,
		{ filial: Number(ctx.empresaId) || 0, produto }, transaction);
	if (!linha || !(num(linha.VALOR_SUBST) > 0) || !(num(linha.QUANTIDADE) > 0)) return 0;
	return num(linha.VALOR_SUBST) / num(linha.QUANTIDADE);
}

/** Regras "sem regra" de todos os impostos (transação que não calcula tributos ou produto inexistente). */
function semRegras(origem = '') {
	return {
		icms: regraIcms.semRegra(origem), ipi: { ...regraIpi.SEM_REGRA }, fcp: { ...regraFcp.SEM_REGRA },
		cofins: regraCofins.semRegra(), cfop: { ...regraCfop.SEM_CFOP }, ibscbs: { ...regraIbsCbs.SEM_REGRA },
	};
}

/** Busca as regras do item (na ordem: ICMS → CFOP → PIS/COFINS com o CFOP → IPI → FCP → IBS/CBS). */
async function buscarRegras(ctx, produto, { transaction, data, padronizado, cache = null }) {
	const item = { produto };
	const icms = regraIcms.usaRegraDevolucao(ctx)
		? await regraIcms.buscarDevolucao(ctx, item, { transaction, data })
		: await regraIcms.buscar(ctx, item, { transaction, data });
	const substituicao = num(icms.aliquotaSt) > 0 || ['60', '500'].includes(icms.tratamento);
	const cfop = await regraCfop.buscar(ctx, { produto, substituicao }, { transaction });
	const cofins = await regraCofins.buscar(ctx, { produto, cfopId: cfop.regraId, padronizado }, { transaction });
	const ipi = await regraIpi.buscar(ctx, item, { transaction });
	const fcp = await regraFcp.buscar(ctx, item, { transaction });
	const ibscbs = await regraIbsCbs.buscar(ctx, item, { transaction, cache });
	return { icms, ipi, fcp, cofins, cfop, ibscbs };
}

/**
 * Regras do item da devolução/retorno com a nota de origem (decisão 2 da etapa 1): ICMS, IPI, FCP, PIS/COFINS e IBS/CBS
 * copiados do item de origem (calculo/devolucao.js); o CFOP é buscado de novo, como o desktop; IBS/CBS pela busca quando
 * o item de origem não tem o registro. Devolução de saída com regimes diferentes (regras/icms.usaRegraDevolucao): ICMS
 * da regra de devolução; sem ela, fica o copiado (`semRegraDevolucao`). Item de origem sem CST de ICMS: ICMS pela busca
 * (`icmsBuscado`), como a regra automática do desktop.
 */
async function regrasDaDevolucao(ctx, produto, origem, { transaction, data, cache }) {
	let regras = devolucaoCalc.regrasDaOrigem(origem);
	// Ponto 17 do fiscal: devolução de venda com origem sai com IPI devolvido (vIPIDevol) por padrão
	regras = { ...regras, ipiDevolvidoOrigem: regras.ipiDevolvido, ipiDevolvido: devolucaoCalc.ipiDevolvidoNaDevolucao(ctx, regras.ipiDevolvido) };
	const regimeDiferente = regraIcms.usaRegraDevolucao(ctx);
	let semRegraDevolucao = false;
	let icmsBuscado = false;
	if (String(regras.icms.cst || '').length <= 1) {
		// Item de origem sem CST de ICMS: a regra é buscada, como a "regra automática" do desktop (NF.pas l. 6909)
		const icms = regimeDiferente
			? await regraIcms.buscarDevolucao(ctx, { produto }, { transaction, data })
			: await regraIcms.buscar(ctx, { produto }, { transaction, data });
		regras = { ...regras, icms };
		icmsBuscado = true;
	} else if (regimeDiferente) {
		const r = devolucaoCalc.aplicarRegraDevolucao(regras, await regraIcms.buscarDevolucao(ctx, { produto }, { transaction, data }));
		regras = r.regras;
		semRegraDevolucao = r.semRegra;
	}
	const substituicao = num(regras.icms.aliquotaSt) > 0 || ['60', '500'].includes(regras.icms.tratamento);
	const cfop = await regraCfop.buscar(ctx, { produto, substituicao }, { transaction });
	const ibscbs = regras.ibscbs || await regraIbsCbs.buscar(ctx, { produto }, { transaction, cache });
	return { regras: { ...regras, cfop, ibscbs }, regimeDiferente, semRegraDevolucao, icmsBuscado };
}

/**
 * Dados da regra aplicada que não aparecem nos valores do item (o formato antigo do pedido, /pedido/imposto, os
 * devolve e o pedido grava em pro_orca): índice de incidência do PIS/COFINS, "subtrair desconto da base do IPI" e a
 * alíquota interna do DIFAL da regra de ICMS (mesmo quando o DIFAL não se aplica, como o Delphi) e a incidência da
 * ST como está na regra (o cálculo usa 100 quando ela vem zerada).
 */
function resumoRegra(regras = {}) {
	const c = regras.cofins || {};
	const ipi = regras.ipi || {};
	const icms = regras.icms || {};
	return {
		incidenciaPis: num(c.indiceIncidenciaPis),
		incidenciaCofins: num(c.indiceIncidenciaCofins),
		subtrairDescontoBaseIpi: !!ipi.subtrairDescontoBase,
		aliquotaDifal: num(icms.aliquotaDifal),
		incidenciaDifal: num(icms.incidenciaDifal),
		incidenciaSt: num(icms.incidenciaSt),
	};
}

/**
 * Calcula os impostos dos itens de produto.
 * @param {object} ctx cabeçalho de contexto.montarCabecalho / carregarCabecalho
 * @param {object[]} itens `{ produto (código), quantidade, valorUnitario | valor_unitario, valorProdutos?, desconto?,
 *   frete?, seguro?, outras?, fatorTributavel?, padronizado?, ipiDevolvido?, ibsCbsDevolvido?, grade?,
 *   origem?: { nota, item?, movimento? } (devolução/retorno: item da nota de origem; sem quantidade = o saldo),
 *   tecInformada? (importação: TEC com que o valor foi formado), despesasImportacao?: { aduaneiras, iof, siscomex, afrmm } }`
 * @param {object} [opcoes]
 * @param {object} [opcoes.transaction] transação do Sequelize (só leitura)
 * @param {object} [opcoes.parametros] parâmetros já conhecidos (`calculoDifal`, `vendaEstadualPresencial`,
 *   `tipoDescontoTributos`); os que faltarem são lidos do banco
 * @param {object} [opcoes.cabecalho] valores do cabeçalho a ratear entre os itens: `{ desconto, frete, seguro, outras,
 *   valorDesoneracao, importacao: { aduaneiras, iof, siscomex, afrmm } }` (informado = substitui o valor dos itens;
 *   ausente = vale o do item)
 * @param {object} [opcoes.devolucao] `{ notaOrigem (cad_nf.NF_DEVOLVIDA de todos os itens), ignorarNota (nota sendo
 *   editada, fora do já devolvido), despesasDaOrigem (frete/seguro/outras proporcionais do item de origem; padrão false,
 *   como o desktop) }`
 * @param {boolean|string[]} [opcoes.despesasImportacaoNaBaseIcms] despesas de importação na base do ICMS: omitida ou
 *   true = aduaneiras, Siscomex e AFRMM (ponto 16 do fiscal; IOF fora); false = nenhuma; lista = só as escolhidas
 * @param {boolean} [opcoes.somarOutrasDespesasBaseIcms] cad_nf.SOMAR_OUTRAS_DESPESAS_BASE_ICMS
 * @param {boolean} [opcoes.somarIpiBaseIcmsDevolucao] cad_nf.SOMAR_IPI_BASE_ICMS_DEVOLUCAO
 * @param {boolean} [opcoes.reterDesoneracao] subtrai o ICMS desonerado do total (padrão true)
 * @param {string|Date} [opcoes.data] data da emissão (alíquota mensal do Simples)
 * @param {boolean} [opcoes.incluirRegras] cada item traz também `regras` (as regras aplicadas inteiras)
 * @param {boolean} [opcoes.tributos] false = caixa "Tributos" desmarcada (cad_orca.TRIBUTOS = 'N'): como a transação
 *   que não calcula tributos — ICMS, IPI, PIS/COFINS zerados e o IBS/CBS pela regra (ponto 14 do fiscal)
 * @param {object} [opcoes.regras] Map código do produto → regras já buscadas (pula a busca; testes e conferência;
 *   sem `ibscbs` na entrada do Map = sem regra de IBS/CBS)
 * @returns {Promise<{ itens: object[], totais: object, avisos: string[] }>}
 */
async function calcularProdutos(ctx, itens, opcoes = {}) {
	const { transaction = null, cabecalho = {}, data = null } = opcoes;
	const avisos = [];
	const avisar = (m) => { if (!avisos.includes(m)) avisos.push(m); };
	const lista = (itens || []).map((it, i) => ({ ...it, _indice: i }));
	const parametros = await lerParametros(ctx, opcoes.parametros || {}, transaction);
	const ctxCalc = { ...ctx, empresa: { ...(ctx.empresa || {}), tipoDescontoTributos: parametros.tipoDescontoTributos } };

	const codigos = lista.map((it) => Number(campo(it, 'produto', 'produto_id', 'produtoId')) || 0);
	const produtos = await contexto.carregarProdutos(codigos, { transaction });
	// Transação que não calcula tributos ou caixa "Tributos" desmarcada no pedido (opcoes.tributos = false): ponto 14
	const calculaTributos = (!ctx.transacao || ctx.transacao.calculaTributos !== false) && opcoes.tributos !== false;
	if (ctx.transacao && ctx.transacao.calculaTributos === false) avisar(`A transação ${ctx.transacao.codigo} não calcula tributos`);

	// Devolução/retorno com a nota de origem (etapa 4): item de origem de cada item
	const devol = opcoes.devolucao || {};
	const temOrigem = !!devol.notaOrigem || lista.some((it) => devolucaoBanco.referencia(it, 0));
	const origens = temOrigem
		? await devolucaoBanco.carregarOrigens(ctxCalc, lista, { transaction, notaOrigem: devol.notaOrigem, ignorarNota: devol.ignorarNota })
		: lista.map(() => ({ pedido: null, origem: null, aviso: null }));
	for (const o of origens) if (o.aviso) avisar(o.aviso);

	// Valores do item (na devolução, os do item de origem quando não informados)
	const base = lista.map((it, i) => {
		const o = origens[i].origem;
		const dev = o ? devolucaoCalc.valoresDaDevolucao(o, {
			quantidade: campo(it, 'quantidade'), valorUnitario: campo(it, 'valorUnitario', 'valor_unitario'),
			desconto: campo(it, 'desconto', 'valor_desconto'), frete: campo(it, 'frete'), seguro: campo(it, 'seguro'),
			outras: campo(it, 'outras', 'outras_despesas'),
		}, { despesasDaOrigem: !!devol.despesasDaOrigem }) : {};
		const quantidade = dev.quantidade !== undefined ? dev.quantidade : num(campo(it, 'quantidade'));
		const unitario = dev.valorUnitario !== undefined ? dev.valorUnitario : num(campo(it, 'valorUnitario', 'valor_unitario'));
		const vProd = campo(it, 'valorProdutos', 'valor_produtos', 'total');
		const complemento = ctx.transacao && ctx.transacao.tipo === 'L';
		const valorProdutos = vProd !== undefined ? num(vProd) : (complemento ? unitario : quantidade * unitario);
		const valor = (nome, ...nomes) => (dev[nome] !== undefined ? dev[nome] : num(campo(it, nome, ...nomes)));
		if (o) {
			const s = devolucaoCalc.saldo(o, quantidade);
			if (s.excede) avisar(`Item ${i + 1}: quantidade devolvida (${quantidade}) maior que o saldo a devolver do item ${o.item} da nota de origem ${o.notaId} (${s.saldo} de ${s.quantidadeOrigem}; já devolvido ${s.devolvida})`);
		}
		return {
			quantidade, valorUnitario: unitario, valorProdutos,
			desconto: valor('desconto', 'valor_desconto'), frete: valor('frete'),
			seguro: valor('seguro'), outras: valor('outras', 'outras_despesas'),
		};
	});
	const informado = (v) => v !== undefined && v !== null && v !== '';
	if (informado(cabecalho.desconto)) {
		const partes = rateio.ratearDesconto(base.map((b) => b.valorProdutos), cabecalho.desconto);
		partes.forEach((p, i) => { base[i].desconto = p; });
	}

	// Regras de cada item (uma busca por produto; na devolução com origem, copiadas do item de origem)
	const cache = opcoes.regras instanceof Map ? opcoes.regras : new Map();
	const cacheIbsCbs = new Map();
	const regrasItens = [];
	const devolucoes = [];
	for (let i = 0; i < lista.length; i += 1) {
		const codigo = codigos[i];
		const produto = produtos.get(codigo);
		devolucoes.push(null);
		if (!produto) {
			avisar(`Produto ${codigo} não encontrado: item ${i + 1} sem impostos`);
			regrasItens.push(semRegras());
			continue;
		}
		if (!calculaTributos) {
			// Ponto 14 do fiscal (aprovado em 11/11/2026): sem tributos, ICMS/IPI/PIS/COFINS zerados, mas o IBS/CBS pela
			// regra (o grupo vai no XML de toda NF-e), com a base total − desconto. Igual ao desktop, que calcula o IBS/CBS
			// com a caixa "Tributos" desmarcada.
			const doMapa = cache.get(`${codigo}|${Number(campo(lista[i], 'padronizado')) || 0}`) || cache.get(codigo);
			const ibscbs = doMapa ? (doMapa.ibscbs || { ...regraIbsCbs.SEM_REGRA }) : await regraIbsCbs.buscar(ctxCalc, { produto }, { transaction, cache: cacheIbsCbs });
			regrasItens.push({ ...semRegras(produto.origem), ibscbs });
			continue;
		}
		// Impostos digitados (gravação da nota, services/fiscal/tributacao/nota.js): as regras vêm do que foi digitado no
		// item (CST e alíquotas, no formato de regrasDaOrigem); o cálculo só aplica as contas. IBS/CBS pela regra quando
		// o digitado não o traz.
		const informadas = campo(lista[i], 'regrasInformadas');
		if (informadas && typeof informadas === 'object') {
			const ibscbs = informadas.ibscbs || await regraIbsCbs.buscar(ctxCalc, { produto }, { transaction, cache: cacheIbsCbs });
			const { buscar = [], ...digitadas } = informadas;
			let pelaRegra = {};
			if (buscar.length) {
				// Nota de entrada pelo XML: a transação manda calcular só estes impostos; os outros são os do documento
				const chaveRegra = `${codigo}|0`;
				if (!cache.has(chaveRegra)) cache.set(chaveRegra, await buscarRegras(ctxCalc, produto, { transaction, data, padronizado: 0, cache: cacheIbsCbs }));
				const r = cache.get(chaveRegra);
				pelaRegra = { cfop: r.cfop, ...Object.fromEntries(buscar.map((g) => [g, r[g]])) };
				if (buscar.includes('icms') && !(r.icms && r.icms.regraId > 0)) avisar(`Sem regra de ICMS para a transação ${ctx.transacao ? ctx.transacao.codigo : ''}`.trim());
			}
			regrasItens.push({ ...semRegras(produto.origem), ...digitadas, ...pelaRegra, ibscbs });
			continue;
		}
		const o = origens[i].origem;
		if (o) {
			const r = await regrasDaDevolucao(ctxCalc, produto, o, { transaction, data, cache: cacheIbsCbs });
			if (r.icmsBuscado && !(r.regras.icms.regraId > 0)) avisar(`Sem regra de ICMS para a transação ${ctx.transacao ? ctx.transacao.codigo : ''}`.trim());
			if (r.semRegraDevolucao) avisar(`Item ${i + 1}: sem regra de ICMS de devolução para a transação ${ctx.transacao ? ctx.transacao.codigo : ''} (regimes diferentes): mantido o ICMS do item de origem; confira o CST`);
			regrasItens.push(r.regras);
			const s = devolucaoCalc.saldo(o, base[i].quantidade);
			devolucoes[i] = {
				nota: o.notaId, item: o.item, movimento: o.movimentoId, quantidadeOrigem: s.quantidadeOrigem,
				devolvida: s.devolvida, saldo: s.saldo, regimeDiferente: r.regimeDiferente, icmsBuscado: r.icmsBuscado,
				ipiDevolvido: campo(lista[i], 'ipiDevolvido') !== undefined ? !!campo(lista[i], 'ipiDevolvido') : r.regras.ipiDevolvido,
				tributosOrigemProporcionais: devolucaoCalc.tributosProporcionais(o.tributos, o.quantidade > 0 ? base[i].quantidade / o.quantidade : 0),
			};
			continue;
		}
		const padronizado = Number(campo(lista[i], 'padronizado')) || 0;
		const chave = `${codigo}|${padronizado}`;
		if (!cache.has(chave) && !cache.has(codigo)) cache.set(chave, await buscarRegras(ctxCalc, produto, { transaction, data, padronizado, cache: cacheIbsCbs }));
		const regras = cache.get(chave) || cache.get(codigo);
		if (!(regras.icms && regras.icms.regraId > 0)) avisar(`Sem regra de ICMS para a transação ${ctx.transacao ? ctx.transacao.codigo : ''}`.trim());
		regrasItens.push(regras);
	}

	// Impostos digitados por grupo (digitados.gruposDigitados): por cima da regra do item, só quando a transação calcula tributos
	lista.forEach((it, i) => {
		if (it.gruposDigitados && calculaTributos && produtos.get(codigos[i])) regrasItens[i] = regrasComGrupos(regrasItens[i], it.gruposDigitados);
		// IBS/CBS digitado: calculado mesmo sem tributos (ponto 14 do fiscal)
		if (it.ibscbsDigitado && produtos.get(codigos[i])) regrasItens[i] = { ...regrasItens[i], ibscbs: it.ibscbsDigitado };
	});

	// Importação: reajuste do valor pela TEC da regra (antes do rateio das despesas, como o desktop)
	const reajustes = lista.map((it, i) => {
		const tec = campo(it, 'tecInformada', 'tec_informada');
		if (!ctx.importacao || tec === undefined) return null;
		const rIpi = regrasItens[i].ipi || {};
		const r = importacaoCalc.reajustarPelaTec({
			valor: arred(base[i].valorProdutos), desconto: base[i].desconto, tipoDesconto: parametros.tipoDescontoTributos,
			tecAnterior: tec, tecNova: calculaTributos ? rIpi.tec : 0, incideTotal: rIpi.iiIncideTotalProdutos !== false,
		});
		if (!r.reajustado) return null;
		base[i].valorProdutos = r.valor;
		if (base[i].quantidade > 0) base[i].valorUnitario = r.valor / base[i].quantidade;
		return { tecAnterior: num(tec), tecNova: calculaTributos ? num(rIpi.tec) : 0, ...r };
	});

	// Frete, seguro, outras e despesas de importação do cabeçalho (proporcionais ao líquido)
	const liquidos = base.map((b) => b.valorProdutos - b.desconto);
	for (const nome of ['frete', 'seguro', 'outras']) {
		if (!informado(cabecalho[nome])) continue;
		const partes = rateio.ratearDespesa(liquidos, cabecalho[nome]);
		partes.forEach((p, i) => { base[i][nome] = p; });
	}
	const despesasImportacao = importacaoCalc.ratearDespesas(liquidos, cabecalho.importacao || {},
		lista.map((it) => campo(it, 'despesasImportacao', 'despesas_importacao') || {}));

	// Desoneração informada no cabeçalho: rateada entre os itens com CST 40/41/50 que usam desoneração
	const desonerados = regrasItens.map((r) => !!(r.icms && r.icms.usarDesoneracao && ['40', '41', '50'].includes(r.icms.tratamento)));
	let partesDesoneracao = null;
	if (informado(cabecalho.valorDesoneracao) && desonerados.some(Boolean)) {
		const partes = rateio.ratearDespesa(base.map((b, i) => (desonerados[i] ? b.valorProdutos : 0)), cabecalho.valorDesoneracao);
		partesDesoneracao = partes;
	}

	// Cálculo
	const resultados = [];
	for (let i = 0; i < lista.length; i += 1) {
		const regras = regrasItens[i];
		const produto = produtos.get(codigos[i]);
		const extra = {};
		if (regras.icms && regras.icms.ctm === 'C' && num(regras.icms.aliquotaSt) > 0) {
			extra.ctmPercentual = await percentualCtm(ctxCalc, regras.icms.regraId, transaction);
		}
		if (regras.cofins && (regras.cofins.subtrairIcmsStBasePis || regras.cofins.subtrairIcmsStBaseCofins) && produto) {
			extra.icmsStUltimaEntrada = await icmsStUltimaEntrada(ctxCalc, produto.codigo, transaction);
		}
		const ipiDevolvido = campo(lista[i], 'ipiDevolvido');
		const entrada = {
			...base[i],
			valorProdutos: base[i].valorProdutos,
			fatorTributavel: num(campo(lista[i], 'fatorTributavel', 'fator_tributavel')) || 1,
			ipiDevolvido: ipiDevolvido !== undefined ? !!ipiDevolvido : !!regras.ipiDevolvido,
			ibsCbsDevolvido: campo(lista[i], 'ibsCbsDevolvido') || {},
			despesasImportacao: despesasImportacao[i],
			desoneracaoInformada: partesDesoneracao && desonerados[i] ? partesDesoneracao[i] : null,
			...extra,
		};
		const r = calcularItem(ctxCalc, entrada, regras, {
			somarOutrasDespesasBaseIcms: !!opcoes.somarOutrasDespesasBaseIcms,
			somarIpiBaseIcmsDevolucao: !!opcoes.somarIpiBaseIcmsDevolucao,
			calculoDifal: parametros.calculoDifal,
			vendaEstadualPresencial: parametros.vendaEstadualPresencial,
			reterDesoneracao: opcoes.reterDesoneracao,
			despesasImportacaoNaBaseIcms: opcoes.despesasImportacaoNaBaseIcms,
			ufsFcpDivisorDifal: parametros.ufsFcpDivisorDifal,
			ibsCbsNaBaseIcms: ibsCbsNaBaseIcms(ctxCalc, parametros.ufsIbsCbsBaseIcms,
				origens[i].origem && origens[i].origem.dataEmissao ? origens[i].origem.dataEmissao : data),
			origem: regras.icms && (regras.icms.copiadaDaOrigem || regras.icms.digitada) ? regras.icms.origem : (produto ? produto.origem : ''),
		});
		for (const a of r.ibscbs.avisos) avisar(`Item ${i + 1}: ${a}`);
		if (reajustes[i]) r.importacao.reajusteTec = reajustes[i];
		resultados.push({
			item: i + 1, produto: codigos[i], ...r, regra: resumoRegra(regras), ...(devolucoes[i] ? { devolucao: devolucoes[i] } : {}),
			// Regras inteiras só para a gravação do pedido (justificativas e indicadores em pro_orca)
			...(opcoes.incluirRegras ? { regras } : {}),
		});
	}

	return { itens: resultados, totais: calcularTotais(resultados, { reterDesoneracao: opcoes.reterDesoneracao !== false }), avisos };
}

module.exports = { calcularProdutos, ibsCbsNaBaseIcms, dataIso, INICIO_IBSCBS_BASE_ICMS, CHAVE_UFS_IBSCBS_BASE_ICMS, resumoRegra, buscarRegras, regrasDaDevolucao, lerParametros, percentualCtm, icmsStUltimaEntrada, semRegras };
