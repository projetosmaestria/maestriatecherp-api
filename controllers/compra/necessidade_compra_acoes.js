const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const fornecedorColaborador = require('../../utils/fornecedor_colaborador');
const unidades = require('../../services/estoque/unidades');
const movinterno = require('../../services/estoque/movinterno');
const nc = require('../../services/compras/necessidade_compra');
const necessidade = require('./necessidade_compra');
const movimentacao = require('./movimentacao_estoque');

/*
 * Ações em lote de Compras > Necessidade de compra, sobre os itens marcados (quantidade "Comprar" da grid, na unidade
 * de compra). Cada ação confere a permissão da tela de destino e grava pela rotina que já existe, numa transação, com
 * a observação de origem ("Gerada pela Necessidade de compra em dd/mm/aaaa por Fulano"; no orçamento, "Gerado"); a auditoria é a da rotina:
 *
 *   POST /necessidade_compra/conferir        documentos em andamento dos produtos (aviso, sem bloquear)
 *   POST /necessidade_compra/solicitacoes    uma solicitação aguardando por item (343.02; solicitacao_compra.criar)
 *   POST /necessidade_compra/cotacao         uma cotação em aberto (029.02; cotacao_compra.criar)
 *   POST /necessidade_compra/orcamentos      um orçamento em aberto por fornecedor, com o unitário zerado
 *                                            (027.02; orcamento_compra.inclusao, tudo numa transação)
 *   GET  /necessidade_compra/transferencia/proposta   falta no destino × sobra na origem (060.02)
 *   POST /necessidade_compra/transferencia   transferência entre setores em aberto (060.02 + 053.02; a mesma validação
 *                                            e o movinterno.gravar da tela de Transferências; efetuar continua lá)
 */

const { PERMISSAO, exigir, lerFiltros, calcularBase, hoje, numero, arred, consultar, PRINCIPAL, PUBLICO } = necessidade.interno;
const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? parseInt(v, 10) : 0);
const dataBr = (d) => String(d).slice(0, 10).split('-').reverse().join('/');
const esc = (e) => String(e).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const LIMITE_ITENS = 500;

function responderErros(res, erros, titulo) {
	return res.status(422).json({ message: `${titulo}:<ul class="text-left mb-0">${erros.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`, erros });
}

/** Observação de origem com a data e o nome do usuário. */
async function textoOrigem(req, { masculino = false } = {}) {
	const [u] = await consultar(`SELECT COALESCE(NULLIF(TRIM(APELIDO), ''), TRIM(NOME)) nome FROM ${PUBLICO()}.cad_vend WHERE CODIGO = :c`, { c: numero(req.userId) }).catch(() => []);
	return `${masculino ? 'Gerado' : 'Gerada'} pela Necessidade de compra em ${dataBr(hoje())} por ${(u && u.nome) || `usuário ${req.userId}`}`;
}

/** Itens do corpo: [{ produto, quantidade }] válidos, sem repetir o produto (a primeira linha vale). */
function lerItens(corpo) {
	const vistos = new Set();
	return (Array.isArray(corpo && corpo.itens) ? corpo.itens : []).map((i) => ({
		produto: inteiro(i && i.produto),
		quantidade: Math.round(numero(String((i && i.quantidade) ?? '').replace(',', '.')) * 1e7) / 1e7,
	})).filter((i) => i.produto && !vistos.has(i.produto) && vistos.add(i.produto));
}

/** Unidade de compra (padrão de entrada) e unidade base dos produtos. */
async function unidadesDe(produtos) {
	const mapa = await unidades.doProdutos(db_principal, produtos, { uso: 'entrada' });
	const saida = new Map();
	for (const [p, uns] of mapa) {
		const base = unidades.ordenar(uns, 'base')[0];
		saida.set(p, { compra: uns[0], base });
	}
	return saida;
}

