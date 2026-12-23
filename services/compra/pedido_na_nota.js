const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const fornecedorColaborador = require('../../utils/fornecedor_colaborador');
const regrasPedido = require('../vendas/faturar_pedido/regras');
const lotesEstoque = require('../estoque/lotes');
const unidadesEstoque = require('../estoque/unidades');
const precos = require('../precos');
const rateioDoPedido = require('../compras/orcamento_compra_rateio');

/*
 * Pedido de compra na nota de entrada (entrega 2 da nota de entrada, decisões 4 e 5 de 22/12/2026;
 * docs/nota_entrada/02_pedido_de_compra.md). A nota traz os itens de um ou mais pedidos do fornecedor, em parte ou
 * inteiros, e dá baixa neles ao salvar; excluir a nota devolve as quantidades. Como o SAX desktop (NF.pas,
 * PedidosCliFor.pas e a exclusão em DADOS.pas l. 16712-17050):
 *   pedidos_nf           ligação da nota com o pedido (COMP_VEND = 'C')
 *   itens_ped_fatur      quanto de cada item do pedido foi nesta nota (QTDE_MOV só quando movimenta o estoque)
 *   pro_comp             QTDE_MOV e QTDE_FATURADA somam; QTDE_SEPARADA (conferida no recebimento) baixa
 *   lotes_series_*       lotes conferidos que a nota levou (services/estoque/lotes.js)
 *   cad_comp             SITUACAO (FP ou FI, conforme a transação) e SIT_SEPAR
 * Desde a entrega 6 (docs/nota_entrada/06_servicos.md) os serviços do pedido (ser_comp) também entram, em transação com
 * SERVICOS = 'S': itens_ped_fatur com PROD_SERV 'S' e a mesma quantidade em QTDE_MOV e QTDE_FATURADA, como o desktop.
 * O pedido nunca é apagado pela web (transacoes.EXCLUIR_PEDIDO só vale no desktop).
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const PUB = () => `${P()}_publico`;
const consultar = (sql, replacements = {}, transaction = null) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db_principal.query(sql, { replacements, transaction });

const { arred, SITUACOES_FATURAVEIS } = regrasPedido;
const CASAS = regrasPedido.CASAS_QTDE;
const FOLGA = 0.000001;
const LIMITE_PEDIDOS = regrasPedido.LIMITE_PEDIDOS;
const num = (v) => Number(v) || 0;
const texto = (v) => String(v ?? '').replace(/\0/g, '').trim();
const maiuscula = (v) => texto(v).toUpperCase();
const qtd = (v) => num(v).toLocaleString('pt-BR', { maximumFractionDigits: 6 });
const reais = (v) => `R$ ${num(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 6 })}`;

/* ------------------------------------------------------------------ regras puras (test/compra/pedido_na_nota.test.js) */

const letraDoTipo = (lista, tipo) => (tipo === null || tipo === undefined ? '' : String(lista || '').charAt(Number(tipo)).toUpperCase());
/** A transação movimenta o estoque deste tipo de produto? (sem MOV_ESTOQUE, sim) */
const movimentaTipo = (transacao, tipo) => maiuscula(transacao.ENT_SAI) !== 'X' && letraDoTipo(transacao.MOV_ESTOQUE, tipo) !== 'N';
/** A transação aceita este tipo de produto? (sem TIPOS_PROD, sim) */
const aceitaTipo = (transacao, tipo) => letraDoTipo(transacao.TIPOS_PROD, tipo) !== 'N';
/** Só o que foi conferido no recebimento pode entrar na nota? */
const exigeConferencia = (transacao, movimenta) => maiuscula(transacao.VERIF_SEPAR_PROD) === 'S' && movimenta;

/**
 * Quantidade do item do pedido que ainda pode entrar em nota, na unidade do item: a conferida no recebimento, quando a
 * transação confere a separação; senão o que falta receber. O item que não movimenta estoque desconta também o faturado.
 * acima = parâmetro "Conferir acima da quantidade do pedido de compra": o conferido vale mesmo passando do saldo.
 */
function disponivel(item, transacao, { movimenta = movimentaTipo(transacao, item.TIPO), acima = false } = {}) {
	const usado = movimenta ? num(item.QTDE_MOV) : Math.max(num(item.QTDE_MOV), num(item.QTDE_FATURADA));
	const saldo = Math.max(0, arred(num(item.QUANTIDADE) - usado, CASAS));
	if (!exigeConferencia(transacao, movimenta)) return saldo;
	const conferido = Math.max(0, arred(item.QTDE_SEPARADA, CASAS));
	return acima ? conferido : Math.min(conferido, saldo);
}

/** Desconto do item do pedido (valor total dele) na proporção da quantidade que entra na nota. */
function descontoProporcional(item, quantidade) {
	return num(item.QUANTIDADE) > 0 ? arred((num(item.DESCONTO) / num(item.QUANTIDADE)) * num(quantidade), 2) : 0;
}

/** Quantidade na unidade da nota → na unidade do item do pedido. */
const naUnidadeDoPedido = (quantidade, fatorNota, fatorPedido) => arred((num(quantidade) * (num(fatorNota) || 1)) / (num(fatorPedido) || 1), CASAS);

/** Preço da nota levado à unidade do pedido; diferente = a diferença chega a um centavo na quantidade (decisão 5). */
function compararPreco({ unitarioNota, fatorNota, unitarioPedido, fatorPedido, quantidade }) {
	const nota = arred((num(unitarioNota) * (num(fatorPedido) || 1)) / (num(fatorNota) || 1), CASAS);
	return { nota, pedido: num(unitarioPedido), diferente: Math.abs(nota - num(unitarioPedido)) * num(quantidade) >= 0.01 - FOLGA };
}

/** Por que o item do pedido não pode vir para a nota pela web ('' = pode). */
function motivoFora(item, transacao, { bloqueados = new Set(), acima = false } = {}) {
	if (maiuscula(transacao.PRODUTOS) === 'N') return 'A transação não aceita produtos.';
	if (num(item.GRADE) > 0) return 'Produto com grade: lance pelo MaestriaTech desktop.';
	if (!item.DESCRICAO && !item.TEM_PRODUTO) return 'O produto não existe mais no cadastro.';
	if (!aceitaTipo(transacao, item.TIPO)) return 'A transação não aceita este tipo de produto.';
	if (bloqueados.has(num(item.PRODUTO))) return 'Produto bloqueado para recálculo de preço: desbloqueie em Compras > Custos e preços > Desbloqueio de produtos.';
	if (disponivel(item, transacao, { acima }) > 0) return '';
	const falta = arred(num(item.QUANTIDADE) - num(item.QTDE_MOV), CASAS);
	return falta > 0 && exigeConferencia(transacao, movimentaTipo(transacao, item.TIPO))
		? `Ainda não conferido no recebimento (faltam ${qtd(falta)}): confira em Compras > Pedidos > Conferência do recebimento.`
		: 'Já recebido por inteiro.';
}

