const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const banco = require('../fiscal/tributacao/banco');
const { montarCabecalho } = require('../fiscal/tributacao/contexto');
const regraCfop = require('../fiscal/tributacao/regras/cfop');
const regraCofins = require('../fiscal/tributacao/regras/cofins');
const regraIssqn = require('../fiscal/tributacao/regras/issqn');
const regraIbsCbs = require('../fiscal/tributacao/regras/ibscbs');
const { calcularIbsCbs } = require('../fiscal/tributacao/calculo/ibscbs');
const { D, currency } = require('./decimal');
const { ErroOrdem } = require('./ordem_repasse');
const calc = require('./ordem_locacao_calculo');

/*
 * Imobiliária > Ordens de Faturamento > Repasse: pré-nota de serviço da taxa administrativa, igual ao SAX desktop
 * (IMOBILIARIA/forms_consulta/u_consultaOrdensContratoAdm.pas GerarPreNotaServico, HistoricoListaImoveis e FatorQuotaTitulo;
 * data_module/u_dm_ordensRepasse.pas CalcularPreNota; entidade/uPreNotaServicoIBSCBSUtils.pas calcularEGravar).
 * Usada pelo faturamento (ordem_repasse_faturamento.js) e pelo "Recalcular pré-nota" do menu.
 *
 * Uma pré-nota por proprietário que tem taxa administrativa (lançamentos "TA") na ordem: total do serviço = soma das taxas;
 * retenções de PIS/COFINS/CSLL e IRRF pelas regras fiscais (regras de CFOP, de COFINS e de ISS do cadastro fiscal) e
 * o IBS/CBS pela regra de IBS/CBS do serviço do contrato. Diferenças em relação ao desktop:
 *   - o IBS/CBS que o desktop não conseguia calcular virava só um log; aqui também (o log volta em `logs`);
 *   - sem os dados da nota (`nf`), usa os da primeira pré-nota da ordem, como o "Recalcular pré-nota" do desktop.
 */

const PUB = () => `\`${bancoEmpresa.prefixo()}_publico\``;
const FIN = () => `\`${bancoEmpresa.prefixo()}_financeiro\``;

const consultar = (t, sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction: t });
const executar = (t, sql, replacements = {}) => principal.query(sql, { replacements, transaction: t });
async function inserir(t, sql, replacements = {}) {
	const [id] = await principal.query(sql, { replacements, type: QueryTypes.INSERT, transaction: t });
	return Number(id) || 0;
}

const num = (v) => Number(v) || 0;
const int = (v) => Math.trunc(Number(v) || 0);
const txt = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? ''));
const primeiro = (v) => txt(v).charAt(0);
const hojeLocal = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const DATA = (c) => `DATE_FORMAT(${c}, '%Y-%m-%d')`;
/** Soma/subtração de Double como o Delphi guarda numa variável Double (conta na FPU, resultado arredondado para Double). */
const soma = (a, b) => calc.paraDouble(calc.x87.soma(a, b));
const sub = (a, b) => calc.paraDouble(calc.x87.sub(a, b));

// ------------------------------------------------------------------ RoundDec do Delphi com a conta na FPU

const ehRacional = (v) => v !== null && typeof v === 'object' && typeof v.n === 'bigint';
const estendido = (r) => calc.arredondarBits(r, 64);
/** Valor decimal exato (texto do banco ou Currency) levado à precisão estendida, como a FPU carrega um Currency. */
function decimalEstendido(v) {
	const s = D(v).toFixed();
	const [i, f = ''] = s.replace('-', '').split('.');
	const n = BigInt(i + f) * (s.startsWith('-') ? -1n : 1n);
	return n === 0n ? { n: 0n, d: 1n } : estendido({ n, d: 10n ** BigInt(f.length) });
}
const absR = (r) => (r.n < 0n ? { n: -r.n, d: r.d } : r);
function bancario(r) {
	const sinal = r.n < 0n ? -1n : 1n;
	const N = r.n < 0n ? -r.n : r.n;
	let q = N / r.d;
	const dobro = (N - q * r.d) * 2n;
	if (dobro > r.d || (dobro === r.d && (q & 1n) === 1n)) q++;
	return sinal * q;
}
const CENTESIMO_EXT = estendido({ n: 1n, d: 100n });
/**
 * RoundDec(total * (aliquota / 100), 2) de Funcoes.pas: trunca na 3ª casa, arredonda na 2ª e soma 1 centavo se a 3ª casa for 5 ou mais,
 * tudo em Extended. Ex.: 5.969,00 × 1,5% = 89,535 exato, mas 89,53499… na FPU: o desktop grava 89,53.
 * `aliquota`: racional já em Extended (Currency ou Double do desktop).
 */
function roundDecDelphi(total, aliquota) {
	const valor = calc.x87.mul(Number(total) || 0, calc.x87.div(aliquota, 100));
	const m = calc.x87.mul(valor, 1000);
	const truncado = calc.x87.div({ n: m.n / m.d, d: 1n }, 1000);
	let resultado = calc.x87.div({ n: bancario(calc.x87.mul(truncado, 100)), d: 1n }, 100);
	const difer = bancario(calc.x87.mul(calc.x87.sub(absR(truncado), absR(resultado)), 1000));
	if (difer >= 5n) resultado = resultado.n < 0n ? calc.x87.sub(resultado, CENTESIMO_EXT) : calc.x87.soma(resultado, CENTESIMO_EXT);
	return D(calc.paraDouble(resultado)).toDecimalPlaces(2);
}
const aliqDouble = (v) => (ehRacional(v) ? v : calc.racional(Number(v) || 0));

/**
 * FatorQuotaTitulo: parte do título que cabe ao movimento (mvto > 0) ou ao proprietário (mvto = 0), pelo aluguel dos
 * movimentos "P" ligados ao título. 1 quando o título é de um só (ou quando não dá para saber).
 */
async function fatorQuotaTitulo(t, titulo, mvto, proprietario) {
	if (int(titulo) <= 0) return 1;
	const parte = int(mvto) > 0 ? 'M.ID_CONTROLE = :mvto' : 'M.LIG_ID_PROPRIETARIO = :proprietario';
	const [q] = await consultar(t, `Select Coalesce(Sum(M.VALOR_ALUGUEL), 0) As TOTAL, Coalesce(Sum(If(${parte}, M.VALOR_ALUGUEL, 0)), 0) As PARTE
		From mvto_locacoes M Where M.TIPO_LANCAMENTO = 'P'
		And M.ID_CONTROLE In (Select LR.LIG_ID_MVTO_LOCA From locacao_ct_receb LR Where LR.LIG_CODIGO_CT_RECEB = :titulo)`,
	{ titulo: int(titulo), mvto: int(mvto), proprietario: int(proprietario) });
	const total = num(q && q.TOTAL);
	const parteValor = num(q && q.PARTE);
	if (total > 0 && parteValor > 0 && parteValor < total) return calc.paraDouble(calc.x87.div(parteValor, total));
	return 1;
}

