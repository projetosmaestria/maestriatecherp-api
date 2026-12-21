const calculo = require('../../vendas/previsao_viagem/calculo');

/*
 * Previsão de viagem na impressão com modelo (chamado 51693, etapa 2, decisão 8 de 18/12/2026): o documento de venda com
 * previsão pode sair com o frete CIF (junto com o produto: o frete rateado no valor unitário, como o orçamento grava no
 * CIF) ou FOB (separado: o produto sem o frete e o frete no total), escolhido na hora de imprimir. O total geral é o
 * mesmo nas duas. Sem escolha, sai como está gravado (CIF embutido; FOB e Outro com o frete separado).
 * Também monta o grupo "Previsão de viagem" (km, modalidade, viagens) e a lista das viagens por tipo de veículo.
 *
 *   ajustar(v, modo)   v = registro lido (GET /pedidos_venda/:id, com previsao_viagem e itens com frete_unitario);
 *                      modo 'CIF' | 'FOB' | '' → { v (cópia com itens/frete ajustados), previsao, viagens }
 */

const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round(n(v) * 100) / 100;
const MODALIDADES = { CIF: 'CIF (frete por conta do vendedor)', FOB: 'FOB (frete por conta do comprador)', OUTRO: 'Outro (CT-e)' };
const IMPRESSAO = { CIF: 'Frete junto com o produto', FOB: 'Frete separado do produto' };

/** Modo de impressão normalizado: 'CIF', 'FOB' ou '' (como gravado). */
function modoDe(valor) {
	const m = String(valor || '').trim().toUpperCase();
	return m === 'CIF' || m === 'FOB' ? m : '';
}

function ajustar(v, modoInformado) {
	const prev = v && v.previsao_viagem;
	if (!prev) return { v, previsao: null, viagens: [] };
	const itens = (v.itens || []).map((i) => ({ ...i }));
	const embutido = r2(itens.reduce((s, i) => s + n(i.quantidade) * n(i.frete_unitario), 0));
	const gravado = embutido > 0 ? 'CIF' : 'FOB';
	const modo = modoDe(modoInformado) || gravado;
	let frete = n(v.frete);
	const total = (i) => r2(n(i.quantidade) * n(i.unitario) - n(i.desconto));

	if (modo === 'FOB' && embutido > 0) {
		// Tira o frete do valor unitário e o leva para o frete do documento
		for (const i of itens) {
			i.unitario = i.unitario_sem_frete !== undefined ? n(i.unitario_sem_frete) : Math.round((n(i.unitario) - n(i.frete_unitario)) * 1e7) / 1e7;
			i.frete_unitario = 0;
			i.total = total(i);
		}
		frete = r2(frete + embutido);
	} else if (modo === 'CIF' && embutido > 0) {
		// CIF como gravado: total do item pelo unitário exato (sem frete + frete, 7 casas), não pelo de 4 casas da leitura,
		// para a soma dos produtos bater com o total do documento
		for (const i of itens) {
			if (i.unitario_sem_frete === undefined) continue;
			i.unitario = Math.round((n(i.unitario_sem_frete) + n(i.frete_unitario)) * 1e7) / 1e7;
			i.total = total(i);
		}
	} else if (modo === 'CIF' && !(embutido > 0) && frete > 0) {
		// Rateia o frete da previsão (no máximo o do documento) no valor unitário dos produtos, como o orçamento faz no CIF
		const parte = r2(Math.min(frete, n(prev.valor_total) || frete));
		const base = itens.map((i) => ({ quantidade: n(i.quantidade), bruto: n(i.quantidade) * n(i.unitario) }));
		const unitarios = calculo.ratear(base, parte);
		itens.forEach((i, k) => {
			i.frete_unitario = unitarios[k];
			i.unitario = Math.round((n(i.unitario) + unitarios[k]) * 1e7) / 1e7;
			i.total = total(i);
		});
		frete = r2(frete - parte);
	}

	const freteNoProduto = r2(itens.reduce((s, i) => s + n(i.quantidade) * n(i.frete_unitario), 0));
	const previsao = {
		km: n(prev.km), modalidade: MODALIDADES[prev.modalidade] || prev.modalidade || '', modalidade_codigo: prev.modalidade || '',
		com_cte: prev.com_cte === 'S' ? 'Sim' : 'Não', total_viagens: n(prev.total_viagens), valor_total: n(prev.valor_total),
		impressao: IMPRESSAO[modo], impressao_codigo: modo, frete_no_produto: freteNoProduto, frete_separado: r2(modo === 'FOB' ? frete : 0),
		observacoes: String(prev.observacoes || ''),
	};
	const viagens = (prev.viagens || []).map((x) => ({
		tipo: String(x.descricao || ''), quantidade: n(x.quantidade), valor_viagem: n(x.valor_viagem), valor_total: n(x.valor_total),
	}));
	return { v: { ...v, itens, frete }, previsao, viagens };
}

module.exports = { ajustar, modoDe, MODALIDADES, IMPRESSAO };
