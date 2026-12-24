const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const servico = require('../../services/estoque/comissao_montagem');
const { componentesDosLotes } = require('../../services/estoque/relatorios_lote_montagem');

/*
 * Compras e Estoque > Montagem > Comissão sobre montagem (desktop u_relatorioComissaoMontagem.pas +
 * relatorioComissaoMontagem.fr3). Decisões em api/docs/estoque/comissao_montagem.md; consulta e cálculo em
 * services/estoque/comissao_montagem.js.
 *
 *   GET /comissao_montagem          periodo (finalizacao | abertura; padrão finalizacao, como o desktop), data_inicial,
 *                                   data_final (obrigatórias, AAAA-MM-DD), situacao (todos | A | F), produto, setor,
 *                                   responsavel, lote, agrupar (lote | produto | responsavel), offset, limit (-1 = todos),
 *                                   insumos=1 (componentes de cada produto do lote: quantidade e montada)
 *   GET /comissao_montagem/opcoes   setores das empresas liberadas, períodos, situações, agrupamentos e a regra do lote grande
 *
 * Só leitura. Permissão 063.05 (Lotes de montagem > Relatórios; o desktop não pedia nenhuma). Visibilidade como a tela
 * de lotes: pela empresa do setor de origem; lote sem setor é visível a todos.
 */

const PRINCIPAL = () => bancoEmpresa.banco('principal');
const consultar = (sql, replacements = {}) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const numero = (v) => Number(v) || 0;
const inteiro = (v) => (/^\d{1,10}$/.test(String(v ?? '').trim()) ? parseInt(v, 10) : 0);
const dataIso = (v) => {
	const t = String(v ?? '').trim();
	return /^\d{4}-\d{2}-\d{2}$/.test(t) && !Number.isNaN(Date.parse(`${t}T00:00:00Z`)) && new Date(`${t}T00:00:00Z`).toISOString().slice(0, 10) === t ? t : '';
};
const LIMITE_PAGINA = 500;
// Acima disso o relatório pede um filtro menor (tudo é calculado em memória para os subtotais)
const LIMITE_LINHAS = 20000;

const PERMISSAO = '063.05';
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Montagem &gt; 063 - Lotes de montagem &gt; Marcar Relatórios (063.05)';

async function exigir(req, res) {
	if (await helper.verificarPermissao(PERMISSAO, req.userId)) return true;
	res.status(403).json({
		message: `Você não tem permissão para emitir o relatório de comissão sobre montagem.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO}</small>`,
		permissao: PERMISSAO,
	});
	return false;
}

class ErroFiltro extends Error {
	constructor(message, status = 422) { super(message); this.status = status; }
}

const PADROES = { periodo: 'finalizacao', situacao: 'todos', agrupar: 'lote' };

/** Filtros validados (valores desconhecidos voltam ao padrão); sem período válido, ErroFiltro. */
function lerFiltros(q = {}) {
	const f = {
		periodo: servico.PERIODOS[q.periodo] ? q.periodo : PADROES.periodo,
		data_inicial: dataIso(q.data_inicial),
		data_final: dataIso(q.data_final),
		situacao: servico.SITUACOES[q.situacao] ? q.situacao : PADROES.situacao,
		produto: inteiro(q.produto),
		setor: inteiro(q.setor),
		responsavel: inteiro(q.responsavel),
		lote: inteiro(q.lote),
		agrupar: servico.AGRUPAMENTOS[q.agrupar] ? q.agrupar : PADROES.agrupar,
	};
	if (!f.data_inicial || !f.data_final) throw new ErroFiltro('Informe a data inicial e a data final do período.');
	if (f.data_inicial > f.data_final) throw new ErroFiltro('A data inicial não pode ser depois da data final.');
	return f;
}

function lerPaginacao(q = {}) {
	const pedido = q.limit === undefined ? 50 : parseInt(q.limit, 10);
	const limit = Number.isFinite(pedido) && pedido > 0 ? Math.min(pedido, LIMITE_PAGINA) : -1;
	return { limit, offset: limit > 0 ? Math.max(parseInt(q.offset, 10) || 0, 0) : 0 };
}

/** Empresas do setor de origem liberadas ao usuário; lote sem setor (ORIGEM 0) visível a todos. */
async function condicaoVisivel(req) {
	const lista = await filiais.permitidas(req);
	if (lista === null) return '';
	return lista.length ? ` AND (a.ORIGEM = 0 OR s.FILIAL IN (${lista.map(Number).join(',')}))` : ' AND a.ORIGEM = 0';
}

