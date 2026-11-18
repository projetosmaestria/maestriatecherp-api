/*
 * Regras de cálculo da cotação de compra (Compras > Cotações), sem acesso ao banco — usadas pelos controllers
 * controllers/compra/cotacao_compra*.js e testadas em test/compra/cotacao_compra.test.js.
 *
 *   lerPrazos('30/60/90')                 prazos de pagamento em dias informados pelo fornecedor
 *   parcelasPelosPrazos(total, prazos, d)  parcelas do orçamento gerado (uma por prazo; sem prazo, 1 parcela em d)
 *   custoUnitario(oferta)                 (preço − desconto por unidade) × (1 + IPI %) — base da comparação
 *   montarMapa({ itens, fornecedores, ofertas })   mapa comparativo item × fornecedor com o menor preço
 *   menoresPrecos(mapa)                   vencedor de cada item pelo menor custo (desempate: menor prazo, ordem)
 *   gruposParaOrcamento(mapa, opcoes)     itens vencedores agrupados por fornecedor e os problemas que impedem gerar
 *
 * Itens e ofertas são de produto (tipo 'P', o padrão, com `produto`) ou de serviço (tipo 'S', com `servico`), como
 * valor_cota.PROD_SERV; a chave de cada item é chaveDe(x) = 'P:<produto>' ou 'S:<servico>' (os códigos se repetem
 * entre produtos e serviços). O item sem cadastro (produto ou serviço que ainda não existe no cadastro, só da web —
 * docs/compras/item_sem_cadastro.md) tem `sem_cadastro: <ID>` e a chave 'N:<ID>'; as ofertas dele também.
 */

/** Chave do item/oferta: 'P:<produto>', 'S:<servico>' ou 'N:<id do item sem cadastro>'. */
const chaveDe = (x) => {
	if (x && Number(x.sem_cadastro) > 0) return `N:${Number(x.sem_cadastro)}`;
	return x && x.tipo === 'S' ? `S:${Number(x.servico)}` : `P:${Number(x && x.produto)}`;
};
/** Código do item (produto, serviço ou o ID do item sem cadastro) e o rótulo "código - descrição". */
const codigoDe = (x) => {
	if (x && Number(x.sem_cadastro) > 0) return Number(x.sem_cadastro);
	return x && x.tipo === 'S' ? Number(x.servico) : Number(x && x.produto);
};
const rotuloDe = (x) => (x && Number(x.sem_cadastro) > 0
	? `${x.tipo === 'S' ? 'serviço' : 'produto'} sem cadastro "${x.descricao || ''}"`
	: `${x.tipo === 'S' ? 'serviço ' : ''}${codigoDe(x)} - ${x.descricao || ''}`.trim());

const SITUACOES = { EA: 'Em aberto', AP: 'Aprovada', RE: 'Cancelada' };

// Situação do fornecedor na cotação (link e resposta). Sem link (etapa atual), "respondida" quando o comprador digitou
const SITUACOES_RESPOSTA = {
	N: 'Aguardando resposta', E: 'Link enviado', V: 'Link visto', R: 'Rascunho do fornecedor', C: 'Respondida', D: 'Recusou', X: 'Encerrada',
};

const LIMITE_PARCELAS = 24;
const MAX_PRAZO = 999;

const numero = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const arred = (v, casas = 2) => Math.round(numero(v) * 10 ** casas) / 10 ** casas;

/**
 * Prazos de pagamento em dias: "30/60/90", "28 56", "30,60", "0" (à vista) ou vazio. Devolve { prazos, erro }.
 * Aceita até 24 prazos de 0 a 999 dias, em ordem crescente.
 */
