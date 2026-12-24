const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const montagem = require('../../services/estoque/montagem');
const troca = require('../../services/vendas/criar_montagem');
const lote = require('./lote_montagem').interno;

/*
 * Necessidades de montagem > "Criar Montagem" (desktop VENDAS/NecProducao.pas; docs/necessidade_montagem/02_criar_montagem.md):
 * os itens marcados de um pedido viram os componentes de um produto montado, num lote novo em aberto. A troca no pedido é
 * feita quando o lote é finalizado (POST /lote_montagem/:id/efetivar).
 *
 *   GET  /necessidade_montagem/criar_montagem?itens=pedido:sequencia,...   confere os itens e sugere o último produto usado
 *   POST /necessidade_montagem/criar_montagem { itens, produto, quantidade, setor?, observacao? }   abre o lote
 *
 * Exige 335.01 e 063.02. Regras: itens do mesmo pedido, aprovado e de empresa liberada, com a quantidade inteira da linha,
 * nada faturado e fora de outro lote aberto.
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}, transaction = null) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const numero = (v) => Number(v) || 0;
const { ErroLote } = lote;

const CONSULTAR = '335.01';
const CAMINHO_335 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Montagem &gt; 335 - Necessidades de montagem &gt; Acessar (335.01)';

async function exigir(req, res) {
	if (!(await helper.verificarPermissao(CONSULTAR, req.userId))) {
		res.status(403).json({ message: `Você não tem permissão para consultar as necessidades de montagem.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_335}</small>`, permissao: CONSULTAR });
		return false;
	}
	return lote.exigir(req, res, lote.P.NOVO, 'criar montagens');
}

/** Itens "pedido:sequencia" (lista ou texto separado por vírgula). */
function lerItens(valor) {
	const lista = (Array.isArray(valor) ? valor : String(valor || '').split(',')).map((x) => String(x).trim()).filter(Boolean);
	return [...new Set(lista)].map((x) => {
		const m = /^(\d+):(\d+)$/.exec(x);
		if (!m) throw new ErroLote(422, 'Itens do pedido inválidos. Atualize a tela e marque de novo.');
		return { pedido: Number(m[1]), sequencia: Number(m[2]) };
	});
}

/** Confere os itens marcados. Devolve { cab, pedido, linhas }; com problema, 422 com a lista. */
async function conferir(req, itens, transaction = null) {
	if (!itens.length) throw new ErroLote(422, 'Marque os itens do pedido que formam o produto montado.');
	const pedidos = [...new Set(itens.map((i) => i.pedido))];
	if (pedidos.length > 1) {
		throw new ErroLote(422, 'Os itens marcados são de pedidos diferentes.', { problemas: [`Pedidos marcados: ${pedidos.join(', ')}. Marque só os itens de um pedido: o produto montado entra no lugar deles nesse pedido.`] });
	}
	const [pedido] = pedidos;
	const [cab] = await consultar(`SELECT O.TIPO, O.SITUACAO, O.FILIAL, O.SETOR, TRIM(IFNULL(c.NOME, '')) cliente_nome
		FROM ${PRI()}.cad_orca O LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = O.CLIENTE WHERE O.CODIGO = :pedido${transaction ? ' FOR UPDATE' : ''}`, { pedido }, transaction);
	if (!cab || (numero(cab.FILIAL) && !(await filiais.liberada(req, numero(cab.FILIAL))))) throw new ErroLote(404, `Pedido ${pedido} não encontrado.`);
	const motivo = troca.conferirPedido(cab, pedido);
	if (motivo) throw new ErroLote(409, motivo);

	const [todas, abertos, comuns] = await Promise.all([
		troca.lerLinhas(pedido, transaction),
		troca.lotesAbertosDoPedido(pedido, transaction),
		consultar(`SELECT pl.LOTE lote, pl.SEQUENCIA sequencia FROM ${PRI()}.pro_lote pl JOIN ${PRI()}.cad_lote l ON l.CODIGO = pl.LOTE
			WHERE l.SITUACAO = 'A' AND IFNULL(pl.CRIAR_MONTAGEM, 'N') <> 'S' AND pl.PEDIDO = :pedido AND pl.SEQUENCIA > 0 AND pl.PRODUZIDO < pl.QTDE`, { pedido }, transaction),
	]);
	const linhas = itens.map((i) => todas.find((l) => l.sequencia === i.sequencia)).filter(Boolean);
	const problemas = itens.filter((i) => !todas.some((l) => l.sequencia === i.sequencia)).map((i) => `Item ${i.sequencia}: não está mais no pedido.`);
	problemas.push(...troca.conferirLinhas(linhas));

	// Linhas já usadas por outra montagem aberta do pedido e itens que estão sendo montados num lote comum
	const usadas = new Map();
	for (const a of abertos) troca.casarLinhas(a.componentes, todas.filter((l) => !usadas.has(l.sequencia))).linhas.forEach((l) => usadas.set(l.sequencia, a.lote));
	comuns.forEach((l) => usadas.set(numero(l.sequencia), numero(l.lote)));
	const presas = linhas.filter((l) => usadas.has(l.sequencia));
	presas.forEach((l) => problemas.push(`Item ${l.sequencia} (${l.produto} - ${l.descricao}): já está no lote de montagem ${usadas.get(l.sequencia)}, em aberto.`));

	// A finalização encontra as linhas por produto e quantidade: linhas parecidas de outro valor impedem saber qual sai
	const livres = todas.filter((l) => !usadas.has(l.sequencia));
	if (!presas.length) problemas.push(...troca.casarLinhas(componentesDe(linhas), livres).problemas);
	if (problemas.length) throw new ErroLote(422, `Os itens marcados do pedido ${pedido} não podem formar um produto montado.`, { problemas });
	return { cab, pedido, linhas };
}

