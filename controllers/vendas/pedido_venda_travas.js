const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const bancoEmpresa = require('../../utils/banco_empresa');
const custoItem = require('../../services/vendas/custo_item_venda');
const { conferirEtapa } = require('../../services/vendas/bloqueio_venda/conferencia');
const contaVendedor = require('../../services/vendas/conta_corrente_vendedor/saldo');

/*
 * Travas comerciais do orçamento de venda e da ordem de serviço, como o desktop (CadOrcamentos.pas e FuncaoFinalizarOrc em
 * uFuncoesGenericasOrcamento.pas; docs/vendas_orcamento_comparacao/travas.md). Usadas por pedido_venda_gravacao.js, e
 * por isso valem no SAX Web, no aplicativo e no "Gerar orçamento" do CRM. Os pedidos das integrações (Mercos,
 * marketplaces) não passam por aqui. Contrato (TIPO 4) também não.
 *
 *   carteira    sem a 001.18 só entra cliente do próprio usuário ou sem vendedor (ao escolher ou trocar o cliente)
 *   validade    mudar a data exige a 017.66; finalizar vencido exige a 017.67 e a confirmação
 *   estoque     só orçamento: ao gravar um novo (VERIFICA_ESTOQ_GRAVAR_ORCAMENTO, só o supervisor confirma) e ao
 *               finalizar (ESTOQUE_ZERADO e CONVERTER_PEDIDO_ESTOQUE_ZERADO = 'N', sem liberação)
 *   bloqueio    cliente bloqueado, crédito, atraso...: aviso ao escolher e ao gravar; ao finalizar barra, se a etapa
 *               "Finalizar orçamento" estiver marcada nos parâmetros de bloqueio, com a liberação da 017.21
 *   orçamento vencido do cliente   com VERIFICAR_PRAZOS_ORCAMENTOS_OS = 'S', sem a 017.71 não entra orçamento novo para o
 *               cliente com outro orçamento em aberto já vencido
 *   custo zerado   ao finalizar: CUSTO_ZERADO = 'N' barra; 'S' ou vazio pede a confirmação
 *   margem      ao finalizar abaixo de empresas.MARGEM_MIN: 017.38 e a confirmação
 *   unidade     usar outra unidade do produto (diferente da gravada ou da padrão de venda) exige a 017.65
 *   frete FOB   conta corrente do vendedor: com o saldo além do limite e CCV_VALIDAR_FRETE_FOB = 'S', a venda abaixo do
 *               valor mínimo ou com frete acima do limite só é gravada com frete FOB (ou sem frete e transporte próprio)
 *   saldo do vendedor   a venda que deixa a conta corrente além do limite: ao gravar barra, com a exceção do cadastro do
 *               vendedor e a confirmação do supervisor; ao finalizar, só com a 019.34 e a confirmação
 *               (docs/conta_corrente_vendedor/01_aprovacao_e_faturamento.md)
 * O endereço de entrega (017.32 e 019.29) fica em pedido_venda_entrega.js.
 *
 * O que não tem saída vai para `erros` (422). O que o usuário pode confirmar vai para `conf.confirmar`, e a gravação
 * responde 422 { codigo: 'confirmar_travas', confirmacoes: [{ chave, titulo, motivos, texto }] }; a tela manda de novo
 * com `confirmacoes: [chaves]`. A permissão é conferida nas duas vezes.
 */

const CAMINHO = 'em Cadastros > Colaboradores > Permissões de Acesso > Venda';
const PERM = {
	outros_clientes: { codigo: '001.18', nome: 'Ver clientes de outros vendedores', item: '001 - Clientes' },
	liberar_venda: { codigo: '017.21', nome: 'Liberar venda', item: '017 - Orçamentos' },
	alterar_validade: { codigo: '017.66', nome: 'Alterar Data de Vencimento', item: '017 - Orçamentos' },
	finalizar_vencido: { codigo: '017.67', nome: 'Converter Orçamento Vencido Para Pedido', item: '017 - Orçamentos' },
	cliente_vencido: { codigo: '017.71', nome: 'Lançar novos orçamentos p/clientes com prazo expirado', item: '017 - Orçamentos' },
	margem_minima: { codigo: '017.38', nome: 'Finalizar com Margem Bruta abaixo do mínimo', item: '017 - Orçamentos' },
	limite_vendedor: { codigo: '019.34', nome: 'Permitir Venda Acima do Limite da Conta Corrente do Vendedor', item: '019 - Contratos (finalizados)/Pedidos' },
	alterar_unidade: { codigo: '017.65', nome: 'Alterar Unidade de Medida do Produto', item: '017 - Orçamentos' },
};
const caminho = (p) => `${p.nome} (${p.codigo}), ${CAMINHO} > ${p.item}`;
const pode = (p, req) => helper.verificarPermissao(p.codigo, req.userId);