function lerPrazos(texto) {
	const t = String(texto ?? '').trim();
	if (!t) return { prazos: [], erro: null };
	if (!/^[\d\s/,;+-]+$/.test(t)) return { prazos: [], erro: 'Prazos de pagamento: use só números de dias separados por barra (ex.: 30/60/90).' };
	const prazos = t.split(/[\s/,;+-]+/).filter(Boolean).map((p) => parseInt(p, 10));
	if (!prazos.length) return { prazos: [], erro: null };
	if (prazos.length > LIMITE_PARCELAS) return { prazos: [], erro: `Prazos de pagamento: até ${LIMITE_PARCELAS} parcelas.` };
	if (prazos.some((p) => !Number.isInteger(p) || p < 0 || p > MAX_PRAZO)) return { prazos: [], erro: `Prazos de pagamento: cada prazo vai de 0 a ${MAX_PRAZO} dias.` };
	if (prazos.some((p, i) => i > 0 && p <= prazos[i - 1])) return { prazos: [], erro: 'Prazos de pagamento: informe os dias em ordem crescente (ex.: 30/60/90).' };
	return { prazos, erro: null };
}

/** Texto normalizado dos prazos ("30/60/90"). */
const textoPrazos = (prazos) => prazos.join('/');

function somarDias(iso, dias) {
	const [a, m, d] = String(iso).slice(0, 10).split('-').map(Number);
	const data = new Date(Date.UTC(a, m - 1, d + dias));
	return data.toISOString().slice(0, 10);
}

/**
 * Parcelas do orçamento: uma por prazo, com o valor dividido igualmente e a diferença de arredondamento na última.
 * Sem prazos, uma parcela vencendo na data base (como o desktop, que gera 1 parcela com vencimento no dia).
 */
function parcelasPelosPrazos(total, prazos, dataBase) {
	const t = arred(total);
	if (t <= 0) return [];
	const lista = prazos && prazos.length ? prazos : [0];
	const valor = Math.floor((t / lista.length) * 100) / 100;
	let restante = t;
	return lista.map((dias, i) => {
		const v = i === lista.length - 1 ? arred(restante) : valor;
		restante = arred(restante - v);
		return { vencimento: somarDias(dataBase, dias), valor: v };
	});
}

/** Preço líquido por unidade com o IPI, usado para comparar os fornecedores. */
function custoUnitario(o) {
	if (!o) return 0;
	const liquido = Math.max(0, numero(o.preco) - numero(o.desconto));
	return arred(liquido * (1 + numero(o.perc_ipi) / 100), 6);
}

/** Oferta válida para comparar e para vencer: preço maior que zero e item disponível. */
const cotada = (o) => !!o && numero(o.preco) > 0 && o.disponivel !== 'N' && o.disponivel !== false;

/**
 * Mapa comparativo. Entradas:
 *   itens:        [{ produto, descricao, quantidade, unidade }]
 *   fornecedores: [{ fornecedor, nome, ... }] (na ordem da cotação)
 *   ofertas:      [{ produto, fornecedor, preco, desconto, perc_ipi, prazo_entrega_dias, marca, codigo_fornecedor,
 *                    observacao, disponivel ('S'|'N'), marcado ('S'|'N') }]
 * Saída: itens com as ofertas por fornecedor (custo, total do item, menor) e o vencedor marcado; fornecedores com
 * totais (cotado, itens cotados/não cotados, vencedor); totais gerais (menor possível e escolhido).
 */
