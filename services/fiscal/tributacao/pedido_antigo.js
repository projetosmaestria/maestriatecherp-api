const codigos = require('./codigos');
const { arred, num } = require('./numero');
const { TRANSACAO_VENDA_SEM_CODIGO, ErroCalculo } = require('./contexto');
const helper = require('../../../utils/helper.util');

/*
 * Adaptador do formato antigo (POST /pedido/imposto, o JSON do ServiceAPI Delphi /sax/imposto — uImpostosPedido.pas
 * TImpostosPedido.toJSONString l. 298 e TItemImpostosPedido.getJSONString l. 1200): converte o corpo que o pedido web
 * (sales_modules/impostos.js), o celular (sales_mobile.js) e o orçamento do app (impostos_venda.dart) mandam para a
 * entrada do POST /fiscal/impostos e devolve a resposta com os MESMOS campos que eles leem. Mapeamento campo a campo em
 * docs/fiscal/07_endpoint.md, seção 4.
 *
 * Entrada antiga → nova:
 *   filial_id → empresa_id; cliente_id | cliente_cpfcnpj | fornecedor_id | fornecedor_cpfcnpj (iguais; PK decodificada);
 *   codigo_transacao (o Delphi aceitava; ninguém manda) → transacao; sem ela, venda "V" com código 0 como o Delphi
 *   (o CFOP volta vazio) — a transação por parâmetro da empresa é a etapa 6;
 *   indicador_presenca (índice do combo do desktop; −1 = padrão do cliente/empresa) → presenca (indPres da NF-e);
 *   o 9 que a web grava para "outros" (erro 8 do levantamento 05) é aceito como indPres 9;
 *   frete (letra C, F, T, R, D, S) → frete (modFrete da NF-e);
 *   produtos[]: sequencia, produto_id, quantidade, valor_unitario, desconto (total do item);
 *   frete/seguro/outras: valor_frete_total e valor_seguro_total vão para o cabeçalho e são rateados (a web repetia o
 *   total do pedido em cada item — erro 1 do levantamento 05); sem o total, valor igual em todos os itens = o total do
 *   pedido; valores diferentes = do item. Ignorados: valor_total_liquido, lei_400_ipi e incidencia_lei_400_ipi
 *   (decisão 3: IPI cheio), fator_quantidade (o pedido manda 1), numero_fabricante (nenhum consumidor manda).
 *
 * Resposta: os campos do Delphi (totais e produtos[]) + três acréscimos que os consumidores ignoram: `avisos`,
 * `total_nota` (cabeçalho) e `sequencia`/`tipo_tributo_ipi` (item). Produto não encontrado: fica fora de produtos[]
 * (o app marca "sem cálculo"; o Delphi derrubava a chamada inteira) e vai para os avisos.
 */

const informado = (v) => v !== undefined && v !== null && v !== '';

/** Código (PK) da entrada antiga: número ou hash (COD_HASHED). */
function chave(v) {
	if (!informado(v)) return undefined;
	if (/^\d+$/.test(String(v).trim())) return Number(v);
	const d = helper.verificarDecodificarPk(v);
	return Number(d) > 0 ? Number(d) : v;
}

/** Presença do formato antigo (índice do combo) → indPres; undefined = padrão do cliente/empresa. */
function presencaAntiga(v, avisos) {
	if (!informado(v)) return undefined;
	const n = Number(v);
	if (n === -1) return undefined;
	const nfe = codigos.presencaDoIndice(n);
	if (nfe !== null) return nfe;
	if (n === 9) return 9;
	avisos.push(`Indicador de presença ${v} desconhecido: usado o padrão do cliente/empresa`);
	return undefined;
}

/** Frete do formato antigo (letra) → modFrete; undefined = padrão do cliente/empresa. */
function freteAntigo(v, avisos) {
	if (!informado(v)) return undefined;
	const m = codigos.freteDaLetra(v);
	if (m !== null) return m;
	avisos.push(`Modalidade de frete "${v}" desconhecida: usado o padrão do cliente/empresa`);
	return undefined;
}

/**
 * Despesa (frete, seguro ou outras) do formato antigo: o total do pedido quando informado; senão, o mesmo valor em todos
 * os itens é o total do pedido repetido (web); valores diferentes ficam no item. Pura.
 * @returns {{ cabecalho?: number, porItem?: number[] }}
 */
function despesa(produtos, campoItem, total) {
	if (informado(total)) return { cabecalho: num(total) };
	const valores = produtos.map((p) => num(p[campoItem]));
	if (!valores.length) return {};
	if (valores.every((v) => v === valores[0])) return { cabecalho: valores[0] };
	return { porItem: valores };
}

