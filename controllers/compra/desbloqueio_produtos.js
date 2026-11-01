const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const db_principal = require('../../databases/sq_principal');
const xlog = require('../../databases/sq_xlog');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const notificacao = require('../../utils/notificacao');
const bancoEmpresa = require('../../utils/banco_empresa');
const colunasGrid = require('../../utils/colunas_grid');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const { camposCompletos, permissaoDosCampos } = require('./produto_filtros');
const precos = require('../../services/precos');

/*
 * Compras > Custos e preços > Desbloqueio de produtos (VENDAS/RecalcPrecos.pas do desktop, permissão 302.01).
 * Produto bloqueado para recálculo (cad_prod.BLOQ_RECALC = 'S', marcado pela nota de entrada cuja transação manda
 * bloquear — services/precos/bloqueio.js) não entra em venda, compra, transferência nem permuta até ser liberado aqui.
 *
 *   GET  /preco/desbloqueio                 produtos (filtros da tela + filtro avançado de produtos), com o novo custo
 *   GET  /preco/desbloqueio/colunas         catálogo das colunas da grid
 *   GET  /preco/desbloqueio/:id/previa      custo (atual → novo, com a composição pela transação) e preços de cada tabela (antes → depois)
 *   POST /preco/desbloqueio/previa          prévia de vários produtos (exportação), até 500
 *   POST /preco/desbloqueio                 efetiva: modo 'desbloquear' (só BLOQ_RECALC = 'N') ou 'atualizar' (custo pela última
 *                                           compra com a regra completa da transação + preços de todas as tabelas + descontos
 *                                           + log de preços RC + histórico do custo + auditoria), opção de ajustar os compostos e
 *                                           ajustes manuais por produto ({ custo, precos: { tabela: preço } }).
 *                                           Até 500 produtos grava na hora (tudo ou nada); acima disso vai para segundo plano
 *                                           com notificação no sino (cada produto na sua transação).
 * Todo cálculo e gravação é do serviço único de preços (services/precos).
 */

const PERMISSAO = '302.01';
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos &gt; 302 - Recálculo de custos, preços e lucros';
// Até 500 produtos a gravação é na hora; acima, segundo plano (PRECOS_LIMITE_NA_HORA no .env só para testes)
const LIMITE_NA_HORA = 500;
const limiteNaHora = () => Number(process.env.PRECOS_LIMITE_NA_HORA) || LIMITE_NA_HORA;
const LIMITE_SEGUNDO_PLANO = 20000;

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements = {}) => publico.query(sql, { replacements, type: QueryTypes.SELECT });
const num = (v) => Number(v) || 0;
const data = (v) => {
	const t = String(v || '').slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) && !/^(0000|1899)/.test(t) ? t : '';
};

