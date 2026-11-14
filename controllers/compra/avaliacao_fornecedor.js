const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const notificacao = require('../../utils/notificacao');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('./avaliacao_fornecedor_filtros');
const config = require('../../services/compras/avaliacao_fornecedor/config');
const coleta = require('../../services/compras/avaliacao_fornecedor/coleta');
const calculo = require('../../services/compras/avaliacao_fornecedor/calculo');

/*
 * Compras > Avaliação de fornecedores (IQF). Decisões de 13/11/2026 (saxweb-ia/decisoes/compras/avaliacao_fornecedores.md);
 * contrato em docs/avaliacao_fornecedores.md.
 *   GET  /avaliacao_fornecedor                      painel (1029.01): periodo (AAAA-MM, padrão o mês corrente), categoria
 *                                                   (0 = geral), texto, classe (A,B,C,D,O), avancado, colunas, ordem,
 *                                                   offset, limit (-1 = exportação, exige 1029.02), somente_total=1
 *   GET  /avaliacao_fornecedor/filtros              catálogo do filtro avançado
 *   GET  /avaliacao_fornecedor/situacao             parâmetro ligado, início, categorias, períodos calculados (1029.01)
 *   GET  /avaliacao_fornecedor/:fornecedor/resumo   prévia: geral e categorias do período com "como foi calculado",
 *                                                   evolução de 12 meses e últimos recebimentos (1029.01)
 *   GET  /avaliacao_fornecedor/:fornecedor/recebimentos  recebimentos da janela (1029.01)
 *   POST /avaliacao_fornecedor/recalcular           coleta e recalcula em segundo plano, avisa no sino (1029.03)
 * Recurso opcional: com o parâmetro "Usar a avaliação de fornecedores" desligado, o painel responde ativa = false.
 */

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Compra &gt; 1029 - Avaliação de fornecedores';
const PERMISSOES = {
	consultar: { codigo: '1029.01', nome: 'Consultar', acao: 'consultar a avaliação de fornecedores' },
	relatorios: { codigo: '1029.02', nome: 'Relatórios e scorecard', acao: 'exportar a avaliação de fornecedores' },
	recalcular: { codigo: '1029.03', nome: 'Recalcular', acao: 'recalcular a avaliação de fornecedores' },
};
async function exigir(req, res, p) {
	if (await helper.verificarPermissao(p.codigo, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${p.nome} (${p.codigo})</small>` });
	return false;
}

const PRI = () => `${bancoEmpresa.prefixo()}_principal`;
const PUB = () => `${bancoEmpresa.prefixo()}_publico`;
const consultar = (sql, replacements = {}) => principal.query(sql, { type: QueryTypes.SELECT, replacements });
const num = (v) => (v === null || v === undefined ? null : Number(v));
const periodoValido = (v) => (/^\d{4}-(0[1-9]|1[0-2])$/.test(String(v || '')) ? String(v) : calculo.periodoAtual());
const anterior = (periodo) => {
	const [a, m] = periodo.split('-').map(Number);
	const d = new Date(Date.UTC(a, m - 2, 1));
	return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};
const HOMOLOGACAO = { H: 'Homologado', E: 'Em homologação', R: 'Reprovado' };
const CLASSE_ROTULO = { A: 'Preferencial', B: 'Aprovado', C: 'Aprovado com restrição', D: 'Bloqueado ou em reavaliação', O: 'Em observação' };

const BASE = () => `FROM ${PRI()}.fornecedor_avaliacao_periodo pr
	JOIN ${PUB()}.cad_forn f ON f.CODIGO = pr.FORNECEDOR
	LEFT JOIN ${PRI()}.fornecedor_homologacao h ON h.FORNECEDOR = pr.FORNECEDOR
	LEFT JOIN ${PRI()}.fornecedor_avaliacao_periodo ant ON ant.FORNECEDOR = pr.FORNECEDOR AND ant.CATEGORIA_ID = pr.CATEGORIA_ID AND ant.PERIODO = :anterior`;

function condicoes(q) {
	const periodo = periodoValido(q.periodo);
	const where = ['pr.PERIODO = :periodo', 'pr.CATEGORIA_ID = :categoria'];
	const repl = { periodo, anterior: anterior(periodo), categoria: Math.max(0, parseInt(q.categoria, 10) || 0) };
	const palavras = String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 8);
	palavras.forEach((t, i) => {
		repl[`t${i}`] = `%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
		const ou = [`f.RAZAO_SOCIAL LIKE :t${i}`, `f.NOME_FANTASIA LIKE :t${i}`, `f.CNPJ LIKE :t${i}`, `f.CIDADE LIKE :t${i}`];
		if (/^\d+$/.test(t)) { repl[`n${i}`] = Number(t); ou.push(`pr.FORNECEDOR = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	const classes = String(q.classe || '').split(',').map((x) => x.trim().toUpperCase()).filter((x) => ['A', 'B', 'C', 'D', 'O'].includes(x));
	if (classes.length) { where.push(`${filtros.CLASSE} IN (:classes)`); repl.classes = classes; }
	if (q.avancado) {
		const compilado = compilar(q.avancado, filtros.campos(), { permitido: () => true });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => principal.escape(v)));
	}
	return { where: where.join(' AND '), repl, periodo };
}

const ORDENACOES = {
	fornecedor: filtros.FORNECEDOR, classe: `FIELD(${filtros.CLASSE}, 'A', 'B', 'C', 'D', 'O', '')`, iqf: 'pr.IQF', tendencia: filtros.TENDENCIA,
	otd: 'pr.OTD', otif: 'pr.OTIF', recebimentos: 'pr.RECEBIMENTOS', nota_qualidade: 'pr.NOTA_QUALIDADE', nota_prazo: 'pr.NOTA_PRAZO',
	nota_preco: 'pr.NOTA_PRECO', nota_atendimento: 'pr.NOTA_ATENDIMENTO', nota_conformidade: 'pr.NOTA_CONFORMIDADE',
	atraso_medio: 'pr.ATRASO_MEDIO', aceitacao: 'pr.ACEITACAO', eliminatorio: 'pr.ELIMINATORIO', homologacao: 'h.SITUACAO',
	fornecedor_cidade: 'f.CIDADE', calculado_em: 'pr.CALCULADO_EM',
};

function linha(l) {
	const classe = l.classe || (l.situacao === 'O' ? 'O' : '');
	return {
		fornecedor: Number(l.fornecedor), codigo: Number(l.fornecedor), fornecedor_nome: l.fornecedor_nome || '', fornecedor_razao: l.fornecedor_razao || '',
		fornecedor_documento: l.fornecedor_documento || '', fornecedor_cidade_uf: [l.fornecedor_cidade, l.fornecedor_uf].filter(Boolean).join('/'),
		classe, classe_rotulo: CLASSE_ROTULO[classe] || '', situacao: l.situacao,
		iqf: num(l.iqf), tendencia: num(l.tendencia), recebimentos: Number(l.recebimentos) || 0,
		otd: num(l.otd), otif: num(l.otif), atraso_medio: num(l.atraso_medio), aceitacao: num(l.aceitacao),
		nota_qualidade: num(l.nota_qualidade), nota_prazo: num(l.nota_prazo), nota_preco: num(l.nota_preco),
		nota_atendimento: num(l.nota_atendimento), nota_conformidade: num(l.nota_conformidade),
		eliminatorio: l.eliminatorio || '', homologacao: l.homologacao || '', homologacao_rotulo: HOMOLOGACAO[l.homologacao] || 'Sem homologação',
		calculado_em: l.calculado_em,
	};
}

module.exports.index = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSOES.consultar)) return;
		const q = req.query;
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		if (limit === -1 && !await exigir(req, res, PERMISSOES.relatorios)) return;
		const par = await config.parametros();
		if (!par.ativa) return res.json({ total: 0, data: [], ativa: false, message: 'A avaliação de fornecedores está desligada (Parâmetros > Parâmetros do sistema > Compras: avaliação de fornecedores > Usar a avaliação de fornecedores).' });
		let cond;
		try {
			cond = condicoes(q);
		} catch (e) {
			if (e instanceof ErroFiltro) return res.status(422).json({ message: e.message, erros: [e.message] });
			throw e;
		}
		const [contagem] = await consultar(`SELECT COUNT(*) total ${BASE()} WHERE ${cond.where}`, cond.repl);
		const total = Number(contagem.total);
		if (q.somente_total === '1') return res.json({ total, ativa: true });
		const catalogo = filtros.colunas();
		const pedidas = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas) : colunasGrid.colunasPadrao(catalogo);
		let ordem = `FIELD(${filtros.CLASSE}, 'A', 'B', 'C', 'D', 'O', '') ASC, pr.IQF DESC, ${filtros.FORNECEDOR} ASC`;
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
			if (pedida && ORDENACOES[pedida.campo]) ordem = `${ORDENACOES[pedida.campo]} ${direcao}, ${filtros.FORNECEDOR} ASC`;
		} catch (e) { /* ordem inválida: padrão */ }
		const pagina = limit > 0 ? `LIMIT ${Math.min(limit, 1000)} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
		const linhas = await consultar(`SELECT pr.FORNECEDOR fornecedor, ${filtros.FORNECEDOR} fornecedor_nome, TRIM(f.RAZAO_SOCIAL) fornecedor_razao,
				TRIM(f.CNPJ) fornecedor_documento, TRIM(f.CIDADE) fornecedor_cidade, TRIM(f.ESTADO) fornecedor_uf,
				pr.CLASSE classe, pr.SITUACAO situacao, pr.IQF iqf, ${filtros.TENDENCIA} tendencia, pr.RECEBIMENTOS recebimentos,
				pr.OTD otd, pr.OTIF otif, pr.ATRASO_MEDIO atraso_medio, pr.ACEITACAO aceitacao, pr.NOTA_QUALIDADE nota_qualidade,
				pr.NOTA_PRAZO nota_prazo, pr.NOTA_PRECO nota_preco, pr.NOTA_ATENDIMENTO nota_atendimento, pr.NOTA_CONFORMIDADE nota_conformidade,
				pr.ELIMINATORIO eliminatorio, h.SITUACAO homologacao, DATE_FORMAT(pr.CALCULADO_EM, '%Y-%m-%d %H:%i') calculado_em
			${BASE()} WHERE ${cond.where} ORDER BY ${ordem} ${pagina}`, cond.repl);
		res.json({ total, data: linhas.map(linha), colunas: pedidas, periodo: cond.periodo, ativa: true });
	} catch (e) {
		console.error('[avaliacao_fornecedor] listagem:', e);
		res.status(500).json({ message: 'Erro ao consultar a avaliação de fornecedores.' });
	}
};

module.exports.filtros = (req, res) => filtros.catalogo(req, res);

module.exports.situacao = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSOES.consultar)) return;
		const par = await config.parametros();
		const param = await config.parametrizacao();
		const periodos = await consultar(`SELECT PERIODO periodo, MAX(DATE_FORMAT(CALCULADO_EM, '%Y-%m-%d %H:%i')) calculado_em, COUNT(*) fornecedores
			FROM ${PRI()}.fornecedor_avaliacao_periodo WHERE CATEGORIA_ID = 0 GROUP BY PERIODO ORDER BY PERIODO DESC LIMIT 24`).catch(() => []);
		res.json({
			ativa: par.ativa, inicio: par.inicio, janela: par.janela, minimo: par.minimo, periodo_atual: calculo.periodoAtual(),
			categorias: param.categorias.filter((c) => c.ativo !== 'N').map((c) => ({ id: c.id, nome: c.nome })),
			classes: filtros.CLASSES,
			periodos: periodos.map((p) => ({ ...p, fornecedores: Number(p.fornecedores) })),
			permissoes: {
				relatorios: await helper.verificarPermissao(PERMISSOES.relatorios.codigo, req.userId),
				recalcular: await helper.verificarPermissao(PERMISSOES.recalcular.codigo, req.userId),
			},
		});
	} catch (e) {
		console.error('[avaliacao_fornecedor] situação:', e);
		res.status(500).json({ message: 'Erro ao consultar a avaliação de fornecedores.' });
	}
};