/** Parâmetros da imobiliária da filial (contabil_param_imobiliaria); sem linha, tudo 0/'N' como o desktop. */
async function parametrosDaFilial(t, filial) {
	const [p] = await consultar(t, `Select IMOBILIARIA_COD_REPASSE, IMOBILIARIA_COD_TAXAADM, IMOBILIARIA_COD_IR_PROPRIETARIO, IMOBILIARIA_REPASSE_BRUTO,
			IMOBILIARIA_RES_SPERATA, REPASSE_COM_JUROS, REPASSE_COM_MULTA, REPASSE_SEM_TAXA
		From contabil_param_imobiliaria Where LIG_ID_FILIAL = :filial`, { filial: int(filial) });
	return {
		codRepasse: int(p && p.IMOBILIARIA_COD_REPASSE), codTaxaAdm: int(p && p.IMOBILIARIA_COD_TAXAADM),
		codIR: int(p && p.IMOBILIARIA_COD_IR_PROPRIETARIO), codRepasseBruto: int(p && p.IMOBILIARIA_REPASSE_BRUTO),
		codResSperata: int(p && p.IMOBILIARIA_RES_SPERATA),
		comJuros: !!p && txt(p.REPASSE_COM_JUROS) === 'S', comMulta: !!p && txt(p.REPASSE_COM_MULTA) === 'S', semTaxa: !!p && txt(p.REPASSE_SEM_TAXA) === 'S',
	};
}

/** Cad.CodigoRegraCFOP: código da regra de CFOP (o RegraCFOP devolve só o texto); '0' sem regra. Sem SUFRAMA e sem ATIVO, como o desktop. */
async function codigoRegraCfop(t, p) {
	const [tr] = await banco.consultar(`SELECT ENT_SAI, CONCAT_WS(',', CFOP01, CFOP02, CFOP03, CFOP04, CFOP05, CFOP06, CFOP07, CFOP08) AS CFOPS
		FROM ${banco.PRI()}.transacoes WHERE FILIAL = :filial AND CODIGO = :transacao`, { filial: int(p.filial), transacao: int(p.transacao) }, t);
	const cfops = String((tr && tr.CFOPS) || '').split(',').filter((x) => x.trim() !== '').map((x) => int(x));
	if (!tr || !cfops.length) return 0;
	const [sv] = await banco.consultar(`SELECT GRUPO FROM ${banco.PUB()}.cad_serv WHERE CODIGO = :cod`, { cod: int(p.servico) }, t);
	const ufDestino = p.destino;
	let dominio = 'E';
	if (p.origem === 'EX' || ufDestino === 'EX') dominio = 'N';
	else if (p.origem !== ufDestino) dominio = 'I';
	const [r] = await banco.consultar(`SELECT CODIGO, CFOP,
			(CASE APLIC_PROD WHEN 'E' THEN 1 WHEN 'C' THEN 2 WHEN 'G' THEN 3 ELSE 4 END) AS PRIOR_PROD,
			(CASE SUBAPLIC_PROD WHEN 'P' THEN 1 WHEN 'C' THEN 2 ELSE 3 END) AS SUBPRIOR_PROD,
			(CASE APLIC_SERV WHEN 'E' THEN 1 WHEN 'G' THEN 2 ELSE 3 END) AS PRIOR_SERV,
			(CASE SUBAPLIC_SERV WHEN 'S' THEN 1 ELSE 2 END) AS SUBPRIOR_SERV
		FROM ${banco.PUB()}.regras_cfop WHERE ENT_SAI = :ENTSAI AND CODIGO IN (${cfops.join(',')})
		AND SUBST_TRIBUT IN ('*', 'N') AND DOMINIO IN ('*', :DOMIN) AND ATIV_EMIT IN ('*', :ATEMIT)
		AND ATIV_DEST IN ('*', :ATDEST) AND CONTRIB IN ('*', :CONT)
		AND ((APLIC_SERV = 'G')
		  OR (APLIC_SERV = 'E' AND ((SUBAPLIC_SERV = 'S' AND CODIGO IN (SELECT REGRA FROM ${banco.PUB()}.itens_regra_cfop WHERE PROD_SERV = 'S' AND COD_ITEM = :PRODSERV))
		  OR (SUBAPLIC_SERV = 'G' AND CODIGO IN (SELECT REGRA FROM ${banco.PUB()}.itens_regra_cfop WHERE PROD_SERV = 'S' AND COD_ITEM = :GRUP)))))
		ORDER BY PRIOR_PROD, PRIOR_SERV, SUBPRIOR_PROD, SUBPRIOR_SERV, ENT_SAI DESC, SUBST_TRIBUT DESC, DOMINIO DESC,
		  ATIV_EMIT DESC, CONTRIB DESC, ATIV_DEST DESC, GRUPO DESC, SUBGRUPO DESC, MARCA DESC, CLASS_FISCAL DESC, FORNECEDOR DESC, CFOP LIMIT 1`, {
		ENTSAI: primeiro(tr.ENT_SAI), DOMIN: dominio, ATEMIT: p.tipoEmprOrig, CONT: p.contribDest, ATDEST: p.tipoEmprDest,
		PRODSERV: int(p.servico), GRUP: sv ? int(sv.GRUPO) : 0,
	}, t);
	return r ? int(r.CODIGO) : 0;
}

// ------------------------------------------------------------------ regras fiscais pelo serviço de tributação

/**
 * Cabeçalho fiscal da pré-nota para as regras de services/fiscal/tributacao (contexto.montarCabecalho). Puro.
 * Como o GerarPreNotaServico/CalcularPreNota e o TPreNotaServicoIBSCBSUtils do desktop:
 *   - a empresa é sempre a origem e o cliente o destino (o sentido passado ao montarCabecalho é o que não inverte);
 *   - a UF de destino efetiva é a do cliente (o desktop não passa presença nem frete à RegraCFOP);
 *   - `transacaoId` é o valor comparado com os itens "T" da regra de IBS/CBS: o desktop passa ali o CÓDIGO da transação.
 * @param {object} p
 * @param {object} p.empresa linha de empresas (FILIAL, ESTADO, SUFRAMA, ATIV_EMPR, REGIME_TRIBUT, REGIME_TRIBUT_SERVICO)
 * @param {object} p.cliente linha de cad_clie (CODIGO, ESTADO, SUFRAMA, ATIV_EMPR, REGIME_TRIBUT, CONTRIB, FIS_JUR, CONSUMIDOR_FINAL, COD_CIDADE_IBGE)
 * @param {string} p.tipoTransacao transacoes.TIPO
 * @param {number} p.transacao código da transação
 * @param {number} [p.transacaoId] ver acima (padrão: o código)
 */