/** A transação aceita serviço? */
const aceitaServico = (transacao) => maiuscula(transacao && transacao.SERVICOS) === 'S';
/** Quantidade do serviço do pedido que ainda pode entrar em nota (mvto_servicos guarda 2 casas). */
const disponivelServico = (linha) => Math.max(0, arred(num(linha.QUANTIDADE) - Math.max(num(linha.QTDE_MOV), num(linha.QTDE_FATURADA)), 2));
/** Por que o serviço do pedido não pode vir para a nota ('' = pode). */
function motivoServicoFora(linha, transacao) {
	if (!aceitaServico(transacao)) return 'A transação não aceita serviços.';
	if (!linha.TEM_SERVICO) return 'O serviço não existe mais no cadastro.';
	return disponivelServico(linha) > 0 ? '' : 'Já recebido por inteiro.';
}

/** Por que o pedido não entra nesta nota ('' = entra). */
function recusaDoPedido(pedido, codigo, { filial, fornecedor }) {
	if (!pedido) return `o pedido de compra ${codigo} não foi encontrado.`;
	if (num(pedido.FORNECEDOR) !== num(fornecedor)) return `o pedido de compra ${codigo} é de outro fornecedor.`;
	if (num(pedido.FILIAL) && num(pedido.FILIAL) !== num(filial)) return `o pedido de compra ${codigo} é de outra empresa.`;
	return SITUACOES_FATURAVEIS.includes(maiuscula(pedido.SITUACAO)) ? '' : `o pedido de compra ${codigo} não está aprovado ou já foi finalizado.`;
}

/**
 * Confere os serviços da nota ligados a pedidos. Pura.
 *   servicos  [{ numero, servico, quantidade, unitario, pedido: { codigo, item } }]; linhas = Map "pedido:item" → ser_comp
 * Devolve { erros, avisos, baixas: [{ pedido, item, quantidade }] }.
 */
function conferirServicos({ servicos, pedidos, linhas, transacao, filial, fornecedor }) {
	const erros = [];
	const avisos = [];
	const baixas = new Map();
	const recusados = new Set();
	for (const s of servicos) {
		const { codigo, item } = s.pedido;
		const rotulo = `Serviço ${s.numero}`;
		if (recusados.has(codigo)) continue;
		const recusa = recusaDoPedido(pedidos.get(codigo), codigo, { filial, fornecedor });
		if (recusa) { erros.push(`${rotulo}: ${recusa}`); recusados.add(codigo); continue; }
		const chave = `${codigo}:${item}`;
		const linha = linhas.get(chave);
		if (!linha || maiuscula(linha.APROVADO) !== 'A') { erros.push(`${rotulo}: o serviço ${item} não é um serviço aprovado do pedido de compra ${codigo}.`); continue; }
		if (num(linha.SERVICO) !== num(s.servico)) { erros.push(`${rotulo}: o serviço da nota não é o do item ${item} do pedido de compra ${codigo}.`); continue; }
		if (!aceitaServico(transacao) || !(s.quantidade > 0)) continue; // já recusado pela conferência do serviço
		if (Math.abs(num(s.unitario) - num(linha.UNITARIO)) * num(s.quantidade) >= 0.01 - FOLGA) {
			avisos.push(`${rotulo} (${texto(linha.DESCRICAO) || `serviço ${linha.SERVICO}`}): preço diferente do pedido ${codigo}. Nota ${reais(s.unitario)}, pedido ${reais(linha.UNITARIO)}.`);
		}
		const b = baixas.get(chave) || { pedido: codigo, item, quantidade: 0, linha, numeros: [] };
		b.quantidade = arred(b.quantidade + num(s.quantidade), 2);
		b.numeros.push(s.numero);
		baixas.set(chave, b);
	}
	for (const b of baixas.values()) {
		const maximo = disponivelServico(b.linha);
		if (b.quantidade - maximo <= FOLGA) continue;
		erros.push(`${b.numeros.length > 1 ? 'Serviços' : 'Serviço'} ${b.numeros.join(', ')}: a quantidade (${qtd(b.quantidade)}) passa do saldo do pedido de compra ${b.pedido} (${qtd(maximo)}). Lance a diferença em outra linha, sem o pedido.`);
	}
	return { erros, avisos, baixas: [...baixas.values()] };
}

/**
 * Confere os itens da nota ligados a pedidos e soma o que cada item do pedido recebe. Pura.
 *   itens    itens da nota com pedido: { numero, produtoId, quantidade, unitario, unid: { fatorQtde }, pedido: { codigo, item } }
 *   pedidos  Map código → linha de cad_comp; linhas = Map "pedido:item" → linha de pro_comp com TIPO e GRADE
 * Devolve { erros, avisos, baixas: [{ pedido, item, quantidade, movimenta }] } (quantidade na unidade do pedido).
 */
function conferirItens({ itens, pedidos, linhas, transacao, filial, fornecedor, permitirAcima = false }) {
	const erros = [];
	const avisos = [];
	const baixas = new Map();
	const recusados = new Set();
	for (const item of itens) {
		const { codigo, item: sequencia } = item.pedido;
		const rotulo = `Item ${item.numero}`;
		const pedido = pedidos.get(codigo);
		if (recusados.has(codigo)) continue;
		const recusa = recusaDoPedido(pedido, codigo, { filial, fornecedor });
		if (recusa) { erros.push(`${rotulo}: ${recusa}`); recusados.add(codigo); continue; }

		const chave = `${codigo}:${sequencia}`;
		const linha = linhas.get(chave);
		if (!linha || maiuscula(linha.APROVADO) !== 'A') { erros.push(`${rotulo}: o item ${sequencia} não é um item aprovado do pedido de compra ${codigo}.`); continue; }
		if (num(linha.PRODUTO) !== num(item.produtoId)) { erros.push(`${rotulo}: o produto da nota não é o do item ${sequencia} do pedido de compra ${codigo}.`); continue; }
		if (num(linha.GRADE) > 0) { erros.push(`${rotulo}: o produto tem grade no pedido de compra ${codigo}; lance a nota pelo MaestriaTech desktop.`); continue; }
		if (!aceitaTipo(transacao, linha.TIPO)) { erros.push(`${rotulo}: a transação não aceita o tipo do produto do pedido de compra ${codigo}.`); continue; }
		if (!item.unid || !(item.quantidade > 0)) continue; // já recusado pela conferência do item da nota

		const quantidade = naUnidadeDoPedido(item.quantidade, item.unid.fatorQtde, linha.FATOR_QTDE);
		const preco = compararPreco({ unitarioNota: item.unitario, fatorNota: item.unid.fatorQtde, unitarioPedido: linha.UNITARIO, fatorPedido: linha.FATOR_QTDE, quantidade });
		if (preco.diferente) {
			avisos.push(`${rotulo} (${texto(linha.DESCRICAO) || `produto ${linha.PRODUTO}`}): preço diferente do pedido ${codigo}. Nota ${reais(preco.nota)}, pedido ${reais(preco.pedido)} por ${texto(linha.UNIDADE) || 'unidade'}.`);
		}
		const b = baixas.get(chave) || { pedido: codigo, item: sequencia, quantidade: 0, movimenta: movimentaTipo(transacao, linha.TIPO), linha, numeros: [] };
		b.quantidade = arred(b.quantidade + quantidade, CASAS);
		b.numeros.push(item.numero);
		baixas.set(chave, b);
	}
	for (const b of baixas.values()) {
		const maximo = disponivel(b.linha, transacao, { movimenta: b.movimenta, acima: permitirAcima });
		if (b.quantidade - maximo <= FOLGA) continue;
		const un = texto(b.linha.UNIDADE);
		const rotulo = `${b.numeros.length > 1 ? 'Itens' : 'Item'} ${b.numeros.join(', ')}`;
		if (exigeConferencia(transacao, b.movimenta)) {
			erros.push(`${rotulo}: a quantidade (${qtd(b.quantidade)} ${un}) passa do que foi conferido no recebimento do pedido de compra ${b.pedido} (${qtd(maximo)} ${un}). Confira o restante ou lance a diferença em outra linha, sem o pedido.`);
		} else if (permitirAcima) {
			avisos.push(`${rotulo}: entraram ${qtd(b.quantidade)} ${un}, mais que o saldo do pedido de compra ${b.pedido} (${qtd(maximo)} ${un}).`);
		} else {
			erros.push(`${rotulo}: a quantidade (${qtd(b.quantidade)} ${un}) passa do saldo do pedido de compra ${b.pedido} (${qtd(maximo)} ${un}). Lance a diferença em outra linha, sem o pedido.`);
		}
	}
	return { erros, avisos, baixas: [...baixas.values()] };
}

