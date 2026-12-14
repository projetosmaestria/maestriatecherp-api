const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const { arredondar } = require('./formatar');

/*
 * SPED Fiscal: bloco H (inventário físico), parte 2c da etapa 2 (docs/sped_fiscal/motor.md, decisão 15). Só leitura.
 *
 * Origem: o inventário encerrado (inventarios.SITUACAO 'E') escolhido nas opções (`inventario` = código do inventário
 * da empresa) e os itens dele (itens_inventario, quantidade na unidade base do produto e o custo digitado CUSTO_DIGIT,
 * o que vale no livro de inventário).
 *
 *   H005  DT_INV = data final do inventário; VL_INV = soma dos VL_ITEM; MOT_INV da opção `motivoInventario` (01 a 05;
 *         padrão 01). Na EFD de fevereiro sem inventário escolhido sai um H005 de 31/12 do ano anterior, MOT_INV 01 e
 *         VL_INV 0 (o Guia exige IND_MOV 0 no H001 de fevereiro), com aviso.
 *   H010  um por produto com quantidade > 0: UNID = UNID_INV do 0200 (preenchida pelo motor depois do bloco 0; a
 *         quantidade do inventário já está na unidade base), VL_UNIT = custo digitado, VL_ITEM = quantidade × custo
 *         (2 casas), IND_PROP 0 (próprio, em poder do informante) e COD_CTA = conta do 0500 (opção `contaInventario` ou o
 *         parâmetro da empresa "Conta contábil do inventário"; não vai no perfil C). VL_ITEM_IR não é informado.
 *   H020  só com MOT_INV 02 a 05 (o desktop gerava sempre): CST da última operação do item no período (espelho) ou da
 *         opção `cstInventario`; BC_ICMS = custo unitário e VL_ICMS = custo × alíquota interna (opção `aliquotaInterna`)
 *         nos CST tributados [suposição: o Guia pede "valor unitário" sem dizer a base].
 *
 * Correções frente ao desktop (levantamento, defeitos 17 e 18): H020 só nos motivos 02–05; CST sem o "000" fixo; H005 de
 * fevereiro com DT_INV 31/12 (não o último dia de fevereiro) e unidade do 0200 (não a padrão de entrada).
 */

const PRI = bancoEmpresa.banco('principal');
const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const n = (v) => Number(v) || 0;
const r2 = (v) => arredondar(n(v), 2);
const texto = (v) => String(v ?? '').trim();
const isoData = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '').slice(0, 10));
const MOTIVOS = { '01': 'no final do período', '02': 'na mudança de forma de tributação da mercadoria (ICMS)', '03': 'na solicitação da baixa cadastral, paralisação temporária e outras situações', '04': 'na alteração de regime de pagamento – condição do contribuinte', '05': 'por determinação dos fiscos' };

/** Inventários encerrados da empresa (para a tela). */
async function encerrados(filial) {
	return consultar(`SELECT CODIGO codigo, DATA_INICIAL data_inicial, DATA_FINAL data_final, TIPO_CUSTO_BASE tipo_custo,
		(SELECT COUNT(*) FROM ${PRI}.itens_inventario it WHERE it.FILIAL = i.FILIAL AND it.INVENTARIO = i.CODIGO AND it.QUANTIDADE > 0) itens,
		(SELECT COALESCE(SUM(ROUND(it.QUANTIDADE * it.CUSTO_DIGIT, 2)), 0) FROM ${PRI}.itens_inventario it WHERE it.FILIAL = i.FILIAL AND it.INVENTARIO = i.CODIGO AND it.QUANTIDADE > 0) valor
		FROM ${PRI}.inventarios i WHERE i.FILIAL = :filial AND i.SITUACAO = 'E' ORDER BY i.DATA_FINAL DESC, i.CODIGO DESC LIMIT 60`, { filial: Number(filial) });
}