/** Colunas da grid (tela "produtos_desbloqueio"): dados calculados pela API, sem SQL. */
const COLUNAS = {
	produto: { rotulo: 'Produto', tipo: 'produto', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
	codigo: { rotulo: 'Código', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
	custo_atual: { rotulo: 'Custo médio atual', tipo: 'moeda', padrao: true, dado: 'custo_atual', ordem: 'custo' },
	novo_custo: { rotulo: 'Novo custo', tipo: 'novo_custo', padrao: true, dado: 'novo_custo' },
	variacao: { rotulo: 'Variação', tipo: 'variacao', padrao: true, dado: 'variacao' },
	ultima_compra: { rotulo: 'Última compra', tipo: 'ultima_compra', padrao: true, dado: 'ultima_compra', ordem: 'ult_compra' },
	fornecedor: { rotulo: 'Fornecedor da compra', tipo: 'texto', dado: 'fornecedor' },
	transacao: { rotulo: 'Transação da compra', tipo: 'texto', dado: 'transacao' },
	ult_recalc: { rotulo: 'Último recálculo', tipo: 'data', padrao: true, dado: 'ult_recalc', ordem: 'ult_recalc' },
	situacao: { rotulo: 'Situação', tipo: 'situacao', padrao: true, dado: 'bloqueado' },
	referencia: { rotulo: 'Referência', tipo: 'texto', dado: 'referencia' },
	marca: { rotulo: 'Marca', tipo: 'texto', dado: 'marca', ordem: 'marca' },
};
const ORDENS = { descricao: 'TRIM(p.DESCRICAO)', codigo: 'p.CODIGO', custo: 'p.CUSTO_MEDIO', ult_compra: 'p.ULT_COMPRA', ult_recalc: 'p.ULT_RECALC', marca: 'TRIM(m.DESCRICAO)' };

module.exports.colunas = () => COLUNAS;
module.exports.permitido = async () => () => true;

async function exigir(req, res) {
	if (await helper.verificarPermissao(PERMISSAO, req.userId)) return true;
	res.status(403).json({
		message: `Você não tem permissão para desbloquear produtos para recálculo de preço.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar Acessar (${PERMISSAO})</small>`,
	});
	return false;
}

/** WHERE dos filtros da tela + filtro avançado de produtos. Lança ErroFiltro. */
async function filtrosSql(q, req) {
	const where = ['p.CODIGO <> 0'];
	const repl = {};
	const busca = String(q.texto || '').trim();
	if (busca) {
		busca.replace(/"/g, '').split(/\s+/).filter(Boolean).slice(0, 8).forEach((palavra, i) => {
			repl[`t${i}`] = `%${palavra}%`;
			const porCodigo = /^\d+$/.test(palavra) ? ` OR p.CODIGO = :c${i}` : '';
			if (porCodigo) repl[`c${i}`] = Number(helper.verificarDecodificarPk(palavra));
			where.push(`(p.DESCRICAO LIKE :t${i} OR p.NUM_ORIGINAL LIKE :t${i} OR p.NUM_FABRICANTE LIKE :t${i} OR p.OUTRO_COD LIKE :t${i} OR m.DESCRICAO LIKE :t${i}${porCodigo})`);
		});
	}
	const situacao = q.situacao === undefined ? 'B' : String(q.situacao);
	if (situacao === 'B') where.push("p.BLOQ_RECALC = 'S'");
	if (situacao === 'L') where.push("COALESCE(p.BLOQ_RECALC, 'N') <> 'S'");
	if (data(q.compra_inicio)) { where.push('p.ULT_COMPRA >= :ci'); repl.ci = data(q.compra_inicio); }
	if (data(q.compra_fim)) { where.push('p.ULT_COMPRA <= :cf'); repl.cf = data(q.compra_fim); }
	if (['S', 'N'].includes(q.ativo)) { where.push('p.ATIVO = :ativo'); repl.ativo = q.ativo; }
	if (q.avancado) {
		const avancado = compilar(q.avancado, await camposCompletos(), { permitido: await permissaoDosCampos(req) });
		if (avancado.sql) { where.push(avancado.sql); Object.assign(repl, avancado.repl); }
	}
	return { sql: where.join(' AND '), repl };
}

const FROM = 'FROM cad_prod p LEFT JOIN cad_pmar m ON m.CODIGO = p.MARCA AND p.MARCA <> 0';

/** Linha da grid/prévia de um produto, com o novo custo pela última compra. */
async function linhaDoProduto(p, ctx) {
	const r = await precos.custoMedio.novoCustoPelaUltimaCompra(p.codigo, { ctx });
	const c = r && r.compra;
	return {
		codigo: helper.verificarCodificarPk(p.codigo), descricao: p.descricao, referencia: p.referencia || '', marca: p.marca || '',
		bloqueado: p.bloqueado === 'S' ? 'S' : 'N', ativo: p.ativo,
		custo_atual: num(p.custo), novo_custo: r ? r.novoCusto : num(p.custo), variacao: r && r.variacao !== null ? r.variacao : null,
		manual: r ? r.manual : false, sem_compra: !c,
		ultima_compra: c ? data(c.data) : data(p.ult_compra), nota: c ? `${c.serie ? `${c.serie}-` : ''}${c.numero_nf}` : '', nota_id: c ? c.chave : null,
		fornecedor: c ? (c.fornecedor || '') : '', transacao: c ? `${c.transacao_id} - ${String(c.transacao || '').trim()}` : '',
		regra_custo: c ? c.custo : '', ult_recalc: data(p.ult_recalc),
	};
}

const SELECT = `SELECT p.CODIGO codigo, TRIM(p.DESCRICAO) descricao, TRIM(p.NUM_ORIGINAL) referencia, TRIM(m.DESCRICAO) marca, p.CUSTO_MEDIO custo,
	p.ULT_COMPRA ult_compra, p.ULT_RECALC ult_recalc, p.BLOQ_RECALC bloqueado, p.ATIVO ativo`;

/** GET /preco/desbloqueio */
module.exports.index = async function (req, res) {
	try {
		if (!(await exigir(req, res))) return;
		const q = req.query;
		let filtro;
		try { filtro = await filtrosSql(q, req); } catch (erro) {
			if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
			throw erro;
		}
		const [{ total }] = await consultar(`SELECT COUNT(*) total ${FROM} WHERE ${filtro.sql}`, filtro.repl);
		if (q.somente_total) return res.json({ total: Number(total) });
		let ordem = 'p.ULT_COMPRA DESC, TRIM(p.DESCRICAO) ASC';
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			if (pedida && ORDENS[pedida.campo]) ordem = `${ORDENS[pedida.campo]} ${String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC'}, p.CODIGO ASC`;
		} catch (e) { /* ordem padrão */ }
		const limite = Math.min(100, Math.max(1, parseInt(q.limit, 10) || 25));
		const offset = Math.max(0, parseInt(q.offset, 10) || 0);
		const linhas = await consultar(`${SELECT} ${FROM} WHERE ${filtro.sql} ORDER BY ${ordem} LIMIT ${limite} OFFSET ${offset}`, filtro.repl);
		const ctxs = await precos.tabelas.contexto(linhas.map((l) => l.codigo));
		const data = [];
		for (const l of linhas) data.push(await linhaDoProduto(l, ctxs.get(Number(l.codigo))));
		res.json({ total: Number(total), data });
	} catch (erro) {
		console.error('Desbloqueio de produtos (listagem):', erro);
		res.status(500).json({ message: 'Erro ao carregar os produtos.' });
	}
};