function cabecalhoPreNota({ empresa, cliente, tipoTransacao, transacao, transacaoId }) {
	const tipo = primeiro(tipoTransacao).toUpperCase() || 'V';
	const ctx = montarCabecalho({
		empresa: empresa || {},
		parceiro: cliente || {},
		tipoParceiro: 'C',
		transacao: {
			ID: int(transacaoId === undefined ? transacao : transacaoId), CODIGO: int(transacao), TIPO: tipo,
			ENT_SAI: tipo === 'D' ? 'E' : 'S', CLI_FOR: 'C', TRIBUT: 'S',
		},
	});
	return { ...ctx, presencialSemFrete: false, ufDestinoEfetiva: ctx.destino.uf };
}

/** Cabeçalho da regra de ISSQN: o desktop passa sempre o tipo de transação 'V' (venda) à RegraISSQN da pré-nota. Puro. */
const cabecalhoIss = (ctx) => ({ ...ctx, transacao: { ...ctx.transacao, tipo: 'V' } });

/** Regra de PIS/COFINS/CSLL (regras/cofins.js) nos campos da pré-nota (alíquotas como Currency, flags 'S'/'N'). Puro. */
function camposCofins(rc) {
	return {
		rCofins: int(rc.regraId),
		aliqCofins: currency(rc.aliquotaCofins),
		aliqPis: currency(rc.aliquotaPis),
		aliqCsll: currency(rc.aliquotaCsll),
		cstCofins: rc.cstCofins || '99',
		cstPis: rc.cstPis || '99',
		reterValor: rc.reterValor ? 'S' : 'N',
		justCofins: txt(rc.justificativaCofins),
		justPis: txt(rc.justificativaPis),
		justCsll: txt(rc.justificativaCsll),
		minimo: D(rc.valorMinimoRetencao),
	};
}

/** Regra de ISSQN (regras/issqn.js) nos campos da pré-nota. Puro. */
function camposIss(ri) {
	return {
		rIss: int(ri.regraId),
		aliqIss: D(ri.aliquota),
		reterIss: ri.reter ? 'S' : 'N',
		respRetIss: txt(ri.responsavelRetencao),
		sitIssLondrina: txt(ri.situacaoIssLondrina),
	};
}

/**
 * CFOP, regra de COFINS e regra de ISS da pré-nota (RegraCFOP, RegraCofins e RegraISSQN do CalcularPreNota). Só leitura.
 * `ctx` = cabecalhoPreNota; `codCfop` = codigoRegraCfop (código da regra de CFOP que a regra de COFINS confere).
 */
async function regrasFiscais(t, ctx, { servico, codCfop }) {
	const item = { servico: int(servico) };
	const cfop = await regraCfop.buscar(ctx, item, { transaction: t });
	const rc = await regraCofins.buscar(ctx, { ...item, cfopId: codCfop }, { transaction: t });
	const ri = await regraIssqn.buscar(cabecalhoIss(ctx), item, { transaction: t });
	return { cfop: cfop.cfopFormatado, codCfop, ...camposCofins(rc), ...camposIss(ri) };
}

/**
 * CalcularPreNota: grava a pré-nota de um proprietário e devolve o ID (0 se o cliente não existe — sem gravar, como o desktop).
 * v = { filial, transacao, serie, servico, plano, ordem, proprietario, cliente, totalServico, totalExtra, totalAluguel, totalDesconto,
 *       totalIR, totalOutros, totalJuros, totalMulta, historico, definitivo ('S'|'N') }
 */
