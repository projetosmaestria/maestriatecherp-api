const regras = require('./regras');
const blocoC = require('../sped_fiscal/blocoC');
const { MODELOS_C500, MODELOS_D100, MODELOS_D500 } = require('../sped_fiscal/referencias');

/*
 * SPED PIS/COFINS: decide quais notas entram e em qual registro (A100, C100, C500, D100 ou D500), já com os itens
 * classificados pelo CST (regras.js). O que fica de fora é contado por motivo, para a conferência.
 *
 *   A100  nota só com serviços fora dos modelos de energia, transporte e comunicação (NFS-e e nota de serviço)
 *   C100  nota com produtos (01, 1B, 04, 55 e 65), inclusive a NF-e com serviços
 *   C500  energia, água e gás com crédito (06, 28, 29, 66 e a NF-e só com CFOP de energia)
 *   D100  transporte com crédito; o frete sem PIS/COFINS no espelho só entra se marcado na opção `fretes` (decisão 7)
 *   D500  comunicação com crédito (21 e 22)
 */

const { n, r2, texto, cfop4 } = regras;
const isoData = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '').slice(0, 10));
const dataBr = (v) => isoData(v).split('-').reverse().join('/');
const primeiroCfop = (nota) => cfop4(texto(nota.CFOP).split(/[^0-9.]+/).find(Boolean));
const MODELOS_NOTA = ['01', '1B', '04', '55', '65'];
const ELETRONICOS = ['55', '57', '65', '66', '67'];
const ALIQ_PIS = 1.65;
const ALIQ_COFINS = 7.6;

const identificar = (nota, empresa) => `empresa ${empresa.FILIAL}, nota ${nota.NUMERO_NF} de ${dataBr(nota.DATA_SAIDA_ENTRADA)}`;

/** Item de produto ou serviço com a classificação e os valores do arquivo. */
function prepararItem(nota, it, servico, ctx, ident, problema) {
	const entrada = nota.ENT_SAI === 'E';
	const cfop = cfop4(it.CFOP) || primeiroCfop(nota);
	const c = regras.classificar({ entrada, cst: it.CST_PIS, cstCofins: it.CST_COFINS, cfop, valorPis: it.VALOR_PIS, tipoTrans: nota.TIPO_TRANS }, ctx.regime);
	const v = regras.valores(c.tipo, c.cst, it);
	const chave = `${ident}, item ${it.ITEM}`;
	for (const p of [...c.problemas, ...regras.conferirValores(c.tipo, c.cst, v, it, ctx.regime)]) {
		if (p.zerado) { const z = ctx.resumo.valorZerado; z.itens++; z.pis = r2(z.pis + v.pis - r2(it.VALOR_PIS)); z.cofins = r2(z.cofins + v.cofins - r2(it.VALOR_COFINS)); }
		problema(p, servico ? 'A170' : 'C170', `${chave}: CST ${texto(it.CST_PIS) || 'vazio'}${cfop ? `, CFOP ${cfop}` : ''}${p.detalhe ? `: ${p.detalhe}` : ''}`);
	}
	return {
		it, servico, cfop, ...c, ...v, chave,
		total: r2(it.TOTAL), desc: r2(it.VALOR_DESCONTO), frete: servico ? 0 : r2(it.FRETE), seguro: servico ? 0 : r2(it.SEGURO), outras: servico ? 0 : r2(it.OUTRAS_DESP),
	};
}

/** Registro da nota pelos itens que ela tem. null = modelo que o SAX Web não monta. */
function destino(nota, itens) {
	const entrada = nota.ENT_SAI === 'E';
	const m = nota.MODELO;
	if (MODELOS_D100.includes(m)) return entrada ? 'D100' : null;
	if (MODELOS_D500.includes(m)) return entrada ? 'D500' : null;
	if (MODELOS_C500.includes(m)) return entrada ? 'C500' : null;
	if (m === '62') return null;
	if (m === '55' && entrada && itens.filter((i) => i.tipo === 'CREDITO').every((i) => regras.ehEnergia(i.cfop)) && itens.some((i) => i.tipo === 'CREDITO')) return 'C500';
	if (['55', '65'].includes(m)) return m === '65' && entrada ? null : 'C100';
	if (itens.every((i) => i.servico)) return 'A100';
	return MODELOS_NOTA.includes(m) ? 'C100' : null;
}

/** Item único do frete marcado para crédito: total sem o ICMS (Lei 14.592/2023), alíquotas básicas. */
function itemFrete(nota, marcado, chave) {
	const cfop = primeiroCfop(nota);
	const base = r2(Math.max(0, n(nota.TOTAL_NF) - n(nota.VALOR_ICMS)));
	return {
		it: { ITEM: 1 }, servico: true, cfop, tipo: 'CREDITO', cst: regras.CST_CREDITO.has(regras.cst2(marcado.cst)) ? regras.cst2(marcado.cst) : '50', problemas: [], chave,
		bcPis: base, aliqPis: ALIQ_PIS, pis: r2((base * ALIQ_PIS) / 100), bcCofins: base, aliqCofins: ALIQ_COFINS, cofins: r2((base * ALIQ_COFINS) / 100),
		total: r2(nota.TOTAL_NF), desc: 0, frete: 0, seguro: 0, outras: 0, indNatFrt: texto(marcado.indNatFrt),
	};
}