/**
 * Executa o handler de outra tela com outro corpo (mesma requisição: usuário, permissões, empresa e auditoria) e
 * devolve o que ele respondeu, sem enviar ainda.
 */
function chamar(handler, req, corpo) {
	return new Promise((resolve, reject) => {
		const original = req.body;
		req.body = corpo;
		let status = 200;
		const res = {
			status(s) { status = s; return this; },
			json(dados) { req.body = original; resolve({ status, dados }); return this; },
			send(dados) { req.body = original; resolve({ status, dados }); return this; },
		};
		Promise.resolve(handler(req, res)).catch((e) => { req.body = original; reject(e); });
	});
}

/* ---------------------------------------------------------------- aviso de documentos em andamento */

/** POST /necessidade_compra/conferir — { produtos }: solicitações aguardando, cotações em aberto e pedidos a receber. */
async function conferir(req, res) {
	try {
		if (!(await exigir(req, res, 'consultar', 'consultar a necessidade de compra'))) return;
		const produtos = [...new Set((Array.isArray(req.body && req.body.produtos) ? req.body.produtos : []).map(inteiro).filter(Boolean))].slice(0, LIMITE_ITENS);
		if (!produtos.length) return res.json({ produtos: [] });
		const [cs, cc, cp] = await Promise.all([filiais.condicao(req, 's.FILIAL'), filiais.condicao(req, 'c.FILIAL'), filiais.condicao(req, 'CC.FILIAL')]);
		const [sol, cot, ped, nomes] = await Promise.all([
			consultar(`SELECT s.PRODUTO produto, s.CODIGO codigo FROM ${PRINCIPAL()}.solic_compra s WHERE s.SITUACAO = 'W' AND s.PRODUTO IN (:produtos)${cs} ORDER BY s.CODIGO`, { produtos }),
			consultar(`SELECT DISTINCT pc.PRODUTO produto, c.CODIGO codigo FROM ${PRINCIPAL()}.pro_cota pc JOIN ${PRINCIPAL()}.cad_cota c ON c.CODIGO = pc.COTACAO
				WHERE c.SITUACAO = 'EA' AND pc.PRODUTO IN (:produtos)${cc} ORDER BY c.CODIGO`, { produtos }),
			consultar(`SELECT DISTINCT PC.PRODUTO produto, CC.CODIGO codigo FROM ${PRINCIPAL()}.cad_comp CC JOIN ${PRINCIPAL()}.pro_comp PC ON PC.ORDEM = CC.CODIGO
				WHERE CC.SITUACAO IN ('AI', 'AP', 'FP') AND PC.APROVADO = 'A' AND PC.QUANTIDADE > PC.QTDE_MOV AND PC.PRODUTO IN (:produtos)${cp} ORDER BY CC.CODIGO`, { produtos }),
			consultar(`SELECT CODIGO produto, TRIM(DESCRICAO) descricao FROM ${PUBLICO()}.cad_prod WHERE CODIGO IN (:produtos)`, { produtos }),
		]);
		const mapa = new Map();
		const linha = (p) => { if (!mapa.has(p)) mapa.set(p, { produto: p, solicitacoes: [], cotacoes: [], pedidos: [] }); return mapa.get(p); };
		sol.forEach((l) => linha(l.produto).solicitacoes.push(numero(l.codigo)));
		cot.forEach((l) => linha(l.produto).cotacoes.push(numero(l.codigo)));
		ped.forEach((l) => linha(l.produto).pedidos.push(numero(l.codigo)));
		const descricao = new Map(nomes.map((n) => [numero(n.produto), n.descricao]));
		res.json({ produtos: [...mapa.values()].map((x) => ({ ...x, descricao: descricao.get(x.produto) || '' })) });
	} catch (erro) {
		console.error('Erro ao conferir os documentos em andamento:', erro);
		res.status(500).json({ message: 'Não foi possível conferir as solicitações, cotações e pedidos em andamento.' });
	}
}