async function calcularPreNota(t, v, saida) {
	const [cli] = await consultar(t, `Select C.CODIGO, C.FIS_JUR, C.CONTRIB, C.CONSUMIDOR_FINAL, C.REGIME_TRIBUT, C.ESTADO, C.SUFRAMA, C.ATIV_EMPR, C.COD_CIDADE_IBGE
		From ${PUB()}.cad_clie As C Where C.CODIGO = :cliente`, { cliente: int(v.cliente) });
	if (!cli) return 0;
	const fisJurDest = primeiro(cli.FIS_JUR);
	const contribDest = primeiro(cli.CONTRIB);
	const ativDest = primeiro(cli.ATIV_EMPR);
	const ufDest = txt(cli.ESTADO);

	const [emp] = await consultar(t, 'Select FILIAL, ESTADO, ATIV_EMPR, REGIME_TRIBUT, REGIME_TRIBUT_SERVICO, SUFRAMA From empresas Where FILIAL = :filial', { filial: int(v.filial) });
	const e = emp || {};
	const [par] = await consultar(t, 'Select IRRF, INSS From parametros Limit 1');
	const aliqIRRF = num(par && par.IRRF);
	const aliqINSS = num(par && par.INSS);
	const [tr] = await consultar(t, 'Select TRIBUT, TIPO From transacoes Where CODIGO = :transacao And FILIAL = :filial', { transacao: int(v.transacao), filial: int(v.filial) });
	// Transação inexistente: no desktop as variáveis ficam sem valor; aqui conta como "não tributa"
	const tributa = !!tr && primeiro(tr.TRIBUT) === 'S';
	const tipoTrans = tr ? primeiro(tr.TIPO) : '';

	let cfop = '';
	let cstCofins = '99';
	let cstPis = '99';
	let rCofins = 0;
	let aliqCofins = D(0);
	let aliqPis = D(0);
	let aliqCsll = D(0);
	let reterValor = 'N';
	let justCofins = '';
	let justPis = '';
	let justCsll = '';
	let rIss = 0;
	let aliqIss = D(0);
	let reterIss = 'N';
	let respRetIss = '';
	let sitIssLondrina = '';
	let minimo = D(0);
	if (tributa) {
		const ufEmp = txt(e.ESTADO);
		const codCfop = await codigoRegraCfop(t, {
			origem: ufEmp, destino: ufDest, tipoEmprOrig: primeiro(e.ATIV_EMPR), tipoEmprDest: ativDest, contribDest, servico: v.servico, filial: v.filial, transacao: v.transacao,
		});
		const ctx = cabecalhoPreNota({ empresa: e, cliente: cli, tipoTransacao: tipoTrans, transacao: v.transacao });
		const r = await regrasFiscais(t, ctx, { servico: v.servico, codCfop });
		({ cfop, rCofins, aliqCofins, aliqPis, aliqCsll, cstCofins, cstPis, reterValor, justCofins, justPis, justCsll } = r);
		({ rIss, aliqIss, reterIss, respRetIss, sitIssLondrina } = r);
		minimo = r.minimo;
	}
	if (rIss === 0) {
		aliqIss = D(0);
		reterIss = 'N';
	}
	if (reterIss === '') reterIss = 'N';
	if (rCofins === 0) {
		cstCofins = '99';
		cstPis = '99';
		aliqCofins = D(0);
		aliqPis = D(0);
		aliqCsll = D(0);
		reterValor = 'N';
		minimo = D(0);
	}

	const T = D(calc.dec2s(v.totalServico));
	const totalServico = num(v.totalServico);
	let basePis = T;
	let baseCofins = T;
	const baseCsll = T;
	let vCofins = D(0);
	let vPis = D(0);
	let vCsll = D(0);
	let vIRRF = D(0);
	let baseIss = D(0);
	let iss = D(0);
	let issRetido = D(0);
	let inss = D(0);
	if (T.gte(minimo)) {
		// Alíquotas de PIS/COFINS/CSLL são Currency no desktop; IRRF, INSS e ISS são Double
		vCofins = roundDecDelphi(totalServico, decimalEstendido(aliqCofins));
		vPis = roundDecDelphi(totalServico, decimalEstendido(aliqPis));
		vCsll = roundDecDelphi(totalServico, decimalEstendido(aliqCsll));
		if (vCsll.lte(0)) vCsll = D(0);
		if (vPis.plus(vCofins).lte(0)) {
			basePis = D(0);
			baseCofins = D(0);
		}
		iss = roundDecDelphi(totalServico, aliqDouble(aliqIss.toNumber()));
		if (rIss > 0) baseIss = T;
		if (reterIss === 'S') issRetido = iss;
		if (txt(e.REGIME_TRIBUT) === 'N' && fisJurDest === 'J') vIRRF = roundDecDelphi(totalServico, aliqDouble(aliqIRRF));
		inss = roundDecDelphi(totalServico, aliqDouble(aliqINSS));
	}
	if (vCofins.plus(vPis).plus(vCsll).lt(minimo)) {
		vCofins = D(0);
		vPis = D(0);
		vCsll = D(0);
	}
	if (vIRRF.lt(10)) vIRRF = D(0);
	let historico = v.historico;
	if (vIRRF.gt(0)) historico += ` IR: ${calc.fmt(vIRRF.toNumber())}`;
	if (vPis.gt(0)) historico += ` PIS: ${calc.fmt(vPis.toNumber())}`;
	if (vCofins.gt(0)) historico += ` COFINS: ${calc.fmt(vCofins.toNumber())}`;
	if (vCsll.gt(0)) historico += ` CSLL: ${calc.fmt(vCsll.toNumber())}`;
	if (int(v.ordem) > 0) historico += ` ORDEM REPASSE: ${int(v.ordem)}`;

	// TOTAL_REPASSE (Double no desktop; a coluna guarda 2 casas)
	let totalRepasse = soma(sub(sub(sub(soma(v.totalAluguel, v.totalOutros), v.totalIR), v.totalDesconto), totalServico), v.totalExtra);
	if (reterValor === 'S') totalRepasse = soma(soma(soma(soma(totalRepasse, vIRRF.toNumber()), vPis.toNumber()), vCofins.toNumber()), vCsll.toNumber());

	const id = await inserir(t, `Insert into prenota_servico (LIG_ID_FILIAL, LIG_ID_CLIENTE, CFOP, CST_COFINS, CST_PIS, TRANSACAO, SERIE, LIG_ID_SERVICO,
			TOTAL_SERVICO, TOTAL_REPASSE, TOTAL_EXTRA, TOTAL_ALUGUEL, TOTAL_DESCONTO, TOTAL_IR_PROP, TOTAL_OUTROS, TOTAL_JUROS, TOTAL_MULTA,
			ALIQ_IRRF, ALIQ_PIS, ALIQ_COFINS, ALIQ_CSLL, ALIQ_ISS, REGRA_COFINS, REGRA_ISS, BASE_CSLL, BASE_PIS, BASE_COFINS,
			VALOR_IRRF, VALOR_PIS, VALOR_COFINS, VALOR_CSLL, BASE_ISSQN, ISSQN, ISSQN_RETIDO, INSS, LIG_ID_PLANOFINANCEIRO,
			RESP_RETENCAO_ISS, SITUACAO_ISS_LONDRINA, JUST_COFINS, JUST_PISPASEP, JUST_CSLL, RETER_ISS, HISTORICO, LIG_ID_PROPRIETARIO,
			LIG_ID_ORDEM_ADM, DATA_CADASTRO, RETER_PIS_COFINS, DEFINITIVO)
		Values (:filial, :cliente, :cfop, :cstCofins, :cstPis, :transacao, :serie, :servico, :totalServico, :totalRepasse, :totalExtra, :totalAluguel,
			:totalDesconto, :totalIR, :totalOutros, :totalJuros, :totalMulta, :aliqIRRF, :aliqPis, :aliqCofins, :aliqCsll, :aliqIss, :rCofins, :rIss,
			:baseCsll, :basePis, :baseCofins, :vIRRF, :vPis, :vCofins, :vCsll, :baseIss, :iss, :issRetido, :inss, :plano, :respRetIss, :sitIss,
			:justCofins, :justPis, :justCsll, :reterIss, :historico, :proprietario, :ordem, :hoje, :reterValor, :definitivo)`, {
		filial: int(v.filial), cliente: int(v.cliente), cfop, cstCofins, cstPis, transacao: int(v.transacao), serie: int(v.serie), servico: int(v.servico),
		totalServico: calc.dec2s(totalServico), totalRepasse: calc.dec2s(totalRepasse), totalExtra: calc.dec2s(v.totalExtra),
		totalAluguel: calc.dec2s(v.totalAluguel), totalDesconto: calc.dec2s(v.totalDesconto), totalIR: calc.dec2s(v.totalIR),
		totalOutros: calc.dec2s(v.totalOutros), totalJuros: calc.dec2s(v.totalJuros), totalMulta: calc.dec2s(v.totalMulta),
		aliqIRRF: String(aliqIRRF), aliqPis: aliqPis.toString(), aliqCofins: aliqCofins.toString(), aliqCsll: aliqCsll.toString(), aliqIss: aliqIss.toString(),
		rCofins, rIss, baseCsll: baseCsll.toFixed(2), basePis: basePis.toFixed(2), baseCofins: baseCofins.toFixed(2), vIRRF: vIRRF.toFixed(2),
		vPis: vPis.toFixed(2), vCofins: vCofins.toFixed(2), vCsll: vCsll.toFixed(2), baseIss: baseIss.toFixed(2), iss: iss.toFixed(2),
		issRetido: issRetido.toFixed(2), inss: inss.toFixed(2), plano: int(v.plano), respRetIss, sitIss: sitIssLondrina, justCofins, justPis,
		justCsll, reterIss, historico, proprietario: int(v.proprietario), ordem: int(v.ordem), hoje: hojeLocal(), reterValor, definitivo: v.definitivo,
	});

	// Item da lista de serviço, NBS e tributação do município: do contrato ativo do proprietário (primeira linha, como o desktop)
	const [it] = await consultar(t, `Select distinct ad.ITEM_SERVICO, ad.TRIBUTACAO_MUNICIPIO_ID, ad.ITEM_SERVICO_NBS FROM prenota_servico A
		join contrato_adm_repasse re on re.LIG_ID_PROPRIETARIO = A.LIG_ID_PROPRIETARIO
		join contrato_adm ad on ad.ID_CONTRATO = re.LIG_ID_CONTRATO
		Where A.TOTAL_SERVICO > 0 And A.LIG_ID_ORDEM_ADM = :ordem And A.ID = :id and ad.ATIVO = 'True'`, { ordem: int(v.ordem), id });
	if (it) {
		await executar(t, 'UPDATE prenota_servico set ITEM_SERVICO = :item, TRIBUTACAO_MUNICIPIO_ID = :trib, ITEM_SERVICO_NBS = :nbs where ID = :id',
			{ item: int(it.ITEM_SERVICO), trib: int(it.TRIBUTACAO_MUNICIPIO_ID), nbs: int(it.ITEM_SERVICO_NBS), id });
	}

	try {
		await gravarIbsCbs(t, id);
	} catch (erro) {
		saida.logs.push(['5', `IMOBILIARIA - NAO FOI POSSIVEL CALCULAR O IBS/CBS DA PRE-NOTA ${id}: ${erro.message || erro}`]);
	}
	return id;
}