/* ------------------------------------------------------------------ leitura */

const COLUNAS_TRANSACAO = 'CODIGO, FILIAL, TIPO, ENT_SAI, INTEGRACAO, SITUACAO_PEDIDO, EXCLUIR_PEDIDO, VERIF_SEPAR_PROD, TIPOS_PROD, MOV_ESTOQUE, PRODUTOS, SERVICOS';
async function lerTransacao(codigo, filial, transaction = null) {
	const [t] = await consultar(`SELECT ${COLUNAS_TRANSACAO} FROM ${PRI()}.transacoes WHERE CODIGO = :codigo ORDER BY FILIAL = :filial DESC LIMIT 1`,
		{ codigo: num(codigo), filial: num(filial) }, transaction);
	return t || null;
}

/** Transação de entrada que trabalha com pedido (INTEGRACAO 'S' = sem integração). */
const aceitaPedido = (transacao) => Boolean(transacao) && maiuscula(transacao.ENT_SAI) === 'E' && maiuscula(transacao.INTEGRACAO) !== 'S';
/** Compra em que o desktop exige o pedido (INTEGRACAO 'O'). As outras entradas obrigatórias ligam outros documentos. */
const exigePedido = (transacao) => aceitaPedido(transacao) && maiuscula(transacao.INTEGRACAO) === 'O' && maiuscula(transacao.TIPO) === 'C';

/** Empresas liberadas (pedido sem empresa vale para todas) e fornecedores do colaborador. */
async function visibilidade(req, alias = 'c') {
	const empresas = (await filiais.condicao(req, `${alias}.FILIAL`)).replace(/^ AND /, '');
	return `${empresas ? ` AND (${empresas} OR ${alias}.FILIAL = 0)` : ''}${await fornecedorColaborador.condicao(req, `${alias}.FORNECEDOR`)}`;
}

const SQL_ITENS = () => `
	SELECT pc.ORDEM, pc.SEQUENCIA, pc.PRODUTO, pc.GRADE, TRIM(pc.COMPLEMENTO) COMPLEMENTO, TRIM(pc.UNIDADE) UNIDADE, pc.ITEM_UNID, pc.FATOR_QTDE, pc.QUANTIDADE, pc.QTDE_SEPARADA,
	       pc.QTDE_MOV, pc.QTDE_FATURADA, pc.UNITARIO, pc.DESCONTO, pc.APROVADO, p.TIPO, p.CODIGO TEM_PRODUTO, TRIM(p.DESCRICAO) DESCRICAO,
	       TRIM(p.REFERENCIA) REFERENCIA, UPPER(p.CONTR_LOTE_SERIE) CONTR_LOTE_SERIE
	  FROM ${PRI()}.pro_comp pc
	  LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = pc.PRODUTO`;

const SQL_SERVICOS = () => `
	SELECT sc.ORDEM, sc.SEQUENCIA, sc.SERVICO, sc.QUANTIDADE, sc.QTDE_MOV, sc.QTDE_FATURADA, sc.UNITARIO, sc.DESCONTO, sc.APROVADO,
	       s.CODIGO TEM_SERVICO, TRIM(s.APLICACAO) DESCRICAO
	  FROM ${PRI()}.ser_comp sc
	  LEFT JOIN ${PUB()}.cad_serv s ON s.CODIGO = sc.SERVICO`;

/** Serviços dos pedidos por "pedido:item"; na transação, as quantidades vêm da leitura que trava. */
async function carregarServicos(codigos, transaction = null) {
	const lista = [...new Set(codigos.map(num).filter(Boolean))].sort((a, b) => a - b);
	if (!lista.length) return new Map();
	const linhas = await consultar(`${SQL_SERVICOS()} WHERE sc.ORDEM IN (:lista) ORDER BY sc.ORDEM, sc.SEQUENCIA`, { lista }, transaction);
	const mapa = new Map(linhas.map((l) => [`${num(l.ORDEM)}:${num(l.SEQUENCIA)}`, l]));
	if (!transaction) return mapa;
	const atuais = await consultar(`SELECT ORDEM, SEQUENCIA, SERVICO, APROVADO, QUANTIDADE, QTDE_MOV, QTDE_FATURADA FROM ${PRI()}.ser_comp
		WHERE ORDEM IN (:lista) ORDER BY ORDEM, SEQUENCIA FOR UPDATE`, { lista }, transaction);
	return new Map(atuais.map((a) => { const k = `${num(a.ORDEM)}:${num(a.SEQUENCIA)}`; return [k, { ...(mapa.get(k) || {}), ...a }]; }));
}