const detalheDe = (texto) => {
	try { return JSON.parse(texto || '{}'); } catch (e) { return {}; }
};

module.exports.resumo = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSOES.consultar)) return;
		const fornecedor = parseInt(helper.verificarDecodificarPk(req.params.fornecedor), 10) || 0;
		const periodo = periodoValido(req.query.periodo);
		const [f] = await consultar(`SELECT CODIGO codigo, ${filtros.FORNECEDOR} nome, TRIM(RAZAO_SOCIAL) razao, TRIM(CNPJ) documento,
			TRIM(CIDADE) cidade, TRIM(ESTADO) uf, TRIM(TELEFONE) telefone FROM ${PUB()}.cad_forn f WHERE CODIGO = :fornecedor`, { fornecedor });
		if (!f) return res.status(404).json({ message: 'Fornecedor não encontrado.' });
		const param = await config.parametrizacao();
		const nomes = new Map(param.categorias.map((c) => [c.id, c.nome]));
		const [doPeriodo, evolucao, recebimentos, homolog] = await Promise.all([
			consultar(`SELECT * FROM ${PRI()}.fornecedor_avaliacao_periodo WHERE FORNECEDOR = :fornecedor AND PERIODO = :periodo ORDER BY CATEGORIA_ID`, { fornecedor, periodo }),
			consultar(`SELECT PERIODO periodo, IQF iqf, CLASSE classe, SITUACAO situacao, RECEBIMENTOS recebimentos FROM ${PRI()}.fornecedor_avaliacao_periodo
				WHERE FORNECEDOR = :fornecedor AND CATEGORIA_ID = 0 AND PERIODO <= :periodo ORDER BY PERIODO DESC LIMIT 12`, { fornecedor, periodo }),
			consultar(`SELECT PEDIDO pedido, NOTA nota, CATEGORIA_ID categoria_id, DATE_FORMAT(DATA_PREVISTA, '%Y-%m-%d') prevista,
				DATE_FORMAT(DATA_ENTREGA, '%Y-%m-%d') entrega, ORIGEM_ENTREGA origem, DIAS_ATRASO dias_atraso, ATRASO_EMPRESA atraso_empresa,
				COMPLETO completo, ITENS_DIVERGENTES divergentes, AVARIAS avarias, FORA_PEDIDO fora_pedido, VALOR valor, PRECO_RELATIVO preco_relativo
				FROM ${PRI()}.fornecedor_avaliacao_item WHERE FORNECEDOR = :fornecedor ORDER BY DATA_ENTREGA DESC, PEDIDO DESC LIMIT 10`, { fornecedor }),
			consultar(`SELECT SITUACAO situacao, CRITICIDADE criticidade FROM ${PRI()}.fornecedor_homologacao WHERE FORNECEDOR = :fornecedor`, { fornecedor }).catch(() => []),
		]);
		const montar = (p) => ({
			categoria_id: Number(p.CATEGORIA_ID), categoria: Number(p.CATEGORIA_ID) ? (nomes.get(Number(p.CATEGORIA_ID)) || `Categoria ${p.CATEGORIA_ID}`) : 'Geral',
			classe: p.CLASSE || (p.SITUACAO === 'O' ? 'O' : ''), situacao: p.SITUACAO, iqf: num(p.IQF), recebimentos: Number(p.RECEBIMENTOS),
			otd: num(p.OTD), otif: num(p.OTIF), atraso_medio: num(p.ATRASO_MEDIO), aceitacao: num(p.ACEITACAO),
			notas: { qualidade: num(p.NOTA_QUALIDADE), prazo: num(p.NOTA_PRAZO), preco: num(p.NOTA_PRECO), atendimento: num(p.NOTA_ATENDIMENTO), conformidade: num(p.NOTA_CONFORMIDADE) },
			eliminatorio: p.ELIMINATORIO || '', detalhe: detalheDe(p.DETALHE),
			calculado_em: p.CALCULADO_EM,
		});
		const geral = doPeriodo.find((p) => Number(p.CATEGORIA_ID) === 0);
		res.json({
			fornecedor: { ...f, codigo: Number(f.codigo), codigo_encoded: helper.verificarCodificarPk(f.codigo) },
			periodo,
			homologacao: homolog[0] ? { ...homolog[0], rotulo: HOMOLOGACAO[homolog[0].situacao] || '' } : null,
			geral: geral ? montar(geral) : null,
			categorias: doPeriodo.filter((p) => Number(p.CATEGORIA_ID) > 0).map(montar),
			evolucao: evolucao.reverse().map((e) => ({ ...e, iqf: num(e.iqf), recebimentos: Number(e.recebimentos) })),
			recebimentos: recebimentos.map((r) => ({
				...r, categoria: nomes.get(Number(r.categoria_id)) || '', dias_atraso: Number(r.dias_atraso), divergentes: Number(r.divergentes),
				avarias: Number(r.avarias), fora_pedido: Number(r.fora_pedido), valor: Number(r.valor), preco_relativo: num(r.preco_relativo),
				pedido_encoded: helper.verificarCodificarPk(r.pedido),
			})),
		});
	} catch (e) {
		console.error('[avaliacao_fornecedor] resumo:', e);
		res.status(500).json({ message: 'Erro ao consultar a avaliação do fornecedor.' });
	}
};