const componentesDe = (linhas) => linhas.map((l) => ({ subproduto: l.produto, quantidade: troca.quantidadeBase(l) }));

/** Último produto montado usado em "Criar Montagem" (primeiro o do próprio usuário), se continua ativo. */
async function ultimoProduto(req) {
	const [u] = await consultar(`SELECT pl.PRODUTO codigo FROM ${PRI()}.pro_lote pl JOIN ${PRI()}.cad_lote l ON l.CODIGO = pl.LOTE JOIN ${PUB()}.cad_prod p ON p.CODIGO = pl.PRODUTO
		WHERE pl.CRIAR_MONTAGEM = 'S' AND p.ATIVO <> 'N' ORDER BY (l.USUARIO = :usuario) DESC, pl.LOTE DESC LIMIT 1`, { usuario: numero(req.userId) });
	return u ? dadosProduto(numero(u.codigo)) : null;
}

async function dadosProduto(codigo) {
	const p = (await lote.lerProdutos([codigo])).get(codigo);
	return p ? { codigo: p.codigo, descricao: p.descricao, unidade: p.unidade, fracionavel: p.fracionavel, controla_lote: p.controla_lote } : null;
}

/** GET /necessidade_montagem/criar_montagem */
async function previa(req, res) {
	try {
		if (!(await exigir(req, res))) return;
		const { cab, pedido, linhas } = await conferir(req, lerItens(req.query.itens));
		res.json({
			pedido, cliente_nome: cab.cliente_nome, setor: numero(cab.SETOR), ultimo_produto: await ultimoProduto(req),
			itens: linhas.map((l) => ({ sequencia: l.sequencia, produto: l.produto, descricao: l.descricao, quantidade: numero(l.quantidade), unidade: l.unidade })),
		});
	} catch (e) {
		lote.responderErro(res, e, 'conferir os itens da montagem');
	}
}

/** POST /necessidade_montagem/criar_montagem */
async function criar(req, res) {
	try {
		if (!(await exigir(req, res))) return;
		const b = req.body || {};
		const itens = lerItens(b.itens);
		const { cab, pedido, linhas } = await conferir(req, itens);
		const composicao = componentesDe(linhas);
		// O lote aponta para o item de maior quantidade, como o desktop; a troca usa todos os componentes
		const maior = [...linhas].sort((x, y) => troca.quantidadeBase(y) - troca.quantidadeBase(x) || x.sequencia - y.sequencia)[0];
		const dados = await lote.prepararGravacao(req, {
			setor: numero(b.setor) || numero(cab.SETOR),
			produtos: [{ produto: numero(helper.verificarDecodificarPk(b.produto)), quantidade: b.quantidade, pedido, sequencia: maior.sequencia, observacao: b.observacao, composicao }],
		}, null, { criandoMontagem: true });
		const codigo = await db_principal.transaction(async (transaction) => {
			// De novo com o pedido travado: outra pessoa pode ter alterado o pedido ou aberto um lote com os mesmos itens
			await conferir(req, itens, transaction);
			const novo = await montagem.abrirLote({ setor: dados.setor, usuario: numero(req.userId), data: dados.data, hora: dados.hora }, { transaction, req });
			await lote.gravarFilhos(novo.codigo, dados, transaction);
			return novo.codigo;
		});
		await auditoria.registrar(req, {
			tabela: 'cad_lote', entidade: 'Lote de montagem', registroId: codigo, acao: 'I', rotulos: lote.ROTULOS, depois: lote.retrato(await lote.lerLote(req, codigo)),
			descricao: `lote de montagem ${codigo} incluído por "Criar Montagem" com os itens ${linhas.map((l) => l.sequencia).join(', ')} do pedido ${pedido}`,
		});
		res.status(201).json({
			message: `Lote de montagem ${codigo} aberto. O pedido ${pedido} só muda quando o lote for finalizado: ${linhas.length === 1 ? 'o item marcado sai' : `os ${linhas.length} itens marcados saem`} e o produto montado entra no lugar.`,
			codigo, pedido, avisos: dados.avisos,
		});
	} catch (e) {
		lote.responderErro(res, e, 'criar a montagem');
	}
}

module.exports = { previa, criar, _teste: { lerItens } };
