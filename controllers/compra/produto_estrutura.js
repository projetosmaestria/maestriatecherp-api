const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const servicoPrecos = require('../../services/precos');
const { PRINCIPAL } = require('../../utils/usos');
const extensoes = require('../../utils/extensoes_produto');

/*
 * Estrutura (composição) do produto: subprodutos em com_prod, como Engenharia > Estrutura do cadastro de produtos do
 * SAX desktop (Forms And Units/_Shared/CadProdutos.pas). As linhas vão junto com o produto no PUT/POST de
 * produto_cadastro.js (lerEstrutura / montarEstrutura / gravarEstrutura); aqui ficam também:
 *
 *   GET  /produto/:id/estrutura            linhas (1º nível) e totais; ?arvore=1 abre os componentes que têm estrutura
 *   GET  /produto/:id/estrutura/usos       009.08  produtos que usam este como componente ("onde é usado")
 *   GET  /produto/:id/estrutura/custo      009.24  custo pela composição × custo atual (prévia)
 *   POST /produto/:id/estrutura/custo      009.24  grava o custo pela composição (serviço único de preços)
 *
 * Regras do desktop (CadProdutos.pas): o componente precisa ter unidade de saída com fator 1 (LocalizaSubProduto,
 * 3990-4000), não pode ser o próprio produto (4000) nem se repetir (4007-4024); quantidade maior que zero (9600);
 * perda em quantidade, com o percentual calculado sobre a quantidade (9568, 9720); unidade não fracionável aceita só
 * número inteiro (4040-4050). A gravação apaga e regrava com o item 1..n e ORIGEM 'ESTRUTURA' na linha nova (6306-6331).
 * A mais que o desktop: recusa ciclo (o componente não pode ter este produto na estrutura dele), que travaria a
 * explosão da OP e o custo em cascata; e mantém o CODIGO das linhas que ficam (o desktop apagava e reinseria).
 *
 * Módulos instalados (utils/extensoes_produto.js) podem acrescentar colunas às linhas (produto.estrutura.colunas): só com
 * a licença da empresa e a coluna criada na base. Sem eles, essas colunas não são lidas nem gravadas.
 */

// Cadastros > Colaboradores > Configurar Permissões > Cadastros > Produtos > 009 - Cadastro
const PERMISSAO = {
	custos: '009.11',
	estrutura: '009.08', // Subprodutos que compõe este produto
	custoComposicao: '009.24', // Alterar custo médio através da composição
};
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; 009 - Cadastro';
const NOMES = { '009.08': 'Subprodutos que compõe este produto', '009.11': 'Visualizar custos', '009.24': 'Alterar custo médio através da composição' };
const MAX_NIVEIS = 10;
const LIMITE = 999999999; // QUANTIDADE e PERDA são decimal(16,7)

const consultar = (sql, replacements, transaction) => publico.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction) => publico.query(sql, { replacements, transaction });
const num = (v) => Number(v) || 0;
const r7 = (v) => Math.round(num(v) * 1e7) / 1e7;
const texto = (v) => (v === null || v === undefined ? '' : String(v).trim());
const numero = (valor) => {
	if (valor === null || valor === undefined || valor === '') return 0;
	if (typeof valor === 'number') return valor;
	const t = String(valor).trim();
	const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
	return Number.isFinite(n) ? n : NaN;
};