/** GET /necessidade_compra/sugestao_fornecedores?produtos=1,2 — fornecedores do cadastro dos produtos. */
async function sugestaoFornecedores(req, res) {
	try {
		if (!(await exigir(req, res, 'consultar', 'consultar a necessidade de compra'))) return;
		const produtos = [...new Set(String(req.query.produtos || '').split(',').map(inteiro).filter(Boolean))].slice(0, LIMITE_ITENS);
		if (!produtos.length) return res.json({ data: [] });
		const visivel = await fornecedorColaborador.condicao(req, 'fp.FORNECEDOR');
		const linhas = await consultar(`SELECT fp.FORNECEDOR fornecedor, IF(f.NOME_FANTASIA REGEXP '[0-9A-Za-z]', TRIM(f.NOME_FANTASIA), TRIM(f.RAZAO_SOCIAL)) nome,
				TRIM(f.CIDADE) cidade, TRIM(f.ESTADO) uf, COUNT(DISTINCT fp.PRODUTO) produtos, GROUP_CONCAT(DISTINCT fp.PRODUTO) codigos,
				MAX(IF(fp.ULT_COMPRA > '1900-01-01', DATE_FORMAT(fp.ULT_COMPRA, '%Y-%m-%d'), NULL)) ult_compra
			FROM ${PRINCIPAL()}.for_prod fp JOIN ${PUBLICO()}.cad_forn f ON f.CODIGO = fp.FORNECEDOR
			WHERE fp.PRODUTO IN (:produtos) AND COALESCE(f.ATIVO, 'S') <> 'N'${visivel}
			GROUP BY fp.FORNECEDOR ORDER BY produtos DESC, ult_compra DESC LIMIT 30`, { produtos });
		res.json({ data: linhas.map((l) => ({ ...l, fornecedor: numero(l.fornecedor), produtos: numero(l.produtos), codigos: String(l.codigos || '').split(',').map(Number) })) });
	} catch (erro) {
		console.error('Erro ao sugerir fornecedores:', erro);
		res.status(500).json({ message: 'Não foi possível sugerir os fornecedores.' });
	}
}

/* ---------------------------------------------------------------- solicitações, cotação e orçamentos */

/** POST /necessidade_compra/solicitacoes — { filial, data_expec_receb, observacao, itens: [{ produto, quantidade }] }. */
async function solicitacoes(req, res) {
	try {
		if (!(await exigir(req, res, 'consultar', 'usar a necessidade de compra'))) return;
		if (!(await exigir(req, res, 'solicitacao', 'incluir solicitações de compra'))) return;
		const corpo = req.body || {};
		const itens = lerItens(corpo).filter((i) => i.quantidade > 0);
		if (!itens.length) return responderErros(res, ['Marque ao menos um produto com quantidade a comprar maior que zero.'], 'Revise as solicitações');
		// A solicitação guarda a quantidade na unidade base (fator 1), como o desktop
		const uns = await unidadesDe(itens.map((i) => i.produto));
		const origem = await textoOrigem(req);
		const observacao = [String(corpo.observacao || '').trim(), origem].filter(Boolean).join('. ').slice(0, 2000);
		const novo = {
			filial: inteiro(corpo.filial), solicitante: numero(req.userId),
			itens: itens.map((i) => {
				const u = uns.get(i.produto);
				const fator = u ? numero(u.compra.fator_qtde) || 1 : 1;
				return { tipo: 'P', produto: i.produto, quantidade: Math.round(i.quantidade * fator * 1e5) / 1e5, data_expec_receb: corpo.data_expec_receb || '', observacao };
			}),
		};
		const r = await chamar(require('./solicitacao_compra').criar, req, novo);
		res.status(r.status).json(r.dados);
	} catch (erro) {
		console.error('Erro ao gerar solicitações pela necessidade de compra:', erro);
		res.status(500).json({ message: 'Erro ao gerar as solicitações de compra. Nada foi gravado.' });
	}
}