/** Inventário (cabeçalho e itens com quantidade). Só os encerrados. */
async function lerInventario(filial, codigo) {
	const [inv] = await consultar(`SELECT FILIAL, CODIGO, DATA_INICIAL, DATA_FINAL, SITUACAO, TIPO_CUSTO_BASE FROM ${PRI}.inventarios
		WHERE FILIAL = :filial AND CODIGO = :codigo AND SITUACAO <> 'X' ORDER BY ID DESC LIMIT 1`, { filial: Number(filial), codigo: Number(codigo) });
	if (!inv) return null;
	const itens = await consultar(`SELECT PRODUTO, QUANTIDADE, CUSTO_DIGIT, CUSTO_MEDIO FROM ${PRI}.itens_inventario
		WHERE FILIAL = :filial AND INVENTARIO = :codigo AND QUANTIDADE > 0 ORDER BY PRODUTO`, { filial: Number(filial), codigo: Number(codigo) });
	return { ...inv, DATA_FINAL: isoData(inv.DATA_FINAL), DATA_INICIAL: isoData(inv.DATA_INICIAL), itens };
}

/** Último dia do mês que vem `meses` depois da data ISO. */
function fimDoMesDepois(iso, meses) {
	const [a, m] = iso.split('-').map(Number);
	const d = new Date(Date.UTC(a, m - 1 + meses + 1, 0));
	return d.toISOString().slice(0, 10);
}

/** CST do ICMS da última operação de cada produto no espelho do período (para o H020). */
function cstPorProduto(dados) {
	const mapa = new Map();
	const notas = [...((dados && dados.notas) || [])].sort((a, b) => isoData(a.DATA_SAIDA_ENTRADA).localeCompare(isoData(b.DATA_SAIDA_ENTRADA)));
	for (const nota of notas) for (const it of nota.itens || []) if (texto(it.CST)) mapa.set(Number(it.PRODUTO), texto(it.CST));
	return mapa;
}

/**
 * Registros do bloco H (sem H001/H990). ctx = { filial, dtIni, dtFin, opcoes: { inventario, motivoInventario, contaInventario,
 * cstInventario, aliquotaInterna, perfil } , parametros: { contaInventario } , inventario (já lido; testes) }.
 * Devolve { registros, avisos, bloqueios, resumo }. O UNID e o COD_CTA do H010 ficam com `_unid`/`_conta` para o motor
 * completar depois do bloco 0 (que monta o 0200 e o 0500).
 */