/**
 * Separa as notas de um estabelecimento. ctx = { regime, opcoes, avisos, bloqueios, resumo }.
 * Devolve { A100, C100, C500, D100, D500 } com notas { nota, itens, ident }.
 */
function separar(est, ctx) {
	const { empresa } = est;
	const { avisos, bloqueios, resumo, opcoes, regime } = ctx;
	const grupos = { A100: [], C100: [], C500: [], D100: [], D500: [] };
	const fora = (motivo) => { resumo.excluidas[motivo] = (resumo.excluidas[motivo] || 0) + 1; };
	const problema = (p, reg, chave) => (p.grave ? bloqueios : avisos).push({ reg, chave, mensagem: p.mensagem });
	for (const nota of est.notas) {
		resumo.notas++;
		const ident = identificar(nota, empresa);
		const sit = blocoC.situacao(nota, '2023-01-01', {});
		if (sit.cancelada) { fora('cancelada'); continue; }
		if (!sit.incluir) { fora(/terceiros/.test(sit.motivo) ? 'cancelada' : 'denegada'); continue; }
		if (!['E', 'S'].includes(nota.ENT_SAI)) { bloqueios.push({ reg: 'NOTA', chave: ident, mensagem: 'Nota sem transação cadastrada: não dá para saber se é entrada ou saída.' }); continue; }
		if (nota.SITUACAO_NFE === 'N' && nota.ORIGEM !== 'T' && ELETRONICOS.includes(nota.MODELO)) {
			fora('própria não transmitida');
			avisos.push({ reg: 'NOTA', chave: ident, mensagem: 'Nota própria ainda não transmitida à SEFAZ ficou de fora: transmita ou cancele antes de gerar o arquivo.' });
			continue;
		}
		const itens = [
			...nota.itens.map((it) => prepararItem(nota, it, false, ctx, ident, problema)),
			...nota.servicos.map((s) => prepararItem(nota, s, true, ctx, ident, problema)),
		];
		if (!itens.some((i) => i.tipo !== 'NEUTRO')) {
			if (MODELOS_D100.includes(nota.MODELO) && nota.ENT_SAI === 'E' && regime !== regras.REGIME.CUMULATIVO) {
				const marcado = (opcoes.fretes || {})[nota.CODIGO];
				(marcado ? resumo.fretesMarcados : resumo.fretesSemCredito).push({ codigo: Number(nota.CODIGO), filial: Number(empresa.FILIAL), numero: Number(nota.NUMERO_NF), data: isoData(nota.DATA_SAIDA_ENTRADA),
					participante: `${nota.CLI_FOR}${nota.CODIGO_CLI_FOR}`, cfop: primeiroCfop(nota), total: r2(nota.TOTAL_NF), icms: r2(nota.VALOR_ICMS) });
				if (marcado) { grupos.D100.push({ nota, ident, itens: [itemFrete(nota, marcado, ident)] }); continue; }
				fora('frete sem PIS/COFINS');
				continue;
			}
			if (!itens.length) {
				avisos.push({ reg: 'NOTA', chave: ident, mensagem: 'Nota sem itens no espelho: não dá para saber o PIS e a COFINS e ela ficou de fora.' });
				fora('sem itens');
			} else fora('sem receita nem crédito');
			continue;
		}
		const reg = destino(nota, itens);
		if (!reg) {
			// receita fora do arquivo é imposto a menor: bloqueia; crédito fora só reduz o crédito: avisa
			const receita = itens.some((i) => i.tipo === 'RECEITA');
			(receita ? bloqueios : avisos).push({ reg: 'NOTA', chave: ident, mensagem: receita
				? `Receita em documento de modelo ${nota.MODELO || '(vazio)'}, que o MaestriaTech ainda não monta no SPED PIS/COFINS.`
				: `Crédito em documento de modelo ${nota.MODELO || '(vazio)'}, que o MaestriaTech ainda não monta: ele ficou de fora.` });
			fora(`modelo ${nota.MODELO || '(vazio)'} não montado`);
			continue;
		}
		grupos[reg].push({ nota, itens, ident });
	}
	const ctes = (est.ctes || []).filter((c) => !['C', 'D', 'R', 'N'].includes(c.SITUACAO_CTE) && texto(c.CANCELADA).toUpperCase() !== 'S');
	if (ctes.length) bloqueios.push({ reg: 'D200', chave: `empresa ${empresa.FILIAL}: ${ctes.length} CT-e`, mensagem: 'Há CT-e emitidos no período (receita de transporte), que o MaestriaTech ainda não monta no SPED PIS/COFINS.' });
	return grupos;
}

module.exports = { separar, isoData, primeiroCfop, dataBr };
