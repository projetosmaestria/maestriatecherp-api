const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const db_principal = require('../../databases/sq_principal');
const xlog = require('../../databases/sq_xlog');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const notificacao = require('../../utils/notificacao');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const colunasGrid = require('../../utils/colunas_grid');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const { camposCompletos, permissaoDosCampos } = require('./produto_filtros');
const { condicaoVisivel } = require('./tabela_preco_cadastro');
const precos = require('../../services/precos');

const { reajuste, calculo } = precos;

/*
 * Compras > Custos e preços > Reajuste de preços (VENDAS/ReajustePrecos.pas do desktop, permissão 055.01).
 *
 * A prévia é uma função de: tabela + filtros da carga (+ filtro avançado de produtos) + a lista de AJUSTES da tela
 * (lote, edição de linha, planilha), na ordem. Nada fica guardado na API: cada pedido refaz a conta pelo serviço único
 * de preços (services/precos/reajuste.js) e a efetivação refaz a mesma conta dentro da transação antes de gravar.
 *
 *   GET  /preco/reajuste/opcoes     tabelas liberadas ao usuário (com as dependentes), listas dos filtros, margens, permissões
 *   GET  /preco/reajuste/colunas    catálogo das colunas da grid (tela "reajuste_precos")
 *   GET  /preco/reajuste/notas      notas de entrada das empresas liberadas (filtro "NF de entrada")
 *   POST /preco/reajuste/previa     linhas antes → depois (paginado; chaves: só essas linhas; resumo: totais da efetivação)
 *   POST /preco/reajuste/planilha   conferência da planilha importada, linha a linha, e os ajustes dela
 *   POST /preco/reajuste            efetiva (até 1.000 linhas na hora, tudo ou nada; acima, segundo plano com notificação)
 *
 * Permissões: 055.01 para tudo; 009.11 para ver/alterar custos (sem ela os custos voltam null e os ajustes de custo
 * respondem 403); 009.22 para efetivar (altera preços).
 */

