const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const servico = require('../../services/estoque/entrega_futura');
const planilha = require('./planilha_estoque');

/*
 * Compras > Relatórios Gerenciais > Relatório de Estoque e Entrega Futura (desktop u_relEstoqueEntregaFutura.pas,
 * relatorioEstoqueEntregaFutura.fr3). O desktop não conferia permissão (a 486.01 está comentada no menu): aqui vale a
 * 051.02 (Produtos nos setores > Relatórios), a dos relatórios de estoque por setor; custos com a 009.11.
 * Decisões em api/docs/estoque_entrega_futura/01_levantamento.md.
 *
 *   GET /estoque_entrega_futura          data (pedidos feitos até, e estoque ao fim dela; padrão hoje), filial, setor
 *                                        (sem setor: os liberados da empresa que compõem o estoque atual), grupos (lista),
 *                                        tipo_pedido, texto, exibir (todos | com_pedidos | falta), unidade (base | saida),
 *                                        custo (medio | ultimo), agrupar=S|N, detalhes=S, offset, limit (-1 = todos)
 *   GET /estoque_entrega_futura/opcoes   empresas, setores, grupos, tipos de pedido, listas, padrões e casas decimais
 *
 * Só leitura: o desktop gravava a apuração em produto_saldoant e nota_saldoant; aqui o cálculo é feito a cada consulta.
 */

const PUBLICO = bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });

const LIMITE_PAGINA = 500;
const PADROES = { exibir: 'todos', unidade: 'base', custo: 'medio', agrupar: true, detalhes: false };

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento';
const PERMISSAO = { codigo: '051.02', nome: 'Relatórios', item: 'Estoque &gt; 051 - Produtos nos setores' };
const PERMISSAO_CUSTOS = '009.11';

async function exigir(req, res) {
	if (await helper.verificarPermissao(PERMISSAO.codigo, req.userId)) return true;
	res.status(403).json({
		message: `Você não tem permissão para emitir o relatório de estoque e entrega futura.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${PERMISSAO.item} &gt; Marcar ${PERMISSAO.nome} (${PERMISSAO.codigo})</small>`,
		permissao: PERMISSAO.codigo,
	});
	return false;
}

const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? parseInt(v, 10) : 0);
const lista = (v) => [...new Set(String(Array.isArray(v) ? v.join(',') : v ?? '').split(',').map(inteiro).filter(Boolean))];
const simNao = (v, padrao) => {
	const t = String(v ?? '').trim().toUpperCase();
	return t === 'S' ? true : t === 'N' ? false : padrao;
};
const dataValida = (v) => {
	const t = String(v ?? '').trim();
	if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return '';
	const d = new Date(`${t}T00:00:00Z`);
	return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== t ? '' : t;
};
const hoje = () => new Date().toISOString().slice(0, 10);
const escolha = (v, opcoes, padrao) => (Object.prototype.hasOwnProperty.call(opcoes, v) ? v : padrao);

/** Filtros da tela, validados (valores desconhecidos voltam ao padrão). */
function lerFiltros(q = {}) {
	return {
		data: dataValida(q.data) || hoje(),
		filial: inteiro(q.filial),
		setor: inteiro(q.setor),
		grupos: lista(q.grupos),
		tipo_pedido: inteiro(q.tipo_pedido),
		texto: String(q.texto ?? '').trim().slice(0, 100),
		exibir: escolha(q.exibir, servico.EXIBIR, PADROES.exibir),
		unidade: escolha(q.unidade, servico.UNIDADES, PADROES.unidade),
		custo: escolha(q.custo, servico.CUSTOS, PADROES.custo),
		agrupar: simNao(q.agrupar, PADROES.agrupar),
		detalhes: simNao(q.detalhes, PADROES.detalhes),
	};
}

/** Paginação: limit -1 (ou 0) devolve tudo; senão no máximo 500 por página. */
function lerPaginacao(q = {}) {
	const pedido = q.limit === undefined ? 50 : parseInt(q.limit, 10);
	const limit = Number.isFinite(pedido) && pedido > 0 ? Math.min(pedido, LIMITE_PAGINA) : -1;
	return { limit, offset: limit > 0 ? Math.max(parseInt(q.offset, 10) || 0, 0) : 0 };
}

