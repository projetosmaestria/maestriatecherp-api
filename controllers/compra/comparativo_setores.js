const helper = require('../../utils/helper.util');
const servico = require('../../services/estoque/comparativo_setores');
const planilha = require('./planilha_estoque');

/*
 * Compras > Estoque > Relatórios > Estoque comparativo entre setores (desktop uRelEstoqueComparativoSetores.pas,
 * relatorioEstoqueComparativoSetores.fr3). O desktop não conferia permissão: aqui vale a 051.02 (Produtos nos setores >
 * Relatórios), a do relatório de estoque por setor. Decisões em api/docs/comparativo_setores/01_levantamento.md.
 *
 *   GET /comparativo_setores          origem, destino (setores liberados ao usuário, diferentes), data_inicial,
 *                                     data_final (período das saídas do destino, até 2 anos), situacao (estoque atual da
 *                                     origem: todas | negativo | positivo | zerado), exibir_zero=S, incluir_transferidos=S,
 *                                     unidade (base | saida), texto, offset, limit (-1 = todos, para exportar)
 *   GET /comparativo_setores/opcoes   setores liberados, situações, unidades, padrões, casas decimais e limites
 *
 * Só leitura: o desktop gravava a apuração em produto_saldoant; aqui o cálculo é feito a cada consulta.
 */

const LIMITE_PAGINA = 500;
const MAXIMO_DIAS_PERIODO = 731;
const PADROES = { situacao: 'todas', unidade: 'base', exibir_zero: false, incluir_transferidos: false };

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento';
const PERMISSAO = { codigo: '051.02', nome: 'Relatórios', item: 'Estoque &gt; 051 - Produtos nos setores' };

async function exigir(req, res) {
	if (await helper.verificarPermissao(PERMISSAO.codigo, req.userId)) return true;
	res.status(403).json({
		message: `Você não tem permissão para emitir o comparativo de estoque entre setores.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${PERMISSAO.item} &gt; Marcar ${PERMISSAO.nome} (${PERMISSAO.codigo})</small>`,
		permissao: PERMISSAO.codigo,
	});
	return false;
}

const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? parseInt(v, 10) : 0);
const sim = (v) => String(v ?? '').toUpperCase() === 'S';
const dataValida = (v) => {
	const t = String(v ?? '').trim();
	if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return '';
	const d = new Date(`${t}T00:00:00Z`);
	return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== t ? '' : t;
};
const hoje = () => new Date().toISOString().slice(0, 10);
const diasEntre = (a, b) => Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 86400000);

/** Filtros da tela, validados (valores desconhecidos voltam ao padrão; sem período: do dia 1º do mês até hoje). */
function lerFiltros(q = {}) {
	const data_final = dataValida(q.data_final) || hoje();
	const data_inicial = dataValida(q.data_inicial) || `${data_final.slice(0, 8)}01`;
	return {
		origem: inteiro(q.origem),
		destino: inteiro(q.destino),
		data_inicial,
		data_final,
		situacao: servico.SITUACOES_ESTOQUE[q.situacao] ? q.situacao : PADROES.situacao,
		unidade: servico.UNIDADES[q.unidade] ? q.unidade : PADROES.unidade,
		exibir_zero: sim(q.exibir_zero),
		incluir_transferidos: sim(q.incluir_transferidos),
		texto: String(q.texto ?? '').trim().slice(0, 100),
	};
}

/** Problemas dos filtros que impedem o relatório (mensagem para o usuário) ou null. */
function conferirFiltros(f) {
	if (!f.origem || !f.destino) return 'Escolha o setor de origem e o setor de destino.';
	if (f.origem === f.destino) return 'O setor de origem não pode ser igual ao setor de destino.';
	if (f.data_inicial > f.data_final) return 'A data inicial do período é maior que a data final.';
	if (diasEntre(f.data_inicial, f.data_final) > MAXIMO_DIAS_PERIODO) return 'O período de movimentação pode ter no máximo 2 anos.';
	return null;
}

/** Paginação: limit -1 (ou 0) devolve tudo; senão no máximo 500 por página. */
function lerPaginacao(q = {}) {
	const pedido = q.limit === undefined ? 50 : parseInt(q.limit, 10);
	const limit = Number.isFinite(pedido) && pedido > 0 ? Math.min(pedido, LIMITE_PAGINA) : -1;
	return { limit, offset: limit > 0 ? Math.max(parseInt(q.offset, 10) || 0, 0) : 0 };
}

const resumoSetor = ({ codigo, nome, filial, empresa, ativo, compoe_atual }) => ({ codigo, nome, filial, empresa, ativo, compoe_atual });

/** GET /comparativo_setores */
async function index(req, res) {
	try {
		if (!(await exigir(req, res))) return;
		const f = lerFiltros(req.query);
		const problema = conferirFiltros(f);
		if (problema) return res.status(400).json({ message: problema });

		const liberados = await planilha.setoresLiberados(req, 0);
		const origem = liberados.find((s) => s.codigo === f.origem);
		const destino = liberados.find((s) => s.codigo === f.destino);
		if (!origem || !destino) return res.status(403).json({ message: 'Você não tem permissão para acessar o setor de origem ou o de destino escolhido.' });

		const { limit, offset } = lerPaginacao(req.query);
		const { linhas, com_saida } = await servico.apurar(f);
		res.json({
			total: linhas.length,
			data: limit > 0 ? linhas.slice(offset, offset + limit) : linhas,
			totais: { ...servico.totais(linhas), com_saida },
			contexto: {
				origem: resumoSetor(origem), destino: resumoSetor(destino),
				data_inicial: f.data_inicial, data_final: f.data_final, situacao: f.situacao, unidade: f.unidade,
				exibir_zero: f.exibir_zero, incluir_transferidos: f.incluir_transferidos,
			},
		});
	} catch (erro) {
		console.error('Erro ao montar o comparativo de estoque entre setores:', erro);
		res.status(500).json({ message: 'Não foi possível montar o comparativo de estoque entre setores agora. Tente novamente.' });
	}
}

/** GET /comparativo_setores/opcoes */
async function opcoes(req, res) {
	try {
		if (!(await exigir(req, res))) return;
		const [setores, casas] = await Promise.all([planilha.setoresLiberados(req, 0), planilha.casasDecimais(0)]);
		res.json({
			setores: setores.map(resumoSetor),
			situacoes: servico.SITUACOES_ESTOQUE,
			unidades: servico.UNIDADES,
			padroes: PADROES,
			casas,
			limites: { dias_periodo: MAXIMO_DIAS_PERIODO, pagina: LIMITE_PAGINA },
		});
	} catch (erro) {
		console.error('Erro ao carregar as opções do comparativo de estoque entre setores:', erro);
		res.status(500).json({ message: 'Não foi possível carregar as opções da tela.' });
	}
}

module.exports = { index, opcoes, lerFiltros, conferirFiltros, lerPaginacao, PADROES, PERMISSAO, MAXIMO_DIAS_PERIODO };