/** Corpo antigo → entrada do POST /fiscal/impostos (pura). */
function converterEntrada(antigo = {}) {
	const avisos = [];
	const produtos = Array.isArray(antigo.produtos) ? antigo.produtos : [];
	const frete = despesa(produtos, 'valor_frete', antigo.valor_frete_total);
	const seguro = despesa(produtos, 'seguro', antigo.valor_seguro_total);
	const outras = despesa(produtos, 'outras_despesas', informado(antigo.outras_despesas_total) ? antigo.outras_despesas_total : antigo.valor_outras_despesas_total);
	const cabecalho = {};
	if (frete.cabecalho !== undefined) cabecalho.frete = frete.cabecalho;
	if (seguro.cabecalho !== undefined) cabecalho.seguro = seguro.cabecalho;
	if (outras.cabecalho !== undefined) cabecalho.outras = outras.cabecalho;
	const entrada = {
		empresa_id: chave(antigo.filial_id),
		cabecalho,
		produtos: produtos.map((p, i) => {
			const item = {
				sequencia: informado(p.sequencia) ? p.sequencia : i + 1,
				produto: chave(p.produto_id),
				quantidade: p.quantidade,
				valor_unitario: p.valor_unitario,
			};
			if (informado(p.desconto)) item.desconto = p.desconto;
			if (frete.porItem) item.frete = frete.porItem[i];
			if (seguro.porItem) item.seguro = seguro.porItem[i];
			if (outras.porItem) item.outras = outras.porItem[i];
			return item;
		}),
	};
	for (const k of ['cliente_id', 'fornecedor_id']) if (informado(antigo[k])) entrada[k] = chave(antigo[k]);
	for (const k of ['cliente_cpfcnpj', 'fornecedor_cpfcnpj']) if (informado(antigo[k])) entrada[k] = antigo[k];
	if (Number(antigo.codigo_transacao) > 0) entrada.transacao = Number(antigo.codigo_transacao);
	const presenca = presencaAntiga(antigo.indicador_presenca, avisos);
	if (presenca !== undefined) entrada.presenca = presenca;
	const modFrete = freteAntigo(antigo.frete, avisos);
	if (modFrete !== undefined) entrada.frete = modFrete;
	if (informado(antigo.consumidor_final) && ['S', 'N'].includes(String(antigo.consumidor_final).toUpperCase())) {
		entrada.consumidor_final = String(antigo.consumidor_final).toUpperCase();
	}
	// Caixa "Tributos" (não existia no Delphi; nenhum consumidor manda): N = ponto 14 do fiscal, como no POST /fiscal/impostos
	if (informado(antigo.tributos) && ['S', 'N'].includes(String(antigo.tributos).toUpperCase())) entrada.tributos = String(antigo.tributos).toUpperCase();
	return { entrada, avisos };
}

