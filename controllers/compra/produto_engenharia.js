const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const servicoPrecos = require('../../services/precos');

/*
 * "Alterar item na engenharia do produto" (009.43 - Altera Item na Engenharia), do menu de contexto da consulta de
 * produtos do SAX desktop (Produtos.pas popAlterarItemNaEngenhariaProdutoClick → PCP/forms_cadastro/u_trocaItemEngenharia.pas):
 * troca um componente (o produto da linha) por outro nas estruturas (com_prod) dos produtos que o usam.
 *
 *   GET  /produto/:id/engenharia/troca           009.43  componente e os produtos que o têm na estrutura
 *   POST /produto/:id/engenharia/troca/previa    009.43  { novo, produtos[] } → o que vai mudar e os avisos (422 com os problemas)
 *   POST /produto/:id/engenharia/troca           009.43  { novo, produtos[], recalcular_custo } → grava numa transação
 *
 * Regras do desktop (u_trocaItemEngenharia.pas):
 *   - a lista são as linhas de com_prod com SUBPRODUTO = componente (btnFiltrarClick), todas marcadas ao abrir (FormShow);
 *   - o novo componente é obrigatório, diferente do atual e com custo médio maior que zero (localizaProduto, Abort);
 *   - ao menos um produto marcado; se o novo já está na estrutura de algum marcado, recusa listando os produtos;
 *   - troca só o SUBPRODUTO (quantidade, perda, item e demais colunas ficam), numa transação do banco público;
 *   - depois pergunta e recalcula o custo dos compostos que usam o novo componente, em cascata, e os preços pelas
 *     tabelas (AtualizarCustoComposto(novo, 'P'), com a pendência para o serviço quando ATUALIZAR_CUSTO_MEDIO_SERVICO = 'S');
 *   - registra no log do desktop ("ALTERAÇÃO DE ITEM DA ENGENHARIA DO PRODUTO..."). Não mexe em ordens de produção.
 * A mais que o desktop (mesmas regras do cadastro, produto_estrutura.js): o novo componente precisa ter a unidade padrão
 * de saída com fator 1, não pode ser o próprio produto da estrutura nem criar ciclo (ter o produto na estrutura dele),
 * e a unidade não fracionável exige quantidade e perda inteiras; a linha trocada volta a SINCRONIZADO = 0.
 * Histórico: uma alteração por produto da estrutura (cad_prod, registro = produto), com o componente que saiu e o que entrou.
 */

const PERMISSAO = '009.43';
const VER_CUSTOS = '009.11';
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; 009 - Cadastro';
const MAX_NIVEIS = 20;

const consultar = (sql, replacements, transaction) => publico.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction) => publico.query(sql, { replacements, transaction });
const num = (v) => Number(v) || 0;
const r7 = (v) => Math.round(num(v) * 1e7) / 1e7;
const qtdTexto = (v) => Number(r7(v)).toLocaleString('pt-BR', { maximumFractionDigits: 7 });
const nomeProduto = (p) => `${p.codigo || p.produto} - ${p.descricao || '?'}`;

function semPermissao(res) {
	return res.status(403).json({
		message: `Você não tem permissão para alterar itens na engenharia (estrutura) dos produtos.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar Altera Item na Engenharia (${PERMISSAO})</small>`,
	});
}
const pode = (req, codigo) => helper.verificarPermissao(codigo, req.userId);

// ---------- Leitura ----------

/** Dados do produto como componente: unidade padrão de saída, se ela tem fator 1, fração e custo médio. */
async function lerComponente(codigo, transaction) {
	const [c] = await consultar(`SELECT p.CODIGO codigo, TRIM(p.DESCRICAO) descricao, COALESCE(p.ATIVO, 'S') ativo, p.CUSTO_MEDIO custo_medio,
			u.SIGLA unidade, COALESCE(u.FRACIONAVEL, 'S') fracionavel,
			(SELECT COUNT(*) FROM unid_prod b WHERE b.PRODUTO = p.CODIGO AND b.PADR_SAI = 'S' AND ROUND(b.FATOR_QTDE, 6) = 1 AND ROUND(b.FATOR_VAL, 6) = 1) base
		FROM cad_prod p LEFT JOIN unid_prod u ON u.CODIGO = (SELECT u2.CODIGO FROM unid_prod u2 WHERE u2.PRODUTO = p.CODIGO AND u2.PADR_SAI = 'S' ORDER BY u2.ITEM LIMIT 1)
		WHERE p.CODIGO = :codigo`, { codigo }, transaction);
	if (!c) return null;
	return {
		codigo: Number(c.codigo), descricao: c.descricao || '', ativo: c.ativo === 'N' ? 'N' : 'S', custo_medio: num(c.custo_medio),
		unidade: (c.unidade || '').trim(), fracionavel: c.fracionavel === 'N' ? 'N' : 'S', base: !!Number(c.base),
	};
}

