const { ErroBaixa, r2 } = require('../../financeiro/baixa/banco');
const vencimentos = require('../../../utils/vencimento');
const { COLUNAS, TAMANHOS, LIMITE_LINHAS, NFSE_LIBERA, PEDIDO } = require('./tabelas');

/*
 * Regras puras da Planilha de Serviços: leitura das linhas (btnImportarExcelClick do cadastro), validação do
 * cabeçalho, situação deduzida, o que impede cada ação e o cálculo dos tributos de um pedido (GerarPedidos).
 */

const texto = (v) => String(v === null || v === undefined ? '' : v).replace(/\s+/g, ' ').trim();

/** Número da planilha: 1.76, "1,76" ou "1.234,56". */
function numero(v) {
	if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
	let t = texto(v).replace(/[R$\s]/g, '');
	if (!t) return 0;
	if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
	const n = Number(t);
	return Number.isFinite(n) ? n : 0;
}

/** Código lido como número no Excel (5101781943.0) vira texto sem casas. */
const codigo = (v) => (typeof v === 'number' && Number.isFinite(v) ? String(Math.round(v)) : texto(v));

/** Uma linha (vetor A..J). Erros: cidade vazia (como o desktop), pedido vazio e valor zerado ou negativo. */
function normalizarLinha(celulas = [], numeroLinha = 0) {
	const c = (campo) => celulas[COLUNAS.findIndex((x) => x.campo === campo)];
	const erros = [];
	const servico = texto(c('servico')).slice(0, TAMANHOS.servico);
	const cidade = texto(c('cidade')).toUpperCase();
	const pedido = codigo(c('pedido'));
	const valor = r2(numero(c('valor')));
	if (!cidade) erros.push('coluna CIDADE vazia');
	if (cidade.length > TAMANHOS.cidade) erros.push(`cidade com mais de ${TAMANHOS.cidade} caracteres`);
	if (!pedido) erros.push('coluna PEDIDO vazia');
	else if (!/^\d+$/.test(pedido)) erros.push(`pedido "${pedido}" não é numérico (vai para o código externo do pedido)`);
	else if (pedido.length > TAMANHOS.pedido) erros.push(`pedido com mais de ${TAMANHOS.pedido} caracteres`);
	if (!(valor > 0)) erros.push('valor zerado ou inválido');
	const contrato = codigo(c('contrato')).slice(0, TAMANHOS.contrato);
	const avisos = contrato && !/^\d+$/.test(contrato) ? [`contrato "${contrato}" não é numérico: fica só nas observações do pedido`] : [];
	return {
		linha: numeroLinha, servico, estado: texto(c('estado')).toUpperCase().slice(0, 2), cidade,
		centro_custo: texto(c('centro_custo')).toUpperCase(), projeto: texto(c('projeto')).toUpperCase(),
		contrato, pedido, item_pedido: codigo(c('item_pedido')).slice(0, TAMANHOS.item_pedido),
		valor, cliente: codigo(c('cliente')).slice(0, TAMANHOS.nova_filial), erros, avisos,
	};
}

/** Linhas enviadas pela tela. Sem a coluna A (serviço) a linha é ignorada, como no desktop. Pedido + item repetido é erro. */
function lerLinhas(body = {}) {
	const brutas = Array.isArray(body.linhas) ? body.linhas : [];
	const numeros = Array.isArray(body.numeros) ? body.numeros : [];
	if (brutas.length > LIMITE_LINHAS) throw new ErroBaixa(422, `A planilha tem ${brutas.length} linhas; importe até ${LIMITE_LINHAS} por vez.`);
	const vistos = new Map();
	const linhas = brutas
		.map((l, i) => ({ celulas: Array.isArray(l) ? l : [], numero: Number(numeros[i]) || i + 2 }))
		.filter((l) => texto(l.celulas[0]) !== '')
		.map((l) => {
			const n = normalizarLinha(l.celulas, l.numero);
			const k = `${n.pedido}|${n.item_pedido}`;
			if (n.pedido) {
				if (vistos.has(k)) n.erros.push(`pedido ${n.pedido} item ${n.item_pedido} repetido (linha ${vistos.get(k)})`);
				else vistos.set(k, n.linha);
			}
			return n;
		});
	if (!linhas.length) throw new ErroBaixa(422, 'A planilha não tem serviços. Confira se os dados começam na linha 2, na ordem: serviço, UF, cidade, centro de custo, projeto, contrato, pedido, item, valor e nova filial.');
	return linhas;
}