const P = () => bancoEmpresa.prefixo();
const prin = () => `${P()}_principal`;
const pub = () => `${P()}_publico`;
const consultar = (sql, replacements, transaction) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });

const num = (v) => Number(v) || 0;
const nao = (v) => String(v ?? '').trim().toUpperCase() === 'N';
const sim = (v) => String(v ?? '').trim().toUpperCase() === 'S';
const arred = (v, casas = 7) => Number(num(v).toFixed(casas));
const qtd = (v) => num(v).toLocaleString('pt-BR', { maximumFractionDigits: 4 });
const pct = (v) => `${num(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
const dataBr = (d) => String(d).slice(0, 10).split('-').reverse().join('/');
const temData = (d) => !!d && String(d) > '1900-01-01';

/** Situação das travas de uma gravação: as confirmações recebidas, as que faltam, os avisos e o texto do log. */
function nova(corpo) {
	const recebidas = Array.isArray(corpo && corpo.confirmacoes) ? corpo.confirmacoes.map(String) : [];
	return { recebidas: new Set(recebidas), confirmar: [], avisos: [], log: [] };
}

/** Pede a confirmação ou, já confirmada, registra no log. */
function pedir(conf, { chave, titulo, motivos, texto, log }) {
	if (conf.recebidas.has(chave)) conf.log.push(log);
	else conf.confirmar.push({ chave, titulo, motivos, texto });
}

/** Resposta da gravação quando falta confirmar. `erros` atende quem não conhece as confirmações (aplicativo, CRM). */
function responder(res, conf) {
	const erros = conf.confirmar.flatMap((c) => c.motivos);
	return res.status(422).json({
		codigo: 'confirmar_travas', confirmacoes: conf.confirmar, erros,
		message: `É preciso confirmar no MaestriaTech para continuar:<br>• ${erros.join('<br>• ')}`,
	});
}

const textoLog = (conf) => (conf.log.length ? `; ${conf.log.join('; ')}` : '');

/* ---------- carteira do vendedor ---------- */

/** Mensagem quando o cliente é de outro vendedor e o usuário não tem a 001.18; '' quando pode usar. */
async function carteira(req, cliente) {
	if (!num(cliente)) return '';
	const [c] = await consultar(`SELECT IFNULL(VENDEDOR, 0) vendedor FROM ${pub()}.cad_clie WHERE CODIGO = :cliente`, { cliente: num(cliente) });
	const dono = num(c && c.vendedor);
	if (!dono || dono === num(req.userId) || await pode(PERM.outros_clientes, req)) return '';
	return `O cliente ${num(cliente)} é da carteira de outro vendedor. Para usá-lo é preciso a permissão ${caminho(PERM.outros_clientes)}.`;
}

/* ---------- validade ---------- */

/**
 * Mudança da validade: `padrao` = a data que ficaria sem a mudança (a gravada, ou cadastro + dias da empresa no novo).
 */
async function validade(req, { informada, padrao, cadastro }, erros) {
	if (informada === undefined) return;
	const nova_ = temData(informada) ? String(informada).slice(0, 10) : '';
	const atual = temData(padrao) ? String(padrao).slice(0, 10) : '';
	if (nova_ === atual) return;
	if (!(await pode(PERM.alterar_validade, req))) {
		erros.push(`Mudar a validade do orçamento exige a permissão ${caminho(PERM.alterar_validade)}.`);
	} else if (nova_ && temData(cadastro) && nova_ < String(cadastro).slice(0, 10)) {
		erros.push('A validade não pode ser anterior à data de cadastro do orçamento.');
	}
}

/** Finalizar com a validade vencida: 017.67 e a confirmação; sem ela, erro. */
async function vencido(req, conf, { validade: data, hoje }, erros) {
	if (!temData(data) || String(data).slice(0, 10) >= hoje) return;
	const motivo = `O orçamento venceu em ${dataBr(data)}.`;
	if (!(await pode(PERM.finalizar_vencido, req))) {
		erros.push(`${motivo} Para finalizar é preciso a permissão ${caminho(PERM.finalizar_vencido)}, ou mudar a validade.`);
		return;
	}
	pedir(conf, { chave: 'vencido', titulo: 'Orçamento vencido', motivos: [motivo], texto: 'Finalizar mesmo assim', log: `finalizado com a validade vencida (${dataBr(data)})` });
}

/* ---------- estoque ---------- */

const cacheColunas = bancoEmpresa.porEmpresa(() => ({}));
/** Linha com as colunas pedidas que existem no banco do cliente ({} quando não há linha). */
async function linhaDe(tabela, colunas, onde = '', repl = {}) {
	const cache = cacheColunas();
	if (!cache[tabela]) {
		const linhas = await consultar('SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = :tabela', { banco: prin(), tabela });
		cache[tabela] = new Set(linhas.map((l) => l.c));
	}
	const cols = colunas.filter((c) => cache[tabela].has(c));
	if (!cols.length) return {};
	const [linha] = await consultar(`SELECT ${cols.join(', ')} FROM ${prin()}.${tabela} ${onde} LIMIT 1`, repl);
	return linha || {};
}

/** Unidade de venda padrão de cada produto (PADR_SAI, senão a primeira): Map(produto → { item, sigla, fq }). */
async function unidadesDeVenda(codigos) {
	const mapa = new Map();
	if (!codigos.length) return mapa;
	const linhas = await consultar(`SELECT PRODUTO p, ITEM item, TRIM(SIGLA) sigla, FATOR_QTDE fq, PADR_SAI ps FROM ${pub()}.unid_prod WHERE PRODUTO IN (:codigos) ORDER BY PADR_SAI = 'S' DESC, ITEM`, { codigos });
	for (const u of linhas) if (!mapa.has(num(u.p))) mapa.set(num(u.p), { item: num(u.item), sigla: u.sigla || '', fq: num(u.fq) || 1 });
	return mapa;
}
const nomesDosProdutos = async (codigos) => new Map((await consultar(`SELECT CODIGO c, TRIM(DESCRICAO) d FROM ${pub()}.cad_prod WHERE CODIGO IN (:codigos)`, { codigos })).map((l) => [num(l.c), l.d]));

/**
 * Produtos sem estoque real suficiente (FORMULA_ESTOQUE_REAL) no setor do item ou do orçamento, somando as linhas do
 * mesmo produto e na unidade base (quantidade × fator). O próprio orçamento, já gravado, não conta contra ele quando a
 * fórmula desconta os orçamentos em aberto (o desktop o contava duas vezes). Devolve os textos.
 */
async function semEstoque({ codigo = 0, setor, produtos }) {
	const gravados = codigo ? await consultar(`
		SELECT i.SEQUENCIA s, i.PRODUTO p, i.QUANTIDADE q, IF(i.FATOR_QTDE > 0, i.FATOR_QTDE, 1) fq, i.APROVADO ap, IFNULL(i.SETOR_ESTOQUE_ID, 0) st, o.SETOR so,
		       (i.APROVADO IN ('A', 'C', 'G') OR (i.APROVADO = 'P' AND IFNULL(e.MONT_FATUR, 'N') <> 'S')) reserva
		  FROM ${prin()}.pro_orca i JOIN ${prin()}.cad_orca o ON o.CODIGO = i.ORCAMENTO
		  LEFT JOIN ${prin()}.setores st ON st.CODIGO = o.SETOR
		  LEFT JOIN ${prin()}.empresas e ON e.FILIAL = IF(o.FILIAL > 0, o.FILIAL, st.FILIAL)
		 WHERE i.ORCAMENTO = :codigo`, { codigo }) : [];
	const lista = produtos || gravados.map((g) => ({ sequencia: num(g.s), produto: num(g.p), quantidade: num(g.q) }));
	const doGravado = (p) => gravados.find((g) => num(g.s) === p.sequencia && num(g.p) === p.produto);
	const itens = lista.filter((p) => { const g = doGravado(p); return !g || !['D', 'R', 'T'].includes(String(g.ap || '').toUpperCase()); });
	const codigos = [...new Set(itens.map((p) => p.produto).filter(Boolean))];
	if (!codigos.length) return [];

	const padroes = await unidadesDeVenda(codigos);
	const nomes = await nomesDosProdutos(codigos);

	// Necessidade por setor e produto, na unidade base
	const setores = new Map();
	for (const p of itens) {
		if (!p.produto) continue;
		const g = doGravado(p);
		const s = num(g && g.st) || num(setor);
		if (!s) continue;
		const fator = num(p.unidade && p.unidade.fq) || num(g && g.fq) || num((padroes.get(p.produto) || {}).fq) || 1;
		if (!setores.has(s)) setores.set(s, new Map());
		const m = setores.get(s);
		m.set(p.produto, num(m.get(p.produto)) + p.quantidade * fator);
	}

	const { lerFormula, calcularPosicao } = require('../compra/movimentacao_estoque').estoqueReal;
	const formula = await lerFormula();
	const reserva = formula.componentes.find((c) => c.chave === 'orcamento' && c.ativo);
	const faltas = [];
	for (const [s, necessidade] of setores) {
		const posicao = await calcularPosicao({ setores: [s], produtos: [...necessidade.keys()] }, formula, { somenteFormula: true });
		for (const [produto, precisa] of necessidade) {
			const pos = posicao.get(produto) || posicao.get(String(produto)) || { estoque_real: 0 };
			const proprio = reserva ? gravados.filter((g) => num(g.reserva) && num(g.p) === produto && num(g.so) === s).reduce((t, g) => t + num(g.q) * num(g.fq), 0) : 0;
			const real = arred(num(pos.estoque_real) - (reserva ? reserva.sinal * proprio : 0));
			if (arred(precisa) - real > 1e-6) faltas.push(`${produto} - ${nomes.get(produto) || 'produto'}: precisa de ${qtd(precisa)} e o estoque é ${qtd(real)}.`);
		}
	}
	return faltas;
}

/** Estoque do orçamento ao finalizar (barra) e ao gravar um novo (só o supervisor confirma). */
async function estoque(req, conf, { codigo = 0, filial, setor, produtos, finalizar }, erros) {
	const titulo = 'Produtos sem estoque suficiente';
	if (finalizar) {
		const e = await linhaDe('empresas', ['ESTOQUE_ZERADO', 'CONVERTER_PEDIDO_ESTOQUE_ZERADO'], 'WHERE FILIAL = :filial', { filial: num(filial) });
		if (nao(e.ESTOQUE_ZERADO) && nao(e.CONVERTER_PEDIDO_ESTOQUE_ZERADO)) {
			const faltas = await semEstoque({ codigo, setor, produtos });
			if (faltas.length) {
				erros.push(...faltas.map((f) => `Sem estoque para finalizar: ${f}`));
				return;
			}
		}
	}
	if (codigo) return;
	const s = await linhaDe('parametros', ['VERIFICA_ESTOQ_GRAVAR_ORCAMENTO']);
	if (!sim(s.VERIFICA_ESTOQ_GRAVAR_ORCAMENTO)) return;
	const faltas = await semEstoque({ setor, produtos });
	if (!faltas.length) return;
	if (!(req.restrito || helper.ehSupervisor(req.supervisor))) {
		erros.push(...faltas.map((f) => `Sem estoque suficiente: ${f}`), 'Só um supervisor grava o orçamento com itens sem estoque.');
		return;
	}
	pedir(conf, { chave: 'estoque', titulo, motivos: faltas, texto: 'Gravar mesmo assim', log: 'gravado por supervisor com itens sem estoque' });
}

/* ---------- unidade do produto ---------- */

/**
 * Unidade diferente da gravada no item (ou, no item novo, da padrão de venda) exige a 017.65. `produtos` com a unidade já
 * resolvida (item.unidade); `gravados` = [{ sequencia, produto, itemUnid }].
 */
async function unidade(req, { produtos, gravados = [] }, erros) {
	const comUnidade = (produtos || []).filter((p) => p.unidade && p.produto);
	if (!comUnidade.length) return;
	const padroes = await unidadesDeVenda([...new Set(comUnidade.map((p) => p.produto))]);
	const trocados = comUnidade.filter((p) => {
		const g = gravados.find((x) => x.sequencia === p.sequencia && x.produto === p.produto);
		const base = num(g && g.itemUnid) || num((padroes.get(p.produto) || {}).item);
		return base && base !== p.unidade.item;
	});
	if (!trocados.length || await pode(PERM.alterar_unidade, req)) return;
	erros.push(`Trocar a unidade ${trocados.length > 1 ? 'dos produtos' : 'do produto'} ${trocados.map((p) => `${p.produto} (${p.unidade.sigla})`).join(', ')} exige a permissão ${caminho(PERM.alterar_unidade)}.`);
}

/* ---------- cliente com orçamento vencido ---------- */

/**
 * Mensagem quando o cliente tem outro orçamento em aberto com a validade vencida, o parâmetro manda verificar e o usuário
 * não tem a 017.71; '' quando pode lançar. O desktop conta qualquer orçamento não aprovado; aqui, só o vencido.
 */
async function clienteVencido(req, { cliente, codigo = 0, hoje }) {
	if (!num(cliente)) return '';
	const s = await linhaDe('parametros', ['VERIFICAR_PRAZOS_ORCAMENTOS_OS']);
	if (!sim(s.VERIFICAR_PRAZOS_ORCAMENTOS_OS)) return '';
	const vencidos = await consultar(`
		SELECT CODIGO c, FILIAL f, DATE_FORMAT(DATA_VALIDADE, '%Y-%m-%d') v FROM ${prin()}.cad_orca
		 WHERE CLIENTE = :cliente AND TIPO = '1' AND SITUACAO = 'EA' AND DATA_VALIDADE > '1900-01-01' AND DATA_VALIDADE < :hoje AND CODIGO <> :codigo
		 ORDER BY DATA_VALIDADE LIMIT 50`, { cliente: num(cliente), hoje, codigo: num(codigo) });
	if (!vencidos.length || await pode(PERM.cliente_vencido, req)) return '';
	// Números só dos orçamentos das empresas liberadas ao usuário
	const liberadas = await filiais.permitidas(req);
	const visiveis = vencidos.filter((v) => liberadas === null || !num(v.f) || liberadas.map(Number).includes(num(v.f)));
	const quais = visiveis.slice(0, 3).map((v) => `nº ${v.c}, vencido em ${dataBr(v.v)}`).join('; ');
	const total = vencidos.length === 1 ? 'um orçamento em aberto vencido' : `${vencidos.length}${vencidos.length === 50 ? ' ou mais' : ''} orçamentos em aberto vencidos`;
	return `O cliente ${num(cliente)} tem ${total}${quais ? ` (${quais}${visiveis.length > 3 ? '...' : ''})` : ''}. Finalize, reprove ou mude a validade antes de lançar outro, ou peça a permissão ${caminho(PERM.cliente_vencido)}.`;
}

/* ---------- custo zerado e margem mínima ---------- */

/** Margem bruta em % (pura), como o desktop: o acréscimo do cliente e da forma sai do líquido; líquido zero = 100. */
function margemBruta({ liquido, custo, acrescimo = 0 }) {
	const base = num(liquido) - (num(liquido) * num(acrescimo)) / 100;
	return base ? arred(((base - num(custo)) / base) * 100, 4) : 100;
}

/**
 * Ao finalizar, só com os produtos (na OS também): custo zerado e margem mínima da empresa. O custo é o gravado no item; o
 * item novo, com a unidade trocada ou gravado com custo zero usa o custo atual do cadastro.
 */
async function custoMargem(req, conf, { codigo = 0, cab, produtos }, erros, transaction) {
	const lista = (produtos || []).filter((p) => p.produto);
	if (!lista.length) return;
	const e = await linhaDe('empresas', ['CUSTO_ZERADO', 'MARGEM_MIN'], 'WHERE FILIAL = :filial', { filial: num(cab.FILIAL) });
	const minima = num(e.MARGEM_MIN);
	const gravados = codigo ? await consultar(`SELECT SEQUENCIA s, PRODUTO p, ITEM_UNID iu, FATOR_QTDE fq, CUSTO_MEDIO cm, APROVADO ap FROM ${prin()}.pro_orca WHERE ORCAMENTO = :codigo`, { codigo }, transaction) : [];
	const codigos = [...new Set(lista.map((p) => p.produto))];
	const cadastro = await custoItem.carregar({ produtos: codigos }, transaction);
	const padroes = await unidadesDeVenda(codigos);
	const itens = lista.map((p) => {
		const g = gravados.find((x) => num(x.s) === p.sequencia && num(x.p) === p.produto);
		const mesma = g && (!p.unidade || p.unidade.item === num(g.iu));
		const fatorQtde = num(p.unidade && p.unidade.fq) || num(g && g.fq) || num((padroes.get(p.produto) || {}).fq) || 1;
		const custo = mesma && num(g.cm) > 0 ? num(g.cm) : custoItem.custoDoItem(cadastro.produtos.get(p.produto), { indice: cadastro.indice, fatorQtde }).custo_medio;
		return { produto: p.produto, quantidade: num(p.quantidade), liquido: num(p.bruto) - num(p.desconto), custo, aprovado: String((g && g.ap) || 'A').toUpperCase() };
	});

	const zerados = [...new Set(itens.filter((i) => !['R', 'T'].includes(i.aprovado) && i.custo <= 0).map((i) => i.produto))];
	if (zerados.length) {
		const nomes = await nomesDosProdutos(zerados);
		const motivos = zerados.map((p) => `${p} - ${nomes.get(p) || 'produto'}: custo médio zero no cadastro.`);
		if (nao(e.CUSTO_ZERADO)) erros.push(...motivos, 'A empresa não finaliza venda com produto de custo médio zero (Empresas > Parâmetros da empresa > Regras das telas).');
		else pedir(conf, { chave: 'custo', titulo: 'Produtos com custo zerado', motivos, texto: 'Finalizar mesmo assim', log: `finalizado com produtos de custo médio zero (${zerados.join(', ')})` });
	}

	if (!(minima > 0)) return;
	const naMargem = itens.filter((i) => ['A', 'P', 'D'].includes(i.aprovado));
	if (!naMargem.length) return;
	const [c] = await consultar(`SELECT PERC_ACRESC a FROM ${pub()}.cad_clie WHERE CODIGO = :cliente`, { cliente: num(cab.CLIENTE) }, transaction);
	const [f] = num(cab.FORMA_PAGAMENTO) ? await consultar(`SELECT ACRESCIMO a FROM ${pub()}.cad_fpgt WHERE CODIGO = :forma`, { forma: num(cab.FORMA_PAGAMENTO) }, transaction) : [];
	const margem = margemBruta({
		liquido: naMargem.reduce((t, i) => t + i.liquido, 0), custo: naMargem.reduce((t, i) => t + i.custo * i.quantidade, 0),
		acrescimo: num(c && c.a) + num(f && f.a),
	});
	if (margem >= minima - 0.005) return;
	if (!(await pode(PERM.margem_minima, req))) {
		// Sem o valor da margem: quem não pode finalizar abaixo do mínimo pode também não poder ver custos
		erros.push(`A margem bruta dos produtos está abaixo do mínimo da empresa (${pct(minima)}). Reveja os preços e descontos, ou peça a permissão ${caminho(PERM.margem_minima)}.`);
		return;
	}
	pedir(conf, {
		chave: 'margem', titulo: 'Margem abaixo do mínimo', motivos: [`A margem bruta dos produtos é ${pct(margem)} e o mínimo da empresa é ${pct(minima)}.`],
		texto: 'Finalizar mesmo assim', log: `finalizado com a margem bruta de ${pct(margem)}, abaixo do mínimo de ${pct(minima)}`,
	});
}

/* ---------- conta corrente do vendedor ---------- */

const reais = (v) => `R$ ${num(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const contaDoVendedor = (cab, transaction) => contaVendedor.contexto({ filial: cab.FILIAL, vendedor: cab.VENDEDOR, forma: cab.FORMA_PAGAMENTO, transacao: cab.TRANSACAO }, transaction);
/** O saldo só aparece para o próprio vendedor, o supervisor e quem consulta a conta corrente de outros (464.10). */
const veSaldo = async (req, vendedor) => vendedor === num(req.userId) || !!(await helper.verificarPermissao('464.10', req.userId));

/** Frete FOB obrigatório, ao gravar. `total` = total geral da venda. */
async function freteFob(req, { cab, total }, erros, transaction) {
	const ctx = await contaDoVendedor(cab, transaction);
	const motivo = contaVendedor.exigeFob(ctx, { modalidade: cab.FRETE, total, frete: cab.VALOR_FRETE });
	if (!motivo) return;
	const e = ctx.empresa;
	const regra = motivo === 'minimo' ? `a venda não chega ao valor mínimo de ${reais(e.CCV_VALOR_MINIMO_ISENCAO_FRETE)}` : `o frete passa de ${pct(e.CCV_PERCENTUAL_LIMITE_FRETE)} do valor da venda`;
	erros.push(`A conta corrente do vendedor está além do limite negativo e ${regra}: use o frete por conta do destinatário (FOB)${req.origemAuditoria === 'APP' ? ', que é escolhido no MaestriaTech' : ''}.`);
}

/**
 * Venda que deixa a conta corrente do vendedor além do limite. `carregar()` devolve { itens, credito } (só é chamada com a
 * conta corrente ligada): os itens da venda e o crédito aprovado que continua valendo; `retirado` = o que esta edição tirou. `gravando` = os itens estão sendo gravados (falso ao finalizar pela lista).
 */
async function limiteVendedor(req, conf, { cab, carregar, produtos, retirado = 0, gravando = true, finalizar = false }, erros, transaction) {
	const ctx = await contaDoVendedor(cab, transaction);
	if (!ctx.usa || !ctx.ativa) return;
	const { itens, credito = 0 } = await carregar();
	const m = contaVendedor.movimento(ctx, { itens, frete: cab.VALOR_FRETE, produtos });
	const efeito = arred(m.pedido + m.desconto_forma + num(credito), 2);
	const final = arred(ctx.vendedor.saldo + efeito, 2);
	if (efeito >= 0 || !contaVendedor.alemDoLimite(ctx, final)) return;

	const numeros = `a conta corrente do vendedor ficaria em -${reais(-final)}, além do limite negativo de ${reais(ctx.vendedor.limite)}`;
	const motivos = [await veSaldo(req, ctx.vendedor.codigo) ? `Com esta venda, ${numeros}.` : 'Com esta venda, a conta corrente do vendedor passa do limite negativo.'];
	if (retirado > 0) motivos.push(`Os itens mudaram: o crédito de ${reais(retirado)} aprovado na conta corrente deixa de valer.`);
	const supervisor = req.restrito || helper.ehSupervisor(req.supervisor);
	const bloqueios = [];
	if (gravando && !ctx.vendedor.grava_negativo && !supervisor) bloqueios.push('Só um supervisor grava esta venda, ou o vendedor precisa estar liberado no cadastro para gravar orçamento com saldo negativo.');
	if (finalizar && !(await pode(PERM.limite_vendedor, req))) bloqueios.push(`Para finalizar é preciso a permissão ${caminho(PERM.limite_vendedor)}.`);
	if (bloqueios.length) {
		erros.push(...motivos, ...bloqueios, gravando ? 'Reveja os preços e os descontos.' : 'Reveja os preços e os descontos, ou peça a aprovação do crédito na conta corrente do vendedor.');
		return;
	}
	const log = `${finalizar ? 'finalizado' : 'gravado'} com a conta corrente do vendedor além do limite (saldo -${reais(-final)}, limite ${reais(ctx.vendedor.limite)})`;
	// Vendedor liberado no cadastro grava sem perguntar, como o desktop; fica no histórico
	if (!finalizar && ctx.vendedor.grava_negativo) { conf.log.push(log); return; }
	pedir(conf, { chave: 'limite_vendedor', titulo: 'Conta corrente do vendedor além do limite', motivos, texto: finalizar ? 'Finalizar mesmo assim' : 'Gravar mesmo assim', log });
}

/* ---------- bloqueio do cliente ---------- */

const pctDesconto = (itens) => {
	const bruto = (itens || []).reduce((t, i) => t + num(i.bruto), 0);
	return bruto ? arred((itens.reduce((t, i) => t + num(i.desconto), 0) * 100) / bruto, 2) : 0;
};

/** Entrada da conferência de bloqueio com o cabeçalho efetivo e os itens da gravação. */
const entradaBloqueio = ({ codigo = 0, cab, produtos = [], servicos = [], total = 0 }) => ({
	pedido: codigo, cliente: num(cab.CLIENTE), centroCusto: num(cab.DEPART), empresa: num(cab.FILIAL), formaPagamento: num(cab.FORMA_PAGAMENTO),
	vendedores: [num(cab.VENDEDOR)], itens: produtos.map((p) => ({ produto: p.produto, tabela: num(p.tabela) || num(p.tabelaItem) || num(cab.TABELA_PRECO_ID) })),
	servicos: servicos.map((s) => s.servico), total, descontoProdutosPct: pctDesconto(produtos), descontoServicosPct: pctDesconto(servicos),
});

/** Motivos para o vendedor: sem a linha das exceções que não se aplicam, quando há o motivo do bloqueio. */
const motivosClaros = (motivos) => {
	const claros = (motivos || []).filter((m) => !/^Nenhuma exceção de bloqueio/.test(m));
	return claros.length ? claros : motivos || [];
};

/** Finalizar (etapa "Finalizar orçamento"): barra com a liberação da 017.21, ou só avisa. */
async function bloqueioFinalizar(req, conf, dados, erros, transaction) {
	const r = await conferirEtapa(entradaBloqueio(dados), { transaction, etapa: 'fin_orcamento' });
	const motivos = motivosClaros(r.motivos);
	if (!r.bloqueado) {
		if (r.aviso) conf.avisos.push(`Atenção ao cliente: ${motivos.join(' ')}`);
		return;
	}
	if (!(await pode(PERM.liberar_venda, req))) {
		erros.push(...motivos, `Venda bloqueada para este cliente. Para liberar é preciso a permissão ${caminho(PERM.liberar_venda)}.`);
		return;
	}
	pedir(conf, {
		chave: 'credito', titulo: 'Venda bloqueada para este cliente', motivos, texto: 'Liberar a venda',
		log: `venda liberada apesar do bloqueio do cliente (${motivos.join(' ')})`,
	});
}

/** Aviso (nunca barra) ao escolher o cliente ('orcamento_inicio') ou ao gravar ('orcamento_fim'): os motivos. */
async function avisosBloqueio(dados, etapa) {
	const r = await conferirEtapa(entradaBloqueio(dados), { etapa });
	return r.bloqueado || r.aviso ? motivosClaros(r.motivos) : [];
}

/**
 * GET /pedidos_venda/situacao_cliente?cliente=&filial=&tipo=&orcamento= — carteira, orçamento vencido (tipo 1, o padrão) e
 * avisos do cliente escolhido no formulário.
 */
async function situacaoCliente(req, res) {
	try {
		if (!(await pode({ codigo: '017.05' }, req)) && !(await pode({ codigo: '017.06' }, req))) {
			return res.status(403).json({ message: 'Você não tem permissão para incluir nem alterar orçamentos (017.05 ou 017.06).' });
		}
		const cliente = num(helper.verificarDecodificarPk(req.query.cliente));
		if (!cliente) return res.status(422).json({ message: 'Informe o cliente.', erros: ['Informe o cliente.'] });
		const recusa = await carteira(req, cliente);
		// Cliente de outra carteira: só a recusa, sem a situação financeira dele
		if (recusa) return res.json({ permitido: false, titulo: 'Cliente de outro vendedor', message: recusa, avisos: [] });
		if (String(req.query.tipo || '1') === '1') {
			const outro = await clienteVencido(req, { cliente, codigo: num(req.query.orcamento), hoje: require('./pedido_venda').interno.agora().data });
			if (outro) return res.json({ permitido: false, titulo: 'Cliente com orçamento vencido', message: outro, avisos: [] });
		}
		const avisos = await avisosBloqueio({ cab: { CLIENTE: cliente, FILIAL: num(req.query.filial), VENDEDOR: num(req.userId) } }, 'orcamento_inicio');
		res.json({ permitido: true, message: '', avisos });
	} catch (erro) {
		console.error('Situação do cliente no orçamento:', erro);
		res.status(500).json({ message: 'Não foi possível conferir a situação do cliente agora.' });
	}
}

module.exports = {
	PERM, caminho, nova, responder, textoLog, carteira, validade, vencido, estoque, semEstoque, bloqueioFinalizar, avisosBloqueio, situacaoCliente,
	unidade, clienteVencido, custoMargem, margemBruta, freteFob, limiteVendedor,
};