const resumoSetor = ({ codigo, nome, filial, empresa, ativo, compoe_atual }) => ({ codigo, nome, filial, empresa, ativo, compoe_atual });

/**
 * Setores do relatório entre os liberados ao usuário (da empresa escolhida): o setor escolhido ou, sem setor, os que
 * compõem o estoque atual. `negado` quando o setor escolhido não está liberado.
 */
function setoresDoRelatorio(liberados, f) {
	const daEmpresa = f.filial ? liberados.filter((s) => s.filial === f.filial) : liberados;
	if (f.setor) {
		const setor = daEmpresa.find((s) => s.codigo === f.setor);
		return setor ? { setores: [setor] } : { negado: true, setores: [] };
	}
	return { setores: daEmpresa.filter((s) => s.compoe_atual) };
}

/** GET /estoque_entrega_futura */
async function index(req, res) {
	try {
		if (!(await exigir(req, res))) return;
		const f = lerFiltros(req.query);
		const [liberados, verCustos] = await Promise.all([
			planilha.setoresLiberados(req, 0), helper.verificarPermissao(PERMISSAO_CUSTOS, req.userId),
		]);
		const { setores, negado } = setoresDoRelatorio(liberados, f);
		if (negado) return res.status(403).json({ message: 'Você não tem permissão para acessar o setor escolhido.' });

		const { limit, offset } = lerPaginacao(req.query);
		const { linhas, totais, grupos } = await servico.apurar({ ...f, setores: setores.map((s) => s.codigo), ver_custos: verCustos });
		res.json({
			total: linhas.length,
			data: limit > 0 ? linhas.slice(offset, offset + limit) : linhas,
			totais,
			grupos,
			contexto: {
				data: f.data, filial: f.filial, setor: f.setor, setores: setores.map(resumoSetor), grupos: f.grupos,
				tipo_pedido: f.tipo_pedido, exibir: f.exibir, unidade: f.unidade, custo: f.custo, agrupar: f.agrupar,
				detalhes: f.detalhes, ver_custos: verCustos,
			},
		});
	} catch (erro) {
		console.error('Erro ao montar o relatório de estoque e entrega futura:', erro);
		res.status(500).json({ message: 'Não foi possível montar o relatório de estoque e entrega futura agora. Tente novamente.' });
	}
}

/** Empresas dos setores liberados, na ordem da filial. */
function empresasDosSetores(setores) {
	const mapa = new Map();
	for (const s of setores) if (!mapa.has(s.filial)) mapa.set(s.filial, { codigo: s.filial, nome: s.empresa || `Empresa ${s.filial}` });
	return [...mapa.values()].sort((a, b) => a.codigo - b.codigo);
}

/** GET /estoque_entrega_futura/opcoes */
async function opcoes(req, res) {
	try {
		if (!(await exigir(req, res))) return;
		const [setores, casas, verCustos, grupos, tipos] = await Promise.all([
			planilha.setoresLiberados(req, 0),
			planilha.casasDecimais(0),
			helper.verificarPermissao(PERMISSAO_CUSTOS, req.userId),
			consultar(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${PUBLICO}.cad_pgru ORDER BY NOME`),
			consultar(`SELECT CODIGO codigo, TRIM(TIPO) nome FROM ${PUBLICO}.tipos_pedidos WHERE TRIM(COALESCE(TIPO, '')) <> '' ORDER BY TIPO`).catch(() => []),
		]);
		res.json({
			empresas: empresasDosSetores(setores),
			setores: setores.map(resumoSetor),
			grupos,
			tipos_pedido: tipos,
			exibir: servico.EXIBIR,
			unidades: servico.UNIDADES,
			custos: servico.CUSTOS,
			situacoes_pedido: servico.SITUACOES_PEDIDO,
			padroes: { ...PADROES, data: hoje() },
			casas,
			ver_custos: verCustos,
			limites: { pagina: LIMITE_PAGINA },
		});
	} catch (erro) {
		console.error('Erro ao carregar as opções do relatório de estoque e entrega futura:', erro);
		res.status(500).json({ message: 'Não foi possível carregar as opções da tela.' });
	}
}

module.exports = { index, opcoes, lerFiltros, lerPaginacao, setoresDoRelatorio, empresasDosSetores, PADROES, PERMISSAO, PERMISSAO_CUSTOS };