const dataIso = (v) => {
	const t = texto(v).slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) && !Number.isNaN(Date.parse(`${t}T00:00:00Z`)) ? t : '';
};

/** Cabeçalho da planilha (empresa, cliente, tipo de recebimento e vencimento), com as mensagens do desktop. */
function normalizarCabecalho(body = {}) {
	const erros = [];
	const empresa = Number(body.empresa) || 0;
	const cliente = Number(body.cliente) || 0;
	const tipoRecebimento = Number(body.tipo_recebimento) || 0;
	const vencimento = dataIso(body.vencimento);
	if (!empresa) erros.push('Informe a empresa/filial que irá emitir a NFS-e.');
	if (!cliente) erros.push('Informe o cliente para quem irá emitir a NFS-e.');
	if (!tipoRecebimento) erros.push('Informe o tipo de recebimento da parcela.');
	if (!vencimento) erros.push('Informe o vencimento da parcela.');
	else if (vencimentos.erro(vencimento)) erros.push(vencimentos.erro(vencimento));
	if (erros.length) throw new ErroBaixa(422, erros.join(' '));
	return {
		empresa, cliente, tipoRecebimento, vencimento,
		arquivo: texto(body.arquivo).slice(0, TAMANHOS.arquivo) || 'planilha.xlsx',
		contrato: texto(body.contrato).slice(0, TAMANHOS.contrato), novaFilial: texto(body.nova_filial).slice(0, TAMANHOS.nova_filial),
	};
}

const nfseValida = (p) => (p.nfse || []).some((s) => !NFSE_LIBERA.includes(String(s || '').toUpperCase()));
const faturado = (p) => String(p.situacao || '').toUpperCase() !== PEDIDO.situacao || Number(p.ordem) > 0 || nfseValida(p);

/** Situação deduzida: N, P, L (planilha ou pedido em lote) ou F (pedido com NFS-e válida). */
function situacao(planilha, pedidos = []) {
	if (String(planilha.gerou) !== 'P' || !pedidos.length) return String(planilha.gerou) === 'P' ? 'P' : 'N';
	if (pedidos.some(nfseValida)) return 'F';
	if (Number(planilha.lote) > 0 || pedidos.some((p) => Number(p.lote) > 0)) return 'L';
	return 'P';
}

const lista = (pedidos, filtro) => pedidos.filter(filtro).map((p) => p.codigo).slice(0, 10).join(', ');

/**
 * O que impede cada ação. `estado`: { gerou, lote, pedidos: [{ codigo, situacao, lote, ordem, nfse: [situações] }] }.
 * O desktop só olhava GEROU_PEDIDO e o lote; aqui o pedido já faturado (situação diferente de AI, em ordem de
 * faturamento ou com NFS-e válida) também impede excluir e recalcular.
 */
function bloqueios(acao, estado) {
	const pedidos = estado.pedidos || [];
	const gerou = String(estado.gerou || 'N');
	const m = [];
	if (acao === 'alterar') {
		if (gerou !== 'N') m.push('os pedidos já foram gerados');
	} else if (acao === 'gerar') {
		if (gerou !== 'N') m.push('os pedidos desta planilha já foram gerados');
	} else if (acao === 'recalcular') {
		if (gerou === 'N') m.push('gere os pedidos antes de recalcular');
		if (pedidos.some(faturado)) m.push(`há pedidos já faturados ou em ordem de faturamento (${lista(pedidos, faturado)})`);
	} else if (acao === 'lote') {
		if (gerou === 'N') m.push('gere os pedidos antes de formar o lote');
		if (Number(estado.lote) > 0) m.push(`a planilha já está no lote ${estado.lote}`);
		else if (gerou === 'P' && !pedidos.some((p) => !faturado(p) && !(Number(p.lote) > 0))) m.push('não há pedido em aberto fora de lote');
	} else if (acao === 'excluir') {
		if (pedidos.some(nfseValida)) m.push(`há pedidos com NFS-e emitida (${lista(pedidos, nfseValida)}); cancele as notas antes`);
		const emLote = (p) => Number(p.lote) > 0;
		if (pedidos.some(emLote)) m.push(`há pedidos no lote de faturamento ${pedidos.find(emLote).lote}`);
		else if (Number(estado.lote) > 0) m.push(`a planilha está no lote ${estado.lote}`);
		const outros = (p) => !nfseValida(p) && !emLote(p) && faturado(p);
		if (pedidos.some(outros)) m.push(`há pedidos já faturados ou em ordem de faturamento (${lista(pedidos, outros)})`);
	}
	return m;
}