// Existência da tabela prenota_servico_ibscbs, por banco (script do desktop PRENOTA_SERVICO_IBSCBS_07_10_2026.sql)
const tabelaIbsCbs = new Map();
async function existeTabelaIbsCbs(t) {
	const chave = bancoEmpresa.prefixo();
	if (!tabelaIbsCbs.has(chave)) {
		const existe = await consultar(t, "show tables like 'prenota_servico_ibscbs'");
		tabelaIbsCbs.set(chave, existe.length > 0);
	}
	return tabelaIbsCbs.get(chave);
}

/** Colunas de prenota_servico_ibscbs (e de mvto_servico_ibscbs, que tem os mesmos nomes) com os parâmetros de valoresIbsCbs. */
const SET_IBSCBS = `REGRA_IBSCBS_ID = :regra, SITUACAO_TRIBUTARIA_IBSCBS = :situacao, CLASSIFICACAO_TRIBUTARIA_IBSCBS = :classificacao,
	VALOR_BASE_CALCULO = :base, ALIQUOTA_IBS_ESTADUAL = :aIbsE, ALIQUOTA_IBS_MUNICIPAL = :aIbsM, ALIQUOTA_CBS = :aCbs,
	REDUCAO_ALIQUOTA_IBS_ESTADUAL = :rIbsE, REDUCAO_ALIQUOTA_IBS_MUNICIPAL = :rIbsM, REDUCAO_ALIQUOTA_CBS = :rCbs,
	ALIQUOTA_EFETIVA_IBS_ESTADUAL = :eIbsE, ALIQUOTA_EFETIVA_IBS_MUNICIPAL = :eIbsM, ALIQUOTA_EFETIVA_CBS = :eCbs,
	DIFERIMENTO_IBS_ESTADUAL = :dIbsE, DIFERIMENTO_IBS_MUNICIPAL = :dIbsM, DIFERIMENTO_CBS = :dCbs,
	DEVOLUCAO_IBS_ESTADUAL = :devIbsE, DEVOLUCAO_IBS_MUNICIPAL = :devIbsM, DEVOLUCAO_CBS = :devCbs,
	VALOR_IBS_ESTADUAL = :vIbsE, VALOR_IBS_MUNICIPAL = :vIbsM, VALOR_CBS = :vCbs,
	VALOR_DIFERIMENTO_IBS_ESTADUAL = :vdIbsE, VALOR_DIFERIMENTO_IBS_MUNICIPAL = :vdIbsM, VALOR_DIFERIMENTO_CBS = :vdCbs,
	VALOR_DEVOLUCAO_IBS_ESTADUAL = 0, VALOR_DEVOLUCAO_IBS_MUNICIPAL = 0, VALOR_DEVOLUCAO_CBS = 0,
	SITUACAO_TRIBUTARIA_REGULAR_ID = :sitReg, CLASSIFICACAO_TRIBUT_REGULAR_ID = :classReg,
	ALIQUOTA_IBS_ESTADUAL_REGULAR = :aIbsER, ALIQUOTA_IBS_MUNICIPAL_REGULAR = :aIbsMR, ALIQUOTA_CBS_REGULAR = :aCbsR,
	VALOR_IBS_ESTADUAL_REGULAR = :vIbsER, VALOR_IBS_MUNICIPAL_REGULAR = :vIbsMR, VALOR_CBS_REGULAR = :vCbsR`;

/**
 * TPreNotaServicoIBSCBSUtils.calcularEntidade: IBS/CBS da pré-nota pela regra do serviço (ITEM_SERVICO), base = total do serviço − ISS,
 * sem gravar. Devolve os parâmetros de SET_IBSCBS, ou null (pré-nota, empresa ou cliente inexistente: o desktop não calcula).
 */
async function valoresIbsCbs(t, id) {
	const [p] = await consultar(t, 'Select LIG_ID_FILIAL, LIG_ID_CLIENTE, TRANSACAO, ITEM_SERVICO, TOTAL_SERVICO, ISSQN From prenota_servico Where ID = :id', { id });
	if (!p) return null;
	const [e] = await consultar(t, 'Select FILIAL, ESTADO, SUFRAMA, ATIV_EMPR, REGIME_TRIBUT From empresas Where FILIAL = :filial', { filial: int(p.LIG_ID_FILIAL) });
	const [c] = await consultar(t, `Select CODIGO, COD_CIDADE_IBGE, ESTADO, SUFRAMA, ATIV_EMPR, REGIME_TRIBUT, CONTRIB From ${PUB()}.cad_clie Where CODIGO = :cliente`,
		{ cliente: int(p.LIG_ID_CLIENTE) });
	if (!e || !c) return null;
	const [tr] = await consultar(t, 'Select TIPO From transacoes Where CODIGO = :transacao And FILIAL = :filial', { transacao: int(p.TRANSACAO), filial: int(p.LIG_ID_FILIAL) });
	const tipoTransacao = tr ? primeiro(tr.TIPO) : '';
	// TipoTransacao[1] de texto vazio dá erro no desktop (vira o log de IBS/CBS não calculado)
	if (!tipoTransacao) throw new Error('Transação da pré-nota sem tipo');
	const base = D(p.TOTAL_SERVICO).minus(D(p.ISSQN));
	const servico = int(p.ITEM_SERVICO);
	// Sem item de serviço o desktop não calcula: grava o item zerado com a base
	const regra = servico > 0 ? await regraIbsCbsPreNota(t, { empresa: e, cliente: c, tipoTransacao, transacao: p.TRANSACAO, itemServico: servico }) : null;
	return { prenota: int(id), ...camposIbsCbsDaRegra(base, regra) };
}