/** Pedidos (cad_comp) visíveis e os itens deles; na transação, travados até o fim em ordem fixa. */
async function carregar(codigos, { req, transaction = null } = {}) {
	const lista = [...new Set(codigos.map(num).filter(Boolean))].sort((a, b) => a - b);
	if (!lista.length) return { pedidos: new Map(), linhas: new Map() };
	const trava = transaction ? ' FOR UPDATE' : '';
	const pedidos = await consultar(`SELECT c.CODIGO, c.FILIAL, c.FORNECEDOR, c.SITUACAO, c.SIT_SEPAR FROM ${PRI()}.cad_comp c
		WHERE c.CODIGO IN (:lista)${await visibilidade(req)} ORDER BY c.CODIGO${trava}`, { lista }, transaction);
	let itens = await consultar(`${SQL_ITENS()} WHERE pc.ORDEM IN (:lista) ORDER BY pc.ORDEM, pc.SEQUENCIA`, { lista }, transaction);
	if (transaction) {
		// As quantidades vêm da leitura que trava: a leitura comum mostra o saldo do início da transação, mesmo que outra
		// nota tenha baixado o pedido enquanto esta esperava a trava
		const atuais = await consultar(`SELECT ORDEM, SEQUENCIA, PRODUTO, APROVADO, QUANTIDADE, QTDE_SEPARADA, QTDE_MOV, QTDE_FATURADA
			FROM ${PRI()}.pro_comp WHERE ORDEM IN (:lista) ORDER BY ORDEM, SEQUENCIA FOR UPDATE`, { lista }, transaction);
		const mapa = new Map(atuais.map((a) => [`${num(a.ORDEM)}:${num(a.SEQUENCIA)}`, a]));
		itens = itens.filter((i) => mapa.has(`${num(i.ORDEM)}:${num(i.SEQUENCIA)}`)).map((i) => ({ ...i, ...mapa.get(`${num(i.ORDEM)}:${num(i.SEQUENCIA)}`) }));
	}
	return {
		pedidos: new Map(pedidos.map((p) => [num(p.CODIGO), p])),
		linhas: new Map(itens.map((i) => [`${num(i.ORDEM)}:${num(i.SEQUENCIA)}`, i])),
	};
}

async function permitirAcima(transaction = null) {
	const [s] = await consultar(`SELECT SEPAR_SUPERIOR_COMPRA s FROM ${PRI()}.parametros LIMIT 1`, {}, transaction);
	return maiuscula(s && s.s) === 'S';
}

/** Lê itens[].pedido do corpo: { codigo, item } ou null; pedido incompleto vira erro. */
function lerVinculo(bruto, rotulo) {
	if (bruto === undefined || bruto === null || bruto === '') return { pedido: null };
	const codigo = parseInt(bruto.codigo, 10) || 0;
	const item = parseInt(bruto.item, 10) || 0;
	if (!codigo || !item) return { pedido: null, erro: `${rotulo}: informe o código e o item do pedido de compra.` };
	return { pedido: { codigo, item } };
}

/**
 * Confere os itens da nota contra os pedidos: antes de gravar (sem transação, para juntar com os outros problemas) e de
 * novo dentro da transação, com os pedidos travados (outra nota pode ter levado o saldo).
 */
async function conferir({ itens, servicos = [], transacaoCodigo, filial, cliFor, fornecedor, origemApp = false }, { req, transaction = null } = {}) {
	const ligados = itens.filter((i) => i.pedido);
	const servicosLigados = servicos.filter((s) => s.pedido);
	const transacao = await lerTransacao(transacaoCodigo, filial, transaction);
	const vazio = { erros: [], avisos: [], baixas: [], baixasServicos: [], transacao, ligados };
	if (!transacao) return vazio;
	if (!ligados.length && !servicosLigados.length) {
		if (!(itens.length + servicos.length) || cliFor !== 'F' || !exigePedido(transacao)) return vazio;
		// O aplicativo ainda não escolhe pedido: a nota entra e a pessoa é avisada
		return origemApp
			? { ...vazio, avisos: ['A transação pede um pedido de compra e a nota foi lançada sem ele: o pedido continua em aberto.'] }
			: { ...vazio, erros: ['A transação exige um pedido de compra: use "Pedido de compra" para trazer os itens.'] };
	}
	if (cliFor !== 'F') return { ...vazio, erros: ['Pedido de compra só entra em nota de fornecedor.'] };
	if (!aceitaPedido(transacao)) return { ...vazio, erros: ['A transação não trabalha com pedido de compra.'] };
	const { pedidos, linhas } = await carregar([...ligados, ...servicosLigados].map((i) => i.pedido.codigo), { req, transaction });
	const r = conferirItens({ itens: ligados, pedidos, linhas, transacao, filial, fornecedor, permitirAcima: await permitirAcima(transaction) });
	const s = servicosLigados.length
		? conferirServicos({ servicos: servicosLigados, pedidos, linhas: await carregarServicos(servicosLigados.map((x) => x.pedido.codigo), transaction), transacao, filial, fornecedor })
		: { erros: [], avisos: [], baixas: [] };
	return { erros: [...r.erros, ...s.erros], avisos: [...r.avisos, ...s.avisos], baixas: r.baixas, baixasServicos: s.baixas, transacao, ligados, pedidos };
}

/* ------------------------------------------------------------------ baixa e devolução */

// Leitura com trava: as quantidades de agora, e não as do início da transação
const situacoes = async (pedido, transaction) => {
	const produtos = await consultar(`SELECT APROVADO, QUANTIDADE, QTDE_MOV, QTDE_FATURADA, QTDE_SEPARADA FROM ${PRI()}.pro_comp WHERE ORDEM = :pedido FOR UPDATE`, { pedido }, transaction);
	const servicos = await consultar(`SELECT APROVADO, QUANTIDADE, QTDE_MOV, QTDE_FATURADA FROM ${PRI()}.ser_comp WHERE ORDEM = :pedido FOR UPDATE`, { pedido }, transaction);
	return { produtos, servicos, sitSepar: regrasPedido.situacaoSeparacao(produtos.filter((p) => maiuscula(p.APROVADO) === 'A')) };
};

/**
 * Baixa nos pedidos o que a nota levou, na transação da nota. conferencia = conferir(...) feita na mesma transação;
 * lotes = Map número do item da nota → [{ lote_serie, quantidade }] gravados pela rotina de estoque.
 * Devolve { avisos, problemas, pedidos: [{ pedido, antes, depois }] }.
 */