/** POST /necessidade_compra/cotacao — { filial, setor, comprador, prazo_resposta, observacoes, fornecedores, itens }. */
async function cotacao(req, res) {
	try {
		if (!(await exigir(req, res, 'consultar', 'usar a necessidade de compra'))) return;
		if (!(await exigir(req, res, 'cotacao', 'incluir cotações de compra'))) return;
		const corpo = req.body || {};
		const itens = lerItens(corpo).filter((i) => i.quantidade > 0);
		if (!itens.length) return responderErros(res, ['Marque ao menos um produto com quantidade a comprar maior que zero.'], 'Revise a cotação');
		const origem = await textoOrigem(req);
		const novo = {
			filial: inteiro(corpo.filial), comprador: inteiro(corpo.comprador) || numero(req.userId), setor: inteiro(corpo.setor), centro_custo: 0,
			prazo_resposta: corpo.prazo_resposta, mensagem_fornecedor: String(corpo.mensagem_fornecedor || ''),
			observacoes: [String(corpo.observacoes || '').trim(), origem].filter(Boolean).join('. ').slice(0, 255),
			// Quantidade na unidade de compra (padrão de entrada), a mesma que a cotação mostra
			itens: itens.map((i) => ({ produto: i.produto, quantidade: i.quantidade })),
			servicos: [],
			fornecedores: (Array.isArray(corpo.fornecedores) ? corpo.fornecedores : []).map((f) => ({ fornecedor: inteiro(f && (f.fornecedor ?? f)) })).filter((f) => f.fornecedor),
		};
		const r = await chamar(require('./cotacao_compra').criar, req, novo);
		res.status(r.status).json(r.dados);
	} catch (erro) {
		console.error('Erro ao criar a cotação pela necessidade de compra:', erro);
		res.status(500).json({ message: 'Erro ao criar a cotação de compra. Nada foi gravado.' });
	}
}

/**
 * POST /necessidade_compra/orcamentos — { filial, setor, comprador, vincular_solicitacoes, grupos: [{ fornecedor, itens: [{ produto, quantidade }] }] }:
 * um orçamento em aberto (EA) por fornecedor, com o unitário zerado (decisão de 12/11/2026: o comprador negocia).
 * Tudo ou nada: com qualquer problema, nada é gravado (422 com a lista).
 */