/** Um item calculado (Node) → item do formato antigo (pura). Ver docs/fiscal/07_endpoint.md, seção 4. */
function itemAntigo(it) {
	const regra = it.regra || {};
	const ipiValor = num(it.ipi.valor);
	const recolhimento = num(it.icms.recolhimento && it.icms.recolhimento.valor);
	const st = num(it.icmsSt.valor);
	const seq = Number(it.sequencia);
	return {
		item: Number.isFinite(seq) && String(it.sequencia).trim() !== '' ? seq : it.item,
		sequencia: it.sequencia,
		produto_id: it.produto,
		cfop: (it.cfop && it.cfop.cfop) || '',
		regra_pis_cofins: num(it.pisCofins && it.pisCofins.regraId),
		aliquota_pis: num(it.pis.aliquota),
		incidencia_pis: num(regra.incidenciaPis),
		base_pis: num(it.pis.base),
		valor_pis: num(it.pis.valor),
		cst_pis: it.pis.cst || '',
		aliquota_cofins: num(it.cofins.aliquota),
		incidencia_cofins: num(regra.incidenciaCofins),
		base_cofins: num(it.cofins.base),
		valor_cofins: num(it.cofins.valor),
		cst_cofins: it.cofins.cst || '',
		aliquota_difal: it.difal.aplica ? num(it.difal.aliquotaInterna) : num(regra.aliquotaDifal),
		base_difal: num(it.difal.base),
		valor_difal: num(it.difal.valor),
		regra_icms: num(it.icms.regraId),
		aliquota_icms: num(it.icms.aliquota),
		incidencia_icms: num(it.icms.incidencia),
		base_icms: num(it.icms.base),
		valor_icms: num(it.icms.valor),
		cst_icms: it.icms.cst || '',
		diferimento_icms: num(it.icms.diferimento),
		aliquota_icms_subtracao: num(it.icmsSubtracao.aliquota),
		incidencia_icms_subtracao: num(it.icmsSubtracao.incidencia),
		aliquota_icmsst: num(it.icmsSt.aliquota),
		incidencia_icmsst: regra.incidenciaSt !== undefined ? num(regra.incidenciaSt) : num(it.icmsSt.incidencia),
		margem_icmsst: num(it.icmsSt.margem),
		pauta_icmsst: num(it.icmsSt.pauta),
		base_icmsst: num(it.icmsSt.base),
		valor_icmsst: st,
		regra_ipi: num(it.ipi.regraId),
		aliquota_ipi: num(it.ipi.aliquota),
		base_ipi: num(it.ipi.base),
		valor_ipi: ipiValor,
		cst_ipi: it.ipi.cst || '',
		tipo_tributo_ipi: it.ipi.tipoTributacao || 'A',
		subtrair_desconto_base_ipi: !!regra.subtrairDescontoBaseIpi,
		regra_fcp: num(it.fcp.regraId),
		aliquota_fcp: num(it.fcp.aliquota),
		base_fcp: num(it.fcp.base),
		valor_fcp: num(it.fcp.valor),
		valor_recolhimento: recolhimento,
		// Como o Delphi (uImpostosPedido l. 1168): bruto − desconto + IPI + ICMS recolhido + ST
		valor_total_liquido: arred(num(it.liquido) + ipiValor + recolhimento + st),
	};
}

/** Resposta do POST /fiscal/impostos → JSON do Delphi (pura). */
function respostaAntiga(r, avisosEntrada = []) {
	const itens = (r.produtos && r.produtos.itens) || [];
	const naoEncontrados = new Set();
	for (const a of r.avisos || []) {
		const m = /^Produto (\d+) não encontrado: item (\d+)/.exec(a);
		if (m) naoEncontrados.add(Number(m[2]));
	}
	const t = (r.produtos && r.produtos.totais) || {};
	const lista = itens.filter((it) => !naoEncontrados.has(it.item)).map(itemAntigo);
	return {
		base_pis: num(t.basePis),
		valor_pis: num(t.pis),
		base_cofins: num(t.baseCofins),
		valor_cofins: num(t.cofins),
		base_difal: num(t.baseDifal),
		valor_difal: num(t.difal),
		base_icms: num(t.baseIcms),
		valor_icms: num(t.icms),
		base_icmsst: num(t.baseIcmsSt),
		valor_icmsst: num(t.icmsSt),
		base_ipi: num(t.baseIpi),
		valor_ipi: num(t.ipi),
		base_fcp: num(t.baseFcp),
		valor_fcp: num(t.fcp),
		valor_recolhimento: num(t.icmsRecolhido),
		produtos: lista,
		total_nota: r.total ? num(r.total.total) : num(t.totalNota),
		avisos: [...avisosEntrada, ...(r.avisos || [])],
	};
}

/**
 * Calcula no formato antigo.
 * @param {object} corpo JSON do /pedido/imposto
 * @param {object} [opcoes] as de calcular.js (`req`, `transaction`, testes)
 */
async function calcular(corpo, opcoes = {}) {
	const { calcular: calcularNovo } = require('./calcular');
	const c = corpo || {};
	const problemas = [];
	if (!informado(c.filial_id)) problemas.push('Informe a empresa (filial_id)');
	if (!informado(c.cliente_id) && !informado(c.fornecedor_id) && !informado(c.cliente_cpfcnpj) && !informado(c.fornecedor_cpfcnpj)) {
		problemas.push('Informe o cliente (cliente_id) ou o fornecedor (fornecedor_id)');
	}
	if (!Array.isArray(c.produtos) || !c.produtos.length) problemas.push('Informe ao menos um produto');
	if (problemas.length) throw new ErroCalculo('Não foi possível calcular os impostos', 422, problemas);
	const { entrada, avisos } = converterEntrada(c);
	const r = await calcularNovo(entrada, { ...opcoes, transacaoPadrao: TRANSACAO_VENDA_SEM_CODIGO });
	return respostaAntiga(r, avisos);
}

module.exports = { calcular, converterEntrada, respostaAntiga, itemAntigo, despesa, presencaAntiga, freteAntigo };