/**
 * Tributos de um pedido (GerarPedidos do desktop). Cada item: { valor, servico, itemPedido, percServico, percMaterial,
 * regra: { regraId, aliquota, reter, codigoServicoMunicipio, codigoBeneficioMunicipio } }. Pura.
 *
 * Base do ISS = valor × % de serviço da cidade do cliente (ou o valor cheio); ISS = base × alíquota; INSS = base ×
 * alíquota do INSS (parâmetros); o total geral desconta o INSS e o ISS retido. Com % de material, o restante entra
 * como outro serviço "FORNECIMENTO DE MATERIAL", sem ISS.
 *
 * Diferenças do desktop (erros corrigidos): a base do ISS do pedido (cad_orca.BASE_ISSQN) é a soma das bases dos itens
 * (o desktop gravava a do último item) e a parcela é o total geral (o desktop descontava o ISS retido conforme o último
 * item, e a parcela podia ficar diferente do total do pedido).
 */
function calcularPedido(itens, aliquotaInss) {
	const servicos = [];
	const atualizacoes = [];
	let totalServicos = 0; let base = 0; let iss = 0; let issRetido = 0; let inss = 0;
	let codigoServicoMunicipio = '';
	let material = false;
	for (const it of itens) {
		const valor = Number(it.valor) || 0;
		const perc = Number(it.percServico) || 0;
		const baseItem = perc > 0 ? (valor * perc) / 100 : valor;
		const regra = it.regra || {};
		const aliq = Number(regra.aliquota) || 0;
		const issItem = (baseItem * aliq) / 100;
		const inssItem = (baseItem * (Number(aliquotaInss) || 0)) / 100;
		totalServicos += valor; base += baseItem; iss += issItem; inss += inssItem;
		if (regra.reter) issRetido += issItem;
		servicos.push({ servico: it.servico, unitario: r2(baseItem), complemento: String(it.itemPedido || ''), regra: regra.regraId || 0, aliquota: aliq, reter: regra.reter ? 'S' : 'N' });
		if ((Number(it.percMaterial) || 0) > 0) {
			servicos.push({ servico: it.servico, unitario: r2(valor - baseItem), complemento: PEDIDO.complementoMaterial, regra: 0, aliquota: 0, reter: 'N' });
		}
		if (perc > 0) material = true;
		if (regra.codigoServicoMunicipio) codigoServicoMunicipio = regra.codigoServicoMunicipio;
		atualizacoes.push({
			id: it.id, regra: regra.regraId || 0, aliquotaIss: aliq, aliquotaInss: Number(aliquotaInss) || 0, base: r2(baseItem),
			codigoServicoMunicipio: regra.codigoServicoMunicipio || '', codigoBeneficioMunicipio: regra.codigoBeneficioMunicipio || '',
		});
	}
	const totalGeral = r2(totalServicos - inss - issRetido);
	return {
		servicos, atualizacoes,
		totais: { totalServicos: r2(totalServicos), base: r2(base), iss: r2(iss), issRetido: r2(issRetido), inss: r2(inss), totalGeral, parcela: totalGeral },
		codigoServicoMunicipio, campoExtra2: material ? PEDIDO.complementoMaterial : '',
	};
}

module.exports = { texto, numero, normalizarLinha, lerLinhas, normalizarCabecalho, situacao, bloqueios, calcularPedido, nfseValida, faturado };