async function orcamentos(req, res) {
	try {
		if (!(await exigir(req, res, 'consultar', 'usar a necessidade de compra'))) return;
		if (!(await exigir(req, res, 'orcamento', 'incluir orçamentos de compra'))) return;
		const orcamentoCompra = require('./orcamento_compra');
		const corpo = req.body || {};
		const grupos = (Array.isArray(corpo.grupos) ? corpo.grupos : []).map((g) => ({ fornecedor: inteiro(g && g.fornecedor), itens: lerItens(g).filter((i) => i.quantidade > 0) }));
		const problemas = [];
		if (!grupos.length || !grupos.some((g) => g.itens.length)) problemas.push('Marque ao menos um produto com quantidade a comprar maior que zero.');
		grupos.forEach((g, n) => { if (!g.fornecedor && g.itens.length) problemas.push(`Escolha o fornecedor do grupo ${n + 1} (${g.itens.length} ${g.itens.length === 1 ? 'produto' : 'produtos'}).`); });
		const repetidos = grupos.map((g) => g.fornecedor).filter((f, i, todos) => f && todos.indexOf(f) !== i);
		if (repetidos.length) problemas.push(`O fornecedor ${repetidos[0]} aparece em mais de um grupo: junte os produtos num grupo só.`);
		if (problemas.length) return responderErros(res, problemas, 'Não foi possível gerar os orçamentos');

		const produtos = [...new Set(grupos.flatMap((g) => g.itens.map((i) => i.produto)))];
		const uns = await unidadesDe(produtos);
		const origem = await textoOrigem(req, { masculino: true });
		const preparados = [];
		for (const g of grupos.filter((x) => x.itens.length)) {
			const novo = {
				filial: inteiro(corpo.filial), fornecedor: g.fornecedor, comprador: inteiro(corpo.comprador) || numero(req.userId), solicitante: 0,
				setor: inteiro(corpo.setor), centro_custo: 0, status: null, data_recebimento: '', contato: '', numero_pedido_fornecedor: '',
				observacoes: `${origem}. Preços a negociar com o fornecedor.`, tipo_frete: 'S', valor_frete: 0, outras_despesas: 0,
				forma_pagamento: 0, primeiro_pgto: 0, intervalo_pgto: 0, tipo_recebimento: 0, servicos: [], parcelas: [],
				// Unidade de compra (padrão de entrada), a mesma da quantidade da grid; unitário zerado
				itens: g.itens.map((i) => ({ produto: i.produto, item_unidade: (uns.get(i.produto) && uns.get(i.produto).compra.item) || undefined, quantidade: i.quantidade, unitario: 0, desconto: 0, complemento: '' })),
			};
			const preparado = await orcamentoCompra.inclusao.preparar(req, novo, { unitarioZero: true });
			const [f] = await consultar(`SELECT IF(NOME_FANTASIA REGEXP '[0-9A-Za-z]', TRIM(NOME_FANTASIA), TRIM(RAZAO_SOCIAL)) nome FROM ${PUBLICO()}.cad_forn WHERE CODIGO = :c`, { c: g.fornecedor });
			const nome = `${g.fornecedor} - ${(f && f.nome) || ''}`;
			problemas.push(...preparado.erros.map((e) => `${nome}: ${e}`));
			preparados.push({ g, preparado, nome });
		}
		if (problemas.length) return responderErros(res, problemas, 'Não foi possível gerar os orçamentos');

		const usuario = numero(req.userId);
		const gerados = [];
		// Com vincular_solicitacoes, as solicitações de compra aguardando dos produtos (mesma empresa, fora de cotação) ficam
		// ligadas ao orçamento gerado (vínculo direto, decisão 8 de 13/11/2026) e passam a "Em compra"
		const vincular = corpo.vincular_solicitacoes === true || corpo.vincular_solicitacoes === 'S';
		const vinculo = require('./solicitacao_compra_vinculo');
		const ligadas = [];
		await db_principal.transaction(async (transaction) => {
			for (const x of preparados) {
				const codigo = await orcamentoCompra.inclusao.gravar(x.preparado, usuario, transaction);
				gerados.push({ codigo, fornecedor: x.g.fornecedor, nome: x.nome, itens: x.g.itens.length, aprovado: x.preparado.param.aprovar_automatico, solicitacoes: [] });
				if (vincular) {
					const lista = await vinculo.vincularPelaNecessidade(req, { orcamento: codigo, filial: inteiro(corpo.filial), produtos: x.g.itens.map((i) => i.produto) }, transaction);
					gerados[gerados.length - 1].solicitacoes = lista.map((s) => s.codigo);
					ligadas.push({ codigo, lista });
				}
			}
		});
		for (const [n, x] of preparados.entries()) {
			await auditoria.registrar(req, { ...orcamentoCompra.inclusao.LOG, registroId: gerados[n].codigo, acao: 'I', depois: x.preparado.log, descricao: `orçamento ${gerados[n].codigo} gerado pela Necessidade de compra` });
		}
		for (const l of ligadas) {
			await vinculo.avisarEntrada(req, l.lista, { numero: l.codigo, pedido: false, descricao: `vinculada ao orçamento ${l.codigo} gerado pela Necessidade de compra` })
				.catch((e) => console.error('Solicitações vinculadas pela necessidade de compra:', e.message));
		}
		res.status(201).json({
			message: gerados.length === 1 ? `Orçamento de compra ${gerados[0].codigo} gerado (${gerados[0].nome}), com os preços zerados para negociar.` : `${gerados.length} orçamentos de compra gerados (${gerados.map((x) => x.codigo).join(', ')}), com os preços zerados para negociar.`,
			codigos: gerados.map((x) => x.codigo), orcamentos: gerados,
			solicitacoes_vinculadas: ligadas.reduce((t, l) => t + l.lista.length, 0),
		});
	} catch (erro) {
		console.error('Erro ao gerar orçamentos pela necessidade de compra:', erro);
		res.status(500).json({ message: 'Erro ao gerar os orçamentos de compra. Nada foi gravado.' });
	}
}

