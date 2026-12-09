const banco = require('./banco');

/*
 * Rotina única do "local do produto" no setor de estoque (principal.prod_setor.LOCAL_PRODUTO, varchar 200) e da escolha
 * do endereço de um produto num setor de estoque. Decisões 11 e 13 de docs/enderecamento/decisoes.md.
 *
 * Endereço do produto no setor (escolher / enderecosNoSetor): entre os endereços ATIVOS do produto cuja área é do setor
 * de estoque (e, quando informada, da empresa), vale o marcado como principal; sem principal, o primeiro pelo nome em
 * ordem natural (A1-2 antes de A1-10), a mesma ordem da lista de separação. Usado pela separação do aplicativo
 * (services/vendas/movimento_pro_orca.js) e pelo LOCAL_PRODUTO abaixo.
 *
 * LOCAL_PRODUTO (atualizarPeloEndereco): recebe o nome do endereço escolhido (até 200 caracteres). Produto SEM endereço
 * ativo no setor mantém o texto que está gravado (o que o usuário digitou no desktop, 009.42 "Altera Local do Produto",
 * _Shared/CadLocalProduto.pas), com uma exceção: quando quem chama informa o endereço que deixou de valer (`saiu`:
 * produto retirado, endereço inativado) e o texto gravado é exatamente o nome dele (sem espaços nas pontas, sem
 * diferenciar maiúsculas), o local fica vazio (''), com histórico — o endereço não existe mais para o produto ali. Linha que não existe no setor é criada zerada, com a unidade de entrada, como o desktop
 * (não mexe em saldo). Toda troca de texto grava prod_setor_historico como o desktop: SETOR_ID, PRODUTO_ID,
 * VENDEDOR_ID (usuário), LOCAL_ANTERIOR, LOCAL_ATUAL, DATA_ALTERACAO e HORA_ALTERACAO (data e hora locais), só quando o
 * texto muda (comparação sem espaços nas pontas, como o desktop).
 *
 * gravar(): o mesmo, com um texto informado (rota /prod_setor). Todas as funções recebem a transação de quem chama.
 *
 * Recálculo geral (scripts/recalcular_local_produto.js): setoresComEndereco() + planejarSetor() (só leitura: o que
 * mudaria) e recalcularSetor() (grava numa transação por setor). No recálculo não há `saiu`: sem endereço ativo, mantém.
 */

const LIMITE = 200;
const PRI = () => banco.PRI();
const PUB = () => banco.PUB();