function semPermissao(res, acao, codigo) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${NOMES[codigo]} (${codigo})</small>`,
	});
}
const pode = (req, codigo) => helper.verificarPermissao(codigo, req.userId);

/** Índice financeiro dos produtos indexados (parametros.INDICE): o custo do componente indexado × índice, como o desktop. */
async function indiceFinanceiro(transaction) {
	const [p] = await consultar(`SELECT INDICE indice FROM ${PRINCIPAL}.parametros LIMIT 1`, {}, transaction).catch(() => [{}]);
	return num(p && p.indice);
}

// ---------- Leitura ----------

const SELECT_LINHAS = `
	SELECT c.CODIGO id, c.SEQ seq, c.SUBPRODUTO subproduto, c.QUANTIDADE quantidade, COALESCE(c.PERDA, 0) perda, c.ORIGEM origem,
		TRIM(p.DESCRICAO) descricao, COALESCE(p.ATIVO, 'S') ativo, TRIM(p.NUM_FABRICANTE) num_fabricante, TRIM(p.NUM_ORIGINAL) num_original,
		u.SIGLA unidade, COALESCE(u.FRACIONAVEL, 'S') fracionavel,
		IF(p.INDEXADO = 'S' AND :indice > 0, p.CUSTO_MEDIO * :indice, p.CUSTO_MEDIO) custo_medio,
		IF(p.INDEXADO = 'S' AND :indice > 0, p.ULT_CUSTO * :indice, p.ULT_CUSTO) ult_custo,
		(SELECT COUNT(*) FROM com_prod x WHERE x.PRODUTO = c.SUBPRODUTO) componentes
	FROM com_prod c
	LEFT JOIN cad_prod p ON p.CODIGO = c.SUBPRODUTO
	LEFT JOIN unid_prod u ON u.CODIGO = (SELECT u2.CODIGO FROM unid_prod u2 WHERE u2.PRODUTO = c.SUBPRODUTO AND u2.PADR_SAI = 'S' ORDER BY u2.ITEM LIMIT 1)`;

/** SELECT das linhas com as colunas extras dos módulos (`colunas`: campo → coluna do com_prod). */
const selectLinhas = (colunas) => {
	const extras = Object.entries(colunas || {}).map(([campo, coluna]) => `c.\`${coluna}\` \`${campo}\`, `).join('');
	return extras ? SELECT_LINHAS.replace('c.ORIGEM origem,', `c.ORIGEM origem, ${extras}`) : SELECT_LINHAS;
};

function linhaDaConsulta(l) {
	const quantidade = num(l.quantidade);
	const perda = num(l.perda);
	const total = quantidade + perda;
	return {
		id: Number(l.id), seq: Number(l.seq), subproduto: Number(l.subproduto), origem: l.origem || 'ESTRUTURA',
		descricao: l.descricao === null ? null : (l.descricao || ''), existe: l.descricao !== null, ativo: l.ativo === 'N' ? 'N' : 'S',
		num_fabricante: l.num_fabricante || '', num_original: l.num_original || '', unidade: l.unidade || '', fracionavel: l.fracionavel === 'N' ? 'N' : 'S',
		quantidade, perda, perda_percentual: quantidade > 0 && perda > 0 ? r7((perda / quantidade) * 100) : 0, quantidade_total: r7(total),
		custo_medio: num(l.custo_medio), total_custo_medio: r7(total * num(l.custo_medio)),
		ult_custo: num(l.ult_custo), total_ult_custo: r7(total * num(l.ult_custo)),
		componentes: Number(l.componentes) || 0,
	};
}

/** Linhas da estrutura do produto na ordem do item (SEQ), com unidade de saída, custos (× índice no indexado) e totais. */
async function lerEstrutura(produto, transaction, indice = null) {
	const i = indice === null ? await indiceFinanceiro(transaction) : indice;
	const modulos = await extensoes.estruturaAtiva();
	const colunas = extensoes.colunasEstrutura(modulos);
	const linhas = await consultar(`${selectLinhas(colunas)} WHERE c.PRODUTO = :produto ORDER BY c.SEQ, c.CODIGO`, { produto, indice: i }, transaction);
	return linhas.map((l) => {
		const linha = linhaDaConsulta(l);
		if (!modulos.length) return linha;
		for (const campo of Object.keys(colunas)) linha[campo] = l[campo] === undefined ? null : l[campo];
		for (const m of modulos) if (typeof m.produto.estrutura.lerLinha === 'function') m.produto.estrutura.lerLinha(linha);
		return linha;
	});
}

/** Totais como o rodapé do desktop: custo médio total, último custo total e quantidade total (soma das quantidades). */
function totais(linhas) {
	return {
		componentes: linhas.length,
		quantidade: r7(linhas.reduce((t, l) => t + l.quantidade, 0)),
		custo_medio: r7(linhas.reduce((t, l) => t + l.total_custo_medio, 0)),
		ult_custo: r7(linhas.reduce((t, l) => t + l.total_ult_custo, 0)),
	};
}