/** Linhas das estruturas que usam o componente (a lista da tela do desktop), com o produto da estrutura. */
async function lerUsos(componente, transaction, travar = false) {
	const linhas = await consultar(`SELECT c.CODIGO id, c.PRODUTO produto, c.SEQ seq, c.QUANTIDADE quantidade, COALESCE(c.PERDA, 0) perda, c.ORIGEM origem,
			TRIM(p.DESCRICAO) descricao, COALESCE(p.ATIVO, 'S') ativo
		FROM com_prod c LEFT JOIN cad_prod p ON p.CODIGO = c.PRODUTO
		WHERE c.SUBPRODUTO = :componente ORDER BY p.DESCRICAO, c.PRODUTO, c.SEQ${travar ? ' FOR UPDATE' : ''}`, { componente }, transaction);
	return linhas.map((l) => ({
		id: Number(l.id), produto: Number(l.produto), seq: Number(l.seq), quantidade: r7(l.quantidade), perda: r7(l.perda), origem: l.origem || 'ESTRUTURA',
		descricao: l.descricao === null ? null : (l.descricao || ''), ativo: l.ativo === 'N' ? 'N' : 'S',
	}));
}

/**
 * Produtos na estrutura do novo componente, em qualquer nível, com o caminho (novo › ... › produto). Se um produto
 * marcado estiver aqui, trocar criaria um ciclo (o produto passaria a conter a si mesmo).
 */
async function descendentes(novo, transaction) {
	const caminhos = new Map();
	let nivel = [novo];
	caminhos.set(novo, [novo]);
	for (let i = 0; i < MAX_NIVEIS && nivel.length; i += 1) {
		const filhos = await consultar('SELECT PRODUTO p, SUBPRODUTO s FROM com_prod WHERE PRODUTO IN (:pais)', { pais: nivel }, transaction);
		const proximo = [];
		for (const f of filhos) {
			const s = Number(f.s);
			if (caminhos.has(s)) continue;
			caminhos.set(s, [...caminhos.get(Number(f.p)), s]);
			proximo.push(s);
		}
		nivel = proximo;
	}
	caminhos.delete(novo);
	return caminhos;
}

/** Produtos (entre os informados) que já têm o novo componente na estrutura. */
async function jaUsam(novo, produtos, transaction) {
	if (!produtos.length) return new Set();
	const linhas = await consultar('SELECT DISTINCT PRODUTO p FROM com_prod WHERE SUBPRODUTO = :novo AND PRODUTO IN (:produtos)', { novo, produtos }, transaction);
	return new Set(linhas.map((l) => Number(l.p)));
}

// ---------- Regras (sem banco) ----------

/**
 * Confere a troca. `usos`: linhas que hoje usam o componente; `componente`: o novo (lerComponente) ou null;
 * `atual`: o componente que sai; `descendentes`: Map produto → caminho (estrutura do novo); `jaTem`: Set dos marcados
 * que já têm o novo. Devolve { problemas, avisos, linhas } — linhas = as que serão trocadas.
 */