/** GET /preco/desbloqueio/colunas */
module.exports.catalogoColunas = async function (req, res) {
	res.json({ colunas: colunasGrid.catalogoPublico(COLUNAS), padrao: colunasGrid.colunasPadrao(COLUNAS) });
};

/** Prévia de um produto: custo e preços de cada tabela, antes → depois. */
async function previaDoProduto(codigo, { modo = 'atualizar', ajuste = null } = {}) {
	const ctx = await precos.tabelas.contexto(codigo);
	if (!ctx) return null;
	const custo = await precos.custoMedio.novoCustoPelaUltimaCompra(codigo, { ctx });
	const novoCusto = ajuste && ajuste.custo !== undefined && ajuste.custo !== '' && ajuste.custo !== null ? num(ajuste.custo) : custo.novoCusto;
	const tabelas = modo === 'desbloquear' ? [] : precos.tabelas.recalcular(ctx, novoCusto, { precosManuais: (ajuste && ajuste.precos) || {} });
	return {
		codigo: helper.verificarCodificarPk(codigo), descricao: ctx.produto.descricao, bloqueado: ctx.produto.bloqueado ? 'S' : 'N',
		indexado: ctx.produto.indexado ? 'S' : 'N', indice: ctx.indice, casas: ctx.casas,
		custo: {
			atual: ctx.produto.custo, anterior: custo.custoAnterior, calculado: custo.novoCusto, novo: novoCusto, ajustado: novoCusto !== custo.novoCusto,
			variacao: ctx.produto.custo > 0 ? ((novoCusto - ctx.produto.custo) / ctx.produto.custo) * 100 : null,
			manual: custo.manual, estoque: custo.estoque, componentes: custo.componentes,
			compra: custo.compra ? {
				chave: custo.compra.chave, data: data(custo.compra.data), nota: `${custo.compra.serie ? `${custo.compra.serie}-` : ''}${custo.compra.numero_nf}`,
				fornecedor: custo.compra.fornecedor, transacao: `${custo.compra.transacao_id} - ${String(custo.compra.transacao || '').trim()}`,
				regra: custo.compra.custo, media: custo.compra.atual_custo === 'M', quantidade: num(custo.compra.quantidade),
			} : null,
		},
		tabelas: tabelas.map((t) => ({
			tabela: t.tabela, descricao: t.descricao, regra: t.regra, base: t.base, composicao: t.comp, manual: t.manual,
			antes: t.antes, depois: t.depois, alterou: t.alterou,
		})),
	};
}