/** Tira os custos (sem "Visualizar custos", 009.11). */
function ocultarCustos(linhas) {
	for (const l of linhas) {
		Object.assign(l, { custo_medio: null, total_custo_medio: null, ult_custo: null, total_ult_custo: null });
		if (Array.isArray(l.filhos)) ocultarCustos(l.filhos);
	}
	return linhas;
}

/**
 * Árvore: os componentes que têm estrutura recebem `filhos` (até 10 níveis; um ciclo antigo no banco para no produto
 * repetido e marca `ciclo`). `quantidade_acumulada` = quantidade total para uma unidade do produto da raiz.
 */
async function montarArvore(produto, indice, transaction, caminho = [], fator = 1) {
	const linhas = await lerEstrutura(produto, transaction, indice);
	for (const l of linhas) {
		l.quantidade_acumulada = r7(l.quantidade_total * fator);
		if (!l.componentes) continue;
		if (caminho.includes(l.subproduto) || l.subproduto === produto) { l.ciclo = true; continue; }
		if (caminho.length + 1 >= MAX_NIVEIS) { l.truncado = true; continue; }
		l.filhos = await montarArvore(l.subproduto, indice, transaction, [...caminho, produto], l.quantidade_acumulada);
	}
	return linhas;
}

/** GET /produto/:id/estrutura — estrutura do produto (usada no formulário, na cópia de outro produto e na exportação). */
module.exports.listar = async function (req, res) {
	try {
		const produto = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const indice = await indiceFinanceiro();
		// Cabeçalho: os dados do produto que a tela usa ao incluí-lo como componente (unidade de saída, custos, fração)
		const [p] = await consultar(`SELECT p.CODIGO codigo, TRIM(p.DESCRICAO) descricao, COALESCE(p.ATIVO, 'S') ativo, TRIM(p.NUM_FABRICANTE) num_fabricante,
				TRIM(p.NUM_ORIGINAL) num_original, u.SIGLA unidade, COALESCE(u.FRACIONAVEL, 'S') fracionavel,
				(SELECT COUNT(*) FROM unid_prod b WHERE b.PRODUTO = p.CODIGO AND b.PADR_SAI = 'S' AND ROUND(b.FATOR_QTDE, 6) = 1 AND ROUND(b.FATOR_VAL, 6) = 1) base,
				IF(p.INDEXADO = 'S' AND :indice > 0, p.CUSTO_MEDIO * :indice, p.CUSTO_MEDIO) custo_medio,
				IF(p.INDEXADO = 'S' AND :indice > 0, p.ULT_CUSTO * :indice, p.ULT_CUSTO) ult_custo
			FROM cad_prod p LEFT JOIN unid_prod u ON u.CODIGO = (SELECT u2.CODIGO FROM unid_prod u2 WHERE u2.PRODUTO = p.CODIGO AND u2.PADR_SAI = 'S' ORDER BY u2.ITEM LIMIT 1)
			WHERE p.CODIGO = :produto`, { produto, indice });
		if (!p) return res.status(404).json({ message: 'Produto não encontrado.' });
		Object.assign(p, { base: !!Number(p.base), custo_medio: num(p.custo_medio), ult_custo: num(p.ult_custo) });
		const linhas = req.query.arvore === '1' ? await montarArvore(produto, indice) : await lerEstrutura(produto, undefined, indice);
		const resposta = { produto: p, linhas, totais: totais(linhas), indice };
		if (!await pode(req, PERMISSAO.custos)) {
			ocultarCustos(linhas);
			resposta.totais.custo_medio = null;
			resposta.totais.ult_custo = null;
			resposta.custos_ocultos = true;
			Object.assign(p, { custo_medio: null, ult_custo: null });
		}
		res.json(resposta);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
};

/** Produtos que usam o produto como componente (1º nível), como a consulta da tela de troca de item da engenharia. */
async function usos(produto, transaction) {
	return consultar(`SELECT c.PRODUTO produto, TRIM(p.DESCRICAO) descricao, COALESCE(p.ATIVO, 'S') ativo, c.QUANTIDADE quantidade, COALESCE(c.PERDA, 0) perda,
			(SELECT u.SIGLA FROM unid_prod u WHERE u.PRODUTO = c.SUBPRODUTO AND u.PADR_SAI = 'S' ORDER BY u.ITEM LIMIT 1) unidade,
			(SELECT COUNT(*) FROM com_prod x WHERE x.SUBPRODUTO = c.PRODUTO) usado_em
		FROM com_prod c LEFT JOIN cad_prod p ON p.CODIGO = c.PRODUTO
		WHERE c.SUBPRODUTO = :produto ORDER BY p.DESCRICAO, c.PRODUTO`, { produto }, transaction);
}

/** GET /produto/:id/estrutura/usos — "Onde é usado" (009.08). */
module.exports.usos = async function (req, res) {
	if (!await pode(req, PERMISSAO.estrutura)) return semPermissao(res, 'consultar a estrutura dos produtos', PERMISSAO.estrutura);
	try {
		const produto = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const lista = await usos(produto);
		res.json({
			total: lista.length,
			data: lista.map((l) => ({ ...l, produto: Number(l.produto), quantidade: num(l.quantidade), perda: num(l.perda), usado_em: Number(l.usado_em) || 0, ativo: l.ativo === 'N' ? 'N' : 'S' })),
		});
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
};

/** Prévia do custo pela composição (valores só com "Visualizar custos"). */
async function previaCusto(req, produto) {
	const c = await servicoPrecos.custoMedio.custoPelaComposicao(produto);
	if (!c) return null;
	const verCustos = await pode(req, PERMISSAO.custos);
	return {
		tem_estrutura: c.temEstrutura, indexado: c.indexado, indice: c.indice,
		custo_atual: verCustos ? c.custoAtual : null, custo_novo: verCustos ? c.novoCusto : null,
		componentes: verCustos ? c.componentes : null, servicos: verCustos ? c.servicos : null, total: verCustos ? c.total : null,
		igual: !(Math.abs(c.novoCusto - c.custoAtual) > 1e-7), custos_ocultos: !verCustos,
	};
}

/** GET /produto/:id/estrutura/custo — prévia (009.24). */
module.exports.custo = async function (req, res) {
	if (!await pode(req, PERMISSAO.custoComposicao)) return semPermissao(res, 'alterar o custo médio pela composição', PERMISSAO.custoComposicao);
	try {
		const previa = await previaCusto(req, Number(helper.verificarDecodificarPk(req.params.id)) || 0);
		if (!previa) return res.status(404).json({ message: 'Produto não encontrado.' });
		res.json(previa);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
};

/**
 * POST /produto/:id/estrutura/custo — grava o custo médio pela composição (009.24), recalcula os preços do produto em
 * todas as tabelas e os compostos que usam o produto, pelo serviço único de preços. Auditoria do custo no produto.
 */
module.exports.atualizarCusto = async function (req, res) {
	if (!await pode(req, PERMISSAO.custoComposicao)) return semPermissao(res, 'alterar o custo médio pela composição', PERMISSAO.custoComposicao);
	try {
		const produto = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const [p] = await consultar('SELECT CODIGO codigo, TRIM(DESCRICAO) descricao, CUSTO_MEDIO custo_medio FROM cad_prod WHERE CODIGO = :produto', { produto });
		if (!p) return res.status(404).json({ message: 'Produto não encontrado.' });
		const r = await publico.transaction((transaction) => servicoPrecos.atualizarCustoPelaComposicao(produto, { transaction, usuario: req.userId }));
		if (!r.temEstrutura) return res.status(422).json({ message: 'O produto não tem estrutura (componentes ou serviços) para calcular o custo.' });
		if (r.alterado) {
			await auditoria.registrar(req, {
				tabela: 'cad_prod', entidade: 'Produto', registroId: produto, acao: 'A', descricao: p.descricao,
				antes: { custo_medio: num(p.custo_medio) }, depois: { custo_medio: r.novoCusto }, rotulos: { custo_medio: 'Custo médio (pela composição)' },
			});
		}
		const verCustos = await pode(req, PERMISSAO.custos);
		res.json({
			alterado: r.alterado, custo_novo: verCustos ? r.novoCusto : null, tabelas: r.tabelas.length, compostos: r.compostos.length, pendencia: !!r.pendencia,
			message: r.alterado
				? `Custo médio atualizado pela composição. ${r.tabelas.length} tabela(s) de preço recalculada(s)${r.compostos.length ? ` e ${r.compostos.length} produto(s) que usam este na estrutura` : ''}${r.pendencia ? '; os produtos que usam este na estrutura serão recalculados pelo serviço do MaestriaTech' : ''}.`
				: 'O custo médio já é igual ao custo pela composição; nada foi alterado.',
		});
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
};

// ---------- Validação e gravação (junto com o produto) ----------

const chave = (l) => `${l.subproduto}|${r7(l.quantidade)}|${r7(l.perda)}`;

/** O componente tem o produto na estrutura dele (em qualquer nível)? Devolve o caminho ou null. */
async function caminhoAte(componente, produto, transaction) {
	let nivel = [[componente]];
	const vistos = new Set([componente]);
	for (let i = 0; i < MAX_NIVEIS * 2 && nivel.length; i += 1) {
		const pais = nivel.map((c) => c[c.length - 1]);
		const filhos = await consultar('SELECT PRODUTO p, SUBPRODUTO s FROM com_prod WHERE PRODUTO IN (:pais)', { pais }, transaction);
		const proximo = [];
		for (const f of filhos) {
			const origem = nivel.find((c) => c[c.length - 1] === Number(f.p));
			const s = Number(f.s);
			if (s === produto) return [...origem, s];
			if (vistos.has(s)) continue;
			vistos.add(s);
			proximo.push([...origem, s]);
		}
		nivel = proximo;
	}
	return null;
}

/**
 * Confere a lista da tela e devolve as linhas normalizadas (`estrutura`) e se mudou em relação à gravada. Linhas que
 * não mudaram não são conferidas de novo (há componentes inativos e unidades antigas no banco); quantidade > 0,
 * perda ≥ 0, componente repetido e o próprio produto valem para todas. `lista` ausente = mantém a gravada.
 *
 * `extensao` ({ modulos, contexto } com os módulos de extensoes.estruturaAtiva(), senão null): as linhas levam também as
 * colunas extras dos módulos (a que a tela não mandou numa linha gravada fica como está), cada módulo confere as suas e
 * `mudouModulos` diz de quais módulos alguma coluna mudou, entrou ou saiu (a permissão própria de cada um é conferida
 * pelo cadastro).
 */
async function montarEstrutura(lista, atuais, produto, problemas, transaction, extensao = null) {
	const modulos = (extensao && extensao.modulos) || [];
	const contexto = { ...((extensao && extensao.contexto) || {}), atuais };
	if (!Array.isArray(lista)) {
		for (const m of modulos) if (typeof m.produto.estrutura.semLista === 'function') m.produto.estrutura.semLista(contexto, problemas);
		return modulos.length ? { estrutura: null, mudou: false, mudouModulos: new Set() } : { estrutura: null, mudou: false };
	}
	const colunas = extensoes.colunasEstrutura(modulos);
	const linhas = [];
	for (const [i, l] of lista.entries()) {
		const item = { id: Number(l && l.id) || 0, subproduto: Number(helper.verificarDecodificarPk(l && l.subproduto)) || 0, quantidade: numero(l && l.quantidade), perda: numero(l && l.perda) };
		const atual = item.id ? atuais.find((a) => a.id === item.id) : null;
		item.atual = atual || null;
		item.origem = atual ? atual.origem : 'ESTRUTURA';
		for (const campo of Object.keys(colunas)) {
			item[campo] = l && l[campo] !== undefined ? l[campo] : (atual && atual[campo] !== undefined ? atual[campo] : null);
		}
		linhas.push(item);
		const rotulo = `Estrutura, item ${i + 1}`;
		if (!item.subproduto) { problemas.push(`${rotulo}: escolha o componente`); continue; }
		if (produto && item.subproduto === produto) problemas.push(`${rotulo}: o produto não pode ser componente dele mesmo`);
		if (Number.isNaN(item.quantidade) || !(item.quantidade > 0)) problemas.push(`${rotulo}: a quantidade deve ser maior que zero`);
		else if (item.quantidade > LIMITE) problemas.push(`${rotulo}: quantidade acima do limite`);
		if (Number.isNaN(item.perda) || item.perda < 0) problemas.push(`${rotulo}: a perda não pode ser negativa`);
		else if (item.perda > LIMITE) problemas.push(`${rotulo}: perda acima do limite`);
		item.quantidade = r7(item.quantidade);
		item.perda = r7(item.perda || 0);
		if (atual && chave(atual) === chave(item)) continue;

		// Linha nova ou alterada: o componente precisa existir com unidade de saída de fator 1 (como o desktop)
		const [c] = await consultar(`SELECT p.CODIGO codigo, TRIM(p.DESCRICAO) descricao, u.FRACIONAVEL fracionavel,
				(SELECT COUNT(*) FROM unid_prod b WHERE b.PRODUTO = p.CODIGO AND b.PADR_SAI = 'S' AND ROUND(b.FATOR_QTDE, 6) = 1 AND ROUND(b.FATOR_VAL, 6) = 1) base
			FROM cad_prod p LEFT JOIN unid_prod u ON u.CODIGO = (SELECT u2.CODIGO FROM unid_prod u2 WHERE u2.PRODUTO = p.CODIGO AND u2.PADR_SAI = 'S' ORDER BY u2.ITEM LIMIT 1)
			WHERE p.CODIGO = :subproduto`, item, transaction);
		if (!c) { problemas.push(`${rotulo}: componente ${item.subproduto} não encontrado`); continue; }
		const nome = `${rotulo} (${c.codigo} - ${c.descricao})`;
		if (!Number(c.base)) problemas.push(`${nome}: o componente precisa ter a unidade padrão de saída com fator 1 (Unidades de medida do cadastro dele)`);
		if (c.fracionavel === 'N' && (!Number.isInteger(item.quantidade) || !Number.isInteger(item.perda))) {
			problemas.push(`${nome}: a unidade do componente não é fracionável; use quantidade e perda inteiras`);
		}
		if (produto && (!atual || atual.subproduto !== item.subproduto) && item.subproduto !== produto) {
			const ciclo = await caminhoAte(item.subproduto, produto, transaction);
			if (ciclo) problemas.push(`${nome}: este componente já usa o produto na estrutura dele (${ciclo.join(' › ')}); a estrutura ficaria circular`);
		}
	}
	const repetidos = linhas.filter((l, i) => l.subproduto && linhas.findIndex((o) => o.subproduto === l.subproduto) !== i);
	[...new Set(repetidos.map((l) => l.subproduto))].forEach((s) => problemas.push(`Estrutura: o componente ${s} aparece mais de uma vez; some as quantidades em uma linha só`));
	const mudou = linhas.length !== atuais.length || linhas.some((l, i) => !l.atual || l.atual.id !== (atuais[i] && atuais[i].id) || chave(l.atual) !== chave(l));
	if (!modulos.length) return { estrutura: linhas, mudou };

	const mudouModulos = new Set();
	const valor = (v) => (v === null || v === undefined ? '' : String(v));
	for (const m of modulos) {
		if (typeof m.produto.estrutura.conferir === 'function') m.produto.estrutura.conferir(linhas, contexto, problemas);
		const campos = Object.keys(m.produto.estrutura.colunas);
		const alterada = linhas.some((l) => campos.some((c) => valor(l[c]) !== valor(l.atual ? l.atual[c] : null)))
			|| atuais.some((a) => !linhas.some((l) => l.atual && l.atual.id === a.id) && campos.some((c) => valor(a[c]) !== ''));
		if (alterada) mudouModulos.add(m.nome);
	}
	return { estrutura: linhas, mudou, mudouModulos };
}

/**
 * Grava a lista na ordem da tela (item 1..n, como o desktop). As linhas mantidas são alteradas no lugar (mesmo CODIGO,
 * mesma ORIGEM), as removidas saem e as novas entram com ORIGEM 'ESTRUTURA'. O SEQ provisório negativo evita a chave
 * única (PRODUTO, SEQ, SUBPRODUTO) ao trocar a ordem. `colunas` (campo → coluna, dos módulos ativos): grava também as
 * colunas extras; sem elas, o que estiver gravado nessas colunas fica como está.
 */
async function gravarEstrutura(produto, linhas, atuais, transaction, colunas = null) {
	const extras = Object.entries(colunas || {});
	const setExtras = extras.map(([campo, coluna]) => `, \`${coluna}\` = :x_${campo}`).join('');
	const colunasInsert = extras.map(([, coluna]) => `, \`${coluna}\``).join('');
	const valoresInsert = extras.map(([campo]) => `, :x_${campo}`).join('');
	const mantidas = new Set(linhas.filter((l) => l.atual).map((l) => l.id));
	const removidas = atuais.filter((a) => !mantidas.has(a.id)).map((a) => a.id);
	if (removidas.length) await executar('DELETE FROM com_prod WHERE PRODUTO = :produto AND CODIGO IN (:removidas)', { produto, removidas }, transaction);
	if (mantidas.size) await executar('UPDATE com_prod SET SEQ = -CODIGO WHERE PRODUTO = :produto AND CODIGO IN (:mantidas)', { produto, mantidas: [...mantidas] }, transaction);
	for (const [i, l] of linhas.entries()) {
		const valores = { produto, seq: i + 1, subproduto: l.subproduto, quantidade: l.quantidade, perda: l.perda, id: l.id };
		for (const [campo] of extras) valores[`x_${campo}`] = l[campo] === undefined || l[campo] === '' ? null : l[campo];
		if (l.atual) {
			const igual = chave(l.atual) === chave(l);
			await executar(`UPDATE com_prod SET SEQ = :seq, SUBPRODUTO = :subproduto, QUANTIDADE = :quantidade, PERDA = :perda${igual ? '' : ', SINCRONIZADO = 0'}${setExtras}
				WHERE CODIGO = :id AND PRODUTO = :produto`, valores, transaction);
		} else {
			await executar(`INSERT INTO com_prod (PRODUTO, SEQ, SUBPRODUTO, QUANTIDADE, SINCRONIZADO, PERDA, ORIGEM${colunasInsert})
				VALUES (:produto, :seq, :subproduto, :quantidade, 0, :perda, 'ESTRUTURA'${valoresInsert})`, valores, transaction);
		}
	}
}

/** Exclusão do produto: a estrutura e os serviços dele saem junto (como o desktop, UProdutoUtils.pas:150-156). */
async function excluirEstrutura(produto, transaction) {
	await executar('DELETE FROM com_prod WHERE PRODUTO = :produto', { produto }, transaction);
	await executar('DELETE FROM com_serv WHERE PRODUTO = :produto', { produto }, transaction).catch((e) => {
		if (!(e && e.original && e.original.code === 'ER_NO_SUCH_TABLE')) throw e;
	});
}

// ---------- Auditoria ----------

const qtdTexto = (v) => Number(r7(v)).toLocaleString('pt-BR', { maximumFractionDigits: 7 });
/** Uma linha por componente no log ("2 UN + perda 0,1"), para o histórico mostrar o que entrou, saiu ou mudou. */
function camposLog(linhas) {
	const campos = {};
	for (const l of linhas || []) {
		// Os módulos instalados acrescentam o que é deles (extensoes_produto.textoLogLinha)
		campos[`estrutura_${l.subproduto}`] = `${qtdTexto(l.quantidade)}${l.unidade ? ` ${l.unidade}` : ''}${num(l.perda) ? ` + perda ${qtdTexto(l.perda)}` : ''}${extensoes.textoLogLinha(l)}`;
	}
	return campos;
}
function rotulosLog(...listas) {
	const rotulos = {};
	for (const l of listas.flat()) {
		if (l) rotulos[`estrutura_${l.subproduto}`] = `Estrutura: ${l.subproduto} - ${l.descricao || '?'}`;
	}
	return rotulos;
}

// ---------- Parâmetros da tela ----------

/** Setores ativos (lista do campo "Local do produto" do PCP, cad_prod.LOCAL_PRODUTO grava o nome, como o desktop). */
async function setoresAtivos(transaction) {
	return consultar(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${PRINCIPAL}.setores WHERE ATIVO = 'S' AND TRIM(COALESCE(NOME, '')) <> '' ORDER BY NOME`, {}, transaction).catch(() => []);
}

module.exports.PERMISSAO = PERMISSAO;
module.exports.interno = {
	lerEstrutura, totais, ocultarCustos, montarArvore, montarEstrutura, gravarEstrutura, excluirEstrutura, caminhoAte, usos,
	camposLog, rotulosLog, setoresAtivos, indiceFinanceiro,
};
