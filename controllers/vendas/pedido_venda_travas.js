const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const { conferirEtapa } = require('../../services/vendas/bloqueio_venda/conferencia');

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
		message: `É preciso confirmar no SAX Web para continuar:<br>• ${erros.join('<br>• ')}`,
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

	const padroes = new Map();
	for (const u of await consultar(`SELECT PRODUTO p, FATOR_QTDE fq FROM ${pub()}.unid_prod WHERE PRODUTO IN (:codigos) AND PADR_SAI = 'S' ORDER BY ITEM`, { codigos })) {
		if (!padroes.has(num(u.p))) padroes.set(num(u.p), num(u.fq) || 1);
	}
	const nomes = new Map((await consultar(`SELECT CODIGO c, TRIM(DESCRICAO) d FROM ${pub()}.cad_prod WHERE CODIGO IN (:codigos)`, { codigos })).map((l) => [num(l.c), l.d]));

	// Necessidade por setor e produto, na unidade base
	const setores = new Map();
	for (const p of itens) {
		if (!p.produto) continue;
		const g = doGravado(p);
		const s = num(g && g.st) || num(setor);
		if (!s) continue;
		const fator = num(p.unidade && p.unidade.fq) || num(g && g.fq) || padroes.get(p.produto) || 1;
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

/** GET /pedidos_venda/situacao_cliente?cliente=&filial= — carteira e avisos do cliente escolhido no formulário. */
async function situacaoCliente(req, res) {
	try {
		if (!(await pode({ codigo: '017.05' }, req)) && !(await pode({ codigo: '017.06' }, req))) {
			return res.status(403).json({ message: 'Você não tem permissão para incluir nem alterar orçamentos (017.05 ou 017.06).' });
		}
		const cliente = num(helper.verificarDecodificarPk(req.query.cliente));
		if (!cliente) return res.status(422).json({ message: 'Informe o cliente.', erros: ['Informe o cliente.'] });
		const recusa = await carteira(req, cliente);
		// Cliente de outra carteira: só a recusa, sem a situação financeira dele
		if (recusa) return res.json({ permitido: false, message: recusa, avisos: [] });
		const avisos = await avisosBloqueio({ cab: { CLIENTE: cliente, FILIAL: num(req.query.filial), VENDEDOR: num(req.userId) } }, 'orcamento_inicio');
		res.json({ permitido: true, message: '', avisos });
	} catch (erro) {
		console.error('Situação do cliente no orçamento:', erro);
		res.status(500).json({ message: 'Não foi possível conferir a situação do cliente agora.' });
	}
}

module.exports = {
	PERM, nova, responder, textoLog, carteira, validade, vencido, estoque, semEstoque, bloqueioFinalizar, avisosBloqueio, situacaoCliente,
};