function conferirTroca({ antigo, novo, selecionados, usos, componente, atual = null, descendentes: desc = new Map(), jaTem = new Set() }) {
	const problemas = [];
	const avisos = [];
	if (!novo) return { problemas: ['Escolha o novo componente.'], avisos, linhas: [] };
	if (novo === antigo) return { problemas: ['O novo componente deve ser diferente do componente a substituir.'], avisos, linhas: [] };
	if (!componente) return { problemas: [`Novo componente ${novo} não encontrado.`], avisos, linhas: [] };
	const nome = nomeProduto(componente);
	if (!componente.base) problemas.push(`${nome}: o novo componente precisa ter a unidade padrão de saída com fator 1 (Unidades de medida do cadastro dele).`);
	if (!(componente.custo_medio > 0)) problemas.push(`${nome}: o novo componente está sem custo médio; informe o custo dele antes de usá-lo nas estruturas (como no MaestriaTech desktop).`);
	const marcados = [...new Set((selecionados || []).map(Number).filter(Boolean))];
	if (!marcados.length) problemas.push('Marque ao menos um produto para trocar o componente.');

	const linhas = [];
	const repetidos = [];
	for (const p of marcados) {
		const daEstrutura = usos.filter((u) => u.produto === p);
		if (!daEstrutura.length) {
			problemas.push(`O produto ${p} não tem mais o componente na estrutura; feche e abra a lista de novo.`);
			continue;
		}
		const rotulo = `Produto ${nomeProduto(daEstrutura[0])}`;
		if (p === novo) { problemas.push(`${rotulo}: o produto não pode ser componente dele mesmo.`); continue; }
		const ciclo = desc.get(p);
		if (ciclo) problemas.push(`${rotulo}: o novo componente já usa este produto na estrutura dele (${ciclo.join(' › ')}); a estrutura ficaria circular.`);
		if (jaTem.has(p)) repetidos.push(nomeProduto(daEstrutura[0]));
		if (daEstrutura.length > 1) problemas.push(`${rotulo}: o componente aparece em mais de uma linha da estrutura; acerte o cadastro do produto antes.`);
		for (const l of daEstrutura) {
			if (componente.fracionavel === 'N' && (!Number.isInteger(l.quantidade) || !Number.isInteger(l.perda))) {
				problemas.push(`${rotulo}: a unidade do novo componente (${componente.unidade || 'sem sigla'}) não é fracionável e a quantidade na estrutura é ${qtdTexto(l.quantidade)}${l.perda ? ` + perda ${qtdTexto(l.perda)}` : ''}; ajuste a quantidade no cadastro do produto ou desmarque-o.`);
			}
			linhas.push({ ...l, de: antigo, para: novo });
		}
	}
	if (repetidos.length) {
		problemas.push(`O novo componente já faz parte da estrutura de: ${repetidos.join('; ')}. Desmarque esses produtos ou ajuste a estrutura deles no cadastro.`);
	}
	if (atual && componente.unidade && atual.unidade && componente.unidade !== atual.unidade) {
		avisos.push(`A unidade do novo componente (${componente.unidade}) é diferente da do atual (${atual.unidade}). A quantidade de cada estrutura é mantida: confira se ela continua certa.`);
	}
	if (componente.ativo === 'N') avisos.push(`${nome} está inativo.`);
	const inativos = linhas.filter((l) => l.ativo === 'N').length;
	if (inativos) avisos.push(`${inativos} produto(s) marcado(s) estão inativos.`);
	return { problemas, avisos, linhas };
}

// ---------- Endpoints ----------

const codigoDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const custoOuNulo = (c, ver) => (c ? { ...c, custo_medio: ver ? c.custo_medio : null } : c);

