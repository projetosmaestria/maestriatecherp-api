const banco = require('./banco');
const calculo = require('./calculo');

/*
 * Preço de venda do item para o cliente — ponto único (decisões 1, 2 e 3 do lançamento de orçamento de 20/11/2026,
 * docs/vendas_orcamento_comparacao/). Usado pela tela de orçamento/pedido/OS do SAX Web (POST /pedidos_venda/precos),
 * pela gravação do pedido (controllers/vendas/pedido_venda_precos.js → pedido_venda_gravacao.js) e disponível ao
 * aplicativo. Só lê: não grava preço nenhum (a gravação de preços continua em tabelas.js/produto.js).
 *
 * Ordem do desktop (../newsax/Forms And Units/VENDAS/CadOrcamentos.pas, LocalizaProdutos 8862-9160, LocalizaServicos
 * 9230-9300, RecalcularNEW 11122, troca da forma 5395-5540; FuncoesVendas.pas PercDescMax e
 * PermissaoDescontoAbaixoMinimo):
 *   1. preço da tabela do item (prod_tabprecos.PRECO) ou a promoção (PROMOCIONAL_MARCADO = 'S', PROMOCAO > 0 e
 *      validade vazia ou em dia);
 *   2. × parametros.INDICE no produto indexado;
 *   3. × FATOR_VAL da unidade do item;
 *   4. × VAL_FATOR do cliente (quando > 0);
 *   5. + acréscimo do cliente (PERC_ACRESC) + acréscimo da forma de pagamento (cad_fpgt.ACRESCIMO);
 *   6. − desconto do cliente (PERC_DESC) − desconto da forma (cad_fpgt.DESCONTO), embutidos no preço — salvo na
 *      promoção (sem descontos automáticos), com APLICAR_DESCONTO_CLIENTE = 'E' (vão para o desconto do item) e quando
 *      só a forma tem desconto (vai para o desconto do item, como o desktop);
 *   7. desconto do produto para o cliente (desc_prod) no desconto do item.
 *   Com PROM_DIRETA = 'N' a promoção não entra no preço: o item sai pelo preço normal e o desconto pode ir até o
 *   preço da promoção.
 *
 * Desconto máximo (decisão 2) e preço mínimo (decisão 3) são a mesma conta no desktop (o campo não aceita valor abaixo
 * do mínimo): sobre o preço do cliente já com os descontos automáticos, vale
 *   - produto com USAR_DESC = 'S': o desconto máximo do produto na tabela e unidade do item (descmax_prod.PERC);
 *   - senão: o desconto máximo da forma de pagamento (cad_fpgt.DESC_MAXIMO); sem forma escolhida, nenhum desconto
 *     além dos automáticos (o desktop usa o preço da tabela como mínimo);
 *   - promoção: o preço mínimo da promoção (prod_tabprecos.PRECO_MINIMO_PROMOCAO) ou, zerado, o preço promocional.
 *   Quem tem 017.14 (Preço abaixo do mínimo) não tem mínimo.
 *
 * Defeitos do desktop corrigidos aqui (comparacao.md §4, itens 9, 11 e 12): o preço mínimo leva o índice, o fator da
 * unidade e o fator do cliente (o desktop usava PRECO_MINIMO da unidade base); PRECO_MINIMO/PRECO_MINIMO_PROMOCAO
 * zerados não liberam desconto ilimitado; o desconto não é aplicado duas vezes; índice 0 não zera o preço; com
 * APLICAR_DESCONTO_CLIENTE = 'E' o desconto da forma não se perde; o desconto do produto para o cliente vale em
 * qualquer modo; o desconto do cliente nunca é barrado pelo mínimo (é automático).
 */

const num = (v) => Number(v) || 0;
const sim = (v) => String(v ?? '').trim().toUpperCase() === 'S';
const limitar = (v, min, max) => Math.max(min, Math.min(max, v));