/** Regra de IBS/CBS da pré-nota (regras/ibscbs.js), com o consumidor final 'S' fixo, como o desktop. Só leitura. */
async function regraIbsCbsPreNota(t, { empresa, cliente, tipoTransacao, transacao, itemServico }) {
	const ctx = cabecalhoPreNota({ empresa, cliente, tipoTransacao, transacao });
	return regraIbsCbs.buscar({ ...ctx, consumidorFinal: 'S' }, { servico: servicoIbsCbsComoDesktop(itemServico) }, { transaction: t });
}

/**
 * Serviço da busca da regra de IBS/CBS: o desktop (TPreNotaServicoIBSCBSUtils.calcularEntidade) passa o item da lista de serviço do
 * contrato (prenota_servico.ITEM_SERVICO) como ServicoID, e a regra compara esse mesmo número com os itens de serviço, de item da
 * lista e de NBS. Mantido assim para a pré-nota gravar o mesmo IBS/CBS do desktop. Puro.
 */
const servicoIbsCbsComoDesktop = (itemServico) => ({ codigo: int(itemServico), itemLista: int(itemServico), nbs: int(itemServico) });

const v2 = (x) => D(x).toFixed(2);

/**
 * Valores calculados do IBS/CBS (calculo/ibscbs.js) nos parâmetros de SET_IBSCBS: base, alíquotas efetivas, valores, diferidos e
 * regulares, com 2 casas. `regra` no formato de regras/ibscbs.js (números; devolução 'S'/'N'). Puro.
 * Arredondamento 'currency', como o desktop (TPreNotaServicoIBSCBSUtils grava os campos Currency da classe de cálculo, com 4 casas,
 * e a coluna arredonda a 2): a pré-nota grava o mesmo IBS/CBS do desktop.
 */
function valoresCalculadosIbsCbs(base, regra) {
	const r = calcularIbsCbs({ base: D(base).toNumber(), regra, arredondamento: 'currency' });
	return {
		base: v2(r.base),
		eIbsE: v2(r.ibsEstadual.aliquotaEfetiva), eIbsM: v2(r.ibsMunicipal.aliquotaEfetiva), eCbs: v2(r.cbs.aliquotaEfetiva),
		vIbsE: v2(r.ibsEstadual.valor), vIbsM: v2(r.ibsMunicipal.valor), vCbs: v2(r.cbs.valor),
		vdIbsE: v2(r.ibsEstadual.valorDiferido), vdIbsM: v2(r.ibsMunicipal.valorDiferido), vdCbs: v2(r.cbs.valorDiferido),
		vIbsER: v2(r.regular.ibsEstadual.valor), vIbsMR: v2(r.regular.ibsMunicipal.valor), vCbsR: v2(r.regular.cbs.valor),
	};
}

/**
 * Parâmetros de SET_IBSCBS (sem a pré-nota) a partir da regra encontrada (regras/ibscbs.js; SEM_REGRA = nenhuma regra casou) ou
 * de null (pré-nota sem item de serviço: o desktop não calcula e grava o item zerado com a base). Puro.
 */
function camposIbsCbsDaRegra(base, regra) {
	const g = regra || {};
	const calculado = regra ? valoresCalculadosIbsCbs(base, regra) : null;
	const zero = v2(0);
	const valor = (campo) => (calculado ? calculado[campo] : zero);
	const flag = (v) => (String(v || '').toUpperCase() === 'S' ? 'S' : 'N');
	return {
		regra: int(g.regraId) > 0 ? int(g.regraId) : null, situacao: g.situacaoTributaria || '000',
		classificacao: regra ? txt(g.classificacaoTributariaCodigo) : '', base: calculado ? calculado.base : v2(base),
		aIbsE: v2(g.aliquotaIbsEstadual), aIbsM: v2(g.aliquotaIbsMunicipal), aCbs: v2(g.aliquotaCbs),
		rIbsE: v2(g.reducaoAliquotaIbsEstadual), rIbsM: v2(g.reducaoAliquotaIbsMunicipal), rCbs: v2(g.reducaoAliquotaCbs),
		eIbsE: valor('eIbsE'), eIbsM: valor('eIbsM'), eCbs: valor('eCbs'),
		dIbsE: v2(g.diferimentoIbsEstadual), dIbsM: v2(g.diferimentoIbsMunicipal), dCbs: v2(g.diferimentoCbs),
		devIbsE: flag(g.devolucaoIbsEstadual), devIbsM: flag(g.devolucaoIbsMunicipal), devCbs: flag(g.devolucaoCbs),
		vIbsE: valor('vIbsE'), vIbsM: valor('vIbsM'), vCbs: valor('vCbs'),
		vdIbsE: valor('vdIbsE'), vdIbsM: valor('vdIbsM'), vdCbs: valor('vdCbs'),
		sitReg: g.situacaoTributariaRegular || '000', classReg: regra ? txt(g.classificacaoTributariaRegularCodigo) : '',
		aIbsER: v2(g.aliquotaIbsEstadualRegular), aIbsMR: v2(g.aliquotaIbsMunicipalRegular), aCbsR: v2(g.aliquotaCbsRegular),
		vIbsER: valor('vIbsER'), vIbsMR: valor('vIbsMR'), vCbsR: valor('vCbsR'),
	};
}

/** TPreNotaServicoIBSCBSUtils.calcularEGravar: grava (insere ou atualiza) o IBS/CBS da pré-nota calculado por valoresIbsCbs. */
async function gravarIbsCbs(t, id) {
	if (int(id) <= 0) return;
	if (!(await existeTabelaIbsCbs(t))) return;
	const valores = await valoresIbsCbs(t, id);
	if (!valores) return;
	const [ja] = await consultar(t, 'select ID from prenota_servico_ibscbs where PRENOTA_ID = :prenota', valores);
	if (ja) await executar(t, `Update prenota_servico_ibscbs Set ${SET_IBSCBS} Where ID = :idIbs`, { ...valores, idIbs: int(ja.ID) });
	else await executar(t, `Insert into prenota_servico_ibscbs Set PRENOTA_ID = :prenota, ${SET_IBSCBS}`, valores);
}

/** HistoricoListaImoveis: imóveis dos "TA" do proprietário na ordem (por nome) + " REF: MM/AAAA" da referência da ordem. */
async function historicoListaImoveis(t, ordem, proprietario) {
	const linhas = await consultar(t, `Select DISTINCT MA.EXERCICIO, MA.COMPETENCIA, If(MA.TIPO_IMOVEL = 'B', BO.NUMERO, SU.IDENTIFICACAO) As N_NOME_IMOVEL
		From mvto_contrato_adm MA
		left join boxes BO on BO.ID_BOX = MA.LIG_ID_IMOVEL AND MA.TIPO_IMOVEL = 'B'
		left join box_subbox SU on SU.ID_SUBBOX = MA.LIG_ID_IMOVEL AND MA.TIPO_IMOVEL = 'S'
		Where MA.LIG_ID_ORDEM_ADM = :ordem And MA.TIPO_LANCAMENTO = 'TA' And MA.LIG_ID_PROPRIETARIO = :proprietario
		Order by If(MA.TIPO_IMOVEL = 'B', BO.NUMERO, SU.IDENTIFICACAO)`, { ordem: int(ordem.ID_ORDEM), proprietario: int(proprietario) });
	return `${linhas.map((l) => txt(l.N_NOME_IMOVEL)).join(', ')} REF: ${calc.mesAno(ordem.DATA_REFER_FATUR)}`;
}