async function baixar({ nota, conferencia, lotes = new Map(), atualizarSituacao }, { transaction }) {
	const { baixas, baixasServicos = [], ligados, transacao, pedidos } = conferencia;
	const avisos = [];
	const problemas = [];
	const resultado = [];
	for (const codigo of [...new Set([...baixas, ...baixasServicos].map((b) => b.pedido))].sort((a, b) => a - b)) {
		await executar(`INSERT INTO ${PRI()}.pedidos_nf (NF, PEDIDO, COMP_VEND) VALUES (:nota, :codigo, 'C')`, { nota, codigo }, transaction);
		for (const b of baixas.filter((x) => x.pedido === codigo)) {
			const mov = b.movimenta ? b.quantidade : 0;
			const valores = { nota, codigo, item: b.item, mov, fat: b.quantidade };
			await executar(`INSERT INTO ${PRI()}.itens_ped_fatur (PEDIDO, COMP_VEND, FATUR, SEQUENCIA, PROD_SERV, QTDE_MOV, QTDE_FATURADA)
				VALUES (:codigo, 'C', :nota, :item, 'P', :mov, :fat)`, valores, transaction);
			// Lotes das linhas da nota ligadas a este item, somados e na unidade do pedido
			const doItem = new Map();
			for (const i of b.movimenta ? ligados.filter((x) => x.pedido.codigo === codigo && x.pedido.item === b.item) : []) {
				for (const l of lotes.get(i.numero) || []) {
					const id = num(l.lote_serie);
					doItem.set(id, arred((doItem.get(id) || 0) + naUnidadeDoPedido(l.quantidade, i.unid.fatorQtde, b.linha.FATOR_QTDE), CASAS));
				}
			}
			valores.separada = mov;
			if (doItem.size) {
				const r = await lotesEstoque.faturarLotesCompra({
					pedido: codigo, nota, sequencia: b.item, lotes: [...doItem].map(([lote, quantidade]) => ({ lote, quantidade })), transaction,
				});
				// A conferência baixa só pelos lotes conferidos que a nota levou (os outros continuam conferidos)
				valores.separada = r.ligada;
				if (r.fora.length && exigeConferencia(transacao, true)) {
					problemas.push(`${b.numeros.length > 1 ? 'Itens' : 'Item'} ${b.numeros.join(', ')}: os lotes/séries da nota não são os conferidos no recebimento do pedido de compra ${codigo} (${r.fora.map((f) => f.nome).join(', ')}).`);
				}
			}
			await executar(`UPDATE ${PRI()}.pro_comp SET QTDE_MOV = QTDE_MOV + :mov, QTDE_FATURADA = QTDE_FATURADA + :fat, QTDE_SEPARADA = GREATEST(0, QTDE_SEPARADA - :separada)
				WHERE ORDEM = :codigo AND SEQUENCIA = :item`, valores, transaction);
		}
		for (const b of baixasServicos.filter((x) => x.pedido === codigo)) {
			const valores = { nota, codigo, item: b.item, quantidade: b.quantidade };
			await executar(`INSERT INTO ${PRI()}.itens_ped_fatur (PEDIDO, COMP_VEND, FATUR, SEQUENCIA, PROD_SERV, QTDE_MOV, QTDE_FATURADA)
				VALUES (:codigo, 'C', :nota, :item, 'S', :quantidade, :quantidade)`, valores, transaction);
			await executar(`UPDATE ${PRI()}.ser_comp SET QTDE_MOV = QTDE_MOV + :quantidade, QTDE_FATURADA = QTDE_FATURADA + :quantidade
				WHERE ORDEM = :codigo AND SEQUENCIA = :item`, valores, transaction);
		}
		const s = await situacoes(codigo, transaction);
		const antes = { situacao: maiuscula(pedidos.get(codigo).SITUACAO), separacao: maiuscula(pedidos.get(codigo).SIT_SEPAR) };
		const depois = {
			situacao: regrasPedido.atualizarSituacao(transacao, atualizarSituacao) ? regrasPedido.situacaoDepois(s.produtos, s.servicos) : antes.situacao,
			separacao: s.sitSepar,
		};
		await executar(`UPDATE ${PRI()}.cad_comp SET SITUACAO = :situacao, SIT_SEPAR = :separacao WHERE CODIGO = :codigo`, { ...depois, codigo }, transaction);
		if (s.servicos.some((x) => maiuscula(x.APROVADO) === 'A' && num(x.QTDE_FATURADA) < num(x.QUANTIDADE) - FOLGA)) {
			avisos.push(`O pedido de compra ${codigo} continua com serviços em aberto.`);
		}
		resultado.push({ pedido: codigo, antes, depois });
	}
	return { avisos, problemas, pedidos: resultado };
}

/**
 * Exclusão da nota: devolve aos pedidos de compra o que ela levou, também das notas lançadas pelo desktop. A quantidade
 * volta como conferida (como no desktop); no produto com lote, só a dos lotes que a nota tirou da conferência.
 * Devolve [{ pedido, antes, depois }].
 */
async function devolver(nota, transaction) {
	const ligados = await consultar(`SELECT DISTINCT PEDIDO FROM ${PRI()}.pedidos_nf WHERE NF = :nota AND COMP_VEND = 'C'
		UNION SELECT DISTINCT PEDIDO FROM ${PRI()}.itens_ped_fatur WHERE FATUR = :nota AND COMP_VEND = 'C'`, { nota }, transaction);
	const resultado = [];
	for (const pedido of ligados.map((l) => num(l.PEDIDO)).filter(Boolean).sort((a, b) => a - b)) {
		const [c] = await consultar(`SELECT SITUACAO, SIT_SEPAR FROM ${PRI()}.cad_comp WHERE CODIGO = :pedido FOR UPDATE`, { pedido }, transaction);
		const itens = await consultar(`SELECT i.SEQUENCIA, i.PROD_SERV, i.QTDE_MOV, i.QTDE_FATURADA, UPPER(p.CONTR_LOTE_SERIE) CONTROLA
			  FROM ${PRI()}.itens_ped_fatur i
			  LEFT JOIN ${PRI()}.pro_comp pc ON i.PROD_SERV = 'P' AND pc.ORDEM = i.PEDIDO AND pc.SEQUENCIA = i.SEQUENCIA
			  LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = pc.PRODUTO
			 WHERE i.PEDIDO = :pedido AND i.COMP_VEND = 'C' AND i.FATUR = :nota`, { pedido, nota }, transaction);
		const lotes = await lotesEstoque.estornarLotesCompra({ pedido, nota, transaction });
		for (const i of itens) {
			const seq = num(i.SEQUENCIA);
			const valores = { pedido, seq, mov: num(i.QTDE_MOV), fat: num(i.QTDE_FATURADA) };
			if (maiuscula(i.PROD_SERV) === 'S') {
				await executar(`UPDATE ${PRI()}.ser_comp SET QTDE_MOV = GREATEST(0, QTDE_MOV - :mov), QTDE_FATURADA = GREATEST(0, QTDE_FATURADA - :fat)
					WHERE ORDEM = :pedido AND SEQUENCIA = :seq`, valores, transaction);
				continue;
			}
			valores.separada = i.CONTROLA === 'S' ? num(lotes.get(seq)) : valores.mov;
			await executar(`UPDATE ${PRI()}.pro_comp SET QTDE_MOV = GREATEST(0, QTDE_MOV - :mov), QTDE_FATURADA = GREATEST(0, QTDE_FATURADA - :fat), QTDE_SEPARADA = QTDE_SEPARADA + :separada
				WHERE ORDEM = :pedido AND SEQUENCIA = :seq`, valores, transaction);
		}
		if (!c || !itens.length) continue;
		const s = await situacoes(pedido, transaction);
		const antes = { situacao: maiuscula(c.SITUACAO), separacao: maiuscula(c.SIT_SEPAR) };
		// Pedido baixado, reprovado ou cancelado à mão depois da nota continua como está
		const depois = {
			situacao: ['AI', 'AP', 'FP', 'FI'].includes(antes.situacao) ? regrasPedido.situacaoAposExclusao(s.produtos, s.servicos) : antes.situacao,
			separacao: s.sitSepar,
		};
		await executar(`UPDATE ${PRI()}.cad_comp SET SITUACAO = :situacao, SIT_SEPAR = :separacao WHERE CODIGO = :pedido`, { ...depois, pedido }, transaction);
		resultado.push({ pedido, antes, depois });
	}
	if (ligados.length) {
		await executar(`DELETE FROM ${PRI()}.itens_ped_fatur WHERE FATUR = :nota AND COMP_VEND = 'C'`, { nota }, transaction);
		await executar(`DELETE FROM ${PRI()}.pedidos_nf WHERE NF = :nota AND COMP_VEND = 'C'`, { nota }, transaction);
	}
	return resultado;
}