module.exports.recebimentos = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSOES.consultar)) return;
		const fornecedor = parseInt(helper.verificarDecodificarPk(req.params.fornecedor), 10) || 0;
		const linhas = await consultar(`SELECT i.PEDIDO pedido, i.NOTA nota, i.CATEGORIA_ID categoria_id, c.NOME categoria,
				DATE_FORMAT(i.DATA_PREVISTA, '%Y-%m-%d') prevista, DATE_FORMAT(i.DATA_ENTREGA, '%Y-%m-%d') entrega, i.ORIGEM_ENTREGA origem,
				i.DIAS_ATRASO dias_atraso, i.ATRASO_EMPRESA atraso_empresa, i.JUSTIFICATIVA justificativa, i.COMPLETO completo,
				i.QTD_PEDIDA qtd_pedida, i.QTD_RECEBIDA qtd_recebida, i.QTD_REJEITADA qtd_rejeitada, i.ITENS itens, i.ITENS_DIVERGENTES divergentes,
				i.AVARIAS avarias, i.FORA_PEDIDO fora_pedido, i.VALOR valor, i.NOTA_PRECO nota_preco, i.PRECO_RELATIVO preco_relativo
			FROM ${PRI()}.fornecedor_avaliacao_item i LEFT JOIN ${PRI()}.fornecedor_avaliacao_categoria c ON c.ID = i.CATEGORIA_ID
			WHERE i.FORNECEDOR = :fornecedor ORDER BY i.DATA_ENTREGA DESC, i.PEDIDO DESC LIMIT 500`, { fornecedor });
		res.json({ data: linhas.map((r) => ({ ...r, pedido_encoded: helper.verificarCodificarPk(r.pedido) })) });
	} catch (e) {
		console.error('[avaliacao_fornecedor] recebimentos:', e);
		res.status(500).json({ message: 'Erro ao consultar os recebimentos do fornecedor.' });
	}
};