/* ---------------------------------------------------------------- transferência entre setores */

/** Setor liberado ao usuário (empresas liberadas e vinculados), com o nome; null se não é. */
async function setorLiberado(req, codigo) {
	const base = await movimentacao.comum.lerFiltros({}, req.userId);
	if (!codigo || !base.setores.includes(codigo)) return null;
	const [s] = await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, FILIAL filial, COALESCE(ATIVO, 'S') ativo FROM ${PRINCIPAL()}.setores WHERE CODIGO = :codigo`, { codigo });
	return s ? { codigo: numero(s.codigo), nome: s.nome, filial: numero(s.filial), ativo: s.ativo } : null;
}

/**
 * GET /necessidade_compra/transferencia/proposta?origem=&destino=&produtos=1,2 — para cada produto, a falta no destino
 * (a mesma conta da tela, só com o destino) e a sobra na origem (disponível − estoque alvo da própria origem), com a
 * quantidade proposta = menor das duas, na unidade base (inteira quando ela não é fracionável).
 */
async function propostaTransferencia(req, res) {
	try {
		if (!(await exigir(req, res, 'consultar', 'consultar a necessidade de compra'))) return;
		if (!(await exigir(req, res, 'transferir', 'transferir estoque pela necessidade de compra'))) return;
		const origem = await setorLiberado(req, inteiro(req.query.origem));
		const destino = await setorLiberado(req, inteiro(req.query.destino));
		const erros = [];
		if (!origem) erros.push('Escolha o setor de origem (um setor de empresa liberada para você).');
		if (!destino) erros.push('Escolha o setor de destino (um setor de empresa liberada para você).');
		if (origem && destino && origem.codigo === destino.codigo) erros.push('Os setores de origem e de destino devem ser diferentes.');
		const produtos = [...new Set(String(req.query.produtos || '').split(',').map(inteiro).filter(Boolean))].slice(0, LIMITE_ITENS);
		if (!produtos.length) erros.push('Marque ao menos um produto.');
		if (erros.length) return responderErros(res, erros, 'Revise a transferência');

		const f = { ...lerFiltros(req.query), texto: '', grupo: [], marca: [], tipo: null, fornecedor: 0, unidade: 'base' };
		const [noDestino, naOrigem] = await Promise.all([
			calcularBase(req, f, { produtos, setoresFixos: [destino] }),
			calcularBase(req, f, { produtos, setoresFixos: [origem] }),
		]);
		const origemPorProduto = new Map(naOrigem.linhas.map((x) => [numero(x.p.produto), x]));
		const uns = await unidadesDe(produtos);
		const itens = noDestino.linhas.map((x) => {
			const cod = numero(x.p.produto);
			const o = origemPorProduto.get(cod);
			const sobra = o ? Math.max(arred(o.r.disponivel.valor - o.r.alvo.valor), 0) : 0;
			const estoqueOrigem = o ? numero(o.componentes.estoque_geral) : 0;
			const u = uns.get(cod);
			const inteira = u && u.base.fracionavel === 'N';
			let quantidade = Math.min(x.r.falta, sobra, Math.max(estoqueOrigem, 0));
			quantidade = inteira ? Math.floor(quantidade + 1e-9) : arred(quantidade, 4);
			return {
				produto: cod, descricao: x.p.descricao, unidade: (u && u.base.sigla) || x.r.unidade_base, controla_lote: x.p.controla_lote === 'S' ? 'S' : 'N',
				falta_destino: x.r.falta, sobra_origem: sobra, estoque_origem: arred(estoqueOrigem), disponivel_origem: o ? o.r.disponivel.valor : 0,
				alvo_origem: o ? o.r.alvo.valor : 0, quantidade: Math.max(quantidade, 0),
			};
		});
		res.json({ origem, destino, itens, com_sobra: itens.filter((i) => i.quantidade > 0).length });
	} catch (erro) {
		console.error('Erro ao montar a proposta de transferência:', erro);
		res.status(500).json({ message: 'Não foi possível calcular a proposta de transferência.' });
	}
}

/**
 * POST /necessidade_compra/transferencia — { origem, destino, producao, itens: [{ produto, quantidade }] } (unidade base).
 * Grava a transferência EM ABERTO pela mesma validação da tela de Transferências (setores liberados e ativos, produto
 * ativo, casas e unidade, OP obrigatória sem a 053.12), sem os lotes: quem efetua escolhe os lotes da origem na tela de
 * Transferências (053.06 + 053.11; saldo insuficiente exige 053.07). O saldo da origem só avisa.
 */
async function transferencia(req, res) {
	const transf = require('./transferencia_setores');
	try {
		if (!(await exigir(req, res, 'consultar', 'usar a necessidade de compra'))) return;
		if (!(await exigir(req, res, 'transferir', 'transferir estoque pela necessidade de compra'))) return;
		if (!(await exigir(req, res, 'transferencia', 'incluir transferências entre setores'))) return;
		const corpo = req.body || {};
		const itens = lerItens(corpo).filter((i) => i.quantidade > 0);
		const uns = await unidadesDe(itens.map((i) => i.produto));
		const b = {
			origem: inteiro(corpo.origem), destino: inteiro(corpo.destino), producao: inteiro(corpo.producao), requerente: numero(req.userId),
			historico: await textoOrigem(req),
			itens: itens.map((i) => ({ produto: i.produto, quantidade: i.quantidade, unidade: (uns.get(i.produto) && uns.get(i.produto).base.sigla) || '' })),
		};
		// app = true: data de hoje, sem pedido e sem lotes (escolhidos ao efetuar na tela de Transferências)
		const { linhas, dados } = await transf.gravacao.prepararGravacao(req, b, 0, { app: true });
		const conf = await transf.gravacao.conferirSaldo(dados.origem, linhas, 0);
		const avisos = [...conf.insuficientes.map((t) => `Estoque insuficiente hoje na origem: ${t}`), ...conf.abaixoReservado];
		const comLote = linhas.filter((l) => l.controlaLote === 'S').map((l) => `${l.produto} - ${l.descricao}`);
		if (comLote.length) avisos.push(`Controla lote/série (escolha os lotes da origem em Transferências entre setores antes de efetuar): ${comLote.join(', ')}.`);
		const r = await db_principal.transaction((transaction) => movinterno.gravar(dados, { transaction, req, exigirLotes: false }));
		const depois = await transf.gravacao.retrato(req, r.codigo);
		await auditoria.registrar(req, { tabela: 'movinterno', entidade: 'Transferência entre setores', registroId: r.codigo, acao: 'I', rotulos: transf.gravacao.ROTULOS(), depois, descricao: `transferência ${r.codigo} gerada pela Necessidade de compra` });
		res.status(201).json({ message: `Transferência ${r.codigo} gravada em aberto. Efetue-a em Compras > Estoque > Transferências entre setores.`, codigo: r.codigo, avisos: [...avisos, ...(r.avisos || [])] });
	} catch (e) {
		transf.gravacao.responderErro(res, e, 'gravar a transferência');
	}
}

module.exports = { conferir, sugestaoFornecedores, solicitacoes, cotacao, orcamentos, propostaTransferencia, transferencia, PERMISSAO, nc };