/** GET /preco/desbloqueio/:id/previa */
module.exports.previa = async function (req, res) {
	try {
		if (!(await exigir(req, res))) return;
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const r = codigo ? await previaDoProduto(codigo) : null;
		if (!r) return res.status(404).json({ message: 'Produto não encontrado.' });
		res.json(r);
	} catch (erro) {
		console.error('Desbloqueio de produtos (prévia):', erro);
		res.status(500).json({ message: 'Erro ao montar a prévia do produto.' });
	}
};

/** Códigos da seleção: { codigos: [...] } ou { filtros: {...} } (todos os filtrados). */
async function codigosDaSelecao(selecao, req) {
	if (selecao && Array.isArray(selecao.codigos)) {
		return [...new Set(selecao.codigos.map((c) => Number(helper.verificarDecodificarPk(c)) || 0).filter(Boolean))];
	}
	if (selecao && selecao.filtros && typeof selecao.filtros === 'object') {
		const filtro = await filtrosSql(selecao.filtros, req);
		const linhas = await consultar(`SELECT p.CODIGO c ${FROM} WHERE ${filtro.sql} ORDER BY p.CODIGO LIMIT ${LIMITE_SEGUNDO_PLANO + 1}`, filtro.repl);
		return linhas.map((l) => Number(l.c));
	}
	return [];
}

/** POST /preco/desbloqueio/previa — prévia de vários produtos (exportação). */
module.exports.previaVarios = async function (req, res) {
	try {
		if (!(await exigir(req, res))) return;
		const corpo = req.body || {};
		let codigos;
		try { codigos = await codigosDaSelecao(corpo.selecao, req); } catch (erro) {
			if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message });
			throw erro;
		}
		if (!codigos.length) return res.status(422).json({ message: 'Escolha os produtos (marque na grid ou use todos os filtrados).' });
		if (codigos.length > limiteNaHora()) return res.status(422).json({ message: `A prévia vai até ${limiteNaHora()} produtos. Refine os filtros.` });
		const modo = corpo.modo === 'desbloquear' ? 'desbloquear' : 'atualizar';
		const ajustes = corpo.ajustes && typeof corpo.ajustes === 'object' ? corpo.ajustes : {};
		const itens = [];
		for (const c of codigos) {
			const r = await previaDoProduto(c, { modo, ajuste: ajustes[c] || ajustes[helper.verificarCodificarPk(c)] || null });
			if (r) itens.push(r);
		}
		res.json({ total: itens.length, modo, itens });
	} catch (erro) {
		console.error('Desbloqueio de produtos (prévia de vários):', erro);
		res.status(500).json({ message: 'Erro ao montar a prévia.' });
	}
};

const brl = (v, casas = 4) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: casas });