/** Número no formato brasileiro (1.234,56). */
function br(valor, casas = 2) {
	const [i, d] = Math.abs(num(valor)).toFixed(casas).split('.');
	return `${num(valor) < 0 ? '-' : ''}${i.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}${d ? `,${d}` : ''}`;
}
/** Percentual sem zeros à direita (10 → "10", 2,5 → "2,5"). */
const pct = (v) => br(v, 2).replace(/,?0+$/, '') || '0';
const dataBr = (iso) => (/^\d{4}-\d{2}-\d{2}/.test(String(iso || '')) ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');

/** Promoção em vigor: marcada, maior que zero e com a validade vazia (1899-12-30) ou em dia. */
function promocaoValida(t, hoje) {
	if (!t || !sim(t.promocionalMarcado) || !(num(t.promocao) > 0)) return false;
	const validade = String(t.validProm || '').slice(0, 10);
	if (!validade || validade <= '1900-01-01') return true;
	return validade >= String(hoje || '').slice(0, 10);
}

/**
 * Preço de venda de um produto para o cliente (pura, sem banco).
 * @param {object} e
 * @param {{codigo?:number, descricao?:string, preco:number, promocao?:number, promocionalMarcado?:string, validProm?:string,
 *          precoMinimo?:number, precoMinimoPromocao?:number}|null} e.tabela  linha de prod_tabprecos (null = sem preço na tabela)
 * @param {{indexado?:boolean, usarDesc?:boolean}} e.produto
 * @param {{item?:number, sigla?:string, fatorVal?:number}} [e.unidade]
 * @param {{perc:number}|null} [e.descontoMaximoUnidade] descmax_prod da tabela e unidade do item
 * @param {number} [e.indice] parametros.INDICE
 * @param {{percDesc?:number, percAcresc?:number, valFator?:number, descontoProduto?:number}} [e.cliente]
 * @param {{codigo?:number, descricao?:string, desconto?:number, acrescimo?:number, descMaximo?:number}|null} [e.forma]
 * @param {{aplicarDescontoCliente?:string, promDireta?:string}} [e.parametros]
 * @param {string} e.hoje 'AAAA-MM-DD'
 * @param {number} [e.casas] casas do valor unitário (empresas.DECIMAL_PROD_UNIT_VENDAS)
 */
function calcularProduto(e) {
	const casas = limitar(parseInt(e.casas, 10) || 2, 2, 7);
	const t = e.tabela || null;
	const cli = e.cliente || {};
	const forma = e.forma && num(e.forma.codigo) > 0 ? e.forma : null;
	const par = e.parametros || {};
	const unidade = e.unidade || {};
	const nomeTabela = t ? `${t.codigo ? `${t.codigo} - ` : ''}${t.descricao || ''}`.trim() : '';
	if (!t || !(num(t.preco) > 0 || num(t.promocao) > 0)) {
		// Sem preço na tabela: o desktop mostra 0 e não tem mínimo (o parâmetro UNIT_ZERADO é que barra o valor zero)
		return {
			sem_preco: true, unitario: 0, preco_tabela: 0, preco_lista: 0, desconto_perc: 0, promocao: false, promocao_validade: '',
			minimo_unitario: 0, desconto_maximo_perc: 100, desconto_maximo_fonte: 'sem_preco',
			desconto_maximo_texto: 'produto sem preço na tabela', origem: [{ tipo: 'sem_preco', texto: `Sem preço na tabela${nomeTabela ? ` ${nomeTabela}` : ''}.` }],
		};
	}

	const fatorIndice = e.produto && e.produto.indexado && num(e.indice) > 0 ? num(e.indice) : 1;
	const fatorUnidade = num(unidade.fatorVal) > 0 ? num(unidade.fatorVal) : 1;
	const fatorCliente = num(cli.valFator) > 0 ? num(cli.valFator) : 1;
	const multiplicador = fatorIndice * fatorUnidade * fatorCliente;

	const promo = promocaoValida(t, e.hoje);
	const promoDireta = promo && String(par.promDireta || 'S').trim().toUpperCase() !== 'N';
	const promoIndireta = promo && !promoDireta;
	const base = promoDireta ? num(t.promocao) : num(t.preco);
	const lista = base * multiplicador;

	const acrescimo = num(cli.percAcresc) + (forma ? num(forma.acrescimo) : 0);
	const descCliente = num(cli.percDesc);
	const descForma = forma ? num(forma.desconto) : 0;
	const descProduto = num(cli.descontoProduto);
	const modoExplicito = String(par.aplicarDescontoCliente || '').trim().toUpperCase() === 'E';

	const origem = [];
	origem.push(promoDireta
		? { tipo: 'promocao', texto: `Promoção da tabela ${nomeTabela}${t.validProm && String(t.validProm) > '1900-01-01' ? ` até ${dataBr(t.validProm)}` : ''}: R$ ${br(t.promocao, casas)}` }
		: { tipo: 'tabela', texto: `Tabela ${nomeTabela}: R$ ${br(t.preco, casas)}` });
	if (fatorIndice !== 1) origem.push({ tipo: 'indice', texto: `Produto indexado: × índice ${br(fatorIndice, 4)}` });
	if (fatorUnidade !== 1) origem.push({ tipo: 'unidade', texto: `Unidade ${unidade.sigla || ''}: × ${br(fatorUnidade, 3).replace(/,?0+$/, '')}`.replace('  ', ' ') });
	if (fatorCliente !== 1) origem.push({ tipo: 'fator_cliente', texto: `Fator do cliente: × ${br(fatorCliente, 2)}` });
	if (num(cli.percAcresc)) origem.push({ tipo: 'acrescimo_cliente', texto: `Acréscimo do cliente: + ${pct(cli.percAcresc)}%` });
	if (forma && num(forma.acrescimo)) origem.push({ tipo: 'acrescimo_forma', texto: `Acréscimo da forma de pagamento: + ${pct(forma.acrescimo)}%` });

	// Descontos automáticos: embutidos no preço (unitário menor) ou no campo de desconto do item
	let embutido = 0;
	let explicito = 0;
	if (!promoDireta) {
		const somenteForma = descForma > 0 && descCliente === 0;
		if (modoExplicito) {
			explicito += descCliente + descForma;
			if (descCliente) origem.push({ tipo: 'desconto_cliente', texto: `Desconto do cliente: ${pct(descCliente)}% (no desconto do item)` });
			if (descForma) origem.push({ tipo: 'desconto_forma', texto: `Desconto da forma de pagamento: ${pct(descForma)}% (no desconto do item)` });
		} else if (somenteForma) {
			explicito += descForma;
			origem.push({ tipo: 'desconto_forma', texto: `Desconto da forma de pagamento: ${pct(descForma)}% (no desconto do item)` });
		} else {
			embutido = descCliente + descForma;
			if (descCliente) origem.push({ tipo: 'desconto_cliente', texto: `Desconto do cliente: − ${pct(descCliente)}% (no preço)` });
			if (descForma) origem.push({ tipo: 'desconto_forma', texto: `Desconto da forma de pagamento: − ${pct(descForma)}% (no preço)` });
		}
		if (descProduto) {
			explicito += descProduto;
			origem.push({ tipo: 'desconto_produto_cliente', texto: `Desconto deste produto para o cliente: ${pct(descProduto)}% (no desconto do item)` });
		}
	}
	const precoTabela = Math.max(0, lista * (1 + (acrescimo / 100) - (embutido / 100)));
	const unitario = calculo.arredondar(precoTabela, casas);
	const descontoPerc = calculo.arredondar(limitar(explicito, 0, 100), 2);
	// Preço do cliente já com os descontos automáticos: o desconto máximo vale por cima dele
	const referencia = unitario * (1 - (descontoPerc / 100));

	let minimo;
	let fonte;
	let texto;
	if (promo) {
		const promocional = num(t.promocao) * multiplicador * (1 + (acrescimo / 100));
		const minimoPromo = num(t.precoMinimoPromocao) > 0 ? num(t.precoMinimoPromocao) * multiplicador * (1 + (acrescimo / 100)) : promocional;
		minimo = Math.min(minimoPromo, referencia);
		fonte = 'promocao';
		texto = num(t.precoMinimoPromocao) > 0 ? 'preço mínimo da promoção' : 'preço da promoção (sem desconto além dela)';
		if (promoIndireta) origem.push({ tipo: 'promocao_indireta', texto: `Promoção até ${dataBr(t.validProm) || 'sem validade'}: R$ ${br(t.promocao, casas)} — o desconto pode ir até ela` });
	} else {
		let perc;
		if (e.produto && e.produto.usarDesc) {
			fonte = 'produto';
			if (e.descontoMaximoUnidade) perc = num(e.descontoMaximoUnidade.perc);
			else perc = num(t.precoMinimo) > 0 && num(t.preco) > 0 ? (1 - (num(t.precoMinimo) / num(t.preco))) * 100 : 0;
			texto = `desconto máximo do produto na tabela ${nomeTabela}${unidade.sigla ? ` (unidade ${unidade.sigla})` : ''}`;
		} else if (forma) {
			fonte = 'forma';
			perc = num(forma.descMaximo);
			texto = `desconto máximo da forma de pagamento${forma.descricao ? ` ${forma.descricao}` : ''}`;
		} else {
			fonte = 'sem_forma';
			perc = 0;
			texto = 'sem forma de pagamento escolhida, só os descontos automáticos (escolha a forma para liberar o desconto dela)';
		}
		perc = limitar(perc, 0, 100);
		minimo = referencia * (1 - (perc / 100));
	}
	minimo = Math.max(0, calculo.arredondar(minimo, casas));
	const maximoPerc = referencia > 0 ? calculo.arredondar(limitar((1 - (minimo / referencia)) * 100, 0, 100), 2) : 0;
	return {
		sem_preco: false, unitario, preco_tabela: calculo.arredondar(precoTabela, 7), preco_lista: calculo.arredondar(lista, 7),
		desconto_perc: descontoPerc, promocao: promoDireta, promocao_disponivel: promo, promocao_validade: promo ? String(t.validProm || '').slice(0, 10) : '',
		minimo_unitario: minimo, desconto_maximo_perc: maximoPerc, desconto_maximo_fonte: fonte, desconto_maximo_texto: texto, origem,
	};
}

/**
 * Preço de venda de um serviço (cad_serv.VALOR) para o cliente (pura). Desktop LocalizaServicos (CadOrcamentos.pas 9288):
 * + acréscimos do cliente e da forma e, sobre esse valor, − descontos do cliente e da forma (com 'E', o do cliente vai
 * para o desconto do item). O RecalcularNEW soma acréscimo e desconto sobre o preço do cadastro (11477): vale o da
 * inclusão do item, que é o preço que o vendedor vê. O desktop não limita o desconto do serviço; aqui vale o desconto máximo da forma escolhida
 * (decisão 2, opção mais segura — ver decisoes.md); sem forma, sem limite.
 */
function calcularServico(e) {
	const casas = limitar(parseInt(e.casas, 10) || 2, 2, 7);
	const cli = e.cliente || {};
	const forma = e.forma && num(e.forma.codigo) > 0 ? e.forma : null;
	const modoExplicito = String((e.parametros || {}).aplicarDescontoCliente || '').trim().toUpperCase() === 'E';
	const valor = num(e.valor);
	const acrescimo = num(cli.percAcresc) + (forma ? num(forma.acrescimo) : 0);
	const descCliente = num(cli.percDesc);
	const descForma = forma ? num(forma.desconto) : 0;
	const embutido = modoExplicito ? descForma : descCliente + descForma;
	const explicito = modoExplicito ? descCliente : 0;
	// No serviço o desktop aplica o desconto sobre o preço já com o acréscimo (em cascata), diferente do produto
	const precoTabela = Math.max(0, valor * (1 + (acrescimo / 100)) * (1 - (embutido / 100)));
	const unitario = calculo.arredondar(precoTabela, 2);
	const descontoPerc = calculo.arredondar(limitar(explicito, 0, 100), 2);
	const origem = [{ tipo: 'servico', texto: `Preço do serviço: R$ ${br(valor, 2)}` }];
	if (acrescimo) origem.push({ tipo: 'acrescimo', texto: `Acréscimos do cliente e da forma: + ${pct(acrescimo)}%` });
	if (embutido) origem.push({ tipo: 'desconto', texto: `Descontos no preço: − ${pct(embutido)}%` });
	if (explicito) origem.push({ tipo: 'desconto_cliente', texto: `Desconto do cliente: ${pct(explicito)}% (no desconto do item)` });
	const referencia = unitario * (1 - (descontoPerc / 100));
	const perc = forma ? limitar(num(forma.descMaximo), 0, 100) : 100;
	const minimo = Math.max(0, calculo.arredondar(referencia * (1 - (perc / 100)), 2));
	return {
		unitario, preco_tabela: calculo.arredondar(precoTabela, 7), desconto_perc: descontoPerc, minimo_unitario: minimo,
		desconto_maximo_perc: referencia > 0 ? calculo.arredondar(limitar((1 - (minimo / referencia)) * 100, 0, 100), 2) : 0,
		desconto_maximo_fonte: forma ? 'forma' : 'sem_limite',
		desconto_maximo_texto: forma ? `desconto máximo da forma de pagamento${forma.descricao ? ` ${forma.descricao}` : ''}` : 'sem limite (sem forma de pagamento)',
		origem,
	};
}

/**
 * Preço da tabela numa unidade do produto, sem cliente nem forma (pura): o que mostra a "Distribuição por unidade" da
 * consulta de produtos do desktop (PrecoEstqUnid.pas, ExibirDados): PRECO e PROMOCAO × índice (produto indexado) ×
 * FATOR_VAL da unidade. A promoção só vale marcada, maior que zero e em dia (promocaoValida); fora disso, null.
 * @param {{preco?:number, promocao?:number, promocionalMarcado?:string, validProm?:string}|null} tabela linha de prod_tabprecos
 * @param {{indexado?:boolean, indice?:number, fatorVal?:number, hoje:string, casas?:number}} e
 * @returns {{sem_preco:boolean, preco:number, promocao:number|null, validade_promocao:string}}
 */
function precoNaUnidade(tabela, e) {
	const casas = limitar(parseInt(e.casas, 10) || 2, 2, 7);
	if (!tabela || !(num(tabela.preco) > 0 || num(tabela.promocao) > 0)) return { sem_preco: true, preco: 0, promocao: null, validade_promocao: '' };
	const fatorIndice = e.indexado && num(e.indice) > 0 ? num(e.indice) : 1;
	const fatorUnidade = num(e.fatorVal) > 0 ? num(e.fatorVal) : 1;
	const promo = promocaoValida(tabela, e.hoje);
	const validade = String(tabela.validProm || '').slice(0, 10);
	return {
		sem_preco: false,
		preco: calculo.arredondar(num(tabela.preco) * fatorIndice * fatorUnidade, casas),
		promocao: promo ? calculo.arredondar(num(tabela.promocao) * fatorIndice * fatorUnidade, casas) : null,
		validade_promocao: promo && validade > '1900-01-01' ? validade : '',
	};
}

/* ---------- leitura do banco (só SELECT) ---------- */

/** Expressão da coluna se ela existir na tabela do cliente; senão o valor padrão. */
const col = (existentes, alias, coluna, padrao = 'NULL') => (existentes.has(coluna.toUpperCase()) ? `${alias}.${coluna}` : padrao);
const lista = (v) => [...new Set((v || []).map(Number).filter((x) => x > 0))];

/**
 * Carrega do banco tudo o que o cálculo precisa (parâmetros, cliente, forma, produtos, unidades, tabelas, descontos) e
 * devolve um contexto com `produto(item)` e `servico(item)`.
 * @param {{filial?:number, cliente?:number, forma?:number, tabela?:number,
 *          produtos?:Array<{produto:number, tabela?:number, itemUnid?:number, fatorVal?:number}>, servicos?:Array<{servico:number}>}} d
 */
async function carregar(d, { transaction = null } = {}) {
	const PUB = banco.PUB();
	const PRI = banco.PRI();
	const q = (sql, r) => banco.consultar(sql, r, transaction);
	const itens = d.produtos || [];
	const codigos = lista(itens.map((i) => i.produto));
	const tabelas = lista([d.tabela, ...itens.map((i) => i.tabela)]);
	const cliente = Number(d.cliente) || 0;
	const forma = Number(d.forma) || 0;

	const [cPar, cCli, cFpgt, cProd, cTab, cEmp, cDesc] = await Promise.all([
		banco.colunas(PRI, 'parametros', transaction), banco.colunas(PUB, 'cad_clie', transaction), banco.colunas(PUB, 'cad_fpgt', transaction),
		banco.colunas(PUB, 'cad_prod', transaction), banco.colunas(PUB, 'prod_tabprecos', transaction), banco.colunas(PRI, 'empresas', transaction),
		banco.colunas(PUB, 'descmax_prod', transaction),
	]);
	const [par] = await q(`SELECT ${col(cPar, 'p', 'APLICAR_DESCONTO_CLIENTE', "'I'")} adc, ${col(cPar, 'p', 'PROM_DIRETA', "'S'")} prom,
		${col(cPar, 'p', 'INDICE', '0')} indice, ${col(cPar, 'p', 'DESCONTO_ACIMA_MAX_SUPERVISOR', "'N'")} sup FROM ${PRI}.parametros p LIMIT 1`);
	const [cli] = cliente ? await q(`SELECT ${col(cCli, 'c', 'PERC_DESC', '0')} pd, ${col(cCli, 'c', 'PERC_ACRESC', '0')} pa, ${col(cCli, 'c', 'VAL_FATOR', '0')} vf
		FROM ${PUB}.cad_clie c WHERE c.CODIGO = :cliente`, { cliente }) : [];
	const [fp] = forma ? await q(`SELECT f.CODIGO codigo, TRIM(f.DESCRICAO) descricao, ${col(cFpgt, 'f', 'DESCONTO', '0')} d, ${col(cFpgt, 'f', 'ACRESCIMO', '0')} a,
		${col(cFpgt, 'f', 'DESC_MAXIMO', '100')} m FROM ${PUB}.cad_fpgt f WHERE f.CODIGO = :forma`, { forma }) : [];
	let casas = 2;
	if (Number(d.filial) > 0) {
		const [emp] = await q(`SELECT ${col(cEmp, 'e', 'DECIMAL_PROD_UNIT_VENDAS', '0')} v, ${col(cEmp, 'e', 'DECIMAL_PROD_UNIT', '0')} u FROM ${PRI}.empresas e WHERE e.FILIAL = :filial`, { filial: Number(d.filial) });
		if (emp) casas = num(emp.v) > 0 ? num(emp.v) : (num(emp.u) > 0 ? num(emp.u) : 2);
	}

	const produtos = new Map();
	const unidades = new Map();
	const precos = new Map();
	const descMax = new Map();
	const descCliente = new Map();
	const nomesTabela = new Map();
	if (codigos.length) {
		for (const p of await q(`SELECT CODIGO c, ${col(cProd, 'p', 'INDEXADO', "'N'")} i, ${col(cProd, 'p', 'USAR_DESC', "'N'")} u FROM ${PUB}.cad_prod p WHERE p.CODIGO IN (:codigos)`, { codigos })) {
			produtos.set(Number(p.c), { indexado: sim(p.i), usarDesc: sim(p.u) });
		}
		for (const u of await q(`SELECT CODIGO id, PRODUTO p, ITEM item, TRIM(SIGLA) sigla, FATOR_VAL fv, FATOR_QTDE fq, FRACIONAVEL fr, PADR_SAI ps, PADR_ENT pe FROM ${PUB}.unid_prod WHERE PRODUTO IN (:codigos) ORDER BY PRODUTO, ITEM`, { codigos })) {
			const l = unidades.get(Number(u.p)) || [];
			l.push({ id: Number(u.id) || 0, item: Number(u.item), sigla: u.sigla || '', fatorVal: num(u.fv) || 1, fatorQtde: num(u.fq) || 1, fracionavel: String(u.fr || '').trim().toUpperCase() !== 'N', padrao: sim(u.ps), entrada: sim(u.pe) });
			unidades.set(Number(u.p), l);
		}
		if (tabelas.length) {
			const ref = cTab.has('LIG_PROD_REFERENCIA') ? ' AND COALESCE(t.LIG_PROD_REFERENCIA, 0) = 0' : '';
			for (const t of await q(`SELECT t.PRODUTO p, t.TABELA tab, t.PRECO preco, t.PROMOCAO promo, ${col(cTab, 't', 'PROMOCIONAL_MARCADO', "'S'")} pm,
					DATE_FORMAT(t.VALID_PROM, '%Y-%m-%d') vp, ${col(cTab, 't', 'PRECO_MINIMO', '0')} pmin, ${col(cTab, 't', 'PRECO_MINIMO_PROMOCAO', '0')} pminp
				FROM ${PUB}.prod_tabprecos t WHERE t.PRODUTO IN (:codigos) AND t.TABELA IN (:tabelas)${ref}`, { codigos, tabelas })) {
				const chave = `${t.p}-${t.tab}`;
				if (!precos.has(chave)) {
					precos.set(chave, {
						codigo: Number(t.tab), preco: num(t.preco), promocao: num(t.promo), promocionalMarcado: t.pm, validProm: t.vp || '',
						precoMinimo: num(t.pmin), precoMinimoPromocao: num(t.pminp),
					});
				}
			}
			const refDesc = cDesc.has('LIG_COD_REFERENCIA') ? ' AND COALESCE(LIG_COD_REFERENCIA, 0) = 0' : '';
			for (const x of await q(`SELECT PRODUTO p, TABELA t, UNIDADE u, PERC perc FROM ${PUB}.descmax_prod WHERE PRODUTO IN (:codigos) AND TABELA IN (:tabelas)${refDesc}`, { codigos, tabelas })) {
				const chave = `${x.p}-${x.t}-${x.u}`;
				if (!descMax.has(chave)) descMax.set(chave, { perc: num(x.perc) });
			}
			for (const t of await q(`SELECT CODIGO c, TRIM(DESCRICAO) d FROM ${PUB}.tab_precos WHERE CODIGO IN (:tabelas)`, { tabelas })) nomesTabela.set(Number(t.c), t.d || '');
		}
		if (cliente) {
			for (const x of await q(`SELECT PRODUTO p, DESCONTO d FROM ${PUB}.desc_prod WHERE CLIENTE = :cliente AND PRODUTO IN (:codigos)`, { cliente, codigos })) {
				descCliente.set(Number(x.p), num(x.d));
			}
		}
	}
	const servicos = new Map();
	const codServ = lista((d.servicos || []).map((s) => s.servico));
	if (codServ.length) {
		for (const s of await q(`SELECT CODIGO c, VALOR v FROM ${PUB}.cad_serv WHERE CODIGO IN (:codServ)`, { codServ })) servicos.set(Number(s.c), num(s.v));
	}

	const contexto = {
		hoje: banco.agora().data, casas,
		parametros: { aplicarDescontoCliente: par ? par.adc : 'I', promDireta: par ? par.prom : 'S' },
		liberacaoSupervisor: !!par && sim(par.sup),
		indice: par ? num(par.indice) : 0,
		cliente: cli ? { percDesc: num(cli.pd), percAcresc: num(cli.pa), valFator: num(cli.vf) } : {},
		forma: fp ? { codigo: Number(fp.codigo), descricao: fp.descricao || '', desconto: num(fp.d), acrescimo: num(fp.a), descMaximo: num(fp.m) } : null,
		/** Unidades do produto para escolher na tela: [{ id, item, sigla, fator_val, fator_qtde, fracionavel, padrao (saída), entrada }]. */
		unidadesDo: (produto) => (unidades.get(Number(produto)) || []).map((u) => ({ id: u.id, item: u.item, sigla: u.sigla, fator_val: u.fatorVal, fator_qtde: u.fatorQtde, fracionavel: u.fracionavel, padrao: u.padrao, entrada: u.entrada })),
		/** Unidade do item: a informada (ITEM de unid_prod), senão a padrão de saída, senão a primeira. */
		unidade(produto, itemUnid, fatorVal) {
			const l = unidades.get(Number(produto)) || [];
			const u = (itemUnid && l.find((x) => x.item === Number(itemUnid))) || (!itemUnid && (l.find((x) => x.padrao) || l[0])) || null;
			if (u) return u;
			return { item: Number(itemUnid) || 1, sigla: '', fatorVal: num(fatorVal) || 1, padrao: false };
		},
		/** Preço do produto { produto, tabela, itemUnid?, fatorVal? } (tabela do item ou a do orçamento). */
		produto(item) {
			const codigo = Number(item.produto);
			const tabela = Number(item.tabela) || Number(d.tabela) || 0;
			const unidade = this.unidade(codigo, item.itemUnid, item.fatorVal);
			const linha = precos.get(`${codigo}-${tabela}`);
			const r = calcularProduto({
				tabela: linha ? { ...linha, descricao: nomesTabela.get(tabela) || '' } : (tabela ? { codigo: tabela, descricao: nomesTabela.get(tabela) || '', preco: 0 } : null),
				produto: produtos.get(codigo) || {},
				unidade, descontoMaximoUnidade: descMax.get(`${codigo}-${tabela}-${unidade.item}`) || null,
				indice: this.indice, cliente: { ...this.cliente, descontoProduto: descCliente.get(codigo) || 0 },
				forma: this.forma, parametros: this.parametros, hoje: this.hoje, casas: this.casas,
			});
			return { ...r, produto: codigo, tabela, unidade: { item: unidade.item, sigla: unidade.sigla, fator_val: unidade.fatorVal } };
		},
		/** Preço do serviço { servico }. */
		servico(item) {
			const codigo = Number(item.servico);
			return {
				...calcularServico({ valor: servicos.get(codigo) || 0, cliente: this.cliente, forma: this.forma, parametros: this.parametros, casas: this.casas }),
				servico: codigo,
			};
		},
	};
	return contexto;
}

module.exports = { calcularProduto, calcularServico, precoNaUnidade, promocaoValida, carregar, br };