const SITUACOES = { EA: 'Em aberto', AI: 'Aprovado', AP: 'Aprovado parcial', FP: 'Faturado parcial', FI: 'Finalizado', BM: 'Baixado', RE: 'Reprovado', CA: 'Cancelado' };
const CONFERENCIAS = { N: 'Não conferido', P: 'Conferido em parte', I: 'Conferido' };

/** Registros de auditoria dos pedidos baixados ou devolvidos (descricao = de qual nota). */
function auditorias(lista, descricao) {
	const nomes = (x) => ({ situacao: SITUACOES[x.situacao] || x.situacao, separacao: CONFERENCIAS[x.separacao] || x.separacao });
	return (lista || []).map((p) => ({
		tabela: 'cad_comp', entidade: 'Orçamento de compra', registroId: p.pedido, acao: 'A',
		rotulos: { situacao: 'Situação', separacao: 'Conferência do recebimento', nota: 'Nota de entrada' },
		antes: { ...nomes(p.antes), nota: '' }, depois: { ...nomes(p.depois), nota: descricao }, descricao,
	}));
}

/* ------------------------------------------------------------------ consultas da tela */

/** Erro para o controller responder com o status. */
class ErroPedido extends Error {
	constructor(status, message) {
		super(message);
		this.status = status;
	}
}

async function transacaoDaTela(q) {
	const filial = parseInt(q.filial, 10) || 0;
	const fornecedor = parseInt(q.fornecedor, 10) || 0;
	const codigo = parseInt(q.transacao, 10) || 0;
	if (!filial || !fornecedor || !codigo) throw new ErroPedido(422, 'Informe a empresa, a transação e o fornecedor.');
	const transacao = await lerTransacao(codigo, filial);
	if (!transacao) throw new ErroPedido(404, 'Transação não encontrada.');
	if (!aceitaPedido(transacao)) throw new ErroPedido(422, 'Esta transação não trabalha com pedido de compra.');
	return { filial, fornecedor, transacao };
}