const PERMISSAO = '055.01';
const PERMISSAO_CUSTOS = '009.11';
const PERMISSAO_PRECOS = '009.22';
const CAMINHO_055 = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; Reajuste &gt; 055 - Reajuste de custos, preços e lucros &gt; Marcar Acessar (055.01)';
const CAMINHO_009 = (codigo, funcao) => `Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; 009 - Cadastro &gt; Marcar ${funcao} (${codigo})`;
const LIMITE_NA_HORA = 1000;
const limiteNaHora = () => Number(process.env.PRECOS_LIMITE_NA_HORA) || LIMITE_NA_HORA;
const LIMITE_LINHAS = 20000;
const LOTE = 500;

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements = {}) => publico.query(sql, { replacements, type: QueryTypes.SELECT });
const num = (v) => Number(v) || 0;
const negar = (res, acao, caminho) => res.status(403).json({
	message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${caminho}</small>`,
});

async function permissoes(req) {
	const [acesso, custos, precosOk] = await Promise.all([PERMISSAO, PERMISSAO_CUSTOS, PERMISSAO_PRECOS].map((p) => helper.verificarPermissao(p, req.userId)));
	return { acesso, custos, precos: precosOk };
}

async function exigir(req, res) {
	const p = await permissoes(req);
	if (!p.acesso) { negar(res, 'reajustar preços', CAMINHO_055); return null; }
	return p;
}

/** Colunas da grid (tela "reajuste_precos"): cada uma mostra antes → depois; custos com cadeado sem a 009.11. */
const COLUNAS = {
	produto: { rotulo: 'Produto', tipo: 'produto', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
	codigo: { rotulo: 'Código', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
	unidade: { rotulo: 'Unidade', tipo: 'texto', padrao: true, dado: 'unidade' },
	custo: { rotulo: 'Custo médio', tipo: 'reajuste_moeda', padrao: true, dado: 'custo', permissao: PERMISSAO_CUSTOS, ordem: 'custo' },
	ult_custo: { rotulo: 'Último custo', tipo: 'reajuste_moeda', dado: 'ult_custo', permissao: PERMISSAO_CUSTOS },
	preco: { rotulo: 'Preço', tipo: 'reajuste_moeda', padrao: true, dado: 'preco', ordem: 'preco' },
	variacao: { rotulo: 'Variação do preço', tipo: 'variacao', padrao: true, dado: 'variacao' },
	lbv: { rotulo: 'LBV (%)', tipo: 'reajuste_percentual', padrao: true, dado: 'lbv' },
	lbc: { rotulo: 'LBC (%)', tipo: 'reajuste_percentual', dado: 'lbc' },
	margem: { rotulo: 'Margem adicional (%)', tipo: 'reajuste_percentual', padrao: true, dado: 'comp' },
	promocao: { rotulo: 'Promoção', tipo: 'reajuste_moeda', padrao: true, dado: 'promocao' },
	validade: { rotulo: 'Validade da promoção', tipo: 'reajuste_data', padrao: true, dado: 'validade' },
	desconto: { rotulo: 'Desconto máximo', tipo: 'reajuste_desconto', padrao: true, dado: 'desc_perc' },
	preco_minimo: { rotulo: 'Preço mínimo', tipo: 'reajuste_moeda', dado: 'preco_minimo' },
	referencia: { rotulo: 'Identificação 1 (referência)', tipo: 'texto', dado: 'referencia' },
	ident2: { rotulo: 'Identificação 2', tipo: 'texto', dado: 'ident2' },
	marca: { rotulo: 'Marca', tipo: 'texto', dado: 'marca', ordem: 'marca' },
	ncm: { rotulo: 'NCM', tipo: 'texto', dado: 'ncm' },
};
const ORDENS = { descricao: 'TRIM(p.DESCRICAO)', codigo: 'p.CODIGO', preco: 'pt.PRECO', custo: 'p.CUSTO_MEDIO', marca: 'TRIM(m.DESCRICAO)' };

module.exports.colunas = () => COLUNAS;
module.exports.permitido = async () => () => true;

/** Tabela liberada ao usuário (condicaoVisivel de tabela_preco_cadastro), ou null. */
async function tabelaVisivel(req, codigo) {
	const [t] = await consultar(`SELECT t.CODIGO codigo, TRIM(t.DESCRICAO) descricao, COALESCE(t.TABELA_BASE_ID, 0) base, t.ATIVO ativo
		FROM tab_precos t WHERE t.CODIGO = :codigo${condicaoVisivel(req)}`, { codigo: Number(helper.verificarDecodificarPk(codigo)) || 0 });
	return t || null;
}

/* ------------------------------------------------------------------ carga (filtros) */

function condicaoUnidade(f, alias) {
	const modo = ['E', 'U'].includes(f.unidade_modo) ? f.unidade_modo : 'S';
	if (modo === 'E') return { sql: `${alias}.PADR_ENT = 'S'`, repl: {} };
	if (modo === 'U') return { sql: `${alias}.CODUNID = :codunid`, repl: { codunid: num(f.unidade) } };
	return { sql: `${alias}.PADR_SAI = 'S'`, repl: {} };
}

/** FROM/WHERE da carga. Lança ErroFiltro (filtro avançado) ou Error com status 422. */
async function cargaSql(req, tabela, f = {}) {
	const u = condicaoUnidade(f, 'u2');
	if (f.unidade_modo === 'U' && !num(f.unidade)) throw Object.assign(new Error('Escolha a unidade de medida.'), { status: 422 });
	const repl = { tabela: Number(tabela), ...u.repl };
	const from = `FROM prod_tabprecos pt
		JOIN cad_prod p ON p.CODIGO = pt.PRODUTO
		JOIN unid_prod u ON u.PRODUTO = p.CODIGO AND u.ITEM = (SELECT MIN(u2.ITEM) FROM unid_prod u2 WHERE u2.PRODUTO = p.CODIGO AND ${u.sql})
		LEFT JOIN cad_pmar m ON m.CODIGO = p.MARCA AND p.MARCA <> 0
		LEFT JOIN class_fiscal cf ON cf.CODIGO = p.CLASS_FISCAL AND p.CLASS_FISCAL <> 0`;
	const where = ['pt.TABELA = :tabela', 'pt.LIG_PROD_REFERENCIA = 0', 'p.CODIGO <> 0'];
	const like = (v) => `%${String(v).trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
	const texto = String(f.texto || '').trim();
	if (texto) {
		texto.replace(/"/g, '').split(/\s+/).filter(Boolean).slice(0, 8).forEach((palavra, i) => {
			repl[`t${i}`] = like(palavra);
			const porCodigo = /^\d+$/.test(palavra) ? ` OR p.CODIGO = :c${i}` : '';
			if (porCodigo) repl[`c${i}`] = Number(helper.verificarDecodificarPk(palavra));
			where.push(`(p.DESCRICAO LIKE :t${i} OR p.DESCR_REDUZ LIKE :t${i} OR p.NUM_ORIGINAL LIKE :t${i} OR p.OUTRO_COD LIKE :t${i} OR p.NUM_FABRICANTE LIKE :t${i} OR m.DESCRICAO LIKE :t${i}${porCodigo})`);
		});
	}
	if (String(f.ident1 || '').trim()) { where.push('p.NUM_ORIGINAL LIKE :id1'); repl.id1 = like(f.ident1); }
	if (String(f.ident2 || '').trim()) { where.push('p.OUTRO_COD LIKE :id2'); repl.id2 = like(f.ident2); }
	for (const [campo, coluna] of [['marca', 'p.MARCA'], ['grupo', 'p.GRUPO'], ['categoria', 'p.CATEGORIA']]) {
		if (num(f[campo])) { where.push(`${coluna} = :${campo}`); repl[campo] = num(f[campo]); }
	}
	if (/^\d+:\d+$/.test(String(f.subgrupo || ''))) {
		const [g, s] = String(f.subgrupo).split(':').map(Number);
		where.push('p.GRUPO = :sg_g AND p.SUBGRUPO = :sg_s');
		Object.assign(repl, { sg_g: g, sg_s: s });
	}
	if (String(f.ncm || '').replace(/\D/g, '')) { where.push("REPLACE(cf.NCM, '.', '') LIKE :ncm"); repl.ncm = `${String(f.ncm).replace(/\D/g, '')}%`; }
	if (/^[A-Z]$/.test(String(f.nivel || ''))) { where.push('pt.NIVEL = :nivel'); repl.nivel = f.nivel; }
	const situacao = f.situacao === undefined ? 'S' : String(f.situacao);
	if (['S', 'N'].includes(situacao)) { where.push('p.ATIVO = :ativo'); repl.ativo = situacao; }
	if (f.so_com_preco === true || f.so_com_preco === 'S') where.push('pt.PRECO > 0');
	if (f.so_promocao === true || f.so_promocao === 'S') {
		where.push("(pt.PROMOCAO > 0 AND pt.PROMOCIONAL_MARCADO = 'S' AND (pt.VALID_PROM >= CURDATE() OR pt.VALID_PROM IS NULL OR pt.VALID_PROM <= '1899-12-30'))");
	}
	if (num(f.nota)) {
		where.push(`p.CODIGO IN (SELECT mp.PRODUTO FROM ${P()}_principal.mvto_produtos mp JOIN ${P()}_principal.cad_nf n ON n.CODIGO = mp.CHAVE_MVTO
			WHERE mp.CHAVE_MVTO = :nota${await filiais.condicao(req, 'n.FILIAL')})`);
		repl.nota = num(f.nota);
	}
	if (Array.isArray(f.codigos)) {
		const codigos = f.codigos.map((c) => Number(helper.verificarDecodificarPk(c)) || 0).filter(Boolean).slice(0, LIMITE_LINHAS);
		where.push(codigos.length ? 'p.CODIGO IN (:codigos)' : '1 = 0');
		repl.codigos = codigos;
	}
	if (f.avancado) {
		const avancado = compilar(f.avancado, await camposCompletos(), { permitido: await permissaoDosCampos(req) });
		if (avancado.sql) { where.push(`(${avancado.sql})`); Object.assign(repl, avancado.repl); }
	}
	return { from, where: where.join(' AND '), repl };
}

const SELECT = `SELECT p.CODIGO produto, u.ITEM item, TRIM(u.SIGLA) sigla, u.FATOR_VAL fator, TRIM(p.DESCRICAO) descricao,
	TRIM(p.NUM_ORIGINAL) referencia, TRIM(p.OUTRO_COD) ident2, TRIM(p.NUM_FABRICANTE) barras, TRIM(m.DESCRICAO) marca, TRIM(cf.NCM) ncm, p.ATIVO ativo`;

/* ------------------------------------------------------------------ ajustes da tela */

/**
 * Valida a lista de ajustes e resolve as margens adicionais (comp_margem). Devolve { ajustes, erros, custo, engenharia }.
 * custo = algum ajuste exige 009.11.
 */
async function normalizarAjustes(lista) {
	const erros = [];
	const ajustes = [];
	let custo = false;
	let engenharia = false;
	if (lista !== undefined && !Array.isArray(lista)) return { ajustes, erros: ['Ajustes inválidos.'], custo, engenharia };
	const entradas = (lista || []).slice(0, 500);
	const codigosMargem = [...new Set(entradas.filter((a) => a && a.ajuste === 'margem_adicional').flatMap((a) => [].concat(a.margens || [])).map(Number).filter(Boolean))];
	const margens = codigosMargem.length
		? await consultar('SELECT CODIGO codigo, TRIM(DESCRICAO) descricao, PERC perc FROM comp_margem WHERE CODIGO IN (:c)', { c: codigosMargem })
		: [];
	entradas.forEach((a, i) => {
		const def = a && reajuste.AJUSTES[a.ajuste];
		const n = i + 1;
		if (!def) { erros.push(`Ajuste ${n}: tipo inválido.`); return; }
		const modo = def.modos.includes(a.modo) ? a.modo : def.modos[0];
		const novo = { ajuste: a.ajuste, modo, alcance: null };
		if (Array.isArray(a.alcance)) novo.alcance = a.alcance.map(String).slice(0, LIMITE_LINHAS);
		const numero = (v) => (typeof v === 'number' ? v : Number(String(v ?? '').replace(/\s|R\$|%/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')));
		if (a.valores && typeof a.valores === 'object') {
			novo.valores = {};
			for (const [chave, v] of Object.entries(a.valores).slice(0, LIMITE_LINHAS)) {
				if (a.ajuste === 'promocao_validade') novo.valores[chave] = /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '';
				else if (Number.isFinite(numero(v))) novo.valores[chave] = numero(v);
			}
		} else if (a.ajuste === 'promocao_validade') {
			const d = String(a.data ?? a.valor ?? '').slice(0, 10);
			if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) erros.push(`Ajuste ${n}: data inválida.`);
			novo.data = d;
		} else if (a.ajuste === 'margem_adicional') {
			const pedidas = [].concat(a.margens || []).map(Number).filter(Boolean);
			const achadas = margens.filter((m) => pedidas.includes(Number(m.codigo)));
			if (achadas.length !== pedidas.length) erros.push(`Ajuste ${n}: margem adicional não encontrada.`);
			novo.margens = achadas.map((m) => ({ codigo: Number(m.codigo), perc: num(m.perc), descricao: m.descricao }));
		} else if (def.modos.length) {
			const v = numero(a.valor);
			if (!Number.isFinite(v)) erros.push(`Ajuste ${n} (${def.rotulo}): informe o valor.`);
			else if (['custo_medio_alterar', 'ult_custo_alterar', 'preco_alterar'].includes(a.ajuste) && v < 0) erros.push(`Ajuste ${n} (${def.rotulo}): o valor não pode ser negativo.`);
			novo.valor = v;
		}
		if (def.custo) custo = true;
		if (a.ajuste === 'custo_engenharia') engenharia = true;
		ajustes.push(novo);
	});
	return { ajustes, erros, custo, engenharia };
}

/* ------------------------------------------------------------------ cálculo das linhas */

const chaveDe = (r) => `${r.produto}-${r.item}`;

/** Valores mostrados (na unidade da linha). */
function valores(e, podeCusto) {
	const preco = reajuste.precoUnidade(e);
	return {
		custo: podeCusto ? e.custo : null, ult_custo: podeCusto ? e.ultCusto : null, preco,
		lbv: calculo.arredondar(e.lbv, 4), lbc: calculo.arredondar(e.lbc, 4), comp: calculo.arredondar(e.comp, 3),
		promocao: reajuste.precoUnidade(e, e.promocao), validade: e.validProm || '',
		desc_perc: calculo.arredondar(e.descPerc, 2), desc_valor: calculo.arredondar(e.descValor, 5), tem_desconto: e.temDesconto || e.descAlterado,
		preco_minimo: calculo.arredondar(Math.max(0, preco - e.descValor), 7),
	};
}

/** Linha da prévia (antes → depois) de um registro da carga. */
function linhaPrevia(r, ctx, tabela, ajustes, { podeCusto, engenharia }) {
	if (!ctx) return null;
	const inicial = reajuste.estadoInicial(ctx, { tabela, unidade: { item: r.item, sigla: r.sigla, fator: num(r.fator) || 1 }, engenharia: engenharia ? (engenharia.has(Number(r.produto)) ? engenharia.get(Number(r.produto)) : null) : null });
	if (!inicial) return null;
	const chave = chaveDe(r);
	const final = reajuste.aplicarAjustes(inicial, ajustes, { chave, podeCusto });
	const alterados = reajuste.camposAlterados(inicial, final);
	return {
		chave, codigo: helper.verificarCodificarPk(r.produto), produto: Number(r.produto), descricao: r.descricao, referencia: r.referencia || '', ident2: r.ident2 || '',
		marca: r.marca || '', ncm: r.ncm || '', ativo: r.ativo, unidade: r.sigla || '', fator: num(r.fator) || 1,
		indexado: inicial.indexado ? 'S' : 'N', indice: inicial.indice, regra: inicial.regra, base: inicial.base,
		antes: valores(inicial, podeCusto), depois: valores(final, podeCusto), alterados,
		variacao: alterados.includes('preco') ? reajuste.variacao(inicial.preco, final.preco) : 0,
		avisos: [...new Set(final.avisos)], _inicial: inicial, _final: final, _ctx: ctx,
	};
}

/** Calcula as linhas de uma lista de registros da carga, em lotes (contexto do serviço numa leitura por lote). */
async function calcular(registros, tabela, ajustes, opcoes) {
	const saida = [];
	for (let i = 0; i < registros.length; i += LOTE) {
		const lote = registros.slice(i, i + LOTE);
		const codigos = lote.map((r) => Number(r.produto));
		const ctxs = await precos.tabelas.contexto(codigos);
		let engenharia = null;
		if (opcoes.usaEngenharia) {
			const ind = ctxs.size ? [...ctxs.values()][0].indice : 0;
			engenharia = await reajuste.custoEngenharia(codigos, { indice: ind });
		}
		for (const r of lote) {
			const l = linhaPrevia(r, ctxs.get(Number(r.produto)), tabela, ajustes, { ...opcoes, engenharia });
			if (l) saida.push(l);
		}
	}
	return saida;
}

const publica = (l) => { const { _inicial, _final, _ctx, ...resto } = l; return resto; };

/** Lê o corpo comum (tabela, filtros, ajustes) e responde o erro se houver. Devolve o contexto do pedido ou null. */
async function lerPedido(req, res, perm) {
	const corpo = req.body || {};
	const tabela = await tabelaVisivel(req, corpo.tabela);
	if (!tabela) { res.status(422).json({ message: 'Escolha a tabela de preços (só as tabelas liberadas para você).' }); return null; }
	const norm = await normalizarAjustes(corpo.ajustes);
	if (norm.erros.length) { res.status(422).json({ message: `Corrija os ajustes:<br>• ${norm.erros.join('<br>• ')}`, erros: norm.erros }); return null; }
	if (norm.custo && !perm.custos) { negar(res, 'ver e alterar custos de produtos', CAMINHO_009(PERMISSAO_CUSTOS, 'Visualizar custos')); return null; }
	let carga;
	try { carga = await cargaSql(req, tabela.codigo, corpo.filtros || {}); } catch (erro) {
		if (erro instanceof ErroFiltro || erro.status === 422) { res.status(422).json({ message: erro.message, erros: [erro.message] }); return null; }
		throw erro;
	}
	return { corpo, tabela, ajustes: norm.ajustes, usaEngenharia: norm.engenharia, carga };
}

async function todasAsLinhas(pedido, perm, extraWhere = '', extraRepl = {}) {
	const { carga } = pedido;
	const registros = await consultar(`${SELECT} ${carga.from} WHERE ${carga.where}${extraWhere} ORDER BY TRIM(p.DESCRICAO), p.CODIGO LIMIT ${LIMITE_LINHAS + 1}`, { ...carga.repl, ...extraRepl });
	if (registros.length > LIMITE_LINHAS) throw Object.assign(new Error(`São mais de ${LIMITE_LINHAS.toLocaleString('pt-BR')} produtos; refine os filtros.`), { status: 422 });
	return calcular(registros, pedido.tabela.codigo, pedido.ajustes, { podeCusto: perm.custos, usaEngenharia: pedido.usaEngenharia });
}

/** Resumo da efetivação. */
async function resumir(linhas, tabela, opcoes = {}) {
	const alteradas = linhas.filter((l) => l.alterados.length);
	const produtos = new Set(alteradas.map((l) => l.produto));
	const custos = alteradas.filter((l) => l.alterados.includes('custo'));
	const comPreco = alteradas.filter((l) => l.alterados.includes('preco') && l.antes.preco > 0);
	const dependentes = await reajuste.dependentesDaTabela(tabela.codigo);
	const zerados = alteradas.filter((l) => l.antes.preco > 0 && !(l.depois.preco > 0)).map((l) => `${l.codigo} - ${l.descricao}`);
	return {
		linhas: linhas.length, alteradas: alteradas.length, produtos: produtos.size, custos_alterados: custos.length,
		precos_alterados: alteradas.filter((l) => l.alterados.includes('preco')).length,
		promocoes_alteradas: alteradas.filter((l) => l.alterados.includes('promocao') || l.alterados.includes('validade')).length,
		descontos_alterados: alteradas.filter((l) => l.alterados.includes('desconto')).length,
		margens_alteradas: alteradas.filter((l) => l.alterados.includes('margem')).length,
		variacao_media: comPreco.length ? comPreco.reduce((s, l) => s + num(l.variacao), 0) / comPreco.length : null,
		total_antes: alteradas.reduce((s, l) => s + l.antes.preco, 0), total_depois: alteradas.reduce((s, l) => s + l.depois.preco, 0),
		dependentes: dependentes.map((d) => ({ codigo: d.codigo, descricao: d.descricao, reajuste: d.tipo === 'VALOR' ? `+ R$ ${num(d.valor).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}` : `${num(d.percentual).toLocaleString('pt-BR')}%`, ativo: d.ativo })),
		atualizar_dependentes: opcoes.dependentes !== false,
		avisos: alteradas.filter((l) => l.avisos.length).length, zerados: zerados.slice(0, 30), qtd_zerados: zerados.length,
		limite_na_hora: limiteNaHora(), segundo_plano: produtos.size > limiteNaHora(),
	};
}

/* ------------------------------------------------------------------ rotas */

/** GET /preco/reajuste/opcoes */
module.exports.opcoes = async function (req, res) {
	try {
		const perm = await exigir(req, res);
		if (!perm) return;
		const [tabelas, deps, marcas, grupos, subgrupos, categorias, unidades, niveis, margens] = await Promise.all([
			consultar(`SELECT t.CODIGO codigo, TRIM(t.DESCRICAO) descricao, t.ATIVO ativo, COALESCE(t.TABELA_BASE_ID, 0) base, t.PADRAO padrao
				FROM tab_precos t WHERE 1 = 1${condicaoVisivel(req)} ORDER BY t.ATIVO DESC, t.DESCRICAO`),
			consultar('SELECT TABELA_BASE_ID base, COUNT(*) qtd, GROUP_CONCAT(TRIM(DESCRICAO) ORDER BY DESCRICAO SEPARATOR \', \') nomes FROM tab_precos WHERE COALESCE(TABELA_BASE_ID, 0) <> 0 GROUP BY TABELA_BASE_ID'),
			consultar('SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM cad_pmar ORDER BY DESCRICAO'),
			consultar('SELECT CODIGO valor, TRIM(NOME) texto FROM cad_pgru ORDER BY NOME'),
			consultar("SELECT CONCAT(s.COD_GRUPO, ':', s.CODIGO) valor, CONCAT(TRIM(g.NOME), ' › ', TRIM(s.DESCRICAO)) texto FROM subgrupos s JOIN cad_pgru g ON g.CODIGO = s.COD_GRUPO ORDER BY g.NOME, s.DESCRICAO"),
			consultar('SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM cad_categ ORDER BY DESCRICAO'),
			consultar('SELECT CODIGO valor, CONCAT(TRIM(SIGLA), \' - \', TRIM(DESCRICAO)) texto FROM cad_unid ORDER BY SIGLA'),
			consultar("SELECT DISTINCT NIVEL valor FROM prod_tabprecos WHERE NIVEL IS NOT NULL AND TRIM(NIVEL) <> '' ORDER BY NIVEL"),
			consultar("SELECT CODIGO codigo, TRIM(DESCRICAO) descricao, PERC perc FROM comp_margem WHERE ATIVO = 'S' OR ATIVO IS NULL ORDER BY DESCRICAO"),
		]);
		const porBase = new Map(deps.map((d) => [Number(d.base), d]));
		res.json({
			tabelas: tabelas.map((t) => ({ ...t, codigo: helper.verificarCodificarPk(t.codigo), dependentes: porBase.has(Number(t.codigo)) ? Number(porBase.get(Number(t.codigo)).qtd) : 0, nomes_dependentes: porBase.has(Number(t.codigo)) ? porBase.get(Number(t.codigo)).nomes : '' })),
			marcas, grupos, subgrupos, categorias, unidades,
			niveis: [...new Set(['A', 'B', 'C', 'D', 'E', ...niveis.map((n) => String(n.valor).trim())])].map((v) => ({ valor: v, texto: v })),
			margens: margens.map((m) => ({ ...m, perc: num(m.perc) })),
			ajustes: Object.entries(reajuste.AJUSTES).map(([chave, a]) => ({ chave, rotulo: a.rotulo, modos: a.modos, custo: !!a.custo })),
			permissoes: { custos: perm.custos, precos: perm.precos }, limite_na_hora: limiteNaHora(),
		});
	} catch (erro) {
		console.error('Reajuste de preços (opções):', erro);
		res.status(500).json({ message: 'Erro ao carregar as opções do reajuste.' });
	}
};

/** GET /preco/reajuste/colunas */
module.exports.catalogoColunas = async function (req, res) {
	res.json({ colunas: colunasGrid.catalogoPublico(COLUNAS), padrao: colunasGrid.colunasPadrao(COLUNAS) });
};

/** GET /preco/reajuste/notas — notas de entrada (empresas liberadas), para o modal de busca. */
module.exports.notas = async function (req, res) {
	try {
		if (!(await exigir(req, res))) return;
		const q = req.query;
		const repl = {};
		let where = "t.ENT_SAI = 'E' AND n.CANCELADA = 'N'" + await filiais.condicao(req, 'n.FILIAL');
		const texto = String(q.texto || '').trim();
		if (texto) {
			repl.like = `%${texto}%`;
			repl.n = /^\d+$/.test(texto) ? Number(texto) : -1;
			where += ' AND (n.NUMERO_NF = :n OR n.CODIGO = :n OR f.RAZAO_SOCIAL LIKE :like OR f.NOME_FANTASIA LIKE :like)';
		}
		const from = `FROM ${P()}_principal.cad_nf n JOIN ${P()}_principal.transacoes t ON t.CODIGO = n.TRANSACAO AND t.FILIAL = n.FILIAL
			LEFT JOIN cad_forn f ON n.CLI_FOR = 'F' AND f.CODIGO = n.CODIGO_CLI_FOR`;
		const [{ total }] = await consultar(`SELECT COUNT(*) total ${from} WHERE ${where}`, repl);
		const limite = Math.min(50, Math.max(1, parseInt(q.limit, 10) || 20));
		const offset = Math.max(0, parseInt(q.offset, 10) || 0);
		const data = await consultar(`SELECT n.CODIGO codigo, n.NUMERO_NF numero, n.SERIE serie, n.DATA_EMISSAO data, n.FILIAL filial, n.TOTAL_NF total,
				TRIM(t.NOME) transacao, TRIM(COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), f.RAZAO_SOCIAL)) fornecedor,
				(SELECT COUNT(DISTINCT mp.PRODUTO) FROM ${P()}_principal.mvto_produtos mp WHERE mp.CHAVE_MVTO = n.CODIGO) produtos
			${from} WHERE ${where} ORDER BY n.CODIGO DESC LIMIT ${limite} OFFSET ${offset}`, repl);
		res.json({ total: Number(total), data });
	} catch (erro) {
		console.error('Reajuste de preços (notas):', erro);
		res.status(500).json({ message: 'Erro ao buscar as notas de entrada.' });
	}
};

/** POST /preco/reajuste/previa — { tabela, filtros, ajustes, opcoes, offset, limit, ordem, localizar, chaves, somente_alteradas, resumo, somente_total } */
module.exports.previa = async function (req, res) {
	try {
		const perm = await exigir(req, res);
		if (!perm) return;
		const pedido = await lerPedido(req, res, perm);
		if (!pedido) return;
		const { corpo, carga } = pedido;
		let extra = '';
		const extraRepl = {};
		const localizar = String(corpo.localizar || '').trim();
		if (localizar) {
			extra += ' AND (p.DESCRICAO LIKE :loc OR p.NUM_ORIGINAL LIKE :loc OR p.OUTRO_COD LIKE :loc OR p.CODIGO = :locn)';
			extraRepl.loc = `%${localizar}%`;
			extraRepl.locn = /^\d+$/.test(localizar) ? Number(localizar) : -1;
		}
		if (Array.isArray(corpo.chaves)) {
			const pares = corpo.chaves.slice(0, 1000).map((c) => String(c).split('-').map(Number)).filter((x) => x.length === 2 && x[0] && x[1]);
			extra += pares.length ? ` AND (${pares.map((_, i) => `(p.CODIGO = :ch${i}p AND u.ITEM = :ch${i}i)`).join(' OR ')})` : ' AND 1 = 0';
			pares.forEach(([p, i], n) => { extraRepl[`ch${n}p`] = p; extraRepl[`ch${n}i`] = i; });
		}
		if (corpo.somente_total) {
			const [{ total }] = await consultar(`SELECT COUNT(*) total ${carga.from} WHERE ${carga.where}${extra}`, { ...carga.repl, ...extraRepl });
			return res.json({ total: Number(total) });
		}
		const base = { custos_bloqueados: !perm.custos, permissoes: { custos: perm.custos, precos: perm.precos } };
		if (corpo.resumo || corpo.somente_alteradas || corpo.todas) {
			const todas = await todasAsLinhas(pedido, perm, extra, extraRepl);
			const lista = corpo.somente_alteradas ? todas.filter((l) => l.alterados.length) : todas;
			const limite = corpo.todas ? lista.length : Math.min(100, Math.max(1, parseInt(corpo.limit, 10) || 25));
			const offset = corpo.todas ? 0 : Math.max(0, parseInt(corpo.offset, 10) || 0);
			return res.json({
				...base, total: lista.length, data: lista.slice(offset, offset + limite).map(publica),
				resumo: corpo.resumo ? await resumir(todas, pedido.tabela, corpo.opcoes || {}) : undefined,
			});
		}
		const [{ total }] = await consultar(`SELECT COUNT(*) total ${carga.from} WHERE ${carga.where}${extra}`, { ...carga.repl, ...extraRepl });
		let ordem = 'TRIM(p.DESCRICAO) ASC, p.CODIGO ASC';
		const pedida = Array.isArray(corpo.ordem) ? corpo.ordem[0] : null;
		if (pedida && ORDENS[pedida.campo] && (pedida.campo !== 'custo' || perm.custos)) ordem = `${ORDENS[pedida.campo]} ${String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC'}, p.CODIGO ASC`;
		const limite = Math.min(100, Math.max(1, parseInt(corpo.limit, 10) || 25));
		const offset = Math.max(0, parseInt(corpo.offset, 10) || 0);
		const registros = await consultar(`${SELECT} ${carga.from} WHERE ${carga.where}${extra} ORDER BY ${ordem} LIMIT ${limite} OFFSET ${offset}`, { ...carga.repl, ...extraRepl });
		const linhas = await calcular(registros, pedido.tabela.codigo, pedido.ajustes, { podeCusto: perm.custos, usaEngenharia: pedido.usaEngenharia });
		res.json({ ...base, total: Number(total), data: linhas.map(publica) });
	} catch (erro) {
		if (erro.status === 422) return res.status(422).json({ message: erro.message });
		console.error('Reajuste de preços (prévia):', erro);
		res.status(500).json({ message: 'Erro ao montar a prévia do reajuste.' });
	}
};

/* ------------------------------------------------------------------ efetivar */

const brl = (v, casas = 4) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: casas });
const pct = (v) => `${Number(v || 0).toLocaleString('pt-BR', { maximumFractionDigits: 3 })}%`;
const dataBr = (d) => (d ? String(d).split('-').reverse().join('/') : '(sem validade)');

/** Grava um produto (refaz a conta dentro da transação) e devolve o que a auditoria precisa. */
async function processar(r, { tabela, ajustes, opcoes, podeCusto, usaEngenharia, usuario, transaction }) {
	const ctx = await precos.tabelas.contexto(r.produto, { transaction });
	if (!ctx) return null;
	const eng = usaEngenharia ? await reajuste.custoEngenharia([r.produto], { transaction, indice: ctx.indice }) : null;
	const inicial = reajuste.estadoInicial(ctx, { tabela, unidade: { item: r.item, sigla: r.sigla, fator: num(r.fator) || 1 }, engenharia: eng ? (eng.has(r.produto) ? eng.get(r.produto) : null) : null });
	if (!inicial) return null;
	const final = reajuste.aplicarAjustes(inicial, ajustes, { chave: `${r.produto}-${r.item}`, podeCusto });
	const alterados = reajuste.camposAlterados(inicial, final);
	if (!alterados.length) return null;
	const plano = reajuste.planejar(ctx, inicial, final, { dependentes: opcoes.dependentes !== false });
	const gravado = await reajuste.gravar(ctx, inicial, final, plano, { transaction, usuario, compostos: !!opcoes.compostos });
	// auditoria: custo, a tabela da linha (com promoção, validade, margem e desconto da unidade) e cada outra tabela gravada
	const antes = {};
	const depois = {};
	const rotulos = {};
	const por = (campo, rotulo, a, d) => { rotulos[campo] = rotulo; antes[campo] = a; depois[campo] = d; };
	if (plano.custoMudou) por('custo_medio', 'Custo médio', brl(inicial.custo), brl(final.custo));
	if (plano.ultMudou) por('ult_custo', 'Último custo', brl(inicial.ultCusto), brl(final.ultCusto));
	for (const n of plano.novas.filter((x) => x.alterou)) {
		por(`preco_${n.tabela}`, `Preço - ${n.descricao}`, brl(n.antes.preco), brl(n.depois.preco));
		por(`lbv_${n.tabela}`, `LBV - ${n.descricao}`, pct(n.antes.lbv), pct(n.depois.lbv));
		if (Math.abs(n.antes.promocao - n.depois.promocao) > 1e-7) por(`promocao_${n.tabela}`, `Promoção - ${n.descricao}`, brl(n.antes.promocao), brl(n.depois.promocao));
	}
	const nomeTabela = (ctx.linhas.find((l) => Number(l.TABELA) === tabela) || {}).TAB_DESCRICAO || `Tabela ${tabela}`;
	if (alterados.includes('validade')) por(`validade_${tabela}`, `Validade da promoção - ${nomeTabela}`, dataBr(inicial.validProm), dataBr(final.validProm));
	if (alterados.includes('margem')) por(`margem_${tabela}`, `Margem adicional - ${nomeTabela}`, pct(inicial.comp), pct(final.comp));
	if (alterados.includes('desconto') && final.descAlterado) {
		por(`desconto_${tabela}_${r.item}`, `Desconto máximo (${r.sigla || 'unidade'}) - ${nomeTabela}`, `${pct(inicial.descPerc)} / ${brl(inicial.descValor)}`, `${pct(final.descPerc)} / ${brl(final.descValor)}`);
	}
	return {
		produto: r.produto, descricao: ctx.produto.descricao, antes, depois, rotulos, nomeTabela,
		tabelas: gravado.tabelas, compostos: gravado.compostos,
		linha: publica({ ...linhaSaida(r, inicial, final, alterados, podeCusto) }),
	};
}

function linhaSaida(r, inicial, final, alterados, podeCusto) {
	return {
		chave: `${r.produto}-${r.item}`, codigo: helper.verificarCodificarPk(r.produto), produto: Number(r.produto), descricao: r.descricao, unidade: r.sigla || '',
		referencia: r.referencia || '', marca: r.marca || '', antes: valores(inicial, podeCusto), depois: valores(final, podeCusto), alterados,
		variacao: alterados.includes('preco') ? reajuste.variacao(inicial.preco, final.preco) : 0, avisos: final.avisos,
	};
}

async function auditar(req, g, tabela, opcoes) {
	await auditoria.registrar(req, {
		tabela: 'cad_prod', entidade: 'Produto', registroId: g.produto, acao: 'A', antes: g.antes, depois: g.depois, rotulos: g.rotulos,
		descricao: `${g.descricao} - reajuste de preços na tabela ${g.nomeTabela}${opcoes.dependentes !== false ? ' (com as dependentes)' : ''}`,
	});
}

async function concluirNotificacao(id, situacao, titulo, mensagem) {
	await xlog.query('UPDATE avisoslog SET SITUACAO = :situacao, TITULO = :titulo, HISTORICO = :mensagem, VISUALIZADO_USUARIO = \'N\', USUARIO_ALERTADO = \'N\' WHERE ID = :id',
		{ replacements: { id, situacao, titulo: notificacao.texto(titulo, 150), mensagem: notificacao.texto(mensagem, 5000) } }).catch((e) => console.error('Reajuste (notificação):', e));
}

/** POST /preco/reajuste — { tabela, filtros, ajustes, opcoes: { dependentes, compostos } } */
module.exports.efetivar = async function (req, res) {
	try {
		const perm = await exigir(req, res);
		if (!perm) return;
		if (!perm.precos) return negar(res, 'alterar preços e promoções de produtos', CAMINHO_009(PERMISSAO_PRECOS, 'Preços/promoções do produto'));
		const pedido = await lerPedido(req, res, perm);
		if (!pedido) return;
		const opcoes = { dependentes: !(pedido.corpo.opcoes && pedido.corpo.opcoes.dependentes === false), compostos: !!(pedido.corpo.opcoes && pedido.corpo.opcoes.compostos) };
		if (!pedido.ajustes.length) return res.status(422).json({ message: 'Faça ao menos um ajuste na prévia antes de efetivar.' });
		const todas = await todasAsLinhas(pedido, perm);
		const vistos = new Set();
		const alteradas = todas.filter((l) => l.alterados.length && !vistos.has(l.produto) && vistos.add(l.produto));
		if (!alteradas.length) return res.status(422).json({ message: 'Nenhuma linha mudou com os ajustes: não há o que gravar.' });
		const zerados = alteradas.filter((l) => l.antes.preco > 0 && !(l.depois.preco > 0));
		if (zerados.length) {
			const lista = zerados.slice(0, 20).map((l) => `${l.codigo} - ${l.descricao}`);
			return res.status(422).json({ message: `O preço ficaria zerado em ${zerados.length} produto(s). Revise os ajustes:<br>• ${lista.join('<br>• ')}`, erros: lista });
		}
		const usuario = Number(req.userId) || 0;
		const tabela = pedido.tabela.codigo;
		const registros = alteradas.map((l) => ({ produto: l.produto, item: Number(l.chave.split('-')[1]), sigla: l.unidade, fator: l.fator, descricao: l.descricao, referencia: l.referencia, marca: l.marca }));
		const args = { tabela, ajustes: pedido.ajustes, opcoes, podeCusto: perm.custos, usaEngenharia: pedido.usaEngenharia, usuario };

		if (registros.length <= limiteNaHora()) {
			const gravados = await db_principal.transaction(async (transaction) => {
				const lista = [];
				for (const r of registros) {
					const g = await processar(r, { ...args, transaction });
					if (g) lista.push(g);
				}
				return lista;
			});
			for (const g of gravados) await auditar(req, g, pedido.tabela, opcoes);
			const tabelasGravadas = new Set(gravados.flatMap((g) => g.tabelas));
			return res.json({
				message: `${gravados.length} produto(s) reajustado(s) na tabela ${pedido.tabela.descricao}.`, segundo_plano: false,
				processados: gravados.length, tabelas: tabelasGravadas.size, compostos: new Set(gravados.flatMap((g) => g.compostos)).size,
				itens: gravados.map((g) => g.linha), tabela: pedido.tabela.descricao,
			});
		}

		const titulo = `Reajuste de preços de ${registros.length.toLocaleString('pt-BR')} produtos`;
		const id = await notificacao.criar(usuario, {
			tipo: 'PROCESSAMENTO', titulo, situacao: 'P', link: 'purchase/price_adjustment',
			mensagem: `Em processamento: tabela ${pedido.tabela.descricao}${opcoes.dependentes ? ', com as dependentes' : ''}${opcoes.compostos ? ', com os compostos' : ''}.`,
		});
		res.status(202).json({
			message: `São ${registros.length.toLocaleString('pt-BR')} produtos: o reajuste foi para segundo plano. O sino avisa quando terminar.`,
			segundo_plano: true, notificacao: id, processados: 0,
		});
		setImmediate(async () => {
			let ok = 0;
			const falhas = [];
			for (const r of registros) {
				try {
					const g = await db_principal.transaction((transaction) => processar(r, { ...args, transaction }));
					if (g) { ok++; await auditar(req, g, pedido.tabela, opcoes); }
				} catch (erro) {
					falhas.push(`${r.produto}: ${String((erro && erro.message) || erro).slice(0, 120)}`);
				}
			}
			await concluirNotificacao(id, falhas.length && !ok ? 'E' : 'C', `${titulo}: ${falhas.length ? 'concluído com falhas' : 'concluído'}`,
				`${ok} produto(s) reajustado(s) na tabela ${pedido.tabela.descricao}.${falhas.length ? ` Não processados (${falhas.length}): ${falhas.slice(0, 30).join('; ')}` : ''}`);
		});
	} catch (erro) {
		if (erro.status === 422) return res.status(422).json({ message: erro.message });
		console.error('Reajuste de preços (efetivar):', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao efetivar o reajuste. Nada foi gravado; os ajustes continuam na tela.' });
	}
};

module.exports._interno = { exigir, tabelaVisivel, cargaSql, calcular, normalizarAjustes, permissoes, SELECT, chaveDe, LIMITE_LINHAS, negar, CAMINHO_009, PERMISSAO_CUSTOS };
module.exports.LIMITE_NA_HORA = LIMITE_NA_HORA;
module.exports.PERMISSAO = PERMISSAO;