function montarMapa({ itens = [], fornecedores = [], ofertas = [] }) {
	const porChave = new Map(ofertas.map((o) => [`${chaveDe(o)}|${o.fornecedor}`, o]));
	const resumo = new Map(fornecedores.map((f) => [Number(f.fornecedor), {
		fornecedor: Number(f.fornecedor), itens_cotados: 0, itens_nao_cotados: 0, itens_indisponiveis: 0, total_cotado: 0,
		itens_vencedor: 0, total_vencedor: 0,
	}]));
	let totalMenor = 0;
	let totalEscolhido = 0;
	const linhas = itens.map((item) => {
		const quantidade = numero(item.quantidade);
		const porFornecedor = {};
		let menor = null;
		const marcados = [];
		for (const f of fornecedores) {
			const cod = Number(f.fornecedor);
			const o = porChave.get(`${chaveDe(item)}|${cod}`);
			const r = resumo.get(cod);
			const valida = cotada(o);
			const custo = valida ? custoUnitario(o) : 0;
			const total = valida ? arred(custo * quantidade) : 0;
			porFornecedor[cod] = {
				cotado: valida,
				indisponivel: !!o && (o.disponivel === 'N' || o.disponivel === false),
				preco: o ? numero(o.preco) : 0, desconto: o ? numero(o.desconto) : 0, perc_ipi: o ? numero(o.perc_ipi) : 0,
				prazo_entrega_dias: o ? numero(o.prazo_entrega_dias) : 0, marca: o ? o.marca || '' : '',
				codigo_fornecedor: o ? o.codigo_fornecedor || '' : '', observacao: o ? o.observacao || '' : '',
				// Só do item sem cadastro: o que o fornecedor oferece
				...(Number(item.sem_cadastro) > 0 ? { modelo: o ? o.modelo || '' : '', descricao_oferta: o ? o.descricao_oferta || '' : '' } : {}),
				custo, total, menor: false, vencedor: !!o && o.marcado === 'S',
			};
			if (porFornecedor[cod].vencedor) marcados.push(cod);
			if (valida) {
				r.itens_cotados++;
				r.total_cotado = arred(r.total_cotado + total);
				if (!menor || custo < menor.custo) menor = { fornecedor: cod, custo };
			} else if (porFornecedor[cod].indisponivel) {
				r.itens_indisponiveis++;
			} else {
				r.itens_nao_cotados++;
			}
		}
		// Todos os fornecedores com o mesmo menor custo ficam destacados
		if (menor) {
			for (const [cod, o] of Object.entries(porFornecedor)) if (o.cotado && o.custo === menor.custo) o.menor = true;
			totalMenor = arred(totalMenor + menor.custo * quantidade);
		}
		for (const cod of marcados) {
			const o = porFornecedor[cod];
			const r = resumo.get(cod);
			if (r && o.cotado) {
				r.itens_vencedor++;
				r.total_vencedor = arred(r.total_vencedor + o.total);
				totalEscolhido = arred(totalEscolhido + o.total);
			}
		}
		return {
			...item, tipo: item.tipo === 'S' ? 'S' : 'P', chave: chaveDe(item), quantidade, ofertas: porFornecedor, menor_custo: menor ? menor.custo : null,
			vencedores: marcados, vencedor: marcados.length === 1 ? marcados[0] : null, cotacoes: Object.values(porFornecedor).filter((o) => o.cotado).length,
		};
	});
	return {
		itens: linhas,
		fornecedores: fornecedores.map((f) => ({ ...f, ...resumo.get(Number(f.fornecedor)) })),
		total_menor: arred(totalMenor),
		total_escolhido: arred(totalEscolhido),
		itens_sem_cotacao: linhas.filter((l) => !l.cotacoes).length,
		itens_sem_vencedor: linhas.filter((l) => !l.vencedores.length).length,
	};
}

/**
 * Vencedor de cada item pelo menor custo (preço − desconto, com IPI). Empate: o de menor prazo de entrega e, depois,
 * o primeiro na ordem dos fornecedores. Itens sem nenhuma cotação ficam sem vencedor.
 */
