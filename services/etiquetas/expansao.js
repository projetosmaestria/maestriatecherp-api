/*
 * Quantas etiquetas sai de cada documento, conforme a unidade do modelo (docs/etiquetas/01_analise.md, 1.4 e 4.7).
 * Sem banco: recebe os documentos já lidos (services/etiquetas/dados.js) e o pedido da tela.
 *
 *   DOCUMENTO   uma por documento × cópias
 *   VOLUME      uma por volume (volume.numero/total); volumes informados na tela > volumes do documento
 *               (nota: cad_nf.QUANTIDADE; pedido: cad_orca.QUANTIDADE; caixa: caixas do pedido); sem volumes → 422
 *               pedindo a quantidade (as notas têm volumes em só ~27% dos casos)
 *   ITEM        uma por item marcado × cópias do item; com "volumes do produto", × volumes do cadastro
 *               (regra do desktop, uPedidoUtils.pas: inteiro = VOLUMES; fracionado = trunc(VOLUMES × quantidade); mínimo 1),
 *               numeradas n/total no documento
 *   QUANTIDADE  uma por unidade da quantidade do item (arredondada para cima) × cópias
 *
 * Documento lido:  { id, rotulo, valores, volumes, volumesDetalhe?: [valores], itens: [{ seq, valores, quantidade, volumesProduto }] }
 * Pedido da tela:  { copias, registros: [{ id, copias, volumes, itens?: [{ seq, copias, volumes }] }] }
 */

const LIMITE_ETIQUETAS = 2000;

const inteiro = (v, padrao) => {
	const n = Number(v);
	return Number.isFinite(n) && n >= 0 ? Math.floor(n) : padrao;
};

/** Volumes de um item pela regra do desktop (volumes do cadastro do produto). */
function volumesDoProduto(volumesCadastro, quantidade) {
	const vol = Number(volumesCadastro) || 0;
	let n = 1;
	if (vol > 0 && Number.isInteger(vol)) n = vol;
	else if (vol > 0) n = Math.trunc(vol * (Number(quantidade) || 0));
	return Math.max(n, 1);
}

/**
 * Lista de etiquetas (valores de cada uma, na ordem de impressão), quantidade por documento e problemas (422).
 * `limite` evita PDF gigante: acima dele, nada é gerado e o problema pede para dividir a geração.
 */
function expandir({ unidade, volumesProduto = false, documentos = [], pedido = {}, limite = LIMITE_ETIQUETAS }) {
	const problemas = [];
	const etiquetas = [];
	const porDocumento = {};
	const copiasPadrao = Math.max(inteiro(pedido.copias, 1), 1);
	const pedidos = new Map((pedido.registros || []).map((r) => [String(r.id), r]));
	const semVolume = [];
	let total = 0;
	let estourou = false;

	const empurrar = (valores) => {
		total++;
		if (total > limite) { estourou = true; return; }
		etiquetas.push(valores);
	};

	for (const doc of documentos) {
		const pedidoDoc = pedidos.get(String(doc.id)) || {};
		const copias = Math.max(inteiro(pedidoDoc.copias, copiasPadrao), 0);
		const antes = total;

		if (unidade === 'DOCUMENTO') {
			for (let c = 1; c <= copias && !estourou; c++) empurrar({ ...doc.valores, 'geral.copia': String(c) });
		} else if (unidade === 'VOLUME') {
			const informado = inteiro(pedidoDoc.volumes, 0);
			const doDocumento = Math.ceil(Number(doc.volumes) || 0);
			const n = informado > 0 ? informado : doDocumento;
			if (n <= 0) { semVolume.push(doc.rotulo || String(doc.id)); continue; }
			for (let i = 1; i <= n && !estourou; i++) {
				const detalhe = (doc.volumesDetalhe && doc.volumesDetalhe[i - 1]) || {}; // caixa: numeração própria (caixa n do pedido)
				const volume = { 'volume.numero': String(i), 'volume.total': String(n), 'volume.texto': `${i}/${n}` };
				for (let c = 1; c <= copias && !estourou; c++) empurrar({ ...doc.valores, ...volume, ...detalhe, 'geral.copia': String(c) });
			}
		} else if (unidade === 'ITEM' || unidade === 'QUANTIDADE') {
			// Itens marcados na tela (sem lista: todos), com as cópias/volumes de cada um
			const marcados = Array.isArray(pedidoDoc.itens) ? new Map(pedidoDoc.itens.map((i) => [String(i.seq), i])) : null;
			const plano = [];
			for (const item of doc.itens || []) {
				const escolha = marcados ? marcados.get(String(item.seq)) : {};
				if (!escolha) continue;
				const copiasItem = Math.max(inteiro(escolha.copias, copias), 0);
				let vols = 1;
				if (unidade === 'QUANTIDADE') vols = Math.max(Math.ceil(Number(item.quantidade) || 0), 0);
				else if (inteiro(escolha.volumes, 0) > 0) vols = inteiro(escolha.volumes, 1);
				else if (volumesProduto) vols = volumesDoProduto(item.volumesProduto, item.quantidade);
				plano.push({ item, vols, copiasItem });
			}
			const totalDoc = plano.reduce((s, p) => s + p.vols, 0);
			let numero = 0;
			for (const { item, vols, copiasItem } of plano) {
				for (let i = 1; i <= vols && !estourou; i++) {
					numero++;
					const volume = { 'volume.numero': String(numero), 'volume.total': String(totalDoc), 'volume.texto': `${numero}/${totalDoc}` };
					for (let c = 1; c <= copiasItem && !estourou; c++) empurrar({ ...doc.valores, ...item.valores, ...volume, 'geral.copia': String(c) });
				}
			}
		} else {
			problemas.push(`Unidade do modelo inválida: ${unidade}`);
			break;
		}
		porDocumento[doc.id] = total - antes;
		if (estourou) break;
	}

	if (semVolume.length) {
		problemas.push(`Informe a quantidade de etiquetas (volumes) de: ${semVolume.join(', ')} — o documento não tem volumes gravados`);
	}
	if (estourou) problemas.push(`A geração passa de ${limite.toLocaleString('pt-BR')} etiquetas: escolha menos documentos ou menos cópias e gere em partes`);
	if (!problemas.length && total === 0) problemas.push('Nenhuma etiqueta a gerar: confira os itens marcados e as cópias');
	return { etiquetas: problemas.length ? [] : etiquetas, porDocumento, total, problemas, semVolume };
}

module.exports = { expandir, volumesDoProduto, LIMITE_ETIQUETAS };