/** Cliente do proprietário: cópia no fornecedor, cliente com FORNECEDOR_COPIA_ID ou cliente com o mesmo CPF/CNPJ (texto como gravado). */
async function clienteDoProprietario(t, proprietario) {
	const [f] = await consultar(t, `Select CLIENTE_COPIA_ID, CNPJ, FIS_JUR, RAZAO_SOCIAL from ${PUB()}.cad_forn WHERE CODIGO = :p`, { p: int(proprietario) });
	if (f && int(f.CLIENTE_COPIA_ID) !== 0) return { cliente: int(f.CLIENTE_COPIA_ID), razao: txt(f.RAZAO_SOCIAL) };
	const cnpj = txt(f && f.CNPJ).trim();
	let [c] = await consultar(t, `Select CODIGO, NOME As RAZAO_SOCIAL from ${PUB()}.cad_clie WHERE FORNECEDOR_COPIA_ID = :p`, { p: int(proprietario) });
	if (!c) [c] = await consultar(t, `Select CODIGO, NOME as RAZAO_SOCIAL from ${PUB()}.cad_clie WHERE CPF = :cnpj`, { cnpj });
	return c ? { cliente: int(c.CODIGO), razao: txt(c.RAZAO_SOCIAL) } : null;
}

/** Dados da nota da primeira pré-nota da ordem (o "Recalcular pré-nota" do desktop usa os dela para todas). */
async function dadosNotaDaOrdem(t, ordemId) {
	const [p] = await consultar(t, `Select S.TRANSACAO, S.SERIE, S.LIG_ID_PLANOFINANCEIRO, t.FILIAL from prenota_servico S
		join transacoes t on t.CODIGO = S.TRANSACAO Where S.LIG_ID_ORDEM_ADM = :ordem Order by S.ID Limit 1`, { ordem: int(ordemId) });
	return p ? { filial: int(p.FILIAL), transacao: int(p.TRANSACAO), serie: int(p.SERIE), plano: int(p.LIG_ID_PLANOFINANCEIRO) } : null;
}

async function lerOrdem(t, ordem) {
	if (ordem && typeof ordem === 'object' && ordem.ID_ORDEM) return ordem;
	const [o] = await consultar(t, `Select ID_ORDEM, LIG_ID_FILIAL, DECIMO_TERCEIRO, DECIMO_TODOS, REPASSAR_CANCELADOS, ${DATA('DATA_REFER_FATUR')} AS DATA_REFER_FATUR
		From ordens_contrato_adm Where ID_ORDEM = :ordem`, { ordem: int(ordem) });
	if (!o) throw new ErroOrdem('nao_encontrado', `Ordem de repasse ${int(ordem)} não encontrada.`);
	return o;
}

/**
 * GerarPreNotaServico: apaga as pré-notas sem nota da ordem (de um proprietário ou de todos) e grava uma por proprietário com
 * lançamento de taxa administrativa ("TA"); liga todos os lançamentos do proprietário na ordem à pré-nota nova.
 *   ordem: linha de ordens_contrato_adm (ID_ORDEM, LIG_ID_FILIAL, DECIMO_TERCEIRO, DECIMO_TODOS, REPASSAR_CANCELADOS, DATA_REFER_FATUR) ou o ID
 *   opcoes: { definitivo, proprietario (0 = todos), nf: { filial, transacao, serie, plano } (sem ela, os da primeira pré-nota da ordem),
 *             comJuros, comMulta (sem eles, os parâmetros da imobiliária da filial da ordem) }
 * Proprietário sem cliente: na prévia é pulado (aviso); no definitivo, ErroOrdem 'invalido' com a mensagem do desktop (nada fica gravado
 * se quem chama desfaz a transação). Devolve { qtd, ids, semCliente, avisos, logs }.
 */