/** Desbloqueia (e atualiza) um produto dentro da transação; devolve o registro para a auditoria. */
async function processarProduto(codigo, { modo, compostos, ajuste, usuario, transaction }) {
	const ctx = await precos.tabelas.contexto(codigo, { transaction });
	if (!ctx) return null;
	const antes = {
		bloqueado: ctx.produto.bloqueado ? 'S' : 'N', custo_medio: brl(ctx.produto.custo), ult_recalc: data(ctx.produto.ultRecalc),
		...Object.fromEntries(ctx.linhas.map((l) => [`preco_${l.TABELA}`, brl(l.PRECO)])),
	};
	const rotulos = { bloqueado: 'Bloqueado para recálculo', custo_medio: 'Custo médio', ult_recalc: 'Último recálculo', ...Object.fromEntries(ctx.linhas.map((l) => [`preco_${l.TABELA}`, `Preço - ${l.TAB_DESCRICAO}`])) };
	if (modo === 'desbloquear') {
		await precos.custoMedio.gravarCusto({ produto: codigo, bloqueado: false }, { transaction, origem: 'RC' });
		return { ctx, antes, depois: { ...antes, bloqueado: 'N' }, rotulos, compostos: [] };
	}
	const r = await precos.custoMedio.novoCustoPelaUltimaCompra(codigo, { transaction, ctx });
	const novoCusto = ajuste && ajuste.custo !== undefined && ajuste.custo !== null && ajuste.custo !== '' ? num(ajuste.custo) : r.novoCusto;
	const comp = r.componentes || {};
	const historico = r.compra ? {
		FATURAMENTO_ID: r.compra.chave, QUANTIDADE: comp.quantidade || 0, VALOR_DESCONTO: comp.desconto || 0, VALOR_UNITARIO: comp.unitario || 0,
		VALOR_CUSTO_ATUAL: comp.unitario || 0, VALOR_CUSTO_MEDIO_ATUAL: ctx.produto.custo, VALOR_COFINS: comp.cofins || 0, VALOR_PIS: comp.pis || 0,
		VALOR_ICMS: comp.icms || 0, VALOR_ICMS_RECOLHIDO: comp.recol || 0, VALOR_ICMS_ST: comp.st || 0, VALOR_IPI: comp.ipi || 0,
		VALOR_OUTRAS_DESPESAS: comp.outras || 0, VALOR_FRETE: comp.frete || 0, VALOR_SEGURO: comp.seguro || 0, VALOR_CUSTO_MEDIO_NOVO: novoCusto,
		VALOR_DIFAL: comp.difal || 0, ESTOQUE_ATUAL: r.estoque || 0,
	} : { VALOR_CUSTO_MEDIO_ATUAL: ctx.produto.custo, VALOR_CUSTO_MEDIO_NOVO: novoCusto };
	const { novas } = await precos.atualizarCustoEPrecos({
		produto: codigo, novoCusto, precosManuais: (ajuste && ajuste.precos) || {}, desbloquear: true, ultRecalc: true, historico,
	}, { transaction, usuario, origem: 'RC' });
	let atualizadosCompostos = [];
	if (compostos) atualizadosCompostos = (await precos.custoMedio.atualizarCompostos(codigo, { transaction, usuario })).atualizados;
	const hoje = new Date();
	const depois = {
		...antes, ...Object.fromEntries(novas.map((n) => [`preco_${n.tabela}`, brl(n.depois.preco)])),
		bloqueado: 'N', custo_medio: brl(novoCusto),
		ult_recalc: `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}-${String(hoje.getDate()).padStart(2, '0')}`,
	};
	return { ctx, antes, depois, rotulos, compostos: atualizadosCompostos };
}

async function auditar(req, resultado, modo, compostos) {
	await auditoria.registrar(req, {
		tabela: 'cad_prod', entidade: 'Produto', registroId: resultado.ctx.produto.codigo, acao: 'A',
		antes: resultado.antes, depois: resultado.depois, rotulos: resultado.rotulos,
		descricao: `${resultado.ctx.produto.descricao} - desbloqueio de produtos (${modo === 'desbloquear' ? 'apenas desbloquear' : 'desbloquear e atualizar'}${compostos ? ', com os compostos' : ''})`,
	});
}

/** Lê e valida o corpo da efetivação. */
function lerCorpo(corpo) {
	const modo = corpo.modo === 'desbloquear' ? 'desbloquear' : (corpo.modo === 'atualizar' ? 'atualizar' : null);
	const ajustes = {};
	const erros = [];
	if (!modo) erros.push('Escolha "Apenas desbloquear" ou "Desbloquear e atualizar".');
	if (corpo.ajustes && typeof corpo.ajustes === 'object') {
		for (const [k, a] of Object.entries(corpo.ajustes)) {
			const codigo = Number(helper.verificarDecodificarPk(k)) || 0;
			if (!codigo || !a) continue;
			const custo = a.custo === undefined || a.custo === null || a.custo === '' ? undefined : Number(String(a.custo).replace(',', '.'));
			if (custo !== undefined && !(custo >= 0)) erros.push(`Produto ${codigo}: custo ajustado inválido.`);
			const precosAj = {};
			for (const [t, v] of Object.entries(a.precos || {})) {
				if (v === '' || v === null || v === undefined) continue;
				const valor = Number(String(v).replace(',', '.'));
				if (!(valor >= 0)) erros.push(`Produto ${codigo}, tabela ${t}: preço ajustado inválido.`); else precosAj[Number(t)] = valor;
			}
			ajustes[codigo] = { custo, precos: precosAj };
		}
	}
	return { modo, compostos: corpo.compostos === true || corpo.compostos === 'S', ajustes, erros };
}