const texto = (v) => String(v === null || v === undefined ? '' : v).trim();
/** Texto do local como vai para o banco: sem espaços nas pontas e no máximo 200 caracteres. */
const limitar = (v) => texto(v).slice(0, LIMITE).trim();
/** Ordem natural do nome do endereço (A1-2 < A1-10), sem diferenciar maiúsculas. */
const compararNomes = (a, b) => texto(a).localeCompare(texto(b), undefined, { numeric: true, sensitivity: 'base' });
const mesmoNome = (a, b) => texto(a).toLowerCase() === texto(b).toLowerCase();
const codigos = (lista) => [...new Set((lista || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];

function agora() {
	const d = new Date();
	const p = (n) => String(n).padStart(2, '0');
	return { data: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, hora: `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}` };
}

/** Endereço escolhido numa lista de endereços ativos do produto: o principal; sem principal, o primeiro pelo nome. */
function escolher(lista) {
	if (!lista || !lista.length) return null;
	const ordenada = [...lista].sort((a, b) => ((b.principal === 'S') - (a.principal === 'S')) || compararNomes(a.nome, b.nome) || (Number(a.codigo) - Number(b.codigo)));
	return ordenada[0];
}

/**
 * Endereço de cada produto no setor de estoque (e na empresa, se informada): Map produto → { codigo, nome, principal,
 * quantidade, enderecos } (quantidade = endereços ativos do produto ali; enderecos = todos eles, o escolhido primeiro e
 * os demais pelo nome, com área, setor de endereçamento, mínimo e máximo). Sem setor e sem empresa devolve vazio.
 */
async function enderecosNoSetor({ setor, filial, produtos }, transaction) {
	const lista = codigos(produtos);
	const s = Number(setor) || 0;
	const f = Number(filial) || 0;
	const mapa = new Map();
	if (!lista.length || (!(s > 0) && !(f > 0))) return mapa;
	const where = ['v.produto_id IN (:produtos)', 'e.ativo = 1'];
	if (s > 0) where.push('a.setor_id = :setor');
	if (f > 0) where.push('e.id_filial = :filial');
	const linhas = await banco.consultar(`SELECT v.produto_id, v.principal, v.qtd_minima, v.qtd_maxima, e.codigo, e.nome,
		a.descricao area_descricao, st.descricao setor_descricao
		FROM ${PRI()}.vinculo_prod_enderecamento v
		JOIN ${PRI()}.enderecamento e ON e.codigo = v.enderecamento_id
		LEFT JOIN ${PRI()}.enderecamento_setor st ON st.codigo = e.id_setor
		JOIN ${PRI()}.enderecamento_area a ON a.codigo = e.id_area
		WHERE ${where.join(' AND ')}`, { produtos: lista, setor: s, filial: f }, transaction);
	const porProduto = new Map();
	for (const l of linhas) {
		const p = Number(l.produto_id);
		if (!porProduto.has(p)) porProduto.set(p, []);
		porProduto.get(p).push({
			codigo: Number(l.codigo), nome: texto(l.nome), principal: l.principal === 'S' ? 'S' : 'N',
			area_descricao: texto(l.area_descricao), setor_descricao: texto(l.setor_descricao),
			qtd_minima: Number(l.qtd_minima) || 0, qtd_maxima: Number(l.qtd_maxima) || 0,
		});
	}
	for (const [p, enderecos] of porProduto) {
		const escolhido = escolher(enderecos);
		const demais = enderecos.filter((e) => e !== escolhido).sort((a, b) => compararNomes(a.nome, b.nome) || (a.codigo - b.codigo));
		mapa.set(p, { codigo: escolhido.codigo, nome: escolhido.nome, principal: escolhido.principal, quantidade: enderecos.length, enderecos: [escolhido, ...demais] });
	}
	return mapa;
}

/** Grava uma linha de prod_setor_historico (formato do desktop). */
async function historico({ setor, produto, usuario, anterior, atual }, transaction) {
	const { data, hora } = agora();
	await banco.inserir(`INSERT INTO ${PRI()}.prod_setor_historico (SETOR_ID, PRODUTO_ID, VENDEDOR_ID, LOCAL_ANTERIOR, LOCAL_ATUAL, DATA_ALTERACAO, HORA_ALTERACAO)
		VALUES (:setor, :produto, :usuario, :anterior, :atual, :data, :hora)`,
	{ setor: Number(setor), produto: Number(produto), usuario: Number(usuario) || 0, anterior: limitar(anterior), atual: limitar(atual), data, hora }, transaction);
}

/**
 * Grava o local do produto no setor com o histórico. { produto, setor, local, usuario, linha? (CODIGO de uma linha só),
 * criarLinha? (cria a linha zerada quando o produto não está no setor) }.
 * Devolve { alterado, anterior, atual }.
 */
async function gravar({ produto, setor, local, usuario, linha, criarLinha = false }, { transaction } = {}) {
	const atual = limitar(local);
	const filtro = linha ? 'CODIGO = :linha' : 'SETOR = :setor AND PRODUTO = :produto';
	const linhas = await banco.consultar(`SELECT CODIGO, SETOR, PRODUTO, LOCAL_PRODUTO FROM ${PRI()}.prod_setor WHERE ${filtro}
		ORDER BY LIG_COD_REFERENCIA, CODIGO FOR UPDATE`, { linha, setor, produto }, transaction);
	let anterior = '';
	if (!linhas.length) {
		if (linha || !criarLinha || !atual) return { alterado: false, anterior, atual: anterior };
		// Como o desktop: linha nova zerada, com a unidade de entrada (saldo não muda); setor inexistente não cria nada
		const [ent] = await banco.consultar(`SELECT CODIGO, FATOR_QTDE FROM ${PUB()}.unid_prod WHERE PRODUTO = :produto AND PADR_ENT = 'S' ORDER BY ITEM LIMIT 1`, { produto }, transaction);
		await banco.executar(`INSERT INTO ${PRI()}.prod_setor (SETOR, PRODUTO, LIG_COD_REFERENCIA, ESTOQUE, LOCAL_PRODUTO, ID_UNID_PROD, FATOR_QTDE)
			SELECT s.CODIGO, :produto, 0, 0, :local, :unid, :fator FROM ${PRI()}.setores s WHERE s.CODIGO = :setor
			ON DUPLICATE KEY UPDATE LOCAL_PRODUTO = VALUES(LOCAL_PRODUTO)`,
		{ setor, produto, local: atual, unid: ent ? ent.CODIGO : null, fator: ent && Number(ent.FATOR_QTDE) > 0 ? Number(ent.FATOR_QTDE) : 1 }, transaction);
	} else {
		anterior = texto(linhas[0].LOCAL_PRODUTO);
		if (linhas.every((l) => texto(l.LOCAL_PRODUTO) === atual)) return { alterado: false, anterior, atual };
		await banco.executar(`UPDATE ${PRI()}.prod_setor SET LOCAL_PRODUTO = :local WHERE ${filtro}`, { local: atual, linha, setor, produto }, transaction);
		setor = Number(linhas[0].SETOR);
		produto = Number(linhas[0].PRODUTO);
	}
	if (anterior !== atual) await historico({ setor, produto, usuario, anterior, atual }, transaction);
	return { alterado: true, anterior, atual };
}

/**
 * Recalcula o LOCAL_PRODUTO dos produtos no setor de estoque pelo endereço escolhido (principal; sem principal, o
 * primeiro pelo nome). Produto sem endereço ativo no setor mantém o texto gravado, salvo quando o texto é o nome de um
 * endereço de `saiu` (nome ou lista de nomes do endereço que deixou de valer): aí o local fica vazio.
 * Devolve [{ produto, setor, endereco, alterado, mantido, limpo }].
 */
async function atualizarPeloEndereco({ setor, produtos, usuario, saiu }, { transaction } = {}) {
	const s = Number(setor) || 0;
	const lista = codigos(produtos);
	if (!(s > 0) || !lista.length) return [];
	const escolhidos = await enderecosNoSetor({ setor: s, produtos: lista }, transaction);
	const resultado = [];
	for (const produto of lista) {
		const e = escolhidos.get(produto);
		if (!e) {
			const nomes = (Array.isArray(saiu) ? saiu : [saiu]).map(texto).filter(Boolean);
			let limpo = false;
			if (nomes.length) {
				const linhas = await banco.consultar(`SELECT LOCAL_PRODUTO FROM ${PRI()}.prod_setor WHERE SETOR = :setor AND PRODUTO = :produto ORDER BY LIG_COD_REFERENCIA, CODIGO`, { setor: s, produto }, transaction);
				if (linhas.length && nomes.some((n) => mesmoNome(linhas[0].LOCAL_PRODUTO, n))) {
					limpo = (await gravar({ produto, setor: s, local: '', usuario }, { transaction })).alterado;
				}
			}
			resultado.push({ produto, setor: s, endereco: null, alterado: limpo, mantido: !limpo, limpo });
			continue;
		}
		const r = await gravar({ produto, setor: s, local: e.nome, usuario, criarLinha: true }, { transaction });
		resultado.push({ produto, setor: s, endereco: e.codigo, alterado: r.alterado, mantido: false });
	}
	return resultado;
}

/** Setores de estoque que têm áreas de endereçamento (para o recálculo geral). */
async function setoresComEndereco() {
	const linhas = await banco.consultar(`SELECT DISTINCT a.setor_id setor FROM ${PRI()}.enderecamento_area a
		JOIN ${PRI()}.setores s ON s.CODIGO = a.setor_id WHERE a.setor_id > 0 ORDER BY a.setor_id`);
	return linhas.map((l) => Number(l.setor));
}

/** Produtos com endereço ativo no setor de estoque. */
async function produtosComEndereco(setor, transaction) {
	const linhas = await banco.consultar(`SELECT DISTINCT v.produto_id produto FROM ${PRI()}.vinculo_prod_enderecamento v
		JOIN ${PRI()}.enderecamento e ON e.codigo = v.enderecamento_id JOIN ${PRI()}.enderecamento_area a ON a.codigo = e.id_area
		WHERE a.setor_id = :setor AND e.ativo = 1 AND v.produto_id > 0 ORDER BY v.produto_id`, { setor }, transaction);
	return linhas.map((l) => Number(l.produto));
}

/**
 * Só leitura: o que o recálculo mudaria no setor. { setor, produtos (com endereço ativo), mudancas: [{ produto,
 * antes, depois, criaLinha }] } — produto sem endereço ativo no setor não entra (mantém o texto).
 */
async function planejarSetor(setor, transaction) {
	const s = Number(setor);
	const produtos = await produtosComEndereco(s, transaction);
	const mudancas = [];
	if (!produtos.length) return { setor: s, produtos: 0, mudancas };
	const escolhidos = await enderecosNoSetor({ setor: s, produtos }, transaction);
	const atuais = new Map();
	for (const l of await banco.consultar(`SELECT PRODUTO, LOCAL_PRODUTO FROM ${PRI()}.prod_setor WHERE SETOR = :setor AND PRODUTO IN (:produtos)
		ORDER BY LIG_COD_REFERENCIA, CODIGO`, { setor: s, produtos }, transaction)) {
		const p = Number(l.PRODUTO);
		if (!atuais.has(p)) atuais.set(p, []);
		atuais.get(p).push(texto(l.LOCAL_PRODUTO));
	}
	for (const produto of produtos) {
		const e = escolhidos.get(produto);
		if (!e) continue;
		const depois = limitar(e.nome);
		const linhas = atuais.get(produto);
		if (!linhas) mudancas.push({ produto, antes: null, depois, criaLinha: true });
		else if (linhas.some((t) => t !== depois)) mudancas.push({ produto, antes: linhas[0], depois, criaLinha: false });
	}
	return { setor: s, produtos: produtos.length, mudancas };
}

/** Grava o recálculo do setor numa transação (rotina de sempre, com histórico). Devolve { setor, produtos, alterados }. */
async function recalcularSetor(setor, { usuario } = {}) {
	const s = Number(setor);
	return banco.transacao(async (t) => {
		const produtos = await produtosComEndereco(s, t);
		const r = await atualizarPeloEndereco({ setor: s, produtos, usuario }, { transaction: t });
		return { setor: s, produtos: produtos.length, alterados: r.filter((x) => x.alterado).length };
	});
}

module.exports = {
	LIMITE, limitar, compararNomes, escolher, enderecosNoSetor, gravar, historico, atualizarPeloEndereco,
	setoresComEndereco, produtosComEndereco, planejarSetor, recalcularSetor,
};