async function gerarPreNotas(t, ordemOuId, opcoes = {}) {
	const ordem = await lerOrdem(t, ordemOuId);
	const definitivo = opcoes.definitivo === true || ['true', 'S', '1'].includes(String(opcoes.definitivo));
	const proprietarioFiltro = int(opcoes.proprietario);
	const saida = { qtd: 0, ids: [], semCliente: [], avisos: [], logs: [] };
	let nf = opcoes.nf;
	if (!nf) nf = (await dadosNotaDaOrdem(t, ordem.ID_ORDEM)) || { filial: 0, transacao: 0, serie: 0, plano: 0 };
	let { comJuros, comMulta } = opcoes;
	if (comJuros === undefined || comMulta === undefined) {
		const p = await parametrosDaFilial(t, ordem.LIG_ID_FILIAL);
		if (comJuros === undefined) comJuros = p.comJuros;
		if (comMulta === undefined) comMulta = p.comMulta;
	}
	const ordemId = int(ordem.ID_ORDEM);
	const filtroProp = proprietarioFiltro ? 'And LIG_ID_PROPRIETARIO = :proprietario' : '';
	await executar(t, `Delete from prenota_servico Where LIG_ID_ORDEM_ADM = :ordem And LIG_CODIGO_NF = 0 ${filtroProp}`, { ordem: ordemId, proprietario: proprietarioFiltro });

	const props = await consultar(t, `Select MIN(MA.EXERCICIO) AS EXERCICIO, MIN(MA.COMPETENCIA) AS COMPETENCIA, MA.LIG_ID_PROPRIETARIO,
			MIN(MA.LIG_ID_SERVICO) AS LIG_ID_SERVICO, Sum(MA.VALOR) AS VALOR_TAXA
		From mvto_contrato_adm MA Where MA.ID_CONTROLE > 0 And MA.LIG_ID_ORDEM_ADM = :ordem And MA.TIPO_LANCAMENTO = 'TA' ${filtroProp.replace('LIG_', 'MA.LIG_')}
		Group by MA.LIG_ID_PROPRIETARIO`, { ordem: ordemId, proprietario: proprietarioFiltro });

	for (const pr of props) {
		const prop = int(pr.LIG_ID_PROPRIETARIO);
		const cli = await clienteDoProprietario(t, prop);
		if (!cli) {
			saida.semCliente.push(prop);
			const mensagem = `Não será gerado pagamento do proprietário de código : ${prop} pois não foi encontrado o seu código no cadastro do cliente. Favor cadastrá-lo!`;
			if (definitivo) throw new ErroOrdem('invalido', mensagem, { erros: [mensagem] });
			saida.avisos.push(mensagem);
			continue;
		}
		const rep = { ordem: ordemId, proprietario: prop };
		let outros = 0;
		for (const l of await consultar(t, `Select MA.TIPO_LANCAMENTO, MA.VALOR, MA.DEB_CRE, MA.BASE_CALCULO_IR From mvto_contrato_adm MA
			Where MA.LIG_ID_ORDEM_ADM = :ordem And MA.TIPO_LANCAMENTO IN ('RE', 'RF', 'RR', 'OU', 'RFF', 'REE', 'RRR') And MA.LIG_ID_PROPRIETARIO = :proprietario`, rep)) {
			const tipo = txt(l.TIPO_LANCAMENTO);
			if (tipo === 'RF' || tipo === 'RR') outros = soma(outros, num(l.BASE_CALCULO_IR));
			else outros = txt(l.DEB_CRE) === 'C' ? soma(outros, num(l.VALOR)) : sub(outros, num(l.VALOR));
		}
		let extra = 0;
		const detalhes = [];
		for (const l of await consultar(t, `Select MA.VALOR, MA.DEB_CRE, S.APLICACAO AS N_SERVICO From mvto_contrato_adm MA
			Left join ${PUB()}.cad_serv S on S.CODIGO = MA.LIG_ID_SERVICO
			Where MA.LIG_ID_ORDEM_ADM = :ordem And MA.TIPO_LANCAMENTO = 'EX' And MA.LIG_ID_PROPRIETARIO = :proprietario`, rep)) {
			extra = txt(l.DEB_CRE) === 'C' ? soma(extra, num(l.VALOR)) : sub(extra, num(l.VALOR));
			detalhes.push(`${calc.fmt(num(l.VALOR))}/${txt(l.N_SERVICO)}`);
		}
		const [ir] = await consultar(t, `Select Sum(MA.VALOR) AS VALOR_IR From mvto_contrato_adm MA
			Where MA.LIG_ID_ORDEM_ADM = :ordem And MA.TIPO_LANCAMENTO = 'IR' And MA.LIG_ID_PROPRIETARIO = :proprietario`, rep);
		const totalIR = num(ir && ir.VALOR_IR);
		const [ra] = await consultar(t, `Select Sum(MA.VALOR_DESCONTO) AS VALOR_DESC, Sum(MA.VALOR_ALUGUEL) AS VALOR_ALUGUEL_BRUTO From mvto_contrato_adm MA
			Where MA.LIG_ID_ORDEM_ADM = :ordem And MA.TIPO_LANCAMENTO = 'RA' And MA.LIG_ID_PROPRIETARIO = :proprietario`, rep);
		const totalDesconto = num(ra && ra.VALOR_DESC);
		const totalAluguel = num(ra && ra.VALOR_ALUGUEL_BRUTO);
		// Juros e multa: cada título uma vez, na parte do proprietário
		let juros = 0;
		let multa = 0;
		for (const r of await consultar(t, `Select r.CODIGO, Coalesce(r.JUROS, 0) As JUROS, Coalesce(r.VALOR_MULTA, 0) As VALOR_MULTA
			From (Select Distinct MA.LIG_CODIGO_CT_RECEB_GERADOR As TITULO From mvto_contrato_adm MA
				Where MA.LIG_ID_ORDEM_ADM = :ordem And MA.LIG_ID_PROPRIETARIO = :proprietario And MA.TIPO_LANCAMENTO = 'RA') T
			Join ${FIN()}.ct_receb r on r.CODIGO = T.TITULO`, rep)) {
			const fator = await fatorQuotaTitulo(t, r.CODIGO, 0, prop);
			if (comJuros) juros = soma(juros, calc.roundTo2(calc.x87.mul(num(r.JUROS), fator)));
			if (comMulta) multa = soma(multa, calc.roundTo2(calc.x87.mul(num(r.VALOR_MULTA), fator)));
		}
		const valorTaxa = num(pr.VALOR_TAXA);
		let historico = txt(ordem.DECIMO_TERCEIRO) === 'S' || txt(ordem.DECIMO_TODOS) === 'S' ? 'DOBRADO  ' : '';
		historico += `REPASSE: ${int(pr.COMPETENCIA)}/${calc.pad(pr.EXERCICIO, 3)} PROP: ${cli.razao} `;
		historico += `${await historicoListaImoveis(t, ordem, prop)} `;
		if (totalAluguel > 0) historico += `ALU: ${calc.fmt(totalAluguel)} `;
		if (totalDesconto > 0) historico += `DESC: ${calc.fmt(totalDesconto)} `;
		if (extra !== 0) historico += `Extras (${detalhes.join(', ')}) `;
		if (outros > 0) historico += `Outros: ${calc.fmt(outros)} `;
		if (soma(juros, multa) > 0) historico += `Juros: ${calc.fmt(juros)}, Multa: ${calc.fmt(multa)} `;
		if (valorTaxa > 0) historico += `TX: ${calc.fmt(valorTaxa)} `;
		if (totalIR > 0) historico += `IR: ${calc.fmt(totalIR)} `;
		if (txt(ordem.REPASSAR_CANCELADOS) === 'S') historico += ' CANCELADO ';

		const id = await calcularPreNota(t, {
			filial: nf.filial, transacao: nf.transacao, serie: nf.serie, servico: int(pr.LIG_ID_SERVICO), plano: nf.plano, ordem: ordemId,
			proprietario: prop, cliente: cli.cliente, totalServico: valorTaxa, totalExtra: extra, totalAluguel, totalDesconto, totalIR,
			totalOutros: outros, totalJuros: juros, totalMulta: multa, historico, definitivo: definitivo ? 'S' : 'N',
		}, saida);
		if (id > 0) {
			saida.qtd++;
			saida.ids.push(id);
			await executar(t, 'Update mvto_contrato_adm SET LIG_ID_PRENOTA = :id Where LIG_ID_PROPRIETARIO = :proprietario And LIG_ID_ORDEM_ADM = :ordem', { id, ...rep });
		}
	}
	return saida;
}

module.exports = {
	gerarPreNotas, calcularPreNota, fatorQuotaTitulo, parametrosDaFilial, clienteDoProprietario, dadosNotaDaOrdem, gravarIbsCbs, valoresIbsCbs, existeTabelaIbsCbs,
	SET_IBSCBS,
	// puras (testes e alteração do IBS/CBS em ordem_repasse_acoes.js)
	regrasFiscais, codigoRegraCfop, regraIbsCbsPreNota,
	cabecalhoPreNota, cabecalhoIss, camposCofins, camposIss, camposIbsCbsDaRegra, valoresCalculadosIbsCbs, servicoIbsCbsComoDesktop,
};