/** GET /produto/:id/engenharia/troca */
module.exports.listar = async function (req, res) {
	if (!await pode(req, PERMISSAO)) return semPermissao(res);
	try {
		const componente = await lerComponente(codigoDe(req.params.id));
		if (!componente) return res.status(404).json({ message: 'Produto não encontrado.' });
		const verCustos = await pode(req, VER_CUSTOS);
		const usos = await lerUsos(componente.codigo);
		res.json({ componente: custoOuNulo(componente, verCustos), usos, total: usos.length, custos_ocultos: !verCustos });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
};

/** Lê o que a conferência precisa (na transação, quando gravando). */
async function preparar(antigo, corpo, transaction, travar = false) {
	const novo = codigoDe(corpo && corpo.novo);
	const selecionados = Array.isArray(corpo && corpo.produtos) ? corpo.produtos.map(codigoDe).filter(Boolean) : [];
	// Em sequência: na transação as consultas usam a mesma conexão
	const atual = await lerComponente(antigo, transaction);
	const usos = await lerUsos(antigo, transaction, travar);
	const componente = novo ? await lerComponente(novo, transaction) : null;
	const desc = componente && selecionados.length ? await descendentes(novo, transaction) : new Map();
	const jaTem = componente ? await jaUsam(novo, selecionados, transaction) : new Set();
	return { novo, atual, componente, ...conferirTroca({ antigo, novo, selecionados, usos, componente, atual, descendentes: desc, jaTem }) };
}

/** Produtos que passam a usar o novo componente e os que já usavam: os que terão o custo recalculado. */
async function compostosDoNovo(novo, marcados, transaction) {
	const linhas = await consultar('SELECT COUNT(DISTINCT PRODUTO) n FROM com_prod WHERE SUBPRODUTO = :novo AND PRODUTO NOT IN (:marcados)', { novo, marcados: marcados.length ? marcados : [0] }, transaction);
	return num(linhas[0] && linhas[0].n) + marcados.length;
}

/** POST /produto/:id/engenharia/troca/previa */
module.exports.previa = async function (req, res) {
	if (!await pode(req, PERMISSAO)) return semPermissao(res);
	try {
		const antigo = codigoDe(req.params.id);
		const r = await preparar(antigo, req.body);
		if (!r.atual) return res.status(404).json({ message: 'Produto não encontrado.' });
		if (r.problemas.length) return res.status(422).json({ message: r.problemas.join(' '), problemas: r.problemas, avisos: r.avisos });
		const verCustos = await pode(req, VER_CUSTOS);
		const marcados = [...new Set(r.linhas.map((l) => l.produto))];
		res.json({
			atual: custoOuNulo(r.atual, verCustos), novo: custoOuNulo(r.componente, verCustos), linhas: r.linhas, avisos: r.avisos,
			produtos: marcados.length, compostos_recalculo: await compostosDoNovo(r.novo, marcados), custos_ocultos: !verCustos,
		});
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
};

class ErroTroca extends Error {
	constructor(problemas) { super(problemas.join(' ')); this.problemas = problemas; }
}

/** POST /produto/:id/engenharia/troca */
module.exports.trocar = async function (req, res) {
	if (!await pode(req, PERMISSAO)) return semPermissao(res);
	const antigo = codigoDe(req.params.id);
	const recalcular = !(req.body && (req.body.recalcular_custo === false || req.body.recalcular_custo === 'N' || req.body.recalcular_custo === 0));
	try {
		const resultado = await publico.transaction(async (transaction) => {
			const r = await preparar(antigo, req.body, transaction, true);
			if (!r.atual) throw Object.assign(new Error('Produto não encontrado.'), { status: 404 });
			if (r.problemas.length) throw new ErroTroca(r.problemas);
			const ids = r.linhas.map((l) => l.id);
			await executar('UPDATE com_prod SET SUBPRODUTO = :novo, SINCRONIZADO = 0 WHERE SUBPRODUTO = :antigo AND CODIGO IN (:ids)', { novo: r.novo, antigo, ids }, transaction);
			let custo = { atualizados: [], pendencia: false };
			if (recalcular) custo = await servicoPrecos.custoMedio.atualizarCompostos(r.novo, { transaction, usuario: req.userId, tipo: 'P' });
			return { ...r, custo };
		});

		// Histórico: uma alteração por produto da estrutura (o componente que saiu e o que entrou, com a quantidade mantida)
		const { atual, componente, linhas } = resultado;
		const texto = (l, c) => `${qtdTexto(l.quantidade)}${c.unidade ? ` ${c.unidade}` : ''}${l.perda ? ` + perda ${qtdTexto(l.perda)}` : ''}`;
		const rotulos = {
			[`estrutura_${atual.codigo}`]: `Estrutura: ${nomeProduto(atual)}`,
			[`estrutura_${componente.codigo}`]: `Estrutura: ${nomeProduto(componente)}`,
		};
		for (const l of linhas) {
			await auditoria.registrar(req, {
				tabela: 'cad_prod', entidade: 'Produto', registroId: l.produto, acao: 'A', descricao: l.descricao || '',
				antes: { [`estrutura_${atual.codigo}`]: texto(l, atual), [`estrutura_${componente.codigo}`]: '' },
				depois: { [`estrutura_${atual.codigo}`]: '', [`estrutura_${componente.codigo}`]: texto(l, componente) },
				rotulos,
			});
		}

		const { atualizados, pendencia } = resultado.custo;
		const produtos = new Set(linhas.map((l) => l.produto)).size;
		let message = `Componente trocado na estrutura de ${produtos} produto(s).`;
		if (!recalcular) message += ' O custo dos produtos não foi recalculado.';
		else if (pendencia) message += ' O custo dos produtos que usam o novo componente será recalculado pelo serviço do SAX.';
		else if (atualizados.length) message += ` Custo médio e preços recalculados em ${atualizados.length} produto(s) que usam o novo componente.`;
		res.json({ produtos, linhas: linhas.length, compostos: atualizados.length, pendencia: !!pendencia, recalculado: recalcular, message });
	} catch (erro) {
		if (erro instanceof ErroTroca) return res.status(422).json({ message: erro.message, problemas: erro.problemas });
		if (erro && erro.status) return res.status(erro.status).json({ message: erro.message });
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
};

module.exports.PERMISSAO = PERMISSAO;
module.exports.interno = { conferirTroca, descendentes, lerUsos, lerComponente, jaUsam };