/** GET /faturamentos/entrada/pedidos — pedidos do fornecedor com algo a receber, os mais recentes primeiro. */
async function listar(req) {
	const q = req.query || {};
	const { filial, fornecedor, transacao } = await transacaoDaTela(q);
	const comServicos = aceitaServico(transacao);
	const comProdutos = maiuscula(transacao.PRODUTOS) !== 'N';
	const valores = { filial, fornecedor, offset: Math.max(parseInt(q.offset, 10) || 0, 0), limit: Math.min(Math.max(parseInt(q.limit, 10) || 20, 1), 50) };
	let onde = `c.FORNECEDOR = :fornecedor AND c.FILIAL IN (0, :filial) AND c.SITUACAO IN ('AI', 'AP', 'FP')
		AND (${comProdutos ? `EXISTS (SELECT 1 FROM ${PRI()}.pro_comp x WHERE x.ORDEM = c.CODIGO AND x.APROVADO = 'A' AND (x.QTDE_MOV < x.QUANTIDADE OR x.QTDE_SEPARADA > 0))` : '0'}
		  OR ${comServicos ? `EXISTS (SELECT 1 FROM ${PRI()}.ser_comp y WHERE y.ORDEM = c.CODIGO AND y.APROVADO = 'A' AND GREATEST(y.QTDE_MOV, y.QTDE_FATURADA) < y.QUANTIDADE)` : '0'})`;
	const dosProdutos = (expressao) => (comProdutos ? `(SELECT ${expressao} FROM ${PRI()}.pro_comp pc WHERE pc.ORDEM = c.CODIGO AND pc.APROVADO = 'A')` : '0');
	const dosServicos = (expressao) => (comServicos ? `(SELECT ${expressao} FROM ${PRI()}.ser_comp sc WHERE sc.ORDEM = c.CODIGO AND sc.APROVADO = 'A')` : '0');
	const busca = texto(q.texto);
	if (busca) {
		valores.texto = `%${busca}%`;
		valores.numero = /^\d+$/.test(busca) ? Number(busca) : -1;
		onde += ' AND (c.CODIGO = :numero OR c.NUMERO_PEDIDO_FORNECEDOR LIKE :texto OR c.IDENTIFICACAO_INTERNA LIKE :texto)';
	}
	onde += await visibilidade(req);
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${PRI()}.cad_comp c WHERE ${onde}`, valores);
	const data = await consultar(`
		SELECT c.CODIGO codigo, c.SITUACAO situacao, c.SIT_SEPAR conferencia, TRIM(c.NUMERO_PEDIDO_FORNECEDOR) pedido_fornecedor,
		       TRIM(COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), f.RAZAO_SOCIAL)) fornecedor_nome,
		       IF(c.DATA_PEDIDO > '1900-01-01', DATE_FORMAT(c.DATA_PEDIDO, '%Y-%m-%d'), NULL) data_pedido,
		       IF(c.DATA_RECEB > '1900-01-01', DATE_FORMAT(c.DATA_RECEB, '%Y-%m-%d'), NULL) previsao_entrega,
		       ${dosProdutos('SUM(pc.QTDE_MOV < pc.QUANTIDADE)')} itens_a_receber, ${dosProdutos('SUM(pc.QTDE_SEPARADA > 0)')} itens_conferidos,
		       ${dosServicos('SUM(GREATEST(sc.QTDE_MOV, sc.QTDE_FATURADA) < sc.QUANTIDADE)')} servicos_a_receber,
		       ROUND(IFNULL(${dosProdutos('SUM(GREATEST(0, pc.QUANTIDADE - pc.QTDE_MOV) * (pc.UNITARIO - pc.DESCONTO / IF(pc.QUANTIDADE > 0, pc.QUANTIDADE, 1)))')}, 0)
		         + IFNULL(${dosServicos('SUM(GREATEST(0, sc.QUANTIDADE - GREATEST(sc.QTDE_MOV, sc.QTDE_FATURADA)) * (sc.UNITARIO - sc.DESCONTO / IF(sc.QUANTIDADE > 0, sc.QUANTIDADE, 1)))')}, 0), 2) valor_a_receber
		  FROM ${PRI()}.cad_comp c
		  LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = c.FORNECEDOR
		 WHERE ${onde}
		 ORDER BY c.CODIGO DESC LIMIT :offset, :limit`, valores);
	return {
		total: num(total),
		data: data.map((p) => ({
			...p, pedido: true, codigo: num(p.codigo), situacao_nome: SITUACOES[p.situacao] || p.situacao, conferencia_nome: CONFERENCIAS[p.conferencia] || '',
			itens_a_receber: num(p.itens_a_receber), itens_conferidos: num(p.itens_conferidos), servicos_a_receber: num(p.servicos_a_receber), valor_a_receber: num(p.valor_a_receber),
		})),
	};
}

const comNome = (codigo, nome) => (num(codigo) && nome !== null && nome !== undefined ? { codigo: num(codigo), nome: texto(nome) } : null);

/** Lotes conferidos dos itens (lotes_series_comp), por "pedido:item". Só leitura. */
async function lotesConferidos(pedidos) {
	const linhas = await consultar(`
		SELECT lc.ORDEM, lc.SEQUENCIA, lc.LOTE_SERIE lote_serie_id, TRIM(ls.LOTE) lote, TRIM(ls.SERIE) serie, lc.QTDE_SEPARADA quantidade,
		       IF(ls.DATA_VALID > '1900-01-01', DATE_FORMAT(ls.DATA_VALID, '%Y-%m-%d'), '') validade,
		       IF(ls.DATA_FABRIC > '1900-01-01', DATE_FORMAT(ls.DATA_FABRIC, '%Y-%m-%d'), '') fabricacao
		  FROM ${PRI()}.lotes_series_comp lc
		  JOIN ${PUB()}.lotes_series ls ON ls.CODIGO = lc.LOTE_SERIE
		 WHERE lc.ORDEM IN (:pedidos) AND lc.QTDE_SEPARADA > 0 ORDER BY lc.CODIGO`, { pedidos });
	const mapa = new Map();
	for (const { ORDEM, SEQUENCIA, ...l } of linhas) {
		const chave = `${num(ORDEM)}:${num(SEQUENCIA)}`;
		if (!mapa.has(chave)) mapa.set(chave, []);
		mapa.get(chave).push({ ...l, lote_serie_id: num(l.lote_serie_id), quantidade: num(l.quantidade) });
	}
	return mapa;
}

/**
 * GET /faturamentos/entrada/pedidos/itens?pedidos=1,2 — o que os pedidos trazem para a nota: dados do cabeçalho (os do
 * pedido mais recente; forma de pagamento e vencimentos, os do primeiro, como o desktop) e os itens com o disponível.
 */
/**
 * Rateio dos pedidos para as parcelas da nota: junta as linhas iguais (plano, centro, projeto e atividade) e tira a
 * proporção pelo valor, porque as parcelas da nota podem ser outras. null = nenhum pedido rateado. Pura.
 * pedidos: [{ codigo, linhas: orcamento_compra_rateio.ler }]
 */
function rateioSugerido(pedidos) {
	const rateados = pedidos.filter((p) => p.linhas.some((l) => l.valor > 0));
	if (!rateados.length) return null;
	const juntar = (linhas) => {
		const mapa = new Map();
		for (const l of linhas.filter((x) => x.valor > 0)) {
			const k = `${l.plano}|${l.centro}|${l.projeto}|${l.atividade}`;
			mapa.set(k, { ...(mapa.get(k) || l), valor: num(mapa.get(k) && mapa.get(k).valor) + l.valor });
		}
		const total = [...mapa.values()].reduce((s, l) => s + l.valor, 0);
		return new Map([...mapa].map(([k, l]) => [k, { ...l, fracao: l.valor / total }]));
	};
	const todas = juntar(rateados.flatMap((p) => p.linhas));
	// Cada parcela (de cada pedido) tem a mesma divisão do conjunto? A folga cobre os centavos da última linha
	const parcelas = rateados.flatMap((p) => [...new Set(p.linhas.map((l) => l.parcela))].map((n) => p.linhas.filter((l) => l.parcela === n)));
	const iguais = parcelas.every((linhas) => {
		const parte = juntar(linhas);
		return parte.size === 0 || (parte.size === todas.size && [...parte].every(([k, l]) => todas.has(k) && Math.abs(l.fracao - todas.get(k).fracao) < 0.005));
	});
	return {
		pedidos: rateados.map((p) => p.codigo), sem_rateio: pedidos.filter((p) => !rateados.includes(p)).map((p) => p.codigo), media: !iguais,
		partes: [...todas.values()].map((l) => ({
			plano: l.plano, plano_nome: l.plano_nome, centro: l.centro, centro_nome: l.centro_nome, projeto: l.projeto, projeto_nome: l.projeto_nome,
			atividade: l.atividade, atividade_nome: l.atividade_nome, fracao: Math.round(l.fracao * 1e8) / 1e8,
		})),
	};
}

async function itensParaNota(req) {
	const q = req.query || {};
	const { filial, fornecedor, transacao } = await transacaoDaTela(q);
	const codigos = [...new Set(String(q.pedidos || '').split(',').map((v) => parseInt(v, 10) || 0).filter(Boolean))].sort((a, b) => a - b);
	if (!codigos.length) throw new ErroPedido(422, 'Escolha pelo menos um pedido de compra.');
	if (codigos.length > LIMITE_PEDIDOS) throw new ErroPedido(422, `Escolha até ${LIMITE_PEDIDOS} pedidos por nota.`);
	const cabecalhos = await consultar(`
		SELECT c.CODIGO, c.FILIAL, c.FORNECEDOR, c.SITUACAO, c.SETOR, s.NOME SETOR_NOME, c.DEPART, d.NOME DEPART_NOME, c.PLANO_ID, pf.NOME PLANO_NOME,
		       c.PROJETO_ID, pj.DESCRICAO PROJETO_NOME, c.ATIVIDADE_ID, pa.DESCRICAO ATIVIDADE_NOME, c.FRETE,
		       c.FORMA_PAGAMENTO, fp.DESCRICAO FORMA_NOME, CONVERT(c.OBSERVACOES USING latin1) OBSERVACOES,
		       (SELECT COUNT(*) FROM ${PRI()}.ser_comp sc WHERE sc.ORDEM = c.CODIGO AND sc.APROVADO = 'A' AND sc.QTDE_FATURADA < sc.QUANTIDADE) SERVICOS
		  FROM ${PRI()}.cad_comp c
		  LEFT JOIN ${PRI()}.setores s ON s.CODIGO = c.SETOR
		  LEFT JOIN ${PRI()}.centro_custo d ON d.CODIGO = c.DEPART
		  LEFT JOIN ${PRI()}.plano_financeiro pf ON pf.CODIGO = c.PLANO_ID
		  LEFT JOIN ${PUB()}.projeto pj ON pj.ID_PROJETO = c.PROJETO_ID
		  LEFT JOIN ${PUB()}.projeto_atividades pa ON pa.ID_ATIVIDADE = c.ATIVIDADE_ID
		  LEFT JOIN ${PUB()}.cad_fpgt fp ON fp.CODIGO = c.FORMA_PAGAMENTO
		 WHERE c.CODIGO IN (:codigos) AND c.FORNECEDOR = :fornecedor AND c.FILIAL IN (0, :filial)${await visibilidade(req)}
		 ORDER BY c.CODIGO`, { codigos, fornecedor, filial });
	const faltam = codigos.filter((c) => !cabecalhos.some((p) => num(p.CODIGO) === c));
	if (faltam.length) throw new ErroPedido(404, `Pedido de compra não encontrado para este fornecedor e empresa: ${faltam.join(', ')}.`);
	const fechados = cabecalhos.filter((p) => !SITUACOES_FATURAVEIS.includes(maiuscula(p.SITUACAO)));
	if (fechados.length) throw new ErroPedido(422, `Pedido de compra não aprovado ou já finalizado: ${fechados.map((p) => p.CODIGO).join(', ')}.`);

	const linhas = await consultar(`${SQL_ITENS()} WHERE pc.ORDEM IN (:codigos) AND pc.APROVADO = 'A' ORDER BY pc.ORDEM, pc.SEQUENCIA`, { codigos });
	const produtos = linhas.map((l) => num(l.PRODUTO));
	const unidades = await unidadesEstoque.doProdutos(db_principal, produtos, { uso: 'entrada' });
	const bloqueados = new Set(precos.bloqueio.transacaoConfere({ tipo: transacao.TIPO }) ? (await precos.bloqueio.bloqueados(produtos)).map((p) => num(p.codigo)) : []);
	const lotes = await lotesConferidos(codigos);
	const acima = await permitirAcima();

	const itens = linhas.map((l) => {
		const chave = `${num(l.ORDEM)}:${num(l.SEQUENCIA)}`;
		const doProduto = unidades.get(num(l.PRODUTO)) || [];
		// A unidade do pedido: a mesma linha de unidade do produto, ou a de mesma sigla e fator
		const igual = (u) => Math.abs(num(u.fator_qtde) - (num(l.FATOR_QTDE) || 1)) < 1e-6;
		const unidade = doProduto.find((u) => num(u.item) === num(l.ITEM_UNID) && igual(u)) || doProduto.find((u) => maiuscula(u.sigla) === maiuscula(l.UNIDADE) && igual(u));
		let motivo = motivoFora(l, transacao, { bloqueados, acima });
		if (!motivo && doProduto.length && !unidade) motivo = `A unidade do pedido (${texto(l.UNIDADE)}) mudou no cadastro do produto: lance o item sem o pedido ou acerte o pedido.`;
		const quantidade = motivo ? 0 : disponivel(l, transacao, { acima });
		return {
			pedido: num(l.ORDEM), item: num(l.SEQUENCIA), produto: num(l.PRODUTO), descricao: texto(l.DESCRICAO), complemento: texto(l.COMPLEMENTO), referencia: texto(l.REFERENCIA),
			unidade: unidade ? unidade.sigla : texto(l.UNIDADE), unidade_id: unidade ? unidade.id : null, fator_qtde: num(l.FATOR_QTDE) || 1, unidades: doProduto,
			quantidade_pedido: num(l.QUANTIDADE), recebido: num(l.QTDE_MOV), conferido: num(l.QTDE_SEPARADA), disponivel: quantidade,
			unitario: num(l.UNITARIO), desconto: descontoProporcional(l, quantidade),
			contr_lote_serie: l.CONTR_LOTE_SERIE === 'S' && movimentaTipo(transacao, l.TIPO), lotes: motivo ? [] : lotes.get(chave) || [], motivo,
		};
	});

	const servicos = [...(await carregarServicos(codigos)).values()].filter((l) => maiuscula(l.APROVADO) === 'A').map((l) => {
		const motivo = motivoServicoFora(l, transacao);
		const quantidade = motivo ? 0 : disponivelServico(l);
		return {
			pedido: num(l.ORDEM), item: num(l.SEQUENCIA), servico: num(l.SERVICO), descricao: texto(l.DESCRICAO),
			quantidade_pedido: num(l.QUANTIDADE), recebido: Math.max(num(l.QTDE_MOV), num(l.QTDE_FATURADA)), disponivel: quantidade,
			unitario: num(l.UNITARIO), desconto: descontoProporcional(l, quantidade), motivo,
		};
	});

	const sugestao = rateioSugerido(await Promise.all(codigos.map(async (codigo) => ({ codigo, linhas: await rateioDoPedido.ler(null, codigo) }))));
	const recente = cabecalhos[cabecalhos.length - 1];
	const primeiro = cabecalhos.find((p) => num(p.FORMA_PAGAMENTO)) || cabecalhos[0];
	const vencimentos = await consultar(`SELECT PARCELA parcela, VALOR valor, DATE_FORMAT(VENCIMENTO, '%Y-%m-%d') vencimento, TIPO_RECEB tipo_recebimento
		FROM ${PRI()}.par_comp WHERE ORDEM = :pedido AND VENCIMENTO > '1900-01-01' ORDER BY PARCELA`, { pedido: num(primeiro.CODIGO) });
	const avisos = aceitaServico(transacao) ? [] : cabecalhos.filter((p) => num(p.SERVICOS)).map((p) => `O pedido ${p.CODIGO} tem serviços em aberto, e esta transação não aceita serviços.`);
	const formas = new Set(cabecalhos.map((p) => num(p.FORMA_PAGAMENTO)).filter(Boolean));
	if (formas.size > 1) avisos.push(`Os pedidos têm formas de pagamento diferentes: foi usada a do pedido ${primeiro.CODIGO}.`);
	return {
		pedidos: codigos,
		cabecalho: {
			setor: comNome(recente.SETOR, recente.SETOR_NOME), centro_custo: comNome(recente.DEPART, recente.DEPART_NOME), plano_financeiro: comNome(recente.PLANO_ID, recente.PLANO_NOME),
			projeto: comNome(recente.PROJETO_ID, recente.PROJETO_NOME), atividade: comNome(recente.ATIVIDADE_ID, recente.ATIVIDADE_NOME),
			frete: maiuscula(recente.FRETE), observacoes: texto(recente.OBSERVACOES), forma_pagamento: comNome(primeiro.FORMA_PAGAMENTO, primeiro.FORMA_NOME),
			vencimentos: vencimentos.map((v) => ({ parcela: num(v.parcela), valor: num(v.valor), vencimento: v.vencimento, tipo_recebimento: num(v.tipo_recebimento) })),
		},
		itens, servicos, avisos, rateio: sugestao, perguntar_situacao: maiuscula(transacao.SITUACAO_PEDIDO) === 'P' && maiuscula(transacao.EXCLUIR_PEDIDO) !== 'S',
	};
}

module.exports = {
	listar, itensParaNota, lerVinculo, conferir, baixar, devolver, auditorias, aceitaPedido, exigePedido, ErroPedido,
	// regras puras (testes)
	rateioSugerido, disponivel, descontoProporcional, naUnidadeDoPedido, compararPreco, motivoFora, conferirItens, movimentaTipo, disponivelServico, motivoServicoFora, conferirServicos,
};