async function concluirNotificacao(id, situacao, titulo, mensagem) {
	await xlog.query(`UPDATE avisoslog SET SITUACAO = :situacao, TITULO = :titulo, HISTORICO = :mensagem, VISUALIZADO_USUARIO = 'N', USUARIO_ALERTADO = 'N' WHERE ID = :id`,
		{ replacements: { id, situacao, titulo: notificacao.texto(titulo, 150), mensagem: notificacao.texto(mensagem, 5000) } }).catch((e) => console.error('Desbloqueio (notificação):', e));
}

/** POST /preco/desbloqueio */
module.exports.efetivar = async function (req, res) {
	try {
		if (!(await exigir(req, res))) return;
		const corpo = req.body || {};
		const { modo, compostos, ajustes, erros } = lerCorpo(corpo);
		let codigos = [];
		try { codigos = await codigosDaSelecao(corpo.selecao, req); } catch (erro) {
			if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message });
			throw erro;
		}
		if (!codigos.length) erros.unshift('Escolha os produtos (marque na grid ou use todos os filtrados).');
		if (codigos.length > LIMITE_SEGUNDO_PLANO) erros.unshift(`São mais de ${LIMITE_SEGUNDO_PLANO.toLocaleString('pt-BR')} produtos; refine os filtros.`);
		if (erros.length) return res.status(422).json({ message: `Corrija antes de efetivar:<br>• ${erros.join('<br>• ')}`, erros });
		const usuario = Number(req.userId) || 0;

		// Até 500: na hora, tudo ou nada
		if (codigos.length <= limiteNaHora()) {
			const resultados = await db_principal.transaction(async (transaction) => {
				const lista = [];
				for (const c of codigos) {
					const r = await processarProduto(c, { modo, compostos, ajuste: ajustes[c], usuario, transaction });
					if (r) lista.push(r);
				}
				return lista;
			});
			for (const r of resultados) await auditar(req, r, modo, compostos);
			const compostosAtualizados = [...new Set(resultados.flatMap((r) => r.compostos))];
			return res.json({
				message: `${resultados.length} produto(s) ${modo === 'desbloquear' ? 'desbloqueado(s)' : 'desbloqueado(s) e atualizado(s)'}.`,
				processados: resultados.length, modo, compostos: compostosAtualizados.length, segundo_plano: false,
			});
		}

		// Acima de 500: segundo plano com notificação (cada produto na sua transação)
		const titulo = `Desbloqueio de ${codigos.length.toLocaleString('pt-BR')} produtos`;
		const id = await notificacao.criar(usuario, {
			tipo: 'PROCESSAMENTO', titulo, situacao: 'P', link: 'purchase/product_unlock',
			mensagem: `Em processamento: ${modo === 'desbloquear' ? 'apenas desbloquear' : 'desbloquear e atualizar custo e preços'}${compostos ? ' (com os compostos)' : ''}.`,
		});
		res.status(202).json({
			message: `São ${codigos.length.toLocaleString('pt-BR')} produtos: o desbloqueio foi para segundo plano. O sino avisa quando terminar.`,
			segundo_plano: true, notificacao: id, processados: 0, modo,
		});
		setImmediate(async () => {
			let ok = 0;
			const falhas = [];
			for (const c of codigos) {
				try {
					const r = await db_principal.transaction((transaction) => processarProduto(c, { modo, compostos, ajuste: ajustes[c], usuario, transaction }));
					if (r) { ok++; await auditar(req, r, modo, compostos); }
				} catch (erro) {
					falhas.push(`${c}: ${String(erro && erro.message || erro).slice(0, 120)}`);
				}
			}
			await concluirNotificacao(id, falhas.length && !ok ? 'E' : 'C', `${titulo}: ${falhas.length ? 'concluído com falhas' : 'concluído'}`,
				`${ok} produto(s) ${modo === 'desbloquear' ? 'desbloqueado(s)' : 'desbloqueado(s) e atualizado(s)'}.${falhas.length ? ` Não processados (${falhas.length}): ${falhas.slice(0, 30).join('; ')}` : ''}`);
		});
	} catch (erro) {
		console.error('Desbloqueio de produtos (efetivar):', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao efetivar o desbloqueio. Nada foi gravado; a seleção continua na tela.' });
	}
};

module.exports.LIMITE_NA_HORA = LIMITE_NA_HORA;
module.exports.PERMISSAO = PERMISSAO;
