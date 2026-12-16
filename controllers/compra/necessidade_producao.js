const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const modulosCliente = require('../../utils/modulos_cliente');
const { chamar } = require('../../utils/chamar_handler');
const servico = require('../../services/compras/necessidade_producao');
const fornecedoresSugeridos = require('../../services/compras/fornecedores_sugeridos');
const movimentacao = require('./movimentacao_estoque');
const planilha = require('./planilha_estoque');

/*
 * Compra e Estoque > Compras > Necessidade para produção (desktop _Shared/u_necessidadecompra.pas, "Necessidade de
 * Compra para Produção", visível só com o módulo PPCP e sem conferir permissão). Aqui vale o módulo PPCP contratado e a
 * permissão da Necessidade de compra (060.01); gerar a cotação pede também a 029.02 e os custos a 009.11. O cálculo fica
 * em services/compras/necessidade_producao.js; decisões em docs/necessidade_producao/01_levantamento.md.
 *
 *   GET  /necessidade_producao               cálculo: setor, produtos (codigo:quantidade,... na unidade base), descontar (S/N)
 *   GET  /necessidade_producao/opcoes        setores liberados, casas, permissões e limites
 *   GET  /necessidade_producao/fornecedores  fornecedores sugeridos para os produtos (produtos=1,2)
 *   POST /necessidade_producao/cotacao       cotação em aberto com as matérias-primas marcadas: { setor, prazo_resposta,
 *                                            mensagem_fornecedor, observacoes, fornecedores, itens: [{ produto, quantidade }] }
 *                                            (quantidade na unidade base; vai para a cotação no padrão de entrada, pelo
 *                                            POST /cotacoes_compra, com a validação, a gravação e a auditoria de lá)
 */

const PUBLICO = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const numero = (v) => Number(v) || 0;
const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? parseInt(v, 10) : 0);
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const LIMITE_PRODUTOS = 100;
const QUANTIDADE_MAXIMA = 99999999;

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Compra';
const PERMISSAO = {
	consultar: { codigo: '060.01', nome: 'Acessar', item: '060 - Necessidade de compra' },
	cotacao: { codigo: '029.02', nome: 'Novo', item: '029 - Cotação' },
};
const PERMISSAO_CUSTOS = '009.11';