async function montar(ctx, ref, dados, normalizarCst) {
	const { filial, dtIni, dtFin, opcoes = {}, parametros = {} } = ctx;
	const avisos = [];
	const bloqueios = [];
	const registros = [];
	const fevereiro = dtIni.slice(5, 7) === '02';
	const resumo = { inventario: null, itens: 0, valor: 0 };
	if (!opcoes.inventario) {
		if (fevereiro) {
			const dtInv = `${Number(dtIni.slice(0, 4)) - 1}-12-31`;
			registros.push({ REG: 'H005', DT_INV: dtInv, VL_INV: 0, MOT_INV: '01' });
			avisos.push({ reg: 'H005', chave: dtInv, mensagem: 'na EFD de fevereiro o inventário de 31/12 do ano anterior é obrigatório: sem inventário escolhido, foi informado o H005 com valor zero' });
		}
		return { registros, avisos, bloqueios, resumo };
	}
	const inv = ctx.inventario || await lerInventario(filial, opcoes.inventario);
	if (!inv) {
		bloqueios.push({ reg: 'H005', chave: String(opcoes.inventario), mensagem: `O inventário ${opcoes.inventario} não existe nesta empresa.` });
		return { registros, avisos, bloqueios, resumo };
	}
	if (inv.SITUACAO !== 'E') {
		bloqueios.push({ reg: 'H005', chave: String(inv.CODIGO), mensagem: `O inventário ${inv.CODIGO} ainda não foi encerrado: encerre-o em Contábil e Escrita > Inventários antes de gerar o arquivo.` });
		return { registros, avisos, bloqueios, resumo };
	}
	const dtInv = isoData(inv.DATA_FINAL);
	const motivo = String(opcoes.motivoInventario || '01').padStart(2, '0');
	if (!MOTIVOS[motivo]) bloqueios.push({ reg: 'H005', chave: motivo, mensagem: `Motivo do inventário ${motivo} inválido (use de 01 a 05).` });
	if (dtInv > dtFin) bloqueios.push({ reg: 'H005', chave: dtInv, mensagem: `O inventário é de ${dtInv.split('-').reverse().join('/')}, depois do fim do período do arquivo.` });
	if (motivo === '01' && dtFin > fimDoMesDepois(dtInv, 2)) {
		bloqueios.push({ reg: 'H005', chave: dtInv, mensagem: `O inventário de ${dtInv.split('-').reverse().join('/')} (motivo 01) só pode ser informado até a EFD do segundo mês seguinte.` });
	}
	if (fevereiro && motivo === '01' && dtInv !== `${Number(dtIni.slice(0, 4)) - 1}-12-31`) {
		avisos.push({ reg: 'H005', chave: dtInv, mensagem: 'na EFD de fevereiro o validador espera o inventário de 31/12 do ano anterior com o motivo 01' });
	}
	const perfil = String(opcoes.perfil || 'A').toUpperCase();
	const contaCod = opcoes.contaInventario || parametros.contaInventario || null;
	const conta = perfil !== 'C' && contaCod ? ref.conta(contaCod) : null;
	const itens = (inv.itens || []).filter((it) => n(it.QUANTIDADE) > 0);
	if (itens.length && perfil !== 'C' && !conta) {
		bloqueios.push({ reg: 'H010', chave: String(inv.CODIGO), mensagem: 'Informe a conta contábil do inventário (perfis A e B): nas opções da geração ou em Empresas > Parâmetros da empresa > Contábil: SPED Fiscal.' });
	}
	const h010 = [];
	let total = 0;
	const csts = motivo >= '02' && motivo <= '05' ? cstPorProduto(dados) : null;
	for (const it of itens) {
		const qtd = arredondar(n(it.QUANTIDADE), 3);
		const unit = arredondar(n(it.CUSTO_DIGIT), 6);
		const vlItem = r2(qtd * unit);
		if (unit <= 0) avisos.push({ reg: 'H010', chave: `P${it.PRODUTO}`, mensagem: 'item do inventário sem custo: valor zero no livro' });
		const cod = ref.item(`P${it.PRODUTO}`);
		if (!cod) continue;
		total += vlItem;
		const r = { REG: 'H010', COD_ITEM: cod, UNID: '', QTD: qtd, VL_UNIT: unit, VL_ITEM: vlItem, IND_PROP: '0', COD_PART: '', TXT_COMPL: '', COD_CTA: '', VL_ITEM_IR: '', _conta: conta };
		h010.push(r);
		if (csts) {
			const bruto = csts.get(Number(it.PRODUTO)) || opcoes.cstInventario;
			const cst = bruto && normalizarCst ? normalizarCst(bruto).cst : '';
			if (!cst) { avisos.push({ reg: 'H020', chave: cod, mensagem: 'sem CST do ICMS do item no período: informe o CST do inventário nas opções' }); continue; }
			const tributado = ['00', '10', '20', '70', '90'].includes(cst.slice(1));
			const aliq = n(opcoes.aliquotaInterna);
			h010.push({ REG: 'H020', CST_ICMS: cst, BC_ICMS: tributado ? r2(unit) : 0, VL_ICMS: tributado ? r2((unit * aliq) / 100) : 0 });
			if (tributado && !aliq) avisos.push({ reg: 'H020', chave: cod, mensagem: 'alíquota interna não informada: ICMS unitário zero' });
		}
	}
	total = r2(total);
	registros.push({ REG: 'H005', DT_INV: dtInv, VL_INV: total, MOT_INV: motivo }, ...(total > 0 ? h010 : []));
	if (total <= 0 && itens.length) avisos.push({ reg: 'H005', chave: dtInv, mensagem: 'inventário com valor zero: os itens (H010) não podem ser informados' });
	resumo.inventario = Number(inv.CODIGO);
	resumo.itens = h010.filter((x) => x.REG === 'H010').length;
	resumo.valor = total;
	return { registros, avisos, bloqueios, resumo };
}

/** Completa UNID (UNID_INV do 0200) e COD_CTA (0500) dos H010 depois do bloco 0. */
function completar(registros, b0) {
	for (const r of registros) {
		if (r.REG !== 'H010') continue;
		r.UNID = (b0.unidInv && b0.unidInv.get(r.COD_ITEM)) || 'UN';
		r.COD_CTA = r._conta && b0.contas ? b0.contas.get(r._conta) || '' : '';
	}
}

module.exports = { montar, completar, encerrados, lerInventario, fimDoMesDepois, MOTIVOS };