/** Coleta tudo desde o início do parâmetro e recalcula o mês corrente e os anteriores até o início. */
async function recalcularTudo({ periodos = null } = {}) {
	const par = await config.parametros();
	if (!par.ativa || !par.inicio) return { pedidos: 0, periodos: 0 };
	const r = await coleta.coletar({});
	const lista = periodos || periodosDesde(par.inicio);
	for (const periodo of lista) await calculo.fechar({ periodo });
	return { pedidos: r.pedidos, periodos: lista.length };
}

function periodosDesde(inicio, hoje = new Date()) {
	const lista = [];
	const d = new Date(`${inicio.slice(0, 7)}-01T12:00:00Z`);
	const fim = calculo.periodoAtual(hoje);
	while (lista.length < 60) {
		const p = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
		lista.push(p);
		if (p >= fim) break;
		d.setUTCMonth(d.getUTCMonth() + 1);
	}
	return lista;
}

module.exports.recalcular = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSOES.recalcular)) return;
		const par = await config.parametros();
		if (!par.ativa || !par.inicio) return res.status(409).json({ message: 'Ligue a avaliação de fornecedores e informe a data de início em Parâmetros > Parâmetros do sistema > Compras: avaliação de fornecedores.' });
		const usuario = Number(req.userId) || 0;
		const tarefa = () => recalcularTudo()
			.then((r) => notificacao.criar(usuario, { tipo: 'avaliacao_fornecedor', titulo: 'Avaliação de fornecedores recalculada', mensagem: `${r.pedidos} pedido(s) de compra avaliados em ${r.periodos} mês(es).`, link: 'purchase/supplier_rating' }))
			.catch((e) => {
				console.error('[avaliacao_fornecedor] recálculo:', e);
				return notificacao.criar(usuario, { tipo: 'avaliacao_fornecedor', titulo: 'Erro ao recalcular a avaliação de fornecedores', mensagem: String(e.message || e).slice(0, 200) }).catch(() => null);
			});
		// Em segundo plano: o contexto da requisição (empresa do login, utils/contexto_requisicao.js) segue no setImmediate
		setImmediate(tarefa);
		res.status(202).json({ message: 'O recálculo começou. Você será avisado no sino quando terminar.' });
	} catch (e) {
		console.error('[avaliacao_fornecedor] recalcular:', e);
		res.status(500).json({ message: 'Erro ao iniciar o recálculo.' });
	}
};

module.exports.recalcularTudo = recalcularTudo;
module.exports.periodosDesde = periodosDesde;
module.exports.PERMISSOES = PERMISSOES;