async function setoresDoUsuario(req) {
	const cond = await filiais.condicao(req, 's.FILIAL');
	const linhas = await consultar(`SELECT s.CODIGO codigo, TRIM(s.NOME) nome, s.FILIAL filial, IF(s.ATIVO = 'N', 'N', 'S') ativo,
			COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ, e.RAZAO_SOCIAL) empresa
		FROM ${PRINCIPAL()}.setores s LEFT JOIN ${PRINCIPAL()}.empresas e ON e.FILIAL = s.FILIAL
		WHERE s.CODIGO > 0${cond} ORDER BY s.NOME`);
	return linhas.map((s) => ({ codigo: numero(s.codigo), nome: s.nome || `Setor ${s.codigo}`, filial: numero(s.filial), empresa: s.empresa || '', ativo: s.ativo === 'S' }));
}

/** `insumos` de cada linha: os componentes do produto no lote (iguais nas linhas dos responsáveis do mesmo lote). */
async function incluirInsumos(linhas) {
	const porItem = new Map();
	for (const { lote, item, seq, ...c } of await componentesDosLotes(linhas.map((l) => l.lote))) {
		const chave = `${lote}/${item}`;
		if (!porItem.has(chave)) porItem.set(chave, []);
		porItem.get(chave).push(c);
	}
	linhas.forEach((l) => { l.insumos = porItem.get(`${l.lote}/${l.item}`) || []; });
}

/** GET /comissao_montagem */
async function index(req, res) {
	try {
		if (!(await exigir(req, res))) return;
		const f = lerFiltros(req.query);
		const { limit, offset } = lerPaginacao(req.query);
		if (f.setor) {
			const setores = await setoresDoUsuario(req);
			if (!setores.some((s) => s.codigo === f.setor)) throw new ErroFiltro('Você não tem acesso ao setor escolhido (empresa não liberada).', 403);
		}
		f.condicaoVisivel = await condicaoVisivel(req);
		const quantidade = await servico.contar(f);
		if (quantidade > LIMITE_LINHAS) {
			throw new ErroFiltro(`O filtro tem ${quantidade.toLocaleString('pt-BR')} linhas (o limite é ${LIMITE_LINHAS.toLocaleString('pt-BR')}). Escolha um período menor ou filtre por setor, produto, responsável ou lote.`);
		}
		const [linhas, lote] = await Promise.all([
			quantidade ? servico.listar(f) : [],
			f.lote ? servico.dadosDoLote(f.lote) : null,
		]);
		const { grupos, totais } = servico.totalizar(linhas, f.agrupar);
		const pagina = limit > 0 ? linhas.slice(offset, offset + limit) : linhas;
		const nomes = await servico.responsaveisDosLotes(pagina.map((l) => l.lote));
		const data = pagina.map((l) => ({ ...l, grupo_chave: servico.grupoDaLinha(l, f.agrupar).chave, responsaveis: nomes.get(l.lote) || '' }));
		if (req.query.insumos === '1') await incluirInsumos(data);
		const chavesDaPagina = new Set(data.map((l) => l.grupo_chave));
		res.json({
			total: linhas.length,
			data,
			// Só os grupos desta página (com o subtotal do grupo inteiro); na exportação (limit -1), todos
			grupos: grupos.filter((g) => chavesDaPagina.has(g.chave)),
			totais,
			contexto: {
				periodo: f.periodo, data_inicial: f.data_inicial, data_final: f.data_final, situacao: f.situacao, agrupar: f.agrupar, lote,
				regra_lote_grande: servico.REGRA_LOTE_GRANDE,
			},
		});
	} catch (erro) {
		if (erro instanceof ErroFiltro) return res.status(erro.status).json({ message: erro.message });
		console.error('Erro ao montar o relatório de comissão sobre montagem:', erro);
		res.status(500).json({ message: 'Não foi possível montar o relatório de comissão sobre montagem agora. Tente novamente.' });
	}
}

/** GET /comissao_montagem/opcoes */
async function opcoes(req, res) {
	try {
		if (!(await exigir(req, res))) return;
		res.json({
			setores: await setoresDoUsuario(req),
			periodos: servico.PERIODOS, situacoes: servico.SITUACOES, agrupamentos: servico.AGRUPAMENTOS, padroes: PADROES,
			regra_lote_grande: servico.REGRA_LOTE_GRANDE, limite_linhas: LIMITE_LINHAS,
		});
	} catch (erro) {
		console.error('Erro ao carregar as opções do relatório de comissão sobre montagem:', erro);
		res.status(500).json({ message: 'Não foi possível carregar as opções da tela.' });
	}
}

module.exports = { index, opcoes, lerFiltros, lerPaginacao, condicaoVisivel, PADROES, LIMITE_LINHAS, ErroFiltro };