function menoresPrecos(mapa) {
	const ordem = mapa.fornecedores.map((f) => Number(f.fornecedor));
	return mapa.itens.map((item) => {
		let melhor = null;
		for (const cod of ordem) {
			const o = item.ofertas[cod];
			if (!o || !o.cotado) continue;
			if (!melhor || o.custo < melhor.custo || (o.custo === melhor.custo && (o.prazo_entrega_dias || 0) < (melhor.prazo || 0))) {
				melhor = { fornecedor: cod, custo: o.custo, prazo: o.prazo_entrega_dias || 0 };
			}
		}
		const semCadastro = Number(item.sem_cadastro) > 0;
		return {
			tipo: item.tipo === 'S' ? 'S' : 'P', produto: item.tipo === 'S' || semCadastro ? undefined : item.produto,
			servico: item.tipo === 'S' && !semCadastro ? item.servico : undefined, sem_cadastro: semCadastro ? Number(item.sem_cadastro) : undefined,
			chave: chaveDe(item), fornecedor: melhor ? melhor.fornecedor : null,
		};
	});
}

/**
 * Itens vencedores por fornecedor, para gerar um orçamento por fornecedor. `fornecedores` (opcional) limita a geração
 * a esses fornecedores. Problemas que impedem gerar (só dos itens vencedores — valores zerados de quem não venceu não
 * bloqueiam): item com mais de um vencedor, vencedor sem preço ou que marcou o item como indisponível, e item sem
 * cadastro escolhido para um dos fornecedores (precisa ser cadastrado ou associado antes; os sem cadastro que não estão
 * escolhidos não bloqueiam). Devolve { grupos: [{ fornecedor, itens: [{ item, oferta }] }], problemas: [texto],
 * sem_cadastro: [{ id, descricao, fornecedor, nome }] (os itens sem cadastro que impedem).
 */
function gruposParaOrcamento(mapa, { fornecedores = null } = {}) {
	const filtro = fornecedores && fornecedores.length ? new Set(fornecedores.map(Number)) : null;
	const nomes = new Map(mapa.fornecedores.map((f) => [Number(f.fornecedor), f.nome || `Fornecedor ${f.fornecedor}`]));
	const problemas = [];
	const semCadastro = [];
	const grupos = new Map();
	for (const item of mapa.itens) {
		const vencedores = item.vencedores.filter((c) => !filtro || filtro.has(Number(c)));
		if (!vencedores.length) continue;
		const rotulo = rotuloDe(item);
		if (Number(item.sem_cadastro) > 0) {
			const cod = Number(vencedores[0]);
			semCadastro.push({ id: Number(item.sem_cadastro), tipo: item.tipo === 'S' ? 'S' : 'P', descricao: item.descricao || '', fornecedor: cod, nome: nomes.get(cod) });
			problemas.push(`O ${rotulo} está escolhido para ${nomes.get(cod)} e ainda não tem cadastro: use "Cadastrar ${item.tipo === 'S' ? 'serviço' : 'produto'}" ou "Associar a um ${item.tipo === 'S' ? 'serviço' : 'produto'} existente" no item antes de gerar o orçamento.`);
			continue;
		}
		if (item.vencedores.length > 1) {
			problemas.push(`O item ${rotulo} está escolhido para mais de um fornecedor (${item.vencedores.map((c) => nomes.get(Number(c))).join(', ')}): deixe um só no mapa.`);
			continue;
		}
		const cod = Number(vencedores[0]);
		const o = item.ofertas[cod];
		if (!o || !o.cotado) {
			problemas.push(`O item ${rotulo} está escolhido para ${nomes.get(cod)}, que ${o && o.indisponivel ? 'não tem o item' : 'não informou o preço'}: escolha outro fornecedor ou digite o preço.`);
			continue;
		}
		if (!grupos.has(cod)) grupos.set(cod, { fornecedor: cod, nome: nomes.get(cod), itens: [] });
		grupos.get(cod).itens.push({ item, oferta: o });
	}
	return { grupos: [...grupos.values()], problemas, sem_cadastro: semCadastro };
}

module.exports = {
	SITUACOES, SITUACOES_RESPOSTA, lerPrazos, textoPrazos, parcelasPelosPrazos, custoUnitario, cotada, montarMapa, menoresPrecos,
	gruposParaOrcamento, somarDias, arred, chaveDe, codigoDe, rotuloDe,
};