async function exigir(req, res, chave, acao) {
	if (await helper.verificarPermissao(PERMISSAO[chave].codigo, req.userId)) return true;
	const p = PERMISSAO[chave];
	res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${p.item} &gt; Marcar ${p.nome} (${p.codigo})</small>`,
		permissao: p.codigo,
	});
	return false;
}

/** Módulo PPCP contratado (como o desktop, que só mostra o item com ele). */
async function exigirModulo(res) {
	if (await modulosCliente.ativo('ppcp')) return true;
	res.status(403).json({ message: 'A necessidade de compra para produção faz parte do módulo PPCP, que não está liberado para esta empresa.', modulo: 'ppcp' });
	return false;
}

async function exigirAcesso(req, res, acao = 'calcular a necessidade de compra para produção') {
	return (await exigirModulo(res)) && exigir(req, res, 'consultar', acao);
}

/** "3001:10,3002:2.5" → [{ produto, quantidade }] (repetidos somados) e os erros de leitura. */
function lerProdutos(texto) {
	const erros = [];
	const mapa = new Map();
	for (const parte of String(texto || '').split(',').map((p) => p.trim()).filter(Boolean)) {
		const [cod, qtd] = parte.split(':');
		const produto = inteiro(cod);
		const quantidade = Number(String(qtd ?? '').replace(',', '.'));
		if (!produto) { erros.push(`Produto inválido: "${parte}".`); continue; }
		if (!Number.isFinite(quantidade) || quantidade <= 0 || quantidade > QUANTIDADE_MAXIMA) { erros.push(`A quantidade a produzir do produto ${produto} deve ser maior que zero.`); continue; }
		mapa.set(produto, (mapa.get(produto) || 0) + quantidade);
	}
	if (mapa.size > LIMITE_PRODUTOS) erros.push(`Informe até ${LIMITE_PRODUTOS} produtos a produzir.`);
	return { produtos: [...mapa].map(([produto, quantidade]) => ({ produto, quantidade })), erros };
}

/** Filtros do cálculo. */
function lerFiltros(q = {}) {
	const { produtos, erros } = lerProdutos(q.produtos);
	return { setor: inteiro(q.setor), descontar: String(q.descontar ?? 'S').toUpperCase() !== 'N', produtos, erros };
}

const responderErros = (res, erros, titulo = 'Revise a necessidade para produção') => res.status(422)
	.json({ message: `${titulo}:<ul class="text-left mb-0">${erros.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`, erros });

/** Setor liberado ao usuário (ou null). */
async function setorLiberado(req, codigo) {
	if (!codigo) return null;
	return (await planilha.setoresLiberados(req, 0)).find((s) => s.codigo === codigo) || null;
}

/** Linha de saída de um componente, com cadastro, unidade de compra e custo. */
function montarItem(item, cad, nomes, verCustos) {
	const c = cad.get(item.produto) || {};
	const compra = c.compra && Math.abs(c.compra.fator - 1) > 1e-7 && item.tipo === 'materia_prima'
		? { sigla: c.compra.sigla, fator: c.compra.fator, quantidade: servico.paraUnidadeDeCompra(item.quantidade, c.compra.fator) }
		: null;
	return {
		...item,
		descricao: c.descricao || `Produto ${item.produto} (sem cadastro)`,
		identificacao_1: c.identificacao_1 || '',
		ativo: c.ativo !== false,
		unidade: c.unidade || '',
		compra,
		ult_custo: verCustos ? c.ult_custo || 0 : null,
		custo_total: verCustos && item.tipo === 'materia_prima' ? Math.round(item.quantidade * (c.ult_custo || 0) * 100) / 100 : null,
		origens: item.origens.map((o) => ({ ...o, descricao: nomes.get(o.produto) || '' })),
	};
}

/** Cálculo completo (sem conferir permissão: quem chama confere). */
async function calcular(f, { verCustos = false } = {}) {
	const { composicao, excedeu } = await servico.carregarComposicao(f.produtos.map((p) => p.produto));
	const todos = [...new Set([...f.produtos.map((p) => p.produto), ...composicao.keys(), ...[...composicao.values()].flat().map((c) => c.subproduto)])];
	let estoque = null;
	if (f.descontar) {
		const formula = await movimentacao.estoqueReal.lerFormula();
		const pos = await movimentacao.estoqueReal.calcularPosicao({ setores: [f.setor], produto: null, produtos: todos }, formula, { somenteFormula: true });
		estoque = new Map([...pos].map(([p, l]) => [p, l.estoque_real]));
	}
	const r = servico.explodir({ entradas: f.produtos, composicao, estoque, descontar: f.descontar });
	const cad = await servico.cadastro(todos);
	const nomes = new Map([...cad].map(([p, c]) => [p, c.descricao]));
	const itens = r.itens.map((i) => montarItem(i, cad, nomes, verCustos));
	const porDescricao = (a, b) => a.descricao.localeCompare(b.descricao, 'pt-BR') || a.produto - b.produto;
	const subprodutos = itens.filter((i) => i.tipo === 'subproduto').sort((a, b) => a.nivel - b.nivel || porDescricao(a, b));
	const materiasPrimas = itens.filter((i) => i.tipo === 'materia_prima').sort(porDescricao);

	const avisos = [];
	for (const p of r.produtos) if (!p.composto) avisos.push(`O produto ${p.produto} - ${nomes.get(p.produto) || ''} não tem engenharia (composição): não há o que explodir.`);
	for (const c of r.ciclos) avisos.push(`A engenharia de ${c.produto} - ${nomes.get(c.produto) || ''} usa ${c.subproduto} - ${nomes.get(c.subproduto) || ''}, que já está acima dele na árvore: essa ligação foi ignorada (ciclo na engenharia).`);
	if (excedeu) avisos.push(`A árvore passou de ${servico.LIMITE_PRODUTOS.toLocaleString('pt-BR')} produtos diferentes: o cálculo foi interrompido e pode estar incompleto.`);
	const inativos = materiasPrimas.filter((i) => !i.ativo && i.quantidade > 0).length;
	if (inativos) avisos.push(`${inativos} matéria(s)-prima(s) a comprar estão inativas no cadastro.`);

	const comprar = materiasPrimas.filter((i) => i.quantidade > 0);
	return {
		produtos: r.produtos.map((p) => {
			const c = cad.get(p.produto) || {};
			return { ...p, descricao: c.descricao || `Produto ${p.produto} (sem cadastro)`, identificacao_1: c.identificacao_1 || '', unidade: c.unidade || '', ativo: c.ativo !== false };
		}),
		subprodutos,
		materias_primas: materiasPrimas,
		totais: {
			subprodutos: subprodutos.length,
			produzir: subprodutos.filter((i) => i.quantidade > 0).length,
			materias_primas: materiasPrimas.length,
			comprar: comprar.length,
			custo_total: verCustos ? Math.round(comprar.reduce((s, i) => s + i.custo_total, 0) * 100) / 100 : null,
		},
		avisos,
	};
}

/** GET /necessidade_producao */
async function index(req, res) {
	try {
		if (!(await exigirAcesso(req, res))) return;
		const f = lerFiltros(req.query);
		const erros = [...f.erros];
		if (!f.produtos.length && !erros.length) erros.push('Informe ao menos um produto a produzir com a quantidade.');
		if (!f.setor) erros.push('Escolha o setor de estoque.');
		if (erros.length) return responderErros(res, erros);
		const setor = await setorLiberado(req, f.setor);
		if (!setor) return res.status(403).json({ message: 'Você não tem permissão para acessar o setor escolhido.' });
		const verCustos = await helper.verificarPermissao(PERMISSAO_CUSTOS, req.userId);
		const resultado = await calcular(f, { verCustos });
		res.json({ ...resultado, contexto: { setor, descontar: f.descontar, ver_custos: verCustos } });
	} catch (erro) {
		console.error('Erro ao calcular a necessidade de compra para produção:', erro);
		res.status(500).json({ message: 'Não foi possível calcular a necessidade de compra para produção agora. Tente novamente.' });
	}
}

/** GET /necessidade_producao/opcoes */
async function opcoes(req, res) {
	try {
		if (!(await exigirAcesso(req, res, 'usar a necessidade de compra para produção'))) return;
		const [setores, casas, verCustos, podeCotacao] = await Promise.all([
			planilha.setoresLiberados(req, 0),
			planilha.casasDecimais(0),
			helper.verificarPermissao(PERMISSAO_CUSTOS, req.userId),
			helper.verificarPermissao(PERMISSAO.cotacao.codigo, req.userId),
		]);
		res.json({
			setores: setores.filter((s) => s.ativo),
			casas,
			ver_custos: verCustos,
			pode_cotacao: podeCotacao,
			tipos: servico.TIPOS,
			limites: { produtos: LIMITE_PRODUTOS },
		});
	} catch (erro) {
		console.error('Erro ao carregar as opções da necessidade para produção:', erro);
		res.status(500).json({ message: 'Não foi possível carregar as opções da tela.' });
	}
}

/** GET /necessidade_producao/fornecedores?produtos=1,2 */
async function fornecedores(req, res) {
	try {
		if (!(await exigirAcesso(req, res))) return;
		const produtos = [...new Set(String(req.query.produtos || '').split(',').map(inteiro).filter(Boolean))].slice(0, 500);
		res.json({ data: await fornecedoresSugeridos.sugerir(req, produtos) });
	} catch (erro) {
		console.error('Erro ao sugerir fornecedores (necessidade para produção):', erro);
		res.status(500).json({ message: 'Não foi possível sugerir os fornecedores.' });
	}
}

/** Observação de origem com a data e o nome do usuário. */
async function textoOrigem(req) {
	const [u] = await consultar(`SELECT COALESCE(NULLIF(TRIM(APELIDO), ''), TRIM(NOME)) nome FROM ${PUBLICO()}.cad_vend WHERE CODIGO = :c`, { c: numero(req.userId) }).catch(() => []);
	const hoje = new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
	return `Gerada pela Necessidade de compra para produção em ${hoje} por ${(u && u.nome) || `usuário ${req.userId}`}`;
}

/** POST /necessidade_producao/cotacao */
async function cotacao(req, res) {
	try {
		if (!(await exigirAcesso(req, res, 'usar a necessidade de compra para produção'))) return;
		if (!(await exigir(req, res, 'cotacao', 'incluir cotações de compra'))) return;
		const corpo = req.body || {};
		const vistos = new Set();
		const itens = (Array.isArray(corpo.itens) ? corpo.itens : [])
			.map((i) => ({ produto: inteiro(i && i.produto), quantidade: Number(String((i && i.quantidade) ?? '').replace(',', '.')) }))
			.filter((i) => i.produto && Number.isFinite(i.quantidade) && i.quantidade > 0 && !vistos.has(i.produto) && vistos.add(i.produto));
		if (!itens.length) return responderErros(res, ['Marque ao menos uma matéria-prima com quantidade a comprar maior que zero.'], 'Revise a cotação');
		const setor = await setorLiberado(req, inteiro(corpo.setor));
		if (!setor) return responderErros(res, ['Escolha um setor de estoque liberado para você.'], 'Revise a cotação');

		// A cotação mostra e grava no padrão de entrada (unidade de compra): converte da unidade base
		const cad = await servico.cadastro(itens.map((i) => i.produto));
		const origem = await textoOrigem(req);
		const novo = {
			filial: setor.filial, comprador: numero(req.userId), setor: setor.codigo, centro_custo: 0,
			prazo_resposta: corpo.prazo_resposta, mensagem_fornecedor: String(corpo.mensagem_fornecedor || ''),
			observacoes: [String(corpo.observacoes || '').trim(), origem].filter(Boolean).join('. ').slice(0, 255),
			itens: itens.map((i) => {
				const c = cad.get(i.produto);
				return { produto: i.produto, quantidade: servico.paraUnidadeDeCompra(i.quantidade, c && c.compra ? c.compra.fator : 1) };
			}),
			servicos: [],
			fornecedores: (Array.isArray(corpo.fornecedores) ? corpo.fornecedores : []).map((f) => ({ fornecedor: inteiro(f && (f.fornecedor ?? f)) })).filter((f) => f.fornecedor),
		};
		const r = await chamar(require('./cotacao_compra').criar, req, novo);
		res.status(r.status).json(r.dados);
	} catch (erro) {
		console.error('Erro ao criar a cotação pela necessidade para produção:', erro);
		res.status(500).json({ message: 'Erro ao criar a cotação de compra. Nada foi gravado.' });
	}
}

module.exports = { index, opcoes, fornecedores, cotacao, calcular, lerFiltros, lerProdutos, PERMISSAO, PERMISSAO_CUSTOS, LIMITE_PRODUTOS };
